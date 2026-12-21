// Shared Supabase REST helper for the Vercel API routes.
// - Validates configuration once per call (cheap) instead of in every route.
// - Enforces a hard timeout so a slow database never leaves a customer waiting
//   until Vercel kills the function.
// - Retries idempotent reads once on transient failures (network error, 5xx).
//   Writes / RPCs are NEVER retried, so a payment can't be recorded twice.
const BASE = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const READ_TIMEOUT_MS = Number(process.env.DB_READ_TIMEOUT_MS || 5000);
const WRITE_TIMEOUT_MS = Number(process.env.DB_WRITE_TIMEOUT_MS || 8000);

function configured() {
  return /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(BASE) && !!KEY;
}

async function once(path, options, timeoutMs) {
  const response = await fetch(`${BASE}/rest/v1/${path}`, {
    ...options,
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      apikey: KEY,
      Authorization: `Bearer ${KEY}`,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(data?.message || data?.details || "Database request failed.");
    error.status = response.status;
    throw error;
  }
  return data;
}

async function db(path, options = {}) {
  if (!configured()) throw new Error("Database connection is not configured.");
  const isRead = !options.method || options.method === "GET";
  if (!isRead) return once(path, options, WRITE_TIMEOUT_MS);
  try {
    return await once(path, options, READ_TIMEOUT_MS);
  } catch (error) {
    // Retry once, only for transient problems (timeouts, network errors, 5xx).
    if (error.status && error.status < 500) throw error;
    return once(path, options, READ_TIMEOUT_MS);
  }
}

module.exports = { db, configured };
