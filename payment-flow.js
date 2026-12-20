(() => {
  const flow = document.body.dataset.flow;
  if (!["send", "goods", "bill"].includes(flow)) return;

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
      if (label) label.textContent = "Account name (Business name)";
      accountInput.placeholder = "Business name appears here";
      accountInput.readOnly = true;
      accountInput.setAttribute("aria-label", "Account name (Business name)");
    }
  }

  const validId = value => flow === "send" ? /^0[17]\d{8}$/.test(value) : /^\d{5,20}$/.test(value);
  let record = null, requestNo = 0, timer = null;

  const setMessage = (value, color = "#777") => {
    message.textContent = value;
    message.style.color = color;
  };
  const accountValue = () => accountInput ? accountInput.value.trim() : "";

  // Keep the balance mask in sync with the home-screen eye toggle.
  const balanceNodes = document.querySelectorAll(".balance");
  function syncBalanceVisibility() {
    const hidden = localStorage.getItem("gwenoBalancesHidden") === "1";
    balanceNodes.forEach(node => {
      node.classList.toggle("balance-hidden", hidden);
      if (node.dataset.originalText === undefined) node.dataset.originalText = node.textContent;
      node.textContent = hidden ? "Balance: Ksh ******  - Fuliza: ******" : node.dataset.originalText;
    });
  }
  syncBalanceVisibility();
  (async function refreshSharedBalance(){
    try {
      const response = await fetch("/api/platform-balance", {cache:"no-store"});
      if (!response.ok) return;
      const data = await response.json();
      const amount = Number(data.balance);
      if (!Number.isFinite(amount)) return;
      const formatted = amount.toLocaleString("en-KE", {minimumFractionDigits:2, maximumFractionDigits:2});
      balanceNodes.forEach(node => {
        const label = node.textContent.toLowerCase().includes("available") ? "Available M-PESA balance: Ksh " : "Balance: Ksh ";
        node.dataset.originalText = label + formatted;
        node.textContent = localStorage.getItem("gwenoBalancesHidden") === "1" ? "Balance: Ksh ******  - Fuliza: ******" : node.dataset.originalText;
      });
    } catch (_) {}
  })();
  window.addEventListener("storage", event => {
    if (event.key === "gwenoBalancesHidden") syncBalanceVisibility();
  });

  function update() {
    const amount = Number(amountInput.value);
    const valid = validId(idInput.value.trim()) &&
      amountInput.value.trim() !== "" && Number.isFinite(amount) && amount > 0 &&
      !!record && (flow !== "bill" || !!accountValue());
    continueButton.disabled = !valid;
    idInput.classList.toggle("lookup-valid", !!record);
    continueButton.style.opacity = valid ? "1" : ".55";
    continueButton.classList.toggle("ready", valid);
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
      const params = new URLSearchParams({ type: flow, id });
      if (flow === "bill") params.set("account", account);
      const response = await fetch(`/api/public-lookup?${params}`, { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (current !== requestNo) return;
      if (!response.ok) throw new Error(data.error || "Directory lookup failed.");
      record = data.record || null;
      if (record) {
        setMessage(`Found: ${record.name}`, "#218a2e");
        if (flow === "goods" && accountInput) accountInput.value = record.name || "";
      } else {
        setMessage("No matching business or recipient was found.", "#b3261e");
        if (flow === "goods" && accountInput) accountInput.value = "";
      }
    } catch (error) {
      if (current === requestNo) setMessage(error.message || "Directory lookup unavailable.", "#b3261e");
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
      timer = setTimeout(lookup, 90);
    }
  }

  idInput.addEventListener("input", () => {
    
    scheduleLookup();
  });
  accountInput?.addEventListener("input", scheduleLookup);
  amountInput.addEventListener("input", update);

  continueButton.addEventListener("click", async () => {
    update();
    if (continueButton.disabled || !record) return;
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
    continueButton.disabled = true;
    try {
      const saved = await fetch("/api/create-transaction", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const result = await saved.json().catch(() => ({}));
      if (!saved.ok) throw new Error(result.error || "Could not save transaction details.");
      if (result.transactionId) payload.transactionId = result.transactionId;
      if (result.transactionReference) payload.transactionReference = result.transactionReference;
      if (result.createdAt) payload.createdAt = result.createdAt;
      if (result.name) payload.name = result.name;
      if (result.transactionCost !== undefined) payload.transactionCost = Number(result.transactionCost);
      if (result.amount !== undefined) payload.amount = Number(result.amount);
      if (result.balanceAfter !== undefined) payload.balanceAfter = Number(result.balanceAfter);
      if (result.newMpesaBalance !== undefined) payload.newMpesaBalance = Number(result.newMpesaBalance);
      if (result.balanceAfter !== undefined) payload.balanceAfter = Number(result.balanceAfter);
      sessionStorage.setItem("demoReceipt", JSON.stringify(payload));
      window.location.replace("/receipt.html");
    } catch (error) {
      setMessage(error.message || "Unable to continue. Please try again.", "#b3261e");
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
