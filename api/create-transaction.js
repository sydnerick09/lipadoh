const { randomInt } = require("crypto");
const fs = require("fs");
const path = require("path");
const { db } = require("./_lib/supabase");

const REFERENCE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const DAILY_LIMIT = Number(process.env.DEMO_DAILY_LIMIT_KSH ?? 500000);

const DIRECTORIES = {
  "Send Money": { table: "recipients", field: "phone", name: "recipient_name", valid: /^0[17]\d{8}$/ },
  "Pochi la Biashara": { table: "pochi_recipients", field: "phone", name: "recipient_name", valid: /^0[17]\d{8}$/ },
  "Buy Goods": { table: "buy_goods", field: "till_number", name: "business_name", valid: /^\d{5,20}$/ },
  "Paybill": { table: "pay_bills", field: "paybill_number", name: "business_name", valid: /^\d{5,20}$/ }
};

// Transaction references use Nairobi calendar dates, never the server's UTC date.
// Format: year code + month code + day code + seven cryptographically random characters.
const YEAR_CODES = "NOPQRSTUVW";
const MONTH_CODES = "ABCDEFGHIJKL";
const DAY_CODES = "123456789ABCDEFGHIJKLMNOPQRSTUV";

// The editable fixed character is configured in demo.html:
// <meta name="transaction-reference-fixed-character" content="H">
function fixedReferenceCharacter() {
  const html = fs.readFileSync(path.join(__dirname, "..", "demo.html"), "utf8");
  const match = html.match(/<meta\s+name=["']transaction-reference-fixed-character["']\s+content=["']([A-Z0-9])["']\s*\/?\s*>/i);
  if (!match) throw new Error("Invalid transaction reference fixed character in demo.html");
  return match[1].toUpperCase();
}

function nairobiDateParts(value = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi", year: "numeric", month: "numeric", day: "numeric"
  }).formatToParts(value);
  const get = type => Number(parts.find(part => part.type === type)?.value);
  return { year: get("year"), month: get("month"), day: get("day") };
}

function createTransactionReference(value = new Date()) {
  const { year, month, day } = nairobiDateParts(value);
  const yearCode = YEAR_CODES[year - 2019];
  const monthCode = MONTH_CODES[month - 1];
  const dayCode = DAY_CODES[day - 1];
  if (!yearCode) throw new Error("INVALID YEAR");
  if (!monthCode) throw new Error("INVALID MONTH - POSSIBLE FAKE");
  if (!dayCode) throw new Error("INVALID DATE - POSSIBLE FAKE");
  // Character 4 is read from the editable setting in demo.html.
  let suffix = fixedReferenceCharacter();
  for (let i = 0; i < 6; i++) suffix += REFERENCE_ALPHABET[randomInt(REFERENCE_ALPHABET.length)];
  const reference = `${yearCode}${monthCode}${dayCode}${suffix}`;
  if (reference.length !== 10) throw new Error("INVALID LENGTH");
  return reference;
}

function feeFor(amount) {
  if (amount <= 200) return 0;
  if (amount <= 500) return 7;
  if (amount <= 1000) return 13;
  if (amount <= 1500) return 23;
  if (amount <= 2500) return 33;
  return 50;
}

// Kenya is UTC+3 all year (no daylight saving). The daily limit resets at
// midnight Nairobi time, regardless of the server's own timezone (Vercel = UTC).
const kenyaDay = value => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit"
}).format(new Date(value));
const startOfKenyaDay = value => new Date(`${kenyaDay(value)}T00:00:00+03:00`).toISOString();

// Total spent (amount + fee) today up to `until`, excluding incoming money.
async function dailySpentUntil(until) {
  const since = startOfKenyaDay(until);
  const rows = await db(
    `gweno_transactions?select=amount,transaction_cost&service=neq.Money%20Received` +
    `&created_at=gte.${encodeURIComponent(since)}&created_at=lte.${encodeURIComponent(until)}`
  );
  return (rows || []).reduce((sum, x) => sum + Number(x.amount || 0) + Number(x.transaction_cost || 0), 0);
}

function buildSnapshot(row, dailySpent) {
  const balanceAfter = Number(row.balance_after ?? 0);
  const remaining = Math.max(0, DAILY_LIMIT - dailySpent);
  return {
    transactionId: row.id,
    transactionReference: row.transaction_reference,
    status: row.status === "completed" ? "Confirmed" : "Pending",
    amount: Number(row.amount),
    name: row.recipient_name,
    recipientName: row.recipient_name,
    transactionCost: Number(row.transaction_cost || 0),
    createdAt: row.created_at,
    transactionDate: row.created_at,
    transactionTime: row.created_at,
    balanceAfter,
    newMpesaBalance: balanceAfter,
    dailyRemainingLimit: remaining,
    amountYouCanTransact: remaining,
    service: row.service,
    direction: row.service === "Money Received" ? "in" : "out",
    identifier: row.identifier,
    account: row.account_number || null,
    isDemo: true,
    currency: "KES"
  };
}

// Used by GET requests (receipt refresh / message history): 2 queries.
async function snapshotFromRow(row) {
  return buildSnapshot(row, await dailySpentUntil(row.created_at));
}

async function findRecipient(service, cfg, id, account) {
  const selectedColumns = `${cfg.name},transaction_cost`;
  const filters = [`select=${selectedColumns}`, `${cfg.field}=eq.${encodeURIComponent(id)}`, "limit=1"];
  if (service === "Paybill") filters.push(`account_number=eq.${encodeURIComponent(account)}`);
  const primary = db(`${cfg.table}?${filters.join("&")}`);

  // Older admin-panel entries may have been saved in the main recipients
  // directory before the dedicated Pochi directory existed. Ask both at the
  // same time so a miss on the first table doesn't cost a second round trip.
  if (service !== "Pochi la Biashara") {
    const found = await primary;
    return found?.[0] || null;
  }
  const legacy = db(`recipients?select=recipient_name,name&phone=eq.${encodeURIComponent(id)}&limit=1`)
    .catch(() => null);
  const [found, old] = await Promise.all([primary, legacy]);
  if (found?.[0]) return found[0];
  const row = old?.[0];
  return row ? { recipient_name: row.recipient_name || row.name || "" } : null;
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  try {
    if (req.method === "GET") {
      const latest = String(req.query?.latest || "") === "1";
      const id = String(req.query?.transactionId || "");
      if (!latest && !/^[0-9a-f-]{36}$/i.test(id)) return res.status(404).json({ error: "No demo transaction found." });

      // One query returns the whole row (previously: id first, then the row again).
      const rows = await db(latest
        ? "gweno_transactions?select=*&order=created_at.desc&limit=1"
        : `gweno_transactions?select=*&id=eq.${encodeURIComponent(id)}&limit=1`);
      const row = rows?.[0];
      if (!row) return res.status(404).json({ error: latest ? "No demo transaction found." : "Demo transaction not found." });
      return res.status(200).json(await snapshotFromRow(row));
    }

    if (req.method !== "POST") {
      res.setHeader("Allow", "GET, POST");
      return res.status(405).json({ error: "Method not allowed." });
    }

    const b = req.body || {};
    const service = String(b.service || "");
    const id = String(b.identifier || "").trim();
    const account = String(b.account || "").trim();
    const amount = Number(b.amount);
    const cfg = DIRECTORIES[service];

    if (!cfg || !cfg.valid.test(id) || !Number.isFinite(amount) || amount <= 0 || amount > 250000) {
      return res.status(400).json({ error: "Enter a valid transaction amount (maximum KSh 250,000) and valid recipient details." });
    }
    if (service === "Paybill" && (!account || account.length > 80)) {
      return res.status(400).json({ error: "A valid Paybill account number is required." });
    }

    const record = await findRecipient(service, cfg, id, account);
    if (!record || !String(record[cfg.name] || "").trim()) {
      return res.status(422).json({ error: "The directory record could not be verified. Check the recipient details in the admin panel and try again." });
    }

    const configuredFee = Number(record.transaction_cost);
    const fee = Number.isFinite(configuredFee) && configuredFee >= 0 ? configuredFee : feeFor(amount);
    const rpc = await db("rpc/create_platform_transaction", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        p_service: service,
        p_identifier_label: String(b.identifierLabel || "").slice(0, 40),
        p_identifier: id,
        p_account_number: service === "Paybill" ? account : null,
        p_recipient_name: record[cfg.name],
        p_amount: amount,
        p_transaction_cost: fee,
        p_transaction_reference: createTransactionReference()
      })
    });
    const row = Array.isArray(rpc) ? rpc[0] : rpc;
    if (!row?.id) throw new Error("The demonstration transaction could not be saved.");

    // Fast path: after running speed-migration.sql the RPC already returns the
    // timestamp and today's spending, so the receipt needs NO further queries.
    if (row.created_at && row.daily_spent !== undefined) {
      return res.status(200).json(buildSnapshot({
        id: row.id,
        transaction_reference: row.transaction_reference,
        status: "completed",
        amount,
        recipient_name: record[cfg.name],
        transaction_cost: fee,
        created_at: row.created_at,
        balance_after: row.balance_after,
        service,
        identifier: id,
        account_number: service === "Paybill" ? account : null
      }, Number(row.daily_spent)));
    }

    // Compatible path (migration not run yet): fetch the saved row and today's
    // spending at the same time instead of one after the other.
    const [saved, spent] = await Promise.all([
      db(`gweno_transactions?select=*&id=eq.${encodeURIComponent(row.id)}&limit=1`),
      dailySpentUntil(new Date().toISOString())
    ]);
    if (!saved?.[0]) throw new Error("The demonstration transaction could not be saved.");
    return res.status(200).json(buildSnapshot(saved[0], spent));
  } catch (e) {
    const message = e.name === "TimeoutError"
      ? (req.method === "POST"
        ? "The server is taking longer than usual. Check your latest transaction before trying again."
        : "The server took too long to respond. Please try again.")
      : (e.message || "Could not save transaction.");
    const status = /Insufficient platform balance/i.test(message) ? 409 : e.name === "TimeoutError" ? 504 : 500;
    return res.status(status).json({ error: message });
  }
};
