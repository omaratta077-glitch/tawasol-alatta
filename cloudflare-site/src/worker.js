import { DurableObject } from "cloudflare:workers";
// Phase 1 security: profile/post media must never break out of an HTML src attribute.
// Accept only empty, internal /media/ paths, raster data URLs, or plain https URLs.
// SVG data URLs are rejected here because SVG can carry active content.
function validMediaValue(value,maxLength,kind="image"){
  if(typeof value!=="string")return null;
  if(value==="")return "";
  if(value.length>maxLength||/[\s"'`<>\\\u0000-\u001f\u007f]/.test(value))return null;
  if(value.startsWith("/media/")){
    const key=value.slice(7);
    return key.length<=300&&/^[a-z0-9_-]+\/[a-z0-9._-]+$/i.test(key)?value:null;
  }
  const dataPattern=kind==="video"
    ?/^data:video\/(?:mp4|webm|ogg);base64,[A-Za-z0-9+/]+={0,2}$/
    :/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;
  if(dataPattern.test(value))return value;
  if(value.length<=2048){
    try{
      const u=new URL(value);
      if(u.protocol==="https:"&&u.hostname&&!u.username&&!u.password)return value;
    }catch{}
  }
  return null;
}
// Best-effort per-IP quota guard for uncached YouTube API calls. Cached results
// stay public (they cost no quota) so existing web/Android callers keep working
// without a session token; only upstream-spending requests are limited.
const youtubeRateBuckets=new Map();
function youtubeRateLimited(request,bucket,limit,windowMs=60*60*1000){
  const ip=request.headers.get("cf-connecting-ip")||
    String(request.headers.get("x-forwarded-for")||"").split(",")[0].trim()||"unknown";
  const now=Date.now(),key=bucket+":"+ip;
  if(youtubeRateBuckets.size>10000){
    for(const [k,v] of youtubeRateBuckets)if(now-v.start>=windowMs)youtubeRateBuckets.delete(k);
  }
  let entry=youtubeRateBuckets.get(key);
  if(!entry||now-entry.start>=windowMs){entry={start:now,count:0};youtubeRateBuckets.set(key,entry);}
  entry.count++;
  return entry.count>limit;
}
// Phase 1 (Android): session token may arrive as Authorization: Bearer instead
// of in the URL query / JSON body. Legacy query/body tokens keep working during
// the transition so existing web and Android clients are not cut off.
function bearerToken(request){
  const match=/^Bearer\s+([^\s]+)$/i.exec(String(request.headers.get("authorization")||"").trim());
  return match?match[1]:"";
}
// Android sends X-App-Version (e.g. "1.0.292 (392)"). Accept and sanitise it for
// diagnostics only; no minimum version is enforced in Phase 1.
function appVersion(request){
  const value=String(request.headers.get("x-app-version")||"").trim();
  return /^[A-Za-z0-9 .()_-]{1,40}$/.test(value)?value:"";
}
// Call-signal whitelist: clients (web + Android 1.0.294) send type, callId,
// callType, signalId, optional reason, sdp {type,sdp} on offer/answer and
// candidate {candidate,sdpMid?,sdpMLineIndex?} on ice. Everything else the
// client claims (from/to/token/fromName/createdAt/...) is dropped; identity
// and time always come from the authenticated session and the server.
// Returns null for a signal that must be rejected, not stored or relayed.
const CALL_SIGNAL_TYPES=new Set([
  "call-request","call-ringing","call-accept","call-reject",
  "offer","answer","ice","hangup"
]);
// State signals whose side effects are gated on recordCallEvent applying them.
const CALL_STATE_TYPES=new Set(["call-request","call-accept","call-reject","hangup"]);
const CALL_SIGNAL_REASONS=new Set([
  "busy","rejected","permission-denied","error","no-answer","cancelled"
]);
function normalizeCallSignal(raw,from,to){
  if(!raw||typeof raw!=="object"||Array.isArray(raw))return null;
  const type=typeof raw.type==="string"?raw.type:"";
  if(!CALL_SIGNAL_TYPES.has(type))return null;
  let callId=raw.callId;
  if(callId===undefined||callId===null||callId===""){
    // Legacy callers may omit callId; mint one so the signal still has a
    // well-formed id instead of breaking them. A malformed id is rejected.
    callId=crypto.randomUUID();
  }else if(typeof callId!=="string"||!/^[A-Za-z0-9_-]{8,128}$/.test(callId)){
    return null;
  }
  const signal={
    type,
    callId,
    // Android's push reject/ringing path omits callType; default to audio.
    callType:raw.callType==="video"?"video":"audio",
    signalId:typeof raw.signalId==="string"&&/^[A-Za-z0-9_-]{8,128}$/.test(raw.signalId)
      ?raw.signalId:crypto.randomUUID(),
    from,
    to,
    createdAt:Date.now()
  };
  // Unknown reasons (e.g. web "timeout"/"media-unavailable") are dropped,
  // not fatal, so current clients keep working.
  if(CALL_SIGNAL_REASONS.has(raw.reason))signal.reason=raw.reason;
  if((type==="offer"||type==="answer")&&raw.sdp!==undefined&&raw.sdp!==null){
    const sdp=raw.sdp;
    if(!sdp||typeof sdp!=="object"||Array.isArray(sdp)||sdp.type!==type||
      typeof sdp.sdp!=="string"||!sdp.sdp||sdp.sdp.length>131072)return null;
    signal.sdp={type:sdp.type,sdp:sdp.sdp};
  }
  if(type==="ice"&&raw.candidate!==undefined&&raw.candidate!==null){
    const candidate=raw.candidate;
    if(!candidate||typeof candidate!=="object"||Array.isArray(candidate)||
      typeof candidate.candidate!=="string"||candidate.candidate.length>4096)return null;
    const clean={candidate:candidate.candidate};
    if(candidate.sdpMid!==undefined&&candidate.sdpMid!==null){
      if(typeof candidate.sdpMid!=="string"||candidate.sdpMid.length>256)return null;
      clean.sdpMid=candidate.sdpMid;
    }
    if(candidate.sdpMLineIndex!==undefined&&candidate.sdpMLineIndex!==null){
      if(!Number.isInteger(candidate.sdpMLineIndex)||
        candidate.sdpMLineIndex<0||candidate.sdpMLineIndex>1000)return null;
      clean.sdpMLineIndex=candidate.sdpMLineIndex;
    }
    signal.candidate=clean;
  }
  return signal;
}
// BEGIN نقل البريد عبر Google Apps Script (على الخادم فقط)
async function sendViaGoogleAppsScript(env,email,code,type,fetcher=fetch){
  const endpoint=String(env.GAS_EMAIL_WEBAPP_URL||"").trim();
  const secret=String(env.GAS_EMAIL_API_SECRET||"").trim();
  if(!endpoint||!secret)throw new Error("EMAIL_PROVIDER_NOT_CONFIGURED");
  let url;
  try{
    url=new URL(endpoint);
    if(url.protocol!=="https:"||url.hostname!=="script.google.com"||url.username||
      url.password||url.port||url.search||url.hash||
      !/^\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url.pathname))throw Error();
  }catch{throw new Error("EMAIL_PROVIDER_NOT_CONFIGURED");}
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||
     !/^\d{6}$/.test(code)||!["verify","reset","admin"].includes(type))
    throw new Error("EMAIL_SEND_FAILED");
  let response;
  try{
    response=await fetcher(url.href,{
      method:"POST",
      headers:{"Content-Type":"text/plain;charset=utf-8","Accept":"application/json"},
      body:JSON.stringify({secret,email,code,type}),
      redirect:"follow", // Apps Script ContentService redirects to googleusercontent.com.
      signal:AbortSignal.timeout(15000)
    });
  }catch{
    const err=new Error("EMAIL_SEND_FAILED");
    err.providerName="GoogleAppsScript";err.providerStatus=0;err.providerReason="GOOGLE_EMAIL_NETWORK";throw err;
  }
  let result;
  try{result=await response.json();}catch{result=null;}
  if(!response.ok||result?.ok!==true){
    const err=new Error("EMAIL_SEND_FAILED");
    err.providerName="GoogleAppsScript";err.providerStatus=response.status;
    // لا تغادر النقل إلا التصنيفات المدرجة؛ ولا تُرسل نص المزود
    // الذي قد يحتوي تفاصيل الطلب أو قيمًا سرية أو رموز تحقق.
    err.providerReason=result?.error==="Unauthorized"?"GOOGLE_EMAIL_SECRET_MISMATCH":
      [401,403].includes(response.status)?"GOOGLE_EMAIL_ACCESS_DENIED":
      !result?"GOOGLE_EMAIL_INVALID_RESPONSE":
      result.error==="Invalid input"?"GOOGLE_EMAIL_INVALID_INPUT":
      result.error==="Send failed"?"GOOGLE_EMAIL_SEND_FAILED":"";
    throw err;
  }
  return true;
}
// END نقل البريد عبر Google Apps Script

// BEGIN استيراد الكتالوج بنطاق محدود
const catalogIngest = (() => {
// تحديثات واردة ضمن النطاق المحدد فقط؛ لا يتصل بمصدر القنوات.
const json=(value,status=200)=>Response.json(value,{status,headers:{"cache-control":"no-store"}});
const canonical=value=>typeof value==="string"?value.normalize("NFKC").replace(/[^\p{L}\p{N}]/gu,"").toLowerCase():"";
const categoryKey=value=>typeof value==="string"?value.normalize("NFKC").replace(/[\s\p{Cf}()[\]{}]/gu,"").toLowerCase():"";
const id=value=>typeof value==="string"&&/^[1-9][0-9]{0,18}$/.test(value)&&BigInt(value)<=9223372036854775807n;
async function authorized(request,secret){
 if(typeof secret!=="string"||secret.length<32||secret.length>256)return false;
 const incoming=request.headers.get("authorization")||"";
 const expected="Bearer "+secret;
 const encode=new TextEncoder();
 const [a,b]=await Promise.all([incoming,expected].map(v=>crypto.subtle.digest("SHA-256",encode.encode(v))));
 const aa=new Uint8Array(a),bb=new Uint8Array(b);let diff=0;
 for(let i=0;i<aa.length;i++)diff|=aa[i]^bb[i];return diff===0;
}
function mergeCatalogIds(current,entries,previous={},options={}){
 if(!Array.isArray(entries)||entries.length<1||entries.length>40)throw Error("INVALID_LIST");
 const names=new Map(),ids=new Set();
 for(const entry of entries){
  if(!entry||!id(entry.id)||typeof entry.name!=="string"||!entry.name.trim()||entry.name.length>120||/[\u0000-\u001f\u007f<>]/.test(entry.name))throw Error("INVALID_ENTRY");
  const name=canonical(entry.name);
  if(names.has(name)||ids.has(entry.id))throw Error("DUPLICATE_ENTRY");
  names.set(name,entry.id);ids.add(entry.id);
 }
 if(!current||!Number.isSafeInteger(current.revision)||!Array.isArray(current.channels)||!Array.isArray(current.matches))throw Error("CATALOG_UNAVAILABLE");
 const next=structuredClone(current),bindings={...previous};
 const rebaseline=options.rebaseline===true;
 let changed=0,matched=0,skipped=0;
 let nameMatches=0,disabledMatches=0,manualOverrides=0,ambiguousMatches=0;
 const counts=new Map();
 for(const channel of next.channels)if(channel.format==="ytv"){const name=canonical(channel.name);counts.set(name,(counts.get(name)||0)+1);}
 // Owner-initiated one-time reconciliation: require a complete, unambiguous 1:1
 // YTV snapshot before replacing any previously overridden channel IDs.
 if(rebaseline){
  const ytv=next.channels.filter(c=>c.format==="ytv");
  if(ytv.length===0||ytv.length!==entries.length||ytv.some(c=>
   !c.enabled||counts.get(canonical(c.name))!==1||!names.has(canonical(c.name))))
   throw Error("REBASELINE_INCOMPLETE");
 }
 for(const channel of next.channels){
  const name=canonical(channel.name),source=names.get(name);
  if(channel.format!=="ytv"||!source)continue;
  nameMatches++;
  if(counts.get(name)!==1){ambiguousMatches++;skipped++;continue;}
  if(!channel.enabled){disabledMatches++;skipped++;continue;}
  if(bindings[channel.id]&&channel.streamUrl!==bindings[channel.id]&&!rebaseline){manualOverrides++;skipped++;continue;}
  matched++;if(channel.streamUrl!==source){channel.streamUrl=source;changed++;}
  bindings[channel.id]=source;
 }
 if(!matched){
  const failure=new Error("NO_MATCHING_CHANNELS");
  // Aggregates only: no channel identifiers, streaming addresses or credentials.
  failure.diagnostics={storedYtv:next.channels.filter(c=>c.format==="ytv").length,
   sourceRows:entries.length,nameMatches,disabledMatches,manualOverrides,ambiguousMatches};
  throw failure;
 }
 if(new Set(next.channels.map(c=>c.streamUrl)).size!==next.channels.length)throw Error("DUPLICATE_CHANNEL_ID");
 if(changed){next.revision++;next.updatedAt=Date.now();}
 return {catalog:next,bindings,changed,matched,skipped};
}
async function catalogIngest(request,storage,env){
 if(request.method!=="POST")return json({ok:false,error:"METHOD_NOT_ALLOWED"},405);
 if(typeof env.CATALOG_SYNC_KEY!=="string"||env.CATALOG_SYNC_KEY.length<32||env.CATALOG_SYNC_KEY.length>256)return json({ok:false,error:"SYNC_NOT_CONFIGURED"},503);
 if(!await authorized(request,env.CATALOG_SYNC_KEY))return json({ok:false,error:"UNAUTHORIZED"},401);
 if(!(request.headers.get("content-type")||"").startsWith("application/json"))return json({ok:false,error:"JSON_REQUIRED"},415);
 let body;
 const reader=request.body?.getReader();if(!reader)return json({ok:false,error:"INVALID_BODY"},400);
 try{
  const chunks=[];let size=0;
  for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>16384){await reader.cancel();return json({ok:false,error:"BODY_TOO_LARGE"},413);}chunks.push(value);}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  body=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
 }catch{return json({ok:false,error:"INVALID_BODY"},400);}finally{reader.releaseLock();}
 if(!body||(!id(body.categoryId)||(body.categoryId!=="4"&&categoryKey(body.categoryName)!=="beinsports1080p"))||typeof body.sourceTime!=="string"||!/^\d{10}$/.test(body.sourceTime)||
   (body.rebaseline!==undefined&&body.rebaseline!==true))return json({ok:false,error:"INVALID_SOURCE_METADATA"},400);
 try{
  const result=await storage.transaction(async tx=>{
   const previous=await tx.get("football:source-sync")||{sourceTime:"0",bindings:{}};
   if(BigInt(body.sourceTime)<BigInt(previous.sourceTime))return {ok:true,ignored:true,reason:"OLDER_SOURCE_TIME"};
   const current=await tx.get("football:catalog");
   const merged=mergeCatalogIds(current,body.entries,previous.bindings,{rebaseline:body.rebaseline===true});
   if(merged.changed)await tx.put("football:catalog",merged.catalog);
   await tx.put("football:source-sync",{sourceTime:body.sourceTime,categoryId:body.categoryId,categoryName:body.categoryName||"beIN SPORTS (1080P)",bindings:merged.bindings,receivedAt:Date.now(),changed:merged.changed,matched:merged.matched,skipped:merged.skipped});
   return {ok:true,changed:merged.changed,matched:merged.matched,skipped:merged.skipped,revision:merged.catalog.revision,rebaseline:body.rebaseline===true};
  });
  return json(result);
 }catch(error){
  const allowed=new Set(["INVALID_LIST","INVALID_ENTRY","DUPLICATE_ENTRY","CATALOG_UNAVAILABLE","NO_MATCHING_CHANNELS","DUPLICATE_CHANNEL_ID","REBASELINE_INCOMPLETE"]);
  return json({ok:false,error:allowed.has(error.message)?error.message:"SAVE_FAILED",
   ...(error.message==="NO_MATCHING_CHANNELS"&&error.diagnostics?{diagnostics:error.diagnostics}:{})},allowed.has(error.message)?409:500);
 }
}


return catalogIngest;
})();
// END استيراد الكتالوج بنطاق محدود

// BEGIN فحص الكتالوج الرئيسي
const mainCatalogCheck = (() => {
// فحص يدوي للفهرس يبدأه المالك من التطبيق الرئيسي. بلا جدولة.
// الأسرار: PROBE_KEY (من 24 إلى 256 محرفًا)، وRESPONSE_MASK (إعداد تنسيق خاص من 16 محرفًا).
const SOURCE_URL = "https://def111.ycnapi.com/api/categories";

/** Match Android's fixed, read-only catalog hosts and root-to-children pinning. */
const CATALOG_SOURCES = Object.freeze([
  "https://def111.ycnapi.com/api/categories",
  "http://def111.ycnapi.com/api/categories",
  "https://def001.ycnapi.com/api/categories",
]);
const catalogHeaders = () => ({ Accept: "application/json", "User-Agent": "okhttp/4.12.0" });
const categoryKey = name => String(name).normalize("NFKC")
  .replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
const relevantCategory = name => {
  const key = categoryKey(name);
  return key.includes("bein") || key.includes("sport") ||
    key.includes("رياض") || key.includes("1080");
};
/** Return decoded catalog metadata only, with no authentication or playback payload. */
async function fetchPhoneCatalog(url, signal, mask) {
  const response = await fetch(url, {
    method: "GET", headers: catalogHeaders(), redirect: "manual", signal,
  });
  if (!response.ok) {
    // Avoid interpreting an error body as a valid channel list.
    await response.body?.cancel().catch(() => {});
    return { state:"HTTP_ERROR", sourceHTTP:response.status, entries:[], sourceURL:url };
  }
  const body = await readLimited(response.body, MAX_RESPONSE_BYTES);
  if (body.truncated) return {
    state:"TOO_LARGE", sourceHTTP:response.status, entries:[], sourceURL:url,
  };
  const parsed = readCatalog(new TextDecoder().decode(body.bytes),
    response.headers.get("t"), mask);
  return { ...parsed, sourceHTTP:response.status, sourceURL:url };
}
/** A 403 or DNS failure on the last source may not hide an earlier HTTP result. */
async function fetchPhoneCatalogRoot(signal, mask) {
  const attempts = [];
  let mostUseful = null;
  for (const sourceURL of CATALOG_SOURCES) {
    let result;
    try { result = await fetchPhoneCatalog(sourceURL, signal, mask); }
    catch { result = {state:"NETWORK_ERROR",sourceHTTP:null,sourceURL,entries:[]}; }
    attempts.push({ sourceURL, state:result.state, sourceHTTP:result.sourceHTTP });
    if (result.state === "LIST" || result.state === "EMPTY")
      return {...result, attempts};
    if (!mostUseful || (mostUseful.sourceHTTP == null && result.sourceHTTP != null) ||
        (result.sourceHTTP >= 200 && result.sourceHTTP < 300 &&
         !(mostUseful.sourceHTTP >= 200 && mostUseful.sourceHTTP < 300)))
      mostUseful = result;
  }
  return { ...(mostUseful || {state:"NETWORK_ERROR",entries:[],sourceHTTP:null}),
    attempts };
}
/** Follow the bounded 1080P sports category discovery used on Android. */
async function findPhoneSportsCategory(root, signal, mask) {
  if (root.state !== "LIST") return { section:null, reason:root.state };
  const matches = root.entries.filter(entry => {
    const label = categoryKey(entry.name);
    return label.includes("beinsports") && label.includes("1080");
  });
  if (matches.length === 1) return { section:matches[0], reason:null };
  if (matches.length > 1) return { section:null, reason:"CATEGORY_AMBIGUOUS" };
  const queue = root.entries.filter(e => relevantCategory(e.name)).slice(0, 10)
    .map(e=>({id:e.id,path:e.name,depth:1}));
  const visited = new Set(), found = [];
  let budget = 12, error = null;
  while (queue.length && budget > 0) {
    const current = queue.shift();
    if (visited.has(current.id)) continue;
    visited.add(current.id); budget--;
    let child;
    try {
      // Only the host from the successful root; never mix source IDs.
      child = await fetchPhoneCatalog(root.sourceURL+"/"+current.id, signal, mask);
    } catch { child = {state:"NETWORK_ERROR",entries:[],sourceHTTP:null}; }
    if (child.state !== "LIST") {
      error ||= child.state === "HTTP_ERROR" ? "CATEGORY_HTTP_ERROR" : "CATEGORY_UNREADABLE";
      continue;
    }
    for (const entry of child.entries) {
      const leaf = categoryKey(entry.name);
      const path = categoryKey(current.path+" "+entry.name);
      if (path.includes("beinsports") && leaf.includes("1080") &&
          !categoryKey(current.path).includes("720") &&
          !categoryKey(current.path).includes("360")) {
        // Android names a quality-only child as beIN SPORTS (1080P)
        // so the trusted receiver can validate it without guessing.
        found.push({...entry, name:leaf.includes("beinsports")
          ? entry.name : "beIN SPORTS (1080P)"});
      } else if (current.depth < 3 && relevantCategory(entry.name) &&
                 !leaf.includes("720") && !leaf.includes("360")) {
        queue.push({id:entry.id,path:current.path+" / "+entry.name,depth:current.depth+1});
      }
    }
  }
  const ids = [...new Set(found.map(x=>x.id))];
  if (ids.length === 1) return {section:found[0],reason:null};
  return {section:null,reason:ids.length > 1?"CATEGORY_AMBIGUOUS":
    error || "CATEGORY_NOT_FOUND"};
}

const MAX_RESPONSE_BYTES = 512 * 1024;
const MAX_FORM_BYTES = 4096;

const PAGE = `<!doctype html>
<html lang="ar" dir="rtl"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>اختبار جلب القائمة</title>
<style>
body{background:#080b0d;color:#f3d57d;font:17px system-ui;max-width:540px;margin:50px auto;padding:20px}
section{border:1px solid #7b6737;border-radius:20px;padding:24px}
p{color:#d1d5d8;line-height:1.8}input,button{box-sizing:border-box;width:100%;padding:15px;margin-top:15px;border-radius:12px;font:inherit}
input{background:#12171a;color:white;border:1px solid #7b6737}button{background:#e8bd52;color:#171307;border:0;cursor:pointer}
small{display:block;color:#aeb5ba;line-height:1.7;margin-top:20px}
</style>
<section><h1>اختبار جلب القائمة</h1>
<p>اضغط لبدء تجربة واحدة من Cloudflare. عند اختيار الحفظ يُكتشف القسم باسمه ثم تُجلب قنواته. مفتاح التجربة هو القيمة التي أضفتها باسم PROBE_KEY.</p>
<form method="post" action="/api/internal/catalog-check">
<label for="category">رقم القسم — اتركه فارغًا لجلب الأقسام</label>
<input id="category" name="category_id" inputmode="numeric" pattern="[1-9][0-9]{0,18}" maxlength="19" placeholder="اختياري">
<label><input name="publish" type="checkbox" value="yes" style="width:auto"> اكتشاف قسم beIN SPORTS (1080P) وحفظ أرقامه في العطا</label>
<label for="channel">رقم قناة لفحص بيانات التشغيل فقط — اترك القسم فارغًا والحفظ غير محدد</label>
<input id="channel" name="channel_id" inputmode="numeric" pattern="[1-9][0-9]{0,18}" maxlength="19" placeholder="اختياري لفحص التشغيل">
<label for="key">مفتاح التجربة</label>
<input id="key" name="probe_key" type="password" autocomplete="off" minlength="24" maxlength="256" required>
<button type="submit">إرسال طلب واحد</button>
<button type="submit" name="playback_video" value="yes">تجربة تشغيل HTTPS للقناة</button></form>
<small>الحفظ يعمل عند اختيار خانته فقط، ويحتاج Secret باسم CATALOG_SYNC_KEY في مشروع العطا الأساسي. لا يبدأ تحديث دوري.</small>
</section></html>`;

function respond(value, status = 200) {
  return new Response(JSON.stringify(value, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
      "Referrer-Policy": "no-referrer",
    },
  });
}

function sameKey(a, b) {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

function validId(value) {
  const text = typeof value === "string" ? value :
    typeof value === "number" && Number.isSafeInteger(value) ? String(value) : "";
  return /^[1-9][0-9]{0,18}$/.test(text) && BigInt(text) <= 9223372036854775807n ? text : null;
}

// Preserve 16-19 digit JSON id integers as text before JavaScript can round them.
// Only decimal id fields are modified; other response data remains unchanged.
function preserveNumericIds(text) {
  return text.replace(/("id"\s*:\s*)([1-9][0-9]{15,18})(?=\s*[,}])/g, '$1"$2"');
}

function parseCatalog(text, decoded) {
  const invalid = message => ({ state: "INVALID", message, entries: [], responseDecoded: false });
  let root;
  try { root = JSON.parse(preserveNumericIds(text)); }
  catch { return invalid("لم ينتج JSON كامل وصالح من قراءة الرد."); }
  if (root && typeof root === "object" && !Array.isArray(root) &&
    (root.success === false || (root.error !== undefined && root.error !== null && root.error !== false && root.error !== ""))) {
    return { ...invalid("الرد يعلن فشل الطلب؛ لم تُستخرج قائمة."), declaresFailure: true };
  }
  const rows = Array.isArray(root) ? root : root && Array.isArray(root.data) ? root.data : null;
  if (!rows) return invalid("الرد لا يحتوي قائمة data المتوقعة.");
  if (rows.length > 500) return invalid("القائمة تتجاوز حد الاختبار: 500 سجل.");
  const seen = new Set();
  const entries = [];
  for (const row of rows) {
    if (!row || typeof row !== "object" || Array.isArray(row)) return invalid("القائمة تحتوي سجلًا غير صالح.");
    const id = validId(row.id);
    const name = typeof row.name === "string" ? row.name.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim() : "";
    if (!id || !name || seen.has(id)) return invalid("القائمة تحتوي معرّفًا غير صالح أو مكررًا، أو اسمًا مفقودًا. الأرقام الكبيرة يلزم ورودها كنص.");
    seen.add(id);
    const entry = { id, name: name.slice(0, 120) };
    if (Number.isSafeInteger(row.child_count) && row.child_count >= 0) entry.childCount = row.child_count;
    entries.push(entry);
  }
  return {
    state: entries.length ? "LIST" : "EMPTY",
    message: entries.length ? "وصلت قائمة قابلة للقراءة. الأرقام للمعاينة فقط؛ لم تُحفظ تلقائيًا." : "وصلت قائمة فارغة؛ لم يتغير أي رقم محفوظ.",
    entries, responseDecoded: decoded,
  };
}

// بيانات وصفية فقط: لا تُعد روابط البث أو قيم الترويسات أو التراخيص أو JSON الخام.
function inspectPlayback(text, decoded) {
  const invalid = message => ({ state: "INVALID", message, entries: [], responseDecoded: decoded });
  let root;
  try { root = JSON.parse(text); } catch { return invalid("رد التشغيل ليس JSON صالحًا."); }
  if (root && !Array.isArray(root) && (root.success === false || (root.error != null && root.error !== false && root.error !== "")))
    return invalid("الخادم أعلن فشل طلب التشغيل.");
  const rows = Array.isArray(root) ? root : root && Array.isArray(root.data) ? root.data : null;
  if (!rows || rows.length > 100) return invalid("شكل بيانات التشغيل غير متوقع؛ لم تُعرض قيم الرد.");
  const streams = [];
  for (const row of rows) {
    if (!row || typeof row !== "object" || Array.isArray(row)) return invalid("سجل تشغيل غير صالح.");
    const knownFields = ["name", "url", "urlType", "userAgent", "headers", "drm"].filter(k => Object.hasOwn(row, k));
    let scheme = "unknown", hasQuery = false;
    if (typeof row.url === "string") { try { const u = new URL(row.url); scheme = ["http:", "https:"].includes(u.protocol) ? u.protocol : "other"; hasQuery = !!u.search; } catch { /* رابط مبهم أو محوّل. */ } }
    const headers = row.headers && typeof row.headers === "object" && !Array.isArray(row.headers) ? row.headers : {};
    const drm = row.drm && typeof row.drm === "object" && !Array.isArray(row.drm) ? row.drm : null;
    streams.push({ knownFields, urlPresent: typeof row.url === "string" && row.url.length > 0,
      urlScheme: scheme, hasQuery, urlTypePresent: Object.hasOwn(row,"urlType"),
      userAgentPresent: typeof row.userAgent === "string" && row.userAgent.length > 0,
      headerCount: Object.keys(headers).length,
      commonHeadersPresent: ["User-Agent", "Referer", "Origin", "Authorization", "Cookie"].filter(k => Object.keys(headers).some(h => h.toLowerCase() === k.toLowerCase())),
      drmPresent: !!drm, drmLicensePresent: !!drm && typeof drm.license === "string" && !!drm.license,
      drmPropertiesPresent: !!drm && Object.hasOwn(drm,"requestProperties") });
  }
  return { state: streams.length ? "PLAYBACK_METADATA" : "EMPTY", message: streams.length ? "وصلت بيانات التشغيل. المعروض وصف الحقول فقط؛ لم يُختبر تشغيل الفيديو ولم تُعرض الروابط أو القيم السرية." : "وصلت قائمة تشغيل فارغة.",
    responseDecoded: decoded, entries: [], streams, streamCount: streams.length };
}

// يُستخدم فقط في اختبار المالك الأصلي بعد المصادقة، ولا يستخدمه نموذج الفحص العام.
function nativeSources(rows) {
  const sources = [];
  for (const [index, row] of rows.entries()) {
    if (sources.length === 10) break;
    if (!row || typeof row.url !== 'string' || row.url.length > 8192 || /[\x00-\x20\x7f]/.test(row.url) || row.drm != null ||
        (row.urlType != null && row.urlType !== 0)) continue;
    let u;
    try { u = new URL(row.url); } catch { continue; }
    const host = u.hostname.toLowerCase();
    if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password || u.port ||
        !host.includes('.') || /^[\d.]+$/.test(host) || host.includes(':') ||
        /(^|\.)(localhost|local|internal|invalid|test)$/.test(host)) continue;
    // يرفض Android في الإصدار 1.0.201 كل اتصالات HTTP غير المشفّرة.
    if (u.protocol === 'http:' && !['new-redirect.online', 'cdnarvo.buzz', 'cdnravon.buzz', 'streamalvo.buzz', 'vidorise.buzz', 'vidunex.buzz', 'castavion.buzz'].some(d => host === d || host.endsWith('.' + d))) continue;
    if (row.headers != null && (typeof row.headers !== 'object' || Array.isArray(row.headers))) continue;
    const headers = {};
    let supported = true;
    for (const [name, value] of Object.entries(row.headers || {})) {
      const canonical = {'user-agent': 'User-Agent', referer: 'Referer', origin: 'Origin'}[name.toLowerCase()];
      if (typeof canonical !== 'string' || typeof value !== 'string' || !/^[\x20-\x7e]{1,2048}$/.test(value) || Object.hasOwn(headers, canonical)) { supported = false; break; }
      headers[canonical] = value;
    }
    if (!supported) continue;
    if (row.userAgent != null && row.userAgent !== '') {
      if (typeof row.userAgent !== 'string' || !/^[\x20-\x7e]{1,2048}$/.test(row.userAgent) ||
          (headers['User-Agent'] && headers['User-Agent'] !== row.userAgent)) continue;
      headers['User-Agent'] = row.userAgent;
    }
    const mimeType = /\.m3u8$/i.test(u.pathname) ? 'application/x-mpegURL' : /\.mpd$/i.test(u.pathname) ? 'application/dash+xml' : null;
    sources.push({ index, url: row.url, headers, mimeType });
  }
  return sources;
}

function chooseDirectHttps(rows) {
  for (const row of rows) {
    if (!row || typeof row.url !== 'string' || row.url.length > 8192 || row.drm != null ||
        (row.userAgent != null && row.userAgent !== '') ||
        (row.headers != null && (typeof row.headers !== 'object' || Array.isArray(row.headers) || Object.keys(row.headers).length))) continue;
    try {
      const u = new URL(row.url), host = u.hostname.toLowerCase();
      if (u.protocol !== 'https:' || u.username || u.password || u.port || !host.includes('.') ||
          /^[\d.]+$/.test(host) || host.includes(':') || /(^|\.)(localhost|local|internal|invalid|test)$/.test(host)) continue;
      return u.href;
    } catch { /* الروابط المبهمة أو غير الصالحة تحتاج معالجة مستقلة؛ لا تخمّن. */ }
  }
  return null;
}

function renderPlaybackTest(url, channelId) {
  const nonce = crypto.randomUUID().replaceAll('-', '');
  const config = JSON.stringify({url,channelId}).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e').replaceAll('&', '\\u0026');
  const html = `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>تجربة تشغيل القناة</title>
<style nonce="${nonce}">body{background:#080b0d;color:#f3d57d;font:17px system-ui;max-width:900px;margin:30px auto;padding:18px}video{width:100%;max-height:65vh;background:#000;border-radius:18px}button{font:inherit;background:#e8bd52;color:#171307;border:0;border-radius:12px;padding:14px;margin:12px 0}p{line-height:1.8}textarea{width:100%;box-sizing:border-box;min-height:220px;background:#101719;color:#eee;border:1px solid #7b6737;border-radius:12px;padding:12px;direction:ltr;font:14px monospace}</style>
<h1>تجربة تشغيل القناة</h1><p>اضغط تشغيل لبدء تحميل خيار HTTPS من هاتفك. النتيجة تخص مشغل المتصفح؛ اختبار أندرويد مستقل.</p><video id="video" controls playsinline preload="none" referrerpolicy="no-referrer"></video>
<button id="play">تشغيل HTTPS</button><button id="stop">إيقاف</button><p id="status" role="status">جاهز. لم يبدأ تحميل الفيديو.</p><p>لو فشل التشغيل اضغط نسخ تقرير المشغّل وأرسله. التقرير لا يحتوي رابط البث.</p><button id="copy">نسخ تقرير المشغّل</button><textarea id="report" readonly aria-label="تقرير المشغّل"></textarea>
<script nonce="${nonce}">
'use strict';
const settings=${config};
const video=document.getElementById('video'),statusText=document.getElementById('status'),output=document.getElementById('report');
const report={test:'browser-https-1',channelId:settings.channelId,engine:'HTMLVideo',hlsCapability:video.canPlayType('application/vnd.apple.mpegurl'),events:[],playing:false,mediaErrorCode:null};
let active=false,startedAt=0,watchdog;
function update(event){report.events.push({event,elapsedMs:startedAt?Date.now()-startedAt:0});report.events=report.events.slice(-30);report.readyState=video.readyState;report.networkState=video.networkState;report.currentTime=Number.isFinite(video.currentTime)?Math.floor(video.currentTime):0;report.width=video.videoWidth;report.height=video.videoHeight;output.value=JSON.stringify(report,null,2);}
for(const event of ['loadstart','loadedmetadata','canplay','playing','waiting','stalled','ended'])video.addEventListener(event,()=>{if(!active)return;if(event==='playing'){report.playing=true;clearTimeout(watchdog);statusText.textContent='الفيديو بدأ التشغيل في المتصفح.';}update(event);});
video.addEventListener('error',()=>{if(!active)return;clearTimeout(watchdog);report.mediaErrorCode=video.error?video.error.code:null;report.playing=false;statusText.textContent=report.mediaErrorCode===4?'المصدر أو الصيغة غير مناسبين لمشغل المتصفح. هذا لا يحدد وحده سبب المشكلة أو نتيجة مشغل أندرويد.':'تعذر تحميل أو تشغيل الفيديو. انسخ تقرير المشغّل.';update('error');});
document.getElementById('play').onclick=async()=>{clearTimeout(watchdog);active=true;startedAt=Date.now();report.playing=false;report.mediaErrorCode=null;report.playRequestError=null;report.events=[];video.src=settings.url;video.load();statusText.textContent='جارٍ تحميل الفيديو…';update('requested');watchdog=setTimeout(()=>{if(active&&!report.playing){statusText.textContent='لم يبدأ التشغيل خلال 20 ثانية. انسخ التقرير.';update('timeout');}},20000);try{await video.play();}catch(error){if(!active)return;report.playRequestError=['NotAllowedError','NotSupportedError','AbortError'].includes(error.name)?error.name:'PLAY_REQUEST_FAILED';statusText.textContent='لم يبدأ التشغيل. اضغط زر الفيديو أو انسخ التقرير.';update('playRejected');}};
document.getElementById('stop').onclick=()=>{active=false;clearTimeout(watchdog);video.pause();video.removeAttribute('src');video.load();report.playing=false;update('stopped');statusText.textContent='تم إيقاف الفيديو.';};
document.getElementById('copy').onclick=async()=>{try{await navigator.clipboard.writeText(output.value);statusText.textContent='تم نسخ تقرير المشغّل.';}catch{output.focus();output.select();statusText.textContent='التقرير محدد؛ انسخه من مربع النص.';}};
window.addEventListener('pagehide',()=>{active=false;clearTimeout(watchdog);video.pause();video.removeAttribute('src');video.load();});
update('ready');
</script></html>`;
  return new Response(html,{headers:{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
    'Content-Security-Policy':"default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'; media-src https: blob:; connect-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"}});
}

function readCatalog(text, headerTime, responseMask, parse = parseCatalog) {
  const trimmed = text.replace(/^\uFEFF/, "").trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return parse(trimmed, false);
  const unreadable = (state, message) => ({ state, message, entries: [], responseDecoded: false });
  // أزل فقط محرف السطر الجديد الختامي؛ واحتفظ بالمسافات داخل إعداد التنسيق.
  const prefix = typeof responseMask === "string" ? responseMask.replace(/\r?\n$/, "") : "";
  if (!prefix) return unreadable("CONFIG_MISSING", "وصل رد مرمّز. أضف Secret باسم RESPONSE_MASK بقيمة إعداد القراءة المحفوظ عندك.");
  if (!/^[\x20-\x7e]{16}$/.test(prefix)) return unreadable("CONFIG_INVALID", "إعداد RESPONSE_MASK يجب أن يكون 16 حرف ASCII قابلًا للطباعة، من ملف إعداد القراءة نفسه.");
  const time = (headerTime || "").trim();
  if (!/^\d{10,13}$/.test(time)) return unreadable("TIME_INVALID", "ترويسة t غائبة أو غير صالحة؛ لم يُستخدم توقيت تخميني.");
  const envelope = trimmed.replace(/[\r\n]/g, "");
  if (!envelope || envelope.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(envelope))
    return unreadable("UNREADABLE", "الرد ليس Base64 مكتملًا ولا JSON مباشرًا.");
  try {
    const binary = atob(envelope);
    const mask = new TextEncoder().encode(prefix + time);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i) ^ mask[i % mask.length];
    const plain = new TextDecoder("utf-8", { fatal: true }).decode(bytes).trim();
    if (!plain.startsWith("{") && !plain.startsWith("["))
      return unreadable("DECODE_FAILED", "لم ينتج JSON من إعداد القراءة والتوقيت الواردين؛ لم تُستخرج أرقام.");
    return parse(plain, true);
  } catch {
    return unreadable("DECODE_FAILED", "تعذرت قراءة الرد بإعداد القراءة والتوقيت الواردين؛ لم تُستخرج أرقام.");
  }
}

async function readLimited(stream, limit) {
  if (!stream) return { bytes: new Uint8Array(), truncated: false };
  const reader = stream.getReader();
  const chunks = [];
  let length = 0;
  let truncated = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const available = limit - length;
      if (value.byteLength > available) {
        chunks.push(value.subarray(0, available));
        length += available;
        truncated = true;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
      length += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return { bytes, truncated };
}

return {
  // Authenticated phone clients may submit catalog metadata fetched from their
  // own network. The server decodes ONLY category/channel names and IDs, never
  // streams, authorization headers or proprietary config keys.
  decodePhonePayload(payload, timeHeader, responseMask) {
    if (typeof payload !== "string" || payload.length < 2 || payload.length > 32768 ||
        typeof timeHeader !== "string" || !/^\d{10,13}$/.test(timeHeader))
      return {state:"INVALID",entries:[]};
    const result = readCatalog(payload, timeHeader, responseMask);
    return {state:result.state,entries:
      (result.state==="LIST" || result.state==="EMPTY")?result.entries:[]};
  },
  async fetch(request, env, saveCatalog, nativePlayback = false, channelSelector = null) {
    if (new URL(request.url).pathname !== "/api/internal/catalog-check") return respond({ message: "المسار غير موجود." }, 404);
    if (request.method === "GET") {
      return new Response(PAGE, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
          "Referrer-Policy": "no-referrer",
        },
      });
    }
    if (request.method !== "POST") return respond({ message: "استخدم زر إرسال الطلب." }, 405);
    const secret = env.PROBE_KEY;
    if (typeof secret !== "string" || secret.length < 24 || secret.length > 256) {
      return respond({ message: "أضف Secret باسم PROBE_KEY بطول من 24 إلى 256 حرفًا، ثم اضغط Deploy." }, 503);
    }
    if (!(request.headers.get("Content-Type") || "").startsWith("application/x-www-form-urlencoded")) {
      return respond({ message: "أرسل الطلب من نموذج صفحة الاختبار." }, 415);
    }
    const formBody = await readLimited(request.body, MAX_FORM_BYTES);
    if (formBody.truncated) return respond({ message: "حجم النموذج أكبر من المطلوب." }, 413);
    const form = new URLSearchParams(new TextDecoder().decode(formBody.bytes));
    const key = form.get("probe_key") || "";
    if (!sameKey(key, secret)) return respond({ message: "مفتاح التجربة غير صحيح." }, 401);
    const category = (form.get("category_id") || "").trim();
    if (category && !validId(category)) return respond({ message: "رقم القسم غير صالح." }, 400);
    const channel = (form.get("channel_id") || "").trim();
    if (channel && !validId(channel)) return respond({ message: "رقم القناة غير صالح." }, 400);
    const videoTest = form.get("playback_video") === "yes";
    if (nativePlayback && (!channel || videoTest || form.get('publish') === 'yes' || category))
      return respond({ ok: false, error: 'اختبار تشغيل غير صالح.' }, 400);
    if (videoTest && !channel) return respond({ message: "اكتب رقم القناة لتجربة تشغيلها." }, 400);
    const publish = form.get("publish") === "yes";
    const rebaseline = form.get("rebaseline") === "yes";
    if(rebaseline&&!publish)return respond({ok:false,error:"REBASELINE_REQUIRES_PUBLISH"},400);
    if (channel && (publish || category)) return respond({ message: "فحص التشغيل منفصل: اترك القسم فارغًا وأزل علامة الحفظ." }, 400);
    if (publish && (typeof env.CATALOG_SYNC_KEY !== "string" || env.CATALOG_SYNC_KEY.length < 32 || env.CATALOG_SYNC_KEY.length > 256))
      return respond({ message: "أضف Secret باسم CATALOG_SYNC_KEY بطول من 32 إلى 256 حرفًا في مشروع العطا الأساسي." }, 503);
    let sourceURL = channel ? SOURCE_URL.replace(/categories$/, "channel/") + channel : category ? SOURCE_URL + "/" + category + "/channels" : SOURCE_URL;

    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    let playbackHTTP = null;
    let playbackStage = 'PLAYBACK_API_FETCH';
    try {
      let discoveredCategory = null;
      if (publish) {
        // Keep phone order HTTPS -> observed HTTP -> legacy HTTPS. No credentials.
        const root = await fetchPhoneCatalogRoot(controller.signal, env.RESPONSE_MASK);
        const discovery = await findPhoneSportsCategory(root, controller.signal, env.RESPONSE_MASK);
        if (!discovery.section) {
          const failureCode = root.state === "HTTP_ERROR" ? "CATEGORY_HTTP_ERROR" :
            root.state === "TOO_LARGE" ? "CATEGORY_TOO_LARGE" :
            root.state === "NETWORK_ERROR" ? "NETWORK_ERROR" :
            root.state !== "LIST" ? "CATEGORY_UNREADABLE" : discovery.reason;
          return respond({
            state: "CATEGORY_UNRESOLVED", failureCode, sourceHTTP: root.sourceHTTP ?? null,
            sourceAttempts: root.attempts || [],
            message: "لم يُحدد قسم beIN SPORTS (1080P) بشكل فريد؛ لم يُحفظ أي تحديث.",
            published: false, publishResult: null,
          });
        }
        discoveredCategory = discovery.section;
        sourceURL = root.sourceURL + "/" + discoveredCategory.id + "/channels";
      }
      let response = await fetch(sourceURL, {
        method: "GET",
        headers: { Accept: "application/json", "User-Agent": "okhttp/4.12.0" },
        redirect: "manual",
        signal: controller.signal,
      });
      playbackHTTP = response.status;
      playbackStage = 'PLAYBACK_API_BODY';
      let body = await readLimited(response.body, MAX_RESPONSE_BYTES);
      let text = new TextDecoder().decode(body.bytes).replace(/^\uFEFF/, "").trim();
      let effectiveChannel = channel;
      let idRefreshed = false;
      // قد يعني خطأ 404 أن معرّف المصدر انتهت صلاحيته. حدّث مرة واحدة باستخدام تسميات الفهرس المطابقة تمامًا؛
      // لا تخمّن المعرّفات أو تغيّر نقاط النهاية أو تعاود طلب المعرّف نفسه.
      if (nativePlayback && response.status === 404 &&
          !/(?:error\s*code\s*:?|error\s+)\s*(10\d{2}|11\d{2})\b/i.test(text) &&
          typeof channelSelector?.name === 'string' && channelSelector.name.length <= 120 &&
          typeof channelSelector?.category === 'string' && channelSelector.category.length <= 120) {
        const canonical = value => value.replace(/\s+/g, '').toLowerCase();
        // قد تحتوي تسميات عرض الأقسام على أقواس معكوسة أو علامات اتجاه النص.
        // احتفظ بالحروف والأرقام والجودة؛ وتجاهل محارف العرض فقط.
        const categoryKey = value => value.normalize('NFKC').replace(/[\s\p{Cf}()[\]{}]/gu, '').toLowerCase();
        const categoryName = categoryKey(channelSelector.category), channelName = canonical(channelSelector.name);
        if (categoryName && channelName) {
          const readList = async (url, stage) => {
            playbackStage = stage;
            const result = await fetch(url, { method: 'GET',
              headers: { Accept: 'application/json', 'User-Agent': 'okhttp/4.12.0' },
              redirect: 'manual', signal: controller.signal });
            playbackHTTP = result.status;
            const bytes = await readLimited(result.body, MAX_RESPONSE_BYTES);
            const list = result.ok && !bytes.truncated
              ? readCatalog(new TextDecoder().decode(bytes.bytes), result.headers.get('t'), env.RESPONSE_MASK) : null;
            return { http: result.status, entries: list?.state === 'LIST' ? list.entries : null };
          };
          const refreshFailure = (stage, code, http) => respond({ ok: false, stage, code,
            sourceHTTP: http, initialSourceHTTP: 404,
            error: `تعذر تحديث رقم القناة من المصدر (HTTP ${http}؛ ${stage}؛ ${code}).` }, 502);
          const sections = await readList(SOURCE_URL, 'CHANNEL_REFRESH_CATEGORIES');
          if (!sections.entries) return refreshFailure('CHANNEL_REFRESH_CATEGORIES', 'REFRESH_LIST_UNAVAILABLE', sections.http);
          const boundCategory = validId(channelSelector.categoryId);
          const byId = boundCategory ? sections.entries.filter(entry => entry.id === boundCategory) : [];
          const section = byId.length === 1 ? byId : sections.entries.filter(entry => categoryKey(entry.name) === categoryName);
          if (section.length !== 1) return refreshFailure('CHANNEL_REFRESH_CATEGORY', section.length ? 'CATEGORY_AMBIGUOUS' : 'CATEGORY_NOT_FOUND', sections.http);
          const channels = await readList(SOURCE_URL + '/' + section[0].id + '/channels', 'CHANNEL_REFRESH_CHANNELS');
          if (!channels.entries) return refreshFailure('CHANNEL_REFRESH_CHANNELS', 'REFRESH_LIST_UNAVAILABLE', channels.http);
          const matches = channels.entries.filter(entry => canonical(entry.name) === channelName);
          if (matches.length !== 1) return refreshFailure('CHANNEL_REFRESH_MATCH', matches.length ? 'CHANNEL_AMBIGUOUS' : 'CHANNEL_NOT_FOUND', channels.http);
          if (matches[0].id === channel) return respond({ ok: false, code: 'FRESH_ID_UNCHANGED',
            stage: 'PLAYBACK_API_HTTP', sourceHTTP: 404, idRefreshed: false,
            error: 'المصدر أعاد HTTP 404، ورقم القناة في قائمته الحالية لم يتغير (FRESH_ID_UNCHANGED).' }, 502);
          effectiveChannel = matches[0].id;
          sourceURL = SOURCE_URL.replace(/categories$/, 'channel/') + effectiveChannel;
          playbackStage = 'PLAYBACK_API_RETRY'; playbackHTTP = null;
          response = await fetch(sourceURL, { method: 'GET',
            headers: { Accept: 'application/json', 'User-Agent': 'okhttp/4.12.0' },
            redirect: 'manual', signal: controller.signal });
          playbackHTTP = response.status; playbackStage = 'PLAYBACK_API_BODY';
          body = await readLimited(response.body, MAX_RESPONSE_BYTES);
          text = new TextDecoder().decode(body.bytes).replace(/^\uFEFF/, '').trim();
          idRefreshed = true;
        }
      }
      let isJSON = false;
      let listRows = null;
      let declaresFailure = false;
      if (!body.truncated) {
        try {
          const parsed = JSON.parse(text);
          isJSON = true;
          const rows = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.data) ? parsed.data : null;
          if (rows) listRows = rows.length;
          declaresFailure = Boolean(parsed && !Array.isArray(parsed) &&
            (parsed.success === false || (parsed.error !== undefined && parsed.error !== null && parsed.error !== false && parsed.error !== "")));
        } catch { /* محتوى مشفّر أو من نوع آخر: لا يوجد هنا مفتاح لفك الترميز. */ }
      }
      let message;
      if (response.status >= 300 && response.status < 400) {
        message = "وصل تحويل HTTP. هذا الاختبار لا يتبع التحويل تلقائيًا.";
      } else if (!response.ok) {
        message = "وصل رد HTTP غير ناجح. كود الحالة وحده لا يحدد سبب الرفض.";
      } else if (body.truncated) {
        message = "وصل رد، وتجاوز حد القراءة 512 كيلوبايت. لم تُفحص القائمة.";
      } else if (isJSON && listRows !== null && !declaresFailure) {
        message = "وصل رد HTTP ناجح ومصفوفة JSON. صلاحية أرقام السجلات لم تُفحص ولم تُحفظ.";
      } else {
        message = "وصل رد HTTP ناجح؛ لم تُثبت قائمة صالحة بعد. قد يحتاج الرد معالجة صيغته.";
      }
      const time = (response.headers.get("t") || "").trim();
      let candidate = null;
      let resolvedSources = [];
      const playbackParser = (plain, decoded) => {
        const metadata = inspectPlayback(plain, decoded);
        if (nativePlayback && metadata.state === 'PLAYBACK_METADATA') {
          const root = JSON.parse(plain);
          resolvedSources = nativeSources(Array.isArray(root) ? root : root.data);
        }
        if (videoTest && metadata.state === "PLAYBACK_METADATA") {
          const root = JSON.parse(plain), rows = Array.isArray(root) ? root : root.data;
          candidate = chooseDirectHttps(rows);
        }
        return metadata;
      };
      const catalog = response.ok && !body.truncated ? readCatalog(text, response.headers.get("t"), env.RESPONSE_MASK, channel ? playbackParser : parseCatalog) : {
        state: body.truncated ? "TOO_LARGE" : "HTTP_ERROR", message, entries: [], responseDecoded: false,
      };
      if (nativePlayback) {
        if (catalog.state !== 'PLAYBACK_METADATA') {
          const stage = !response.ok ? 'PLAYBACK_API_HTTP' : body.truncated ? 'PLAYBACK_API_BODY' : 'PLAYBACK_API_DECODE';
          const platform = !response.ok && text.match(/(?:error\s*code\s*:?|error\s+)\s*(10\d{2}|11\d{2})\b/i);
          const platformCode = platform ? 'CLOUDFLARE_' + platform[1] : null;
          const code = !response.ok ? 'SOURCE_HTTP_ERROR' : catalog.state;
          // يعرض الإصدار 192 الخطأ بالفعل؛ أضف إليه الحالة والمرحلة الآمنتين أيضًا.
          // هذا إخفاق في حل المصدر قبل تحميل الهاتف أي فيديو.
          return respond({ ok: false,
            error: `تعذر جلب بيانات تشغيل القناة (HTTP ${response.status}؛ ${stage}${platformCode ? '؛ ' + platformCode : ''}${idRefreshed ? '؛ ID_REFRESHED' : ''}؛ ${code}).`,
            code, stage, platformCode, sourceHTTP: response.status, idRefreshed }, 502);
        }
        if (!resolvedSources.length) return respond({ ok: false, code: 'NO_SUPPORTED_NATIVE_SOURCE',
          error: 'لم يصل رابط مباشر بإعدادات يدعمها اختبار العطا. قد يحتاج الرابط معالجة إضافية.', sourceHTTP: response.status }, 422);
        return respond({ ok: true, channelId: effectiveChannel, sourceHTTP: response.status, idRefreshed,
          sources: resolvedSources, skipped: catalog.streamCount - resolvedSources.length });
      }
      if (videoTest && candidate) return renderPlaybackTest(candidate, channel);
      if (videoTest && catalog.state === "PLAYBACK_METADATA") return respond({
        state: "NO_DIRECT_HTTPS", sourceHTTP: response.status,
        message: "لم يوجد خيار HTTPS مباشر بلا إعدادات إضافية. لم تُرسل روابط HTTP أو بيانات ترخيص للمشغّل.",
        channelId: channel, streams: catalog.streams, published: false,
      });
      let publishResult = null;
      if (publish && catalog.state === "LIST" && /^\d{10}$/.test(time)) {
        publishResult = { ok: false, status: null, stage: "CONNECT", errorCode: null };
        try {
          const saved = await saveCatalog({
            categoryId: discoveredCategory.id, categoryName: discoveredCategory.name, sourceTime: time,
            entries: catalog.entries.map(({ id, name }) => ({ id, name })),
            ...(rebaseline?{rebaseline:true}:{}),
          });
          // سجّل بيانات HTTP الوصفية قبل التحليل كي يظل الرد غير الصالح بصيغة JSON قابلًا للتشخيص.
          publishResult.status = saved.status;
          publishResult.stage = "READ_RESPONSE";
          const rawType = (saved.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
          publishResult.contentType = ["application/json", "text/plain", "text/html"].includes(rawType) ? rawType : "other";
          const report = await readLimited(saved.body, 4096);
          publishResult.bytesRead = report.bytes.length;
          publishResult.truncated = report.truncated;
          const reportText = new TextDecoder().decode(report.bytes);
          let result = null;
          if (!report.truncated) {
            try { result = JSON.parse(reportText); } catch { /* احتفظ بالحالة، ولا تُظهر نصًا عشوائيًا من الرد. */ }
          }
          const validReport = result !== null && typeof result === "object" && !Array.isArray(result);
          const allowed = new Set(["SYNC_NOT_CONFIGURED", "UNAUTHORIZED", "METHOD_NOT_ALLOWED", "JSON_REQUIRED",
            "INVALID_BODY", "BODY_TOO_LARGE", "INVALID_SOURCE_METADATA", "INVALID_LIST", "INVALID_ENTRY",
            "DUPLICATE_ENTRY", "CATALOG_UNAVAILABLE", "NO_MATCHING_CHANNELS", "DUPLICATE_CHANNEL_ID", "REBASELINE_INCOMPLETE", "SAVE_FAILED"]);
          publishResult.stage = "RESPONSE_RECEIVED";
          publishResult.ok = saved.ok && validReport && result.ok === true;
          if (validReport) {
            if (result.ignored === true) publishResult.ignored = true;
            for (const field of ["changed", "matched", "skipped", "revision"])
              if (Number.isSafeInteger(result[field]) && result[field] >= 0) publishResult[field] = result[field];
            if(result.error==="NO_MATCHING_CHANNELS"&&result.diagnostics){
              publishResult.diagnostics={};
              for(const field of ["storedYtv","sourceRows","nameMatches","disabledMatches","manualOverrides","ambiguousMatches"]){
                const value=result.diagnostics[field];
                if(Number.isSafeInteger(value)&&value>=0)publishResult.diagnostics[field]=value;
              }
            }
          }
          if (!publishResult.ok) {
            const platform = reportText.match(/(?:error\s*code\s*:?|error\s+)\s*(10\d{2}|11\d{2})\b/i);
            publishResult.errorCode = report.truncated ? "RESPONSE_TOO_LARGE" :
              validReport && allowed.has(result.error) ? result.error :
              platform ? "CLOUDFLARE_" + platform[1] : validReport ? "UNEXPECTED_JSON" : "NON_JSON_RESPONSE";
            publishResult.error = "لم يتأكد حفظ القائمة؛ راجع status وerrorCode لمعرفة نتيجة الاتصال بالعطا.";
          }
        } catch {
          publishResult.errorCode = controller.signal.aborted ? "TIMEOUT" :
            publishResult.status === null ? "NETWORK_ERROR" : "RESPONSE_READ_FAILED";
          publishResult.error = "تعذر تأكيد الحفظ. تفاصيل المرحلة وحالة HTTP ظاهرة دون عرض المفاتيح.";
        }
      } else if (publish) {
        publishResult = { ok: false, error: "لم تُرسل قائمة؛ لم تصل قنوات صالحة مع توقيت المصدر المطلوب." };
      }
      return respond({
        message: publishResult?.ignored ? "تجاهل العطا القائمة لأنها أقدم من آخر تحديث محفوظ." : publishResult?.ok ? "قبل العطا حفظ تحديث الأرقام. راجع changed لعدد الأرقام التي تغيرت." : publishResult ? publishResult.error : catalog.message,
        diagnosticVersion: channel ? "playback-metadata-1" : "main-catalog-check-1",
        sourceURL,
        categoryId: discoveredCategory?.id || category || null,
        sourceHTTP: response.status,
        contentType: (response.headers.get("Content-Type") || "").split(";")[0].slice(0, 80),
        bytesRead: body.bytes.length,
        truncated: body.truncated,
        elapsedMs: Date.now() - started,
        hasTimeHeader: response.headers.has("t"),
        t: /^\d{10,13}$/.test(time) ? time : null,
        isDirectJSON: isJSON,
        arrayRows: catalog.state === "LIST" || catalog.state === "EMPTY" ? catalog.entries.length : null,
        declaresFailure: Boolean(declaresFailure || catalog.declaresFailure),
        state: catalog.state,
        responseDecoded: catalog.responseDecoded,
        entries: catalog.entries,
        ...(channel ? { channelId: channel, streamCount: catalog.streamCount ?? null, streams: catalog.streams || [] } : {}),
        published: publishResult?.ok === true && publishResult?.ignored !== true,
        publishResult,
      });
    } catch (error) {
      if (nativePlayback) {
        const code = controller.signal.aborted ? 'SOURCE_TIMEOUT' : 'SOURCE_NETWORK_ERROR';
        return respond({ ok: false,
          error: `تعذر استلام بيانات تشغيل القناة (${playbackHTTP === null ? 'لم يصل رد HTTP' : 'HTTP ' + playbackHTTP}؛ ${playbackStage}؛ ${code}).`,
          code, stage: playbackStage, sourceHTTP: playbackHTTP, elapsedMs: Date.now() - started }, 502);
      }
      return respond({
        message: controller.signal.aborted
          ? "انتهت مهلة الاختبار بعد 20 ثانية؛ لم تُثبت نتيجة HTTP من المصدر."
          : "حدث خطأ اتصال أثناء الاختبار؛ لم تُثبت نتيجة HTTP من المصدر.",
        sourceHTTP: null,
        errorType: controller.signal.aborted ? "TIMEOUT" : "NETWORK_ERROR",
        elapsedMs: Date.now() - started,
      }, 502);
    } finally {
      clearTimeout(timer);
    }
  },
};


})();
// END فحص الكتالوج الرئيسي

// BEGIN مجدول تحديث الكتالوج
// Cloudflare cannot read the external YTV catalog (provider denies its egress).
// Android clients now fetch metadata on their own networks; this worker only
// decodes read-only catalog payloads for authenticated users. Keep the historic
// Cron disabled via CLOUD_CATALOG_AUTO_ENABLED=no while phone refresh is active.
function createCatalogRefresh(Base,check){
 const keyName='catalog:auto';
 const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
 const page=`<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>التحديث التلقائي لقنوات العطا</title><style>body{background:#080b0d;color:#f3d57d;font:18px system-ui;max-width:540px;margin:40px auto;padding:20px}input,button{box-sizing:border-box;width:100%;padding:14px;margin:10px 0;font:inherit;border-radius:12px}button{background:#e8bd52;border:0}p{line-height:1.8}</style><h1>التحديث التلقائي للقنوات</h1><p>Cloudflare يفحص القنوات كل 5 دقائق باستخدام def111. عند فشل القراءة أو عدم تطابق أسماء القنوات يحتفظ بالأرقام المحفوظة. لا يوجد تحديث تلقائي على الهاتف.</p><form method="post"><label>مفتاح الإدارة PROBE_KEY</label><input type="password" name="probe_key" autocomplete="off" required minlength="24" maxlength="256"><button name="action" value="status">حالة التحديث والأسرار المطلوبة</button><button name="action" value="start">استئناف التحديث التلقائي والتجربة الآن</button><button name="action" value="stop">إيقاف التحديث التلقائي</button><button name="action" value="refresh">فحص يدوي مرة واحدة</button></form><p>لا تدخل RESPONSE_MASK أو CATALOG_SYNC_KEY هنا. يُضبطان كأسرار في Cloudflare فقط.</p></html>`;
 return class CatalogRefresh extends Base{
  constructor(ctx,env){super(ctx,env);this.ctx=ctx;this.env=env;this.running=null;this.starting=false;}
  autoAllowed(){return this.env.CLOUD_CATALOG_AUTO_ENABLED==='yes';}
  configuration(){return {
   probeKeyConfigured:typeof this.env.PROBE_KEY==='string'&&this.env.PROBE_KEY.length>=24,
   responseMaskConfigured:typeof this.env.RESPONSE_MASK==='string'&&/^[\x20-\x7e]{16}$/.test(this.env.RESPONSE_MASK.replace(/\r?\n$/,'')),
   catalogSyncKeyConfigured:typeof this.env.CATALOG_SYNC_KEY==='string'&&this.env.CATALOG_SYNC_KEY.length>=32,
  };}
  status(state){
   const enabled=this.autoAllowed()&&state.cronPaused!==true;
   return {ok:true,manualOnly:!this.autoAllowed(),...state,
    enabled,autoEnabled:enabled,intervalMs:enabled?300000:null,nextRun:null,
    cron:'*/5 * * * *',configuration:this.configuration()};
  }
  async disableAuto(){
   const state=await this.ctx.storage.get(keyName)||{};
   if(state.enabled||state.nextRun!=null||state.intervalMs!=null)
    await this.ctx.storage.put(keyName,{...state,enabled:false,nextRun:null,intervalMs:null});
   await this.ctx.storage.deleteAlarm();
   return await this.ctx.storage.get(keyName)||{enabled:false,nextRun:null};
  }
  async fetch(request){
   if(request.method==='GET')return new Response(page,{headers:{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",'Referrer-Policy':'no-referrer'}});
   if(request.method!=='POST')return json({ok:false,error:'METHOD_NOT_ALLOWED'},405);
   const secret=this.env.PROBE_KEY;
   if(typeof secret!=='string'||secret.length<24||secret.length>256)return json({ok:false,error:'PROBE_KEY_MISSING'},503);
   if(!(request.headers.get('Content-Type')||'').startsWith('application/x-www-form-urlencoded'))return json({ok:false,error:'FORM_REQUIRED'},415);
   const reader=request.body?.getReader();if(!reader)return json({ok:false,error:'INVALID_BODY'},400);
   let text='';try{let size=0;const chunks=[];for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>4096){await reader.cancel();return json({ok:false,error:'BODY_TOO_LARGE'},413);}chunks.push(value);}const bytes=new Uint8Array(size);let offset=0;for(const b of chunks){bytes.set(b,offset);offset+=b.length;}text=new TextDecoder().decode(bytes);}finally{reader.releaseLock();}
   const form=new URLSearchParams(text),incoming=form.get('probe_key')||'';
   const [a,b]=await Promise.all([incoming,secret].map(v=>crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))));
   let diff=0;const aa=new Uint8Array(a),bb=new Uint8Array(b);for(let i=0;i<aa.length;i++)diff|=aa[i]^bb[i];
   if(diff)return json({ok:false,error:'UNAUTHORIZED'},401);
   const action=form.get('action');
   if(action==='stop'){
    const state=await this.disableAuto();
    await this.ctx.storage.put(keyName,{...state,manualRunId:null,cronPaused:true,enabled:false,nextRun:null,intervalMs:null});
    return json({...this.status({...state,cronPaused:true}),message:'تم إيقاف جدولة القنوات في Cloudflare.'});
   }
   if(action==='status'){
    const state=await this.disableAuto();
    return json(this.status(state));
   }
   if(!['refresh','start','rebaseline','scheduled'].includes(action))return json({ok:false,error:'INVALID_ACTION'},400);
   if(action==='scheduled'&&!this.autoAllowed())return json({ok:false,error:'AUTO_NOT_ENABLED'},410);
   if(action!=='scheduled'&&this.env.CLOUD_CATALOG_MANUAL_ENABLED!=='yes')
    return json({ok:false,enabled:false,manualOnly:true,error:'SOURCE_SYNC_PAUSED_USE_PHONE'},410);
   const state=await this.ctx.storage.get(keyName)||{};
   if(action==='scheduled'&&state.cronPaused===true)
    return json({...this.status(state),skipped:true,reason:'OWNER_PAUSED'});
   // "start" resumes scheduled runs. "refresh" and "rebaseline" never unpause.
   if(this.running||this.starting)return json({ok:false,error:'REFRESH_IN_PROGRESS'},409);
   this.starting=true;
   try{
    const previous=await this.disableAuto();
    const mask=typeof this.env.RESPONSE_MASK==='string'?this.env.RESPONSE_MASK.replace(/\r?\n$/,''):'';
    if(!/^[\x20-\x7e]{16}$/.test(mask))return json({ok:false,error:'RESPONSE_MASK_MISSING_OR_INVALID'},503);
    const sync=this.env.CATALOG_SYNC_KEY;
    if(typeof sync!=='string'||sync.length<32||sync.length>256)return json({ok:false,error:'CATALOG_SYNC_KEY_MISSING'},503);
    const manualRunId=crypto.randomUUID();
    await this.ctx.storage.put(keyName,{...previous,enabled:false,nextRun:null,intervalMs:null,
     manualRunId,cronPaused:action==='start'?false:previous.cronPaused===true,
     lastSaved:null,error:null});
    await this.run(action==='rebaseline',manualRunId);
    const state=await this.ctx.storage.get(keyName)||{};
    return json(this.status(state));
   }finally{this.starting=false;}
  }
  async alarm(){await this.disableAuto();}
  async run(rebaseline=false,manualRunId){
   if(this.running)return this.running;
   this.running=this.perform(rebaseline,manualRunId).finally(()=>{this.running=null;});return this.running;
  }
  async perform(rebaseline=false,manualRunId){
   const state=await this.ctx.storage.get(keyName);
   if(!manualRunId||state?.manualRunId!==manualRunId)return;
   const started=Date.now();
   // No alarm is set: every read and write comes from an explicit owner request.
   await this.ctx.storage.deleteAlarm();
   let report;
   try{
    const response=await check.fetch(new Request('https://internal.invalid/api/internal/catalog-check',{
     method:'POST',body:new URLSearchParams({probe_key:this.env.PROBE_KEY,publish:'yes',...(rebaseline?{rebaseline:'yes'}:{})})
    }),this.env,async payload=>{
     if((await this.ctx.storage.get(keyName))?.manualRunId!==manualRunId)return json({ok:true,ignored:true});
     const id=this.env.SIGNALING.idFromName('global-room');
     return this.env.SIGNALING.get(id).fetch(new Request('https://internal.invalid/api/internal/football-catalog-sync',{
      method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+this.env.CATALOG_SYNC_KEY},body:JSON.stringify(payload)
     }));
    });
    const result=await response.json();
    // Record only the three known catalog host statuses; never store response bodies or keys.
    const allowedBases=new Set(['https://def111.ycnapi.com/api/categories','http://def111.ycnapi.com/api/categories',
      'https://def001.ycnapi.com/api/categories']);
    const sourceAttempts=Array.isArray(result.sourceAttempts)?result.sourceAttempts.slice(0,3)
      .filter(row=>row&&allowedBases.has(row.sourceURL))
      .map(row=>({sourceURL:row.sourceURL,state:String(row.state||'').slice(0,40),
        sourceHTTP:Number.isInteger(row.sourceHTTP)?row.sourceHTTP:null})):null;
    report={lastAttempt:started,lastHTTP:response.status,lastSourceHTTP:Number.isInteger(result.sourceHTTP)?result.sourceHTTP:null,
      sourceAttempts,lastSaved:result.published===true,error:null,diagnostics:null,matched:null,changed:null};
    if(result.publishResult?.diagnostics)report.diagnostics=result.publishResult.diagnostics;
    if(report.lastSaved){report.lastSuccess=Date.now();report.changed=result.publishResult?.changed||0;report.matched=result.publishResult?.matched||0;if(rebaseline)report.lastRebaseline=Date.now();}
    else {
      const knownErrors=new Set(['CONFIG_MISSING','CONFIG_INVALID','TIME_INVALID','UNREADABLE','DECODE_FAILED',
       'INVALID','EMPTY','CATEGORY_HTTP_ERROR','CATEGORY_TOO_LARGE','CATEGORY_UNREADABLE',
       'CATEGORY_AMBIGUOUS','CATEGORY_NOT_FOUND','NO_MATCHING_CHANNELS','DUPLICATE_CHANNEL_ID',
       'INVALID_SOURCE_METADATA','REBASELINE_INCOMPLETE','SAVE_FAILED','NETWORK_ERROR','TIMEOUT']);
      const reason=result.publishResult?.errorCode||result.failureCode;
      report.error=knownErrors.has(reason)?reason:'UPDATE_NOT_SAVED';
    }
   }catch{report={lastAttempt:started,lastSaved:false,error:'UPDATE_FAILED'};}
   const current=await this.ctx.storage.get(keyName)||{};
   if(current.manualRunId===manualRunId)
    await this.ctx.storage.put(keyName,{...current,...report,manualRunId:null,enabled:false,nextRun:null,intervalMs:null});
   await this.ctx.storage.deleteAlarm();
  }
 };
}

export const CatalogRefresh = createCatalogRefresh(DurableObject,mainCatalogCheck);
// END مجدول تحديث الكتالوج

const encoder = new TextEncoder();

// يدير المالك كتالوج كرة القدم. يشغّل العميل التدفقات مباشرةً
// من دون تمريرها عبر خدمة أخرى أو الحصول على بيانات اعتمادها.
const FOOTBALL_FORMATS=["hls","dash","youtube","external","ytv"];
function footballYtvId(value){
  if(typeof value!=="string")return "";
  const raw=value.trim().replace(/[٠-٩۰-۹]/g,c=>String(c.charCodeAt(0)>0x6ef?c.charCodeAt(0)-0x6f0:c.charCodeAt(0)-0x660));
  if(!/^\d{1,19}$/.test(raw))return "";
  const id=BigInt(raw);return id>0n&&id<=9223372036854775807n?id.toString():"";
}
function footballHttps(value){
  const raw=typeof value==="string"?value.trim():"";
  if(!raw || raw.length>2048 || /[\s\u0000-\u001f\u007f]/.test(raw))return "";
  try{
    const u=new URL(raw),host=u.hostname.toLowerCase();
    if(u.protocol!=="https:" || u.username || u.password || (u.port&&u.port!=="443") ||
      !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z](?:[a-z0-9-]*[a-z0-9])?$/i.test(host) ||
      /(^|\.)(localhost|local|internal)$/.test(host))return "";
    u.hash="";return u.href;
  }catch{return "";}
}
function footballYoutube(value){
  const safe=footballHttps(value);if(!safe)return false;
  const u=new URL(safe),host=u.hostname;
  if(!["youtube.com","www.youtube.com","m.youtube.com","youtu.be"].includes(host))return false;
  const id=host==="youtu.be"?u.pathname.slice(1):u.pathname==="/watch"?u.searchParams.get("v"):u.pathname.match(/^\/(?:live|embed|shorts)\/([^/]+)$/)?.[1];
  return /^[A-Za-z0-9_-]{11}$/.test(id||"");
}
function footballText(value,max){
  return typeof value==="string" && value.trim().length>=2 && value.trim().length<=max && !/[\u0000-\u001f<>]/.test(value)?value.trim():"";
}
function footballChange(current,body){
  if(!Number.isSafeInteger(body.revision) || body.revision!==current.revision)return {status:409,error:"القائمة تغيرت؛ حدّثها قبل الحفظ كي لا تضيع تعديلات أخرى"};
  const next=structuredClone(current),channel=body.channel||{},match=body.match||{};
  if(body.action==="saveChannel"||body.action==="saveChannels"){
    const batch=body.action==="saveChannels",rows=batch?body.channels:[channel],ids=new Set();
    if(!Array.isArray(rows)||!rows.length||rows.length>40)return {status:400,error:"أرسل قائمة من قناة واحدة إلى 40 قناة"};
    for(const channel of rows){
    if(!channel||typeof channel!=="object"||Array.isArray(channel)||(batch&&channel.format!=="ytv"))return {status:400,error:"قائمة القنوات غير صحيحة"};
    const id=channel.id||"",index=next.channels.findIndex(c=>c.id===id);
    if(id&&ids.has(id))return {status:400,error:"القناة مكررة في التحديث"};
    if(id)ids.add(id);
    if(id && index<0)return {status:404,error:"القناة غير موجودة؛ حدّث القائمة"};
    const name=footballText(channel.name,80),category=footballText(channel.category,60),provider=footballText(channel.provider,120);
    const format=channel.format,sourceUrl=footballHttps(channel.sourceUrl),streamUrl=format==="ytv"?footballYtvId(channel.streamUrl):footballHttps(channel.streamUrl);
    if(!name||!category||!provider||!sourceUrl||!streamUrl||!FOOTBALL_FORMATS.includes(format)||typeof channel.enabled!=="boolean" || (format==="youtube"&&!footballYoutube(streamUrl)))return {status:400,error:"راجع اسم القناة والقسم والمصدر ونوع المشغل ورقم القناة أو رابط HTTPS الصحيح"};
    if(index<0 && next.channels.length>=40)return {status:409,error:"الحد الأقصى 40 قناة؛ أزل قناة قديمة أولًا"};
    const item={id:id||"fc-"+crypto.randomUUID(),name,category,provider,sourceUrl,streamUrl,format,enabled:channel.enabled};
    if(index<0)next.channels.push(item);else next.channels[index]=item;
    }
    // تحقّق من النسخة النهائية كاملة حتى لا يؤدي تدوير المعرّفات أو تبديلها إلى كتالوج جزئي.
    if(new Set(next.channels.map(c=>c.streamUrl)).size!==next.channels.length)return {status:409,error:"رقم أو رابط القناة مضاف بالفعل؛ عدّل القناة الموجودة بدل تكرارها"};
  }else if(body.action==="deleteChannel"){
    if(!next.channels.some(c=>c.id===body.id))return {status:404,error:"القناة غير موجودة"};
    next.channels=next.channels.filter(c=>c.id!==body.id);
    next.matches=next.matches.map(m=>m.channelId===body.id?{...m,channelId:""}:m);
  }else if(body.action==="saveMatch"){
    const id=match.id||"",index=next.matches.findIndex(m=>m.id===id);
    if(id && index<0)return {status:404,error:"المباراة غير موجودة؛ حدّث القائمة"};
    const home=footballText(match.home,60),away=footballText(match.away,60),league=footballText(match.league,80),channelId=typeof match.channelId==="string"?match.channelId:"";
    const score=v=>v===null||v===undefined?null:Number.isInteger(v)&&v>=0&&v<=99?v:NaN;
    const homeScore=score(match.homeScore),awayScore=score(match.awayScore);
    if(!home||!away||home===away||!league||!Number.isSafeInteger(match.startsAt)||match.startsAt<1577836800000||match.startsAt>4102444800000||!["scheduled","live","finished"].includes(match.status)||Number.isNaN(homeScore)||Number.isNaN(awayScore)||(homeScore===null)!==(awayScore===null)||(channelId&&!next.channels.some(c=>c.id===channelId)))return {status:400,error:"راجع الفريقين والبطولة والموعد والحالة والنتيجة والقناة المختارة"};
    if(next.matches.some(m=>m.id!==id && m.home===home && m.away===away && m.startsAt===match.startsAt))return {status:409,error:"المباراة مضافة بالفعل في الموعد نفسه"};
    if(index<0 && next.matches.length>=80)return {status:409,error:"الحد الأقصى 80 مباراة؛ أزل مباراة قديمة أولًا"};
    const item={id:id||"fm-"+crypto.randomUUID(),home,away,league,startsAt:match.startsAt,status:match.status,channelId,homeScore:match.status==="scheduled"?null:homeScore,awayScore:match.status==="scheduled"?null:awayScore};
    if(index<0)next.matches.push(item);else next.matches[index]=item;
  }else if(body.action==="deleteMatch"){
    if(!next.matches.some(m=>m.id===body.id))return {status:404,error:"المباراة غير موجودة"};
    next.matches=next.matches.filter(m=>m.id!==body.id);
  }else return {status:400,error:"اختر إضافة أو تعديل أو إزالة قناة أو مباراة"};
  next.revision++;next.updatedAt=Date.now();
  if(encoder.encode(JSON.stringify(next)).length>96*1024)return {status:413,error:"حجم القائمة كبير؛ اختصر روابط المصادر أو أزل إدخالات قديمة"};
  return {catalog:next};
}

async function hashPassword(text){
  const buf = await crypto.subtle.digest("SHA-256", encoder.encode(String(text)));
  return [...new Uint8Array(buf)].map(b=>b.toString(16).padStart(2,"0")).join("");
}

// يرفض WebCrypto في Cloudflare Workers حاليًا عدد دورات PBKDF2 الأكبر من 100,000.
// احتفظ بتنسيق تخزين ذي إصدار: pbkdf2:<rounds>:<salt>:<digest>.
// تظل أي بصمة أقدم بعدد دورات مدعوم مختلف قابلة للقراءة بواسطة
// passwordMatches باستخدام العدد المضمّن في القيمة المخزنة.
const KDF_ITERATIONS=100000;
async function securePassword(password){
  const salt=crypto.getRandomValues(new Uint8Array(16));
  const key=await crypto.subtle.importKey('raw',encoder.encode(String(password)),{name:'PBKDF2'},false,['deriveBits']);
  const result=await crypto.subtle.deriveBits({name:'PBKDF2',salt,iterations:KDF_ITERATIONS,hash:'SHA-256'},key,256);
  const hex=bytes=>[...bytes].map(b=>b.toString(16).padStart(2,'0')).join('');
  return `pbkdf2:${KDF_ITERATIONS}:${hex(salt)}:${hex(new Uint8Array(result))}`;
}
async function passwordMatches(password, stored){
  if(!stored || typeof stored!=='string')return false;
  if(!stored.startsWith('pbkdf2:'))return stored===await hashPassword(password); // backwards-compatible accounts
  const parts=stored.split(':');
  const rounds=Number(parts[1]);
  if(parts.length!==4 || !Number.isInteger(rounds) || rounds<100000 || rounds>500000 || !/^[0-9a-f]{32}$/.test(parts[2]) || !/^[0-9a-f]{64}$/.test(parts[3]))return false;
  const salt=Uint8Array.from(parts[2].match(/../g),v=>parseInt(v,16));
  const key=await crypto.subtle.importKey('raw',encoder.encode(String(password)),{name:'PBKDF2'},false,['deriveBits']);
  const derived=new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',salt,iterations:rounds,hash:'SHA-256'},key,256));
  const expected=Uint8Array.from(parts[3].match(/../g),v=>parseInt(v,16));
  let mismatch=0;
  for(let i=0;i<expected.length;i++)mismatch|=derived[i]^expected[i];
  return mismatch===0;
}

function j(data,status=200){
  return new Response(JSON.stringify(data),{
    status,
    headers:{"content-type":"application/json;charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"}
  });
}

// تناسب بيانات المنشور القديمة الصحيحة هذا الحد؛ ارفض قبل JSON.parse،
// بما في ذلك الطلبات المقسمة التي لا تحتوي Content-Length موثوقًا.
const MAX_API_JSON_BYTES=4*1024*1024;
const RASTER_IMAGE_TYPES=new Set(["image/jpeg","image/png","image/webp","image/gif","image/avif","image/heic","image/heif","image/bmp","image/x-ms-bmp"]);
async function readApiJson(request){
  if(Number(request.headers.get("content-length"))>MAX_API_JSON_BYTES)return {error:j({ok:false,error:"حجم الطلب أكبر من المسموح"},413)};
  if(!request.body)return {body:{}};
  const reader=request.body.getReader(),chunks=[];let size=0;
  try{
    for(;;){
      const {done,value}=await reader.read();if(done)break;
      size+=value.byteLength;
      if(size>MAX_API_JSON_BYTES){await reader.cancel();return {error:j({ok:false,error:"حجم الطلب أكبر من المسموح"},413)};}
      chunks.push(value);
    }
  }finally{reader.releaseLock();}
  if(!size)return {body:{}};
  const bytes=new Uint8Array(size);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  try{
    const body=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
    if(!body || Array.isArray(body) || typeof body!=="object")throw Error();
    return {body};
  }catch{return {error:j({ok:false,error:"صيغة الطلب غير صالحة"},400)};}
}

const MAX_ADHAN_BYTES=20*1024*1024;
async function readAdhanAudio(request){
  const reader=request.body.getReader(),chunks=[];let size=0;
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
      if(size>MAX_ADHAN_BYTES){await reader.cancel();return null;}chunks.push(value);}
  }finally{reader.releaseLock();}
  if(!size)return null;
  const bytes=new Uint8Array(size);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  return bytes;
}
function isAdhanAudio(bytes){
  const text=(start,len)=>String.fromCharCode(...bytes.slice(start,start+len));
  return text(0,3)==="ID3" || text(0,4)==="OggS" || text(0,4)==="fLaC" ||
    (text(0,4)==="RIFF"&&text(8,4)==="WAVE") || text(4,4)==="ftyp" ||
    (bytes[0]===255 && (bytes[1]&0xe0)===0xe0);
}

// ادمج الإعجابات القديمة مع التفاعلات الحديثة؛ ولكل شخص تفاعل ظاهر واحد.
function postReactionMembers(post){
  const members=new Map();
  for(const name of Array.isArray(post.likes)?post.likes:[])if(typeof name==="string"&&name)members.set(name,"like");
  for(const kind of ["like","love","haha","wow","sad","angry","dislike"]){
    for(const name of Array.isArray(post.reactions?.[kind])?post.reactions[kind]:[])if(typeof name==="string"&&name)members.set(name,kind);
  }
  return members;
}

export class SignalingRoom extends DurableObject {
  constructor(ctx, env){
    super(ctx, env);
    this.ctx=ctx;
    this.env=env;
    this.activeOperations=new Set();
    this.resetClosing=false;
    this.resetStepBusy=false;
    this.accountDeleteBusy=false;
    this.accountDeleteClosing=false;
    this.accountStatusBusy=new Set();
    this.watchRooms=new Map();this.watchMembers=new Map();this.watchRates=new Map();
    this.pollVoteRates=new Map();
    this.watchLock=Promise.resolve();
  }

  trackOperation(fn){
    const operation=Promise.resolve().then(fn);
    this.activeOperations.add(operation);
    operation.finally(()=>this.activeOperations.delete(operation)).catch(()=>{});
    return operation;
  }

  async resetActive(){
    const state=await this.ctx.storage.get("owner-reset:plan");
    if(state && !["accounts","posts"].includes(state.kind)){
      await this.ctx.storage.delete("owner-reset:plan");this.resetClosing=false;return false;
    }
    return this.resetClosing || state?.phase==="deleting" || this.accountDeleteClosing || !!await this.ctx.storage.get("admin-delete:job");
  }

  async enqueuePostNotifications(post){
    await this.ctx.storage.put(`post-notify:${post.id}`,{postId:post.id,cursor:""});
    const due=Date.now()+1000,current=await this.ctx.storage.getAlarm?.();
    if(!current || current>due)await this.ctx.storage.setAlarm?.(due);
  }

  async alarm(){
    if(await this.resetActive()){
      await this.ctx.storage.setAlarm(Date.now()+5000);return;
    }
    return this.trackOperation(async()=>{
      const pending=await this.ctx.storage.list({prefix:"post-notify:",limit:1});
      const entry=[...pending][0];if(!entry)return;
      const [key,job]=entry;
      const post=await this.ctx.storage.get(`post:${job.postId}`);
      if(!post || post.archived || !await this.canSeeContent(post.author,post.author)){
        await this.ctx.storage.delete(key);
      }else{
        // احفظ مؤشرًا: لا ينتظر النشر اكتمال جميع الحسابات أو إشعارات الأجهزة.
        const page=await this.ctx.storage.list({prefix:"user:",limit:25,...(job.cursor?{startAfter:job.cursor}:{})});
        for(const [userKey,user] of page){
          const to=user.username;
          if(!to || to===post.author || user.banned || user.disabled || Number(user.createdAt||0)>post.createdAt ||
            !await this.canSeeContent(to,post.author))continue;
          // الكتم يوقف إشعارات منشورات المكتوم، من دون حجب بروفايله الصريح.
          if((await this.mutedUsers(to)).includes(post.author))continue;
          const id=`new-post:${post.id}:${to}`;
          const list=await this.ctx.storage.get(`notifications:${to}`)||[];
          if(list.some(n=>n.id===id))continue;
          const notification={id,type:"new-post",from:post.author,postId:post.id,createdAt:post.createdAt,read:false};
          await this.ctx.storage.put(`notifications:${to}`,[...list,notification].slice(-300));
          this.scheduleUserPush(to,{...notification,eventId:id});
          const target=this.findUser(to);
          if(target){
            const author=await this.user(post.author);
            this.send(target,{...notification,fromName:author?.fullName||author?.displayName||"مستخدم"});
          }
        }
        if(page.size<25)await this.ctx.storage.delete(key);
        else{job.cursor=[...page.keys()].at(-1);await this.ctx.storage.put(key,job);}
      }
      if((await this.ctx.storage.list({prefix:"post-notify:",limit:1})).size)
        await this.ctx.storage.setAlarm(Date.now()+1000);
    });
  }

  ownerEmail(){return String(this.env.SUPER_ADMIN_EMAIL||"").trim().toLowerCase();}

  ownerRegistrationAllowed(username,email){
    return username!==this.ownerUsername() || !!this.ownerEmail() && String(email||"").trim().toLowerCase()===this.ownerEmail();
  }

  async resetInventory(){
    const byCategory={};let cursor,total=0;
    do{
      const page=await this.ctx.storage.list({limit:200,...(cursor?{startAfter:cursor}:{})});
      const keys=[...page.keys()];
      for(const key of keys){
        if(key==="owner-reset:plan")continue;
        const category=key.includes(":")?key.split(":",1)[0]:key;
        byCategory[category]=(byCategory[category]||0)+1;total++;
      }
      cursor=keys.length===200?keys.at(-1):undefined;
    }while(cursor);
    let media={configured:!!this.env.MEDIA_BUCKET,count:0,bytes:0};
    if(this.env.MEDIA_BUCKET){
      let next;
      do{
        const page=await this.env.MEDIA_BUCKET.list({limit:1000,...(next?{cursor:next}:{})});
        for(const object of page.objects){media.count++;media.bytes+=Number(object.size||0);}
        next=page.truncated?page.cursor:undefined;
      }while(next);
    }
    return {durableObjectKeys:total,byCategory,media,keepAccount:this.ownerUsername(),keptAccounts:[this.ownerUsername()],deleteOwnerAccount:false};
  }

  // تحقق صارم من مدخل الاستطلاع؛ يعيد {poll} للتخزين الداخلي أو {error}.
  parsePollInput(raw){
    if(!raw || typeof raw!=="object" || Array.isArray(raw))return {error:"بيانات الاستطلاع غير صحيحة"};
    const question=typeof raw.question==="string"?raw.question.trim():"";
    if(question.length<1 || question.length>280)return {error:"سؤال الاستطلاع يجب أن يكون بين 1 و280 حرفًا"};
    if(!Array.isArray(raw.options) || raw.options.length<2 || raw.options.length>4)
      return {error:"الاستطلاع يحتاج من خيارين إلى أربعة خيارات"};
    const options=[];
    for(const value of raw.options){
      const text=typeof value==="string"?value.trim():"";
      if(text.length<1 || text.length>80)return {error:"كل خيار في الاستطلاع يجب أن يكون بين 1 و80 حرفًا"};
      if(options.some(o=>o.text===text))return {error:"خيارات الاستطلاع مكررة"};
      options.push({id:String(options.length+1),text,votes:[]});
    }
    const durationHours=raw.durationHours===undefined?24:raw.durationHours;
    if(!Number.isInteger(durationHours) || durationHours<1 || durationHours>168)
      return {error:"مدة الاستطلاع يجب أن تكون عددًا صحيحًا من 1 إلى 168 ساعة"};
    return {poll:{question,options,endsAt:Date.now()+durationHours*60*60*1000}};
  }

  // ملخص آمن للعرض: أعداد فقط، بلا أسماء مصوتين أبدًا.
  pollSummary(post,viewer){
    const poll=post?.poll;
    if(!poll || typeof poll!=="object" || typeof poll.question!=="string" ||
      !Array.isArray(poll.options) || poll.options.length<2 || poll.options.length>4)return null;
    let totalVotes=0,myVote=null;
    const options=poll.options.map((option,index)=>{
      const votes=Array.isArray(option?.votes)?option.votes:[];
      const id=String(option?.id||index+1);
      totalVotes+=votes.length;
      if(viewer && votes.includes(viewer))myVote=id;
      return {id,text:String(option?.text||""),count:votes.length};
    });
    if(options.some(o=>!o.text))return null;
    return {question:poll.question,endsAt:Number(poll.endsAt||0),totalVotes,myVote,options};
  }

  async mutedUsers(username){
    const list=await this.ctx.storage.get(`muted:${username}`)||[];
    return Array.isArray(list)?list.filter(name=>typeof name==="string"):[];
  }

  async clearPinnedIf(author,postId){
    if(author && postId && await this.ctx.storage.get(`pinnedPost:${author}`)===postId)
      await this.ctx.storage.delete(`pinnedPost:${author}`);
  }

  async visiblePost(post,viewer,depth=0){
    if(!post || !await this.canSeeContent(viewer,post.author))return null;
    const out={...post,likes:[],comments:[],reactions:{}};
    // الاستطلاع الداخلي يحمل أسماء المصوتين؛ لا يخرج إلا ملخصه الآمن.
    const summary=this.pollSummary(post,viewer);
    if(summary)out.poll=summary;else delete out.poll;
    out.pinned=await this.ctx.storage.get(`pinnedPost:${post.author}`)===post.id;
    const identities=new Map(),commentPeople=new Map();
    const identity=async name=>{
      if(identities.has(name))return identities.get(name);
      const user=await this.user(name);
      let result=null;
      if(user && !user.banned && !user.disabled && !await this.isBlockedBetween(viewer,name)){
        // تحتفظ الأسماء البديلة المعتمة داخل كل استجابة بالتعدادات المختلفة من دون كشف
        // اسم مستخدم أو صورة أو رابط ملف شخصي أو معرّف تتبّع مشترك بين المنشورات.
        result=user.accountHidden && name!==viewer?`~anonymous:${identities.size}`:name;
      }
      identities.set(name,result);return result;
    };
    for(const name of post.likes||[]){const id=await identity(name);if(id)out.likes.push(id)}
    for(const [kind,names] of Object.entries(post.reactions||{})){
      out.reactions[kind]=[];
      for(const name of Array.isArray(names)?names:[]){const id=await identity(name);if(id)out.reactions[kind].push(id)}
    }
    const commentView=async comment=>{
      const author=await identity(comment.author);if(!author)return null;
      // تحتاج معاينات الموجز إلى الأسماء، لا إلى نسخة مضمّنة من الصورة نفسها في
      // كل تعليق. تُحمّل الصور الكاملة في لوحة الأشخاص المقسمة إلى صفحات.
      if(!commentPeople.has(author))commentPeople.set(author,await this.interactionPerson(author,false));
      return {...comment,author,authorInfo:commentPeople.get(author)};
    };
    for(const comment of post.comments||[]){
      const visible=await commentView(comment);if(!visible)continue;
      const replies=[];
      for(const reply of comment.replies||[]){const item=await commentView(reply);if(item)replies.push(item)}
      out.comments.push({...visible,replies});
    }
    delete out.sharedPost;
    if(post.sharedPostId){
      const original=await this.ctx.storage.get(`post:${post.sharedPostId}`);
      const shared=original && !original.archived && depth<3?await this.visiblePost(original,viewer,depth+1):null;
      if(shared)out.sharedPost={...shared,authorInfo:await this.publicUser(shared.author)};
      else {delete out.sharedPostId;delete out.sharedFrom;out.sharedPost=null;}
    }
    return out;
  }

  sockets(){ try{return this.ctx.getWebSockets()}catch{return []} }
  meta(ws){ try{return ws.deserializeAttachment()||{}}catch{return {}} }
  setMeta(ws,data){ try{ws.serializeAttachment(data)}catch{} }
  send(ws,obj){ try{ws.send(JSON.stringify(obj));return true}catch{return false} }

  findUser(username){
    for(const ws of this.sockets()){
      if(this.meta(ws).user===username)return ws;
    }
    return null;
  }

  findUsers(username){
    return this.sockets().filter(ws=>this.meta(ws).user===username);
  }

  // Call signals go to every socket of the user (phone + web), not just the
  // first. send() returns false when the socket throws; online means at
  // least one socket accepted the message.
  sendToUser(username,obj){
    let delivered=false;
    for(const ws of this.findUsers(username)){
      if(this.send(ws,obj))delivered=true;
    }
    return delivered;
  }

  async accountState(user){
    if(!user)return null;
    const state=await this.ctx.storage.get(`account-state:${user.username}`);
    return state?{...user,banned:!!state.banned,disabled:!!state.disabled,moderationVersion:Number(state.version||0)}:user;
  }

  async user(username){
    return this.accountState(await this.ctx.storage.get(`user:${username}`)||null);
  }

  async publicUser(username){
    const u=await this.user(username);
    if(!u || u.banned || u.disabled)return null;
    return {
      username:u.username,
      displayName:u.displayName||u.username,
      fullName:u.fullName||u.displayName||u.username,
      country:u.country||"",
      city:u.city||"",
      education:u.education||"",
      work:u.work||"",
      createdAt:u.createdAt||null,
      allowFriendRequests:u.allowFriendRequests!==false,
      bio:u.bio||"",
      cover:u.cover||"",
      accountPrivate:!!u.accountPrivate,
      accountHidden:!!u.accountHidden,
      avatar:u.avatar||"",
      isOnline:!!this.findUser(username),
      lastSeen:Number(await this.ctx.storage.get(`lastSeen:${username}`))||0
    };
  }


  // لا يمكن العثور على الحساب المخفي عبر البحث أو قوائم الظهور أو قوائم الأصدقاء العامة.
  // يقتصر الوصول المباشر على المالك وأصدقائه المؤكدين ومستلم طلب الصداقة
  // الذي بدأه الحساب المخفي. ولا تجعل الصداقة الحساب عامًا.
  async canViewProfile(viewer, target){
    if(!viewer || !target || await this.isBlockedBetween(viewer,target))return false;
    const u=await this.user(target);
    if(!u || u.banned || u.disabled)return false;
    if(viewer===target)return true;
    if(!u.accountHidden)return true;
    if(await this.canCommunicate(viewer,target))return true;
    return (await this.incomingFriendRequests(viewer)).some(r=>r.from===target);
  }

  async friends(username){
    return await this.ctx.storage.get(`friends:${username}`)||[];
  }

  async incomingFriendRequests(username){
    return await this.ctx.storage.get(`friendIncoming:${username}`)||[];
  }

  async outgoingFriendRequests(username){
    return await this.ctx.storage.get(`friendOutgoing:${username}`)||[];
  }

  async friendState(me,target){
    if(me===target)return "self";
    if((await this.friends(me)).includes(target))return "friends";
    if((await this.incomingFriendRequests(me)).some(r=>r.from===target))return "incoming";
    if((await this.outgoingFriendRequests(me)).some(r=>r.to===target))return "outgoing";
    return "none";
  }

  async blockedUsers(username){
    return await this.ctx.storage.get(`blocked:${username}`)||[];
  }

  async isBlockedBetween(a,b){
    if(!a || !b)return false;
    return (await this.blockedUsers(a)).includes(b) || (await this.blockedUsers(b)).includes(a);
  }

  // سياسة تفويض واحدة لمحادثات HTTP وWebSocket وإشارات المكالمات وحالة الوجود.
  async canCommunicate(a,b){
    if(!a || !b || a===b || await this.isBlockedBetween(a,b))return false;
    const ua=await this.user(a),ub=await this.user(b);
    if(!ua || !ub || ua.banned || ub.banned || ua.disabled || ub.disabled)return false;
    return (await this.friends(a)).includes(b) && (await this.friends(b)).includes(a);
  }

  async canSeeContent(viewer,author){
    if(!author)return false;
    if(await this.isBlockedBetween(viewer,author))return false;
    const user=await this.user(author);
    if(!user || user.banned || user.disabled)return false;
    if(viewer===author)return true;
    return !!user && ((user.accountHidden || user.accountPrivate)
      ? await this.canCommunicate(viewer,author) : true);
  }

  async interactionPerson(username,includeAvatar=true){
    if(String(username).startsWith("~anonymous:"))return {username,fullName:"حساب مخفي",displayName:"حساب مخفي",avatar:"",anonymous:true};
    const u=await this.publicUser(username);
    return u?{username:u.username,fullName:u.fullName,displayName:u.displayName,...(includeAvatar?{avatar:u.avatar}:{})}:null;
  }

  // يظل المتابعة أو المشاركة كاشفًا للهوية وتبقى سياستهما السابقة.
  async canRevealInteraction(actor,audience){
    const u=await this.user(actor);
    return !u?.accountHidden || actor===audience || await this.canCommunicate(actor,audience);
  }

  async setBlock(username,target,block){
    const list=await this.blockedUsers(username);
    const next=block?[...new Set([...list,target])]:list.filter(name=>name!==target);
    await this.ctx.storage.put(`blocked:${username}`,next);
    if(block){
      for(const [a,b] of [[username,target],[target,username]]){
        await this.ctx.storage.put(`friends:${a}`,(await this.friends(a)).filter(x=>x!==b));
        await this.ctx.storage.put(`friendIncoming:${a}`,(await this.incomingFriendRequests(a)).filter(x=>x.from!==b));
        await this.ctx.storage.put(`friendOutgoing:${a}`,(await this.outgoingFriendRequests(a)).filter(x=>x.to!==b));
      }
    }
  }

  async createSession(username){
    const token=crypto.randomUUID()+crypto.randomUUID();
    const user=await this.user(username);
    await this.ctx.storage.put(`session:${token}`,{username,createdAt:Date.now(),authVersion:Number(user?.authVersion||0),moderationVersion:Number(user?.moderationVersion||0)});
    return token;
  }

  async session(token){
    const session=token ? (await this.ctx.storage.get(`session:${token}`)||null) : null;
    if(!session)return null;
    const u=await this.user(session.username);
    if(!u || u.banned || u.disabled || Number(session.moderationVersion||0)!==Number(u.moderationVersion||0) || Number(session.authVersion||0)!==Number(u.authVersion||0))return null;
    // أبقِ الجلسات الحالية صالحة، مع تحديد أقصى مدة لها للسلامة.
    if(Date.now()-Number(session.createdAt||0)>30*24*60*60*1000)return null;
    return session;
  }

  ownerUsername(){
    return String(this.env.SUPER_ADMIN_USERNAME||"").trim().toLowerCase();
  }

  async roleFor(username){
    const name=String(username||"").trim().toLowerCase();
    if(name && name===this.ownerUsername()){
      const user=await this.user(name);
      if(user && (!this.ownerEmail() || String(user.email||"").toLowerCase()===this.ownerEmail()))return "super_admin";
    }
    const moderators=await this.ctx.storage.get("admin-moderators:v2")||[];
    return name && moderators.includes(name)?"moderator":"user";
  }

  async requireAdmin(token, allowModerator=false){
    const session=await this.session(String(token||""));
    if(!session)return {error:j({ok:false,error:"الجلسة منتهية"},401)};
    const role=await this.roleFor(session.username);
  // تقتصر كل صلاحيات الإدارة، بما فيها النسخ الاحتياطي، على المالك المحدد.
    if(role!=="super_admin" && !(allowModerator && role==="moderator"))return {error:j({ok:false,error:"صلاحيات المدير الرئيسي فقط"},403)};
    return {session,role};
  }

  async requireAdminPassword(password){
    if(this.adminPasswordBusy)return j({ok:false,error:"تحقق حماية قيد التنفيذ؛ حاول بعد قليل"},409);
    this.adminPasswordBusy=true;
    try{
      const owner=this.ownerUsername(),record=await this.ctx.storage.get(`admin-security:${owner}`);
      if(!record)return j({ok:false,error:"اضبط كلمة حماية الإدارة أولًا باستخدام كود بريد المدير",code:"ADMIN_PASSWORD_SETUP_REQUIRED"},403);
      const key=`admin-security-attempts:${owner}`,storedAttempts=await this.ctx.storage.get(key),attempts=storedAttempts||{count:0,until:0};
      if(attempts.until>Date.now())return j({ok:false,error:"محاولات حماية كثيرة؛ حاول بعد 15 دقيقة",code:"ADMIN_PASSWORD_LOCKED"},429);
      if(attempts.until)attempts.count=0;
      if(typeof password!=="string" || password.length>128 || !await passwordMatches(password,record.hash)){
        attempts.count++;attempts.until=attempts.count>=5?Date.now()+900000:0;
        await this.ctx.storage.put(key,attempts);
        return j({ok:false,error:"كلمة حماية الإدارة غير صحيحة",code:"ADMIN_PASSWORD_REQUIRED"},403);
      }
      if(storedAttempts)await this.ctx.storage.delete(key);return null;
    }finally{this.adminPasswordBusy=false;}
  }

  // إشارات مؤقتة وخاصة لغرفة المشاهدة. تبقى الوسائط في WebRTC؛ ولا يوجد تسجيل أو حفظ دائم لـSDP.
  async watchRoomApi(request,body){
    if(request.method!=="POST")return j({ok:false,error:"طريقة الطلب غير مدعومة"},405);
    const session=await this.session(String(body.token||""));
    if(!session)return j({ok:false,error:"الجلسة منتهية"},401);
    const task=this.watchLock.then(()=>this.watchRoomAction(session.username,body));
    this.watchLock=task.catch(()=>{});return task;
  }
  watchRemove(room,peerId){
    const member=room.members.get(peerId);if(!member)return;
    if(this.watchMembers.get(member.username)?.peerId===peerId)this.watchMembers.delete(member.username);
    room.members.delete(peerId);
    if(!room.members.size)this.watchRooms.delete(room.code);
    else if(room.host===member.username)room.host=[...room.members.values()][0].username;
  }
  watchSweep(){
    const now=Date.now();
    for(const room of this.watchRooms.values())for(const member of room.members.values())
      if(now-member.lastSeen>75000||now-room.createdAt>4*60*60*1000)this.watchRemove(room,member.peerId);
    for(const [key,rate] of this.watchRates)if(now-rate.start>60000)this.watchRates.delete(key);
  }
  watchRate(user,kind,max){
    const key=user+":"+kind,now=Date.now(),old=this.watchRates.get(key);
    const rate=old&&now-old.start<60000?old:{start:now,count:0};
    if(rate.count>=max)return false;rate.count++;this.watchRates.set(key,rate);return true;
  }
  watchView(room,self,after=0){
    self.queue=self.queue.filter(event=>event.seq>after);
    return {ok:true,code:room.code,myPeerId:self.peerId,host:room.host,channelId:room.channelId,channelName:room.channelName,
      limit:6,cursor:self.seq,members:[...room.members.values()].map(m=>({peerId:m.peerId,username:m.username,name:m.name,
      cameraOn:m.cameraOn,micOn:m.micOn,avatar:m.avatar||""})),signals:self.queue};
  }
  async watchRoomAction(username,body){
    this.watchSweep();const action=String(body.action||""),now=Date.now();
    if(!this.watchRate(username,action==="signal"?"signal":action==="create"||action==="join"?"join":"state",
      action==="signal"?360:action==="create"||action==="join"?12:100))return j({ok:false,error:"انتظر قليلًا قبل إعادة المحاولة"},429);
    const clientId=String(body.clientId||"");
    if(!/^[A-Za-z0-9-]{16,64}$/.test(clientId))return j({ok:false,error:"معرّف الجهاز غير صحيح"},400);
    const proof=await hashPassword(String(body.token||""));
    const current=this.watchMembers.get(username);
    if(action==="leave"){
      if(current){const room=this.watchRooms.get(current.code),self=room?.members.get(current.peerId);
        if(self?.clientId!==clientId||self?.proof!==proof)return j({ok:false,error:"الغرفة مفتوحة من جهاز آخر"},409);
        if(room)this.watchRemove(room,current.peerId);}
      return j({ok:true,left:true});
    }
    if(!["create","join","poll","signal"].includes(action))return j({ok:false,error:"إجراء الغرفة غير صحيح"},400);
    let code=String(body.code||"").replace(/[\s-]/g,"").toUpperCase(),room=this.watchRooms.get(code);
    if(action==="create"||action==="join"){
      if(current){const active=this.watchRooms.get(current.code),self=active?.members.get(current.peerId);
        if(self?.clientId===clientId&&self?.proof===proof&&(action==="create"||current.code===code))return j(this.watchView(active,self));
        return j({ok:false,error:"غادر الغرفة الحالية أو أغلقها على الجهاز الآخر أولًا"},409);}
      if(action==="create"){
        if(this.watchRooms.size>=32)return j({ok:false,error:"غرف المشاهدة مشغولة الآن؛ حاول لاحقًا"},503);
        const id=String(body.channelId||""),catalog=await this.ctx.storage.get("football:catalog");
        const channel=catalog?.channels?.find(c=>c.id===id&&c.enabled);
        if(id&&!channel)return j({ok:false,error:"القناة لم تعد متاحة؛ حدّث القائمة"},400);
        do{
          code="";
          while(code.length<3){const bytes=crypto.getRandomValues(new Uint8Array(6));
            for(const byte of bytes)if(byte<234&&code.length<3)code+=String.fromCharCode(65+byte%26);}
        }while(this.watchRooms.has(code));
        room={code,host:username,createdAt:now,channelId:id,channelName:channel?.name||"غرفة مشاهدة",members:new Map()};
      }else{
        if(!/^[A-Z]{3}$/.test(code))return j({ok:false,error:"كود الغرفة ثلاثة حروف إنجليزية"},400);
        if(!room)return j({ok:false,error:"الغرفة انتهت أو الكود غير صحيح"},404);
        if(!await this.canCommunicate(username,room.host))return j({ok:false,error:"الدخول متاح لأصدقاء صاحب الغرفة فقط"},403);
        for(const peer of room.members.values())if(await this.isBlockedBetween(username,peer.username))return j({ok:false,error:"تعذر دخول هذه الغرفة"},403);
        if(room.members.size>=6)return j({ok:false,error:"الغرفة مكتملة؛ الحد ستة أشخاص"},409);
      }
      const user=await this.user(username);if(!user||user.disabled||user.banned)return j({ok:false,error:"الحساب غير متاح"},403);
      const self={username,name:String(user.fullName||user.displayName||username).slice(0,80),avatar:String(user.avatar||"").slice(0,2048),peerId:crypto.randomUUID(),clientId,proof,
        lastSeen:now,cameraOn:body.cameraOn!==false,micOn:body.micOn!==false,seq:0,queue:[],sent:new Map()};
      room.members.set(self.peerId,self);this.watchRooms.set(code,room);this.watchMembers.set(username,{code,peerId:self.peerId});
      return j(this.watchView(room,self));
    }
    if(!room)return j({ok:false,error:"انتهت غرفة المشاهدة"},410);
    const self=room.members.get(String(body.peerId||""));
    if(!self||self.username!==username||self.clientId!==clientId||self.proof!==proof)return j({ok:false,error:"لست عضوًا في هذه الغرفة"},403);
    for(const peer of room.members.values())if(peer!==self&&await this.isBlockedBetween(username,peer.username)){
      this.watchRemove(room,self.peerId);return j({ok:false,error:"تعذر الاستمرار في الغرفة"},403);}
    self.lastSeen=now;
    if(typeof body.cameraOn==="boolean")self.cameraOn=body.cameraOn;
    if(typeof body.micOn==="boolean")self.micOn=body.micOn;
    if(action==="poll"){
      const after=body.after??0;if(!Number.isSafeInteger(after)||after<0||after>self.seq)return j({ok:false,error:"مؤشر الإشارات غير صحيح"},400);
      const response=j(this.watchView(room,self,after));response.headers.set("cache-control","no-store");return response;
    }
    const signal=body.signal,kind=signal?.type,target=room.members.get(String(signal?.to||"")),id=String(signal?.signalId||"");
    if(!target||target===self||!/^[-A-Za-z0-9]{8,80}$/.test(id)||!["offer","answer","ice","restart"].includes(kind))return j({ok:false,error:"إشارة اتصال غير صحيحة"},400);
    let value={};
    if(kind==="offer"||kind==="answer"){
      if(signal.sdp?.type!==kind||typeof signal.sdp.sdp!=="string"||signal.sdp.sdp.length<1||signal.sdp.sdp.length>24000)return j({ok:false,error:"وصف الاتصال غير صحيح"},400);
      value={sdp:{type:kind,sdp:signal.sdp.sdp}};
    }else if(kind==="ice"){
      const c=signal.candidate;
      if(!c||typeof c.candidate!=="string"||c.candidate.length>4096||!Number.isInteger(c.sdpMLineIndex)||c.sdpMLineIndex<0||c.sdpMLineIndex>32||
        (c.sdpMid!==null&&c.sdpMid!==undefined&&(typeof c.sdpMid!=="string"||c.sdpMid.length>128)))return j({ok:false,error:"مسار اتصال غير صحيح"},400);
      value={candidate:{candidate:c.candidate,sdpMid:c.sdpMid??null,sdpMLineIndex:c.sdpMLineIndex}};
    }
    for(const [key,time] of self.sent)if(now-time>120000)self.sent.delete(key);
    if(self.sent.has(id))return j({ok:true,duplicate:true});
    const event={...value,type:kind,signalId:id,from:self.peerId,to:target.peerId,code,seq:target.seq+1,createdAt:now};
    if(target.queue.length>=128||encoder.encode(JSON.stringify([...target.queue,event])).length>96*1024)return j({ok:false,error:"انتظر استلام الإشارات ثم أعد المحاولة"},429);
    target.seq++;target.queue.push(event);self.sent.set(id,now);
    const socket=this.findUser(target.username);if(socket)this.send(socket,{type:"watch-room-signal",signal:event});
    return j({ok:true});
  }

  async footballApi(request,url){
    const admin=url.pathname==="/api/admin/football";
    if(request.method!=="GET" && (!admin||request.method!=="POST"))return j({ok:false,error:"طريقة الطلب غير مدعومة"},405);
    let body={};
    if(request.method==="POST"){
      if(Number(request.headers.get("content-length")||0)>16*1024)return j({ok:false,error:"حجم الطلب أكبر من المسموح"},413);
      const reader=request.body?.getReader();if(!reader)return j({ok:false,error:"بيانات الطلب غير مكتملة"},400);
      const chunks=[];let size=0;
      try{
        for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
          if(size>16*1024){await reader.cancel();return j({ok:false,error:"حجم الطلب أكبر من المسموح"},413);}chunks.push(value);}
        const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
        body=JSON.parse(new TextDecoder().decode(bytes));if(!body||Array.isArray(body)||typeof body!=="object")throw Error();
      }catch{return j({ok:false,error:"بيانات الطلب غير صحيحة"},400);}finally{reader.releaseLock();}
    }
    if(admin){const auth=await this.requireAdmin((request.method==="GET"?url.searchParams.get("token"):body.token)||bearerToken(request));if(auth.error)return auth.error;}
    const empty=()=>({revision:0,updatedAt:0,channels:[],matches:[]});
    if(request.method==="GET"){
      const catalog=await this.ctx.storage.get("football:catalog")||empty();
      const channels=admin?catalog.channels:catalog.channels.filter(c=>c.enabled);
      const matches=admin?catalog.matches:catalog.matches.map(m=>channels.some(c=>c.id===m.channelId)?m:{...m,channelId:""});
      const response=j({ok:true,...catalog,channels,matches,playbackTypes:FOOTBALL_FORMATS});response.headers.set("cache-control","no-store");return response;
    }
    const result=await this.ctx.storage.transaction(async storage=>{
      const current=await storage.get("football:catalog")||empty(),changed=footballChange(current,body);
      if(changed.catalog)await storage.put("football:catalog",changed.catalog);
      return changed;
    });
    return result.catalog?j({ok:true,...result.catalog,playbackTypes:FOOTBALL_FORMATS}):j({ok:false,error:result.error},result.status);
  }

  async footballPlaybackTest(request,body,viewer=false){
    if(request.method!=="POST")return j({ok:false,error:"استخدم تشغيل القناة من التطبيق"},405);
    // المشاهدة متاحة للجلسات الصالحة؛ يبقى المسار الإداري محميًا بصلاحية المالك.
    const auth=viewer?{session:await this.session(String(body.token||""))}:await this.requireAdmin(body.token);
    if(auth.error)return auth.error;
    if(viewer&&!auth.session)return j({ok:false,error:"الجلسة منتهية"},401);
    const catalog=await this.ctx.storage.get("football:catalog");
    const channel=catalog?.channels?.find(c=>c.id===body.channelId && c.enabled && c.format==="ytv");
    if(!channel)return j({ok:false,error:"القناة غير موجودة أو غير مفعلة"},404);
    const synced=await this.ctx.storage.get("football:source-sync");
    const bound=synced?.bindings?.[channel.id]===channel.streamUrl;
    const selector={name:channel.name,category:bound&&typeof synced.categoryName==="string"?synced.categoryName:channel.category,
      ...(bound?{categoryId:synced.categoryId}:{})};
    const gate=viewer?"football:playback:last:"+auth.session.username:"football:playback-test:last",now=Date.now();
    if(now-Number(await this.ctx.storage.get(gate)||0)<2000)return j({ok:false,error:"انتظر ثانيتين ثم أعد المحاولة"},429);
    await this.ctx.storage.put(gate,now);
    const response=await mainCatalogCheck.fetch(new Request('https://internal.invalid/api/internal/catalog-check',{
      method:'POST',body:new URLSearchParams({probe_key:String(this.env.PROBE_KEY||''),channel_id:channel.streamUrl})
    }),this.env,null,true,selector);
    const result=await response.json();
    if(result.ok!==true){
      const failed=j({ok:false,error:result.error||result.message||"تعذر جلب بيانات التشغيل",code:result.code||"RESOLVE_FAILED",
        stage:result.stage||"RESOLVE",platformCode:result.platformCode??null,
        sourceHTTP:result.sourceHTTP??null},response.ok?502:response.status);
      failed.headers.set('cache-control','private, no-store');return failed;
    }
    response.headers.set('cache-control','private, no-store');
    return new Response(JSON.stringify(result),{status:response.status,headers:response.headers});
  }

  realtimeConfigured(){
    return !!String(this.env.CLOUDFLARE_REALTIME_APP_ID||"").trim() &&
      !!String(this.env.CLOUDFLARE_REALTIME_APP_SECRET||"").trim();
  }

  async realtimeRequest(path,method="POST",body){
    const appId=String(this.env.CLOUDFLARE_REALTIME_APP_ID||"").trim();
    const secret=String(this.env.CLOUDFLARE_REALTIME_APP_SECRET||"").trim();
    if(!appId || !secret)throw new Error("REALTIME_NOT_CONFIGURED");
    if(!/^[A-Za-z0-9_-]{6,100}$/.test(appId))throw new Error("REALTIME_NOT_CONFIGURED");
    const response=await fetch(`https://rtc.live.cloudflare.com/v1/apps/${encodeURIComponent(appId)}${path}`,{
      method,headers:{authorization:`Bearer ${secret}`,"content-type":"application/json"},
      ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(12000)
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(`REALTIME_HTTP_${response.status}`);
    return data;
  }

  async sportsBroadcastApi(request,url,body={}){
    const method=request.method,token=method==="GET"?url.searchParams.get("token"):body.token;
    const session=await this.session(String(token||""));
    if(!session)return j({ok:false,error:"الجلسة منتهية"},401);
    const key="sports:broadcast",now=Date.now();
    let live=await this.ctx.storage.get(key);
    if(live?.state==="active" && now-Number(live.lastHeartbeat||0)>90000){
      await this.ctx.storage.delete(key);live=null;
    }
    const publicLive=value=>value?.state==="active"?{
      live:true,liveId:value.liveId,title:value.title,broadcaster:value.broadcaster,
      startedAt:value.startedAt,viewerCount:Object.keys(value.viewers||{}).length
    }:{live:false};
    if(method==="GET"){
      const response=j({ok:true,...publicLive(live),isOwner:!!live && live.owner===session.username,configured:this.realtimeConfigured()});
      response.headers.set("cache-control","no-store");return response;
    }
    if(method!=="POST")return j({ok:false,error:"طريقة الطلب غير مدعومة"},405);
    const action=String(body.action||"");
    if(action==="start"){
      const auth=await this.requireAdmin(token);if(auth.error)return auth.error;
      if(!this.realtimeConfigured())return j({ok:false,error:"إعداد بث الرياضة غير مكتمل على الخادم",code:"SPORTS_BROADCAST_NOT_CONFIGURED"},503);
      const title=String(body.title||"").trim().replace(/[\r\n\t]+/g," ").slice(0,100);
      if(title.length<2)return j({ok:false,error:"اكتب عنوانًا قصيرًا للبث"},400);
      const user=await this.user(session.username);
      const next={liveId:crypto.randomUUID(),owner:session.username,title,state:"starting",startedAt:now,
        lastHeartbeat:now,broadcaster:String(user?.displayName||user?.fullName||session.username).slice(0,60),
        publisherSessionId:"",publisherTracks:[],viewers:{}};
      const result=await this.ctx.storage.transaction(async storage=>{
        const current=await storage.get(key);
        if(current && ["active","starting"].includes(current.state) && now-Number(current.lastHeartbeat||0)<=90000)return {busy:true};
        await storage.put(key,next);return {value:next};
      });
      if(result.busy)return j({ok:false,error:"يوجد بث رياضي مباشر بالفعل",...publicLive(live)},409);
      return j({ok:true,liveId:next.liveId,title:next.title});
    }
    if(action==="publish"){
      const auth=await this.requireAdmin(token);if(auth.error)return auth.error;
      live=await this.ctx.storage.get(key);
      if(!live || live.owner!==session.username || live.liveId!==body.liveId || live.state!=="starting")return j({ok:false,error:"جلسة البث غير صالحة أو انتهت"},409);
      const description=body.sessionDescription;
      const tracks=Array.isArray(body.tracks)?body.tracks.slice(0,2):[];
      if(description?.type!=="offer" || typeof description.sdp!=="string" || description.sdp.length>160000 ||
        !tracks.length || tracks.some(t=>t?.location!=="local" || !/^\d{1,3}$/.test(String(t.mid||"")) || !["screen","screen-audio"].includes(t.trackName)))
        return j({ok:false,error:"وصف بث الشاشة غير صالح"},400);
      let publisherSessionId="";
      try{
        const created=await this.realtimeRequest("/sessions/new");
        const sessionId=String(created.sessionId||"");publisherSessionId=sessionId;
        if(!sessionId)throw new Error("REALTIME_SESSION_FAILED");
        const published=await this.realtimeRequest(`/sessions/${encodeURIComponent(sessionId)}/tracks/new`,"POST",{sessionDescription:description,tracks});
        if(published.sessionDescription?.type!=="answer" || typeof published.sessionDescription?.sdp!=="string")throw new Error("REALTIME_PUBLISH_FAILED");
        live=await this.ctx.storage.get(key);
        if(!live || live.liveId!==body.liveId || live.owner!==session.username){
          await this.realtimeRequest(`/sessions/${encodeURIComponent(sessionId)}/tracks/close`,"PUT",{tracks:tracks.map(t=>({mid:String(t.mid)})),force:true}).catch(()=>{});
          return j({ok:false,error:"تم إيقاف جلسة البث قبل اكتمال الاتصال"},409);
        }
        live.publisherSessionId=sessionId;live.publisherTracks=tracks.map(t=>({mid:String(t.mid),trackName:t.trackName}));
        live.state="active";live.lastHeartbeat=now;await this.ctx.storage.put(key,live);
        return j({ok:true,sessionId,sessionDescription:published.sessionDescription,tracks:published.tracks||[]});
      }catch(error){
        console.warn("Sports live publish failed",String(error?.message||"unknown").slice(0,60));
        if(publisherSessionId)await this.realtimeRequest(`/sessions/${encodeURIComponent(publisherSessionId)}/tracks/close`,"PUT",{tracks:[],force:true}).catch(()=>{});
        const current=await this.ctx.storage.get(key);if(current?.liveId===body.liveId && current.owner===session.username)await this.ctx.storage.delete(key);
        return j({ok:false,error:error?.message==="REALTIME_NOT_CONFIGURED"?"إعداد بث الرياضة غير مكتمل على الخادم":"تعذر بدء البث المباشر؛ حاول مرة أخرى"},503);
      }
    }
    if(action==="watch"){
      if(!live || live.state!=="active" || now-Number(live.lastHeartbeat||0)>90000)return j({ok:false,error:"لا يوجد بث مباشر الآن"},404);
      const requestedLiveId=String(body.liveId||"");
      if(!requestedLiveId || requestedLiveId!==live.liveId)return j({ok:false,error:"انتهى البث"},409);
      if(session.username===live.owner)return j({ok:false,error:"أنت صاحب البث"},409);
      if(Object.keys(live.viewers||{}).length>=200)return j({ok:false,error:"وصل البث للحد الأقصى للمشاهدين"},429);
      let viewerSessionId="";
      try{
        const created=await this.realtimeRequest("/sessions/new");
        viewerSessionId=String(created.sessionId||"");if(!viewerSessionId)throw new Error("REALTIME_SESSION_FAILED");
        const subscription=await this.realtimeRequest(`/sessions/${encodeURIComponent(viewerSessionId)}/tracks/new`,"POST",{
          tracks:live.publisherTracks.map(track=>({location:"remote",sessionId:live.publisherSessionId,trackName:track.trackName}))
        });
        if(subscription.sessionDescription?.type!=="offer" || typeof subscription.sessionDescription?.sdp!=="string")throw new Error("REALTIME_SUBSCRIBE_FAILED");
        const mids=(subscription.tracks||[]).filter(t=>t?.mid!==undefined).map(t=>({mid:String(t.mid)}));
        live=await this.ctx.storage.get(key);if(!live || live.liveId!==requestedLiveId || live.state!=="active"){
          await this.realtimeRequest(`/sessions/${encodeURIComponent(viewerSessionId)}/tracks/close`,"PUT",{tracks:mids,force:true}).catch(()=>{});
          return j({ok:false,error:"انتهى البث"},409);
        }
        if(Object.keys(live.viewers||{}).length>=200){
          await this.realtimeRequest(`/sessions/${encodeURIComponent(viewerSessionId)}/tracks/close`,"PUT",{tracks:mids,force:true}).catch(()=>{});
          return j({ok:false,error:"وصل البث للحد الأقصى للمشاهدين"},429);
        }
        live.viewers=live.viewers||{};live.viewers[viewerSessionId]={username:session.username,mids,createdAt:now};
        await this.ctx.storage.put(key,live);
        return j({ok:true,liveId:live.liveId,sessionId:viewerSessionId,sessionDescription:subscription.sessionDescription,
          tracks:subscription.tracks||[],title:live.title,broadcaster:live.broadcaster});
      }catch(error){
        console.warn("Sports live subscribe failed",String(error?.message||"unknown").slice(0,60));
        if(viewerSessionId)await this.realtimeRequest(`/sessions/${encodeURIComponent(viewerSessionId)}/tracks/close`,"PUT",{tracks:[],force:true}).catch(()=>{});
        return j({ok:false,error:"تعذر الاتصال بالبث؛ حاول مرة أخرى"},503);
      }
    }
    if(action==="answer"){
      const viewer=live?.viewers?.[String(body.sessionId||"")];
      if(!live || live.liveId!==body.liveId || !viewer || viewer.username!==session.username)return j({ok:false,error:"جلسة المشاهدة غير صالحة"},403);
      const description=body.sessionDescription;
      if(description?.type!=="answer" || typeof description.sdp!=="string" || description.sdp.length>160000)return j({ok:false,error:"إجابة المشاهدة غير صالحة"},400);
      try{
        await this.realtimeRequest(`/sessions/${encodeURIComponent(body.sessionId)}/renegotiate`,"PUT",{sessionDescription:description});
        return j({ok:true});
      }catch(error){console.warn("Sports live answer failed",String(error?.message||"unknown").slice(0,60));return j({ok:false,error:"تعذر إكمال اتصال المشاهدة"},502);}
    }
    if(action==="heartbeat"){
      const auth=await this.requireAdmin(token);if(auth.error)return auth.error;
      if(!live || live.liveId!==body.liveId || live.owner!==session.username || live.state!=="active")return j({ok:false,error:"انتهى البث"},409);
      live.lastHeartbeat=now;await this.ctx.storage.put(key,live);return j({ok:true});
    }
    if(action==="leave"){
      const id=String(body.sessionId||""),viewer=live?.viewers?.[id];
      if(!live || live.liveId!==body.liveId || !viewer || viewer.username!==session.username)return j({ok:true});
      delete live.viewers[id];await this.ctx.storage.put(key,live);
      if(viewer.mids?.length)await this.realtimeRequest(`/sessions/${encodeURIComponent(id)}/tracks/close`,"PUT",{tracks:viewer.mids,force:true}).catch(()=>{});
      return j({ok:true});
    }
    if(action==="stop"){
      const auth=await this.requireAdmin(token);if(auth.error)return auth.error;
      if(!live || live.liveId!==body.liveId || live.owner!==session.username)return j({ok:true});
      await this.ctx.storage.delete(key);
      const close=async(id,tracks)=>{if(id && tracks?.length)await this.realtimeRequest(`/sessions/${encodeURIComponent(id)}/tracks/close`,"PUT",{tracks,force:true}).catch(()=>{});};
      await Promise.all([
        close(live.publisherSessionId,(live.publisherTracks||[]).map(t=>({mid:t.mid}))),
        ...Object.entries(live.viewers||{}).map(([id,v])=>close(id,v.mids||[]))
      ]);
      return j({ok:true});
    }
    return j({ok:false,error:"إجراء البث غير صالح"},400);
  }

  // v1.0.14: تاريخ التقويم هو المعتمد؛ لا تثق بعمر رقمي يرسله المستخدم.
  birthDateAge(value){
    const raw=String(value||"").trim();
    if(!/^\d{4}-\d{2}-\d{2}$/.test(raw))return null;
    const [y,m,d]=raw.split("-").map(Number);
    const birth=new Date(Date.UTC(y,m-1,d));
    if(birth.getUTCFullYear()!==y || birth.getUTCMonth()!==m-1 || birth.getUTCDate()!==d)return null;
    const now=new Date();
    let age=now.getUTCFullYear()-y;
    if(now.getUTCMonth()+1<m || (now.getUTCMonth()+1===m && now.getUTCDate()<d))age--;
    return age>=13 && age<=120 ? age : null;
  }

  normalizeRegistration(body={}){
    return {
      fullName:String(body.fullName||"").trim(),
      username:String(body.username||"").trim().toLowerCase(),
      birthDate:String(body.birthDate||"").trim(),
      age:this.birthDateAge(body.birthDate),
      phone:String(body.phone||"").trim().replace(/\s+/g,""),
      email:String(body.email||"").trim().toLowerCase(),
      gender:String(body.gender||"").trim().toLowerCase(),
      accountHidden:body.accountHidden,
      country:String(body.country||"").trim(),
      password:String(body.password||""),
      confirmPassword:String(body.confirmPassword||"")
    };
  }

  async validateRegistration(reg){
    if(reg.fullName.length<3)return "اكتب الاسم الكامل";
    if(!/^[a-z0-9_]{3,24}$/.test(reg.username))return "اسم المستخدم من 3 إلى 24 حرفًا إنجليزيًا أو رقمًا أو _";
    if(reg.age===null)return "اختر تاريخ ميلاد صحيحًا من التقويم (الحد الأدنى للعمر 13 عامًا)";
    if(!["male","female"].includes(reg.gender))return "اختيار النوع (ذكر أو أنثى) إجباري";
    if(reg.gender==="female" && typeof reg.accountHidden!=="boolean")return "اختاري هل تريدين إخفاء الحساب أم لا";
    if(reg.gender==="male" && reg.accountHidden===true)return "خيار إخفاء الحساب متاح عند اختيار أنثى فقط";
    if(!reg.email)return "أدخل البريد الإلكتروني لاستلام كود التأكيد";
    if(reg.phone && !/^\+?[0-9]{8,15}$/.test(reg.phone))return "رقم الهاتف غير صحيح";
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(reg.email))return "البريد الإلكتروني غير صحيح";
    if(!this.ownerRegistrationAllowed(reg.username,reg.email))return "اسم المدير محجوز للبريد المعتمد في إعدادات Cloudflare";
    if(reg.password.length<6)return "كلمة المرور 6 أحرف على الأقل";
    if(reg.password!==reg.confirmPassword)return "كلمتا المرور غير متطابقتين";
    if(await this.user(reg.username))return "اسم المستخدم موجود بالفعل";

    const existingUsers=await this.ctx.storage.get("usernames")||[];

    for(const existingName of existingUsers){
      const existing=await this.user(existingName);
      if(!existing)continue;
      if(reg.phone && existing.phone===reg.phone)return "رقم الهاتف مستخدم بالفعل";
      if(existing.email===reg.email)return "البريد الإلكتروني مستخدم بالفعل";
    }

    return "";
  }

  maskEmail(email){
    const [name,domain]=String(email||"").split("@");
    if(!domain)return email;
    const visible=name.slice(0,Math.min(2,name.length));
    return `${visible}${"*".repeat(Math.max(2,name.length-visible.length))}@${domain}`;
  }

  // سجل دائم واحد يتجنب خيارات TTL غير المدعومة ومفاتيح الدقائق غير المحدودة.
  async reserveGoogleEmailQuota(){
    const now=Date.now();
    const minute=Math.floor(now/60000);
    const day=new Date(now).toISOString().slice(0,10);
    const previous=await this.ctx.storage.get("google-email-quota")||{};
    const minuteCount=previous.minute===minute?Number(previous.minuteCount||0):0;
    const dayCount=previous.day===day?Number(previous.dayCount||0):0;
    if(minuteCount>=10||dayCount>=80){
      const err=new Error("EMAIL_SEND_RATE_LIMITED");
      err.providerName="GoogleAppsScript";throw err;
    }
    await this.ctx.storage.put("google-email-quota",{
      minute,minuteCount:minuteCount+1,day,dayCount:dayCount+1
    });
  }

  async sendGoogleEmailIfReady(email,code,type){
    if(!String(this.env.GAS_EMAIL_WEBAPP_URL||"").trim() ||
       !String(this.env.GAS_EMAIL_API_SECRET||"").trim())return false;
    await this.reserveGoogleEmailQuota();
    await sendViaGoogleAppsScript(this.env,email,code,type);
    return true;
  }

  async sendVerificationEmail(email,code,adminSecurity=false){
    const apiKey=String(this.env.RESEND_API_KEY||"").trim();
    let primaryFailure;
    try{
      if(await this.sendGoogleEmailIfReady(email,code,adminSecurity?"admin":"verify"))return true;
    }catch(error){
      // يجب ألا يتعطل تسجيل المالك بسبب فشل نقل Google أو بلوغ حصته
      // ما دام المرسل الثانوي المعد مسبقًا متاحًا.
      // احتفظ برمز التحقق نفسه وبمستلم المالك الثابت وإثبات مرتبط بالجلسة.
      if(!adminSecurity || !apiKey)throw error;
      primaryFailure=error;
      console.warn("Admin email primary transport unavailable; trying configured secondary sender");
    }
    const from=String(
      this.env.VERIFY_FROM_EMAIL||
      "Tawasol Al-Atta <onboarding@resend.dev>"
    ).trim();

    if(!apiKey){
      throw new Error("EMAIL_PROVIDER_NOT_CONFIGURED");
    }

    const response=await fetch("https://api.resend.com/emails",{
      method:"POST",
      headers:{
        "Authorization":`Bearer ${apiKey}`,
        "Content-Type":"application/json"
      },
      body:JSON.stringify({
        from,
        to:[email],
        subject:adminSecurity?"حماية إدارة AL-ATTA":"كود تأكيد حساب AL-ATTA",
        html:`<!doctype html>
          <html dir="rtl" lang="ar">
            <body style="margin:0;background:#0a0d10;font-family:Arial,sans-serif;color:#fff">
              <div style="max-width:520px;margin:30px auto;padding:28px;background:#11161a;border:1px solid #d7a936;border-radius:18px;text-align:center">
                <h2 style="color:#f1c75b;margin:0 0 14px">AL-ATTA</h2>
                <p style="line-height:1.8;color:#ddd">${adminSecurity?"استخدم الكود لضبط كلمة مرور حماية الإدارة. لا تشاركه مع أي شخص:":"استخدم الكود التالي لتأكيد إنشاء حسابك:"}</p>
                <div style="font-size:34px;letter-spacing:9px;font-weight:800;color:#f7d778;padding:18px 8px">${code}</div>
                <p style="color:#aaa;font-size:13px">الكود صالح لمدة 10 دقائق. إذا لم تطلب هذا الإجراء فتجاهل الرسالة.</p>
              </div>
            </body>
          </html>`
      })
    });

    const text=await response.text();

    if(!response.ok){
      let providerMessage="";
      let providerName="";
      try{
        const parsed=JSON.parse(text||"{}");
        providerMessage=String(parsed.message||parsed.error||"").slice(0,300);
        providerName=String(parsed.name||"").slice(0,100);
      }catch{
        providerMessage=String(text||"").slice(0,300);
      }

      console.error("Verification email provider error",response.status,providerName,providerMessage);

      const err=new Error("EMAIL_SEND_FAILED");
      err.providerStatus=response.status;
      err.providerName=providerName;
      err.providerMessage=providerMessage;
      if(primaryFailure?.providerReason)err.primaryProviderReason=primaryFailure.providerReason;
      throw err;
    }

    return true;
  }

  async sendPasswordResetEmail(email,code){
    if(await this.sendGoogleEmailIfReady(email,code,"reset"))return true;
    const key=String(this.env.RESEND_API_KEY||'').trim();
    if(!key)throw new Error('EMAIL_PROVIDER_NOT_CONFIGURED');
    const from=String(this.env.VERIFY_FROM_EMAIL||'Tawasol Al-Atta <onboarding@resend.dev>').trim();
    const response=await fetch('https://api.resend.com/emails',{
      method:'POST',headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},
      body:JSON.stringify({from,to:[email],subject:'استعادة كلمة المرور — AL-ATTA',
        html:`<div dir="rtl" style="font-family:Arial;padding:24px">كود استعادة كلمة المرور في AL-ATTA: <strong>${code}</strong><p>ينتهي بعد 10 دقائق. تجاهل الرسالة إن لم تطلبها.</p></div>`})
    });
    if(!response.ok)throw new Error('EMAIL_SEND_FAILED');
  }

  async allRecords(prefix){
    const records=[];let cursor;
    do{
      const page=await this.ctx.storage.list({prefix,limit:300,...(cursor?{startAfter:cursor}:{})});
      for(const value of page.values())records.push(prefix==="user:"?await this.accountState(value):value);
      cursor=page.size===300?[...page.keys()].at(-1):undefined;
    }while(cursor);
    return records;
  }

  async adminStatistics(){
    const users=await this.allRecords("user:"),posts=await this.allRecords("post:");
    // تُحسب أيام التقويم حسب المنطقة الزمنية السعودية للمالك، بما فيها لحظة منتصف الليل.
    const dayKey=time=>new Date(Number(time)+3*3600000).toISOString().slice(0,10);
    const now=Date.now(),today=dayKey(now);
    const daily=Array.from({length:7},(_,i)=>({date:dayKey(now-(6-i)*86400000),users:0,posts:0}));
    const byDay=new Map(daily.map(d=>[d.date,d]));
    for(const [items,field] of [[users,"users"],[posts,"posts"]])for(const item of items){
      const timestamp=Number(item?.createdAt||0);
      if(timestamp>0 && timestamp<=now){const day=byDay.get(dayKey(timestamp));if(day)day[field]++;}
    }
    const enabled=users.filter(u=>!u.banned && !u.disabled);
    const reports=await this.ctx.storage.get("reports")||[];
    const deletion=await this.ctx.storage.get("admin-delete:job");
    return {timezone:"Asia/Riyadh",generatedAt:now,daily,counts:{
      users:users.length,posts:posts.length,active:enabled.length,
      banned:users.filter(u=>u.banned).length,disabled:users.filter(u=>u.disabled).length,
      online:enabled.filter(u=>!!this.findUser(u.username)).length,
      archivedPosts:posts.filter(p=>p.archived).length,reports:reports.filter(r=>!r.resolved).length,
      usersToday:byDay.get(today).users,postsToday:byDay.get(today).posts,
      users7Days:daily.reduce((n,d)=>n+d.users,0),posts7Days:daily.reduce((n,d)=>n+d.posts,0)
    },deletion:deletion?{username:deletion.username,phase:deletion.phase,deletedMedia:deletion.deletedMedia}:null};
  }

  disconnectAccount(username,reason="account-disabled"){
    for(const ws of this.sockets())if(this.meta(ws).user===username)try{
      this.send(ws,{type:reason});ws.close(1008,"Account unavailable");
    }catch{}
  }

  async deleteAccountStep(auth,body,bulk=false){
    const target=String(body.username||"").trim().toLowerCase();
    if(!/^[a-z0-9_]{3,24}$/.test(target))return j({ok:false,error:"اسم المستخدم غير صالح"},400);
    if(target===this.ownerUsername() || target===auth.session.username)return j({ok:false,error:"لا يمكن حذف حساب المدير الرئيسي من إدارة الحسابات"},403);
    if(body.confirmation!==target)return j({ok:false,error:"اكتب اسم المستخدم نفسه لتأكيد الحذف النهائي"},400);
    if(this.accountDeleteBusy)return j({ok:false,error:"دفعة حذف قيد التنفيذ؛ أعد المحاولة",code:"DELETE_BUSY"},409);
    let job=await this.ctx.storage.get("admin-delete:job");
    if(job && job.username!==target)return j({ok:false,error:"استكمل حذف الحساب السابق من لوحة الإدارة أولًا"},409);
    const user=await this.user(target);
    if(!job && !user)return j({ok:false,error:"المستخدم غير موجود"},404);
    if(!this.env.MEDIA_BUCKET)return j({ok:false,error:"اربط MEDIA_BUCKET لحذف ملفات الحساب أيضًا"},409);
    if(this.accountDeleteBusy)return j({ok:false,error:"دفعة حذف قيد التنفيذ؛ أعد المحاولة",code:"DELETE_BUSY"},409);
    if(!bulk && (this.resetClosing || this.resetStepBusy))return j({ok:false,error:"توجد عملية تصفير جارية",code:"RESET_IN_PROGRESS"},409);
    this.accountDeleteBusy=true;
    try{
      this.accountDeleteClosing=true;
      if(!job){
        job={username:target,email:String(user.email||"").toLowerCase(),phone:String(user.phone||""),phase:"inventory",cursor:null,
          postIds:[],storyIds:[],mediaBatches:0,nextBatch:0,deletedMedia:0};
        await this.ctx.storage.put("admin-delete:job",job);
      }
      // أبقِ بوابة الإيقاف دائمة عبر الأعطال وإعادة التشغيل؛ وأكمل عمليات الكتابة المصرح بها مسبقًا.
      await Promise.allSettled([...this.activeOperations]);
      this.disconnectAccount(target,"account-deleted");
      if(job.phase==="inventory"){
        const page=await this.ctx.storage.list({limit:150,...(job.cursor?{startAfter:job.cursor}:{})});
        for(const [key,value] of page){
          if(key.startsWith("post:") && value.author===target)job.postIds.push(key.slice(5));
          if(key.startsWith("story:") && value.author===target)job.storyIds.push(key.slice(6));
        }
        job.postIds=[...new Set(job.postIds)];job.storyIds=[...new Set(job.storyIds)];
        job.cursor=page.size===150?[...page.keys()].at(-1):null;
        if(!job.cursor)job.phase="media_inventory";
      }else if(job.phase==="media_inventory"){
        // اكتمل جرد العناصر قبل حذف مفاتيح R2؛ حتى لا يؤدي ترقيم الصفحات إلى تخطي ملفات.
        const page=await this.env.MEDIA_BUCKET.list({limit:300,include:["customMetadata"],...(job.cursor?{cursor:job.cursor}:{})});
        const keys=page.objects.filter(o=>o.customMetadata?.owner===target).map(o=>o.key);
        if(keys.length){await this.ctx.storage.put(`admin-delete-media:${job.mediaBatches}`,keys);job.mediaBatches++;}
        job.cursor=page.truncated?page.cursor:null;
        if(!job.cursor)job.phase="media_delete";
      }else if(job.phase==="media_delete"){
        if(job.nextBatch<job.mediaBatches){
          const key=`admin-delete-media:${job.nextBatch}`,keys=await this.ctx.storage.get(key)||[];
          if(keys.length)await this.env.MEDIA_BUCKET.delete(keys);
          job.deletedMedia+=keys.length;job.nextBatch++;
          // احفظ التقدم قبل إزالة البيان؛ ويمكن تكرار عمليات الحذف بأمان.
          await this.ctx.storage.put("admin-delete:job",job);
          await this.ctx.storage.delete(key);
        }else{job.phase="cleanup";job.cursor=null;}
      }else if(job.phase==="cleanup"){
        const page=await this.ctx.storage.list({limit:100,...(job.cursor?{startAfter:job.cursor}:{})});
        const posts=new Set(job.postIds),stories=new Set(job.storyIds);
        const resetRateKey=`reset-rate:${await hashPassword(job.email)}`;
        const remove=async key=>this.ctx.storage.delete(key);
        const ownPrefixes=["admin-security","admin-security-code","admin-security-attempts","account-state","friends","friendIncoming","friendOutgoing","blocked","following","followers","notifications","saved","calls","callSignals","fcmTokens","hmsTokens","legal-consent","deletion-request","report-rate","lastSeen","lastCallPushResult","pushTestLast"];
        for(const [key,value] of page){
          if(key==="admin-delete:job")continue;
          if(key.startsWith("admin-delete-media:")){await remove(key);continue;}
          if(key===`user:${target}` || ownPrefixes.some(p=>key===`${p}:${target}`) ||
            key===`verify-email-rate:${job.email}` || key===resetRateKey ||
            key.startsWith("login-fail:") && [target,job.email,job.phone].filter(Boolean).includes(key.slice(11)) ||
            key.startsWith("session:") && value?.username===target ||
            key.startsWith("google-account:") && value===target || ["fcmOwner:","hmsOwner:"].some(p=>key.startsWith(p)) && value===target ||
            key.startsWith("pending-registration:") && (value?.registration?.username===target || value?.registration?.email===job.email) ||
            key.startsWith("reset:") && value?.username===target ||
            (key.startsWith("messages:") && key.slice(9).split(":").includes(target) ||
            key.startsWith("chat-view:") && key.slice(10).split(":").includes(target))){
            await remove(key);continue;
          }
          let next=value;
          if(key==="usernames" || key==="moderators" || key==="admin-moderators:v2")next=(value||[]).filter(x=>x!==target);
          else if(key==="postIds")next=(value||[]).filter(x=>!posts.has(x));
          else if(key==="storyIds")next=(value||[]).filter(x=>!stories.has(x));
          else if(key.startsWith("post:")){
            if(value.author===target){await remove(key);continue;}
            next={...value,likes:(value.likes||[]).filter(x=>x!==target),reactions:Object.fromEntries(Object.entries(value.reactions||{}).map(([k,v])=>[k,Array.isArray(v)?v.filter(x=>x!==target):v])),
              comments:(value.comments||[]).filter(c=>c.author!==target).map(c=>({...c,replies:(c.replies||[]).filter(r=>r.author!==target)}))};
            if(posts.has(next.sharedPostId)){delete next.sharedPostId;delete next.sharedFrom;delete next.sharedPost;}
          }else if(key.startsWith("story:") && value.author===target){await remove(key);continue;}
          else if(key.startsWith("group:")){
            next={...value,members:(value.members||[]).filter(x=>x!==target)};
            if(next.createdBy===target)next.createdBy="";
            if(next.owner===target)next.owner="";
          }else if(key.startsWith("messages:"))next=(value||[]).filter(m=>m.from!==target && m.to!==target);
          else if(["friends:","blocked:","followers:","following:"].some(p=>key.startsWith(p)))next=(value||[]).filter(x=>x!==target);
          else if(key.startsWith("friendIncoming:"))next=(value||[]).filter(x=>x.from!==target);
          else if(key.startsWith("friendOutgoing:"))next=(value||[]).filter(x=>x.to!==target);
          else if(key.startsWith("saved:"))next=(value||[]).filter(x=>!posts.has(x));
          else if(["notifications:","callSignals:","calls:"].some(p=>key.startsWith(p)))next=(value||[]).filter(x=>![x.from,x.to,x.by,x.username,x.peer,x.with].includes(target) && !posts.has(x.postId) && !stories.has(x.storyId));
          else if(key==="reports")next=(value||[]).filter(x=>![x.reporter,x.username,x.targetUsername].includes(target) && !(x.targetType==="user" && x.targetId===target) && !posts.has(x.targetId));
          if(next!==value)await this.ctx.storage.put(key,next);
        }
        job.cursor=page.size===100?[...page.keys()].at(-1):null;
        if(!job.cursor){
          await this.ctx.storage.delete("admin-delete:job");
          this.accountDeleteClosing=false;
          return j({ok:true,done:true,username:target,deletedMedia:job.deletedMedia});
        }
      }
      await this.ctx.storage.put("admin-delete:job",job);
      return j({ok:true,done:false,username:target,phase:job.phase,deletedMedia:job.deletedMedia});
    }catch(err){
      console.error("Account deletion paused",err);
      return j({ok:false,error:"توقف الحذف مؤقتًا؛ استكمله من لوحة الإدارة. التطبيق ينتظر اكتمال الحذف",code:"ACCOUNT_DELETE_RETRY"},503);
    }finally{this.accountDeleteBusy=false;}
  }

  async api(request){
    const path=new URL(request.url).pathname;
    // Internal catalog sync uses its own Bearer secret; never treat it as a session.
    const headerToken=path.startsWith("/api/internal/")?"":bearerToken(request);
    const deleting=!!await this.ctx.storage.get("admin-delete:job");
    if(path.startsWith("/api/admin/reset/")){
      const bulk=await this.ctx.storage.get("owner-reset:plan");
      if((deleting || this.accountDeleteClosing) && !(bulk?.kind==="accounts" && bulk.phase==="deleting"))return j({ok:false,error:"استكمل حذف الحساب الجاري أولًا",code:"ACCOUNT_DELETE_IN_PROGRESS"},409);
      return this.apiRequest(request,headerToken);
    }
    if(path==="/api/admin/users/delete"){
      const reset=await this.ctx.storage.get("owner-reset:plan");
      if(this.resetClosing || reset?.phase==="deleting")return j({ok:false,error:"توجد عملية تصفير جارية",code:"RESET_IN_PROGRESS"},503);
      return this.apiRequest(request,headerToken);
    }
    let adminRead=request.method==="GET" && ["/api/me","/api/admin/users","/api/admin/summary","/api/admin/security"].includes(path);
    if(path==="/api/me" && adminRead){const auth=await this.requireAdmin(new URL(request.url).searchParams.get("token")||headerToken);adminRead=!auth.error;}
    if(deleting || this.accountDeleteClosing){
      if(!adminRead)return j({ok:false,error:"جاري حذف حساب بواسطة الإدارة؛ حاول بعد قليل",code:"ACCOUNT_DELETE_IN_PROGRESS"},503);
    }else if(!adminRead && await this.resetActive())return j({ok:false,error:"التطبيق تحت التصفير؛ أعد المحاولة بعد اكتماله",code:"RESET_IN_PROGRESS"},503);
    return this.trackOperation(()=>this.apiRequest(request,headerToken));
  }

  async apiRequest(request,headerToken=""){
    const url=new URL(request.url);
    // Normalise Authorization: Bearer into the places existing handlers read,
    // without removing legacy query/body token support.
    if(headerToken&&!url.searchParams.get("token"))url.searchParams.set("token",headerToken);

    if(url.pathname==="/api/diagnostics/env" && request.method==="GET"){
      const auth=await this.requireAdmin(url.searchParams.get("token"));
      if(auth.error)return auth.error;
      const resend=String(this.env.RESEND_API_KEY||"").trim();
      const googleEmailUrl=String(this.env.GAS_EMAIL_WEBAPP_URL||"").trim();
      const googleEmailSecret=String(this.env.GAS_EMAIL_API_SECRET||"").trim();
      const turnId=String(this.env.TURN_KEY_ID||"").trim();
      const turnToken=String(this.env.TURN_KEY_API_TOKEN||"").trim();

      return j({
        ok:true,
        diagnostics:{
          resendApiKeyConfigured:!!resend,
          resendApiKeyLooksValid:resend.startsWith("re_"),
          googleAppsEmailUrlConfigured:!!googleEmailUrl,
          googleAppsEmailSecretConfigured:!!googleEmailSecret,
          activeEmailProvider:googleEmailUrl&&googleEmailSecret?"GoogleAppsScript":resend?"Resend":"none",
          turnKeyIdConfigured:!!turnId,
          turnKeyApiTokenConfigured:!!turnToken,
          sportsBroadcastConfigured:this.realtimeConfigured()
        },
        note:"No secret values are exposed by this endpoint."
      });
    }
    // معرّف عميل Google عام؛ لا تُعد أي سر هنا مطلقًا.
    if(url.pathname==="/api/google-config" && request.method==="GET"){
      const clientId=String(this.env.GOOGLE_CLIENT_ID||"").trim();
      return j({ok:true,enabled:!!clientId,clientId,nativeUsernameSignup:true,birthDateSignup:true});
    }
    if(url.pathname==="/api/media-upload" && request.method==="POST"){
      const session=await this.session(String(url.searchParams.get("token")||""));
      if(!session)return j({ok:false,error:"الجلسة منتهية"},401);
      if(!this.env.MEDIA_BUCKET)return j({ok:false,error:"MEDIA_BUCKET_NOT_CONFIGURED"},503);

      const kind=String(url.searchParams.get("kind")||"file").toLowerCase();
      const allowedKinds=new Set(["image","video","audio","file","avatar","cover","story","adhan"]);
      if(!allowedKinds.has(kind))return j({ok:false,error:"نوع الملف غير مدعوم"},400);
      if(kind==="adhan"){
        const auth=await this.requireAdmin(String(url.searchParams.get("token")||""));
        if(auth.error)return auth.error;
      }
      const contentType=String(request.headers.get("content-type")||"").split(";")[0].trim().toLowerCase();
      const accepted=RASTER_IMAGE_TYPES.has(contentType) || contentType.startsWith("video/") ||
        contentType.startsWith("audio/") || contentType==="application/pdf";
      if(!accepted)return j({ok:false,error:"صيغة الملف غير مدعومة"},415);
      if(kind==="video" && !contentType.startsWith("video/"))return j({ok:false,error:"اختر ملف فيديو"},415);
      if(kind==="adhan" && !contentType.startsWith("audio/"))return j({ok:false,error:"اختر تسجيل أذان صوتي"},415);
      if(["image","avatar","cover"].includes(kind) && !contentType.startsWith("image/"))return j({ok:false,error:"اختر ملف صورة"},415);
      const maxBytes=kind==="adhan"?MAX_ADHAN_BYTES:50*1024*1024;
      const declaredLength=Number(request.headers.get("content-length")||0);
      if(declaredLength>maxBytes)return j({ok:false,error:kind==="adhan"?"الحد الأقصى للتسجيل 20 ميجابايت":"حجم الملف أكبر من 50 MB"},413);
      if(!request.body)return j({ok:false,error:"الملف فارغ"},400);

      const supplied=String(url.searchParams.get("name")||"media");
      const ext=(supplied.match(/\.([a-z0-9]{1,8})$/i)||[])[1]||"bin";
      const key=`${kind}/${Date.now()}-${crypto.randomUUID()}.${ext.toLowerCase()}`;
      try{
        if(kind==="adhan"){
          const bytes=await readAdhanAudio(request);
          if(!bytes)return j({ok:false,error:"اختر تسجيلًا غير فارغ حتى 20 ميجابايت"},413);
          if(!isAdhanAudio(bytes))return j({ok:false,error:"الملف ليس تسجيلًا صوتيًا مدعومًا"},415);
          const digest=await crypto.subtle.digest("SHA-256",bytes);
          const sha256=[...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,"0")).join("");
          await this.env.MEDIA_BUCKET.put(key,bytes,{httpMetadata:{contentType},customMetadata:{owner:session.username,sha256}});
          return j({ok:true,url:`/media/${key}`,size:bytes.length,sha256,contentType});
        }
        // يخزّن R2 تدفق البيانات الثنائية؛ من دون تحويل base64 أو تخزين Durable Object.
        const object=await this.env.MEDIA_BUCKET.put(key,request.body,{
          httpMetadata:{contentType},
          customMetadata:{owner:session.username}
        });
        if(object.size>maxBytes){
          await this.env.MEDIA_BUCKET.delete(key);
          return j({ok:false,error:"حجم الملف أكبر من 50 MB"},413);
        }
        return j({ok:true,url:`/media/${key}`,size:object.size,contentType});
      }catch(err){
        console.error("R2 upload failed",err);
        return j({ok:false,error:"تعذر رفع الملف. حاول مرة أخرى"},502);
      }
    }

    // Old Cloudflare source-publisher is isolated. Owner phone uses the existing
    // authenticated /api/admin/football saveChannels API instead.
    if(url.pathname==="/api/internal/football-catalog-sync" &&
       this.env.CLOUD_CATALOG_MANUAL_ENABLED!=='yes')
      return j({ok:false,error:"SOURCE_SYNC_PAUSED_USE_PHONE"},410);
    if(url.pathname==="/api/internal/football-catalog-sync")return this.trackOperation(()=>catalogIngest(request,this.ctx.storage,this.env));

    if(["/api/football","/api/admin/football"].includes(url.pathname))return this.footballApi(request,url);

    let body={};
    if(request.method!=="GET"){
      const parsed=await readApiJson(request);
      if(parsed.error)return parsed.error;
      body=parsed.body;
      if(headerToken&&!body.token)body.token=headerToken;
    }

    if(url.pathname==="/api/admin/football/catalog-refresh")
      return j({ok:false,error:"SOURCE_SYNC_PAUSED_USE_PHONE"},410);
    if(url.pathname==="/api/admin/football/playback-test")return this.footballPlaybackTest(request,body);
    if(url.pathname==="/api/football/catalog-decode") {
      if(request.method!=="POST")return j({ok:false,error:"METHOD_NOT_ALLOWED"},405);
      const session=await this.session(String(body.token||""));
      if(!session)return j({ok:false,error:"UNAUTHORIZED"},401);
      // A shared decoding key stays server-side. Do not let logged-in clients
      // mutate the global football catalog or submit playback metadata.
      if(typeof body.payload!=="string"||body.payload.length>32768||
         typeof body.t!=="string"||!/^\d{10,13}$/.test(body.t))
        return j({ok:false,error:"INVALID_CATALOG_PAYLOAD"},400);
      const rateKey="ytv:decode:"+session.username;
      const now=Date.now(),rate=await this.ctx.storage.get(rateKey)||{at:0,count:0};
      const windowStart=now-rate.at<5*60*1000?rate.at:now;
      const count=now-rate.at<5*60*1000?rate.count:0;
      if(count>=40)return j({ok:false,error:"DECODE_RATE_LIMIT"},429);
      await this.ctx.storage.put(rateKey,{at:windowStart,count:count+1});
      const result=mainCatalogCheck.decodePhonePayload(body.payload,body.t,this.env.RESPONSE_MASK);
      if(result.state!=="LIST"&&result.state!=="EMPTY")
        return j({ok:false,error:"UNREADABLE_PHONE_CATALOG"},422);
      return j({ok:true,state:result.state,entries:result.entries});
    }
    if(url.pathname==="/api/football/playback")return this.footballPlaybackTest(request,body,true);
    if(url.pathname==="/api/sports-broadcast")return this.sportsBroadcastApi(request,url,body);
    if(url.pathname==="/api/watch-room")return this.watchRoomApi(request,body);

    if(url.pathname==="/api/admin/security" && request.method==="GET"){
      const auth=await this.requireAdmin(url.searchParams.get("token"));if(auth.error)return auth.error;
      return j({ok:true,configured:!!await this.ctx.storage.get(`admin-security:${this.ownerUsername()}`)});
    }
    if(url.pathname==="/api/admin/security/code" && request.method==="POST"){
      const auth=await this.requireAdmin(body.token);if(auth.error)return auth.error;
      if(!this.ownerEmail())return j({ok:false,error:"اضبط بريد المدير الرئيسي في الخادم أولًا"},409);
      if(this.adminEnrollmentBusy)return j({ok:false,error:"طلب حماية قيد التنفيذ"},409);
      this.adminEnrollmentBusy=true;
      try{
        const key=`admin-security-code:${this.ownerUsername()}`,previous=await this.ctx.storage.get(key);
        if(previous && Date.now()-previous.createdAt<60000)return j({ok:false,error:"انتظر دقيقة قبل طلب كود جديد"},429);
        const code=String(crypto.getRandomValues(new Uint32Array(1))[0]%1000000).padStart(6,"0");
        await this.sendVerificationEmail(this.ownerEmail(),code,true);
        await this.ctx.storage.put(key,{hash:await hashPassword(code),tokenHash:await hashPassword(body.token),createdAt:Date.now(),attempts:0});
        return j({ok:true,email:this.maskEmail(this.ownerEmail())});
      }catch(error){
        const rateLimited=error?.message==="EMAIL_SEND_RATE_LIMITED" || error?.providerStatus===429;
        const notConfigured=error?.message==="EMAIL_PROVIDER_NOT_CONFIGURED";
        const rejected=[401,403].includes(error?.providerStatus);
        const googleReason=error?.primaryProviderReason||error?.providerReason;
        const googleReasons=new Set([
          "GOOGLE_EMAIL_SECRET_MISMATCH","GOOGLE_EMAIL_ACCESS_DENIED",
          "GOOGLE_EMAIL_INVALID_RESPONSE","GOOGLE_EMAIL_INVALID_INPUT",
          "GOOGLE_EMAIL_SEND_FAILED","GOOGLE_EMAIL_NETWORK"
        ]);
        const reasonCode=googleReasons.has(googleReason)?googleReason:rateLimited?"ADMIN_EMAIL_RATE_LIMITED":notConfigured?"ADMIN_EMAIL_NOT_CONFIGURED":rejected?"ADMIN_EMAIL_REJECTED":"ADMIN_EMAIL_SEND_FAILED";
        console.warn("Admin security code delivery failed",reasonCode);
        return j({ok:false,error:rateLimited?"تعذر إرسال كود الحماية. حاول لاحقًا":"تعذر إرسال كود الحماية. حاول مرة أخرى",code:reasonCode},rateLimited?429:503);
      }
      finally{this.adminEnrollmentBusy=false;}
    }
    if(url.pathname==="/api/admin/security/password" && request.method==="POST"){
      const auth=await this.requireAdmin(body.token);if(auth.error)return auth.error;
      if(this.adminEnrollmentBusy)return j({ok:false,error:"طلب حماية قيد التنفيذ"},409);
      this.adminEnrollmentBusy=true;
      try{
        const key=`admin-security-code:${this.ownerUsername()}`,proof=await this.ctx.storage.get(key);
        if(typeof body.currentPassword==="string" && body.currentPassword){
          const passwordError=await this.requireAdminPassword(body.currentPassword);if(passwordError)return passwordError;
        }else{
          if(!proof || Date.now()-proof.createdAt>600000 || proof.attempts>=5 || proof.tokenHash!==await hashPassword(body.token))return j({ok:false,error:"أدخل كلمة الحماية الحالية أو اطلب كود بريد جديد",code:"ADMIN_PASSWORD_PROOF_REQUIRED"},403);
          proof.attempts++;await this.ctx.storage.put(key,proof);
          if(!/^[0-9]{6}$/.test(String(body.code||"")) || proof.hash!==await hashPassword(body.code))return j({ok:false,error:"كود البريد غير صحيح"},403);
        }
        const password=String(body.newPassword||"");
        if(password.length<10 || password.length>128 || password!==body.confirmPassword)return j({ok:false,error:"كلمة حماية الإدارة من 10 إلى 128 حرفًا مع تأكيد مطابق"},400);
        const user=await this.user(auth.session.username);
        if(user?.passwordHash && await passwordMatches(password,user.passwordHash))return j({ok:false,error:"اختر كلمة حماية مختلفة عن كلمة دخول الحساب"},400);
        await this.ctx.storage.put(`admin-security:${this.ownerUsername()}`,{hash:await securePassword(password),updatedAt:Date.now()});
        await this.ctx.storage.delete(key);await this.ctx.storage.delete(`admin-security-attempts:${this.ownerUsername()}`);
        return j({ok:true});
      }finally{this.adminEnrollmentBusy=false;}
    }

    if(url.pathname==="/api/adhan-voices" && request.method==="GET"){
      const voices=(await this.allRecords("adhan-voice:")).sort((a,b)=>a.createdAt-b.createdAt)
        .map(({id,name,mosque,url,size,sha256,source})=>({id,name,mosque,url,size,sha256,source}));
      return j({ok:true,voices});
    }
    if(url.pathname==="/api/admin/adhan-voices" && request.method==="POST"){
      const auth=await this.requireAdmin(body.token||"");if(auth.error)return auth.error;
      const name=String(body.name||"").trim(),mosque=String(body.mosque||"").trim(),audio=String(body.url||"");
      if(name.length<2 || name.length>80 || mosque.length>120 || !/^\/media\/adhan\/[a-zA-Z0-9.-]+$/.test(audio))return j({ok:false,error:"أدخل اسم المؤذن واختر تسجيلًا رفعته من الإدارة"},400);
      const object=await this.env.MEDIA_BUCKET?.head(audio.slice(7));
      if(!object || object.customMetadata?.owner!==auth.session.username || !/^[a-f0-9]{64}$/.test(object.customMetadata?.sha256||"") || !object.httpMetadata?.contentType?.startsWith("audio/") || object.size>MAX_ADHAN_BYTES)return j({ok:false,error:"التسجيل غير موجود أو لم ترفعه الإدارة"},400);
      const voices=await this.allRecords("adhan-voice:");
      if(voices.length>=50)return j({ok:false,error:"الحد الأقصى 50 تسجيلًا مضافًا؛ احذف تسجيلًا قديمًا أولًا"},409);
      const id="admin-"+crypto.randomUUID();
      const voice={id,name,mosque,url:audio,size:object.size,sha256:object.customMetadata.sha256,source:"إضافة إدارة التطبيق",createdAt:Date.now()};
      await this.ctx.storage.put("adhan-voice:"+id,voice);
      return j({ok:true,voice});
    }
    if(url.pathname==="/api/admin/adhan-voices/delete" && request.method==="POST"){
      const auth=await this.requireAdmin(body.token||"");if(auth.error)return auth.error;
      const id=String(body.id||"");
      if(!/^admin-[a-f0-9-]{36}$/.test(id))return j({ok:false,error:"اختر تسجيلًا أضافته الإدارة"},400);
      await this.ctx.storage.delete("adhan-voice:"+id);
      // تظل اختيارات المستخدم المحفوظة دون اتصال صالحة؛ ولا تحذف أي صوت نزّله المستخدم.
      return j({ok:true});
    }

    if(url.pathname==="/api/turn-credentials" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token")||"");
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const keyId=String(this.env.TURN_KEY_ID||"").trim();
      const apiToken=String(this.env.TURN_KEY_API_TOKEN||"").trim();

      if(!keyId || !apiToken){
        return j({
          ok:false,
          error:"TURN غير مفعّل على الخادم",
          code:"TURN_NOT_CONFIGURED"
        },503);
      }

      try{
        const cf=await fetch(
          `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
          {
            method:"POST",
            headers:{
              "Authorization":`Bearer ${apiToken}`,
              "Content-Type":"application/json"
            },
            body:JSON.stringify({
              ttl:86400
            })
          }
        );

        const text=await cf.text();
        let data={};

        try{
          data=JSON.parse(text);
        }catch{}

        if(!cf.ok){
          console.error("Cloudflare TURN credential error",cf.status,text.slice(0,500));
          return j({
            ok:false,
            error:"تعذر إنشاء بيانات TURN",
            code:"TURN_PROVIDER_ERROR",
            providerStatus:cf.status
          },502);
        }

        const iceServers=Array.isArray(data.iceServers)?data.iceServers:[];

        if(!iceServers.length){
          return j({
            ok:false,
            error:"Cloudflare لم يُرجع خوادم ICE",
            code:"TURN_EMPTY"
          },502);
        }

        return j({
          ok:true,
          provider:"cloudflare",
          ttl:86400,
          iceServers
        });
      }catch(err){
        console.error("TURN endpoint failed",err);
        return j({
          ok:false,
          error:"تعذر الاتصال بخدمة TURN",
          code:"TURN_FETCH_FAILED"
        },502);
      }
    }

    if(
      (url.pathname==="/api/register" || url.pathname==="/api/register-request") &&
      request.method==="POST"
    ){
      if(body.legalAccepted!==true || body.legalVersion!=="2026-10-20")return j({ok:false,error:"يجب قراءة شروط الاستخدام وسياسة الخصوصية والموافقة عليهما قبل إنشاء الحساب"},400);
      const reg=this.normalizeRegistration(body);
      const validationError=await this.validateRegistration(reg);
      if(validationError)return j({ok:false,error:validationError},400);

      const emailRateKey=`verify-email-rate:${reg.email}`;
      const lastEmailSent=Number(await this.ctx.storage.get(emailRateKey)||0);
      const now=Date.now();

      if(now-lastEmailSent<60000){
        const wait=Math.ceil((60000-(now-lastEmailSent))/1000);
        return j({ok:false,error:`انتظر ${wait} ثانية قبل طلب كود جديد`,retryAfter:wait},429);
      }

      const verificationId=crypto.randomUUID();
      const code=String(crypto.getRandomValues(new Uint32Array(1))[0]%1000000).padStart(6,"0");
      const codeHash=await hashPassword(`verify:${verificationId}:${code}`);

      const pending={
        verificationId,
        registration:{
          username:reg.username,
          fullName:reg.fullName,
          age:reg.age,
          birthDate:reg.birthDate,
          phone:reg.phone,
          email:reg.email,
          gender:reg.gender,
          accountHidden:reg.gender==="female" && reg.accountHidden===true,
          country:reg.country,
          passwordHash:await securePassword(reg.password)
        },
        codeHash,
        createdAt:now,
        expiresAt:now+(10*60*1000),
        attempts:0,
        resendCount:0,
        lastSentAt:now
      };

      try{
        await this.sendVerificationEmail(reg.email,code);
      }catch(err){
        if(err?.message==="EMAIL_PROVIDER_NOT_CONFIGURED"){
          return j({
            ok:false,
            error:"إرسال كود التأكيد غير مفعّل على الخادم بعد",
            code:"EMAIL_PROVIDER_NOT_CONFIGURED"
          },503);
        }

        return j({
          ok:false,
          error:"تعذر إرسال كود التأكيد إلى البريد الإلكتروني",
          code:"EMAIL_SEND_FAILED",
          diagnostics:{
            provider:String(err?.providerName||"Resend"),
            status:Number(err?.providerStatus||0),
            name:String(err?.providerName||""),
            message:String(err?.providerMessage||"")
          }
        },502);
      }

      await this.ctx.storage.put(`pending-registration:${verificationId}`,pending,{
        expirationTtl:15*60
      });
      await this.ctx.storage.put(emailRateKey,now,{expirationTtl:60});

      return j({
        ok:true,
        verificationRequired:true,
        verificationId,
        delivery:this.maskEmail(reg.email),
        expiresIn:600
      });
    }

    if(url.pathname==="/api/register-verify" && request.method==="POST"){
      const verificationId=String(body.verificationId||"").trim();
      const code=String(body.code||"").trim().replace(/\D/g,"");

      if(!verificationId || !/^\d{6}$/.test(code)){
        return j({ok:false,error:"اكتب كود التأكيد المكون من 6 أرقام"},400);
      }

      const key=`pending-registration:${verificationId}`;
      const pending=await this.ctx.storage.get(key);

      if(!pending){
        return j({ok:false,error:"طلب التسجيل غير موجود أو انتهت صلاحيته"},410);
      }

      if(Date.now()>Number(pending.expiresAt||0)){
        await this.ctx.storage.delete(key);
        return j({ok:false,error:"انتهت صلاحية الكود. اطلب كودًا جديدًا"},410);
      }

      pending.attempts=Number(pending.attempts||0)+1;

      if(pending.attempts>6){
        await this.ctx.storage.delete(key);
        return j({ok:false,error:"تم تجاوز عدد محاولات التأكيد. ابدأ التسجيل من جديد"},429);
      }

      const inputHash=await hashPassword(`verify:${verificationId}:${code}`);

      if(inputHash!==pending.codeHash){
        await this.ctx.storage.put(key,pending,{expirationTtl:15*60});
        return j({
          ok:false,
          error:`كود التأكيد غير صحيح. المحاولات المتبقية: ${Math.max(0,6-pending.attempts)}`
        },400);
      }

      const reg=pending.registration||{};

      if(!["male","female"].includes(reg.gender) || reg.gender==="female" && typeof reg.accountHidden!=="boolean")
        return j({ok:false,error:"أعد إنشاء الحساب لاختيار النوع وإعداد الإخفاء"},400);
      if(!this.ownerRegistrationAllowed(reg.username,reg.email))return j({ok:false,error:"اسم المدير محجوز للبريد المعتمد"},403);

      if(await this.user(reg.username)){
        await this.ctx.storage.delete(key);
        return j({ok:false,error:"اسم المستخدم موجود بالفعل"},409);
      }

      const existingUsers=await this.ctx.storage.get("usernames")||[];

      for(const existingName of existingUsers){
        const existing=await this.user(existingName);
        if(!existing)continue;
        if(reg.phone && existing.phone===reg.phone){
          await this.ctx.storage.delete(key);
          return j({ok:false,error:"رقم الهاتف مستخدم بالفعل"},409);
        }
        if(existing.email===reg.email){
          await this.ctx.storage.delete(key);
          return j({ok:false,error:"البريد الإلكتروني مستخدم بالفعل"},409);
        }
      }

      await this.ctx.storage.put(`user:${reg.username}`,{
        username:reg.username,
        displayName:reg.fullName,
        fullName:reg.fullName,
        age:reg.age,
        birthDate:reg.birthDate,
        phone:reg.phone,
        email:reg.email,
        emailVerified:true,
        emailVerifiedAt:Date.now(),
        gender:reg.gender,
        accountHidden:reg.gender==="female" && reg.accountHidden===true,
        country:reg.country,
        passwordHash:reg.passwordHash,
        avatar:"",
        createdAt:Date.now()
      });

      existingUsers.push(reg.username);
      await this.ctx.storage.put("usernames",[...new Set(existingUsers)]);
      await this.ctx.storage.delete(key);

      const token=await this.createSession(reg.username);

      return j({
        ok:true,
        token,
        user:await this.publicUser(reg.username),
        verified:true
      });
    }

    if(url.pathname==="/api/register-resend" && request.method==="POST"){
      const verificationId=String(body.verificationId||"").trim();
      const key=`pending-registration:${verificationId}`;
      const pending=await this.ctx.storage.get(key);

      if(!pending){
        return j({ok:false,error:"طلب التسجيل غير موجود أو انتهت صلاحيته"},410);
      }

      const now=Date.now();
      const lastSentAt=Number(pending.lastSentAt||0);

      if(now-lastSentAt<60000){
        const wait=Math.ceil((60000-(now-lastSentAt))/1000);
        return j({ok:false,error:`يمكن إعادة الإرسال بعد ${wait} ثانية`,retryAfter:wait},429);
      }

      if(Number(pending.resendCount||0)>=4){
        return j({ok:false,error:"تم تجاوز الحد المسموح لإعادة إرسال الكود. ابدأ التسجيل من جديد"},429);
      }

      const code=String(crypto.getRandomValues(new Uint32Array(1))[0]%1000000).padStart(6,"0");

      try{
        await this.sendVerificationEmail(pending.registration.email,code);
      }catch(err){
        return j({
          ok:false,
          error:"تعذر إعادة إرسال كود التأكيد",
          code:"EMAIL_RESEND_FAILED",
          diagnostics:{
            provider:String(err?.providerName||"Resend"),
            status:Number(err?.providerStatus||0),
            name:String(err?.providerName||""),
            message:String(err?.providerMessage||"")
          }
        },502);
      }

      pending.codeHash=await hashPassword(`verify:${verificationId}:${code}`);
      pending.lastSentAt=now;
      pending.expiresAt=now+(10*60*1000);
      pending.attempts=0;
      pending.resendCount=Number(pending.resendCount||0)+1;

      await this.ctx.storage.put(key,pending,{expirationTtl:15*60});

      return j({
        ok:true,
        delivery:this.maskEmail(pending.registration.email),
        expiresIn:600
      });
    }

    if(url.pathname==="/api/logout" && request.method==="POST"){
      const sessionToken=String(body.token||url.searchParams.get("token")||"").trim();

      if(sessionToken){
        await this.ctx.storage.delete(`session:${sessionToken}`);
      }

      return j({ok:true});
    }

    // تسجيل مجاني: Google تتحقق من البريد بدلاً من إرسال كود بريد.
    // tokeninfo verifies Google signature, audience and expiry at Google's endpoint.
    if(url.pathname==="/api/google-login" && request.method==="POST"){
      const clientId=String(this.env.GOOGLE_CLIENT_ID||"").trim();
      const credential=String(body.credential||"").trim();
      if(!clientId)return j({ok:false,error:"تسجيل Google غير متاح حالياً"},503);
      if(!credential || credential.length>10000)return j({ok:false,error:"بيانات Google غير صالحة"},400);
      let claims;
      try{
        const check=await fetch("https://oauth2.googleapis.com/tokeninfo?id_token="+encodeURIComponent(credential));
        if(!check.ok)return j({ok:false,error:"فشل التحقق من هوية Google"},401);
        claims=await check.json();
      }catch{return j({ok:false,error:"تعذر الاتصال بخدمة التحقق من Google"},502)}
      if(claims.aud!==clientId || !["accounts.google.com","https://accounts.google.com"].includes(claims.iss)
          || !(claims.email_verified===true || claims.email_verified==="true") || !claims.sub || Number(claims.exp)*1000<=Date.now()){
        return j({ok:false,error:"تعذر التحقق من البريد باستخدام Google"},401);
      }
      const email=String(claims.email||"").toLowerCase().trim();
      if(!email || !email.includes("@"))return j({ok:false,error:"لم يرجع Google بريدًا صالحًا"},401);
      const idHash=(await hashPassword("google:"+claims.sub)).slice(0,22);
      const googleKey=`google-account:${idHash}`;
      let username=await this.ctx.storage.get(googleKey);
      if(username && !(await this.user(username)))username=null;
      if(!username){
        // تستطيع هوية Google التي تم التحقق منها طلب نموذج التسجيل من دون إنشاء حساب.
        // تظل الموافقة إلزامية عند إرسال بيانات الملف الشخصي لاحقًا.
        if(!String(body.username||" ").trim())return j({ok:false,error:"USERNAME_REQUIRED: أكمل بيانات إنشاء الحساب",code:"USERNAME_REQUIRED"},409);
        if(body.legalAccepted!==true || body.legalVersion!=="2026-10-20")return j({ok:false,error:"يجب قراءة شروط الاستخدام وسياسة الخصوصية والموافقة عليهما قبل إنشاء الحساب"},400);
        const all=await this.ctx.storage.get("usernames")||[];
        for(const name of all){
          const existing=await this.user(name);
          if(existing?.email===email){
            return j({ok:false,error:"هذا البريد مرتبط بحساب موجود. ادخل بكلمة المرور القديمة أولًا؛ لن نربط الحساب تلقائيًا حفاظًا على أمانه."},409);
          }
        }
        // AL-ATTA v1.0.10: يختار مستخدمو Google الجدد اسم المستخدم بأنفسهم.
        const chosenUsername=String(body.username||"").trim().toLowerCase();
        if(!/^[a-z0-9_]{3,24}$/.test(chosenUsername)){
          return j({ok:false,error:"USERNAME_REQUIRED: اختر اسم مستخدم من 3 إلى 24 حرفًا إنجليزيًا أو رقمًا أو _",code:"USERNAME_REQUIRED"},409);
        }
        if(body.password!==undefined && (String(body.password).length<8 || body.password!==body.confirmPassword)){
          return j({ok:false,error:"كلمة مرور Google الجديدة غير مطابقة أو قصيرة (8 أحرف على الأقل)"},400);
        }
        const gender=String(body.gender||"").trim().toLowerCase();
        if(!this.ownerRegistrationAllowed(chosenUsername,email))return j({ok:false,error:"اسم المدير محجوز للبريد المعتمد"},403);
        if(!["male","female"].includes(gender))return j({ok:false,error:"اختيار النوع (ذكر أو أنثى) إجباري",code:"GENDER_REQUIRED"},400);
        if(gender==="female" && typeof body.accountHidden!=="boolean")return j({ok:false,error:"اختاري هل تريدين إخفاء الحساب أم لا",code:"HIDDEN_CHOICE_REQUIRED"},400);
        if(gender==="male" && body.accountHidden===true)return j({ok:false,error:"خيار إخفاء الحساب متاح عند اختيار أنثى فقط"},400);
        const chosenFullName=String(body.fullName||"").trim();
        const chosenBirthDate=String(body.birthDate||"").trim();
        const chosenAge=this.birthDateAge(chosenBirthDate);
        if(chosenFullName.length<2 || chosenFullName.length>60 || chosenAge===null){
          return j({ok:false,error:"اختر الاسم الظاهر وتاريخ الميلاد الصحيح لإنشاء حساب Google",code:"PROFILE_REQUIRED"},400);
        }
        username=chosenUsername;
        if(await this.user(username))return j({ok:false,error:"تعذر إنشاء الحساب. تواصل مع الإدارة."},409);
        const fullName=chosenFullName.slice(0,60);
        const age=chosenAge;
        const city=String(body.city||"").trim().slice(0,80);
        await this.ctx.storage.put(`user:${username}`,{
          username,displayName:fullName,fullName,age,birthDate:chosenBirthDate,city,phone:"",email,
          emailVerified:true,emailVerifiedAt:Date.now(),googleIdHash:idHash,
          gender,accountHidden:gender==="female" && body.accountHidden===true,country:"",passwordHash:(String(body.password||'').length>=8 && body.password===body.confirmPassword)
            ?await securePassword(body.password):null,avatar:"",createdAt:Date.now()
        });
        await this.ctx.storage.put("usernames",[...new Set([...all,username])]);
        await this.ctx.storage.put(googleKey,username);
      }
      const googleUser=await this.user(username);
      if(googleUser?.banned || googleUser?.disabled)return j({ok:false,error:"تم إيقاف هذا الحساب بواسطة الإدارة"},403);
      const token=await this.createSession(username);
      return j({ok:true,token,user:await this.publicUser(username)});
    }

    if(url.pathname==="/api/login" && request.method==="POST"){
      const username=String(body.username||"").trim().toLowerCase();
      const password=String(body.password||"");
      const rateKey=`login-fail:${username.slice(0,120)}`;
      const attempt=await this.ctx.storage.get(rateKey)||{count:0,until:0};
      if(attempt.until>Date.now() && attempt.count>=12)return j({ok:false,error:"محاولات كثيرة. حاول بعد 10 دقائق"},429);
      let u=await this.user(username);
      if(!u && (username.includes("@") || /^\+?[0-9]{8,15}$/.test(username))){
        const names=await this.ctx.storage.get("usernames")||[];
        for(const name of names){
          const candidate=await this.user(name);
          if(candidate && (String(candidate.email||"").toLowerCase()===username || String(candidate.phone||"")===username)){
            u=candidate;break;
          }
        }
      }

      if(!u && username.includes("@")){
        return j({ok:false,error:"EMAIL_NOT_REGISTERED: هذا البريد غير مسجل. يمكنك إنشاء حساب جديد.",code:"EMAIL_NOT_REGISTERED"},404);
      }
      if(!u || !await passwordMatches(password,u.passwordHash)){
        const fresh=attempt.until>Date.now()?attempt:{count:0,until:Date.now()+600000};
        fresh.count++;
        await this.ctx.storage.put(rateKey,fresh,{expirationTtl:610});
        return j({ok:false,error:"اسم المستخدم أو كلمة المرور غير صحيحة"},401);
      }
      if(u.banned || u.disabled)return j({ok:false,error:"تم إيقاف هذا الحساب بواسطة الإدارة"},403);
      await this.ctx.storage.delete(rateKey);
      if(!u.passwordHash.startsWith('pbkdf2:')){
        u.passwordHash=await securePassword(password);
        await this.ctx.storage.put(`user:${u.username}`,u);
      }
      const token=await this.createSession(u.username);
      return j({ok:true,token,user:await this.publicUser(u.username)});
    }

    if(url.pathname==="/api/change-password" && request.method==="POST"){
      const session=await this.session(String(body.token||""));
      if(!session)return j({ok:false,error:"الجلسة منتهية"},401);
      const user=await this.user(session.username);
      const oldPassword=String(body.oldPassword||"");
      const next=String(body.newPassword||"");
      if(!user?.passwordHash)return j({ok:false,error:"هذا الحساب يستخدم تسجيل Google"},400);
      if(!await passwordMatches(oldPassword,user.passwordHash))return j({ok:false,error:"كلمة المرور الحالية غير صحيحة"},401);
      if(next.length<8 || next.length>128 || next!==String(body.confirmPassword||""))return j({ok:false,error:"تحقق من كلمة المرور الجديدة وتأكيدها (8 أحرف على الأقل)"},400);
      user.passwordHash=await securePassword(next);
      user.authVersion=Number(user.authVersion||0)+1;
      await this.ctx.storage.put(`user:${user.username}`,user);
      return j({ok:true});
    }

    if(url.pathname==="/api/password-reset-request" && request.method==="POST"){
      const email=String(body.email||"").trim().toLowerCase();
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return j({ok:false,error:"بريد إلكتروني غير صالح"},400);
      const key=`reset-rate:${await hashPassword(email)}`;
      const previous=Number(await this.ctx.storage.get(key)||0);
      if(Date.now()-previous<60000)return j({ok:false,error:"انتظر دقيقة قبل طلب كود جديد"},429);
      const names=await this.ctx.storage.get('usernames')||[];
      let found=null;
      for(const name of names){
        const user=await this.user(name);
        if(user?.passwordHash && String(user.email||'').toLowerCase()===email){found=user;break;}
      }
      const requestId=crypto.randomUUID();
      await this.ctx.storage.put(key,Date.now(),{expirationTtl:70});
      // لا تكشف مطلقًا ما إذا كان البريد الإلكتروني موجودًا؛ تحصل الحسابات المجهولة على معرّف وهمي.
      if(found){
        const code=String(crypto.getRandomValues(new Uint32Array(1))[0]%1000000).padStart(6,'0');
        const pending={username:found.username,codeHash:await hashPassword(`reset:${requestId}:${code}`),attempts:0,expiresAt:Date.now()+600000};
        await this.ctx.storage.put(`reset:${requestId}`,pending,{expirationTtl:650});
        try{await this.sendPasswordResetEmail(email,code);}catch(e){
          await this.ctx.storage.delete(`reset:${requestId}`);
          return j({ok:false,error:"تعذر إرسال البريد الإلكتروني حالياً"},503);
        }
      }
      return j({ok:true,requestId,expiresIn:600});
    }

    if(url.pathname==="/api/password-reset-confirm" && request.method==="POST"){
      const requestId=String(body.requestId||"");
      const code=String(body.code||"");
      const next=String(body.newPassword||"");
      if(next.length<8 || next.length>128 || next!==String(body.confirmPassword||""))return j({ok:false,error:"كلمة المرور الجديدة غير مطابقة أو قصيرة"},400);
      const pending=await this.ctx.storage.get(`reset:${requestId}`);
      if(!pending || pending.expiresAt<Date.now() || pending.attempts>=5)return j({ok:false,error:"الكود غير صالح أو انتهت صلاحيته"},400);
      if(!/^\d{6}$/.test(code) || pending.codeHash!==await hashPassword(`reset:${requestId}:${code}`)){
        pending.attempts++;
        if(pending.attempts>=5)await this.ctx.storage.delete(`reset:${requestId}`);
        else await this.ctx.storage.put(`reset:${requestId}`,pending,{expirationTtl:650});
        return j({ok:false,error:"كود الاستعادة غير صحيح"},400);
      }
      const user=await this.user(pending.username);
      if(!user || !user.passwordHash)return j({ok:false,error:"تعذر استعادة هذا الحساب"},400);
      user.passwordHash=await securePassword(next);
      user.authVersion=Number(user.authVersion||0)+1;
      await this.ctx.storage.put(`user:${user.username}`,user);
      await this.ctx.storage.delete(`reset:${requestId}`);
      return j({ok:true});
    }

    if(url.pathname==="/api/profile-media" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const u=await this.user(s.username);
      if(!u)return j({ok:false,error:"المستخدم غير موجود"},404);

      const kind=String(body.kind||"");
      const data=String(body.data||"");
      if(!["avatar","cover"].includes(kind))return j({ok:false,error:"نوع الصورة غير صحيح"},400);
      const max=kind==="avatar"?250000:500000;
      const image=validMediaValue(data,max,"image");
      if(!image)return j({ok:false,error:"ملف الصورة غير صحيح"},400);
      if(kind==="avatar")u.avatar=image; else u.cover=image;
      await this.ctx.storage.put(`user:${u.username}`,u);

      // V13.42: ينشئ كل تحديث للصورة الشخصية أو الغلاف منشورًا فعليًا في الموجز دائمًا.
      const id=crypto.randomUUID();
      const post={
        id,
        author:u.username,
        text:kind==="avatar"?"قام بتحديث صورته الشخصية.":"قام بتحديث صورة الغلاف.",
        image,
        profileMediaKind:kind==="avatar"?"profile_avatar":"profile_cover",
        createdAt:Date.now(),
        likes:[],
        comments:[]
      };
      await this.ctx.storage.put(`post:${id}`,post);
      const ids=await this.ctx.storage.get("postIds")||[];
      ids.push(id);
      await this.ctx.storage.put("postIds",ids.slice(-500));
      await this.enqueuePostNotifications(post);

      return j({ok:true,user:await this.publicUser(u.username),postId:id,post:await this.visiblePost(post,u.username)});
    }

    if(url.pathname==="/api/profile" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const u=await this.user(s.username);
      if(!u)return j({ok:false,error:"المستخدم غير موجود"},404);

      const previousAvatar=String(u.avatar||"");
      const previousCover=String(u.cover||"");
      let avatarChanged=false, coverChanged=false;
      const nextAvatar=typeof body.avatar==="string"?validMediaValue(body.avatar,250000,"image"):undefined;
      const nextCover=typeof body.cover==="string"?validMediaValue(body.cover,500000,"image"):undefined;
      if(nextAvatar===null||nextCover===null)return j({ok:false,error:"ملف الصورة غير صحيح"},400);

      if(typeof body.displayName==="string" && body.displayName.trim()){
        u.displayName=body.displayName.trim().slice(0,60);
      }
      if(nextAvatar!==undefined){
        avatarChanged=!!nextAvatar && nextAvatar!==previousAvatar;
        u.avatar=nextAvatar;
      }
      if(nextCover!==undefined){
        coverChanged=!!nextCover && nextCover!==previousCover;
        u.cover=nextCover;
      }
      if(typeof body.bio==="string")u.bio=body.bio.slice(0,300);
      for(const field of ['country','city','education','work']){
        if(typeof body[field]==='string')u[field]=body[field].trim().slice(0,100);
      }
      if(typeof body.accountPrivate==="boolean")u.accountPrivate=body.accountPrivate;
      if(typeof body.allowFriendRequests==="boolean")u.allowFriendRequests=body.allowFriendRequests;

      await this.ctx.storage.put(`user:${u.username}`,u);

      // V13.41: تتحول تحديثات وسائط الملف الشخصي إلى منشورات فعلية في الموجز وتعيد معرّفاتها.
      // يضمن ذلك إنشاء المنشور حتى لو حدّث المتصفح الصفحة فورًا.
      const mediaPosts=[];
      if(avatarChanged)mediaPosts.push({text:"قام بتحديث صورته الشخصية.",image:u.avatar,kind:"profile_avatar"});
      if(coverChanged)mediaPosts.push({text:"قام بتحديث صورة الغلاف.",image:u.cover,kind:"profile_cover"});
      const createdProfilePostIds=[];
      if(mediaPosts.length){
        const ids=await this.ctx.storage.get("postIds")||[];
        for(const item of mediaPosts){
          const id=crypto.randomUUID();
          const post={id,author:u.username,text:item.text,image:item.image,profileMediaKind:item.kind,createdAt:Date.now(),likes:[],comments:[]};
          await this.ctx.storage.put(`post:${id}`,post);
          ids.push(id);
          createdProfilePostIds.push(id);
          await this.enqueuePostNotifications(post);
        }
        await this.ctx.storage.put("postIds",ids.slice(-500));
      }

      return j({ok:true,user:await this.publicUser(u.username),createdProfilePosts:mediaPosts.length,createdProfilePostIds});
    }

    if(url.pathname==="/api/groups" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const name=String(body.name||"").trim().slice(0,80);
      if(!name)return j({ok:false,error:"اسم المجموعة مطلوب"},400);

      const members=[...new Set([
        s.username,
        ...(Array.isArray(body.members)?body.members:[])
      ])].map(x=>String(x).trim().toLowerCase()).filter(Boolean);

      for(const member of members){
        if(!await this.user(member))return j({ok:false,error:"أحد أعضاء المجموعة غير موجود"},400);
      }
      for(const member of members){
        const u=await this.user(member);
        if(!u?.accountHidden)continue;
        for(const other of members){
          if(other!==member && !await this.canCommunicate(member,other))
            return j({ok:false,error:"خصوصية الحساب المخفي: المجموعات مع الأصدقاء فقط"},403);
        }
      }
      const id=crypto.randomUUID();
      const group={id,name,members,createdBy:s.username,createdAt:Date.now()};
      await this.ctx.storage.put(`group:${id}`,group);

      const ids=await this.ctx.storage.get("groupIds")||[];
      ids.push(id);
      await this.ctx.storage.put("groupIds",ids);

      return j({ok:true,group});
    }

    if(url.pathname==="/api/groups" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token")||"");
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const ids=await this.ctx.storage.get("groupIds")||[];
      const groups=[];
      for(const id of ids){
        const g=await this.ctx.storage.get(`group:${id}`);
        if(g && g.members.includes(s.username)){
          const visibleMembers=[];
          for(const member of g.members){
            const u=await this.user(member);
            if(u && (!u.accountHidden || member===s.username || await this.canCommunicate(s.username,member)))visibleMembers.push(member);
          }
          const visibleGroup={...g,members:visibleMembers};
          if(g.createdBy && !await this.canViewProfile(s.username,g.createdBy))delete visibleGroup.createdBy;
          groups.push(visibleGroup);
        }
      }
      return j({ok:true,groups});
    }


    if((url.pathname==="/api/push/register" || url.pathname==="/api/push/unregister") && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const deviceToken=String(body.deviceToken||"").trim();
      if(!/^[A-Za-z0-9:._-]{40,4096}$/.test(deviceToken))return j({ok:false,error:"رمز الجهاز غير صالح"},400);
      const provider=String(body.provider||'fcm');
      if(!['fcm','hms'].includes(provider))return j({ok:false,error:"مزود الإشعارات غير صالح"},400);
      const prefix=provider==='hms'?'hms':'fcm';
      const registering=url.pathname.endsWith('/register');
      const ownerKey=prefix+'Owner:'+deviceToken;
      const previousOwner=String(await this.ctx.storage.get(ownerKey)||'');
      const key=prefix+'Tokens:'+s.username;
      const prior=await this.ctx.storage.get(key)||[];
      if(registering){
        // يجب ألا يسمح رمز دفع فعلي واحد ببقاء تنبيهات جلسة دخول سابقة.
        if(previousOwner && previousOwner!==s.username){
          const oldKey=prefix+'Tokens:'+previousOwner;
          const oldTokens=await this.ctx.storage.get(oldKey)||[];
          await this.ctx.storage.put(oldKey,oldTokens.filter(t=>t!==deviceToken));
        }
        await this.ctx.storage.put(key,[...new Set([...prior,deviceToken])].slice(-5));
        await this.ctx.storage.put(ownerKey,s.username);
        await this.ctx.storage.put(prefix+'CallWindow:'+deviceToken,body.callWindow===true);
      }else{
        await this.ctx.storage.put(key,prior.filter(t=>t!==deviceToken));
        if(previousOwner===s.username){
          await this.ctx.storage.put(ownerKey,'');
          await this.ctx.storage.put(prefix+'CallWindow:'+deviceToken,false);
        }
      }
      const version=appVersion(request);
      if(registering&&version&&await this.ctx.storage.get("appVersion:"+s.username)!==version)
        await this.ctx.storage.put("appVersion:"+s.username,version);
      return j({ok:true,registered:registering});
    }

    // حالة مصادق عليها وغير حساسة لتشخيص غياب الرنين في الخلفية.
    if(url.pathname==="/api/push/status" && request.method==="GET"){
      const session=await this.session(url.searchParams.get("token")||"");
      if(!session)return j({ok:false,error:"الجلسة منتهية"},401);
      const provider=url.searchParams.get('provider')==='hms'?'hms':'fcm';
      const registered=await this.ctx.storage.get(provider+'Tokens:'+session.username)||[];
      let projectMatches=false;
      const configured=provider==='hms'?!!(this.env.HUAWEI_PUSH_APP_ID && this.env.HUAWEI_PUSH_APP_SECRET):!!this.env.FIREBASE_SERVICE_ACCOUNT_JSON;
      if(configured && provider==='hms')projectMatches=true;
      else if(configured){
        try{
          const service=JSON.parse(this.env.FIREBASE_SERVICE_ACCOUNT_JSON);
          projectMatches=!!service.private_key && !!service.client_email && !!service.project_id &&
            (!this.env.FIREBASE_PROJECT_ID || this.env.FIREBASE_PROJECT_ID===service.project_id);
        }catch(_){/* Never return credentials or private keys. */}
      }
      const lastCallPush=await this.ctx.storage.get('lastCallPushResult:'+session.username)||null;
      return j({ok:true,provider,serverConfigured:configured,projectMatches,
        registeredDevices:registered.length,lastCallPush});
    }

    // فحص توصيل بدأه المستخدم؛ فتسليم FCM غير متزامن وغير مضمون.
    if(url.pathname==="/api/push/test" && request.method==="POST"){
      const session=await this.session(String(body.token||""));
      if(!session)return j({ok:false,error:"الجلسة منتهية"},401);
      const provider=body.provider==='hms'?'hms':'fcm';
      const tokens=await this.ctx.storage.get(provider+'Tokens:'+session.username)||[];
      const latest=Number(await this.ctx.storage.get('pushTestLast:'+session.username)||0);
      if(Date.now()-latest<60000)return j({ok:false,error:"انتظر دقيقة قبل إعادة الاختبار"},429);
      if(!(provider==='hms'?this.env.HUAWEI_PUSH_APP_ID && this.env.HUAWEI_PUSH_APP_SECRET:this.env.FIREBASE_SERVICE_ACCOUNT_JSON) || !tokens.length)
        return j({ok:false,error:"الإشعارات غير جاهزة على الخادم أو الجهاز غير مسجّل"},409);
      await this.ctx.storage.put('pushTestLast:'+session.username,Date.now());
      const result=await (provider==='hms'?this.sendHmsToUser.bind(this):this.sendFcmToUser.bind(this))(session.username,{
        type:'push-test',to:session.username,from:'',eventId:crypto.randomUUID(),createdAt:String(Date.now())
      },'60s');
      // يؤكد هذا أن FCM قبل الطلب، لا أن الهاتف عرض الإشعار.
      if(!result.accepted)return j({ok:false,error:'تعذر إرسال الإشعار التجريبي ('+(result.error||'NO_ACCEPTED_DEVICE')+')',
        diagnostic:result.error||'NO_ACCEPTED_DEVICE'},502);
      return j({ok:true,provider,acceptedByProvider:result.accepted,acceptedByFirebase:provider==='fcm'?result.accepted:0,attempted:result.attempted});
    }

    if(url.pathname==="/api/call-signal" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const to=String(body.to||"").trim().toLowerCase();
      if(!to)return j({ok:false,error:"المستخدم المطلوب غير محدد"},400);

      if(!await this.user(to))return j({ok:false,error:"المستخدم غير موجود"},404);
      if(!await this.canCommunicate(s.username,to))return j({ok:false,error:"المكالمات متاحة للأصدقاء فقط"},403);
      // Whitelist-normalize: identity/time from the session and server, the
      // client's valid signalId is preserved for dual-transport dedup.
      const event=normalizeCallSignal(body.signal,s.username,to);
      if(!event)return j({ok:false,error:"إشارة مكالمة غير صالحة"},400);
      const type=event.type;
      this.watchSweep();
      if(type==="call-request"&&(this.watchMembers.has(s.username)||this.watchMembers.has(to)))return j({ok:false,error:"المستخدم في غرفة مشاهدة؛ حاول بعد انتهاء المكالمة"},409);

      // State signals only take effect when recordCallEvent applies them:
      // a caller cannot accept their own call, a third friend cannot cancel
      // someone else's call, and a duplicate request while ringing does not
      // queue, push or log again. Media/ringing signals pass through.
      const result=CALL_STATE_TYPES.has(type)
        ?await this.recordCallEvent(s.username,to,event)
        :{applied:true,record:null};
      if(!result.applied&&!result.duplicate){
        return j({ok:true,signalId:event.signalId,online:false,queued:false,applied:false});
      }

      let queued=false;
      if(result.applied){
        // احتفظ بقائمة انتظار قصيرة الأجل كبديل لاستطلاع HTTP.
        const now=Date.now();
        const key=`callSignals:${to}`;
        const oldQueue=await this.ctx.storage.get(key)||[];
        const freshQueue=oldQueue.filter(x=>now-Number(x.createdAt||0)<120000);
        freshQueue.push(event);
        await this.ctx.storage.put(key,freshQueue.slice(-500));
        queued=true;
        // أرسل تنبيهًا إلى Android حتى إن لم تكن عملية التطبيق تعمل.
        this.scheduleCallPush(to,event);
        if(type==="call-request"){
          await this.addCallLog(s.username,to,event.callType,"outgoing",event.callId,result.record);
        }else if(type==="call-reject"){
          await this.addCallLog(s.username,to,event.callType,"rejected",event.callId,result.record);
        }else if(type==="hangup"){
          await this.addCallLog(s.username,to,event.callType,"ended",event.callId,result.record);
        }
      }

      // المسار السريع: أرسل لكل sockets المستخدم فورًا أيضًا.
      const online=this.sendToUser(to,event);

      return j({
        ok:true,
        signalId:event.signalId,
        online,
        queued,
        applied:result.applied,
        ...(result.duplicate?{duplicate:true}:{})
      });
    }

    if(url.pathname==="/api/call-signals" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token")||"");
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const key=`callSignals:${s.username}`;
      const now=Date.now();
      const queue=await this.ctx.storage.get(key)||[];

      // احذف إشارات الاتصال القديمة؛ فالطلب الأقدم من ذلك لم يعد مفيدًا.
      const signals=queue.filter(x=>{
        const age=now-Number(x.createdAt||0);
        if(x.type==="call-request")return age<45000;
        return age<120000;
      });

      // تعني قراءة قائمة الانتظار الإقرار بها لاستطلاع HTTP.
      await this.ctx.storage.put(key,[]);

      const permitted=[];
      for(const signal of signals){
        if(await this.canCommunicate(s.username,signal.from))permitted.push(signal);
      }
      return j({ok:true,signals:permitted});
    }

    // Phase 1 (Android): an incoming-call Intent/push is only a wake-up hint.
    // The app must confirm here, with its own session, that a real call-request
    // from this caller to this account is still ringing before it rings or
    // opens the microphone. Forged Intents have no server record and fail.
    if(url.pathname==="/api/call-verify" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,verified:false,error:"الجلسة منتهية"},401);
      const callId=String(body.callId||"").trim();
      const from=String(body.from||"").trim().toLowerCase();
      const reject=()=>j({ok:false,verified:false,error:"المكالمة غير مؤكدة"},404);
      if(!/^[A-Za-z0-9_-]{8,128}$/.test(callId)||!from||from===s.username)return reject();
      if(!await this.canCommunicate(s.username,from))return reject();
      const now=Date.now();
      const key=[s.username,from].sort().join(":");
      const messages=await this.ctx.storage.get(`messages:${key}`)||[];
      const record=messages.find(m=>m.mediaType==="call-event"&&m.callId===callId);
      let call=null;
      if(record){
        // An existing call-event record is the only truth for this callId:
        // a cancelled/rejected/missed record must not verify through a
        // still-live queue entry, and vice versa.
        if(record.from===from&&record.to===s.username&&!record.deletedForEveryone){
          const age=now-Number(record.ts||0);
          if(age>=0&&age<=55000&&["ringing","answered"].includes(record.callStatus)){
            call={callId,from,to:s.username,
              callType:record.callType==="video"?"video":"audio",
              createdAt:Number(record.ts),state:record.callStatus};
          }
        }
      }else{
        // Fallback: the short-lived authenticated signal queue, in case the
        // call-event record was evicted from a very busy conversation.
        const queue=await this.ctx.storage.get(`callSignals:${s.username}`)||[];
        const ended=queue.some(x=>x.callId===callId&&x.from===from&&x.to===s.username&&
          ["hangup","call-reject"].includes(x.type));
        const queued=!ended&&queue.find(x=>x.type==="call-request"&&x.callId===callId&&
          x.from===from&&x.to===s.username&&now-Number(x.createdAt||0)>=0&&
          now-Number(x.createdAt||0)<45000);
        if(queued)call={callId,from,to:s.username,
          callType:queued.callType==="video"?"video":"audio",
          createdAt:Number(queued.createdAt),state:"ringing"};
      }
      if(!call)return reject();
      return j({ok:true,verified:true,call,
        appVersion:appVersion(request),minSupportedAppVersion:null});
    }

    if(url.pathname==="/api/calls" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token")||"");
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const calls=await this.ctx.storage.get(`calls:${s.username}`)||[];
      return j({ok:true,calls:calls.slice(-100).reverse()});
    }

    
    if(url.pathname==="/api/users" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token")||"");
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const q=String(url.searchParams.get("q")||"").trim().toLowerCase();
      const names=await this.ctx.storage.get("usernames")||[];
      const muted=await this.mutedUsers(s.username);
      const users=[];

      for(const name of names){
        const u=await this.publicUser(name);
        if(!u || u.accountHidden && u.username!==s.username || await this.isBlockedBetween(s.username,u.username))continue;
        if(!q || u.username.includes(q) || String(u.fullName||u.displayName||"").toLowerCase().includes(q)){
          users.push({...u,friendState:await this.friendState(s.username,u.username),mutedByMe:muted.includes(u.username)});
        }
      }

      return j({ok:true,users:users.slice(0,100)});
    }

    if(url.pathname==="/api/post" && request.method==="GET"){
      const session=await this.session(url.searchParams.get("token")||"");
      if(!session)return j({ok:false,error:"الجلسة منتهية"},401);
      const raw=await this.ctx.storage.get(`post:${url.searchParams.get("postId")||""}`);
      const post=raw && !raw.archived?await this.visiblePost(raw,session.username):null;
      if(!post)return j({ok:false,error:"المنشور غير متاح"},404);
      const members=postReactionMembers(post);
      return j({ok:true,post:{...post,authorInfo:await this.publicUser(post.author),reactionCount:members.size,
        likeCount:post.likes.length,commentCount:post.comments.length,myReaction:members.get(session.username)||"",
        likedByMe:post.likes.includes(session.username)}});
    }

    if(url.pathname==="/api/posts" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const text=String(body.text||"").trim();
      if(text.length>50000)return j({ok:false,error:"المنشور يتجاوز 50000 حرف"},400);
      // احتفظ بالصور والفيديوهات الصغيرة المضمنة القديمة، وخزّن الوسائط الجديدة الكبيرة كروابط R2.
      const image=validMediaValue(String(body.image||""),500000,"image");
      const video=validMediaValue(String(body.video||""),1750000,"video");
      if(image===null || video===null)return j({ok:false,error:"ارفع الصورة أو الفيديو إلى R2 أولاً، ثم أرسل رابط /media/ الناتج"},413);

      let poll=null;
      if(body.poll!==undefined && body.poll!==null){
        const parsed=this.parsePollInput(body.poll);
        if(parsed.error)return j({ok:false,error:parsed.error},400);
        poll=parsed.poll;
      }

      if(!text && !image && !video && !poll)return j({ok:false,error:"اكتب منشورًا أو أضف صورة أو فيديو أو استطلاعًا"},400);

      const id=crypto.randomUUID();
      const post={
        id,
        author:s.username,
        text,
        image,
        video,
        createdAt:Date.now(),
        likes:[],
        comments:[],
        ...(poll?{poll}:{})
      };

      await this.ctx.storage.put(`post:${id}`,post);

      const ids=await this.ctx.storage.get("postIds")||[];
      ids.push(id);
      await this.ctx.storage.put("postIds",ids.slice(-500));
      await this.enqueuePostNotifications(post);

      return j({ok:true,post:await this.visiblePost(post,s.username)});
    }

    // v1.0.33: تقتصر الأرشفة والاستعادة على صاحب المنشور الأصلي.
    if(url.pathname==="/api/post-archive" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const id=String(body.postId||"");
      const post=await this.ctx.storage.get(`post:${id}`);
      if(!post)return j({ok:false,error:"المنشور غير موجود"},404);
      if(post.author!==s.username)return j({ok:false,error:"لا يمكنك أرشفة منشور شخص آخر"},403);
      post.archived=body.archived===true;
      await this.ctx.storage.put(`post:${id}`,post);
      if(post.archived)await this.clearPinnedIf(post.author,id);
      return j({ok:true,archived:post.archived});
    }

    if(url.pathname==="/api/post-archive-list" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token")||"");
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const ids=await this.ctx.storage.get("postIds")||[];
      const posts=[];
      for(const id of [...ids].reverse()){
        const p=await this.ctx.storage.get(`post:${id}`);
        if(p && p.author===s.username && p.archived===true)posts.push(await this.visiblePost(p,s.username));
        if(posts.length>=100)break;
      }
      return j({ok:true,posts});
    }

    if(url.pathname==="/api/post-delete" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const id=String(body.postId||"");
      if(!id)return j({ok:false,error:"المنشور غير محدد"},400);
      const post=await this.ctx.storage.get(`post:${id}`);
      if(!post)return j({ok:false,error:"المنشور غير موجود"},404);
      const role=await this.roleFor(s.username);
      const isAdmin=role==="super_admin";
      if(post.author!==s.username && !isAdmin)return j({ok:false,error:"غير مسموح لك بحذف هذا المنشور"},403);
      await this.ctx.storage.delete(`post:${id}`);
      await this.clearPinnedIf(post.author,id);
      const ids=await this.ctx.storage.get("postIds")||[];
      await this.ctx.storage.put("postIds",ids.filter(x=>x!==id));
      return j({ok:true});
    }

    if(url.pathname==="/api/post-poll-vote" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const now=Date.now();
      const recent=(this.pollVoteRates.get(s.username)||[]).filter(t=>now-t<60000);
      if(recent.length>=30)return j({ok:false,error:"صوّتّ مرات كثيرة بسرعة. انتظر قليلًا ثم حاول مجددًا"},429);
      recent.push(now);this.pollVoteRates.set(s.username,recent);
      const post=await this.ctx.storage.get(`post:${String(body.postId||"")}`);
      if(!post)return j({ok:false,error:"المنشور غير موجود"},404);
      if(post.archived || !await this.canSeeContent(s.username,post.author))return j({ok:false,error:"المنشور غير متاح"},403);
      if(!this.pollSummary(post,s.username))return j({ok:false,error:"هذا المنشور لا يحتوي على استطلاع"},400);
      if(Number(post.poll.endsAt||0)<=now)return j({ok:false,error:"انتهى هذا الاستطلاع"},400);
      const optionId=String(body.optionId||"");
      const target=post.poll.options.find(o=>String(o.id)===optionId);
      if(!target)return j({ok:false,error:"خيار الاستطلاع غير موجود"},400);
      // تغيير الصوت مسموح: يُزال الصوت القديم من كل الخيارات أولًا.
      for(const option of post.poll.options)
        option.votes=(Array.isArray(option.votes)?option.votes:[]).filter(name=>name!==s.username);
      target.votes.push(s.username);
      await this.ctx.storage.put(`post:${post.id}`,post);
      return j({ok:true,poll:this.pollSummary(post,s.username)});
    }

    if(url.pathname==="/api/post-pin" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      if(typeof body.pinned!=="boolean")return j({ok:false,error:"حدد التثبيت أو إلغاءه"},400);
      const id=String(body.postId||"");
      const post=await this.ctx.storage.get(`post:${id}`);
      if(!post)return j({ok:false,error:"المنشور غير موجود"},404);
      if(post.author!==s.username)return j({ok:false,error:"لا يمكنك تثبيت منشور شخص آخر"},403);
      if(post.archived)return j({ok:false,error:"لا يمكن تثبيت منشور مؤرشف"},400);
      // منشور مثبت واحد لكل مؤلف؛ التثبيت الجديد يستبدل القديم.
      if(body.pinned)await this.ctx.storage.put(`pinnedPost:${s.username}`,id);
      else await this.clearPinnedIf(s.username,id);
      return j({ok:true,postId:id,pinned:body.pinned});
    }

    if(url.pathname==="/api/user-mute" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      if(typeof body.muted!=="boolean")return j({ok:false,error:"حدد الكتم أو إلغاءه"},400);
      const target=String(body.username||"").trim().toLowerCase();
      if(!target || target===s.username)return j({ok:false,error:"لا يمكنك كتم حسابك"},400);
      if(!await this.user(target))return j({ok:false,error:"المستخدم غير موجود"},404);
      const list=await this.mutedUsers(s.username);
      let next;
      if(body.muted){
        if(!list.includes(target) && list.length>=500)return j({ok:false,error:"وصلت إلى حد الكتم الأقصى (500 حساب)"},400);
        next=[...new Set([...list,target])];
      }else next=list.filter(name=>name!==target);
      await this.ctx.storage.put(`muted:${s.username}`,next);
      return j({ok:true,username:target,muted:body.muted});
    }

    if(url.pathname==="/api/muted-users" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token")||"");
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      return j({ok:true,muted:await this.mutedUsers(s.username)});
    }

    if(url.pathname==="/api/posts" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token")||"");
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const ids=await this.ctx.storage.get("postIds")||[];
      const posts=[];
      const paged=url.searchParams.get("page")==="1";
      const author=String(url.searchParams.get("author")||"").trim().toLowerCase();
      if(author && !/^[a-z0-9_.-]{1,64}$/.test(author))return j({ok:false,error:"المستخدم غير صالح"},400);
      const requestedLimit=Number(url.searchParams.get("limit")||0);
      const limit=paged?Math.max(1,Math.min(20,Math.floor(requestedLimit)||10)):
        Number.isFinite(requestedLimit)&&requestedLimit>0?Math.min(50,Math.floor(requestedLimit)):ids.length;
      const ordered=[...ids].reverse();
      const before=String(url.searchParams.get("before")||"");
      const stamp=paged?[...new Uint8Array(await crypto.subtle.digest("SHA-256",encoder.encode(JSON.stringify(ids))))].map(v=>v.toString(16).padStart(2,"0")).join("").slice(0,16):"";
      const marker=before.match(/^([a-f0-9]{16})\.(\d{1,6})$/);
      if(paged && before && (!marker || marker[1]!==stamp || Number(marker[2])>ordered.length))return j({ok:false,error:"تغيرت قائمة المنشورات. حدّث الصفحة ثم تابع."},409);
      const offset=before?Number(marker?.[2]||0):0;
      const candidates=paged?ordered.slice(offset,offset+80):ordered.slice(0,limit);
      const saved=await this.ctx.storage.get(`saved:${s.username}`)||[];
      // الكتم يستبعد المكتومين من الموجز العام فقط؛ بروفايلهم الصريح (author=) يبقى متاحًا.
      const muted=author?[]:await this.mutedUsers(s.username);
      const formatPost=async raw=>{
        const p=await this.visiblePost(raw,s.username);if(!p)return null;
        const reactionCounts={};
        const reactions=p.reactions||{};
        for(const key of ["like","love","haha","wow","sad","angry","dislike"]){
          reactionCounts[key]=Array.isArray(reactions[key])?reactions[key].length:0;
        }
        const person=await this.publicUser(p.author);
        const authorInfo=paged && person?{username:person.username,fullName:person.fullName,displayName:person.displayName,avatar:person.avatar}:person;
        return {
          ...p,
          authorInfo,
          likeCount:(p.likes||[]).length,
          reactionCount:postReactionMembers(p).size,
          commentCount:(p.comments||[]).length,
          likedByMe:(p.likes||[]).includes(s.username),
          reactionCounts,
          myReaction:postReactionMembers(p).get(s.username)||"",
          savedByMe:saved.includes(p.id),
          sharedPost:p.sharedPost||null
        };
      };
      // المثبت يظهر أولًا في الصفحة الأولى من بروفايل صاحبه حتى لو كان أقدم من نافذة
      // المرشحين، ويُضاف فوق حد الصفحة (limit+1 كحد أقصى) حتى لا ينكسر مؤشر التصفح
      // ولا يُتخطى أي منشور. لا يتكرر إن ظهر أيضًا ضمن المرشحين.
      let pinnedId="";
      if(author){
        pinnedId=await this.ctx.storage.get(`pinnedPost:${author}`)||"";
        if(pinnedId && offset===0){
          const raw=await this.ctx.storage.get(`post:${pinnedId}`);
          const entry=raw && raw.author===author && raw.archived!==true?await formatPost(raw):null;
          if(entry)posts.push(entry);else pinnedId="";
        }
      }
      const pinnedCount=posts.length;
      let scanned=0;
      for(const id of candidates){
        scanned++;
        if(id===pinnedId)continue;
        const raw=await this.ctx.storage.get(`post:${id}`);
        if(!raw || raw.archived===true || (author && raw.author!==author) || muted.includes(raw.author))continue;
        const entry=await formatPost(raw);if(!entry)continue;
        posts.push(entry);
        if(paged && posts.length-pinnedCount>=limit)break;
      }

      const nextCursor=paged && offset+scanned<ordered.length?`${stamp}.${offset+scanned}`:null;
      return j({ok:true,posts,...(paged?{paged:true,nextCursor}:{} )});
    }

    if(url.pathname==="/api/post-interactions" && request.method==="GET"){
      const session=await this.session(url.searchParams.get("token")||"");
      if(!session)return j({ok:false,error:"الجلسة منتهية"},401);
      const id=String(url.searchParams.get("postId")||"");
      const raw=await this.ctx.storage.get(`post:${id}`);
      const post=raw&&!raw.archived?await this.visiblePost(raw,session.username):null;
      if(!post)return j({ok:false,error:"المنشور غير متاح"},404);
      const kind=url.searchParams.get("kind")||"reactions";
      if(!["reactions","comments"].includes(kind))return j({ok:false,error:"نوع القائمة غير صحيح"},400);
      const requestedOffset=Number(url.searchParams.get("offset")||0),requestedLimit=Number(url.searchParams.get("limit")||30);
      const offset=Number.isFinite(requestedOffset)?Math.max(0,Math.floor(requestedOffset)):0;
      const limit=Number.isFinite(requestedLimit)?Math.max(1,Math.min(50,Math.floor(requestedLimit))):30;
      const members=postReactionMembers(post);
      const person=username=>this.interactionPerson(username);
      const result={ok:true,postId:id,kind,reactionCount:members.size,commentCount:post.comments.length,myReaction:members.get(session.username)||""};
      if(kind==="reactions"){
        const list=[...members],people=[];
        for(const [username,reaction] of list.slice(offset,offset+limit)){
          const u=await person(username);if(u)people.push({...u,reaction});
        }
        return j({...result,people,total:list.length,nextOffset:offset+limit<list.length?offset+limit:null});
      }
      const list=[...post.comments].reverse(),comments=[];
      for(const comment of list.slice(offset,offset+limit)){
        const replies=[];
        for(const reply of (comment.replies||[]).slice(-30))replies.push({...reply,authorInfo:await person(reply.author)});
        comments.push({...comment,authorInfo:await person(comment.author),replies});
      }
      return j({...result,comments,total:list.length,nextOffset:offset+limit<list.length?offset+limit:null});
    }

    if(url.pathname==="/api/post-like" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const post=await this.ctx.storage.get(`post:${body.postId}`);
      if(!post)return j({ok:false,error:"المنشور غير موجود"},404);
      if(post.archived || !await this.canSeeContent(s.username,post.author))return j({ok:false,error:"المنشور غير متاح"},403);

      const wasLike=postReactionMembers(post).get(s.username)==="like";
      post.likes=(post.likes||[]).filter(name=>name!==s.username);
      for(const kind of Object.keys(post.reactions||{}))if(Array.isArray(post.reactions[kind]))post.reactions[kind]=post.reactions[kind].filter(name=>name!==s.username);
      let liked=false;

      if(!wasLike){
        post.likes.push(s.username);
        liked=true;

        if(post.author!==s.username){
          const list=await this.ctx.storage.get(`notifications:${post.author}`)||[];
          list.push({
            id:crypto.randomUUID(),
            type:"like",
            from:s.username,
            postId:post.id,
            createdAt:Date.now(),
            read:false
          });
          await this.ctx.storage.put(`notifications:${post.author}`,list.slice(-200));
        this.scheduleUserPush(post.author,{type:"like",from:s.username,
          eventId:list[list.length-1].id,
          createdAt:list[list.length-1].createdAt});
        }
      }

      await this.ctx.storage.put(`post:${post.id}`,post);
      return j({ok:true,liked,likeCount:post.likes.length});
    }

    if(url.pathname==="/api/post-comment" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const post=await this.ctx.storage.get(`post:${body.postId}`);
      if(!post)return j({ok:false,error:"المنشور غير موجود"},404);
      if(post.archived || !await this.canSeeContent(s.username,post.author))return j({ok:false,error:"المنشور غير متاح"},403);

      const text=String(body.text||"").trim().slice(0,1000);
      if(!text)return j({ok:false,error:"اكتب تعليقًا"},400);

      const comment={
        id:crypto.randomUUID(),
        author:s.username,
        text,
        createdAt:Date.now()
      };

      post.comments=post.comments||[];
      post.comments.push(comment);
      await this.ctx.storage.put(`post:${post.id}`,post);

      if(post.author!==s.username){
        const list=await this.ctx.storage.get(`notifications:${post.author}`)||[];
        list.push({
          id:crypto.randomUUID(),
          type:"comment",
          from:s.username,
          postId:post.id,
          text,
          createdAt:Date.now(),
          read:false
        });
        await this.ctx.storage.put(`notifications:${post.author}`,list.slice(-200));
        this.scheduleUserPush(post.author,{type:"comment",from:s.username,
          eventId:list[list.length-1].id,
          createdAt:list[list.length-1].createdAt});
      }

      return j({ok:true,comment});
    }

    if(url.pathname==="/api/notifications" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token")||"");
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const list=await this.ctx.storage.get(`notifications:${s.username}`)||[];
      const visible=[];
      const nameCache=new Map();
      for(const notification of [...list].reverse()){
        if(notification.type==="new-post"){
          const post=await this.ctx.storage.get(`post:${notification.postId}`);
          if(!post || post.archived || post.author!==notification.from || !await this.canSeeContent(s.username,post.author))continue;
        }
        const sender=notification.from?await this.user(notification.from):null;
        if(sender?.accountHidden && ["like","reaction","comment","comment-reply"].includes(notification.type)){
          if(sender.banned || sender.disabled || await this.isBlockedBetween(s.username,sender.username))continue;
          visible.push({...notification,from:"",fromName:"حساب مخفي",anonymous:true});
          if(visible.length===100)break;
          continue;
        }
        if(!notification.from || await this.canViewProfile(s.username,notification.from)){
          const from=String(notification.from||"").trim().toLowerCase();
          let fromName="";
          if(from){
            if(!nameCache.has(from)){
              const sender=await this.user(from);
              nameCache.set(from, sender?.fullName||sender?.displayName||sender?.username||from);
            }
            fromName=nameCache.get(from);
          }
          visible.push({...notification,fromName});
        }
        if(visible.length===100)break;
      }
      return j({ok:true,notifications:visible});
    }

    if(url.pathname==="/api/notifications/read" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const list=await this.ctx.storage.get(`notifications:${s.username}`)||[];
      for(const n of list)n.read=true;
      await this.ctx.storage.put(`notifications:${s.username}`,list);
      return j({ok:true});
    }

    if(url.pathname==="/api/notifications/read-one" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const notificationId=String(body.notificationId||"");
      if(!notificationId)return j({ok:false,error:"الإشعار غير صالح"},400);
      const list=await this.ctx.storage.get(`notifications:${s.username}`)||[];
      const item=list.find(n=>n.id===notificationId);
      if(item)item.read=true;
      await this.ctx.storage.put(`notifications:${s.username}`,list);
      return j({ok:true});
    }



    if(url.pathname==="/api/follow" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const target=String(body.username||"").trim().toLowerCase();
      if(!target || target===s.username)return j({ok:false,error:"مستخدم غير صالح"},400);
      if(!await this.user(target) || !(await this.canViewProfile(s.username,target)))return j({ok:false,error:"المستخدم غير موجود"},404);
      if(await this.isBlockedBetween(s.username,target))return j({ok:false,error:"لا يمكن إرسال طلب صداقة بسبب الحظر"},403);
      if(!await this.canRevealInteraction(s.username,target))return j({ok:false,error:"الحساب المخفي يتابع الأصدقاء فقط"},403);
      const following=await this.ctx.storage.get(`following:${s.username}`)||[];
      const followers=await this.ctx.storage.get(`followers:${target}`)||[];
      const exists=following.includes(target);
      if(exists){
        await this.ctx.storage.put(`following:${s.username}`,following.filter(x=>x!==target));
        await this.ctx.storage.put(`followers:${target}`,followers.filter(x=>x!==s.username));
        return j({ok:true,following:false});
      }
      following.push(target);followers.push(s.username);
      await this.ctx.storage.put(`following:${s.username}`,[...new Set(following)]);
      await this.ctx.storage.put(`followers:${target}`,[...new Set(followers)]);
      const ns=await this.ctx.storage.get(`notifications:${target}`)||[];
      ns.push({id:crypto.randomUUID(),type:"follow",from:s.username,createdAt:Date.now(),read:false});
      await this.ctx.storage.put(`notifications:${target}`,ns.slice(-200));
        this.scheduleUserPush(target,{type:"follow",from:s.username,
          eventId:ns[ns.length-1].id,
          createdAt:ns[ns.length-1].createdAt});
      return j({ok:true,following:true});
    }

    if(url.pathname==="/api/profile-public" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token")||"");
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const username=String(url.searchParams.get("username")||s.username).trim().toLowerCase();
      const u=await this.publicUser(username);
      if(!u || !(await this.canViewProfile(s.username,username)))return j({ok:false,error:"المستخدم غير موجود"},404);

      return j({
        ok:true,
        user:u,
        // أخفِ الصداقات الخاصة عن الأعداد الإجمالية الظاهرة للآخرين.
        friendCount:(await (async()=>{
          const names=await this.friends(username);
          if(username===s.username)return names.length;
          let count=0;
          for(const name of names){const friend=await this.user(name);if(friend && !friend.accountHidden)count++;}
          return count;
        })()),
        friendState:await this.friendState(s.username,username),
        mutedByMe:(await this.mutedUsers(s.username)).includes(username),
        blockedByMe:(await this.blockedUsers(s.username)).includes(username),
        blockRestricted:await this.isBlockedBetween(s.username,username)
      });
    }

    if(url.pathname==="/api/stories" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const text=String(body.text||"").trim().slice(0,500);
      const media=String(body.media||"").slice(0,700000);
      if(!text && !media)return j({ok:false,error:"أضف نصًا أو صورة للحالة"},400);
      const id=crypto.randomUUID();
      const mediaType=body.mediaType==="video"?"video":body.mediaType==="image"?"image":"";
      const story={id,author:s.username,text,media,mediaType,createdAt:Date.now(),expiresAt:Date.now()+86400000};
      await this.ctx.storage.put(`story:${id}`,story);
      const ids=await this.ctx.storage.get("storyIds")||[];ids.push(id);
      await this.ctx.storage.put("storyIds",ids.slice(-500));
      return j({ok:true,story});
    }

    if(url.pathname==="/api/stories" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token")||"");
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const ids=await this.ctx.storage.get("storyIds")||[];const now=Date.now();const stories=[];
      for(const id of ids){
        const st=await this.ctx.storage.get(`story:${id}`);if(!st)continue;
        if(st.expiresAt<=now){await this.ctx.storage.delete(`story:${id}`);continue;}
        if(!await this.canSeeContent(s.username,st.author))continue;
        stories.push({...st,authorInfo:await this.publicUser(st.author)});
      }
      return j({ok:true,stories});
    }


    if(url.pathname==="/api/personal-block" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const target=String(body.username||"").trim().toLowerCase();
      const action=String(body.action||"");
      if(!target || target===s.username)return j({ok:false,error:"لا يمكنك حظر حسابك"},400);
      if(!await this.user(target))return j({ok:false,error:"المستخدم غير موجود"},404);
      if(!["block","unblock"].includes(action))return j({ok:false,error:"إجراء غير صالح"},400);
      await this.setBlock(s.username,target,action==="block");
      return j({ok:true,blocked:action==="block"});
    }

    if(url.pathname==="/api/message-send" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const to=String(body.to||"").trim().toLowerCase();
      if(!to)return j({ok:false,error:"اختر مستخدمًا"},400);
      if(to===s.username)return j({ok:false,error:"لا يمكنك إرسال رسالة لنفسك"},400);
      if(!await this.user(to))return j({ok:false,error:"المستخدم غير موجود"},404);
      if(!await this.canCommunicate(s.username,to))return j({ok:false,error:"المحادثات متاحة للأصدقاء فقط"},403);

      const target=this.findUser(to);
      const mediaRaw=String(body.media||"");
      let callEvent=null;
      if(body.mediaType==="call-signal"){
        let signal;try{signal=JSON.parse(mediaRaw);}catch{}
        callEvent=normalizeCallSignal(signal,s.username,to);
        // An invalid call signal is rejected, never stored or relayed.
        if(!callEvent)return j({ok:false,error:"إشارة مكالمة غير صالحة"},400);
        this.watchSweep();
        if(callEvent.type==="call-request"&&(this.watchMembers.has(s.username)||this.watchMembers.has(to)))return j({ok:false,error:"المستخدم في غرفة مشاهدة؛ حاول لاحقًا"},409);
      }
      if(mediaRaw.length>950000){
        return j({ok:false,error:"حجم المرفق كبير جدًا. اختر صورة أصغر أو دع التطبيق يضغطها تلقائيًا."},413);
      }

      const payload={
        type:"chat",
        id:/^[A-Za-z0-9_-]{8,128}$/.test(String(body.clientId||""))?String(body.clientId):crypto.randomUUID(),
        from:s.username,
        to,
        text:String(body.text||"").slice(0,6000),
        // Stored call-signal media is the normalized signal only.
        media:callEvent?JSON.stringify(callEvent):mediaRaw,
        mediaType:String(body.mediaType||"text"),
        ts:Date.now(),
        read:false,
        deliveredAt:target?Date.now():0
      };

      const key=[s.username,to].sort().join(":");
      const list=await this.ctx.storage.get(`messages:${key}`)||[];
      const existing=list.find(m=>m.id===payload.id);
      if(existing)return j({ok:true,message:existing,delivered:!!target,stored:true,duplicate:true});

      // State signals take effect only when applied (see /api/call-signal).
      // A non-applied state signal is not stored or relayed either, so a
      // forged hangup/accept cannot reach the peer through stored-signal
      // polling. A duplicate request while ringing is stored/relayed as a
      // fallback copy but does not queue, push or log again.
      let result=null;
      if(callEvent&&CALL_STATE_TYPES.has(callEvent.type)){
        result=await this.recordCallEvent(s.username,to,callEvent);
        if(!result.applied&&!result.duplicate){
          return j({ok:true,message:payload,delivered:false,stored:false,applied:false});
        }
      }

      // recordCallEvent may have written the call-event record meanwhile.
      const fresh=callEvent?await this.ctx.storage.get(`messages:${key}`)||[]:list;
      fresh.push(payload);
      await this.ctx.storage.put(`messages:${key}`,fresh.slice(-300));
      if(payload.mediaType!=="call-signal")this.scheduleUserPush(to,{
        type:"chat",from:s.username,eventId:payload.id,createdAt:payload.ts
      });

      if(callEvent&&(!result||result.applied)){
        await this.queuePhoneCallEvent(to,callEvent);
        this.scheduleCallPush(to,callEvent);
      }
      let delivered=!!target;
      if(callEvent){
        delivered=this.sendToUser(to,payload);
        if(delivered)payload.deliveredAt=Date.now();
      }else if(target){
        this.send(target,payload);
      }

      return j({
        ok:true,
        message:payload,
        delivered,
        stored:true,
        ...(result?{applied:result.applied,...(result.duplicate?{duplicate:true}:{})}:{})
      });
    }

    if(url.pathname==="/api/call-media-signals" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token")||"");
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const other=String(url.searchParams.get("with")||"").trim().toLowerCase();
      const callId=String(url.searchParams.get("callId")||"");
      if(!/^[A-Za-z0-9_-]{8,128}$/.test(callId))return j({ok:false,error:"مكالمة غير صالحة"},400);
      if(!await this.canCommunicate(s.username,other))return j({ok:false,error:"المكالمات للأصدقاء فقط"},403);
      const key=[s.username,other].sort().join(":"),messages=await this.ctx.storage.get(`messages:${key}`)||[];
      const signals=[];
      for(const m of messages){
        if(m.mediaType!=="call-signal" || m.from!==other || m.to!==s.username || Date.now()-Number(m.ts||0)>120000)continue;
        try{
          const packet=JSON.parse(m.media);
          if(packet.callId!==callId)continue;
          // Re-normalize on read so signals stored before whitelisting
          // cannot leak client-claimed fields to the peer.
          const clean=normalizeCallSignal(packet,m.from,m.to);
          if(!clean)continue;
          signals.push({...clean,createdAt:m.ts,
            signalId:/^[A-Za-z0-9_-]{8,128}$/.test(String(packet.signalId||""))?String(packet.signalId):String(m.id)});
        }catch{}
      }
      const response=j({ok:true,signals});response.headers.set("cache-control","no-store");return response;
    }

    if(["/api/conversation-delete","/api/message-delete"].includes(url.pathname) && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const other=String(body.with||"").trim().toLowerCase();
      if(!/^[a-z0-9_.-]{1,64}$/.test(other) || other===s.username || !await this.user(other))return j({ok:false,error:"محادثة غير صالحة"},400);
      const key="messages:"+[s.username,other].sort().join(":"), messages=await this.ctx.storage.get(key)||[];
      const viewKey=`chat-view:${s.username}:${other}`, view=await this.ctx.storage.get(viewKey)||{hiddenIds:[]};
      const hidden=new Set(view.hiddenIds||[]), whole=url.pathname==="/api/conversation-delete";
      const scope=whole?"me":String(body.scope||"");
      if(!["me","everyone"].includes(scope))return j({ok:false,error:"خيار حذف غير صالح"},400);
      let removed=[];
      if(whole){
        removed=messages.filter(m=>m.mediaType!=="call-signal" && !m.deletedForEveryone).map(m=>m.id);
        for(const id of removed)hidden.add(id);
        view.hideEmpty=true;
      }else{
        const id=String(body.messageId||"");
        if(!id || id.length>200)return j({ok:false,error:"رسالة غير صالحة"},400);
        const index=messages.findIndex(m=>m.id===id && m.mediaType!=="call-signal" &&
          ((m.from===s.username && m.to===other)||(m.from===other && m.to===s.username)));
        if(index<0)return j({ok:false,error:"الرسالة غير موجودة"},404);
        const m=messages[index];
        if(scope==="everyone"){
          if(m.from!==s.username)return j({ok:false,error:"يمكن للمرسل فقط الحذف لدى الطرفين"},403);
          // احتفظ بعلامة حذف فقط؛ فلا تعيد أحداث المكالمات المتأخرة إنشاء السجل المحذوف.
          messages[index]={id:m.id,from:m.from,to:m.to,ts:m.ts,mediaType:m.mediaType,callId:m.callId,deletedForEveryone:true};
          await this.ctx.storage.put(key,messages);
        }else hidden.add(id);
        removed=[id];
      }
      view.hiddenIds=messages.filter(m=>hidden.has(m.id)).map(m=>m.id);
      await this.ctx.storage.put(viewKey,view);
      const recipients=scope==="everyone"?[s.username,other]:[s.username];
      for(const recipient of recipients){
        const peer=recipient===s.username?other:s.username;
        for(const ws of this.sockets())if(this.meta(ws).user===recipient)
          this.send(ws,{type:"chat-deleted",peer,messageId:whole?"":removed[0],scope});
        for(const id of (whole?[]:removed))this.ctx.waitUntil(this.trackOperation(()=>this.sendDevicePush(recipient,{type:"chat-deleted",to:recipient,messageId:id},"86400s")));
      }
      return j({ok:true,removed});
    }

    // استجابة شبكة واحدة لصندوق الوارد؛ لا ترسل 200 رسالة لكل جهة اتصال.
    // طبّق سياسة الصداقة المتبادلة والحظر نفسها المستخدمة عند فتح المحادثة.
    if(url.pathname==="/api/inbox" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token")||"");
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const raw=String(url.searchParams.get("peers")||"");
      if(raw.length>4000)return j({ok:false,error:"قائمة المحادثات طويلة"},400);
      const peers=[...new Set(raw.split(",").map(v=>v.trim().toLowerCase()).filter(Boolean))];
      if(peers.length>50 || peers.some(v=>!/^[a-z0-9_.-]{1,64}$/.test(v)))return j({ok:false,error:"قائمة المحادثات غير صالحة"},400);
      const summaries=[],hiddenPeers=[];
      for(const peer of peers){
        if(!await this.canCommunicate(s.username,peer))continue;
        const user=await this.publicUser(peer);if(!user)continue;
        const key=[s.username,peer].sort().join(":");
        const messages=await this.ctx.storage.get(`messages:${key}`)||[];
        // اعكس حالة المكالمة المنتهية صلاحيتها في المعاينة من دون اعتبار
        // الرسائل غير المقروءة مستلمة أو كتابة المحادثة كاملةً عند كل تحديث.
        this.finishExpiredCallEvents(messages);
        const visible=await this.visibleChatMessages(messages,s.username,peer);
        const last=visible.findLast(m=>m.mediaType!=="call-signal");
        const view=await this.ctx.storage.get(`chat-view:${s.username}:${peer}`);
        if(!last && view?.hideEmpty){hiddenPeers.push(peer);continue;}
        const lastMessage=last?{id:last.id,from:last.from,to:last.to,text:String(last.text||"").slice(0,160),mediaType:last.mediaType||"",callType:last.callType,callStatus:last.callStatus,ts:last.ts,deliveredAt:last.deliveredAt,readAt:last.readAt}:null;
        summaries.push({user:{username:user.username,displayName:user.displayName,fullName:user.fullName,avatar:user.avatar,isOnline:user.isOnline,lastSeen:user.lastSeen},lastMessage});
      }
      return j({ok:true,summaries,hiddenPeers});
    }

    if(url.pathname==="/api/conversation" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token")||"");
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const other=String(url.searchParams.get("with")||"").trim().toLowerCase();
      if(!await this.canCommunicate(s.username,other))return j({ok:false,error:"المحادثات متاحة للأصدقاء فقط"},403);
      const key=[s.username,other].sort().join(":");
      const messages=await this.ctx.storage.get(`messages:${key}`)||[];

      let changed=this.finishExpiredCallEvents(messages);
      for(const m of messages){
        if(m.to===s.username && !m.deliveredAt){
          m.deliveredAt=Date.now();
          changed=true;
        }
      }

      if(changed){
        await this.ctx.storage.put(`messages:${key}`,messages.slice(-300));
      }

      return j({ok:true,messages:(await this.visibleChatMessages(messages,s.username,other)).slice(-200)});
    }

    
    if(url.pathname==="/api/post-react" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const post=await this.ctx.storage.get(`post:${body.postId}`);
      if(!post)return j({ok:false,error:"المنشور غير موجود"},404);
      if(post.archived || !await this.canSeeContent(s.username,post.author))return j({ok:false,error:"المنشور غير متاح"},403);

      const allowed=["like","love","haha","wow","sad","angry","dislike"];
      const reaction=String(body.reaction||"like");
      if(!allowed.includes(reaction))return j({ok:false,error:"تفاعل غير صالح"},400);

      post.likes=(post.likes||[]).filter(name=>name!==s.username);
      post.reactions=post.reactions||{};
      for(const key of allowed){
        post.reactions[key]=Array.isArray(post.reactions[key])?post.reactions[key]:[];
        post.reactions[key]=post.reactions[key].filter(x=>x!==s.username);
      }

      if(body.remove!==true){
        post.reactions[reaction].push(s.username);
      }

      await this.ctx.storage.put(`post:${post.id}`,post);

      if(post.author!==s.username && body.remove!==true){
        const list=await this.ctx.storage.get(`notifications:${post.author}`)||[];
        list.push({
          id:crypto.randomUUID(),
          type:"reaction",
          reaction,
          from:s.username,
          postId:post.id,
          createdAt:Date.now(),
          read:false
        });
        await this.ctx.storage.put(`notifications:${post.author}`,list.slice(-200));
        this.scheduleUserPush(post.author,{type:"reaction",from:s.username,
          eventId:list[list.length-1].id,
          createdAt:list[list.length-1].createdAt});
      }

      const counts={};
      for(const key of allowed)counts[key]=post.reactions[key].length;
      const visible=await this.visiblePost(post,s.username);
      return j({ok:true,counts,reactionCount:postReactionMembers(visible).size,commentCount:visible.comments.length,myReaction:body.remove===true?"":reaction});
    }

    if(url.pathname==="/api/post-save" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const post=await this.ctx.storage.get(`post:${body.postId}`);
      if(!post)return j({ok:false,error:"المنشور غير موجود"},404);
      if(post.archived || !await this.canSeeContent(s.username,post.author))return j({ok:false,error:"المنشور غير متاح"},403);

      let saved=await this.ctx.storage.get(`saved:${s.username}`)||[];
      const exists=saved.includes(post.id);

      if(exists)saved=saved.filter(x=>x!==post.id);
      else saved.push(post.id);

      await this.ctx.storage.put(`saved:${s.username}`,saved.slice(-300));
      return j({ok:true,saved:!exists});
    }

    if(url.pathname==="/api/saved-posts" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token")||"");
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const ids=await this.ctx.storage.get(`saved:${s.username}`)||[];
      const posts=[];

      for(const id of [...ids].reverse()){
        const p=await this.ctx.storage.get(`post:${id}`);
        if(!p || p.archived || !await this.canSeeContent(s.username,p.author))continue;
        const visible=await this.visiblePost(p,s.username);
        if(visible)posts.push({...visible,authorInfo:await this.publicUser(p.author),savedByMe:true});
      }

      return j({ok:true,posts});
    }

    if(url.pathname==="/api/post-share" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const source=await this.ctx.storage.get(`post:${body.postId}`);
      if(!source)return j({ok:false,error:"المنشور غير موجود"},404);
      if(source.archived || !await this.canSeeContent(s.username,source.author))return j({ok:false,error:"المنشور غير متاح"},403);
      if(!await this.canRevealInteraction(s.username,source.author))return j({ok:false,error:"الحساب المخفي لا يشارك منشور غير صديق"},403);

      const id=crypto.randomUUID();
      const post={
        id,
        author:s.username,
        text:String(body.text||"").trim().slice(0,1000),
        image:"",
        createdAt:Date.now(),
        likes:[],
        comments:[],
        reactions:{},
        sharedPostId:source.id,
        sharedFrom:source.author
      };

      await this.ctx.storage.put(`post:${id}`,post);
      const ids=await this.ctx.storage.get("postIds")||[];
      ids.push(id);
      await this.ctx.storage.put("postIds",ids.slice(-500));
      await this.enqueuePostNotifications(post);

      if(source.author!==s.username){
        const list=await this.ctx.storage.get(`notifications:${source.author}`)||[];
        list.push({
          id:crypto.randomUUID(),
          type:"share",
          from:s.username,
          postId:source.id,
          createdAt:Date.now(),
          read:false
        });
        await this.ctx.storage.put(`notifications:${source.author}`,list.slice(-200));
        this.scheduleUserPush(source.author,{type:"share",from:s.username,
          eventId:list[list.length-1].id,
          createdAt:list[list.length-1].createdAt});
      }

      return j({ok:true,post:await this.visiblePost(post,s.username)});
    }

    if(url.pathname==="/api/comment-reply" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const post=await this.ctx.storage.get(`post:${body.postId}`);
      if(!post)return j({ok:false,error:"المنشور غير موجود"},404);
      if(post.archived || !await this.canSeeContent(s.username,post.author))return j({ok:false,error:"المنشور غير متاح"},403);

      const text=String(body.text||"").trim().slice(0,1000);
      if(!text)return j({ok:false,error:"اكتب ردًا"},400);

      const comment=(post.comments||[]).find(c=>c.id===body.commentId);
      if(!comment)return j({ok:false,error:"التعليق غير موجود"},404);

      comment.replies=comment.replies||[];
      comment.replies.push({
        id:crypto.randomUUID(),
        author:s.username,
        text,
        createdAt:Date.now()
      });

      await this.ctx.storage.put(`post:${post.id}`,post);
      if(comment.author!==s.username && await this.user(comment.author) && !await this.isBlockedBetween(s.username,comment.author)){
        const notification={id:crypto.randomUUID(),type:"comment-reply",from:s.username,
          postId:post.id,commentId:comment.id,createdAt:Date.now(),read:false};
        const list=await this.ctx.storage.get(`notifications:${comment.author}`)||[];
        list.push(notification);
        await this.ctx.storage.put(`notifications:${comment.author}`,list.slice(-200));
        this.scheduleUserPush(comment.author,{type:"comment-reply",from:s.username,
          eventId:notification.id,createdAt:notification.createdAt});
      }
      return j({ok:true});
    }

    if(url.pathname==="/api/explore" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token")||"");
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const blocked=await this.ctx.storage.get(`blocked:${s.username}`)||[];
      const q=String(url.searchParams.get("q")||"").trim().toLowerCase();
      if(!q)return j({ok:true,posts:[]});
      const ids=await this.ctx.storage.get("postIds")||[];
      const posts=[];

      for(const id of ids){
        const raw=await this.ctx.storage.get(`post:${id}`);
        if(!raw || raw.archived || blocked.includes(raw.author))continue;
        const p=await this.visiblePost(raw,s.username);if(!p)continue;
        const authorInfo=await this.publicUser(p.author);
        const haystack=`${p.text||""} ${p.author||""} ${authorInfo?.fullName||authorInfo?.displayName||""}`.toLowerCase();
        if(!haystack.includes(q))continue;

        const reactions=p.reactions||{};
        const reactionCount=Object.values(reactions).reduce((n,a)=>n+(Array.isArray(a)?a.length:0),0);
        const score=reactionCount+(p.comments||[]).length*2+(p.likes||[]).length;

        posts.push({
          ...p,
          authorInfo:await this.publicUser(p.author),
          score
        });
      }

      posts.sort((a,b)=>b.score-a.score || b.createdAt-a.createdAt);
      return j({ok:true,posts:posts.slice(0,60)});
    }

    if(url.pathname==="/api/block-user" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const target=String(body.username||"").trim().toLowerCase();
      if(!target || target===s.username)return j({ok:false,error:"مستخدم غير صالح"},400);

      if(!await this.user(target))return j({ok:false,error:"المستخدم غير موجود"},404);
      const exists=(await this.blockedUsers(s.username)).includes(target);
      await this.setBlock(s.username,target,!exists);
      return j({ok:true,blocked:!exists});
    }

    if(url.pathname==="/api/legal-consent" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      if(body.version!=="2026-10-20" || typeof body.accepted!=="boolean")return j({ok:false,error:"إصدار الموافقة غير صحيح"},400);
      const key=`legal-consent:${s.username}`,old=await this.ctx.storage.get(key);
      if(old?.version!==body.version || old?.accepted!==body.accepted)
        await this.ctx.storage.put(key,{version:body.version,accepted:body.accepted,updatedAt:Date.now()});
      return j({ok:true});
    }

    if(url.pathname==="/api/account-deletion-request"){
      const s=await this.session(String(request.method==="GET"?url.searchParams.get("token")||"":body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const key=`deletion-request:${s.username}`;
      if(request.method==="GET")return j({ok:true,request:await this.ctx.storage.get(key)||null});
      if(request.method!=="POST")return j({ok:false,error:"طريقة غير مسموحة"},405);
      if(body.username && body.username!==s.username)return j({ok:false,error:"يمكن طلب حذف حسابك فقط"},403);
      if(body.action==="cancel"){
        const previous=await this.ctx.storage.get(key);
        if(previous?.status==="pending")await this.ctx.storage.put(key,{...previous,status:"cancelled",updatedAt:Date.now()});
        return j({ok:true,cancelled:true});
      }
      if(body.confirmation!==s.username)return j({ok:false,error:"اكتب اسم المستخدم لتأكيد طلب الحذف"},400);
      const previous=await this.ctx.storage.get(key);
      const record=previous?.status==="pending"?previous:{id:crypto.randomUUID(),username:s.username,
        status:"pending",requestedAt:Date.now(),reason:String(body.reason||"").trim().slice(0,500)};
      await this.ctx.storage.put(key,record);
      return j({ok:true,request:record,deleted:false});
    }

    if(url.pathname==="/api/admin/deletion-requests" && request.method==="GET"){
      const auth=await this.requireAdmin(url.searchParams.get("token")||"");if(auth.error)return auth.error;
      const records=await this.allRecords("deletion-request:");
      return j({ok:true,requests:records.filter(r=>r.status==="pending").sort((a,b)=>a.requestedAt-b.requestedAt)});
    }

    if(url.pathname==="/api/report" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const targetType=String(body.targetType||"post"),targetId=String(body.targetId||"").trim(),reason=String(body.reason||"").trim();
      if(!['post','user'].includes(targetType) || !targetId || reason.length<3 || reason.length>500)
        return j({ok:false,error:"حدد المحتوى وسبب البلاغ من 3 إلى 500 حرف"},400);
      let targetUsername=targetId;
      if(targetType==='post'){
        const target=await this.ctx.storage.get(`post:${targetId}`);
        if(!target || target.archived || !await this.canSeeContent(s.username,target.author))return j({ok:false,error:"المحتوى غير متاح"},404);
        targetUsername=target.author;
      }else if(!await this.canViewProfile(s.username,targetId))return j({ok:false,error:"الحساب غير متاح"},404);
      if(targetUsername===s.username)return j({ok:false,error:"لا يمكنك الإبلاغ عن نفسك"},400);
      const reports=await this.ctx.storage.get("reports")||[];
      if(reports.some(r=>!r.resolved && r.reporter===s.username && r.targetType===targetType && r.targetId===targetId))
        return j({ok:true,alreadyReported:true});
      const rateKey=`report-rate:${s.username}`,rate=await this.ctx.storage.get(rateKey)||{start:Date.now(),count:0};
      if(Date.now()-rate.start>=600000){rate.start=Date.now();rate.count=0;}
      if(rate.count>=5)return j({ok:false,error:"انتظر قليلًا قبل إرسال بلاغ آخر"},429);
      const report={
        id:crypto.randomUUID(),
        reporter:s.username,
        targetType,targetId,targetUsername,reason,
        createdAt:Date.now()
      };

      reports.push(report);
      while(encoder.encode(JSON.stringify(reports)).length>100000){
        const resolved=reports.findIndex(r=>r.resolved);
        if(resolved<0)return j({ok:false,error:"البلاغات الحالية قيد المعالجة؛ تواصل مع الدعم"},503);
        reports.splice(resolved,1);
      }
      await this.ctx.storage.put("reports",reports);
      await this.ctx.storage.put(rateKey,{...rate,count:rate.count+1});
      return j({ok:true,id:report.id});
    }



    if(url.pathname==="/api/me" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token")||"");
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const u=await this.user(s.username);
      if(!u)return j({ok:false,error:"المستخدم غير موجود"},404);
      return j({ok:true,user:{
        username:u.username,
        displayName:u.displayName||u.username,
        fullName:u.fullName||u.displayName||u.username,
        age:u.age??"",
        phone:u.phone||"",
        email:u.email||"",
        gender:u.gender||"",
        country:u.country||"",
        city:u.city||"",education:u.education||"",work:u.work||"",
        createdAt:u.createdAt||null,
        allowFriendRequests:u.allowFriendRequests!==false,
        bio:u.bio||"",
        cover:u.cover||"",
        accountPrivate:!!u.accountPrivate,
        accountHidden:!!u.accountHidden,
        avatar:u.avatar||"",
        role:await this.roleFor(u.username)
      }});
    }

    // تنظيف مقيّد ومحمي؛ لا يمكن لأي واجهة حذف المالك المحدد.
    if(url.pathname==="/api/admin/reset/plan" && request.method==="POST"){
      const auth=await this.requireAdmin(body.token||"");if(auth.error)return auth.error;
      if(!this.ownerEmail())return j({ok:false,error:"اضبط بريد المدير الرئيسي أولًا"},409);
      let previous=await this.ctx.storage.get("owner-reset:plan");
      if(previous && !["accounts","posts"].includes(previous.kind)){await this.ctx.storage.delete("owner-reset:plan");previous=null;this.resetClosing=false;}
      if(previous?.phase==="deleting"){
        if(!["accounts","posts"].includes(previous.kind))return j({ok:false,error:"خطة التصفير القديمة ملغاة لحماية حساب المدير",code:"LEGACY_RESET_DISABLED"},409);
        return j({ok:true,owner:this.ownerUsername(),planId:previous.id,confirmation:previous.confirmation,scope:previous.scope,resuming:true});
      }
      const kind=body.scope||"accounts";
      if(!["accounts","posts"].includes(kind))return j({ok:false,error:"اختر الحسابات أو المنشورات"},400);
      if(kind==="accounts" && !this.env.MEDIA_BUCKET)return j({ok:false,error:"اربط مخزن الوسائط قبل حذف الحسابات"},409);
      const inventory=await this.resetInventory();
      const targets=kind==="accounts"?(await this.allRecords("user:")).map(u=>u.username).filter(n=>n!==this.ownerUsername()):[];
      const targetSet=new Set(targets);
      const postsToDelete=kind==="posts"?inventory.byCategory.post||0:(await this.allRecords("post:")).filter(p=>targetSet.has(p.author)).length;
      const scope={...inventory,kind,accountsToDelete:targets.length,postsToDelete};
      const confirmation=kind==="accounts"?"امسح الحسابات عدا المدير":"امسح كل المنشورات";
      const plan={id:crypto.randomUUID(),owner:this.ownerUsername(),kind,targets,completed:0,cursor:null,phase:"review",expiresAt:Date.now()+600000,scope,confirmation,deletedMedia:0};
      await this.ctx.storage.put("owner-reset:plan",plan);
      return j({ok:true,owner:this.ownerUsername(),planId:plan.id,confirmation,scope,resuming:false});
    }

    if(url.pathname==="/api/admin/reset/execute" && request.method==="POST"){
      const auth=await this.requireAdmin(body.token||"");if(auth.error)return auth.error;
      const plan=await this.ctx.storage.get("owner-reset:plan");
      if(!plan || plan.id!==body.planId || plan.owner!==this.ownerUsername() || !["accounts","posts"].includes(plan.kind))
        return j({ok:false,error:"اعرض نطاق الحذف الجديد أولًا؛ الخطط القديمة ملغاة"},409);
      if(plan.kind==="accounts"){const passwordError=await this.requireAdminPassword(body.adminPassword);if(passwordError)return passwordError;}
      if(body.confirmation!==plan.confirmation)return j({ok:false,error:"اكتب عبارة التأكيد كما ظهرت في التقرير"},400);
      if(plan.phase!=="deleting" && Date.now()>plan.expiresAt)return j({ok:false,error:"انتهت صلاحية التقرير؛ اعرضه من جديد"},409);
      if(this.resetStepBusy || this.accountDeleteBusy)return j({ok:false,error:"دفعة حذف قيد التنفيذ",code:"RESET_BUSY"},409);
      this.resetStepBusy=true;
      try{
        this.resetClosing=true;plan.phase="deleting";
        await this.ctx.storage.put("owner-reset:plan",plan);
        await Promise.allSettled([...this.activeOperations]);
        if(plan.kind==="accounts" && plan.completed<plan.targets.length){
          const target=plan.targets[plan.completed];
          if(target===this.ownerUsername())throw Error("OWNER_PROTECTED");
          const response=await this.deleteAccountStep(auth,{username:target,confirmation:target},true);
          const result=await response.json();
          if(!result.ok)return j(result,response.status);
          if(result.done){plan.completed++;plan.deletedMedia+=result.deletedMedia||0;}
        }else if(plan.kind==="posts"){
          const page=await this.ctx.storage.list({limit:100,...(plan.cursor?{startAfter:plan.cursor}:{})});
          for(const [key,value] of page){
            if(key.startsWith("post:")){await this.ctx.storage.delete(key);plan.completed++;}
            else if(key==="postIds" || key.startsWith("saved:"))await this.ctx.storage.put(key,[]);
            else if(key.startsWith("notifications:"))await this.ctx.storage.put(key,(value||[]).filter(n=>!n.postId));
            else if(key==="reports")await this.ctx.storage.put(key,(value||[]).filter(r=>r.targetType!=="post"));
          }
          plan.cursor=page.size===100?[...page.keys()].at(-1):null;
          plan.postsDone=!plan.cursor;
        }
        const done=plan.kind==="accounts"?plan.completed>=plan.targets.length:plan.postsDone;
        if(done){
          await this.ctx.storage.delete("owner-reset:plan");this.resetClosing=false;
          return j({ok:true,done:true,completed:plan.completed,keptAccounts:[this.ownerUsername()],loggedOut:false});
        }
        await this.ctx.storage.put("owner-reset:plan",plan);
        return j({ok:true,done:false,completed:plan.completed,deletedMedia:plan.deletedMedia});
      }catch{
        return j({ok:false,error:"توقف الحذف مؤقتًا؛ استكمله من لوحة الإدارة",code:"RESET_RETRY_REQUIRED"},503);
      }finally{this.resetStepBusy=false;}
    }

    if(url.pathname==="/api/admin/reset/preview" && request.method==="POST"){
      const auth=await this.requireAdmin(body.token||"");if(auth.error)return auth.error;
      return j({ok:true,dryRun:true,owner:this.ownerUsername(),...await this.resetInventory(),deleted:false});
    }

    if(url.pathname==="/api/admin/reset/export" && request.method==="POST"){
      const auth=await this.requireAdmin(body.token||"");
      if(auth.error)return auth.error;
      const passwordError=await this.requireAdminPassword(body.adminPassword);if(passwordError)return passwordError;
      // يتضمن التصدير بصمات كلمات المرور ورموز الجلسات؛ تعامل معه كسر.
      const limit=Math.max(1,Math.min(30,Number(body.limit)||15));
      const startAfter=String(body.startAfter||"");
      const entries=await this.ctx.storage.list({limit,...(startAfter?{startAfter}:{})});
      const values=[...entries.entries()].map(([key,value])=>({key,value}));
      const next=values.length===limit?values[values.length-1].key:null;
      const response=j({ok:true,entries:values,next,limit});
      response.headers.set("cache-control","no-store");
      return response;
    }

    if(url.pathname==="/api/admin/reset/media-list" && request.method==="POST"){
      const auth=await this.requireAdmin(body.token||"");
      if(auth.error)return auth.error;
      if(!this.env.MEDIA_BUCKET)return j({ok:false,error:"MEDIA_BUCKET_NOT_CONFIGURED"},503);
      const page=await this.env.MEDIA_BUCKET.list({limit:100,
        ...(body.cursor?{cursor:String(body.cursor)}:{})});
      const response=j({ok:true,objects:page.objects.map(o=>({key:o.key,size:o.size,etag:o.etag})),
        next:page.truncated?page.cursor:null});
      response.headers.set("cache-control","no-store");
      return response;
    }

    if(url.pathname==="/api/admin/summary" && request.method==="GET"){
      const auth=await this.requireAdmin(url.searchParams.get("token")||"",true);
      if(auth.error)return auth.error;
      return j({ok:true,role:auth.role,owner:this.ownerUsername(),securityConfigured:!!await this.ctx.storage.get(`admin-security:${this.ownerUsername()}`),...await this.adminStatistics()});
    }

    if(url.pathname==="/api/admin/users" && request.method==="GET"){
      const auth=await this.requireAdmin(url.searchParams.get("token")||"",true);if(auth.error)return auth.error;
      const query=String(url.searchParams.get("q")||"").trim().toLowerCase();
      const list=[];
      for(const u of await this.allRecords("user:")){
        if(query && !`${u.username} ${u.displayName||""} ${u.fullName||""}`.toLowerCase().includes(query))continue;
        list.push({username:u.username,displayName:u.displayName||u.fullName||u.username,avatar:u.avatar||"",banned:!!u.banned,disabled:!!u.disabled,role:await this.roleFor(u.username),createdAt:u.createdAt||0});
      }
      list.sort((a,b)=>b.createdAt-a.createdAt || a.username.localeCompare(b.username));
      const offset=Math.max(0,Number(url.searchParams.get("offset"))||0);
      const limit=Math.max(1,Math.min(100,Number(url.searchParams.get("limit"))||100));
      return j({ok:true,users:list.slice(offset,offset+limit),total:list.length,nextOffset:offset+limit<list.length?offset+limit:null});
    }

    if(url.pathname==="/api/admin/users/delete" && request.method==="POST"){
      const auth=await this.requireAdmin(body.token||"");if(auth.error)return auth.error;
      const passwordError=await this.requireAdminPassword(body.adminPassword);if(passwordError)return passwordError;
      return this.deleteAccountStep(auth,body);
    }

    if(url.pathname==="/api/admin/reports" && request.method==="GET"){
      const auth=await this.requireAdmin(url.searchParams.get("token")||"",true);
      if(auth.error)return auth.error;
      const reports=await this.ctx.storage.get("reports")||[];
      return j({ok:true,reports:[...reports].reverse().slice(0,500)});
    }

    if(url.pathname==="/api/admin/posts" && request.method==="GET"){
      const auth=await this.requireAdmin(url.searchParams.get("token")||"",true);
      if(auth.error)return auth.error;
      const query=String(url.searchParams.get("q")||"").trim().toLowerCase();
      const posts=(await this.allRecords("post:")).filter(p=>!query || `${p.id} ${p.author} ${p.text||""}`.toLowerCase().includes(query))
        .sort((a,b)=>(b.createdAt||0)-(a.createdAt||0)).slice(0,200)
        .map(p=>({id:p.id,author:p.author,text:String(p.text||""),createdAt:p.createdAt||0,hasImage:!!p.image}));
      return j({ok:true,posts});
    }

    if(url.pathname==="/api/admin/action" && request.method==="POST"){
      const auth=await this.requireAdmin(body.token||"",true);
      if(auth.error)return auth.error;
      const action=String(body.action||"");
      const target=String(body.username||"").trim().toLowerCase();
      const owner=this.ownerUsername();

      const sensitive=["delete_post","update_post","update_user","make_moderator","remove_moderator"].includes(action);
      if(sensitive){
        if(auth.role!=="super_admin")return j({ok:false,error:"الحذف وتعديل البيانات والصلاحيات للمدير الرئيسي فقط"},403);
      }
      if(action==="update_post"){
        const id=String(body.postId||""),post=await this.ctx.storage.get(`post:${id}`);
        if(!post)return j({ok:false,error:"المنشور غير موجود"},404);
        if(typeof body.text!=="string" || body.text.length>50000)return j({ok:false,error:"نص المنشور غير صالح"},400);
        post.text=body.text;post.updatedAt=Date.now();post.editedBy=auth.session.username;
        await this.ctx.storage.put(`post:${id}`,post);return j({ok:true});
      }
      if(action==="update_user"){
        const user=await this.user(target);if(!user)return j({ok:false,error:"المستخدم غير موجود"},404);
        if(typeof body.displayName!=="string" || body.displayName.trim().length<2 || body.displayName.length>60)return j({ok:false,error:"الاسم من حرفين إلى 60 حرفًا"},400);
        user.displayName=body.displayName.trim();user.fullName=user.displayName;
        await this.ctx.storage.put(`user:${target}`,user);return j({ok:true});
      }
      if(["ban","unban","suspend","activate","make_moderator","remove_moderator"].includes(action)){
        let u=await this.user(target);
        if(!target || !u)return j({ok:false,error:"المستخدم غير موجود"},404);
        if(target===owner)return j({ok:false,error:"لا يمكن إيقاف حساب المدير الرئيسي"},403);
        if(["make_moderator","remove_moderator"].includes(action)){
          const moderators=await this.ctx.storage.get("admin-moderators:v2")||[];
          await this.ctx.storage.put("admin-moderators:v2",action==="make_moderator"?[...new Set([...moderators,target])]:moderators.filter(n=>n!==target));
          return j({ok:true});
        }
        if(auth.role==="moderator" && await this.roleFor(target)==="moderator")return j({ok:false,error:"لا يمكن للمشرف إيقاف مشرف آخر"},403);
        if(this.accountStatusBusy.has(target))return j({ok:false,error:"جاري تحديث هذا الحساب؛ حاول بعد قليل"},409);
        this.accountStatusBusy.add(target);
        try{
        u=await this.user(target);
        u.banned=action==="ban";u.disabled=action==="suspend";
        u.bannedAt=u.banned?Date.now():0;u.bannedBy=u.banned?auth.session.username:"";
        u.disabledAt=u.disabled?Date.now():0;u.disabledBy=u.disabled?auth.session.username:"";
        // تتطلب إعادة التنشيط تسجيل دخول جديدًا؛ فلا تُعِد الجلسات القديمة إلى العمل.
        u.authVersion=Number(u.authVersion||0)+1;
        u.moderationVersion=Number(u.moderationVersion||0)+1;
        // لا يمكن حفظ الملف الشخصي أثناء التنفيذ إلغاء هذه الحالة المستقلة باستخدام حقول قديمة.
        await this.ctx.storage.put(`account-state:${target}`,{banned:u.banned,disabled:u.disabled,version:u.moderationVersion,changedAt:Date.now()});
        await this.ctx.storage.put(`user:${target}`,u);
        if(u.banned || u.disabled)this.disconnectAccount(target);
        return j({ok:true,status:u.banned?"banned":u.disabled?"disabled":"active"});
        }finally{this.accountStatusBusy.delete(target);}
      }

      if(action==="delete_post"){
        const id=String(body.postId||"");
        if(!id)return j({ok:false,error:"المنشور غير محدد"},400);
        await this.ctx.storage.delete(`post:${id}`);
        const ids=await this.ctx.storage.get("postIds")||[];
        await this.ctx.storage.put("postIds",ids.filter(x=>x!==id));
        return j({ok:true});
      }

      if(action==="resolve_report"){
        const id=String(body.reportId||"");
        const reports=await this.ctx.storage.get("reports")||[];
        const r=reports.find(x=>x.id===id); if(r){r.resolved=true;r.resolvedAt=Date.now();r.resolvedBy=auth.session.username;}
        await this.ctx.storage.put("reports",reports);
        return j({ok:true});
      }

      return j({ok:false,error:"إجراء إداري غير صالح"},400);
    }

    if(url.pathname==="/api/friend-request" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const target=String(body.username||"").trim().toLowerCase();
      if(!target || target===s.username)return j({ok:false,error:"مستخدم غير صالح"},400);
      const targetUser=await this.user(target);
      if(!targetUser || (targetUser.accountHidden && !(await this.canViewProfile(s.username,target))))return j({ok:false,error:"المستخدم غير موجود"},404);
      if(await this.isBlockedBetween(s.username,target))return j({ok:false,error:"لا يمكن طلب الصداقة بسبب الحظر"},403);
      if(targetUser.accountHidden)return j({ok:false,error:"هذا الحساب لا يستقبل طلبات صداقة جديدة"},403);
      if(targetUser.allowFriendRequests===false)return j({ok:false,error:"هذا المستخدم لا يستقبل طلبات صداقة"},403);

      const state=await this.friendState(s.username,target);
      if(state==="friends")return j({ok:false,error:"أنتما أصدقاء بالفعل"},409);
      if(state==="outgoing")return j({ok:false,error:"طلب الصداقة مرسل بالفعل"},409);
      if(state==="incoming")return j({ok:false,error:"هذا المستخدم أرسل لك طلبًا بالفعل"},409);

      const now=Date.now();
      const outgoing=await this.outgoingFriendRequests(s.username);
      const incoming=await this.incomingFriendRequests(target);
      outgoing.push({to:target,createdAt:now});
      incoming.push({from:s.username,createdAt:now});
      await this.ctx.storage.put(`friendOutgoing:${s.username}`,outgoing.slice(-300));
      await this.ctx.storage.put(`friendIncoming:${target}`,incoming.slice(-300));

      const ns=await this.ctx.storage.get(`notifications:${target}`)||[];
      ns.push({id:crypto.randomUUID(),type:"friend-request",from:s.username,createdAt:now,read:false});
      await this.ctx.storage.put(`notifications:${target}`,ns.slice(-300));
        this.scheduleUserPush(target,{type:"friend-request",from:s.username,
          eventId:ns[ns.length-1].id,
          createdAt:ns[ns.length-1].createdAt});

      const targetWs=this.findUser(target);
      if(targetWs){
        this.send(targetWs,{
          type:"friend-request",
          from:s.username,
          user:await this.publicUser(s.username),
          createdAt:now
        });
      }

      return j({ok:true,state:"outgoing"});
    }

    if(url.pathname==="/api/friend-action" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const other=String(body.username||"").trim().toLowerCase();
      const action=String(body.action||"");
      if(await this.isBlockedBetween(s.username,other))return j({ok:false,error:"لا يمكن تنفيذ طلب الصداقة بسبب الحظر"},403);

      let myIn=await this.incomingFriendRequests(s.username);
      let myOut=await this.outgoingFriendRequests(s.username);
      let otherIn=await this.incomingFriendRequests(other);
      let otherOut=await this.outgoingFriendRequests(other);

      if(action==="accept"){
        if(!myIn.some(r=>r.from===other))return j({ok:false,error:"طلب الصداقة غير موجود"},404);
        myIn=myIn.filter(r=>r.from!==other);
        otherOut=otherOut.filter(r=>r.to!==s.username);
        const a=await this.friends(s.username), b=await this.friends(other);
        if(!a.includes(other))a.push(other);
        if(!b.includes(s.username))b.push(s.username);
        await this.ctx.storage.put(`friends:${s.username}`,a);
        await this.ctx.storage.put(`friends:${other}`,b);
        const acceptedAt=Date.now();
        const ns=await this.ctx.storage.get(`notifications:${other}`)||[];
        ns.push({id:crypto.randomUUID(),type:"friend-accepted",from:s.username,createdAt:acceptedAt,read:false});
        await this.ctx.storage.put(`notifications:${other}`,ns.slice(-300));
        this.scheduleUserPush(other,{type:"friend-accepted",from:s.username,
          eventId:ns[ns.length-1].id,
          createdAt:ns[ns.length-1].createdAt});

        const otherWs=this.findUser(other);
        if(otherWs){
          this.send(otherWs,{
            type:"friend-accepted",
            from:s.username,
            user:await this.publicUser(s.username),
            createdAt:acceptedAt
          });
        }

        const meWs=this.findUser(s.username);
        if(meWs){
          this.send(meWs,{
            type:"friends-changed",
            with:other,
            action:"accept"
          });
        }
      }else if(action==="decline"){
        myIn=myIn.filter(r=>r.from!==other);
        otherOut=otherOut.filter(r=>r.to!==s.username);
      }else if(action==="cancel"){
        myOut=myOut.filter(r=>r.to!==other);
        otherIn=otherIn.filter(r=>r.from!==s.username);
      }else if(action==="remove"){
        await this.ctx.storage.put(`friends:${s.username}`,(await this.friends(s.username)).filter(x=>x!==other));
        await this.ctx.storage.put(`friends:${other}`,(await this.friends(other)).filter(x=>x!==s.username));
      }else{
        return j({ok:false,error:"إجراء غير صالح"},400);
      }

      await this.ctx.storage.put(`friendIncoming:${s.username}`,myIn);
      await this.ctx.storage.put(`friendOutgoing:${s.username}`,myOut);
      await this.ctx.storage.put(`friendIncoming:${other}`,otherIn);
      await this.ctx.storage.put(`friendOutgoing:${other}`,otherOut);

      if(action!=="accept"){
        const otherWs=this.findUser(other);
        if(otherWs){
          this.send(otherWs,{
            type:"friends-changed",
            with:s.username,
            action
          });
        }
      }

      return j({ok:true,state:await this.friendState(s.username,other)});
    }

    if(url.pathname==="/api/friend-requests" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token")||"");
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const requests=[];
      for(const r of [...await this.incomingFriendRequests(s.username)].reverse()){
        const u=await this.publicUser(r.from);
        if(u)requests.push({...r,user:u});
      }
      return j({ok:true,requests});
    }

    if(url.pathname==="/api/friends" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token")||"");
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const username=String(url.searchParams.get("username")||s.username).trim().toLowerCase();
      if(await this.isBlockedBetween(s.username,username))return j({ok:false,error:"قائمة الأصدقاء غير متاحة"},403);
      if(!await this.user(username) || !(await this.canViewProfile(s.username,username)))return j({ok:false,error:"المستخدم غير موجود"},404);
      const result=[];
      for(const name of await this.friends(username)){
        if(await this.isBlockedBetween(username,name))continue;
        const u=await this.publicUser(name);
        // قد تكون جهة الاتصال معروفة مباشرةً، لكن لا تُكشف في قائمة شخص آخر.
        if(u && (username===s.username || !u.accountHidden))result.push(u);
      }
      return j({ok:true,friends:result});
    }

    return j({ok:false,error:"Not found"},404);
  }

  async fetch(request){
    if(new URL(request.url).pathname.startsWith("/api/"))return this.api(request);
    if(await this.resetActive())return new Response("Application reset in progress",{status:503});
    return this.trackOperation(()=>this.socketFetch(request));
  }

  async socketFetch(request){
    const url=new URL(request.url);

    if(url.pathname.startsWith("/api/")){
      return this.api(request);
    }

    if(url.pathname!=="/ws"){
      return new Response("Not found",{status:404});
    }

    if((request.headers.get("Upgrade")||"").toLowerCase()!=="websocket"){
      return new Response("WebSocket only",{status:426});
    }

    const token=url.searchParams.get("token")||bearerToken(request);
    const s=await this.session(token);
    if(!s)return new Response("Unauthorized",{status:401});

    const pair=new WebSocketPair();
    const [client,server]=Object.values(pair);

    this.ctx.acceptWebSocket(server);
    this.setMeta(server,{user:s.username,token});
    await this.ctx.storage.put(`lastSeen:${s.username}`,Date.now());

    queueMicrotask(async()=>{
      if(await this.resetActive())return;
      this.send(server,{type:"joined",user:{...await this.publicUser(s.username),role:await this.roleFor(s.username)}});
      await this.trackOperation(async()=>{
        await this.deliverPendingMessages(s.username,server);
        await this.broadcastUsers();
      });
    });

    return new Response(null,{status:101,webSocket:client});
  }


  async visibleChatMessages(messages,viewer,other){
    const view=await this.ctx.storage.get(`chat-view:${viewer}:${other}`);
    const hidden=new Set(view?.hiddenIds||[]);
    return messages.filter(m=>!m.deletedForEveryone && (m.mediaType==="call-signal" || !hidden.has(m.id)));
  }

  async deliverPendingMessages(username, ws){
    try{
      const entries=await this.ctx.storage.list({prefix:"messages:"});

      for(const [key,listValue] of entries){
        if(!Array.isArray(listValue))continue;

        let changed=false;

        for(const m of listValue){
          if(m.to!==username || m.read || m.deliveredAt || m.deletedForEveryone)continue;
          if(!(await this.visibleChatMessages([m],username,m.from)).length)continue;
          if(!await this.canCommunicate(m.from,username))continue;

          if(this.send(ws,{...m,type:"chat",offlineDelivery:true})){
            m.deliveredAt=Date.now();
            changed=true;

            const sender=this.findUser(m.from);
            if(sender){
              this.send(sender,{
                type:"delivered",
                messageId:m.id,
                by:username,
                deliveredAt:m.deliveredAt
              });
            }
          }
        }

        if(changed){
          await this.ctx.storage.put(key,listValue.slice(-300));
        }
      }
    }catch(err){
      console.warn("deliverPendingMessages failed",err);
    }
  }

  async broadcastUsers(){
    const users=[];
    for(const ws of this.sockets()){
      const username=this.meta(ws).user;
      if(!username)continue;
      const pu=await this.publicUser(username);
      if(pu && !users.some(x=>x.username===pu.username))users.push(pu);
    }

    for(const ws of this.sockets()){
      const viewer=this.meta(ws).user;
      this.send(ws,{type:"users",users:users.filter(u=>!u.accountHidden || u.username===viewer)});
    }
  }

  // ملخص موحد واحد لكل مكالمة داخل المحادثة الخاصة الحالية، لا
  // رسائل إشارات متكررة. تشترك نسختا HTTP وWebSocket في معرّف المكالمة.
  // Applies a state signal to the call record and reports whether it took
  // effect: {applied,record,duplicate?}. Direction, state and age are
  // enforced here so callers can gate queue/push/log/relay on `applied`:
  // - call-accept/call-reject only from record.to to record.from, only
  //   while ringing and within 55s of the request;
  // - hangup only from one of the two parties, only before a terminal state;
  // - a repeated call-request in the same direction while ringing is a
  //   duplicate (no change); after a terminal state, while answered, or in
  //   the opposite direction it is not applied.
  // Media signals and call-ringing are not enforced here.
  async recordCallEvent(from,to,event){
    const id=String(event.callId||'').trim();
    if(!/^[A-Za-z0-9_-]{8,128}$/.test(id))return {applied:false,record:null};
    const type=String(event.type||'');
    if(!CALL_STATE_TYPES.has(type))return {applied:false,record:null};
    const key=[from,to].sort().join(':');
    const storageKey='messages:'+key;
    const messages=await this.ctx.storage.get(storageKey)||[];
    let record=messages.find(m=>m.mediaType==='call-event' && m.callId===id);
    if(record?.deletedForEveryone)return {applied:false,record};
    const now=Date.now();
    // Lazy expiry: a ringing call older than 55s is missed before judging.
    let changed=false;
    if(record&&record.callStatus==='ringing'&&now-Number(record.ts||0)>55000){
      record.callStatus='missed';changed=true;
    }
    const finish=async result=>{
      if(changed)await this.ctx.storage.put(storageKey,messages.slice(-300));
      return result;
    };
    if(!record){
      // لا يكفي الرد أو الإنهاء وحده لإثبات هوية المتصل أو المتلقي.
      if(type!=='call-request')return finish({applied:false,record:null});
      record={type:'chat',id:'call:'+id,from,to,mediaType:'call-event',
        media:'',text:'',callId:id,callType:event.callType==='video'?'video':'audio',
        callStatus:'ringing',ts:now,read:false,deliveredAt:0};
      messages.push(record);changed=true;
      return finish({applied:true,record});
    }
    if(type==='call-request'){
      if(from===record.from&&to===record.to&&record.callStatus==='ringing')
        return finish({applied:false,duplicate:true,record});
      return finish({applied:false,record});
    }
    if(type==='call-accept'||type==='call-reject'){
      if(from!==record.to||to!==record.from)return finish({applied:false,record});
      if(record.callStatus!=='ringing'||now-Number(record.ts||0)>55000)
        return finish({applied:false,record});
      record.callStatus=type==='call-accept'?'answered'
        :(event.reason==='busy'?'busy':'rejected');
      changed=true;
      return finish({applied:true,record});
    }
    // hangup
    const party=(from===record.from&&to===record.to)||
      (from===record.to&&to===record.from);
    if(!party)return finish({applied:false,record});
    if(['completed','rejected','missed','cancelled','busy'].includes(record.callStatus))
      return finish({applied:false,record});
    record.callStatus=record.callStatus==='answered'?'completed':'cancelled';
    changed=true;
    return finish({applied:true,record});
  }

  // تصبح المكالمة التي لم يُرد عليها قبل انتهاء الدعوة إدخالًا لمكالمة فائتة.
  // ينفذ هذا أثناء قراءة المحادثة أو صندوق الوارد، حتى إن كان الجهازان غير متصلين.
  finishExpiredCallEvents(messages){
    const now=Date.now();let changed=false;
    for(const m of messages){
      if(m.mediaType==='call-event' && m.callStatus==='ringing' &&
          now-Number(m.ts||0)>55000){m.callStatus='missed';changed=true;}
    }
    return changed;
  }

  // بديل استطلاع الهاتف أثناء الواجهة الأمامية: احفظ أحداث الدعوة والإلغاء الصغيرة فقط،
  // لا إشارات وسائط ICE/SDP؛ ولا تعرضها مطلقًا من دون مصادقة.
  async queuePhoneCallEvent(to,event){
    if(!["call-request","call-reject","hangup"].includes(event.type) || !event.callId)return;
    const now=Date.now();
    const key=`callSignals:${to}`;
    const prior=await this.ctx.storage.get(key)||[];
    const recent=prior.filter(x=>now-Number(x.createdAt||0)<45000);
    if(!recent.some(x=>x.signalId && x.signalId===event.signalId))recent.push(event);
    await this.ctx.storage.put(key,recent.slice(-60));
  }

  // تُحفظ رموز FCM لكل حساب مصادق عليه ولا تُعرض في الملفات الشخصية.
  // يجب أن تبقى بيانات اعتماد Firebase الخاصة بحساب الخدمة سرًا داخل Cloudflare Worker فقط.
  async fcmAccessToken(){
    const raw=this.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    if(!raw)return null;
    if(this.fcmToken && this.fcmExpires>Date.now()+60000)return this.fcmToken;
    const sa=JSON.parse(raw);
    if(!sa.client_email||!sa.private_key||!sa.project_id)return null;
    const jwtPart=obj=>btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(obj))))
      .replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
    const now=Math.floor(Date.now()/1000);
    const claim=jwtPart({iss:sa.client_email,
      scope:'https://www.googleapis.com/auth/firebase.messaging',
      aud:'https://oauth2.googleapis.com/token',iat:now,exp:now+3300});
    const head=jwtPart({alg:'RS256',typ:'JWT'});
    const unsigned=head+'.'+claim;
    const pem=sa.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,'');
    const binary=Uint8Array.from(atob(pem),c=>c.charCodeAt(0));
    const key=await crypto.subtle.importKey('pkcs8',binary,
      {name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);
    const signature=new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key,encoder.encode(unsigned)));
    const signed=unsigned+'.'+btoa(String.fromCharCode(...signature))
      .replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
    const params=new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:signed});
    const resp=await fetch('https://oauth2.googleapis.com/token',{
      method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:params});
    if(!resp.ok)throw Error('Firebase OAuth token request failed: '+resp.status);
    const result=await resp.json();
    this.fcmToken=result.access_token;
    this.fcmExpires=Date.now()+Math.min(Number(result.expires_in||3000),3300)*1000;
    return this.fcmToken;
  }

  async sendFcmToUser(to,data,ttl){
    if(!this.env.FIREBASE_SERVICE_ACCOUNT_JSON)
      return {accepted:0,attempted:0,error:'FCM_NOT_CONFIGURED'};
    let attempted=0,accepted=0,lastError='';
    try {
      const tokens=await this.ctx.storage.get('fcmTokens:'+to)||[];
      if(!tokens.length)return {accepted:0,attempted:0,error:'NO_REGISTERED_DEVICES'};
      const accessToken=await this.fcmAccessToken();
      if(!accessToken)return {accepted:0,attempted:0,error:'FCM_AUTH_NOT_AVAILABLE'};
      const sa=JSON.parse(this.env.FIREBASE_SERVICE_ACCOUNT_JSON);
      const project=String(this.env.FIREBASE_PROJECT_ID||sa.project_id||'');
      if(!project || project!==sa.project_id)throw Error('Firebase project ID mismatch');
      const url='https://fcm.googleapis.com/v1/projects/'+encodeURIComponent(project)+'/messages:send';
      // يحجز Firebase مفتاح البيانات «from»؛ أبقه في
      // أحداث المكالمات والمحادثات الداخلية، وغيّر اسمه فقط في حمولة FCM الصادرة.
      const fcmData={...data};
      if(Object.prototype.hasOwnProperty.call(fcmData,'from')){
        fcmData.sender=String(fcmData.from??'');
        delete fcmData.from;
      }
      const survivors=[];
      for(const deviceToken of tokens.slice(-5)){
        attempted++;
        try {
          // يجب أن تظهر للمكالمة الواردة رسالة نظام مرئية عندما يعلّق Android
          // عمليتنا. قد تتأخر الرسائل التي تحتوي بيانات فقط أو تقل أولويتها
          // بسبب Doze أو قيود الخلفية لدى الشركة المصنّعة، حتى لو نجح اختبار الدفع.
          // تعالج الخدمة الحمولة نفسها عندما يكون التطبيق في الواجهة؛
          // ويعرض Android الإشعار بنفسه عندما يكون التطبيق في الخلفية.
          const android={priority:'HIGH',ttl};
          // لا تنشئ البطاقة الدائمة بنفسها إلا التطبيقات الأصلية القادرة التي فعّلها المستخدم صراحةً.
          // وتحتفظ الإصدارات القديمة بطريقة تسليم إشعار النظام المثبتة.
          const callWindow=await this.ctx.storage.get('fcmCallWindow:'+deviceToken)===true;
          if(fcmData.type==='call-request' && !callWindow){
            android.notification={
              channel_id:'alatta_incoming_call_v2',
              title:String(fcmData.fromName||'').replace(/[\r\n\t]+/g,' ').trim().slice(0,120)||'مكالمة واردة',
              body:fcmData.callType==='video'?'مكالمة فيديو واردة':'مكالمة صوتية واردة',
              icon:'atta_notification_icon',color:'#D8B451',
              visibility:'PUBLIC',notification_priority:'PRIORITY_MAX',
              tag:'alatta-call-'+String(fcmData.callId||'').slice(0,128)
            };
          }
          const resp=await fetch(url,{method:'POST',headers:{
            Authorization:'Bearer '+accessToken,'Content-Type':'application/json'
          },body:JSON.stringify({message:{token:deviceToken,data:fcmData,android}})});
          if(resp.ok){accepted++;survivors.push(deviceToken);continue;}
          const body=await resp.json().catch(()=>({}));
          const badToken=resp.status===404 || (resp.status===400 &&
            JSON.stringify(body).includes('UNREGISTERED'));
          if(!badToken)survivors.push(deviceToken);
          const firebaseError=body?.error||{};
          const safeReason=String(firebaseError.status||'UNKNOWN').slice(0,48);
          const field=(firebaseError.details||[]).flatMap(item=>
            Array.isArray(item.fieldViolations)?item.fieldViolations.map(v=>v.field):[])
            .filter(v=>typeof v==='string').slice(0,3).join(',');
          lastError='FCM_HTTP_'+resp.status;
          // لا تسجّل رموز التسجيل أو بيانات الاعتماد أو كامل جسم الاستجابة.
          console.warn('FCM delivery rejected:',resp.status,safeReason,field);
        }catch(_){survivors.push(deviceToken);lastError='FCM_NETWORK_ERROR';}
      }
      if(survivors.length!==tokens.length)
        await this.ctx.storage.put('fcmTokens:'+to,survivors);
      return {attempted,accepted,...(lastError?{error:lastError}:{})};
    }catch(e){
      console.warn('FCM push unavailable:',String(e.message||e));
      return {attempted,accepted,error:'FCM_SERVER_ERROR'};
    }
  }

  async hmsAccessToken(){
    if(!this.env.HUAWEI_PUSH_APP_ID || !this.env.HUAWEI_PUSH_APP_SECRET)return null;
    if(this.hmsToken && this.hmsExpires>Date.now()+60000)return this.hmsToken;
    const response=await fetch('https://oauth-login.cloud.huawei.com/oauth2/v3/token',{
      method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({grant_type:'client_credentials',client_id:String(this.env.HUAWEI_PUSH_APP_ID),client_secret:String(this.env.HUAWEI_PUSH_APP_SECRET)})});
    if(!response.ok)throw Error('HMS_AUTH_HTTP_'+response.status);
    const result=await response.json();
    if(!result.access_token)throw Error('HMS_AUTH_UNAVAILABLE');
    this.hmsToken=result.access_token;this.hmsExpires=Date.now()+Math.min(Number(result.expires_in)||3000,3300)*1000;
    return this.hmsToken;
  }

  async sendHmsToUser(to,data,ttl){
    if(!this.env.HUAWEI_PUSH_APP_ID || !this.env.HUAWEI_PUSH_APP_SECRET)return {accepted:0,attempted:0,error:'HMS_NOT_CONFIGURED'};
    let accepted=0,attempted=0,lastError='';
    try{
      const tokens=await this.ctx.storage.get('hmsTokens:'+to)||[];
      if(!tokens.length)return {accepted,attempted,error:'NO_REGISTERED_DEVICES'};
      const access=await this.hmsAccessToken(),survivors=[];
      for(const deviceToken of tokens.slice(-5)){
        attempted++;
        try{
          const response=await fetch('https://push-api.cloud.huawei.com/v1/'+encodeURIComponent(this.env.HUAWEI_PUSH_APP_ID)+'/messages:send',{
            method:'POST',headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},
            body:JSON.stringify({validate_only:false,message:{token:[deviceToken],data:JSON.stringify(data),android:{urgency:'HIGH',ttl}}})});
          const result=await response.json().catch(()=>({}));
          if(response.ok && String(result.code)==='80000000'){accepted++;survivors.push(deviceToken);}
          else {lastError='HMS_REJECTED_'+String(result.code||response.status).replace(/[^A-Z0-9_]/gi,'').slice(0,32);
            if(String(result.code)!=='80300007')survivors.push(deviceToken);}
        }catch{survivors.push(deviceToken);lastError='HMS_NETWORK_ERROR';}
      }
      if(survivors.length!==tokens.length)await this.ctx.storage.put('hmsTokens:'+to,survivors);
      return {accepted,attempted,...(lastError?{error:lastError}:{})};
    }catch{return {accepted,attempted,error:'HMS_SERVER_ERROR'};}
  }

  async sendDevicePush(to,data,ttl){
    const results=await Promise.all([this.sendFcmToUser(to,data,ttl),this.sendHmsToUser(to,data,ttl)]);
    const accepted=results.reduce((sum,r)=>sum+r.accepted,0),attempted=results.reduce((sum,r)=>sum+r.attempted,0);
    return {accepted,attempted,...(!accepted?{error:results.map(r=>r.error).filter(Boolean).join(';')}:{} )};
  }

  async deliverCallPush(to,event){
    if(!['call-request','hangup','call-reject'].includes(event.type))return;
    const caller=await this.user(event.from);
    const result=await this.sendDevicePush(to,{
      type:String(event.type),from:String(event.from),to:String(to),
      fromName:String(caller?.fullName||caller?.displayName||"مستخدم"),
      callId:String(event.callId),callType:event.callType==='video'?'video':'audio',
      createdAt:String(event.createdAt||Date.now())
    },'45s');
    if(event.type==='call-request'){
      // احتفظ بنتيجة التسليم الأخيرة فقط لقائمة التشخيص لدى المستلم.
      // لا تخزّن ولا تكشف معرّفات المستخدم أو رموز FCM أو معرّفات المكالمات أو بيانات الاعتماد.
      await this.ctx.storage.put('lastCallPushResult:'+to,{
        timestamp:Date.now(),attempted:result.attempted||0,
        accepted:result.accepted||0,error:String(result.error||'').slice(0,48)
      });
    }
  }

  // لا يُرسل إشعار دفع اجتماعي أو رسالة إلا بعد تخزين الحدث المصادق عليه.
  // ولا تتضمن حمولة FCM نص المحادثة أو رمز المستخدم.
  // Push is schedulable when either provider is configured; an HMS-only
  // deployment must still wake Huawei devices.
  pushConfigured(){
    return !!(this.env.FIREBASE_SERVICE_ACCOUNT_JSON||
      (this.env.HUAWEI_PUSH_APP_ID&&this.env.HUAWEI_PUSH_APP_SECRET));
  }

  scheduleUserPush(to,event){
    if(!this.pushConfigured())return;
    if(!['chat','friend-request','friend-accepted','like','reaction','comment',
      'comment-reply','follow','share','new-post'].includes(event.type))return;
    this.ctx.waitUntil(this.trackOperation(()=>this.deliverUserPush(to,event)));
  }

  async deliverUserPush(to,event){
    if(event.type==="chat"){
      const key="messages:"+[event.from,to].sort().join(":"),messages=await this.ctx.storage.get(key)||[];
      const visible=await this.visibleChatMessages(messages,to,event.from);
      if(!visible.some(m=>m.id===event.eventId && m.from===event.from && m.to===to && m.mediaType!=="call-signal"))return;
    }
    if(event.type==="new-post"){
      const recipient=await this.user(to),post=await this.ctx.storage.get(`post:${event.postId}`);
      if(!recipient || recipient.banned || recipient.disabled || !post || post.archived ||
        post.author!==event.from || !await this.canSeeContent(to,post.author))return;
    }
    const sender=await this.user(event.from||"");
    const anonymous=!!sender?.accountHidden && ["like","reaction","comment","comment-reply"].includes(event.type);
    if(sender && (sender.banned || sender.disabled || await this.isBlockedBetween(to,event.from)))return;
    await this.sendDevicePush(to,{
      type:String(event.type),to:String(to),from:anonymous?"":String(event.from||''),
      fromName:anonymous?"حساب مخفي":String(sender?.fullName||sender?.displayName||sender?.username||""),
      eventId:String(event.eventId),createdAt:String(event.createdAt||Date.now())
    },'86400s');
  }

  scheduleCallPush(to,event){
    // تجنب تكرار الإشعارات عند إرسال المكالمة عبر HTTP وWS معًا.
    // لا تؤخر إشارات المكالمة الفعلية ولا تفشلها عند تعذر الإشعارات الفورية.
    if(!this.pushConfigured() ||
      !['call-request','hangup','call-reject'].includes(event.type))return;
    const now=Date.now();
    if(!this.recentPush)this.recentPush=new Map();
    if(this.recentPush.size>400){
      for(const [key,ts] of this.recentPush)if(now-ts>60000)this.recentPush.delete(key);
    }
    const key=to+':'+event.callId+':'+event.type;
    if(this.recentPush.has(key) && now-this.recentPush.get(key)<30000)return;
    this.recentPush.set(key,now);
    this.ctx.waitUntil(this.trackOperation(()=>this.deliverCallPush(to,event)));
  }

  // One log entry per owner per transition: dual-transport copies of the
  // same signal share callId+status and must not duplicate the entry.
  // Direction is per owner (caller outgoing, callee incoming) using the
  // call record when available; kind defaults to audio, never video.
  async addCallLog(a,b,kind,status,callId="",record=null){
    const ts=Date.now();
    const cleanKind=kind==="video"?"video":"audio";
    const caller=record?.from||(status==="rejected"?b:a);
    for(const [owner,other] of [[a,b],[b,a]]){
      const list=await this.ctx.storage.get(`calls:${owner}`)||[];
      const direction=owner===caller?"outgoing":"incoming";
      const ownerStatus=status==="outgoing"&&direction==="incoming"?"incoming":status;
      if(callId&&list.some(entry=>entry.callId===callId&&entry.status===ownerStatus))continue;
      list.push({
        id:crypto.randomUUID(),
        ...(callId?{callId}:{}),
        with:other,
        kind:cleanKind,
        status:ownerStatus,
        direction,
        ts
      });
      await this.ctx.storage.put(`calls:${owner}`,list.slice(-200));
    }
  }

  async webSocketMessage(ws,message){
    if(await this.resetActive()){try{ws.close(1012,"Application reset");}catch{}return;}
    return this.trackOperation(()=>this.handleSocketMessage(ws,message));
  }

  async handleSocketMessage(ws,message){
    // يتناسب نص الدردشة وSDP الأصليان مع حد API نفسه. أغلق
    // الحزم الزائدة قبل فكها أو تحليلها، بما في ذلك رسائل WebSocket الثنائية.
    if((typeof message==="string"?message.length:message.byteLength)>MAX_API_JSON_BYTES){
      try{ws.close(1009,"Message too large");}catch{}return;
    }
    let msg;
    try{
      msg=JSON.parse(typeof message==="string"?message:new TextDecoder().decode(message));
      if(!msg || Array.isArray(msg) || typeof msg!=="object")return;
    }catch{return}

    const attachment=this.meta(ws);
    const from=attachment.user;
    if(!from)return;
    const active=attachment.token ? await this.session(attachment.token) : null;
    if(!active || active.username!==from){
      try{ws.close(1008,"Session expired");}catch{}
      return;
    }

    if(msg.type==="chat"){
      const to=String(msg.to||"").trim().toLowerCase();
      if(!to || to===from){
        this.send(ws,{type:"error",message:"مستلم الرسالة غير صالح"});
        return;
      }
      if(!await this.user(to)){
        this.send(ws,{type:"error",message:"المستخدم غير موجود"});
        return;
      }
      if(!await this.canCommunicate(from,to)){
        this.send(ws,{type:"error",message:"المحادثات متاحة للأصدقاء فقط"});
        return;
      }

      const target=this.findUser(to);
      const mediaRaw=String(msg.media||"");
      if(mediaRaw.length>950000){
        this.send(ws,{type:"error",message:"حجم المرفق كبير جدًا"});
        return;
      }
      // A chat-carried call signal is a full call signal: normalized
      // storage plus queue/record/push, exactly like /api/message-send.
      let callEvent=null;
      if(msg.mediaType==="call-signal"){
        let signal;try{signal=JSON.parse(mediaRaw);}catch{}
        callEvent=normalizeCallSignal(signal,from,to);
        if(!callEvent){
          this.send(ws,{type:"error",message:"إشارة مكالمة غير صالحة"});
          return;
        }
        this.watchSweep();
        if(callEvent.type==="call-request"&&(this.watchMembers.has(from)||this.watchMembers.has(to))){
          this.send(ws,{type:"call-reject",from:to,to:from,callId:callEvent.callId,reason:"busy",signalId:crypto.randomUUID(),createdAt:Date.now()});
          return;
        }
      }
      const payload={
        type:"chat",
        id:crypto.randomUUID(),
        from,
        to,
        text:String(msg.text||"").slice(0,6000),
        media:callEvent?JSON.stringify(callEvent):mediaRaw,
        mediaType:String(msg.mediaType||"text"),
        ts:Date.now(),
        read:false,
        deliveredAt:target?Date.now():0
      };

      let result=null;
      if(callEvent&&CALL_STATE_TYPES.has(callEvent.type)){
        result=await this.recordCallEvent(from,to,callEvent);
        if(!result.applied&&!result.duplicate){
          this.send(ws,{...payload,stored:false,delivered:false,applied:false});
          return;
        }
      }

      const key=[from,to].sort().join(":");
      const list=await this.ctx.storage.get(`messages:${key}`)||[];
      list.push(payload);
      await this.ctx.storage.put(`messages:${key}`,list.slice(-300));
      if(payload.mediaType!=="call-signal")this.scheduleUserPush(to,{
        type:"chat",from,eventId:payload.id,createdAt:payload.ts
      });
      if(callEvent&&(!result||result.applied)){
        await this.queuePhoneCallEvent(to,callEvent);
        this.scheduleCallPush(to,callEvent);
      }

      let delivered=!!target;
      if(callEvent){
        delivered=this.sendToUser(to,payload);
      }else if(target){
        this.send(target,payload);
      }

      // أكّد للمرسل دائمًا أن الرسالة حُفظت، حتى إن كان المستلم غير متصل.
      this.send(ws,{
        ...payload,
        stored:true,
        delivered,
        ...(result?{applied:result.applied,...(result.duplicate?{duplicate:true}:{})}:{})
      });
      return;
    }

    if(msg.type==="typing"){
      if(!await this.canCommunicate(from,String(msg.to||'').trim().toLowerCase()))return;
      const target=this.findUser(String(msg.to||"").trim().toLowerCase());
      if(target)this.send(target,{type:"typing",from,active:!!msg.active});return;
    }

    if(msg.type==="read"){
      const other=String(msg.with||"").trim().toLowerCase();
      if(!await this.canCommunicate(from,other))return;
      const key=[from,other].sort().join(":");
      const list=await this.ctx.storage.get(`messages:${key}`)||[];
      for(const m of list)if(m.to===from)m.read=true;
      await this.ctx.storage.put(`messages:${key}`,list);
      const target=this.findUser(other);if(target)this.send(target,{type:"read",from});return;
    }

    if(msg.type==="group-chat"){
      const group=await this.ctx.storage.get(`group:${msg.groupId}`);
      if(!group || !group.members.includes(from))return;

      const payload={
        type:"group-chat",
        groupId:group.id,
        from,
        text:String(msg.text||""),
        ts:Date.now()
      };

      for(const username of group.members){
        const target=this.findUser(username);
        if(target)this.send(target,payload);
      }
      return;
    }

    if(CALL_SIGNAL_TYPES.has(msg.type)){
      const to=String(msg.to||"").trim().toLowerCase();

      if(!await this.canCommunicate(from,to)){
        this.send(ws,{type:"error",message:"المكالمات متاحة للأصدقاء فقط"});return;
      }
      const event=normalizeCallSignal(msg,from,to);
      if(!event){
        this.send(ws,{type:"error",message:"إشارة مكالمة غير صالحة"});return;
      }
      this.watchSweep();
      if(event.type==="call-request"&&(this.watchMembers.has(from)||this.watchMembers.has(to))){
        this.send(ws,{type:"call-reject",from:to,to:from,callId:event.callId,reason:"busy",signalId:crypto.randomUUID(),createdAt:Date.now()});return;
      }
      // State signals take effect only when applied (see /api/call-signal);
      // a duplicate request while ringing is relayed but does not queue,
      // push or log again. Media/ringing signals pass through normalized.
      const result=CALL_STATE_TYPES.has(event.type)
        ?await this.recordCallEvent(from,to,event)
        :{applied:true,record:null};
      if(!result.applied&&!result.duplicate)return;
      if(result.applied){
        // ضع الدعوات الواردة في قائمة الانتظار حتى عند تعذر الإرسال للمرسل إلا عبر WebSocket.
        // تشترك نسخة HTTP في signalId نفسه ويزيل queuePhoneCallEvent تكرارها.
        await this.queuePhoneCallEvent(to,event);
        this.scheduleCallPush(to,event);
        if(event.type==="call-request"){
          await this.addCallLog(from,to,event.callType,"outgoing",event.callId,result.record);
        }else if(event.type==="call-reject"){
          await this.addCallLog(from,to,event.callType,"rejected",event.callId,result.record);
        }else if(event.type==="hangup"){
          await this.addCallLog(from,to,event.callType,"ended",event.callId,result.record);
        }
      }

      if(!this.sendToUser(to,event))this.send(ws,{type:"user-offline",user:to});
    }
  }

  async webSocketClose(ws){
    if(await this.resetActive())return;
    return this.trackOperation(()=>this.handleSocketClose(ws));
  }
  async handleSocketClose(ws){
    const user=this.meta(ws).user;
    if(user && await this.session(this.meta(ws).token))await this.ctx.storage.put(`lastSeen:${user}`,Date.now());
    await this.broadcastUsers();
  }
  async webSocketError(ws){
    return this.webSocketClose(ws);
  }
}


const BRAND_ICONS={"/brand/icon-512.png": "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", "/brand/icon-192.png": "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", "/brand/icon-512-maskable.png": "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dimok+64rcg/2JIU4j0DZNACrBgGLNg646Id744rVIjjs8zrDJTczUJHE2qj3rJPX41PiqHiXBO3QXG3snPNCxWVuJMoU0/7dZFnqNkDwLw9WABv10w1iuTcqWYxQ67uSUmAKe6ZcpdLwAgwgAbIAfoAmTvOzrnK5T2UqsfytF+xuy6PBroxuzGn3c3T89N+YwYpiJAA/s8TwPzu/1Mtbf5/f1bAhf4+P0AjujSAMQohRAARIgKoapEVy+ZK3YW9OgH4iIAyb9bnArEjjFZmuYPd4l3oquIgy3bO9EXmyfAV/9RvwUG1dyCDtMUBMXqfO8v8URsAiNRH0AObZdVt1XfZ6sIGtYBe5DAsPemxmKjivBVZw9AXVAQg0GfQIgxgZMCCrUpa82jH//fRBQZXtZ/aG+R3fD2HTeCQAAICAgICdgoKlyAgICAgJICAgICAgJAAAgICAgJCAggICAgICAkgICAgICAkgICAgICAkAACAgICAkICCAgICAgICSAgICAgICSAgICAgICQAAICAgICQgIICAgICAgJICAgICAgJICAgICAgJAAAgICAgJCAggICAgICAkgICAgICAkgICAgICAkAACAgICAkICCAgICAgICSAgICAgICSAgICAgICQAAICAgICQgIICAgICAkgICAgICAkgICAgICAkAACAgICAkICCAgICAgICSAgICAgICSAgICAgICQAAICAgICQgIICAgICAgJICAgICAgJICAgICAgJAAAgICAgJCAggICAgICAkgICAgICAkgICAgICAkAACAgICAkICCAgICAgICSAgICAgICSAgICAgICQAAICAgICQgIICAgICAgJICAgICAgJICAgICAgJAAAgICAkICCAgICAgICSAgICAgICSAgICAgICQAAICAgICQgIICAgICAgJICAgICAgJICAgICAgJAAAgICAgJCAggICAgICAkgICAgICAkgICAgICAkAACAgICAkICCAgICAgICSAgICAgICSAgICAgICQAAICAgICQgIICAgICAgJICAgICAgJICAgICAgJAAAgICAgJCAggICAgICAkgICAgICAkgICAgICAkAACAgICQgIICAgICAgJICAgICAgJICAgICAgJAAAgICAgJCAggICAgICAkgICAgICAkgICAgICAkAACAgICAkICCAgICAgICSAgICAgICSAgICAgICQAAICAgICQgIICAgICAgJICAgICAgJICAgICAgJAAAgICAgJCAggICAgICAkgICAgICAkgICAgICAkAACAgICAnaN/w+oVAlQhPKgXAAAAABJRU5ErkJggg=="};
export default {
  async scheduled(controller,env,ctx){
    // Cloudflare Cron only; never runs from a browser request.
    if(controller.cron!=='*/5 * * * *'||env.CLOUD_CATALOG_AUTO_ENABLED!=='yes')return;
    if(typeof env.PROBE_KEY!=='string'||env.PROBE_KEY.length<24)return;
    const id=env.CATALOG_REFRESH.idFromName('catalog-refresh');
    const request=new Request('https://internal.invalid/api/internal/catalog-update',{
      method:'POST',body:new URLSearchParams({probe_key:env.PROBE_KEY,action:'scheduled'})
    });
    const result=env.CATALOG_REFRESH.get(id).fetch(request);
    ctx.waitUntil(result);
  },
  async fetch(request,env){
    const url=new URL(request.url);

    if(url.pathname==="/api/internal/catalog-update"){
      const id=env.CATALOG_REFRESH.idFromName("catalog-refresh");
      return env.CATALOG_REFRESH.get(id).fetch(request);
    }

    if(url.pathname==="/api/internal/catalog-check"){
      return mainCatalogCheck.fetch(request,env,async payload=>{
        const id=env.SIGNALING.idFromName("global-room");
        return env.SIGNALING.get(id).fetch(new Request(new URL("/api/internal/football-catalog-sync",url.origin),{
          method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+env.CATALOG_SYNC_KEY},
          body:JSON.stringify(payload)
        }));
      });
    }

    if(url.pathname==="/health"){
      return Response.json({
        ok:true,
        app:"AL-ATTA",
        version:"V13.93-Brand"
      });
    }

    if(url.pathname==="/privacy" || url.pathname==="/privacy/"){
      return env.ASSETS.fetch(new Request(new URL("/privacy.html", url.origin), request));
    }

    if(url.pathname==="/terms" || url.pathname==="/terms/"){
      return env.ASSETS.fetch(new Request(new URL("/terms.html", url.origin), request));
    }

    if(url.pathname.startsWith("/media/")){
      if(!env.MEDIA_BUCKET)return new Response("Media storage is not configured",{status:404});
      let key;
      try{key=decodeURIComponent(url.pathname.slice("/media/".length));}
      catch{return new Response("Invalid media path",{status:400});}
      if(!key || key.includes("..") || key.includes("\\") || key.startsWith("/")){
        return new Response("Invalid media path",{status:400});
      }
      if(!["GET","HEAD"].includes(request.method))return new Response("Method not allowed",{status:405,headers:{allow:"GET, HEAD"}});
      // تكفي قراءة واحدة من R2 للصور والتنزيل الكامل؛ أما البحث في موضع الفيديو فيحتاج البيانات الوصفية أولًا.
      const meta=request.method==="HEAD" || request.headers.has("range")
        ?await env.MEDIA_BUCKET.head(key):await env.MEDIA_BUCKET.get(key);
      if(!meta)return new Response("Not found",{status:404});
      const headers=new Headers();
      meta.writeHttpMetadata(headers);
      headers.set("x-content-type-options","nosniff");
      const type=String(headers.get("content-type")||"").split(";")[0].trim().toLowerCase();
      if(!RASTER_IMAGE_TYPES.has(type) && !type.startsWith("video/") && !type.startsWith("audio/") && type!=="application/pdf"){
        // احمِ ملفات SVG/HTML/XML الحالية المرفوعة قبل حصر الصور بالأنواع الثابتة.
        // يجب ألا ينفذ رابط مباشر تعليمات برمجية من أصل التطبيق.
        headers.set("content-security-policy","sandbox; default-src 'none'");
        headers.set("content-disposition","attachment");
      }
      headers.set("etag",meta.httpEtag);
      headers.set("accept-ranges","bytes");
      headers.set("cache-control","public, max-age=31536000, immutable");
      headers.set("content-length",String(meta.size));
      if(request.method==="HEAD")return new Response(null,{headers});
      // يبحث مستخرج الإطارات في Android داخل ملفات MP4. وإرجاع الملف كاملًا
      // لكل طلب Range يترك معاينة منشورات الفيديو الأقدم سوداء.
      let range;
      const raw=request.headers.get("range");
      const ifRange=request.headers.get("if-range");
      if(raw && (!ifRange || ifRange===meta.httpEtag)){
        const m=/^bytes=(\d*)-(\d*)$/.exec(raw);
        let start=0,end=meta.size-1;
        if(m && (m[1] || m[2])){
          if(!m[1])start=Math.max(0,meta.size-Number(m[2]));
          else {start=Number(m[1]);if(m[2])end=Math.min(end,Number(m[2]));}
        }
        if(!m || (!m[1]&&!m[2]) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start<0 || start>=meta.size || end<start){
          headers.set("content-range",`bytes */${meta.size}`);headers.set("content-length","0");
          return new Response(null,{status:416,headers});
        }
        range={offset:start,length:end-start+1};
        headers.set("content-range",`bytes ${start}-${end}/${meta.size}`);
        headers.set("content-length",String(range.length));
      }
      const obj="body" in meta?meta:await env.MEDIA_BUCKET.get(key,range?{range}:undefined);
      if(!obj)return new Response("Not found",{status:404});
      return new Response(obj.body,{status:range?206:200,headers});
    }

    // تُرسل طلبات YouTube Data API من الخادم؛ لا تكشف YOUTUBE_API_KEY مطلقًا.
    if(url.pathname==="/api/youtube" && request.method==="GET"){
      const key=String(env.YOUTUBE_API_KEY||"").trim();
      if(!key)return Response.json({ok:false,error:"مفتاح YouTube غير مُعد"},{status:503});
      const query=(url.searchParams.get("q")||"").trim().slice(0,100)||"تلاوة القرآن الكريم";
      const pageToken=(url.searchParams.get("pageToken")||"").trim();
      if(pageToken && !/^[A-Za-z0-9_-]{1,100}$/.test(pageToken))return Response.json({ok:false,error:"صفحة غير صالحة"},{status:400});
      const mode=query?"search":"popular";
      const params=new URLSearchParams({key,part:query?"snippet":"snippet,statistics",maxResults:"50",regionCode:"SA"});
      let endpoint;
      if(query){
        params.set("q",query);params.set("type","video");params.set("videoEmbeddable","true");params.set("safeSearch","moderate");
        endpoint="https://www.googleapis.com/youtube/v3/search";
      }else{
        params.set("chart","mostPopular");endpoint="https://www.googleapis.com/youtube/v3/videos";
      }
      if(pageToken)params.set("pageToken",pageToken);
      const cacheUrl=new URL(url.origin+"/youtube-api-cache");
      cacheUrl.searchParams.set("mode",mode);cacheUrl.searchParams.set("q",query.toLowerCase());cacheUrl.searchParams.set("pageToken",pageToken);cacheUrl.searchParams.set("limit","100");
      const cacheKey=new Request(cacheUrl.toString());
      const cache=caches.default;
      const hit=await cache.match(cacheKey);
      if(hit)return hit;
      if(youtubeRateLimited(request,"youtube-search",30))
        return Response.json({ok:false,error:"طلبات بحث يوتيوب كثيرة؛ حاول بعد قليل"},{status:429});
      try{
        // يوتيوب يرجّع 50 نتيجة كحد أقصى في الطلب الواحد، فنجمع صفحتين عشان البحث يرجّع 100 فيديو.
        const items=[];const seenIds=new Set();let token=pageToken,nextToken="";
        while(items.length<100){
          if(token)params.set("pageToken",token);else params.delete("pageToken");
          const response=await fetch(endpoint+"?"+params.toString(),{headers:{accept:"application/json"}});
          const data=await response.json();
          if(!response.ok){
            console.warn("YouTube API error",response.status,data?.error?.status);
            if(items.length)break;
            return Response.json({ok:false,error:response.status===403?"حصة يوتيوب انتهت أو المفتاح غير مصرح له":"تعذر تحميل فيديوهات يوتيوب"},{status:response.status===403?429:502});
          }
          for(const v of data.items||[]){
            const item={
              id:query?v.id?.videoId:v.id,
              title:v.snippet?.title||"فيديو",
              channel:v.snippet?.channelTitle||"",
              thumbnail:v.snippet?.thumbnails?.medium?.url||v.snippet?.thumbnails?.default?.url||"",
              publishedAt:v.snippet?.publishedAt||""
            };
            if(/^[A-Za-z0-9_-]{11}$/.test(item.id||"")&&!seenIds.has(item.id)){seenIds.add(item.id);items.push(item);}
          }
          nextToken=data.nextPageToken||"";
          if(!nextToken||!(data.items||[]).length)break;
          token=nextToken;
        }
        const result=Response.json({ok:true,items:items.slice(0,100),nextPageToken:nextToken},{headers:{"Cache-Control":"public, max-age=600"}});
        // التخزين المؤقت مستقل لكل نقطة Cloudflare؛ والبحث الواحد يستهلك 200 وحدة من حصة YouTube (صفحتين) عند غياب نتيجة مخزنة.
        await cache.put(cacheKey,result.clone());
        return result;
      }catch(e){
        console.error("YouTube fetch error",e);
        return Response.json({ok:false,error:"تعذر الاتصال بيوتيوب"},{status:502});
      }
    }

    // تأكد فقط من سماح YouTube بتضمين الفيديو. تُقبل المقاطع الطويلة والقصيرة في ريلز العطا.
    if(url.pathname==="/api/youtube-short" && request.method==="GET"){
      const raw=(url.searchParams.get("ids")||url.searchParams.get("id")||"").trim();
      const ids=[...new Set(raw.split(","))];
      if(!ids.length||ids.length>25||ids.some(id=>!/^[A-Za-z0-9_-]{11}$/.test(id)))
        return Response.json({ok:false,error:"معرّفات فيديو يوتيوب غير صالحة"},{status:400});
      const key=String(env.YOUTUBE_API_KEY||"").trim();
      if(!key)return Response.json({ok:false,error:"التحقق من شورتس غير متاح حاليًا"},{status:503});
      const cache=caches.default;
      const cacheKey=new Request(new URL("/embeddable-video-cache-v2/"+[...ids].sort().join(","),url.origin).toString());
      const cached=await cache.match(cacheKey);
      if(cached)return cached;
      if(youtubeRateLimited(request,"youtube-short",120))
        return Response.json({ok:false,error:"طلبات تحقق يوتيوب كثيرة؛ حاول بعد قليل"},{status:429});
      try{
        // YouTube videos.list يدعم حتى 50 معرّفًا مرة واحدة؛ نستخدم 25 بحد أقصى لكل دفعة.
        const params=new URLSearchParams({key,id:ids.join(","),part:"contentDetails,status"});
        const upstream=await fetch("https://www.googleapis.com/youtube/v3/videos?"+params,
          {headers:{accept:"application/json"}});
        if(!upstream.ok)return Response.json({ok:false,error:"تعذّر التحقق من الشورت حاليًا"},{status:502});
        const data=await upstream.json();
        const videos=new Map((data.items||[]).map(video=>[video.id,video]));
        const results={};
        for(const id of ids){
          const video=videos.get(id);
          const duration=String(video?.contentDetails?.duration||"");
          const match=/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(duration);
          const seconds=match?Number(match[1]||0)*86400+Number(match[2]||0)*3600+
            Number(match[3]||0)*60+Number(match[4]||0):0;
          results[id]={eligible:Boolean(video&&video.status?.embeddable===true),
            durationSeconds:seconds};
        }
        const response=Response.json({ok:true,results,
          ...(ids.length===1?results[ids[0]]:{})},
          {headers:{"Cache-Control":"public, max-age=3600"}});
        await cache.put(cacheKey,response.clone());
        return response;
      }catch(e){
        console.error("YouTube Short metadata error",e);
        return Response.json({ok:false,error:"تعذّر التحقق من الشورت حاليًا"},{status:502});
      }
    }

    if(url.pathname==="/ws" || url.pathname.startsWith("/api/")){
      const id=env.SIGNALING.idFromName("global-room");
      return env.SIGNALING.get(id).fetch(request);
    }

    if(url.pathname.startsWith("/brand/")){
      const b64=BRAND_ICONS[url.pathname];
      if(b64){
        const bin=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
        return new Response(bin,{headers:{"Content-Type":"image/png","Cache-Control":"public,max-age=31536000,immutable"}});
      }
    }
    // مصدر الحقيقة الوحيد لزر APK هو cloudflare-site/public/index.html.
    return env.ASSETS.fetch(request);
  }
};
