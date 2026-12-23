(() => {
  const flow = document.body.dataset.flow;
  if (!["send", "goods", "bill"].includes(flow)) return;
  // buy-goods.html shows the real form inside an <iframe> (?embed=1). The outer
  // page sits underneath it, so running everything twice only wastes requests.
  if (flow === "goods" && !new URLSearchParams(location.search).has("embed")) return;

  const idInput = document.getElementById(flow === "send" ? "phone" : "paybill");
  const amountInput = document.getElementById("amount");
  const accountInput = document.getElementById("account");
  const continueButton = document.querySelector(".continue");
  if (!idInput || !amountInput || !continueButton) return;

  const message = document.createElement("p");
  message.id = "lookupMessage";
  message.setAttribute("aria-live", "polite");
  message.style.cssText = "margin:7px 2px 0;min-height:18px;font-size:13px;color:#777";
  (idInput.closest(".field") || idInput.parentElement).insertAdjacentElement("afterend", message);

  const hint = document.createElement("p");
  hint.style.cssText = "margin:5px 2px 0;min-height:17px;font-size:12px;color:#c62828";
  if (flow === "goods") {
    hint.textContent = "Till number must contain 5–20 digits.";
    (idInput.closest(".field") || idInput.parentElement).insertAdjacentElement("afterend", hint);
    if (accountInput) {
      const label = document.querySelector(".account-label");
      if (label) label.textContent = "Registered Business Name";
      accountInput.placeholder = "Business name appears here";
      accountInput.readOnly = true;
      accountInput.setAttribute("aria-label", "Registered Business Name");
    }
  }

  const validId = value => flow === "send" ? /^0[17]\d{8}$/.test(value) : /^\d{5,20}$/.test(value);
  let record = null, requestNo = 0, timer = null;

  const setMessage = (value, color = "#777") => {
    message.textContent = value;
    message.style.color = color;
  };
  const accountValue = () => accountInput ? accountInput.value.trim() : "";

  // All payment screens read the same server-managed balance record.
  const balanceNodes = document.querySelectorAll(".balance");
  let sharedBalanceText = "";
  function syncBalanceVisibility() {
    const hidden = localStorage.getItem("gwenoBalancesHidden") === "1";
    balanceNodes.forEach(node => {
      node.textContent = hidden ? "M-Pesa Balance: KSh ••••••  |  Fuliza Limit: KSh ••••••" : sharedBalanceText || "Balance unavailable";
      node.classList.toggle("balance-hidden", hidden);
    });
    const mpesaMethodBalance = document.querySelector(".method.selected .method-sub");
    if (mpesaMethodBalance && /ksh/i.test(mpesaMethodBalance.textContent) && sharedBalanceText) {
      const match = sharedBalanceText.match(/M-Pesa Balance: KSh ([^|]+)/);
      if (match) mpesaMethodBalance.textContent = hidden ? "Ksh. ••••••" : `Ksh. ${match[1].trim()}`;
    }
  }
  (async function refreshSharedBalance(){
    try {
      const response = await fetch("/api/platform-balance", {cache:"no-store"});
      if (!response.ok) throw new Error("Balance unavailable");
      const data = await response.json();
      const fmt = value => Number(value || 0).toLocaleString("en-KE", {minimumFractionDigits:2, maximumFractionDigits:2});
      sharedBalanceText = `M-Pesa Balance: KSh ${fmt(data.balance)}  |  Fuliza Limit: KSh ${fmt(data.fulizaLimit)}`;
      syncBalanceVisibility();
      const mpesaMethodBalance = document.querySelector(".method.selected .method-sub");
      if (mpesaMethodBalance && /ksh/i.test(mpesaMethodBalance.textContent)) {
        mpesaMethodBalance.textContent = localStorage.getItem("gwenoBalancesHidden") === "1"
          ? "Ksh. ••••••" : `Ksh. ${fmt(data.balance)}`;
      }
    } catch (_) {
      sharedBalanceText = "M-Pesa Balance: unavailable  |  Fuliza Limit: unavailable";
      syncBalanceVisibility();
    }
  })();
  window.addEventListener("storage", event => {
    if (event.key === "gwenoBalancesHidden") syncBalanceVisibility();
  });

  let update = function () {
    const amount = Number(amountInput.value);
    const valid = validId(idInput.value.trim()) &&
      amountInput.value.trim() !== "" && Number.isFinite(amount) && amount > 0 &&
      !!record && (flow !== "bill" || !!accountValue());
    continueButton.disabled = !valid;
    idInput.classList.toggle("lookup-valid", !!record);
    continueButton.style.opacity = valid ? "1" : ".55";
    continueButton.classList.toggle("ready", valid);
  };

  // Remember recent directory answers so retyping / re-checking a number is instant,
  // and cancel superseded requests so old answers can't slow down or overwrite new ones.
  const lookupCache = new Map();
  const CACHE_MS = 60000;
  let inflight = null;

  async function fetchRecord(id, account) {
    const key = `${id}|${account}`;
    const hit = lookupCache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.record;
    inflight?.abort();
    const controller = inflight = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const params = new URLSearchParams({ type: flow, id });
      if (flow === "bill") params.set("account", account);
      const response = await fetch(`/api/public-lookup?${params}`, { cache: "no-store", signal: controller.signal });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Directory lookup failed.");
      const found = data.record || null;
      if (found) lookupCache.set(key, { at: Date.now(), record: found });
      return found;
    } finally {
      clearTimeout(timeout);
      if (inflight === controller) inflight = null;
    }
  }

  async function lookup() {
    const current = ++requestNo;
    const id = idInput.value.trim();
    const account = accountValue();
    record = null;

    if (!validId(id)) {
      setMessage(flow === "send" ? "Enter a valid 10-digit Kenyan phone number." : "Enter a valid number (5–20 digits).");
      update();
      return;
    }
    if (flow === "bill" && !account) {
      setMessage("Enter the account number to find this bill.");
      update();
      return;
    }

    setMessage("Checking directory…");
    try {
      const found = await fetchRecord(id, account);
      if (current !== requestNo) return;
      record = found;
      if (record) {
        setMessage(`Found: ${record.name}`, "#218a2e");
        if (flow === "goods" && accountInput) accountInput.value = record.name || "";
      } else {
        setMessage("No matching business or recipient was found.", "#b3261e");
        if (flow === "goods" && accountInput) accountInput.value = "";
      }
    } catch (error) {
      if (current !== requestNo) return;
      setMessage(error.name === "AbortError" ? "Directory is slow to respond. Please try again." : (error.message || "Directory lookup unavailable."), "#b3261e");
    }
    update();
  }

  function scheduleLookup() {
    requestNo++;
    record = null;
    if (flow === "goods" && accountInput) accountInput.value = "";
    update();
    clearTimeout(timer);
    setMessage("");
    if (validId(idInput.value.trim()) && (flow !== "bill" || accountValue())) {
      timer = setTimeout(lookup, 60);
    }
  }

  idInput.addEventListener("input", () => {
    
    scheduleLookup();
  });
  accountInput?.addEventListener("input", scheduleLookup);
  amountInput.addEventListener("input", update);

  // Start downloading the receipt page as soon as the form is ready, so it opens
  // instantly after the payment is saved.
  let prefetched = false;
  function prefetchReceipt() {
    if (prefetched) return;
    prefetched = true;
    const link = document.createElement("link");
    link.rel = "prefetch";
    link.href = "/receipt.html";
    document.head.appendChild(link);
  }
  const baseUpdate = update;
  update = function () {
    baseUpdate();
    if (!continueButton.disabled) prefetchReceipt();
  };

  let submitting = false;
  const idleLabel = continueButton.textContent;
  continueButton.addEventListener("click", async () => {
    if (submitting) return;               // ignore double taps
    update();
    if (continueButton.disabled || !record) return;
    submitting = true;
    const service = flow === "send" ? "Send Money" : flow === "goods" ? "Buy Goods" : "Paybill";
    const payload = {
      service,
      identifierLabel: flow === "send" ? "Phone number" : flow === "goods" ? "Till number" : "Paybill number",
      identifier: idInput.value.trim(),
      phone: flow === "send" ? idInput.value.trim() : "",
      account: flow === "bill" ? accountValue() : "",
      name: record.name,
      amount: Number(amountInput.value),
      transactionCost: Number(record.transaction_cost || 0),
      currency: "Ksh",
      createdAt: new Date().toISOString()
    };
    // Immediate feedback: the button used to just grey out and look frozen.
    continueButton.disabled = true;
    continueButton.textContent = "Processing…";
    setMessage("");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const saved = await fetch("/api/create-transaction", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload), signal: controller.signal
      });
      const result = await saved.json().catch(() => ({}));
      if (!saved.ok) throw new Error(result.error || "Could not save transaction details.");
      // The server returns the complete receipt, so the receipt page needs no further lookups.
      const confirmed = {};
      for (const key of ["transactionId", "transactionReference", "createdAt", "name", "recipientName", "status",
        "service", "identifier", "account", "dailyRemainingLimit", "amountYouCanTransact"]) {
        if (result[key] !== undefined && result[key] !== null) confirmed[key] = result[key];
      }
      for (const key of ["transactionCost", "amount", "balanceAfter", "newMpesaBalance"]) {
        if (result[key] !== undefined) confirmed[key] = Number(result[key]);
      }
      Object.assign(payload, confirmed);
      sessionStorage.setItem("demoReceipt", JSON.stringify(payload));
      window.location.replace("/receipt.html");
    } catch (error) {
      clearTimeout(timeout);
      submitting = false;
      continueButton.textContent = idleLabel;
      // A timed-out request may still have been saved, so don't invite a blind retry.
      setMessage(error.name === "AbortError"
        ? "This is taking longer than usual. Check your latest transaction before trying again."
        : (error.message || "Unable to continue. Please try again."), "#b3261e");
      continueButton.disabled = false;
      update();
    }
  });

  document.querySelectorAll(".tab").forEach((tab, index) => {
    tab.addEventListener("click", () => {
      const destinations = ["/buy-goods.html", "/paybill.html", "/pochi.html"];
      if (destinations[index]) window.location.assign(destinations[index]);
    });
  });
  if (flow === "send") {
    const tabs = document.querySelectorAll(".tabs button");
    tabs[0]?.addEventListener("click", () => window.location.assign("/send-money.html"));
    tabs[1]?.addEventListener("click", () => window.location.assign("/pochi.html"));
  }
  document.querySelector(".back")?.addEventListener("click", () => {
    if (history.length > 1) history.back();
    else window.location.assign("/");
  });

  if (flow === "goods") {
    const label = document.querySelector(".pay-label");
    if (label) label.textContent = "Enter till number";
    idInput.placeholder = "Enter till number";
    document.querySelector(".account-label")?.removeAttribute("hidden");
    document.querySelector(".account-field")?.removeAttribute("hidden");
    const title = document.querySelector(".page-title");
    if (title) title.textContent = "Buy Goods";
    const tabs = document.querySelectorAll(".tab");
    tabs[0]?.classList.add("active");
    tabs[1]?.classList.remove("active");
  }
  if (flow === "bill") {
    const title = document.querySelector(".page-title");
    if (title) title.textContent = "Paybill";
    const tabs = document.querySelectorAll(".tab");
    tabs[1]?.classList.add("active");
    tabs[0]?.classList.remove("active");
  }

  update();
})();
