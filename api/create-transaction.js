const { randomInt } = require("crypto");
const REFERENCE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const DAILY_LIMIT = Number(process.env.DEMO_DAILY_LIMIT_KSH ?? 500000);
function createTransactionReference() { let suffix=""; for(let i=0;i<6;i++) suffix+=REFERENCE_ALPHABET[randomInt(REFERENCE_ALPHABET.length)]; return `ULBH${suffix}`; }
async function db(path, options={}) {
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(URL) || !KEY) throw new Error("Database connection is not configured.");
  const r=await fetch(`${URL}/rest/v1/${path}`,{...options,headers:{apikey:KEY,Authorization:`Bearer ${KEY}`,"Content-Type":"application/json",Prefer:"return=representation",...(options.headers||{})}});
  const data=await r.json().catch(()=>null); if(!r.ok) throw new Error(data?.message || data?.details || "Database request failed."); return data;
}
const kenyaDay=value=>new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Nairobi",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(value));
function feeFor(amount) {
  if(amount<=200) return 0;
  if(amount<=500) return 7;
  if(amount<=1000) return 13;
  if(amount<=1500) return 23;
  if(amount<=2500) return 33;
  return 50;
}
async function getSnapshot(id) {
  const found=await db(`gweno_transactions?select=*&id=eq.${encodeURIComponent(id)}&limit=1`), row=found?.[0];
  if(!row) return null;
  const history=await db(`gweno_transactions?select=amount,transaction_cost,created_at,service&service=neq.Money%20Received&created_at=gte.${encodeURIComponent(new Date(new Date(row.created_at).setHours(0,0,0,0)).toISOString())}&created_at=lte.${encodeURIComponent(row.created_at)}`);
  const dailySpent=(history||[]).reduce((s,x)=>s+Number(x.amount||0)+Number(x.transaction_cost||0),0);
  const balanceAfter=Number(row.balance_after ?? 0);
  return { transactionId:row.id, transactionReference:row.transaction_reference, status:row.status==="completed"?"Confirmed":"Pending", amount:Number(row.amount), name:row.recipient_name, recipientName:row.recipient_name, transactionCost:Number(row.transaction_cost||0), createdAt:row.created_at, transactionDate:row.created_at, transactionTime:row.created_at, balanceAfter, newMpesaBalance:balanceAfter, dailyRemainingLimit:Math.max(0,DAILY_LIMIT-dailySpent), amountYouCanTransact:Math.max(0,DAILY_LIMIT-dailySpent), service:row.service, direction:row.service==="Money Received"?"in":"out", identifier:row.identifier, account:row.account_number||null, isDemo:true, currency:"KES" };
}
module.exports=async(req,res)=>{
  res.setHeader("Cache-Control","no-store, no-cache, must-revalidate");
  try {
    if(req.method==="GET") { const latest=String(req.query?.latest||"")==="1"; let id=String(req.query?.transactionId||""); if(latest){const rows=await db("gweno_transactions?select=id&order=created_at.desc&limit=1");id=rows?.[0]?.id||"";} if(!/^[0-9a-f-]{36}$/i.test(id)) return res.status(404).json({error:"No demo transaction found."}); const snapshot=await getSnapshot(id); return snapshot?res.status(200).json(snapshot):res.status(404).json({error:"Demo transaction not found."}); }
    if(req.method!=="POST"){res.setHeader("Allow","GET, POST");return res.status(405).json({error:"Method not allowed."});}
    const b=req.body||{},service=String(b.service||""),id=String(b.identifier||"").trim(),account=String(b.account||"").trim(),amount=Number(b.amount);
    const map={"Send Money":{table:"recipients",field:"phone",name:"recipient_name",valid:/^0[17]\d{8}$/},"Pochi la Biashara":{table:"pochi_recipients",field:"phone",name:"recipient_name",valid:/^0[17]\d{8}$/},"Buy Goods":{table:"buy_goods",field:"till_number",name:"business_name",valid:/^\d{5,20}$/},"Paybill":{table:"pay_bills",field:"paybill_number",name:"business_name",valid:/^\d{5,20}$/}};
    const cfg=map[service]; if(!cfg||!cfg.valid.test(id)||!Number.isFinite(amount)||amount<=0||amount>250000) return res.status(400).json({error:"Enter a valid transaction amount (maximum KSh 250,000) and valid recipient details."});
    if(service==="Paybill"&&(!account||account.length>80)) return res.status(400).json({error:"A valid Paybill account number is required."});
    const filters=[`select=${cfg.name}`,`${cfg.field}=eq.${encodeURIComponent(id)}`]; if(service==="Paybill")filters.push(`account_number=eq.${encodeURIComponent(account)}`);
    let found=await db(`${cfg.table}?${filters.join("&")}`);
    let record=found?.[0] || null;

    // Older admin-panel entries may have been saved in the main recipients
    // directory before the dedicated Pochi directory was introduced. Accept
    // those existing records as a fallback so a saved phone number remains valid.
    if (!record && service === "Pochi la Biashara") {
      const legacy = await db(`recipients?select=recipient_name,name,transaction_cost&phone=eq.${encodeURIComponent(id)}&limit=1`);
      const row = legacy?.[0];
      if (row) record = {
        recipient_name: row.recipient_name || row.name || "",
        transaction_cost: row.transaction_cost
      };
    }

    if (!record) return res.status(422).json({error:"The directory record could not be verified. Check the details and try again."});
    const fee=feeFor(amount),reference=createTransactionReference();
    const rpc=await db("rpc/create_platform_transaction",{method:"POST",body:JSON.stringify({p_service:service,p_identifier_label:String(b.identifierLabel||"").slice(0,40),p_identifier:id,p_account_number:service==="Paybill"?account:null,p_recipient_name:record[cfg.name],p_amount:amount,p_transaction_cost:fee,p_transaction_reference:reference})});
    const row=Array.isArray(rpc)?rpc[0]:rpc; if(!row?.id) throw new Error("The demonstration transaction could not be saved.");
    const snapshot=await getSnapshot(row.id); return res.status(200).json(snapshot);
  } catch(e) { const message=e.message||"Could not save transaction."; const status=/Insufficient platform balance/i.test(message)?409:500; return res.status(status).json({error:message}); }
};
