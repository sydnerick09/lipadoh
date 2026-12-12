const { randomInt } = require("crypto");
const REFERENCE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
function createTransactionReference() {
  let suffix = "";
  for (let i = 0; i < 6; i++) suffix += REFERENCE_ALPHABET[randomInt(REFERENCE_ALPHABET.length)];
  return `DEMO${suffix}`;
}
const URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
async function db(path, options={}) {
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(URL) || !KEY) throw new Error("Database connection is not configured.");
  const r = await fetch(`${URL}/rest/v1/${path}`, { ...options, headers: {
    apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json",
    Prefer: "return=representation", ...(options.headers || {})
  }});
  const data = await r.json().catch(()=>null);
  if (!r.ok) throw new Error(data?.message || "Database request failed.");
  return data;
}
module.exports = async (req,res) => {
  res.setHeader("Cache-Control","no-store");
  if (req.method !== "POST") { res.setHeader("Allow","POST"); return res.status(405).json({error:"Method not allowed."}); }
  try {
    const b=req.body||{}, service=String(b.service||""), id=String(b.identifier||"").trim();
    const account=String(b.account||"").trim(), amount=Number(b.amount);
    const map={
      "Send Money":{table:"recipients",field:"phone",name:"recipient_name",valid:/^0[17]\d{8}$/},
      "Pochi la Biashara":{table:"recipients",field:"phone",name:"recipient_name",valid:/^0[17]\d{8}$/},
      "Buy Goods":{table:"buy_goods",field:"till_number",name:"business_name",valid:/^\d{5,20}$/},
      "Paybill":{table:"pay_bills",field:"paybill_number",name:"business_name",valid:/^\d{5,20}$/}
    };
    const cfg=map[service];
    if(!cfg || !cfg.valid.test(id) || !Number.isFinite(amount) || amount<=0) return res.status(400).json({error:"Invalid transaction details."});
    if(service==="Paybill" && (!account || account.length>80)) return res.status(400).json({error:"A valid Paybill account number is required."});
    const filters=[`select=${cfg.name},transaction_cost`,`${cfg.field}=eq.${encodeURIComponent(id)}`];
    if(service==="Paybill") filters.push(`account_number=eq.${encodeURIComponent(account)}`);
    const found=await db(`${cfg.table}?${filters.join("&")}`,{headers:{Prefer:"return=representation"}});
    const record=found?.[0];
    if(!record) return res.status(422).json({error:"The directory record could not be verified. Check the details and try again."});
    // Generate the transaction reference once on the server and persist it with this record.
    const transactionReference = createTransactionReference();
    const row={
      transaction_reference: transactionReference,
      service, identifier_label:String(b.identifierLabel||"").slice(0,40), identifier:id,
      account_number:service==="Paybill"?account:null, recipient_name:record[cfg.name],
      amount, transaction_cost:Number(record.transaction_cost||0), currency:"KES", status:"demo"
    };
    const saved=await db("gweno_transactions",{method:"POST",body:JSON.stringify([row])});
    return res.status(200).json({
      transactionId:saved?.[0]?.id||null,
      transactionReference:saved?.[0]?.transaction_reference||transactionReference,
      createdAt:saved?.[0]?.created_at||null,
      name:saved?.[0]?.recipient_name||record[cfg.name],
      transactionCost:Number(saved?.[0]?.transaction_cost ?? record.transaction_cost ?? 0),
      amount:Number(saved?.[0]?.amount ?? amount)
    });
  } catch(e) { return res.status(500).json({error:e.message||"Could not save transaction."}); }
};
