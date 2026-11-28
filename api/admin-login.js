const crypto = require("crypto");
const COOKIE = "gweno_admin_session";
function secret() { return process.env.ADMIN_PASSWORD || ""; }
function sign(value) { return crypto.createHmac("sha256", secret()).update(value).digest("hex"); }
module.exports = (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const password = secret();
  if (!password) return res.status(500).json({ error: "ADMIN_PASSWORD is not configured." });
  const supplied = String((req.body && req.body.password) || "");
  const a = Buffer.from(supplied);
  const b = Buffer.from(password);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: "Invalid password." });
  const expiry = Date.now() + 8 * 60 * 60 * 1000;
  const payload = String(expiry);
  const token = payload + "." + sign(payload);
  res.setHeader("Set-Cookie", `${COOKIE}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=28800`);
  return res.status(200).json({ ok: true });
};
