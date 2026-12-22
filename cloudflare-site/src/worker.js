import {updateSources} from "./catalog-watch.mjs";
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

// Features 3: notification preference keys exposed to clients, and how the
// internal notification/push types map onto them. Call types are absent on
// purpose: calls are never muted by preferences.
const NOTIF_PREF_KEYS=["like","comment","comment-reply","mention","friend","post","message"];
const NOTIF_TYPE_TO_PREF={
  "like":"like","reaction":"like","share":"like",
  "comment":"comment","comment-reply":"comment-reply","mention":"mention",
  "follow":"friend","friend-request":"friend","friend-accepted":"friend",
  "new-post":"post","chat":"message"
};
// Extract @username candidates (deduped, lowercased, order kept). Existence,
// block and limit checks happen server-side in notifyMentions().
function parseMentions(text){
  const out=[],seen=new Set();
  const re=/(?:^|[^A-Za-z0-9_.-])@([A-Za-z0-9_.-]{1,64})/g;
  let m;
  while((m=re.exec(String(text||"")))!==null){
    const name=m[1].toLowerCase().replace(/[.-]+$/,"");
    if(name && !seen.has(name)){seen.add(name);out.push(name);}
  }
  return out;
}
function cleanMentions(value){
  return Array.isArray(value)?value.filter(v=>typeof v==="string"&&v).slice(0,5):[];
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
    this.postEditRates=new Map();
    this.scheduledPublishPromise=null;
    this.watchLock=Promise.resolve();
    this.writes=new Map();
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
      if(!post || post.archived || !await this.canSeePost(post.author,post)){
        await this.ctx.storage.delete(key);
      }else{
        // احفظ مؤشرًا: لا ينتظر النشر اكتمال جميع الحسابات أو إشعارات الأجهزة.
        const page=await this.ctx.storage.list({prefix:"user:",limit:25,...(job.cursor?{startAfter:job.cursor}:{})});
        for(const [userKey,user] of page){
          const to=user.username;
          if(!to || to===post.author || user.banned || user.disabled || Number(user.createdAt||0)>post.createdAt ||
            !await this.canSeePost(to,post))continue;
          // الكتم يوقف إشعارات منشورات المكتوم، من دون حجب بروفايله الصريح.
          if((await this.mutedUsers(to)).includes(post.author))continue;
          const id=`new-post:${post.id}:${to}`;
          const notification={id,type:"new-post",from:post.author,postId:post.id,createdAt:post.createdAt,read:false};
          if(!await this.addNotification(to,notification,300))continue;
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

  // Features 3: per-user notification preferences. Defaults: every type on,
  // nobody muted. Stored at notifPrefs:<username> as {types,mutedUsers}.
  async notificationPrefs(username){
    const raw=await this.ctx.storage.get(`notifPrefs:${username}`);
    const types={};
    for(const key of NOTIF_PREF_KEYS)
      types[key]=raw && raw.types && typeof raw.types[key]==="boolean"?raw.types[key]:true;
    const mutedUsers=raw && Array.isArray(raw.mutedUsers)
      ?[...new Set(raw.mutedUsers.filter(v=>typeof v==="string"&&v))].slice(0,200):[];
    return {types,mutedUsers};
  }

  // Single gate for stored notifications and push. Calls never pass through
  // here (scheduleCallPush is separate) and are allowed unconditionally.
  async notificationAllowed(to,type,from){
    if(!to)return false;
    if(typeof type==="string" && (type.startsWith("call-")||type==="hangup"))return true;
    const prefs=await this.notificationPrefs(to);
    const key=NOTIF_TYPE_TO_PREF[type];
    if(key && prefs.types[key]===false)return false;
    if(from && prefs.mutedUsers.includes(from))return false;
    return true;
  }

  // Central notification creation: preference/muted-sender gate, dedupe by
  // id, storage and push in one place. Returns the notification, or null
  // when suppressed/duplicate (callers then skip realtime sends too).
  async addNotification(to,notification,limit=200){
    if(!to || !notification || to===notification.from)return null;
    if(!await this.notificationAllowed(to,notification.type,notification.from))return null;
    const list=await this.ctx.storage.get(`notifications:${to}`)||[];
    if(list.some(n=>n.id===notification.id))return null;
    list.push(notification);
    await this.ctx.storage.put(`notifications:${to}`,list.slice(-limit));
    this.scheduleUserPush(to,{...notification,eventId:notification.id});
    return notification;
  }

  // Validate @mentions in text and notify up to 5 real users. Skips self,
  // duplicates, nonexistent/banned/disabled accounts, blocked pairs, users
  // who cannot see the post author's content (no existence leak), and
  // anyone in `exclude` (they already get a more specific notification).
  // `alreadyNotified` names stay in the returned list but are not re-notified
  // (post edits). Returns the validated mention usernames for storage/view.
  async notifyMentions({from,text,postId,commentId=null,postAuthor=null,audience=null,exclude=[],alreadyNotified=[]}){
    const mentions=[];
    const scoped=audience?{author:postAuthor,audience}:await this.ctx.storage.get("post:"+postId);
    for(const name of parseMentions(text)){
      if(scoped&&!await this.canSeePost(name,scoped))continue;
      if(mentions.length>=5)break;
      if(name===from || exclude.includes(name))continue;
      const target=await this.user(name);
      if(!target || target.banned || target.disabled)continue;
      if(await this.isBlockedBetween(from,name))continue;
      if(postAuthor && !await this.canSeeContent(name,postAuthor))continue;
      mentions.push(name);
      if(alreadyNotified.includes(name))continue;
      await this.addNotification(name,{
        id:crypto.randomUUID(),type:"mention",from,postId,
        ...(commentId?{commentId}:{}),createdAt:Date.now(),read:false
      });
    }
    return mentions;
  }

  // Features 3: saved-post collections. Definitions at
  // savedCollections:<username> [{id,name,createdAt}]; assignment map at
  // savedCollectionOf:<username> {postId:collectionId}.
  async savedCollections(username){
    const raw=await this.ctx.storage.get(`savedCollections:${username}`);
    return Array.isArray(raw)?raw.filter(c=>c&&typeof c.id==="string"&&typeof c.name==="string")
      .map(c=>({id:c.id,name:c.name,createdAt:Number(c.createdAt)||0})).slice(0,30):[];
  }

  async savedCollectionMap(username){
    const raw=await this.ctx.storage.get(`savedCollectionOf:${username}`);
    if(!raw || typeof raw!=="object" || Array.isArray(raw))return {};
    const out={};
    for(const [postId,collectionId] of Object.entries(raw))
      if(typeof collectionId==="string"&&collectionId)out[postId]=collectionId;
    return out;
  }

  // Collections with counts over the posts that actually show in
  // /api/saved-posts (saved, existing, not archived, visible to owner).
  async savedCollectionsWithCounts(username){
    const collections=await this.savedCollections(username);
    const map=await this.savedCollectionMap(username);
    const saved=await this.ctx.storage.get(`saved:${username}`)||[];
    const counts=new Map(collections.map(c=>[c.id,0]));
    for(const id of saved){
      const collectionId=map[id];
      if(!collectionId || !counts.has(collectionId))continue;
      const post=await this.ctx.storage.get(`post:${id}`);
      if(!post || post.archived || !await this.canSeePost(username,post))continue;
      counts.set(collectionId,counts.get(collectionId)+1);
    }
    return collections.map(c=>({...c,count:counts.get(c.id)||0}));
  }

  async clearPinnedIf(author,postId){
    if(author && postId && await this.ctx.storage.get(`pinnedPost:${author}`)===postId)
      await this.ctx.storage.delete(`pinnedPost:${author}`);
  }

  async hiddenPostIds(username){
    const list=await this.ctx.storage.get(`hiddenPosts:${username}`)||[];
    return Array.isArray(list)?list.filter(id=>typeof id==="string"): [];
  }

  async scheduledIds(username){
    const list=await this.ctx.storage.get(`scheduledPosts:${username}`)||[];
    return Array.isArray(list)?list.filter(id=>typeof id==="string"): [];
  }

  // نشر المنشورات المجدولة المستحقة. تُستدعى كسولًا عند جلب الموجز، ومن
  // scheduled() في export default عبر RPC مباشر على الـ Durable Object،
  // فلا يوجد أي endpoint داخلي يمكن تزويره من الخارج. المجدولة مخزنة في
  // scheduledPost:<id> خارج postIds، فلا تظهر ولا تُشعِر قبل وقتها.
  async publishDueScheduledPosts(now=Date.now()){
    if(this.scheduledPublishPromise)return this.scheduledPublishPromise;
    const run=(async()=>{
      if(await this.resetActive())return 0;
      const rawIndex=await this.ctx.storage.get("scheduledIndex")||[];
      const entries=(Array.isArray(rawIndex)?rawIndex:[]).filter(e=>
        e && typeof e.id==="string" && typeof e.author==="string" && Number.isFinite(Number(e.publishAt)));
      const due=entries.filter(e=>Number(e.publishAt)<=now)
        .sort((a,b)=>Number(a.publishAt)-Number(b.publishAt));
      if(!due.length){
        if(entries.length!==(Array.isArray(rawIndex)?rawIndex.length:0))
          await this.ctx.storage.put("scheduledIndex",entries);
        return 0;
      }
      const dueIds=new Set(due.map(e=>e.id));
      let published=0;
      for(const entry of due){
        const stored=await this.ctx.storage.get(`scheduledPost:${entry.id}`);
        const ownerIds=await this.scheduledIds(entry.author);
        if(ownerIds.includes(entry.id))
          await this.ctx.storage.put(`scheduledPosts:${entry.author}`,ownerIds.filter(id=>id!==entry.id));
        if(!stored || stored.author!==entry.author){
          if(stored)await this.ctx.storage.delete(`scheduledPost:${entry.id}`);
          continue;
        }
        const author=await this.user(stored.author);
        if(!author || author.banned || author.disabled){
          await this.ctx.storage.delete(`scheduledPost:${entry.id}`);
          continue;
        }
        // إعادة تحقق أخيرة قبل النشر حتى لا ينشر إلغاءٌ متزامن المنشور.
        if(!await this.ctx.storage.get(`scheduledPost:${entry.id}`))continue;
        if(!await this.ctx.storage.get(`post:${entry.id}`)){
          const post={...stored,createdAt:now};
          delete post.publishAt;delete post.scheduled;
          await this.ctx.storage.put(`post:${entry.id}`,post);
          await this.updateIndex([entry.id]);
          await this.enqueuePostNotifications(post);
          if(cleanMentions(post.mentions).length)
            await this.notifyMentions({from:post.author,
              text:cleanMentions(post.mentions).map(n=>"@"+n).join(" "),
              postId:post.id,postAuthor:post.author});
          published++;
        }
        await this.ctx.storage.delete(`scheduledPost:${entry.id}`);
      }
      await this.ctx.storage.put("scheduledIndex",entries.filter(e=>!dueIds.has(e.id)));
      return published;
    })();
    this.scheduledPublishPromise=run;
    try{return await run;}
    finally{if(this.scheduledPublishPromise===run)this.scheduledPublishPromise=null;}
  }

  async visiblePost(post,viewer,depth=0){
    if(!post || !await this.canSeePost(viewer,post))return null;
    const out={...post,likes:[],comments:[],reactions:{}};
    // الاستطلاع الداخلي يحمل أسماء المصوتين؛ لا يخرج إلا ملخصه الآمن.
    const summary=this.pollSummary(post,viewer);
    if(summary)out.poll=summary;else delete out.poll;
    out.pinned=await this.ctx.storage.get(`pinnedPost:${post.author}`)===post.id;
    out.editedAt=Number(post.editedAt)||null;
    out.pinnedCommentId=typeof post.pinnedCommentId==="string"&&post.pinnedCommentId?post.pinnedCommentId:null;
    out.hiddenByMe=viewer?(await this.hiddenPostIds(viewer)).includes(post.id):false;
    out.mentions=cleanMentions(post.mentions);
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
    const commentView=async (comment,pinned=false)=>{
      const author=await identity(comment.author);if(!author)return null;
      // تحتاج معاينات الموجز إلى الأسماء، لا إلى نسخة مضمّنة من الصورة نفسها في
      // كل تعليق. تُحمّل الصور الكاملة في لوحة الأشخاص المقسمة إلى صفحات.
      if(!commentPeople.has(author))commentPeople.set(author,await this.interactionPerson(author,false));
      return {...comment,author,authorInfo:commentPeople.get(author),pinned,
        mentions:cleanMentions(comment.mentions)};
    };
    for(const comment of post.comments||[]){
      const visible=await commentView(comment,comment.id===out.pinnedCommentId);if(!visible)continue;
      const replies=[];
      for(const reply of comment.replies||[]){const item=await commentView(reply);if(item)replies.push(item)}
      out.comments.push({...visible,replies});
    }
    // التعليق المثبت أولًا دائمًا، وباقي التعليقات بترتيبها الأصلي.
    out.comments.sort((a,b)=>(b.pinned?1:0)-(a.pinned?1:0));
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
      verified:!!u.verified,
      accountPrivate:!!u.accountPrivate,
      accountHidden:!!u.accountHidden,
      avatar:u.avatar||"",
      isOnline:!u.hidePresence&&!!this.findUser(username),
      lastSeen:u.hidePresence?0:Number(await this.ctx.storage.get(`lastSeen:${username}`))||0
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

  async community(body){
    const auth=await this.session(body.token);
    if(!auth)return j({ok:false,error:"الجلسة منتهية"},401);
    const name=auth.username,me=await this.user(name),store=this.ctx.storage;
    const denied=()=>j({ok:false,error:"غير مسموح بهذا الإجراء"},403);
    const action=String(body.action||""),id=String(body.id||"");
    const text=String(body.text||"").trim().slice(0,1600);
    const pageIds=await store.get("channelIds")||[];
    if(action==="page-create"){
      if(me.accountHidden||!text||text.length>60)return denied();
      let count=0;
      for(const key of pageIds)if((await store.get("channel:"+key))?.owner===name)count++;
      if(count>=5)return j({ok:false,error:"الحد الأقصى خمس صفحات"},400);
      const uid=crypto.randomUUID();
      await store.put("channel:"+uid,{id:uid,name:text,owner:name,kind:body.kind==="business"?"business":"personal",followers:[],entries:[]});
      await store.put("channelIds",[...pageIds,uid]);return j({ok:true,id:uid});
    }
    if(action==="directory"){
      const pages=[],groups=[];
      for(const key of [...pageIds].reverse()){
        const p=await store.get("channel:"+key);
        if(!p||!await this.canSeeContent(name,p.owner))continue;
        pages.push({id:key,name:p.name,kind:p.kind,owner:p.owner,count:p.followers.length,following:p.followers.includes(name),entries:p.entries.length});
      }
      for(const key of await store.get("groupIds")||[]){
        const g=await store.get("group:"+key);
        if(!g?.createdBy||!await this.canViewProfile(name,g.createdBy))continue;
        const member=g.members.includes(name),admin=g.createdBy===name||g.admins?.includes(name);
        if(!member&&!g.discoverable)continue;
        groups.push({id:key,name:g.name,member,discoverable:!!g.discoverable,owner:g.createdBy===name,admin:!!admin,
          pending:!!g.requests?.includes(name),requests:admin?(g.requests||[]):[],members:admin?g.members:[],admins:admin?(g.admins||[]):[]});
      }
      return j({ok:true,pages,groups});
    }
    if(!/^[a-f0-9-]{36}$/i.test(id))return denied();
    if(action.startsWith("page-")){
      const key="channel:"+id,p=await store.get(key);
      if(!p||!await this.canSeeContent(name,p.owner))return denied();
      const owner=name===p.owner;
      if(action==="page-read")return j({ok:true,entries:p.entries});
      if(action==="page-follow"&&!owner){
        p.followers=p.followers.filter(x=>x!==name);
        if(body.follow===true)p.followers.push(name);
      }else if(action==="page-write"&&owner&&text){
        p.entries.unshift({id:crypto.randomUUID(),text,at:Date.now()});
        if(p.entries.length>100)return j({ok:false,error:"احذف منشورًا قبل إضافة المزيد"},409);
      }else if(action==="page-remove"&&owner)p.entries=p.entries.filter(entry=>entry.id!==body.entry);
      else if(action==="page-delete"&&owner){
        await store.delete(key);await store.put("channelIds",pageIds.filter(x=>x!==id));return j({ok:true});
      }else return denied();
      await store.put(key,p);return j({ok:true});
    }
    const key="group:"+id,g=await store.get(key);
    if(!g?.createdBy||!await this.canViewProfile(name,g.createdBy))return denied();
    const target=String(body.target||"");
    g.admins??=[];g.requests??=[];
    const owner=name===g.createdBy,admin=owner||g.admins.includes(name);
    if(action==="discover"&&owner&&!me.accountHidden)g.discoverable=body.enabled===true;
    else if(action==="join"&&g.discoverable&&!g.members.includes(name)&&!me.accountHidden){
      if(!g.requests.includes(name)&&g.requests.length<100)g.requests.push(name);
    }else if(action==="leave"&&!owner){
      g.members=g.members.filter(x=>x!==name);g.admins=g.admins.filter(x=>x!==name);g.requests=g.requests.filter(x=>x!==name);
    }else if(action==="role"&&owner&&g.members.includes(target)&&target!==name){
      g.admins=g.admins.filter(x=>x!==target);if(body.enabled===true)g.admins.push(target);
    }else if(admin&&["approve","deny"].includes(action)&&g.requests.includes(target)){
      if(action==="approve"){
        const u=await this.user(target);
        if(!u||u.disabled||u.banned||u.accountHidden||g.members.length>=100)return denied();
        for(const member of g.members){
          if(await this.isBlockedBetween(target,member)||((await this.user(member))?.accountHidden&&!await this.canCommunicate(target,member)))return denied();
        }
        if(!g.members.includes(target))g.members.push(target);
      }
      g.requests=g.requests.filter(x=>x!==target);
    }else return denied();
    await store.put(key,g);return j({ok:true});
  }
  async canSeePost(viewer,post){
    if(!post||!await this.canSeeContent(viewer,post.author))return false;
    if(viewer===post.author)return true;
    if(post.audience==="onlyMe")return false;
    if(post.audience==="friends")return this.canCommunicate(viewer,post.author);
    return true;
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

  async loginResult(user,request){
    if(!user?.twoStep){
      const token=await this.createSession(user.username,request);
      return j({ok:true,token,user:await this.publicUser(user.username)});
    }
    if(!user.emailVerified||!user.email)return j({ok:false,error:"البريد غير مؤكد"},403);
    const key="login-code:"+user.username;
    const previous=await this.ctx.storage.get(key);
    if(previous?.sent>Date.now()-60000)return j({ok:false,error:"انتظر دقيقة قبل طلب رمز جديد"},429);
    const challenge=crypto.randomUUID(),code=String(crypto.getRandomValues(new Uint32Array(1))[0]%1000000).padStart(6,"0");
    const challengeHash=await hashPassword("login:"+challenge+":"+code);
    await this.ctx.storage.put(key,{challenge,challengeHash,sent:Date.now(),attempts:0,version:user.authVersion||0,email:user.email});
    try{await this.sendVerificationEmail(user.email,code);}
    catch{return j({ok:false,error:"تعذر إرسال رمز الدخول، أعد المحاولة بعد دقيقة"},503);}
    return j({ok:true,challenge,username:user.username,delivery:this.maskEmail(user.email)});
  }
  async createSession(username,request){
    const token=crypto.randomUUID()+crypto.randomUUID();
    const user=await this.user(username);
    await this.ctx.storage.put(`session:${token}`,{username,id:crypto.randomUUID(),device:String(request?.headers?.get("user-agent")||"").slice(0,120),createdAt:Date.now(),authVersion:Number(user?.authVersion||0),moderationVersion:Number(user?.moderationVersion||0)});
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

  async refreshCatalogSources(){
    if(!this.env.YTV_SOURCE_MANIFEST || await this.resetActive())return false;
    return this.trackOperation(()=>updateSources(this.ctx.storage,this.env.YTV_SOURCE_MANIFEST));
  }
  async publishedCatalogSources(){
    return (await this.ctx.storage.get("ytv:source-config")) || null;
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
    const activity=await this.allRecords("lastSeen:");
    const seen24h=activity.filter(time=>Number(time)>=now-86400000).length;
    const reports=await this.ctx.storage.get("reports")||[];
    const deletion=await this.ctx.storage.get("admin-delete:job");
    return {timezone:"Asia/Riyadh",generatedAt:now,daily,counts:{
      users:users.length,posts:posts.length,active:enabled.length,seen24h,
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
        const ownPrefixes=["admin-security","admin-security-code","admin-security-attempts","account-state","friends","friendIncoming","friendOutgoing","blocked","following","followers","notifications","saved","savedCollections","savedCollectionOf","notifPrefs","muted","hiddenPosts","calls","callSignals","fcmTokens","hmsTokens","legal-consent","deletion-request","report-rate","lastSeen","lastCallPushResult","pushTestLast"];
        for(const [key,value] of page){
          if(key==="admin-delete:job")continue;
          if(key.startsWith("admin-delete-media:")){await remove(key);continue;}
          if(key===`user:${target}` || ownPrefixes.some(p=>key===`${p}:${target}`) ||
            key===`verify-email-rate:${job.email}` || key===resetRateKey ||
            key.startsWith("login-fail:") && [target,job.email,job.phone].filter(Boolean).includes(key.slice(11)) ||
            key==="login-code:"+target || key.startsWith("session:") && value?.username===target ||
            key.startsWith("google-account:") && value===target || ["fcmOwner:","hmsOwner:"].some(p=>key.startsWith(p)) && value===target ||
            key.startsWith("pending-registration:") && (value?.registration?.username===target || value?.registration?.email===job.email) ||
            key.startsWith("reset:") && value?.username===target ||
            (key.startsWith("messages:") && key.slice(9).split(":").includes(target) ||
            (["history","historySeq"].includes(key.split(":")[0]) && key.split(":").slice(1,3).includes(target)) ||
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
          }else if(key.startsWith("story:")){
            if(value.author===target){await remove(key);continue;}
            if(value.viewers)next={...value,viewers:value.viewers.filter(x=>x!==target)};
          }
          else if(key.startsWith("channel:")){
            if(value.owner===target){await remove(key);continue;}
            next={...value,followers:value.followers.filter(x=>x!==target)};
          }else if(key.startsWith("group:")){
            next={...value,members:(value.members||[]).filter(x=>x!==target),requests:(value.requests||[]).filter(x=>x!==target),admins:(value.admins||[]).filter(x=>x!==target)};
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
      return this.loginResult(googleUser,request);
    }

    if(url.pathname==="/api/login-confirm"&&request.method==="POST"){
      const username=String(body.username||"").toLowerCase(),code=String(body.code||"");
      if(!/^[0-9]{6}$/.test(code)||typeof body.challenge!=="string")return j({ok:false,error:"أدخل ستة أرقام"},400);
      const key="login-code:"+username,hash=await hashPassword("login:"+body.challenge+":"+code);
      const consume=async store=>{
        const state=await store.get(key);
        if(!state||state.challenge!==body.challenge||state.attempts>=5||state.sent<Date.now()-300000)return null;
        if(hash!==state.challengeHash){state.attempts++;await store.put(key,state);return null;}
        await store.delete(key);return state;
      };
      const store=this.ctx.storage;
      const proof=store.transaction?await store.transaction(consume):await consume(store);
      const user=proof?await this.user(username):null;
      if(!user||!user.twoStep||user.disabled||user.banned||proof.version!==(user.authVersion||0)||proof.email!==user.email)
        return j({ok:false,error:"الرمز غير صحيح أو انتهت صلاحيته"},401);
      const token=await this.createSession(username,request);
      return j({ok:true,token,user:await this.publicUser(username)});
    }
    if(url.pathname==="/api/my-security"&&request.method==="POST"){
      const s=await this.session(body.token);
      if(!s)return j({ok:false},401);
      const u=await this.user(s.username),key="user:"+s.username;
      if(body.action==="twoStep"){
        if(!u.emailVerified||!u.email||!u.passwordHash||!await passwordMatches(String(body.password||""),u.passwordHash))
          return j({ok:false,error:"تأكد من كلمة المرور وتوثيق البريد"},403);
        const latest=await this.ctx.storage.get(key);
        if(latest.passwordHash!==u.passwordHash||latest.email!==u.email)return j({ok:false},409);
        latest.twoStep=body.enabled===true;
        await this.ctx.storage.put(key,latest);await this.ctx.storage.delete("login-code:"+s.username);
        return j({ok:true});
      }
      if(body.action==="privacy"){
        const latest=await this.ctx.storage.get(key);
        latest.hidePresence=body.hidePresence===true;
        latest.disableReads=body.disableReads===true;
        await this.ctx.storage.put(key,latest);
        await this.broadcastUsers();return j({ok:true});
      }
      const devices=[];
      let cursor;
      do{
        const page=await this.ctx.storage.list({prefix:"session:",limit:100,...(cursor?{startAfter:cursor}:{})});
        for(const [k,v] of page){
          if(v.username!==s.username||Date.now()-v.createdAt>2592000000||Number(v.authVersion||0)!==Number(u.authVersion||0)||Number(v.moderationVersion||0)!==Number(u.moderationVersion||0))continue;
          const current=k==="session:"+body.token;
          if(body.action==="revoke"&&!current&&(body.id==="others"||v.id&&v.id===body.id)){
            await this.ctx.storage.delete(k);
            for(const socket of this.findUsers(s.username))if("session:"+this.meta(socket).token===k){
              this.send(socket,{type:"account-reset"});try{socket.close(1000,"revoked")}catch{}
            }
            continue;
          }
          devices.push({id:v.id||"",device:v.device||"جهاز سابق",createdAt:v.createdAt,current});
        }
        cursor=page.size===100?[...page.keys()].at(-1):null;
      }while(cursor);
      return j({ok:true,devices,twoStep:!!u.twoStep,hidePresence:!!u.hidePresence,disableReads:!!u.disableReads});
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
      return this.loginResult(u,request);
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
      await this.updateIndex([id]);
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
        for(const item of mediaPosts){
          const id=crypto.randomUUID();
          const post={id,author:u.username,text:item.text,image:item.image,profileMediaKind:item.kind,createdAt:Date.now(),likes:[],comments:[]};
          await this.ctx.storage.put(`post:${id}`,post);
          createdProfilePostIds.push(id);
          await this.enqueuePostNotifications(post);
        }
        await this.updateIndex(createdProfilePostIds);
      }

      return j({ok:true,user:await this.publicUser(u.username),createdProfilePosts:mediaPosts.length,createdProfilePostIds});
    }

    if(url.pathname==="/api/community"&&request.method==="POST")return this.community(body);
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
      if(members.length>100)return j({ok:false,error:"الحد الأقصى 100 عضو"},400);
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
          const visibleGroup={...g,members:visibleMembers};delete visibleGroup.requests;delete visibleGroup.admins;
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

      if(url.searchParams.get("suggest")==="1"){
        const friends=new Set(await this.friends(s.username));
        const people=users.filter(u=>u.username!==s.username&&u.friendState==="none"&&u.allowFriendRequests!==false&&!u.accountPrivate);
        for(const u of people){
          const mutual=(await this.friends(u.username)).filter(n=>friends.has(n));
          u.mutual=0;
          for(const n of mutual)if(!(await this.user(n))?.accountHidden)u.mutual++;
        }
        people.sort((a,b)=>b.mutual-a.mutual);
        return j({ok:true,users:people.slice(0,12)});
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

      const now=Date.now();
      let publishAt=null;
      if(body.publishAt!==undefined && body.publishAt!==null){
        if(typeof body.publishAt!=="number" || !Number.isInteger(body.publishAt))
          return j({ok:false,error:"وقت الجدولة غير صحيح"},400);
        publishAt=body.publishAt;
        if(publishAt<now+60000 || publishAt>now+30*24*60*60*1000)
          return j({ok:false,error:"وقت الجدولة يجب أن يكون بعد دقيقة على الأقل وخلال 30 يومًا"},400);
      }
      let scheduledUserIds=[];
      if(publishAt){
        scheduledUserIds=await this.scheduledIds(s.username);
        if(scheduledUserIds.length>=20)
          return j({ok:false,error:"وصلت إلى حد المنشورات المجدولة الأقصى (20 منشورًا)"},400);
        // مدة الاستطلاع تبدأ من النشر لا من الجدولة.
        if(poll)poll.endsAt+=publishAt-now;
      }

      const id=crypto.randomUUID();
      // Mentions are validated now (existence/block/limit) and stored;
      // for scheduled posts the notifications wait until publication.
      const audience=body.audience??"public";
      if(!["onlyMe","friends","public"].includes(audience))return j({ok:false,error:"جمهور غير صالح"},400);
      const cardColor=(Number.isInteger(body.cardColor)&&body.cardColor>=0&&body.cardColor<=7)?body.cardColor:null;
      const mentions=await this.notifyMentions({from:s.username,text,postId:id,audience,
        postAuthor:s.username,alreadyNotified:publishAt?parseMentions(text):[]});
      const post={
        id,
        author:s.username,
        text,
        image,
        video,
        createdAt:now,
        likes:[],
        comments:[],
        mentions,audience,
        ...(cardColor!==null?{cardColor}:{}),
        ...(poll?{poll}:{})
      };

      if(publishAt){
        post.publishAt=publishAt;post.scheduled=true;
        await this.ctx.storage.put(`scheduledPost:${id}`,post);
        await this.ctx.storage.put(`scheduledPosts:${s.username}`,[...scheduledUserIds,id]);
        const index=await this.ctx.storage.get("scheduledIndex")||[];
        index.push({id,publishAt,author:s.username});
        await this.ctx.storage.put("scheduledIndex",index);
        const visible=await this.visiblePost(post,s.username);
        return j({ok:true,scheduled:true,publishAt,post:{...visible,publishAt,scheduled:true}});
      }

      await this.ctx.storage.put(`post:${id}`,post);

      await this.updateIndex([id]);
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
      await this.updateIndex([],id);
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
      if(post.archived || !await this.canSeePost(s.username,post))return j({ok:false,error:"المنشور غير متاح"},403);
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

    if(url.pathname==="/api/post-edit" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const now=Date.now();
      const recent=(this.postEditRates.get(s.username)||[]).filter(t=>now-t<60000);
      if(recent.length>=20)return j({ok:false,error:"عدّلت مرات كثيرة بسرعة. انتظر قليلًا ثم حاول مجددًا"},429);
      recent.push(now);this.postEditRates.set(s.username,recent);
      if(typeof body.text!=="string")return j({ok:false,error:"نص المنشور غير صحيح"},400);
      const text=body.text.trim();
      if(text.length>50000)return j({ok:false,error:"المنشور يتجاوز 50000 حرف"},400);
      const id=String(body.postId||"");
      let post=await this.ctx.storage.get(`post:${id}`),scheduled=false;
      if(!post){post=await this.ctx.storage.get(`scheduledPost:${id}`);scheduled=!!post;}
      if(!post)return j({ok:false,error:"المنشور غير موجود"},404);
      if(post.author!==s.username)return j({ok:false,error:"لا يمكنك تعديل منشور شخص آخر"},403);
      if(post.archived)return j({ok:false,error:"لا يمكن تعديل منشور مؤرشف"},400);
      if(!text && !post.image && !post.video && !post.poll && !post.sharedPostId)
        return j({ok:false,error:"لا يمكن إفراغ المنشور من النص وهو بلا وسائط أو استطلاع"},400);
      const previousMentions=cleanMentions(post.mentions);
      post.mentions=await this.notifyMentions({from:s.username,text,postId:id,
        postAuthor:post.author,
        alreadyNotified:scheduled?parseMentions(text):previousMentions});
      post.text=text;post.editedAt=now;
      await this.ctx.storage.put(`${scheduled?"scheduledPost":"post"}:${id}`,post);
      const visible=await this.visiblePost(post,s.username);
      if(!visible)return j({ok:false,error:"المنشور غير متاح"},403);
      return j({ok:true,post:scheduled?{...visible,publishAt:post.publishAt,scheduled:true}:visible});
    }

    if(url.pathname==="/api/post-hide" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      if(typeof body.hidden!=="boolean")return j({ok:false,error:"حدد الإخفاء أو الإظهار"},400);
      const id=String(body.postId||"");
      if(!id)return j({ok:false,error:"المنشور غير محدد"},400);
      const list=await this.hiddenPostIds(s.username);
      if(body.hidden){
        const post=await this.ctx.storage.get(`post:${id}`);
        if(!post)return j({ok:false,error:"المنشور غير موجود"},404);
        if(post.archived || !await this.canSeePost(s.username,post))
          return j({ok:false,error:"المنشور غير متاح"},403);
        if(!list.includes(id) && list.length>=500)
          return j({ok:false,error:"وصلت إلى حد الإخفاء الأقصى (500 منشور)"},400);
        await this.ctx.storage.put(`hiddenPosts:${s.username}`,[...new Set([...list,id])]);
      }else{
        // الإظهار مسموح حتى لو حُذف المنشور، لتنظيف القائمة.
        await this.ctx.storage.put(`hiddenPosts:${s.username}`,list.filter(x=>x!==id));
      }
      return j({ok:true,postId:id,hidden:body.hidden});
    }

    if(url.pathname==="/api/post-comment-pin" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      if(typeof body.pinned!=="boolean")return j({ok:false,error:"حدد التثبيت أو إلغاءه"},400);
      const id=String(body.postId||""),commentId=String(body.commentId||"");
      const post=await this.ctx.storage.get(`post:${id}`);
      if(!post)return j({ok:false,error:"المنشور غير موجود"},404);
      if(post.author!==s.username)return j({ok:false,error:"لا يمكنك تثبيت تعليق على منشور شخص آخر"},403);
      if(post.archived)return j({ok:false,error:"لا يمكن تثبيت تعليق على منشور مؤرشف"},400);
      const comment=(post.comments||[]).find(c=>c.id===commentId);
      if(!comment)return j({ok:false,error:"التعليق غير موجود"},404);
      // تعليق مثبت واحد لكل منشور؛ التثبيت الجديد يستبدل القديم.
      if(body.pinned)post.pinnedCommentId=commentId;
      else if(post.pinnedCommentId===commentId)delete post.pinnedCommentId;
      await this.ctx.storage.put(`post:${id}`,post);
      return j({ok:true,postId:id,commentId,
        pinned:post.pinnedCommentId===commentId,
        pinnedCommentId:post.pinnedCommentId||null});
    }

    if(url.pathname==="/api/scheduled-posts" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token")||"");
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      await this.publishDueScheduledPosts();
      const ids=await this.scheduledIds(s.username);
      const posts=[],validIds=[];
      for(const id of ids){
        const stored=await this.ctx.storage.get(`scheduledPost:${id}`);
        if(!stored || stored.author!==s.username)continue;
        validIds.push(id);
        const visible=await this.visiblePost(stored,s.username);
        if(visible)posts.push({...visible,publishAt:stored.publishAt,scheduled:true});
      }
      if(validIds.length!==ids.length)
        await this.ctx.storage.put(`scheduledPosts:${s.username}`,validIds);
      posts.sort((a,b)=>Number(a.publishAt)-Number(b.publishAt));
      return j({ok:true,posts});
    }

    if(url.pathname==="/api/scheduled-post-cancel" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const id=String(body.postId||"");
      const stored=await this.ctx.storage.get(`scheduledPost:${id}`);
      if(!stored)return j({ok:false,error:"المنشور المجدول غير موجود"},404);
      if(stored.author!==s.username)return j({ok:false,error:"لا يمكنك إلغاء منشور مجدول لشخص آخر"},403);
      await this.ctx.storage.delete(`scheduledPost:${id}`);
      const ids=await this.scheduledIds(s.username);
      await this.ctx.storage.put(`scheduledPosts:${s.username}`,ids.filter(x=>x!==id));
      const index=await this.ctx.storage.get("scheduledIndex")||[];
      await this.ctx.storage.put("scheduledIndex",
        (Array.isArray(index)?index:[]).filter(e=>e?.id!==id));
      return j({ok:true,postId:id,cancelled:true});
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

      // نشر كسول: أي مجدول حان وقته يدخل الموجز والإشعارات الآن.
      await this.publishDueScheduledPosts();
      const ids=await this.ctx.storage.get("postIds")||[];
      const posts=[];
      const paged=url.searchParams.get("page")==="1";
      const author=String(url.searchParams.get("author")||"").trim().toLowerCase();
      if(author && !/^[a-z0-9_.-]{1,64}$/.test(author))return j({ok:false,error:"المستخدم غير صالح"},400);
      const requestedLimit=Number(url.searchParams.get("limit")||0);
      const limit=paged?Math.max(1,Math.min(20,Math.floor(requestedLimit)||10)):
        Number.isFinite(requestedLimit)&&requestedLimit>0?Math.min(50,Math.floor(requestedLimit)):ids.length;
      const blocks=paged?Number(await this.ctx.storage.get("olderCount")||0):0;
      const totalIds=ids.length+blocks*100;
      const ordered=[...ids].reverse();
      const before=String(url.searchParams.get("before")||"");
      const stamp=paged?[...new Uint8Array(await crypto.subtle.digest("SHA-256",encoder.encode(JSON.stringify(ids))))].map(v=>v.toString(16).padStart(2,"0")).join("").slice(0,16):"";
      const marker=before.match(/^([a-f0-9]{16})\.(\d{1,6})$/);
      if(paged && before && (!marker || marker[1]!==stamp || Number(marker[2])>totalIds))return j({ok:false,error:"تغيرت قائمة المنشورات. حدّث الصفحة ثم تابع."},409);
      const offset=before?Number(marker?.[2]||0):0;
      const candidates=paged?ordered.slice(offset,offset+80):ordered.slice(0,limit);
      if(paged&&offset+80>ids.length){
        let index=Math.max(0,offset-ids.length);
        while(candidates.length<80&&index<blocks*100){
          const chunk=await this.readFeedBlock(blocks-Math.floor(index/100));
          const slice=chunk.reverse().slice(index%100,index%100+80-candidates.length);
          if(!slice.length)break;
          candidates.push(...slice);index+=slice.length;
        }
      }
      const saved=await this.ctx.storage.get(`saved:${s.username}`)||[];
      // الكتم يستبعد المكتومين من الموجز العام فقط؛ بروفايلهم الصريح (author=) يبقى متاحًا.
      const muted=author?[]:await this.mutedUsers(s.username);
      // الإخفاء يستبعد المنشور من الموجز العام فقط؛ بروفايل المؤلف يبقى متاحًا.
      const hidden=author?[]:await this.hiddenPostIds(s.username);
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
        if(!raw || raw.archived===true || (author && raw.author!==author) || muted.includes(raw.author) || hidden.includes(id))continue;
        const entry=await formatPost(raw);if(!entry)continue;
        posts.push(entry);
        if(paged && posts.length-pinnedCount>=limit)break;
      }

      if(!author&&paged&&url.searchParams.get("rank")==="friends"){
        const friends=new Set(await this.friends(s.username));
        const score=p=>(friends.has(p.author)?10:0)+Math.log1p(Number(p.reactionCount||0)+Number(p.commentCount||0));
        posts.sort((a,b)=>score(b)-score(a));
      }
      const nextCursor=paged && offset+scanned<totalIds?`${stamp}.${offset+scanned}`:null;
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
      const list=[...post.comments.filter(c=>c.pinned),
        ...post.comments.filter(c=>!c.pinned).reverse()],comments=[];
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
      if(post.archived || !await this.canSeePost(s.username,post))return j({ok:false,error:"المنشور غير متاح"},403);

      const wasLike=postReactionMembers(post).get(s.username)==="like";
      post.likes=(post.likes||[]).filter(name=>name!==s.username);
      for(const kind of Object.keys(post.reactions||{}))if(Array.isArray(post.reactions[kind]))post.reactions[kind]=post.reactions[kind].filter(name=>name!==s.username);
      let liked=false;

      if(!wasLike){
        post.likes.push(s.username);
        liked=true;

        if(post.author!==s.username){
          await this.addNotification(post.author,{
            id:crypto.randomUUID(),type:"like",from:s.username,
            postId:post.id,createdAt:Date.now(),read:false});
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
      if(post.archived || !await this.canSeePost(s.username,post))return j({ok:false,error:"المنشور غير متاح"},403);

      const text=String(body.text||"").trim().slice(0,1000);
      if(!text)return j({ok:false,error:"اكتب تعليقًا"},400);

      const comment={
        id:crypto.randomUUID(),
        author:s.username,
        text,
        createdAt:Date.now(),
        mentions:[]
      };
      comment.mentions=await this.notifyMentions({from:s.username,text,
        postId:post.id,commentId:comment.id,postAuthor:post.author,
        exclude:[post.author]});

      post.comments=post.comments||[];
      post.comments.push(comment);
      await this.ctx.storage.put(`post:${post.id}`,post);

      if(post.author!==s.username){
        await this.addNotification(post.author,{
          id:crypto.randomUUID(),type:"comment",from:s.username,
          postId:post.id,text,createdAt:Date.now(),read:false});
      }

      return j({ok:true,comment:{...comment,pinned:false}});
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
          if(!post || post.archived || post.author!==notification.from || !await this.canSeePost(s.username,post))continue;
        }
        const sender=notification.from?await this.user(notification.from):null;
        if(sender?.accountHidden && ["like","reaction","comment","comment-reply","mention"].includes(notification.type)){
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



    if(url.pathname==="/api/notification-prefs" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token")||"");
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      return j({ok:true,prefs:await this.notificationPrefs(s.username)});
    }

    // Partial update merged over current prefs, strict shape: only known
    // type keys with boolean values, mutedUsers up to 200 valid usernames.
    if(url.pathname==="/api/notification-prefs" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const raw=body.prefs;
      if(!raw || typeof raw!=="object" || Array.isArray(raw))
        return j({ok:false,error:"تفضيلات الإشعارات غير صحيحة"},400);
      if(Object.keys(raw).some(k=>!["types","mutedUsers"].includes(k)))
        return j({ok:false,error:"تفضيلات الإشعارات تحتوي حقولًا غير معروفة"},400);
      const prefs=await this.notificationPrefs(s.username);
      if(raw.types!==undefined){
        if(!raw.types || typeof raw.types!=="object" || Array.isArray(raw.types))
          return j({ok:false,error:"أنواع الإشعارات غير صحيحة"},400);
        for(const [key,value] of Object.entries(raw.types)){
          if(!NOTIF_PREF_KEYS.includes(key) || typeof value!=="boolean")
            return j({ok:false,error:"نوع إشعار غير صحيح"},400);
          prefs.types[key]=value;
        }
      }
      if(raw.mutedUsers!==undefined){
        if(!Array.isArray(raw.mutedUsers) || raw.mutedUsers.length>200)
          return j({ok:false,error:"قائمة الكتم تتجاوز 200 حساب"},400);
        const muted=[];
        for(const value of raw.mutedUsers){
          if(typeof value!=="string")return j({ok:false,error:"اسم مستخدم غير صحيح في قائمة الكتم"},400);
          const name=value.trim().toLowerCase();
          if(!/^[a-z0-9_.-]{1,64}$/.test(name) || name===s.username)
            return j({ok:false,error:"اسم مستخدم غير صحيح في قائمة الكتم"},400);
          if(!muted.includes(name))muted.push(name);
        }
        prefs.mutedUsers=muted;
      }
      await this.ctx.storage.put(`notifPrefs:${s.username}`,prefs);
      return j({ok:true,prefs});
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
      await this.addNotification(target,{id:crypto.randomUUID(),type:"follow",
        from:s.username,createdAt:Date.now(),read:false});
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
      if(body.text!==undefined && typeof body.text!=="string")
        return j({ok:false,error:"نص الحالة غير صحيح"},400);
      const text=String(body.text||"").trim();
      if(text.length>500)return j({ok:false,error:"نص الحالة يتجاوز 500 حرف"},400);
      if(body.media!==undefined && typeof body.media!=="string")
        return j({ok:false,error:"وسائط الحالة غير صحيحة"},400);
      const rawMedia=String(body.media||"");
      let mediaType="";
      if(rawMedia){
        if(!["image","video"].includes(body.mediaType))
          return j({ok:false,error:"حدد نوع وسائط الحالة (صورة أو فيديو)"},400);
        mediaType=body.mediaType;
      }else if(body.mediaType!==undefined && body.mediaType!=="" &&
        !["image","video"].includes(body.mediaType)){
        return j({ok:false,error:"نوع وسائط الحالة غير صحيح"},400);
      }
      // Same media validation as posts: internal /media/, raster image or
      // mp4/webm/ogg video data URL, or plain https. No SVG/active content.
      const media=validMediaValue(rawMedia,700000,mediaType||"image");
      if(media===null)return j({ok:false,error:"وسائط الحالة غير آمنة أو كبيرة جدًا"},400);
      if(!text && !media)return j({ok:false,error:"أضف نصًا أو صورة للحالة"},400);
      return this.serializeWrite("storyIds",async()=>{
        // Cap active (unexpired) stories per author; prune expired ids here.
        const now=Date.now(),ids=await this.ctx.storage.get("storyIds")||[];
        const liveIds=[];let mine=0;
        for(const id of ids){
          const st=await this.ctx.storage.get(`story:${id}`);if(!st)continue;
          if(Number(st.expiresAt||0)<=now){await this.ctx.storage.delete(`story:${id}`);continue;}
          liveIds.push(id);
          if(st.author===s.username)mine++;
        }
        if(mine>=20)
          return j({ok:false,error:"وصلت إلى حد الحالات النشطة الأقصى (20 حالة). احذف حالة أو انتظر انتهاءها"},400);
        const id=crypto.randomUUID();
        const music=["spark","calm"].includes(body.music)?body.music:"";
        const story={id,author:s.username,text,media,mediaType,music,createdAt:now,expiresAt:now+86400000};
        await this.ctx.storage.put(`story:${id}`,story);
        liveIds.push(id);
        await this.ctx.storage.put("storyIds",liveIds.slice(-500));
        return j({ok:true,story});
      });
    }

    if(url.pathname==="/api/story-view"&&request.method==="POST"){
      const s=await this.session(body.token);
      if(!s)return j({ok:false},401);
      const key="story:"+String(body.id||""),story=await this.ctx.storage.get(key);
      if(!story||story.expiresAt<=Date.now()||!await this.canSeeContent(s.username,story.author))return j({ok:false},404);
      if(s.username===story.author){
        const viewers=[];
        for(const viewer of story.viewers||[])if(await this.canViewProfile(s.username,viewer))viewers.push(viewer);
        return j({ok:true,viewers});
      }
      const u=await this.user(s.username);
      if(!u.disableReads&&!u.accountHidden&&!(story.viewers||[]).includes(s.username)){
        await this.serializeWrite(key,async()=>{
          const current=await this.ctx.storage.get(key);
          if(!current||current.expiresAt<=Date.now())return;
          current.viewers=[...new Set([...(current.viewers||[]),s.username])];
          await this.ctx.storage.put(key,current);
        });
      }
      return j({ok:true});
    }
    if(url.pathname==="/api/stories" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token")||"");
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const ids=await this.ctx.storage.get("storyIds")||[];const now=Date.now();const stories=[];
      const muted=await this.mutedUsers(s.username);
      for(const id of ids){
        const st=await this.ctx.storage.get(`story:${id}`);if(!st)continue;
        if(st.expiresAt<=now){await this.ctx.storage.delete(`story:${id}`);continue;}
        // Blocked/private/hidden via canSeeContent; muted authors hidden too
        // (own stories always show).
        if(st.author!==s.username && muted.includes(st.author))continue;
        if(!await this.canSeeContent(s.username,st.author))continue;
        const {viewers,...safe}=st;stories.push({...safe,authorInfo:await this.publicUser(st.author)});
      }
      return j({ok:true,stories});
    }

    if(url.pathname==="/api/story-delete" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const id=String(body.id||body.storyId||"");
      if(!id)return j({ok:false,error:"الحالة غير محددة"},400);
      return this.serializeWrite("storyIds",async()=>{
        const story=await this.ctx.storage.get(`story:${id}`);
        if(!story)return j({ok:false,error:"الحالة غير موجودة"},404);
        if(story.author!==s.username)
          return j({ok:false,error:"لا يمكنك حذف حالة شخص آخر"},403);
        await this.serializeWrite("story:"+id,()=>this.ctx.storage.delete(`story:${id}`));
        const ids=await this.ctx.storage.get("storyIds")||[];
        await this.ctx.storage.put("storyIds",ids.filter(x=>x!==id));
        return j({ok:true,id,deleted:true});
      });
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
      return this.serializeWrite("messages:"+key,async()=>{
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
          result=await this.recordCallEvent(s.username,to,callEvent,true);
          if(!result.applied&&!result.duplicate){
            return j({ok:true,message:payload,delivered:false,stored:false,applied:false});
          }
        }

        // recordCallEvent may have written the call-event record meanwhile.
        const fresh=callEvent?await this.ctx.storage.get(`messages:${key}`)||[]:list;
        fresh.push(payload);
        await this.saveMessages(key,fresh);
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

    if(url.pathname==="/api/message-edit"&&request.method==="POST"){
      const s=await this.session(body.token);
      if(!s)return j({ok:false},401);
      const other=String(body.with||""),text=String(body.text||"").trim();
      if(!text||text.length>6000)return j({ok:false,error:"نص الرسالة غير صالح"},400);
      if(!await this.canCommunicate(s.username,other))return j({ok:false},403);
      const key="messages:"+[s.username,other].sort().join(":");
      return this.serializeWrite(key,async()=>{
        const list=await this.ctx.storage.get(key)||[];
        const item=list.find(m=>m.id===body.id&&m.from===s.username&&m.to===other&&
          !m.deletedForEveryone&&m.mediaType==="text"&&!m.media);
        if(!item||Date.now()-item.ts>900000)return j({ok:false,error:"يمكن تعديل رسائلك النصية خلال 15 دقيقة"},403);
        item.text=text;item.editedAt=Date.now();
        await this.ctx.storage.put(key,list);
        this.sendToUser(other,{type:"chat-updated",peer:s.username});
        return j({ok:true});
      });
    }
    if(["/api/conversation-delete","/api/message-delete"].includes(url.pathname) && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const other=String(body.with||"").trim().toLowerCase();
      if(!/^[a-z0-9_.-]{1,64}$/.test(other) || other===s.username || !await this.user(other))return j({ok:false,error:"محادثة غير صالحة"},400);
      const key="messages:"+[s.username,other].sort().join(":");
      return this.serializeWrite(key,async()=>{
        const messages=await this.ctx.storage.get(key)||[];
        const viewKey=`chat-view:${s.username}:${other}`, view=await this.ctx.storage.get(viewKey)||{hiddenIds:[]};
        const hidden=new Set(view.hiddenIds||[]), whole=url.pathname==="/api/conversation-delete";
        const scope=whole?"me":String(body.scope||"");
        if(!["me","everyone"].includes(scope))return j({ok:false,error:"خيار حذف غير صالح"},400);
        let removed=[];
        if(whole){
          removed=messages.filter(m=>m.mediaType!=="call-signal" && !m.deletedForEveryone).map(m=>m.id);
          for(const id of removed)hidden.add(id);
          view.hideEmpty=true;
          view.historyFloor=Number(await this.ctx.storage.get("historySeq:"+key.slice(9))||0);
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
        view.hiddenIds=[...hidden];
        await this.ctx.storage.put(viewKey,view);
        const recipients=scope==="everyone"?[s.username,other]:[s.username];
        for(const recipient of recipients){
          const peer=recipient===s.username?other:s.username;
          for(const ws of this.sockets())if(this.meta(ws).user===recipient)
            this.send(ws,{type:"chat-deleted",peer,messageId:whole?"":removed[0],scope});
          for(const id of (whole?[]:removed))this.ctx.waitUntil(this.trackOperation(()=>this.sendDevicePush(recipient,{type:"chat-deleted",to:recipient,messageId:id},"86400s")));
        }
        return j({ok:true,removed});
      });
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
        const lastMessage=last?{id:last.id,from:last.from,to:last.to,text:String(last.text||"").slice(0,160),mediaType:last.mediaType||"",callType:last.callType,callStatus:last.callStatus,ts:last.ts,deliveredAt:last.deliveredAt,readAt:Number(last.readAt)||0}:null;
        // غير المقروء: رسائل الطرف الآخر المرئية لي فقط (visible تستبعد
        // المحذوفة للجميع والمخفية عني) عدا إشارات المكالمات، وما لم تُعلَّم
        // مقروءة بعد؛ القراءة تُحفظ في read وreadAt معًا (انظر تعليم القراءة).
        const unreadCount=visible.filter(m=>m.from===peer && m.to===s.username &&
          m.mediaType!=="call-signal" && !m.read && !(Number(m.readAt)>0)).length;
        summaries.push({user:{username:user.username,displayName:user.displayName,fullName:user.fullName,avatar:user.avatar,isOnline:user.isOnline,lastSeen:user.lastSeen},lastMessage,unreadCount});
      }
      return j({ok:true,summaries,hiddenPeers});
    }

    if(url.pathname==="/api/history" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token"));
      if(!s)return j({ok:false},401);
      const peer=url.searchParams.get("with");
      if(!await this.canCommunicate(s.username,peer))return j({ok:false},403);
      const key=[s.username,peer].sort().join(":"),store=this.ctx.storage;
      const view=await store.get("chat-view:"+s.username+":"+peer)||{};
      const floor=Number(view.historyFloor||0);
      const last=Number(await store.get("historySeq:"+key)||0);
      const recent=await store.get("messages:"+key)||[];
      const all=(await this.visibleChatMessages(recent,s.username,peer)).filter(m=>m.mediaType!=="call-signal");
      const before=url.searchParams.get("before");
      let seq=last,items=[];
      if(before?.startsWith("h:")){
        seq=Number(before.slice(2));
        if(!Number.isSafeInteger(seq)||seq<0||seq>last)return j({ok:false},400);
      }else{
        const end=all.findIndex(m=>m.id===before);
        if(end<0)return j({ok:false,error:"حدّث المحادثة"},409);
        items=all.slice(Math.max(0,end-30),end);
        if(end>30)return j({ok:true,messages:items,before:items[0].id});
      }
      const hidden=new Set(view.hiddenIds||[]);
      let bytes=0;
      for(let n=0;seq>floor&&items.length<30&&n<60&&bytes<1000000;n++){
        const m=await store.get("history:"+key+":"+seq--);
        if(m&&!hidden.has(m.id)&&!m.deletedForEveryone){items.unshift(m);bytes+=m.media?.length||0;}
      }
      return j({ok:true,messages:items,before:seq>floor?"h:"+seq:null});
    }
    if(url.pathname==="/api/conversation" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token")||"");
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const other=String(url.searchParams.get("with")||"").trim().toLowerCase();
      if(!await this.canCommunicate(s.username,other))return j({ok:false,error:"المحادثات متاحة للأصدقاء فقط"},403);
      const key=[s.username,other].sort().join(":");
      return this.serializeWrite("messages:"+key,async()=>{
        const messages=await this.ctx.storage.get(`messages:${key}`)||[];

        let changed=this.finishExpiredCallEvents(messages);
        for(const m of messages){
          if(m.to===s.username && !m.deliveredAt){
            m.deliveredAt=Date.now();
            changed=true;
          }
        }

        const visible=await this.visibleChatMessages(messages,s.username,other);
        // تعليم القراءة صريح فقط (markRead=1 عند فتح المحادثة فعليًا): الجلب
        // العادي لا يعلّم شيئًا، لأن الموقع يجلب المحادثات دوريًا في الخلفية
        // لالتقاط إشارات المكالمات، ولو علّم الجلبُ القراءةَ لصُفّر عدّاد غير
        // المقروء وأُرسلت إيصالات قراءة دون فتح أي محادثة. تُعلَّم الرسائل
        // المرئية الواردة من الطرف الآخر فقط، فلا تُحتسب المخفية/المحذوفة
        // مقروءة ولا تتأثر رسائلي أنا.
        let newlyRead=false;
        if(url.searchParams.get("markRead")==="1"&&!(await this.user(s.username))?.disableReads){
          const now=Date.now();
          for(const m of visible){
            if(m.from!==other || m.to!==s.username || m.mediaType==="call-signal")continue;
            if(m.read&&Number(m.readAt)>0)continue;
            newlyRead=true;
            m.read=true;
            if(!(Number(m.readAt)>0))m.readAt=now;
            changed=true;
          }
        }

        if(changed){
          await this.saveMessages(key,messages);
        }
        if(newlyRead){
          const target=this.findUser(other);if(target)this.send(target,{type:"read",from:s.username});
        }

        const page=visible.slice(-200);
        const first=page.find(m=>m.mediaType!=="call-signal");
        const history=visible.length>200||!!await this.ctx.storage.get("historySeq:"+key);
        return j({ok:true,messages:page,before:history&&first?first.id:null});
      });
    }

    
    if(url.pathname==="/api/post-react" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const post=await this.ctx.storage.get(`post:${body.postId}`);
      if(!post)return j({ok:false,error:"المنشور غير موجود"},404);
      if(post.archived || !await this.canSeePost(s.username,post))return j({ok:false,error:"المنشور غير متاح"},403);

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
        await this.addNotification(post.author,{
          id:crypto.randomUUID(),type:"reaction",reaction,from:s.username,
          postId:post.id,createdAt:Date.now(),read:false});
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
      if(post.archived || !await this.canSeePost(s.username,post))return j({ok:false,error:"المنشور غير متاح"},403);

      let saved=await this.ctx.storage.get(`saved:${s.username}`)||[];
      const exists=saved.includes(post.id);

      if(exists)saved=saved.filter(x=>x!==post.id);
      else saved.push(post.id);

      await this.ctx.storage.put(`saved:${s.username}`,saved.slice(-300));
      if(exists){
        const map=await this.savedCollectionMap(s.username);
        if(map[post.id]){delete map[post.id];
          await this.ctx.storage.put(`savedCollectionOf:${s.username}`,map);}
      }
      return j({ok:true,saved:!exists});
    }

    if(url.pathname==="/api/saved-posts" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token")||"");
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const ids=await this.ctx.storage.get(`saved:${s.username}`)||[];
      const collections=await this.savedCollections(s.username);
      const collectionIds=new Set(collections.map(c=>c.id));
      const map=await this.savedCollectionMap(s.username);
      const posts=[];

      for(const id of [...ids].reverse()){
        const p=await this.ctx.storage.get(`post:${id}`);
        if(!p || p.archived || !await this.canSeePost(s.username,p))continue;
        const visible=await this.visiblePost(p,s.username);
        if(visible)posts.push({...visible,authorInfo:await this.publicUser(p.author),
          savedByMe:true,
          collectionId:collectionIds.has(map[id])?map[id]:null});
      }

      return j({ok:true,posts,
        collections:await this.savedCollectionsWithCounts(s.username)});
    }

    if(url.pathname==="/api/saved-collections" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token")||"");
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      return j({ok:true,collections:await this.savedCollectionsWithCounts(s.username)});
    }

    if(url.pathname==="/api/saved-collections" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      if(typeof body.name!=="string")
        return j({ok:false,error:"اسم المجموعة غير صحيح"},400);
      const name=body.name.trim().replace(/\s+/g," ");
      if(!name || name.length>40 || /[\u0000-\u001f\u007f]/.test(name))
        return j({ok:false,error:"اسم المجموعة يجب أن يكون بين 1 و40 حرفًا"},400);
      const collections=await this.savedCollections(s.username);
      if(collections.length>=30)
        return j({ok:false,error:"وصلت إلى حد المجموعات الأقصى (30 مجموعة)"},400);
      if(collections.some(c=>c.name.toLowerCase()===name.toLowerCase()))
        return j({ok:false,error:"توجد مجموعة بهذا الاسم بالفعل"},409);
      const collection={id:crypto.randomUUID(),name,createdAt:Date.now()};
      collections.push(collection);
      await this.ctx.storage.put(`savedCollections:${s.username}`,collections);
      return j({ok:true,collection:{...collection,count:0},
        collections:await this.savedCollectionsWithCounts(s.username)});
    }

    // Assigning a post to a collection also saves it if it was not saved
    // yet (documented contract choice); collectionId null unassigns while
    // keeping the post saved.
    if(url.pathname==="/api/saved-collections-assign" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const postId=String(body.postId||"");
      if(!postId)return j({ok:false,error:"المنشور غير محدد"},400);
      if(body.collectionId!==null && typeof body.collectionId!=="string")
        return j({ok:false,error:"المجموعة غير صحيحة"},400);
      const collectionId=body.collectionId||null;
      const collections=await this.savedCollections(s.username);
      if(collectionId && !collections.some(c=>c.id===collectionId))
        return j({ok:false,error:"المجموعة غير موجودة"},404);
      const post=await this.ctx.storage.get(`post:${postId}`);
      if(!post)return j({ok:false,error:"المنشور غير موجود"},404);
      if(post.archived || !await this.canSeePost(s.username,post))
        return j({ok:false,error:"المنشور غير متاح"},403);
      let saved=await this.ctx.storage.get(`saved:${s.username}`)||[];
      if(!saved.includes(postId)){
        saved.push(postId);
        await this.ctx.storage.put(`saved:${s.username}`,saved.slice(-300));
      }
      const map=await this.savedCollectionMap(s.username);
      if(collectionId)map[postId]=collectionId;else delete map[postId];
      await this.ctx.storage.put(`savedCollectionOf:${s.username}`,map);
      return j({ok:true,postId,collectionId,saved:true,
        collections:await this.savedCollectionsWithCounts(s.username)});
    }

    if(url.pathname==="/api/saved-collections-delete" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const id=String(body.id||body.collectionId||"");
      if(!id)return j({ok:false,error:"المجموعة غير محددة"},400);
      const collections=await this.savedCollections(s.username);
      if(!collections.some(c=>c.id===id))
        return j({ok:false,error:"المجموعة غير موجودة"},404);
      await this.ctx.storage.put(`savedCollections:${s.username}`,
        collections.filter(c=>c.id!==id));
      // Posts stay saved, just without a collection.
      const map=await this.savedCollectionMap(s.username);
      for(const postId of Object.keys(map))if(map[postId]===id)delete map[postId];
      await this.ctx.storage.put(`savedCollectionOf:${s.username}`,map);
      return j({ok:true,id,deleted:true,
        collections:await this.savedCollectionsWithCounts(s.username)});
    }

    if(url.pathname==="/api/post-share" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const source=await this.ctx.storage.get(`post:${body.postId}`);
      if(!source)return j({ok:false,error:"المنشور غير موجود"},404);
      if(source.archived || !await this.canSeePost(s.username,source))return j({ok:false,error:"المنشور غير متاح"},403);
      if(!await this.canRevealInteraction(s.username,source.author))return j({ok:false,error:"الحساب المخفي لا يشارك منشور غير صديق"},403);

      const id=crypto.randomUUID();
      if(source.audience&&source.audience!=="public")return j({ok:false,error:"لا يمكن مشاركة منشور محدود الجمهور"},403);
      const shareText=String(body.text||"").trim().slice(0,1000);
      const post={
        id,
        author:s.username,
        text:shareText,
        image:"",
        createdAt:Date.now(),
        likes:[],
        comments:[],
        reactions:{},
        mentions:await this.notifyMentions({from:s.username,text:shareText,
          postId:id,postAuthor:s.username,exclude:[source.author]}),
        sharedPostId:source.id,
        sharedFrom:source.author
      };

      await this.ctx.storage.put(`post:${id}`,post);
      await this.updateIndex([id]);
      await this.enqueuePostNotifications(post);

      if(source.author!==s.username){
        await this.addNotification(source.author,{
          id:crypto.randomUUID(),type:"share",from:s.username,
          postId:source.id,createdAt:Date.now(),read:false});
      }

      return j({ok:true,post:await this.visiblePost(post,s.username)});
    }

    if(url.pathname==="/api/comment-reply" && request.method==="POST"){
      const s=await this.session(String(body.token||""));
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);

      const post=await this.ctx.storage.get(`post:${body.postId}`);
      if(!post)return j({ok:false,error:"المنشور غير موجود"},404);
      if(post.archived || !await this.canSeePost(s.username,post))return j({ok:false,error:"المنشور غير متاح"},403);

      const text=String(body.text||"").trim().slice(0,1000);
      if(!text)return j({ok:false,error:"اكتب ردًا"},400);

      const comment=(post.comments||[]).find(c=>c.id===body.commentId);
      if(!comment)return j({ok:false,error:"التعليق غير موجود"},404);

      const reply={
        id:crypto.randomUUID(),
        author:s.username,
        text,
        createdAt:Date.now(),
        mentions:[]
      };
      reply.mentions=await this.notifyMentions({from:s.username,text,
        postId:post.id,commentId:comment.id,postAuthor:post.author,
        exclude:[comment.author,post.author]});
      comment.replies=comment.replies||[];
      comment.replies.push(reply);

      await this.ctx.storage.put(`post:${post.id}`,post);
      if(comment.author!==s.username && await this.user(comment.author) && !await this.isBlockedBetween(s.username,comment.author)){
        await this.addNotification(comment.author,{
          id:crypto.randomUUID(),type:"comment-reply",from:s.username,
          postId:post.id,commentId:comment.id,createdAt:Date.now(),read:false});
      }
      return j({ok:true,reply:{...reply,pinned:false}});
    }

    // Advanced search: people + posts (all|posts|people|videos|photos).
    // Privacy: blocked (either way), muted-by-me, hidden-post, archived,
    // scheduled-unpublished and private/hidden-author content never appear;
    // hidden accounts are not discoverable. At most 30 of each.
    if(url.pathname==="/api/search-advanced" && request.method==="GET"){
      const s=await this.session(url.searchParams.get("token")||"");
      if(!s)return j({ok:false,error:"الجلسة منتهية"},401);
      const rawQ=String(url.searchParams.get("q")||"");
      if(rawQ.length>100)return j({ok:false,error:"نص البحث طويل جدًا (100 حرف كحد أقصى)"},400);
      const q=rawQ.trim().toLowerCase();
      const type=String(url.searchParams.get("type")||"all").toLowerCase();
      if(!["all","posts","people","videos","photos"].includes(type))
        return j({ok:false,error:"نوع البحث غير صحيح"},400);
      if(!q)return j({ok:true,people:[],posts:[]});
      const muted=await this.mutedUsers(s.username);
      const people=[];
      if(type==="all" || type==="people"){
        const names=await this.ctx.storage.get("usernames")||[];
        for(const name of names){
          if(people.length>=30)break;
          if(name!==s.username && muted.includes(name))continue;
          const u=await this.publicUser(name);
          if(!u || (u.accountHidden && u.username!==s.username) ||
            await this.isBlockedBetween(s.username,u.username))continue;
          if(u.username.includes(q) ||
            String(u.fullName||"").toLowerCase().includes(q) ||
            String(u.displayName||"").toLowerCase().includes(q))
            people.push({...u,friendState:await this.friendState(s.username,u.username),
              mutedByMe:false});
        }
      }
      const posts=[];
      if(type!=="people"){
        await this.publishDueScheduledPosts();
        const hidden=await this.hiddenPostIds(s.username);
        const saved=await this.ctx.storage.get(`saved:${s.username}`)||[];
        const ids=await this.ctx.storage.get("postIds")||[];
        const authorCache=new Map();
        const authorInfoOf=async author=>{
          if(!authorCache.has(author))authorCache.set(author,await this.publicUser(author));
          return authorCache.get(author);
        };
        for(const id of [...ids].reverse()){
          if(posts.length>=30)break;
          if(hidden.includes(id))continue;
          const raw=await this.ctx.storage.get(`post:${id}`);
          if(!raw || raw.archived===true || raw.scheduled===true)continue;
          if(raw.author!==s.username && muted.includes(raw.author))continue;
          const isVideo=!!raw.video ||
            /(?:youtube\.com\/(?:watch|shorts\/|live\/|embed\/)|youtu\.be\/)/i.test(String(raw.text||""));
          if(type==="videos" && !isVideo)continue;
          if(type==="photos" && !raw.image)continue;
          if(!await this.canSeePost(s.username,raw))continue;
          const authorInfo=await authorInfoOf(raw.author);
          const haystack=[raw.text||"",raw.author||"",
            authorInfo?.fullName||"",authorInfo?.displayName||"",
            raw.poll?.question||""].join(" ").toLowerCase();
          if(!haystack.includes(q))continue;
          const visible=await this.visiblePost(raw,s.username);
          if(!visible)continue;
          const members=postReactionMembers(visible);
          posts.push({...visible,authorInfo,
            likeCount:(visible.likes||[]).length,
            reactionCount:members.size,
            commentCount:(visible.comments||[]).length,
            likedByMe:(visible.likes||[]).includes(s.username),
            myReaction:members.get(s.username)||"",
            savedByMe:saved.includes(visible.id),
            sharedPost:visible.sharedPost||null});
        }
      }
      return j({ok:true,people,posts});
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
        if(!target || target.archived || !await this.canSeePost(s.username,target))return j({ok:false,error:"المحتوى غير متاح"},404);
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
            else if(key==="feedCopy"){
              if(this.env.FEED_DB)await this.env.FEED_DB.prepare("DELETE FROM feed_blocks WHERE generation=?").bind(value.generation).run();
              await this.ctx.storage.delete(key);
            }
            else if(key==="olderCount"||key.startsWith("olderPosts:"))await this.ctx.storage.delete(key);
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
        list.push({username:u.username,verified:!!u.verified,displayName:u.displayName||u.fullName||u.username,avatar:u.avatar||"",banned:!!u.banned,disabled:!!u.disabled,role:await this.roleFor(u.username),createdAt:u.createdAt||0});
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
      if(action==="verify"||action==="unverify"){
        if(auth.role!=="super_admin")return j({ok:false,error:"للمالك فقط"},403);
        const key="user:"+target,user=await this.ctx.storage.get(key);
        if(!user)return j({ok:false},404);
        user.verified=action==="verify";
        await this.ctx.storage.put(key,user);return j({ok:true});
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
        await this.updateIndex([],id);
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

      const friendNote=await this.addNotification(target,{id:crypto.randomUUID(),
        type:"friend-request",from:s.username,createdAt:now,read:false},300);

      const targetWs=friendNote?this.findUser(target):null;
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
        const acceptedNote=await this.addNotification(other,{id:crypto.randomUUID(),
          type:"friend-accepted",from:s.username,createdAt:acceptedAt,read:false},300);

        const otherWs=acceptedNote?this.findUser(other):null;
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

    const protocols=(request.headers.get("Sec-WebSocket-Protocol")||"").split(",").map(x=>x.trim());
    const useProtocol=protocols.includes("atta-v1");
    const token=(useProtocol?protocols.find(p=>p.startsWith("auth."))?.slice(5):"")||url.searchParams.get("token")||bearerToken(request);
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

    return new Response(null,{status:101,webSocket:client,headers:useProtocol?{"Sec-WebSocket-Protocol":"atta-v1"}:{}});
  }


  // Copy closed blocks only. A failed or interrupted copy never changes local availability.
  async syncFeedIndex(){
    const db=this.env.FEED_DB,store=this.ctx.storage;
    if(!db||await this.resetActive())return;
    const count=Number(await store.get("olderCount")||0);
    let state=await store.get("feedCopy");
    if(!state)state={generation:crypto.randomUUID(),copied:0};
    if(state.copied>=count)return;
    const end=Math.min(state.copied+20,count);
    for(let n=state.copied+1;n<=end;n++){
      const ids=await store.get("olderPosts:"+n);
      if(!Array.isArray(ids)||ids.length!==100)return;
      const serialized=JSON.stringify(ids);
      await db.prepare("INSERT OR REPLACE INTO feed_blocks(generation,block_no,ids) VALUES (?,?,?)").bind(state.generation,n,serialized).run();
      const row=await db.prepare("SELECT ids FROM feed_blocks WHERE generation=? AND block_no=?").bind(state.generation,n).first();
      if(row?.ids!==serialized||await this.resetActive())return;
      await store.put("feedCopy",{generation:state.generation,copied:n});
    }
  }
  async readFeedBlock(n){
    if(this.env.FEED_DB){
      const state=await this.ctx.storage.get("feedCopy");
      if(state&&n<=state.copied){
        try{
          const row=await this.env.FEED_DB.prepare("SELECT ids FROM feed_blocks WHERE generation=? AND block_no=?").bind(state.generation,n).first();
          const ids=JSON.parse(row?.ids);
          if(Array.isArray(ids)&&ids.length===100&&ids.every(id=>typeof id==="string"))return ids;
        }catch{ /* Fall back to the original copy during D1 outages. */ }
      }
    }
    return await this.ctx.storage.get("olderPosts:"+n)||[];
  }
  // Maintain a bounded hot index. Older blocks are read only by paged clients.
  async serializeWrite(key,operation){
    const previous=this.writes.get(key)||Promise.resolve();
    const current=previous.catch(()=>{}).then(operation);
    this.writes.set(key,current);
    try{return await current;}
    finally{if(this.writes.get(key)===current)this.writes.delete(key);}
  }
  updateIndex(add=[],remove=null){
    return this.serializeWrite("postIds",async()=>{
      const latest=await this.ctx.storage.get("postIds")||[];
      const ids=latest.filter(id=>id!==remove);
      for(const id of add)if(!ids.includes(id))ids.push(id);
      await this.savePostIds(ids);
    });
  }
  async savePostIds(ids){
    while(ids.length>500){
      const n=Number(await this.ctx.storage.get("olderCount")||0)+1;
      await this.ctx.storage.put("olderPosts:"+n,ids.splice(0,100));
      await this.ctx.storage.put("olderCount",n);
    }
    await this.ctx.storage.put("postIds",ids);
  }
  async saveMessages(key,items){
    const storage=this.ctx.storage;
    if(items.length>300){
      let seq=Number(await storage.get("historySeq:"+key)||0);
      for(const item of items.splice(0,items.length-300)){
        if(item.mediaType==="call-signal"||item.deletedForEveryone)continue;
        await storage.put("history:"+key+":"+(++seq),item);
      }
      await storage.put("historySeq:"+key,seq);
    }
    await storage.put("messages:"+key,items);
  }
  async visibleChatMessages(messages,viewer,other){
    const view=await this.ctx.storage.get(`chat-view:${viewer}:${other}`);
    const hidden=new Set(view?.hiddenIds||[]);
    return messages.filter(m=>!m.deletedForEveryone && (m.mediaType==="call-signal" || !hidden.has(m.id)));
  }

  async deliverPendingMessages(username, ws){
    try{
      for(const peer of await this.friends(username)){
        const key="messages:"+[peer,username].sort().join(":");
        await this.serializeWrite(key,async()=>{
        const listValue=await this.ctx.storage.get(key);
        if(!Array.isArray(listValue))return;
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
          await this.ctx.storage.put(key,listValue);
        }
        });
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
      if(pu && pu.isOnline && !users.some(x=>x.username===pu.username))users.push(pu);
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
  async recordCallEvent(from,to,event,locked=false){
    if(!locked)return this.serializeWrite("messages:"+[from,to].sort().join(":"),()=>this.recordCallEvent(from,to,event,true));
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
      if(changed)await this.saveMessages(key,messages);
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
          // Always attach a system notification to call-request, even when
          // the overlay card is enabled: if Honor/Android killed the app
          // process, a data-only push may never wake it and the call never
          // rings. In background the system rings/displays this; in
          // foreground FCM hands data to the app, which posts the branded
          // card with the same tag, so there is no duplicate ring.
          if(fcmData.type==='call-request'){
            android.notification={
              channel_id:'alatta_incoming_call_v3',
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
      'comment-reply','follow','share','new-post','mention'].includes(event.type))return;
    this.ctx.waitUntil(this.trackOperation(()=>this.deliverUserPush(to,event)));
  }

  async deliverUserPush(to,event){
    // Preferences gate push as well as stored notifications; call push uses
    // scheduleCallPush/deliverCallPush and is never muted here.
    if(!await this.notificationAllowed(to,event.type,event.from))return;
    if(event.type==="chat"){
      const key="messages:"+[event.from,to].sort().join(":"),messages=await this.ctx.storage.get(key)||[];
      const visible=await this.visibleChatMessages(messages,to,event.from);
      if(!visible.some(m=>m.id===event.eventId && m.from===event.from && m.to===to && m.mediaType!=="call-signal"))return;
    }
    if(event.type==="new-post"){
      const recipient=await this.user(to),post=await this.ctx.storage.get(`post:${event.postId}`);
      if(!recipient || recipient.banned || recipient.disabled || !post || post.archived ||
        post.author!==event.from || !await this.canSeePost(to,post))return;
    }
    const sender=await this.user(event.from||"");
    const anonymous=!!sender?.accountHidden && ["like","reaction","comment","comment-reply","mention"].includes(event.type);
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

  // Membership is attached to authenticated sockets and disappears on disconnect.
  leaveMeet(ws){
    const meta=this.meta(ws),room=meta.meet;
    if(!room)return;
    this.setMeta(ws,{...meta,meet:null});
    for(const peer of this.sockets()){
      const attachment=this.meta(peer);
      if(peer===ws||attachment.meet?.id!==room.id)continue;
      const ended=room.owner===meta.user;
      if(ended)this.setMeta(peer,{...attachment,meet:null});
      this.send(peer,{type:"meet",action:ended?"ended":"left",id:room.id,from:meta.user});
    }
  }
  async meetPacket(ws,msg){
    const meta=this.meta(ws),from=meta.user,action=msg.action;
    const fail=message=>this.send(ws,{type:"meet",action:"error",message});
    if(action==="leave"){this.leaveMeet(ws);return;}
    if(action==="open"){
      if(meta.meet)return fail("غادر الغرفة الحالية أولاً");
      const mode=msg.mode==="live"?"live":"call",id=crypto.randomUUID();
      const invited=[...new Set(Array.isArray(msg.invited)?msg.invited:[])].slice(0,mode==="live"?8:3);
      if(!invited.length)return fail("اختر أصدقاء لدعوتهم");
      for(const target of invited)if(typeof target!=="string"||!await this.canCommunicate(from,target))return fail("الدعوات متاحة للأصدقاء فقط");
      if(this.meta(ws).meet)return;
      const meet={owner:from,mode,id,invited};
      this.setMeta(ws,{...meta,meet});
      this.send(ws,{type:"meet",action:"ready",id,mode,owner:from,peers:[]});
      for(const target of invited)this.sendToUser(target,{type:"meet",action:"invite",id,mode,owner:from});
      return;
    }
    const sockets=()=>this.sockets().filter(p=>this.meta(p).meet?.id===msg.id);
    if(typeof msg.id!=="string"||msg.id.length!==36)return;
    if(action==="join"){
      const host=sockets().find(p=>this.meta(p).user===this.meta(p).meet.owner);
      const room=host&&this.meta(host).meet;
      if(meta.meet||!room?.invited.includes(from)||!await this.canCommunicate(from,room.owner))return fail("انتهت الدعوة");
      for(const peer of sockets())if(await this.isBlockedBetween(from,this.meta(peer).user))return fail("تعذر الانضمام");
      const members=sockets();
      if(!members.includes(host)||this.meta(ws).meet||members.some(p=>this.meta(p).user===from))return fail("الغرفة غير متاحة");
      this.setMeta(ws,{...meta,meet:{id:room.id,owner:room.owner,mode:room.mode}});
      this.send(ws,{type:"meet",action:"ready",id:room.id,mode:room.mode,owner:room.owner,peers:members.map(p=>this.meta(p).user)});
      for(const p of members)this.send(p,{type:"meet",action:"joined",id:room.id,from});
      return;
    }
    const room=meta.meet;
    if(!room||room.id!==msg.id)return;
    if(action==="comment"){
      const text=String(msg.text||"").trim().slice(0,280);
      if(!text||Date.now()-Number(meta.lastComment||0)<600)return;
      this.setMeta(ws,{...meta,lastComment:Date.now()});
      for(const p of sockets())this.send(p,{type:"meet",action,id:room.id,from,text});
      return;
    }
    if(!["offer","answer","ice"].includes(action)||typeof msg.value!=="string"||msg.value.length>48000)return;
    const target=sockets().find(p=>this.meta(p).user===msg.to);
    if(!target||target===ws||room.mode==="live"&&from!==room.owner&&msg.to!==room.owner)return;
    if(room.mode==="live"&&((action==="offer"&&from!==room.owner)||(action==="answer"&&from===room.owner)))return;
    this.send(target,{type:"meet",action,id:room.id,from,value:msg.value});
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

    if(msg.type==="meet")return this.meetPacket(ws,msg);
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

      return this.serializeWrite("messages:"+[from,to].sort().join(":"),async()=>{
        let result=null;
        if(callEvent&&CALL_STATE_TYPES.has(callEvent.type)){
          result=await this.recordCallEvent(from,to,callEvent,true);
          if(!result.applied&&!result.duplicate){
            this.send(ws,{...payload,stored:false,delivered:false,applied:false});
            return;
          }
        }

        const key=[from,to].sort().join(":");
        const list=await this.ctx.storage.get(`messages:${key}`)||[];
        list.push(payload);
        await this.saveMessages(key,list);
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
      });
    }

    if(msg.type==="typing"){
      if(!await this.canCommunicate(from,String(msg.to||'').trim().toLowerCase()))return;
      const target=this.findUser(String(msg.to||"").trim().toLowerCase());
      if(target)this.send(target,{type:"typing",from,active:!!msg.active});return;
    }

    if(msg.type==="read"){
      if((await this.user(from))?.disableReads)return;
      const other=String(msg.with||"").trim().toLowerCase();
      if(!await this.canCommunicate(from,other))return;
      const key=[from,other].sort().join(":");
      return this.serializeWrite("messages:"+key,async()=>{
        const list=await this.ctx.storage.get(`messages:${key}`)||[];
        const now=Date.now();
        let updated=false;
        for(const m of await this.visibleChatMessages(list,from,other)){
          if(m.to!==from||m.mediaType==="call-signal"||m.read)continue;
          updated=true;m.read=true;m.readAt=now;
        }
        if(!updated)return;
        await this.ctx.storage.put(`messages:${key}`,list);
        const target=this.findUser(other);if(target)this.send(target,{type:"read",from});return;
      });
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
    this.leaveMeet(ws);
    const user=this.meta(ws).user;
    if(user && await this.session(this.meta(ws).token))await this.ctx.storage.put(`lastSeen:${user}`,Date.now());
    await this.broadcastUsers();
  }
  async webSocketError(ws){
    return this.webSocketClose(ws);
  }
}


const BRAND_ICONS={"/brand/icon-512.png": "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", "/brand/icon-192.png": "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", "/brand/icon-512-maskable.png": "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"};
export default {
  async scheduled(controller,env,ctx){
    // Cloudflare Cron only; never runs from a browser request.
    if(controller.cron!=='*/5 * * * *')return;
    // نشر المنشورات المجدولة المستحقة عبر RPC مباشر على الـ Durable Object؛
    // لا يوجد endpoint داخلي يمكن الوصول إليه أو تزويره من الخارج، ولا يرتبط
    // هذا ببوابة كتالوج القنوات التالية.
    ctx.waitUntil((async()=>{
      const roomId=env.SIGNALING.idFromName("global-room");
      await env.SIGNALING.get(roomId).publishDueScheduledPosts();
      if(env.FEED_DB)await env.SIGNALING.get(roomId).syncFeedIndex();
    })().catch(err=>console.error("Scheduled posts publish failed",err)));
    if(env.YTV_SOURCE_MANIFEST)ctx.waitUntil(
      env.SIGNALING.get(env.SIGNALING.idFromName("global-room")).refreshCatalogSources()
        .catch(()=>console.error("Catalog source manifest unavailable or invalid")));
    if(env.CLOUD_CATALOG_AUTO_ENABLED!=='yes')return;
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
    if(url.pathname==="/catalog-source-config.json" && request.method==="GET"){
      if(env.YTV_SOURCE_MANIFEST){
        try{
          const config=await env.SIGNALING.get(env.SIGNALING.idFromName("global-room")).publishedCatalogSources();
          if(config)return Response.json(config,{headers:{"Cache-Control":"no-store"}});
        }catch{ /* use bundled config */ }
      }
      return env.ASSETS.fetch(request);
    }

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
        version:"V14.07-Sizes"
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
