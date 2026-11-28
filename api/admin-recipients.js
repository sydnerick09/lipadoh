const crypto = require("crypto");
const COOKIE = "gweno_admin_session";

function isAdmin(req) {
  const password = process.env.ADMIN_PASSWORD || "";
  if (!password) return false;
  const raw = (req.headers.cookie || "").split(";").map(x => x.trim()).find(x => x.startsWith(COOKIE + "="));
  if (!raw) return false;
  try {
    const token = decodeURIComponent(raw.slice(COOKIE.length + 1));
    const [expiry, signature] = token.split(".");
    const expected = crypto.createHmac("sha256", password).update(String(expiry)).digest("hex");
    return /^\d+$/.test(expiry || "") && Number(expiry) > Date.now() &&
      typeof signature === "string" && signature.length === expected.length &&
      crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  } catch { return false; }
}
function validPhone(phone) { return /^0[17]\d{8}$/.test(phone); }
function config() {
  const url = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url) || !key) throw new Error("Configure SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel Production environment variables.");
  return {url,key};
}
async function supabase(path, options={}) {
  const {url,key}=config();
  const response=await fetch(url+"/rest/v1/"+path,{
    ...options,
    headers:{
      apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json",
      Prefer:options.prefer||"return=representation",...(options.headers||{})
    }
  });
  const body=await response.text();
  let data=null;try{data=body?JSON.parse(body):null;}catch{}
  if(!response.ok) throw new Error((data&&data.message)||"Supabase request failed ("+response.status+").");
  return data;
}
module.exports=async(req,res)=>{
  res.setHeader("Cache-Control","no-store");
  if(!isAdmin(req)) return res.status(401).json({error:"Admin login required."});
  try {
    if(req.method==="GET"){
      const recipients=await supabase("recipients?select=id,phone,recipient_name,transaction_cost,created_at&order=created_at.desc");
      return res.status(200).json({recipients});
    }
    if(req.method==="POST"){
      const body=req.body||{};
      const phone=String(body.phone||"").replace(/\D/g,"");
      const recipient_name=String(body.recipient_name||"").trim();
      const transaction_cost=Number(body.transaction_cost ?? 0);
      const oldPhone=body.old_phone?String(body.old_phone).replace(/\D/g,""):null;
      if(!validPhone(phone)) return res.status(400).json({error:"Enter a valid 10-digit Kenyan phone number starting with 07 or 01."});
      if(!Number.isFinite(transaction_cost)||transaction_cost<0) return res.status(400).json({error:"Transaction cost must be zero or greater."});
      if(!recipient_name||recipient_name.length>120) return res.status(400).json({error:"Recipient name is required (maximum 120 characters)."});
      if(oldPhone && oldPhone!==phone) await supabase("recipients?phone=eq."+encodeURIComponent(oldPhone),{method:"DELETE",prefer:"return=minimal"});
      const query="recipients?on_conflict=phone";
      const saved=await supabase(query,{method:"POST",prefer:"resolution=merge-duplicates,return=representation",body:JSON.stringify([{phone,recipient_name,name:recipient_name,transaction_cost,updated_at:new Date().toISOString()}])});
      return res.status(200).json({recipient:saved&&saved[0]||null});
    }
    if(req.method==="DELETE"){
      const phone=String(req.query&&req.query.phone||"").replace(/\D/g,"");
      if(!validPhone(phone)) return res.status(400).json({error:"Invalid phone number."});
      await supabase("recipients?phone=eq."+encodeURIComponent(phone),{method:"DELETE",prefer:"return=minimal"});
      return res.status(200).json({ok:true});
    }
    res.setHeader("Allow","GET, POST, DELETE");
    return res.status(405).json({error:"Method not allowed."});
  } catch(err) {
    return res.status(500).json({error:err.message||"Recipient directory request failed."});
  }
};
