const crypto = require("crypto");
const COOKIE = "gweno_admin_session";

function isAdmin(req) {
  const password = process.env.ADMIN_PASSWORD || "";
  const raw = (req.headers.cookie || "").split(";").map(v => v.trim()).find(v => v.startsWith(COOKIE + "="));
  if (!password || !raw) return false;
  try {
    const token = decodeURIComponent(raw.slice(COOKIE.length + 1));
    const [expiry, signature] = token.split(".");
    const expected = crypto.createHmac("sha256", password).update(String(expiry)).digest("hex");
    return /^\d+$/.test(expiry || "") && Number(expiry) > Date.now() &&
      typeof signature === "string" && signature.length === expected.length &&
      crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  } catch { return false; }
}

const TABLES = {
  goods: { table: "buy_goods", id: "till_number", account: false },
  bill: { table: "pay_bills", id: "paybill_number", account: true },
  pochi: { table: "pochi_recipients", id: "phone", account: false, phone: true }
};

async function supabase(path, options = {}) {
  const url = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url) || !key) {
    throw new Error("Configure SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel.");
  }
  const response = await fetch(`${url}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
      ...(options.headers || {})
    }
  });
  const raw = await response.text();
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch {}
  if (!response.ok) throw new Error(data?.message || `Supabase request failed (${response.status}).`);
  return data;
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  if (!isAdmin(req)) return res.status(401).json({ error: "Admin login required." });

  const type = String(req.query.type || "");
  const cfg = TABLES[type];
  if (!cfg) return res.status(400).json({ error: "Invalid directory type." });

  try {
    if (req.method === "GET") {
      const records = await supabase(`${cfg.table}?select=*&order=created_at.desc`);
      return res.status(200).json({ records: records || [] });
    }

    if (req.method === "POST") {
      const body = req.body || {};
      const identifier = String(body.identifier || "").replace(/\D/g, "");
      const businessName = String(body.business_name || "").trim();
      const cost = Number(body.transaction_cost);
      const account = String(body.account_number || "").trim();

      if (cfg.phone ? !/^0[17]\d{8}$/.test(identifier) : !/^\d{5,20}$/.test(identifier)) {
        return res.status(400).json({ error: cfg.phone ? "Enter a valid 10-digit Kenyan phone number." : "Enter a valid 5–20 digit till or paybill number." });
      }
      if (!businessName || businessName.length > 140) {
        return res.status(400).json({ error: "Business name is required (maximum 140 characters)." });
      }
      if (!Number.isFinite(cost) || cost < 0) {
        return res.status(400).json({ error: "Transaction cost must be zero or greater." });
      }
      if (cfg.account && (!account || account.length > 80)) {
        return res.status(400).json({ error: "Enter a valid Paybill account number." });
      }

      const row = {
        [cfg.id]: identifier,
        ...(cfg.phone ? { recipient_name: businessName } : { business_name: businessName }),
        transaction_cost: cost,
        updated_at: new Date().toISOString()
      };
      if (cfg.account) row.account_number = account;
      const conflict = cfg.account ? "paybill_number,account_number" : cfg.id;
      const saved = await supabase(`${cfg.table}?on_conflict=${conflict}`, {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=representation" },
        body: JSON.stringify([row])
      });
      return res.status(200).json({ record: saved?.[0] || null });
    }

    if (req.method === "DELETE") {
      const identifier = String(req.query.id || "").replace(/\D/g, "");
      const account = String(req.query.account || "").trim();
      if (cfg.phone ? !/^0[17]\d{8}$/.test(identifier) : !/^\d{5,20}$/.test(identifier)) {
        return res.status(400).json({ error: "Invalid directory number." });
      }
      if (cfg.account && (!account || account.length > 80)) {
        return res.status(400).json({ error: "Paybill account number is required for deletion." });
      }
      const filters = [`${cfg.id}=eq.${encodeURIComponent(identifier)}`];
      if (cfg.account) filters.push(`account_number=eq.${encodeURIComponent(account)}`);
      await supabase(`${cfg.table}?${filters.join("&")}`, {
        method: "DELETE",
        headers: { Prefer: "return=minimal" }
      });
      return res.status(200).json({ ok: true });
    }

    res.setHeader("Allow", "GET, POST, DELETE");
    return res.status(405).json({ error: "Method not allowed." });
  } catch (error) {
    console.error("Admin directory error:", error);
    return res.status(500).json({ error: error.message || "Directory operation failed." });
  }
};
