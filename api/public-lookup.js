const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed." });
  }

  const type = String(req.query.type || "");
  const id = String(req.query.id || "").trim();
  const account = String(req.query.account || "").trim();
  const config = {
    send: { table: "recipients", field: "phone", name: "recipient_name", valid: /^0[17]\d{8}$/ },
    pochi: { table: "pochi_recipients", field: "phone", name: "recipient_name", valid: /^0[17]\d{8}$/ },
    goods: { table: "buy_goods", field: "till_number", name: "business_name", valid: /^\d{5,20}$/ },
    bill: { table: "pay_bills", field: "paybill_number", name: "business_name", valid: /^\d{5,20}$/ }
  }[type];

  if (!config || !config.valid.test(id) || (type === "bill" && (!account || account.length > 80))) {
    return res.status(400).json({ error: "Enter a valid directory number" + (type === "bill" ? " and account number." : ".") });
  }
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(SUPABASE_URL) || !SUPABASE_KEY) {
    return res.status(503).json({ error: "Supabase directory connection is not configured." });
  }

  const params = new URLSearchParams({
    select: `${config.name},transaction_cost`,
    [config.field]: `eq.${id}`,
    limit: "1"
  });
  if (type === "bill") params.set("account_number", `eq.${account}`);

  try {
    let response = await fetch(`${SUPABASE_URL}/rest/v1/${config.table}?${params}`, {
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` }
    });
    let body = await response.json().catch(() => null);

    // Pochi entries may have been saved in either the dedicated Pochi directory
    // or the main recipient directory in earlier versions of the admin panel.
    if (response.ok && type === "pochi" && (!Array.isArray(body) || body.length === 0)) {
      const fallback = new URLSearchParams({
        select: "recipient_name,transaction_cost",
        phone: `eq.${id}`,
        limit: "1"
      });
      response = await fetch(`${SUPABASE_URL}/rest/v1/recipients?${fallback}`, {
        headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` }
      });
      body = await response.json().catch(() => null);
      if (response.ok && Array.isArray(body) && body.length) {
        body = body.map(row => ({ recipient_name: row.recipient_name, transaction_cost: row.transaction_cost }));
        config.name = "recipient_name";
      }
    }
    if (!response.ok) {
      console.error("Supabase directory lookup failed:", response.status, body?.message || "");
      return res.status(502).json({ error: "Directory lookup failed. Please try again." });
    }
    const row = Array.isArray(body) ? body[0] : null;
    return res.status(200).json({
      record: row ? {
        name: row[config.name] || "",
        transaction_cost: Number(row.transaction_cost || 0)
      } : null
    });
  } catch (error) {
    console.error("Directory lookup error:", error);
    return res.status(503).json({ error: "Directory service is temporarily unavailable." });
  }
};
