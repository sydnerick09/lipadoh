const { db, configured } = require("./_lib/supabase");

const CONFIG = {
  send: { table: "recipients", field: "phone", name: "recipient_name", valid: /^0[17]\d{8}$/ },
  pochi: { table: "pochi_recipients", field: "phone", name: "recipient_name", valid: /^0[17]\d{8}$/ },
  goods: { table: "buy_goods", field: "till_number", name: "business_name", valid: /^\d{5,20}$/ },
  bill: { table: "pay_bills", field: "paybill_number", name: "business_name", valid: /^\d{5,20}$/ }
};

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed." });
  }

  const type = String(req.query.type || "");
  const id = String(req.query.id || "").trim();
  const account = String(req.query.account || "").trim();
  const config = CONFIG[type];

  if (!config || !config.valid.test(id) || (type === "bill" && (!account || account.length > 80))) {
    return res.status(400).json({ error: "Enter a valid directory number" + (type === "bill" ? " and account number." : ".") });
  }
  if (!configured()) {
    return res.status(503).json({ error: "Supabase directory connection is not configured." });
  }

  const params = new URLSearchParams({
    select: `${config.name},transaction_cost`,
    [config.field]: `eq.${id}`,
    limit: "1"
  });
  if (type === "bill") params.set("account_number", `eq.${account}`);

  try {
    const primary = db(`${config.table}?${params}`);
    let row;

    if (type === "pochi") {
      // Older entries may live in the main recipient directory. Query both
      // directories at once so a miss on the first never costs a second trip.
      const fallback = db(`recipients?select=recipient_name,transaction_cost&phone=eq.${encodeURIComponent(id)}&limit=1`)
        .catch(() => null);
      const [found, old] = await Promise.all([primary, fallback]);
      const hit = found?.[0] || old?.[0] || null;
      row = hit ? { name: hit.recipient_name, transaction_cost: hit.transaction_cost } : null;
    } else {
      const found = await primary;
      const hit = found?.[0] || null;
      row = hit ? { name: hit[config.name], transaction_cost: hit.transaction_cost } : null;
    }

    return res.status(200).json({
      record: row ? { name: row.name || "", transaction_cost: Number(row.transaction_cost || 0) } : null
    });
  } catch (error) {
    console.error("Directory lookup error:", error.message);
    if (error.status && error.status < 500) {
      return res.status(502).json({ error: "Directory lookup failed. Please try again." });
    }
    return res.status(503).json({ error: "Directory service is temporarily unavailable." });
  }
};
