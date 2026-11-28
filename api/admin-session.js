const crypto = require("crypto");
const COOKIE = "gweno_admin_session";
module.exports = (req, res) => {
  const password = process.env.ADMIN_PASSWORD || "";
  if (!password) return res.status(500).json({ authenticated: false });
  const raw = (req.headers.cookie || "").split(";").map(x => x.trim()).find(x => x.startsWith(COOKIE + "="));
  if (!raw) return res.status(200).json({ authenticated: false });
  const token = decodeURIComponent(raw.slice(COOKIE.length + 1));
  const [expiry, signature] = token.split(".");
  const expected = crypto.createHmac("sha256", password).update(String(expiry)).digest("hex");
  const valid = /^\\d+$/.test(expiry || "") && Number(expiry) > Date.now() &&
    typeof signature === "string" && signature.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  return res.status(200).json({ authenticated: valid });
};
