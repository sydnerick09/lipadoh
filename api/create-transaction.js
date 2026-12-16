const { randomInt } = require("crypto");
const REFERENCE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const OPENING_BALANCE = Number(process.env.DEMO_OPENING_BALANCE_KSH ?? 50000);
const DAILY_LIMIT = Number(process.env.DEMO_DAILY_LIMIT_KSH ?? 500000);

function createTransactionReference() {
  let suffix = "";
  for (let i = 0; i < 6; i++) suffix += REFERENCE_ALPHABET[randomInt(REFERENCE_ALPHABET.length)];
  return `ULBH${suffix}`;
}
async function db(path, options = {}) {
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(URL) || !KEY) throw new Error("Database connection is not configured.");
  const r = await fetch(`${URL}/rest/v1/${path}`, { ...options, headers: {
    apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json",
    Prefer: "return=representation", ...(options.headers || {})
  }});
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error(data?.message || "Database request failed.");
  return data;
}
const kenyaDay = value => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit"
}).format(new Date(value));
function transactionSnapshot(row, history) {
  const stamp = row.created_at;
  const ordered = history.filter(x => new Date(x.created_at) <= new Date(stamp));
  const prior = ordered.filter(x => new Date(x.created_at) < new Date(stamp));
  const spentBefore = prior.reduce((sum, x) => sum + Number(x.amount || 0) + Number(x.transaction_cost || 0), 0);
  const sameDay = ordered.filter(x => kenyaDay(x.created_at) === kenyaDay(stamp));
  const dailySpent = sameDay.reduce((sum, x) => sum + Number(x.amount || 0) + Number(x.transaction_cost || 0), 0);
  const balanceAfter = OPENING_BALANCE - spentBefore - Number(row.amount || 0) - Number(row.transaction_cost || 0);
  const dailyRemainingLimit = Math.max(0, DAILY_LIMIT - dailySpent);
  return {
    transactionId: row.id, transactionReference: row.transaction_reference,
    status: row.status === "completed" ? "Confirmed" : row.status === "failed" ? "Failed" : "Demo recorded",
    senderName: row.sender_name || null, recipientPhone: row.service === "Pochi la Biashara" || row.service === "Send Money" ? row.identifier : null,
    amount: Number(row.amount), name: row.recipient_name, recipientName: row.recipient_name,
    transactionCost: Number(row.transaction_cost || 0), createdAt: stamp,
    transactionDate: stamp, transactionTime: stamp,
    balanceAfter, newMpesaBalance: balanceAfter,
    dailyRemainingLimit, amountYouCanTransact: dailyRemainingLimit,
    service: row.service, identifier: row.identifier, account: row.account_number || null,
    isDemo: true, currency: "KES"
  };
}
async function getSnapshot(id) {
  const found = await db(`gweno_transactions?select=*&id=eq.${encodeURIComponent(id)}&limit=1`);
  const row = found?.[0];
  if (!row) return null;
  const history = await db(`gweno_transactions?select=id,amount,transaction_cost,created_at&created_at=lte.${encodeURIComponent(row.created_at)}&order=created_at.asc`);
  return transactionSnapshot(row, history || []);
}
module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method === "GET") {
      if (String(req.query?.latest || "") === "1") {
        const latestRows = await db("gweno_transactions?select=*&order=created_at.desc&limit=1");
        const latest = latestRows?.[0];
        if (!latest?.id) return res.status(404).json({ error: "No backend-generated transaction is available yet." });
        const snapshot = await getSnapshot(latest.id);
        return snapshot ? res.status(200).json(snapshot) : res.status(404).json({ error: "Latest transaction could not be retrieved." });
      }
      const id = String(req.query?.transactionId || "");
      if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: "A valid demo transaction ID is required." });
      const snapshot = await getSnapshot(id);
      return snapshot ? res.status(200).json(snapshot) : res.status(404).json({ error: "Demo transaction not found." });
    }
    if (req.method !== "POST") { res.setHeader("Allow", "GET, POST"); return res.status(405).json({ error: "Method not allowed." }); }
    const b = req.body || {}, service = String(b.service || ""), id = String(b.identifier || "").trim();
    const account = String(b.account || "").trim(), amount = Number(b.amount);
    const map = {
      "Send Money": { table: "recipients", field: "phone", name: "recipient_name", valid: /^0[17]\d{8}$/ },
      "Pochi la Biashara": { table: "recipients", field: "phone", name: "recipient_name", valid: /^0[17]\d{8}$/ },
      "Buy Goods": { table: "buy_goods", field: "till_number", name: "business_name", valid: /^\d{5,20}$/ },
      "Paybill": { table: "pay_bills", field: "paybill_number", name: "business_name", valid: /^\d{5,20}$/ }
    };
    const cfg = map[service];
    if (!cfg || !cfg.valid.test(id) || !Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: "Invalid transaction details." });
    if (service === "Paybill" && (!account || account.length > 80)) return res.status(400).json({ error: "A valid Paybill account number is required." });
    const filters = [`select=${cfg.name},transaction_cost`, `${cfg.field}=eq.${encodeURIComponent(id)}`];
    if (service === "Paybill") filters.push(`account_number=eq.${encodeURIComponent(account)}`);
    const found = await db(`${cfg.table}?${filters.join("&")}`);
    const record = found?.[0];
    if (!record) return res.status(422).json({ error: "The directory record could not be verified. Check the details and try again." });
    const transactionReference = createTransactionReference();
    const row = {
      transaction_reference: transactionReference, service,
      identifier_label: String(b.identifierLabel || "").slice(0, 40), identifier: id,
      account_number: service === "Paybill" ? account : null,
      recipient_name: record[cfg.name], amount,
      transaction_cost: Number(record.transaction_cost || 0), currency: "KES", status: "demo"
    };
    const saved = await db("gweno_transactions", { method: "POST", body: JSON.stringify([row]) });
    const created = saved?.[0];
    if (!created?.id) throw new Error("The demonstration transaction could not be saved.");
    const snapshot = await getSnapshot(created.id);
    if (!snapshot) throw new Error("The saved demonstration transaction could not be retrieved.");
    return res.status(201).json(snapshot);
  } catch (e) { return res.status(500).json({ error: e.message || "Could not save transaction." }); }
};
