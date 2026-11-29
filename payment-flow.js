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

  const validId = value => flow === "send" ? /^0[17]\d{8}$/.test(value) : /^\d{5,20}$/.test(value);
  let record = null, requestNo = 0, timer = null;

  const setMessage = (value, color = "#777") => {
    message.textContent = value;
    message.style.color = color;
  };
  const accountValue = () => accountInput ? accountInput.value.trim() : "";

  function update() {
    const amount = Number(amountInput.value);
    const valid = validId(idInput.value.trim()) &&
      amountInput.value.trim() !== "" && Number.isFinite(amount) && amount > 0 &&
      !!record && (flow !== "bill" || !!accountValue());
    continueButton.disabled = !valid;
    continueButton.style.opacity = valid ? "1" : ".55";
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
      if (record) setMessage(`Found: ${record.name}`, "#218a2e");
      else setMessage("No matching business or recipient was found.", "#b3261e");
    } catch (error) {
      if (current === requestNo) setMessage(error.message || "Directory lookup unavailable.", "#b3261e");
    }
    update();
  }

  function scheduleLookup() {
    requestNo++;
    record = null;
    update();
    clearTimeout(timer);
    setMessage("");
    if (validId(idInput.value.trim()) && (flow !== "bill" || accountValue())) {
      timer = setTimeout(lookup, 250);
    }
  }

  idInput.addEventListener("input", () => {
    idInput.value = idInput.value.replace(/\D/g, "").slice(0, flow === "send" ? 10 : 20);
    scheduleLookup();
  });
  accountInput?.addEventListener("input", scheduleLookup);
  amountInput.addEventListener("input", update);

  continueButton.addEventListener("click", () => {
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
    sessionStorage.setItem("demoReceipt", JSON.stringify(payload));
    window.location.assign("/receipt.html");
  });

  document.querySelectorAll(".tab").forEach((tab, index) => {
    tab.addEventListener("click", () => {
      const destinations = ["/buy-goods", "/paybill", "/pochi"];
      if (destinations[index]) window.location.assign(destinations[index]);
    });
  });
  document.querySelector(".back")?.addEventListener("click", () => {
    if (history.length > 1) history.back();
    else window.location.assign("/");
  });

  if (flow === "goods") {
    const label = document.querySelector(".pay-label");
    if (label) label.textContent = "Enter till number";
    idInput.placeholder = "Enter till number";
    document.querySelector(".account-label")?.setAttribute("hidden", "");
    document.querySelector(".account-field")?.setAttribute("hidden", "");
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
