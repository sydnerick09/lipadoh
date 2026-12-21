const crypto = require("crypto");
const COOKIE = "gweno_admin_session";
function isAdmin(req) {
  const password = process.env.ADMIN_PASSWORD || "";
  const raw = (req.headers.cookie || "").split(";").map(x => x.trim()).find(x => x.startsWith(COOKIE + "="));
  if (!password || !raw) return false;
  try {
    const token = decodeURIComponent(raw.slice(COOKIE.length + 1));
    const [expiry, signature] = token.split(".");
    const expected = crypto.createHmac("sha256", password).update(String(expiry)).digest("hex");
    return /^\d+$/.test(expiry || "") && Number(expiry) > Date.now() && typeof signature === "string" && signature.length === expected.length && crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  } catch { return false; }
}
async function supabase(path, options = {}) {
  const url = (process.env.SUPABASE_URL || "").replace(/\/+$/, ""), key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url) || !key) throw new Error("Configure SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel.");
  const response = await fetch(`${url}/rest/v1/${path}`, { ...options, headers: { apikey:key, Authorization:`Bearer ${key}`, "Content-Type":"application/json", ...(options.headers || {}) } });
  const raw = await response.text(); let data = null; try { data = raw ? JSON.parse(raw) : null; } catch {}
  if (!response.ok) throw new Error(data?.message || "Platform balance request failed.");
  return data;
}
module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  if (req.method !== "GET" && !isAdmin(req)) return res.status(401).json({ error:"Admin login required." });
  try {
    if (req.method === "GET") {
      const rows = await supabase("gweno_platform_balance?select=balance,available_for_lease,currency,updated_at&id=eq.1&limit=1");
      if (!rows?.[0]) return res.status(503).json({ error:"Platform balance is not initialized. Run the platform balance migration." });
      return res.status(200).json({ balance:Number(rows[0].balance), availableForLease:Number(rows[0].available_for_lease || 0), currency:rows[0].currency || "KES", updatedAt:rows[0].updated_at || null });
    }
    if (req.method === "POST") {
      const body = req.body || {}, action = String(body.action || ""), amount = Number(body.amount);
      if (!["add", "set", "lease_add", "lease_set"].includes(action) || !Number.isFinite(amount) || amount < 0 || amount > 100000000000 || (action !== "lease_set" && amount === 0)) return res.status(400).json({ error:"Enter a valid positive KES amount and choose Add or Set." });
      const result = await supabase("rpc/admin_adjust_platform_balance", { method:"POST", body:JSON.stringify({ p_action:action, p_amount:amount }) });
      const row = Array.isArray(result) ? result[0] : result;
      return res.status(200).json({ balance:Number(row?.balance ?? row?.new_balance), availableForLease:Number(row?.available_for_lease ?? 0), currency:"KES", action });
    }
    res.setHeader("Allow", "GET, POST"); return res.status(405).json({ error:"Method not allowed." });
  } catch (error) { return res.status(500).json({ error:error.message || "Could not update platform balance." }); }
};
