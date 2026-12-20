const crypto = require("crypto");
const COOKIE = "gweno_admin_session";
function isAdmin(req) {
 const password=process.env.ADMIN_PASSWORD||""; const raw=(req.headers.cookie||"").split(";").map(x=>x.trim()).find(x=>x.startsWith(COOKIE+"=")); if(!password||!raw)return false;
 try { const token=decodeURIComponent(raw.slice(COOKIE.length+1)); const [expiry,signature]=token.split("."); const expected=crypto.createHmac("sha256",password).update(String(expiry)).digest("hex"); return /^\d+$/.test(expiry||"")&&Number(expiry)>Date.now()&&typeof signature==="string"&&signature.length===expected.length&&crypto.timingSafeEqual(Buffer.from(signature),Buffer.from(expected)); } catch { return false; }
}
module.exports=async(req,res)=>{
 res.setHeader("Cache-Control","no-store"); if(req.method!=="POST"){res.setHeader("Allow","POST");return res.status(405).json({error:"Method not allowed."});} if(!isAdmin(req))return res.status(401).json({error:"Admin login required."});
 try { const amount=Number(req.body?.amount),sender=String(req.body?.sender||"").trim(),reference=String(req.body?.reference||"").trim(); if(!Number.isFinite(amount)||amount<=0)return res.status(400).json({error:"Enter a valid amount received."}); if(!sender||sender.length>120)return res.status(400).json({error:"Enter a sender name (maximum 120 characters)."}); if(reference.length>80)return res.status(400).json({error:"Reference must be 80 characters or fewer."});
 const url=(process.env.SUPABASE_URL||"").replace(/\/+$/, ""),key=process.env.SUPABASE_SERVICE_ROLE_KEY||""; if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)||!key)throw new Error("Database connection is not configured.");
 const r=await fetch(url+"/rest/v1/rpc/record_platform_receipt",{method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify({p_amount:amount,p_sender:sender,p_reference:reference})}); const data=await r.json().catch(()=>null); if(!r.ok)throw new Error(data?.message||"Could not record incoming money."); const row=Array.isArray(data)?data[0]:data; return res.status(200).json({balance:Number(row.balance),amount:Number(row.amount)});
 } catch(e){return res.status(500).json({error:e.message||"Could not record incoming money."});}
};
