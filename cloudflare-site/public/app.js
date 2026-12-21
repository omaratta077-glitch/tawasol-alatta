
(()=>{
const $=id=>document.getElementById(id);
function fbDialog({title,message="",fields=[],confirmText="تأكيد",chips=null}){
  return new Promise(resolve=>{
    const overlay=document.createElement("div");
    overlay.className="fb-dialog-overlay";
    const card=document.createElement("div");
    card.className="fb-dialog-card";
    const h=document.createElement("h3");h.textContent=title;card.append(h);
    if(message){const p=document.createElement("p");p.className="fb-dialog-message";p.textContent=message;card.append(p);}
    const inputs=[];
    if(chips){
      const wrap=document.createElement("div");wrap.className="fb-dialog-chips";
      chips.forEach(c=>{
        const b=document.createElement("button");b.type="button";b.className="fb-dialog-chip";b.textContent=c.label;
        b.onclick=()=>{cleanup();resolve(c.value);};
        wrap.append(b);
      });
      card.append(wrap);
    }
    fields.forEach(f=>{
      if(f.label){const l=document.createElement("label");l.className="fb-dialog-label";l.textContent=f.label;card.append(l);}
      const input=document.createElement("input");
      input.className="fb-dialog-input";
      input.placeholder=f.placeholder||"";
      input.value=f.value||"";
      if(f.readonly)input.readOnly=true;
      inputs.push(input);card.append(input);
    });
    const actions=document.createElement("div");actions.className="fb-dialog-actions";
    const cancel=document.createElement("button");cancel.type="button";cancel.className="fb-dialog-cancel";cancel.textContent="إلغاء";
    cancel.onclick=()=>{cleanup();resolve(null);};
    actions.append(cancel);
    if(!chips){
      const ok=document.createElement("button");ok.type="button";ok.className="fb-dialog-ok";ok.textContent=confirmText;
      ok.onclick=()=>{const vals=inputs.map(i=>i.value.trim());cleanup();resolve(vals);};
      actions.append(ok);
    }
    card.append(actions);
    overlay.append(card);
    overlay.addEventListener("click",e=>{if(e.target===overlay){cleanup();resolve(null);}});
    function cleanup(){overlay.remove();}
    document.body.append(overlay);
    inputs[0]?.focus();
  });
}

const youtubePostMarker=/^\[\[alatta-youtube(-short)?:([A-Za-z0-9_-]{11})\]\][ \t]*$/m;
function youtubePostInfo(text){
  const raw=String(text||'');
  const match=raw.match(youtubePostMarker);
  return {id:match?match[2]:'',short:!!(match&&match[1]),text:raw.replace(youtubePostMarker,'').replace(/\n{3,}/g,'\n\n').trim()};
}
// تشغيل YouTube في الخلفية: لا نوقف iframe عند تبديل التبويب أبدًا،
// فيستمر ما دام المتصفح يسمح. لكن حدود المنصة صريحة: PiP وقفل الشاشة
// وتشغيل الخلفية على الهاتف يتحكم فيها المتصفح وYouTube نفسه داخل
// iframe، ولا تستطيع الصفحة فرضها أو تجاوزها؛ زر PiP الخاص بنا
// وMedia Session يعملان على فيديوهات المنشورات المرفوعة فقط.
function youtubePostFrame(post){
  const info=youtubePostInfo(post.text),id=info.id;
  if(!id)return '';
  return `<div class="atta-youtube-post-media${info.short?' atta-youtube-reel-media':''}" data-youtube-post="${esc(post.id)}">
    <button class="atta-youtube-post-play" data-youtube-post-play="${esc(post.id)}" data-youtube-id="${id}" type="button" aria-label="تشغيل الفيديو داخل المنشور">
      <img loading="lazy" decoding="async" alt="معاينة الفيديو" data-watch-thumbnail="${id}" data-thumb-quality="max" src="https://i.ytimg.com/vi/${id}/maxresdefault.jpg">
      <span aria-hidden="true">▶</span>
    </button>
  </div>`;
}
function fitPostThumbnail(event){
  const image=event.target;
  if(image?.dataset?.watchThumbnail&&image.dataset.thumbQuality==='max'&&(event.type==='error'||image.naturalWidth<320)){
    image.dataset.thumbQuality='fallback';image.src='https://i.ytimg.com/vi/'+image.dataset.watchThumbnail+'/mqdefault.jpg';
  }
}
document.addEventListener('load',fitPostThumbnail,true);document.addEventListener('error',fitPostThumbnail,true);
// لا نزرع إطار يوتيوب داخل بطاقة الموجز: الإطار يبتلع سحب التمرير
// العمودي فيقف تمرير الرئيسية عند الفيديو. النقر يفتح العارض دائمًا
// عبر bindPostMedia.


let token="",me=null,ws=null,reconnectTimer=null,syncTimer=null,lastConversationSignature="";
let callSignalPollTimer=null,callSignalPollBusy=false;
let callFallbackScanBusy=false;
const handledCallSignalIds=new Set();
let viewedProfileUsername="";
let viewedFriendState="none";
let selectedUser="",selectedGroup=null,users=[],groups=[],chatFriends=[];
let pc=null,localStream=null,currentCallType="video",incomingFrom="";
let videoSender=null,audioSender=null,remoteMediaStream=null;
let callState="idle",activeCallId="",activeCallPeer="",outgoingCallTimer=null;

let pendingIceCandidates=[];


let rtcConfig={
  iceServers:(window.TAWASOL_CONFIG?.iceServers)||[
    {urls:"stun:stun.cloudflare.com:3478"},
    {urls:"stun:stun.l.google.com:19302"}
  ],
  iceTransportPolicy:"all"
};

let turnLoadedAt=0;
let turnCredentialTtlMs=0;
let turnReady=false;

async function ensureTurnIceServers(force=false){
  if(!token)return false;

  const now=Date.now();
  const refreshAt=Math.max(5*60*1000,Math.floor(turnCredentialTtlMs*.60));

  if(
    !force &&
    turnReady &&
    turnLoadedAt &&
    (now-turnLoadedAt)<refreshAt
  ){
    return true;
  }

  try{
    const d=await api(`/api/turn-credentials?token=${encodeURIComponent(token)}`);

    if(!Array.isArray(d.iceServers) || !d.iceServers.length){
      throw new Error("لم يتم استلام خوادم TURN");
    }

    rtcConfig={
      iceServers:d.iceServers,
      iceTransportPolicy:"all"
    };

    turnLoadedAt=Date.now();
    turnCredentialTtlMs=Number(d.ttl||86400)*1000;
    turnReady=true;

    console.log("TURN enabled",d.provider||"cloudflare");

    return true;
  }catch(err){
    console.warn("TURN unavailable; using STUN fallback",err?.message||err);

    rtcConfig={
      iceServers:(window.TAWASOL_CONFIG?.iceServers)||[
        {urls:"stun:stun.cloudflare.com:3478"},
        {urls:"stun:stun.l.google.com:19302"}
      ],
      iceTransportPolicy:"all"
    };

    turnReady=false;
    return false;
  }
}

async function api(path,opts={}){
  if(path.startsWith("/api/") && path.includes("token=")){
    const u=new URL(path,location.origin),credential=u.searchParams.get("token");
    if(credential){
      u.searchParams.delete("token");
      path=u.pathname+u.search;
      opts={...opts,headers:{...opts.headers,Authorization:"Bearer "+credential},cache:"no-store"};
    }
  }
  const read=(opts.method||"GET").toUpperCase()==="GET";
  const deadline=Date.now()+(opts.timeoutMs||20000);
  for(let attempt=0;;attempt++){
    const controller=new AbortController();
    const remaining=deadline-Date.now();
    if(remaining<=0)throw new Error("تأخر الاتصال بالخادم. أعد المحاولة.");
    const timer=setTimeout(()=>controller.abort(),remaining);
    let response;
    try{
      response=await fetch(path,{...opts,signal:opts.signal||controller.signal,
        headers:{"content-type":"application/json",...(opts.headers||{})}});
      const text=await response.text();
      let data;try{data=JSON.parse(text);}catch{throw new Error("تعذر قراءة استجابة الخادم. أعد المحاولة.");}
      if(!response.ok){const error=new Error(data.error||"حدث خطأ");error.status=response.status;error.code=data.code;throw error;}
      return data;
    }catch(error){
      if(read&&attempt===0&&!opts.signal&&error instanceof TypeError)continue;
      if(error.name==="AbortError")throw new Error("تأخر الاتصال بالخادم. أعد المحاولة.");
      if(error instanceof TypeError)throw new Error("انقطع الاتصال. تحقق من الإنترنت واضغط إعادة المحاولة.");
      throw error;
    }finally{clearTimeout(timer);}
  }
}


const SESSION_STORAGE_KEY="tawasol_alatta_session_v1";
let appSessionStarted=false;

function saveSession(sessionToken){
  try{
    localStorage.setItem(SESSION_STORAGE_KEY,JSON.stringify({
      token:sessionToken,
      savedAt:Date.now()
    }));
  }catch(err){
    console.warn("تعذر حفظ الجلسة",err);
  }
}

function clearSavedSession(){
  try{localStorage.removeItem(SESSION_STORAGE_KEY)}catch{}
}

function readSavedSession(){
  try{
    const raw=localStorage.getItem(SESSION_STORAGE_KEY);
    if(!raw)return null;
    const data=JSON.parse(raw);
    if(!data?.token)return null;
    return data;
  }catch{
    return null;
  }
}

async function startAuthenticatedApp(sessionToken,user=null){
  if(appSessionStarted)return;

  token=String(sessionToken||"");
  if(!token)throw new Error("الجلسة غير صالحة");

  if(!user){
    const d=await api(`/api/me?token=${encodeURIComponent(token)}`);
    user=d.user;
  }else{
    try{
      const d=await api(`/api/me?token=${encodeURIComponent(token)}`);
      user={...user,...d.user};
      if(!d.user?.role)user.role="user";
    }catch{
      // قد تبقي الجلسة المخزنة مؤقتًا الصفحات العادية متاحة دون اتصال؛ ولا تحفظ صلاحيات الإدارة أبدًا.
      user={...user,role:"user"};
    }
  }

  me=user;
  const canAdmin=["super_admin","moderator"].includes(me?.role);
  $("adminRailBtn")?.classList.toggle("hidden",!canAdmin);
  $("adminMoreBtn")?.classList.toggle("hidden",!canAdmin);
  viewedProfileUsername=me.username;
  appSessionStarted=true;
  saveSession(token);

  $("authView").classList.add("hidden");
  $("appView").classList.remove("hidden");

  renderProfile();
  $("homeAvatar").src=me.avatar||avatarFallback(me.fullName||me.displayName||me.username);
  // حمّل الملف الشخصي عند طلبه فقط؛ فهو غير مطلوب لعرض موجز الرئيسية.

  ensureTurnIceServers().catch(()=>{});

  // V13.60: اعرض الموجز الرئيسي أولًا، ثم حمّل اللوحات الثانوية تدريجيًا.
  connect();
  startCallSignalPolling();
  resetMessagesInbox();
  restorePostDraft();
  loadMutedUsers();
  loadScheduledPosts();
  const deepPostId=new URLSearchParams(location.search).get("post");
  if(deepPostId)notificationPostTarget=deepPostId;
  loadPosts().then(()=>{
    if(!deepPostId)return;
    const card=[...document.querySelectorAll("[data-post]")].find(el=>String(el.dataset.post||"")===String(deepPostId));
    if(card){
      card.classList.add("notification-target-highlight");
      card.scrollIntoView({behavior:"smooth",block:"center"});
      setTimeout(()=>card.classList.remove("notification-target-highlight"),2600);
    }
  }).catch(()=>{});

  const deferStartup=(fn,delay)=>setTimeout(()=>{
    try{ Promise.resolve(fn()).catch(()=>{}); }catch{}
  },delay);

  deferStartup(loadStories,120);
  deferStartup(loadDesktopSuggestions,240);
  deferStartup(loadGroups,360);
  deferStartup(loadChatContacts,480);
  deferStartup(loadFriendRequests,600);
  deferStartup(()=>{ startSocialSync(); askNotifications(); },750);
}

async function restoreSavedLogin(){
  const saved=readSavedSession();
  if(!saved?.token)return false;

  try{
    $("authMsg").textContent="جاري فتح حسابك...";
    await startAuthenticatedApp(saved.token);
    $("authMsg").textContent="";
    return true;
  }catch(err){
    console.warn("Saved login could not be restored",err);
    if(err.status===401 || err.status===403)clearSavedSession();
    token="";resetPostMedia();timelines.clear();conversationRequest++;clearStoryMedia();closeStoryViewer();$("securityDialog")?.close?.();
    me=null;
    appSessionStarted=false;
    $("appView").classList.add("hidden");
    $("authView").classList.remove("hidden");
    $("authMsg").textContent=err.message||"تعذر فتح الحساب. أعد المحاولة.";
    return false;
  }
}

function esc(s){
  return String(s??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
}

// إشارات @username: نهرب النص كاملًا أولًا ثم نحوّل الإشارة فقط إلى زر
// يفتح بروفايل صاحبها، فلا يمكن حقن HTML من النص.
function mentionHtml(text){
  return esc(text).replace(/(^|[^\p{L}\p{N}_@])@([\p{L}\p{N}][\p{L}\p{N}_.-]{1,39})/gu,
    (m,pre,raw)=>{
      const user=raw.replace(/[.-]+$/,""),suffix=raw.slice(user.length);
      return `${pre}<button type="button" class="mention-link" dir="ltr" data-mention-profile="${user}">@${user}</button>${suffix}`;
    });
}

// Phase 1 security: only allow media values that cannot break out of src="...".
// Mirrors validMediaValue() in the Worker, plus audio/blob and our own encoded
// SVG initial-letter fallback. Anything else renders as an empty src.
function safeMediaSrc(value){
  const s=String(value??"");
  if(!s||/[\s"'`<>\\\u0000-\u001f\u007f]/.test(s))return "";
  if(/^\/media\/[a-z0-9_-]+\/[a-z0-9._-]+$/i.test(s))return esc(s);
  if(/^data:(?:image\/(?:png|jpeg|jpg|webp|gif)|video\/(?:mp4|webm|ogg)|audio\/(?:mpeg|mp3|ogg|wav|webm|mp4|aac|m4a));base64,[A-Za-z0-9+/]+={0,2}$/.test(s))return esc(s);
  if(/^data:image\/svg\+xml;charset=utf-8,[A-Za-z0-9%._~!$&()*+,;=:@/-]+$/.test(s))return esc(s);
  if(/^blob:https?:\/\/[^\s"'`<>]+$/.test(s))return esc(s);
  if(s.length<=2048){
    try{const u=new URL(s);if(u.protocol==="https:"&&u.hostname&&!u.username&&!u.password)return esc(s);}catch{}
  }
  return "";
}

function uiIcon(name,extraClass=""){
  if(window.AttaIcons?.icon)return window.AttaIcons.icon(name,extraClass);
  return "";
}

function setRoundCallButton(id,iconName,label){
  const btn=$(id);
  if(!btn)return;
  btn.innerHTML=`<span class="round-icon">${uiIcon(iconName)}</span><small>${esc(label)}</small>`;
}

function setVoiceRecordButton(recording=false){
  const btn=$("recordVoiceBtn");
  if(!btn)return;
  btn.innerHTML=uiIcon(recording?"square":"mic");
  btn.classList.toggle("is-recording",recording);
  btn.setAttribute("aria-label",recording?"إيقاف التسجيل":"رسالة صوتية");
  btn.title=recording?"إيقاف التسجيل":"رسالة صوتية";
}


function timeAgoAr(ts){
  const diff=Math.max(1,Date.now()-Number(ts||Date.now()));
  const m=Math.floor(diff/60000);
  if(m<1)return "الآن";
  if(m<60)return `منذ ${m} ${m===1?"دقيقة":m===2?"دقيقتين":m<11?"دقائق":"دقيقة"}`;
  const h=Math.floor(m/60);
  if(h<24)return `منذ ${h} ${h===1?"ساعة":h===2?"ساعتين":h<11?"ساعات":"ساعة"}`;
  const d=Math.floor(h/24);
  if(d<30)return `منذ ${d} ${d===1?"يوم":d===2?"يومين":d<11?"أيام":"يوم"}`;
  const mo=Math.floor(d/30);
  if(mo<12)return `منذ ${mo} ${mo===1?"شهر":mo===2?"شهرين":mo<11?"أشهر":"شهر"}`;
  const y=Math.floor(mo/12);
  return `منذ ${y} ${y===1?"سنة":y===2?"سنتين":y<11?"سنوات":"سنة"}`;
}

function totalReactionsCount(reactionCounts){
  return Object.values(reactionCounts||{}).reduce((a,b)=>a+Number(b||0),0);
}

function iconHeart(){return uiIcon("heart")}
function reactionSymbol(reaction){
  if(advancedReactions.includes(reaction))return `<span class="selected-reaction" role="img" aria-label="${reactionLabel(reaction)}">${reactionEmoji[reaction]}</span>`;
  return uiIcon(reaction==="like"?"heart-filled":"heart");
}
function reactionLabel(reaction){return ({like:"إعجاب",love:"أحببته",haha:"أضحكني",wow:"أدهشني",sad:"أحزنني",angry:"أغضبني"})[reaction]||"إعجاب";}
function iconComment(){return uiIcon("message-circle")}
function iconRepeat(){return uiIcon("repeat")}
function iconBookmark(){return uiIcon("bookmark")}
function iconShare(){return uiIcon("share")}
function iconGlobe(){return uiIcon("globe")}
function iconDots(){return uiIcon("ellipsis")}

async function askNotifications(){
  if("Notification" in window && Notification.permission==="default"){
    try{await Notification.requestPermission()}catch{}
  }
}

function showInAppToast(title,body){
  let host=document.getElementById("attaToastHost");
  if(!host){
    host=document.createElement("div");
    host.id="attaToastHost";
    host.className="atta-toast-host";
    document.body.appendChild(host);
  }
  const toast=document.createElement("div");
  toast.className="atta-toast";
  toast.innerHTML=`<strong>${esc(title||"إشعار")}</strong><span>${esc(body||"")}</span>`;
  host.appendChild(toast);
  requestAnimationFrame(()=>toast.classList.add("show"));
  setTimeout(()=>{toast.classList.remove("show");setTimeout(()=>toast.remove(),250)},4500);
  return toast;
}

function notify(title,body,target=null){
  // اعرض تنبيهًا داخل التطبيق دائمًا. إشعارات المتصفح ميزة إضافية فقط، لأن
  // Chrome قد يمنع طلب الإذن إذا لم ينتج عن إيماءة مباشرة من المستخدم.
  const toast=showInAppToast(title,body);
  if(target && toast){toast.style.cursor="pointer";toast.onclick=()=>openNotificationTarget(target);}
  if("Notification" in window && Notification.permission==="granted"){
    try{const notice=new Notification(title,{body,icon:"/atta-logo.svg"});if(target)notice.onclick=()=>{window.focus();openNotificationTarget(target);notice.close();};}catch{}
  }
}

function wsUrl(){
  const p=location.protocol==="https:"?"wss":"ws";
  return `${p}://${location.host}/ws`;
}



const CALL_SIGNAL_TYPES=new Set([
  "call-request",
  "call-ringing",
  "call-accept",
  "call-reject",
  "offer",
  "answer",
  "ice",
  "hangup"
]);

function setCallState(state,peer=activeCallPeer,callId=activeCallId){
  callState=state;
  if(peer!==undefined)activeCallPeer=peer||"";
  if(callId!==undefined)activeCallId=callId||"";

  const busy=state!=="idle";
  [
    "audioCallBtn",
    "videoCallBtn",
    "composerAudioCallBtn",
    "composerVideoCallBtn"
  ].forEach(id=>{
    const el=$(id);
    if(el)el.disabled=busy;
  });

  document.body.classList.toggle("call-busy",busy);
  updateCallPresentation(state);
}

function clearOutgoingCallTimer(){
  if(outgoingCallTimer){
    clearTimeout(outgoingCallTimer);
    outgoingCallTimer=null;
  }
}

function resetCallState(){
  clearOutgoingCallTimer();
  stopCallSounds();
  remoteRinging=false;
  callState="idle";
  activeCallId="";
  activeCallPeer="";
  incomingFrom="";
  setCallState("idle","","");
}

function callIdMatches(msg){
  if(!activeCallId || !msg?.callId)return true;
  return msg.callId===activeCallId;
}

function hasUsableLocalStream(type=currentCallType){
  if(!localStream)return false;
  const audio=localStream.getAudioTracks().some(t=>t.readyState==="live");
  const video=localStream.getVideoTracks().some(t=>t.readyState==="live");
  return audio && (type!=="video" || video);
}

async function waitForIceGatheringComplete(peer,timeoutMs=1500){
  if(!peer || peer.iceGatheringState==="complete")return;

  await new Promise(resolve=>{
    let finished=false;

    const finish=()=>{
      if(finished)return;
      finished=true;
      clearTimeout(timer);
      peer.removeEventListener("icegatheringstatechange",onChange);
      resolve();
    };

    const onChange=()=>{
      if(peer.iceGatheringState==="complete")finish();
    };

    const timer=setTimeout(finish,timeoutMs);
    peer.addEventListener("icegatheringstatechange",onChange);
  });
}


async function sendCallSignal(signal){
  if(!signal?.to)return {ok:false};

  const normalized={
    ...signal,
    callId:signal.callId||activeCallId||crypto.randomUUID(),
    signalId:signal.signalId||crypto.randomUUID(),
    createdAt:signal.createdAt||Date.now()
  };

  let wsSent=false;

  if(ws?.readyState===WebSocket.OPEN){
    try{
      ws.send(JSON.stringify(normalized));
      wsSent=true;
    }catch(err){
      console.warn("call websocket send failed",err);
    }
  }

  let stored=null;
  for(let attempt=0;attempt<2&&!stored;attempt++){
    try{
      stored=await api("/api/message-send",{
        method:"POST",
        timeoutMs:35000,
        body:JSON.stringify({
          token,
          to:normalized.to,
          text:"",
          media:JSON.stringify(normalized),
          mediaType:"call-signal"
        })
      });
    }catch(err){
      if(attempt===1){
        if(!wsSent)throw err;
        console.warn("stored call signal failed",err);
      }
    }
  }

  return {
    ok:wsSent||!!stored?.ok,
    online:wsSent||!!stored?.delivered,
    transport:wsSent?"websocket+stored":"stored"
  };
}
async function handleCallSignal(msg){
  if(!msg || !CALL_SIGNAL_TYPES.has(msg.type))return false;

  if(msg.signalId){
    if(handledCallSignalIds.has(msg.signalId))return true;
    handledCallSignalIds.add(msg.signalId);

    if(handledCallSignalIds.size>700){
      const keep=[...handledCallSignalIds].slice(-350);
      handledCallSignalIds.clear();
      keep.forEach(id=>handledCallSignalIds.add(id));
    }
  }

  const msgCallId=msg.callId||msg.signalId||`${msg.from||"peer"}:${msg.createdAt||Date.now()}`;

  if(msg.type==="call-request"){
    if(callState!=="idle" || globalThis.AttaWatchRoom?.active||globalThis.AttaMeet?.active){
      if(msgCallId===activeCallId)return true;

      await sendCallSignal({
        type:"call-reject",
        to:msg.from,
        callId:msgCallId,
        callType:msg.callType||"video",
        reason:"busy"
      }).catch(()=>{});

      return true;
    }

    incomingFrom=msg.from;
    currentCallType=msg.callType||"video";
    setCallState("incoming",msg.from,msgCallId);

    setIncomingCallText(incomingFrom);
    setCallPeerIdentity(incomingFrom);
    $("incomingModal").classList.remove("hidden");
    playIncomingRing();
    // لا تؤكد الاستلام إلا بعد ظهور مربع المكالمة الواردة.
    // يجب ألا يسمع المتصل نغمة انتظار لمجرد إرسال الطلب.
    sendCallSignal({
      type:"call-ringing", to:msg.from, callId:msgCallId,
      callType:currentCallType
    }).catch(err=>console.warn("call ringing acknowledgement failed",err));
    notify("مكالمة واردة",`${incomingFrom} يتصل بك`);
    return true;
  }

  if(!callIdMatches({...msg,callId:msgCallId})){
    return true;
  }

  if(msg.type==="call-ringing"){
    // لا ينتقل الاتصال من «جارٍ الاتصال» إلى «يرن» إلا بتأكيد المتصل المقصود.
    if((callState==="outgoing" || callState==="preparing") &&
       msg.from===activeCallPeer && activeCallId===msgCallId){
      remoteRinging=true;
      $("callPeerState").textContent="يرن الآن...";
      $("callStatusText").textContent="يرن الآن...";
      if(activeRingType!=="outgoing")playOutgoingRing();
    }
    return true;
  }

  if(msg.type==="call-accept"){
    if(callState!=="outgoing" && callState!=="preparing")return true;

    clearOutgoingCallTimer();
    selectedUser=msg.from;
    activeCallPeer=msg.from;
    setCallState("connecting",msg.from,msgCallId);

    stopCallSounds();
    showCallOverlay(msg.from,"تم الرد — جاري توصيل الوسائط...");
    await startOffer();
    return true;
  }

  if(msg.type==="call-reject"){
    stopCallSounds();
    await teardownPeer(false);
    hideCallOverlay(false);
    $("incomingModal").classList.add("hidden");
    resetCallState();

    alert(
      msg.reason==="busy"
        ?"المستخدم مشغول في مكالمة أخرى"
        :"تم رفض المكالمة"
    );

    return true;
  }

  if(msg.type==="offer"){
    if(callState==="idle"){
      currentCallType=msg.callType||"video";
      selectedUser=msg.from;
      setCallState("connecting",msg.from,msgCallId);
    }

    selectedUser=msg.from;
    activeCallPeer=msg.from;
    currentCallType=msg.callType||currentCallType||"video";

    stopCallSounds();
    showCallOverlay(
      msg.from,
      msg.renegotiate?"إعادة توصيل الوسائط...":"جاري توصيل المكالمة..."
    );

    await ensurePeer();

    if(pc.signalingState!=="stable" && pc.signalingState!=="have-local-offer"){
      console.warn("offer received in state",pc.signalingState);
    }

    await pc.setRemoteDescription(msg.sdp);
    await flushPendingIce();

    const answer=await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await waitForIceGatheringComplete(pc);

    await sendCallSignal({
      type:"answer",
      to:msg.from,
      callId:msgCallId,
      sdp:pc.localDescription,
      callType:currentCallType,
      iceComplete:true
    });

    setCallState("connecting",msg.from,msgCallId);
    return true;
  }

  if(msg.type==="answer"){
    stopCallSounds();

    if(pc && pc.signalingState==="have-local-offer"){
      await pc.setRemoteDescription(msg.sdp);
      await flushPendingIce();
    }

    return true;
  }

  if(msg.type==="ice"){
    if(msg.candidate){
      if(pc && pc.remoteDescription){
        try{
          await pc.addIceCandidate(msg.candidate);
        }catch(err){
          console.warn("ICE candidate failed",err);
        }
      }else{
        pendingIceCandidates.push(msg.candidate);
      }
    }

    return true;
  }

  if(msg.type==="hangup"){
    stopCallSounds();
    await teardownPeer(false);
    hideCallOverlay(false);
    $("incomingModal").classList.add("hidden");
    resetCallState();
    return true;
  }

  return false;
}
async function pollStoredCallSignals(){
  if(!token || !me || callFallbackScanBusy)return;

  callFallbackScanBusy=true;

  try{
    const names=new Set();

    if(selectedUser)names.add(selectedUser);
    if(incomingFrom)names.add(incomingFrom);

    for(const f of chatFriends||[]){
      if(f?.username)names.add(f.username);
    }

    for(const u of users||[]){
      if(u?.username && u.username!==me.username)names.add(u.username);
    }

    const targets=[...names].filter(Boolean).slice(0,35);

    for(const username of targets){
      try{
        const d=await api(`/api/conversation?token=${encodeURIComponent(token)}&with=${encodeURIComponent(username)}`);

        for(const m of d.messages||[]){
          if(m.mediaType!=="call-signal" || m.to!==me.username || !m.media)continue;

          let signal;
          try{
            signal=JSON.parse(m.media);
          }catch{
            continue;
          }

          if(!signal || !CALL_SIGNAL_TYPES.has(signal.type))continue;

          signal.from=signal.from||m.from;
          signal.to=signal.to||m.to;
          signal.signalId=signal.signalId||`stored:${m.id}`;

          const age=Date.now()-Number(signal.createdAt||m.ts||0);
          if(signal.type==="call-request" && age>45000)continue;
          if(signal.type!=="call-request" && age>120000)continue;

          await handleCallSignal(signal);
        }
      }catch(err){
        console.warn("stored call signal scan failed",username,err);
      }
    }
  }finally{
    callFallbackScanBusy=false;
  }
}

async function pollCallSignals(){
  if(!token || callSignalPollBusy)return;

  callSignalPollBusy=true;

  try{
    // استخدم دائمًا البديل المتوافق القائم على تخزين الرسائل. يعمل مع
    // الخادم المنشور حاليًا ولا يتطلب /api/call-signals.
    await pollStoredCallSignals();
  }finally{
    callSignalPollBusy=false;
  }
}
function startCallSignalPolling(){
  clearInterval(callSignalPollTimer);

  // افحص فورًا أولًا، ثم تابع الفحص بوتيرة تكفي لمتابعة الرنين.
  pollCallSignals();
  callSignalPollTimer=setInterval(pollCallSignals,2000);
}

function connect(){
  clearTimeout(reconnectTimer);
  ws=new WebSocket(wsUrl(),["atta-v1","auth."+token]);
  $("connectionState").textContent="جاري الاتصال...";

  ws.onopen=()=>{$("connectionState").textContent="متصل";showQueue();flushTexts()};
  ws.onclose=()=>{
    globalThis.AttaMeet?.close(false);
    if(!token){
      $("connectionState").textContent="غير متصل";
      return;
    }

    $("connectionState").textContent="إعادة الاتصال...";
    reconnectTimer=setTimeout(connect,1500);
  };

  ws.onmessage=async e=>{
    const msg=JSON.parse(e.data);

    if(msg.type==="meet"){globalThis.AttaMeet?.receive(msg);return;}
    if(msg.type==="chat-updated"){
      if(chatVisible(msg.peer))await loadConversation(msg.peer,{silent:true});
      scheduleInboxRefresh();return;
    }
    if(["account-reset","account-disabled","account-deleted"].includes(msg.type)){await logoutCurrentAccount();location.reload();return;}
    if(CALL_SIGNAL_TYPES.has(msg.type)){
      await handleCallSignal(msg);
      return;
    }

    if(msg.type==="joined"){
      me={...me,...msg.user};
      renderProfile();
      await loadChatContacts();
      await loadFriendRequests().catch(()=>{});
      return;
    }

    if(msg.type==="users"){
      users=msg.users||[];
      renderUsers();
      return;
    }

    if(msg.type==="chat-deleted"){
      if(selectedUser===msg.peer && !selectedGroup)await loadConversation(selectedUser,{silent:true}).catch(()=>{});
      await loadChatContacts().catch(()=>{});
      return;
    }

    if(msg.type==="new-post"){
      notify("منشور جديد",`نشر ${msg.fromName||"مستخدم"} منشورًا جديدًا`,msg);
      await loadNotifications().catch(()=>{});
      return;
    }

    if(msg.type==="chat"){
      if(msg.mediaType==="call-signal" && msg.media){
        try{
          const signal=JSON.parse(msg.media);
          signal.from=signal.from||msg.from;
          signal.to=signal.to||msg.to;
          signal.signalId=signal.signalId||`live:${msg.id}`;
          await handleCallSignal(signal);
        }catch(err){
          console.warn("hidden call signal parse failed",err);
        }
        return;
      }

      const counterpart=msg.from===me.username?msg.to:msg.from;
      const isOpen=chatVisible(counterpart);

      if(msg.from!==me.username){
        notify("رسالة جديدة",`${msg.from}: ${msg.text||"مرفق"}`);
      }

      if(isOpen){
        const exists=msg.id && document.querySelector(`[data-message-id="${msg.id}"]`);
        if(!exists)addRichMessage(msg);

        if(msg.from===counterpart && msg.to===me.username){
          send({type:"read",with:msg.from});
        }
      }

      scheduleInboxRefresh();
      return;
    }

    if(msg.type==="delivered"){
      if(msg.messageId){
        const el=document.querySelector(`[data-message-id="${msg.messageId}"] .message-read-state`);
        if(el)el.textContent="✓✓ تم التسليم";
      }
      scheduleInboxRefresh();
      return;
    }

    if(msg.type==="friend-request"){
      notify("طلب صداقة جديد",`${msg.from} أرسل لك طلب صداقة`);
      await loadFriendRequests().catch(()=>{});
      return;
    }

    if(msg.type==="friend-accepted"){
      notify("تم قبول طلب الصداقة",`${msg.from} أصبح صديقًا لك`);
      await loadChatContacts();
      await loadFriendRequests().catch(()=>{});
      if(me?.username)await loadFriends(me.username).catch(()=>{});
      if(viewedProfileUsername===me?.username){
        renderProfilePage(me.username).catch(()=>{});
      }
      return;
    }

    if(msg.type==="friends-changed"){
      await loadChatContacts();
      if(me?.username)await loadFriends(me.username).catch(()=>{});
      await loadFriendRequests().catch(()=>{});
      return;
    }
    if(msg.type==="typing"){if(msg.from===selectedUser)$("typingIndicator").classList.toggle("hidden",!msg.active);return;}
    if(msg.type==="read"){if(msg.from===selectedUser&&!selectedGroup)document.querySelectorAll(".message-read-state").forEach(el=>el.textContent="✓✓ تمت القراءة");scheduleInboxRefresh();return;}

    if(msg.type==="group-chat"){
      const g=groups.find(x=>x.id===msg.groupId);
      if(g && selectedGroup?.id===g.id){
        addMessage(msg.from,msg.text,msg.from===me.username);
      }
      if(msg.from!==me.username)notify(g?.name||"مجموعة","رسالة جديدة");
      return;
    }

    if(msg.type==="call-request"){
      incomingFrom=msg.from;
      currentCallType=msg.callType||"video";
      setIncomingCallText(incomingFrom);
      setCallPeerIdentity(incomingFrom);
      $("incomingModal").classList.remove("hidden");
      playIncomingRing();
      notify("مكالمة واردة",`${incomingFrom} يتصل بك`);
      return;
    }

    if(msg.type==="call-accept"){
      selectedUser=msg.from;
      stopCallSounds();
      showCallOverlay(msg.from,"تم الاتصال");
      await startOffer();
      return;
    }

    if(msg.type==="call-reject"){
      stopCallSounds();
      await hangup(false);
      hideCallOverlay(false);
      alert("تم رفض المكالمة");
      return;
    }

    if(msg.type==="offer"){
      selectedUser=msg.from;
      currentCallType=msg.callType||currentCallType||"video";
      stopCallSounds();
      showCallOverlay(msg.from,msg.renegotiate?"إعادة توصيل الفيديو...":"مكالمة جارية");
      await ensurePeer();

      // في إعادة التفاوض تأكد أن مسار الفيديو المحلي ما زال مربوطًا.
      if(currentCallType==="video" && videoSender && !videoSender.track && localStream?.getVideoTracks()[0]){
        await videoSender.replaceTrack(localStream.getVideoTracks()[0]);
      }
      await pc.setRemoteDescription(msg.sdp);
      await flushPendingIce();
      const answer=await pc.createAnswer();
      await pc.setLocalDescription(answer);

      send({
        type:"answer",
        to:msg.from,
        sdp:pc.localDescription,
        callType:currentCallType
      });
      return;
    }

    if(msg.type==="answer"){
      stopCallSounds();
      if(pc){
        await pc.setRemoteDescription(msg.sdp);
        await flushPendingIce();
      }
      return;
    }

    if(msg.type==="ice"){
      if(msg.candidate){
        if(pc && pc.remoteDescription){
          try{await pc.addIceCandidate(msg.candidate)}catch(err){
            console.warn("ICE candidate failed",err);
          }
        }else{
          pendingIceCandidates.push(msg.candidate);
        }
      }
      return;
    }

    if(msg.type==="hangup"){
      stopCallSounds();
      await hangup(false);
      hideCallOverlay(false);
      return;
    }

    if(msg.type==="user-offline"){
      // يُستخدم هذا الحدث الآن للمكالمات الحية فقط.
      if(document.body.classList.contains("call-open") || pc){
        alert("المستخدم غير متصل الآن ولا يمكن بدء المكالمة.");
      }
      return;
    }
  };
}

function send(obj){
  if(ws?.readyState===WebSocket.OPEN)ws.send(JSON.stringify(obj));
}

function avatarFallback(name){
  const ch=esc(Array.from(name||"A")[0].toUpperCase());
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#E7F3FF"/><text x="50" y="64" font-size="48" text-anchor="middle" fill="#1877F2">${ch}</text></svg>`)}`;
}

function renderProfile(){
  if(!me)return;
  $("meDisplay").textContent=me.displayName||me.username;
  $("meUsername").textContent="@"+me.username;
  $("avatarImg").src=me.avatar||avatarFallback(me.displayName||me.username);
  if($("headerProfileName"))$("headerProfileName").textContent="AL-ATTA";
  if($("headerProfileUsername"))$("headerProfileUsername").textContent="@"+me.username;
  if($("homeAvatar"))$("homeAvatar").src=me.avatar||avatarFallback(me.fullName||me.displayName||me.username);
  if($("profileAvatarLarge") && viewedProfileUsername===me.username)$("profileAvatarLarge").src=me.avatar||avatarFallback(me.fullName||me.displayName||me.username);
  if($("headerUserName"))$("headerUserName").textContent=me.fullName||me.displayName||me.username;
  if($("composerUserName"))$("composerUserName").textContent=me.fullName||me.displayName||me.username;
  if($("menuAvatar"))$("menuAvatar").src=me.avatar||avatarFallback(me.fullName||me.displayName||me.username);
  if($("menuProfileName"))$("menuProfileName").textContent=me.fullName||me.displayName||me.username;
  if($("menuProfileUsername"))$("menuProfileUsername").textContent="عرض ملفك الشخصي";
}

// قائمة محادثات بأسلوب ماسنجر: ملخصات /api/inbox مع بديل قائمة الأصدقاء عند الفشل.
let inboxSummaries=new Map(),inboxSearchQuery="",inboxLoadSerial=0,inboxRefreshTimer=null;

async function loadChatContacts(){
  if(!token || !me)return;
  const serial=++inboxLoadSerial;
  const myName=me.username;

  try{
    const d=await api(`/api/friends?token=${encodeURIComponent(token)}&username=${encodeURIComponent(myName)}`);
    if(serial!==inboxLoadSerial || me?.username!==myName)return;
    chatFriends=d.friends||[];
    renderUsers();
  }catch(e){
    console.error("loadChatContacts",e);
    return;
  }

  const peers=[...new Set(chatFriends.map(f=>f?.username).filter(u=>u&&u!==myName))].slice(0,50);
  if(!peers.length){inboxSummaries=new Map();renderUsers();return;}

  try{
    const d=await api(`/api/inbox?token=${encodeURIComponent(token)}&peers=${encodeURIComponent(peers.join(","))}`);
    if(serial!==inboxLoadSerial || me?.username!==myName)return;
    const list=Array.isArray(d.summaries)?d.summaries:Object.values(d.summaries||{});
    const next=new Map();
    for(const s of list){
      const username=s?.user?.username||s?.username||s?.peer;
      if(username)next.set(username,s);
    }
    inboxSummaries=next;
    renderUsers();
  }catch(e){
    // البديل: تبقى قائمة الأصدقاء المعروضة كما هي من دون آخر رسالة.
    console.warn("inbox summaries unavailable",e);
  }
}

function scheduleInboxRefresh(){
  clearTimeout(inboxRefreshTimer);
  inboxRefreshTimer=setTimeout(()=>loadChatContacts().catch(()=>{}),600);
}

function lastActivityText(user){
  if(user?.isOnline)return "نشط الآن";
  const last=Number(user?.lastSeen||0);
  if(!last)return "غير متصل";
  const mins=Math.max(0,Math.floor((Date.now()-last)/60000));
  if(mins<1)return "نشط منذ لحظات";
  if(mins<60)return `نشط منذ ${mins} دقيقة`;
  if(mins<1440)return `نشط منذ ${Math.floor(mins/60)} ساعة`;
  return `نشط منذ ${Math.floor(mins/1440)} يوم`;
}

function inboxTimeText(ts){
  const t=Number(ts||0);
  if(!t)return "";
  const mins=Math.floor((Date.now()-t)/60000);
  if(mins<1)return "الآن";
  if(mins<60)return `${mins} د`;
  const d=new Date(t),now=new Date();
  if(d.toDateString()===now.toDateString()){
    return d.toLocaleTimeString("ar-EG",{hour:"numeric",minute:"2-digit"});
  }
  const yesterday=new Date(now);yesterday.setDate(now.getDate()-1);
  if(d.toDateString()===yesterday.toDateString())return "أمس";
  if(now-t<7*86400000)return d.toLocaleDateString("ar-EG",{weekday:"long"});
  return d.toLocaleDateString("ar-EG",{day:"numeric",month:"numeric",year:d.getFullYear()!==now.getFullYear()?"numeric":undefined});
}

function inboxPreviewText(user,summary){
  const msg=summary?.lastMessage;
  if(!msg)return lastActivityText(user);
  const mine=msg.from===me?.username;
  const name=String(user.fullName||user.displayName||user.username).split(/\s+/)[0];

  if(msg.mediaType==="call-event" || msg.callType){
    const kind=msg.callType==="video"?"المرئية":"الصوتية";
    const status=msg.callStatus||"";
    if(status==="completed"||status==="answered"||status==="ended")return `انتهت المكالمة ${kind}`;
    if(status==="rejected")return mine?`رفض ${name} المكالمة`:"تم رفض المكالمة";
    if(status==="busy")return mine?`كان ${name} مشغولًا`:"المكالمة مشغولة";
    if(status==="missed"||status==="cancelled"||status==="ringing"){
      return mine?`لم يرد ${name} على المكالمة`:`مكالمة ${kind} فائتة`;
    }
    return `مكالمة ${kind}`;
  }

  let body=String(msg.text||"").trim();
  if(!body){
    body=msg.mediaType==="image"?"صورة":
      msg.mediaType==="video"?"فيديو":
      msg.mediaType==="audio"?"رسالة صوتية":
      msg.mediaType&&msg.mediaType!=="text"?"مرفق":"رسالة";
  }
  return mine?`أنت: ${body}`:body;
}

function renderUsers(){
  if(!me || !$("usersList"))return;

  const onlineMap=new Map(
    users
      .filter(u=>u.username!==me.username)
      .map(u=>[u.username,u])
  );

  // الرسائل الخاصة تعرض الأصدقاء فقط.
  const friendMap=new Map();

  for(const friend of chatFriends){
    if(!friend?.username || friend.username===me.username)continue;

    const live=onlineMap.get(friend.username);
    const summary=inboxSummaries.get(friend.username);
    const summaryUser=summary?.user||{};

    friendMap.set(friend.username,{
      ...friend,
      ...summaryUser,
      ...(live||{}),
      // صورة/اسم الملخص أحدث من قائمة الأصدقاء إن وُجدا، والحضور من أي مصدر معروف.
      avatar:summaryUser.avatar||live?.avatar||friend.avatar,
      fullName:summaryUser.fullName||live?.fullName||friend.fullName,
      displayName:summaryUser.displayName||live?.displayName||friend.displayName,
      lastSeen:summaryUser.lastSeen||live?.lastSeen||friend.lastSeen,
      isOnline:!!live||!!summaryUser.isOnline,
      summary:summary||null
    });
  }

  const messageBadge=$("fbLiteMessageBadge");
  if(messageBadge){
    const totalUnread=[...friendMap.values()].reduce((sum,u)=>
      sum+Math.max(0,Number(u.summary?.unreadCount||0)||0),0);
    messageBadge.textContent=totalUnread>99?"99+":String(totalUnread);
    messageBadge.classList.toggle("hidden",totalUnread===0);
  }
  const query=inboxSearchQuery.trim().toLowerCase();
  const flags=chatFlags();
  const all=[...friendMap.values()]
    .filter(u=>{
      if(!query&&Boolean(flags[u.username]?.archived)!==$("showArchive").checked)return false;
      if(!query)return true;
      const haystack=[u.fullName,u.displayName,u.username,inboxPreviewText(u,u.summary)]
        .join(" ").toLowerCase();
      return haystack.includes(query);
    })
    .sort((a,b)=>{
      const pin=Number(!!flags[b.username]?.pin)-Number(!!flags[a.username]?.pin);
      if(pin)return pin;
      const at=Number(a.summary?.lastMessage?.ts||0);
      const bt=Number(b.summary?.lastMessage?.ts||0);
      if(at||bt)return bt-at;
      const ao=a.isOnline?1:0;
      const bo=b.isOnline?1:0;
      return bo-ao ||
        String(a.fullName||a.displayName||a.username)
          .localeCompare(String(b.fullName||b.displayName||b.username),"ar");
    });

  $("usersList").innerHTML=all.length
    ? all.map(u=>{
        const avatar=u.avatar||avatarFallback(u.fullName||u.displayName||u.username);
        const name=u.fullName||u.displayName||u.username;
        const msg=u.summary?.lastMessage||null;
        const unread=Math.max(0,Number(u.summary?.unreadCount??msg?.unreadCount??0)||0);
        const mine=msg&&msg.from===me.username;
        const readMark=mine
          ? `<span class="msgr-read${msg.readAt?" seen":""}" role="img" aria-label="${msg.readAt?"تمت القراءة":msg.deliveredAt?"تم التسليم":"تم الإرسال"}">${msg.readAt||msg.deliveredAt?"✓✓":"✓"}</span>`
          : "";
        const time=msg?.ts
          ? `<span class="msgr-time" title="${esc(new Date(Number(msg.ts)).toLocaleString("ar-EG"))}">${esc(inboxTimeText(msg.ts))}</span>`
          : "";

        return `
          <button type="button" class="user-item chat-contact-item msgr-row${unread?" unread":""}${selectedUser===u.username&&!selectedGroup?" selected":""}" data-user="${esc(u.username)}" aria-label="${esc(name)}${unread?`، ${unread} غير مقروءة`:""}">
            <span class="msgr-avatar-wrap">
              <img class="chat-contact-avatar msgr-avatar" src="${safeMediaSrc(avatar)}" alt="">
              ${u.isOnline?'<span class="msgr-presence" aria-label="نشط الآن"></span>':""}
            </span>
            <span class="chat-contact-copy msgr-copy">
              <span class="msgr-name-row"><strong class="msgr-name">${flags[u.username]?.pin?"📌 ":""}${esc(name)}</strong>${time}</span>
              <span class="msgr-preview-row">
                <small class="msgr-preview">${esc(inboxPreviewText(u,u.summary))}</small>
                ${unread?`<span class="msgr-badge">${unread>99?"99+":unread}</span>`:readMark}
              </span>
            </span>
          </button>`;
      }).join("")
    : query
      ? `
      <div class="chat-empty-contacts premium-empty-inbox">
        ${uiIcon("search")}
        <strong>لا نتائج لـ«${esc(inboxSearchQuery.trim())}»</strong>
        <span>جرّب اسمًا آخر من أصدقائك.</span>
      </div>`
      : `
      <div class="chat-empty-contacts premium-empty-inbox">
        ${uiIcon("message-circle")}
        <strong>لا توجد محادثات مفتوحة</strong>
        <span>أضف أصدقاء أولًا، ثم اضغط على الصديق لبدء المحادثة.</span>
      </div>`;

  document.querySelectorAll("[data-user]").forEach(btn=>{
    btn.onclick=()=>{
      const username=btn.dataset.user;
      const user=friendMap.get(username);
      openDirectChat(username,user);
    };
  });

  renderInboxStories();
}

if($("inboxSearchInput")){
  $("inboxSearchInput").addEventListener("input",e=>{
    inboxSearchQuery=e.target.value||"";
    renderUsers();
  });
}

if($("inboxSettingsBtn")){
  $("inboxSettingsBtn").onclick=()=>{
    // الترس يفتح إعدادات التنبيهات المخصصة الموجودة في صفحة الإشعارات.
    showPage("notificationsPage");
    setTimeout(()=>{
      const body=$("notifPrefsBody");
      if(body&&body.classList.contains("hidden"))$("notifPrefsToggleBtn")?.click();
      document.querySelector(".atta-notif-prefs")?.scrollIntoView({behavior:"smooth",block:"start"});
    },60);
  };
}

if($("inboxNewChatBtn")){
  $("inboxNewChatBtn").onclick=()=>{
    const usersTab=document.querySelector('.side-tab[data-tab="users"]');
    if(usersTab&&!usersTab.classList.contains("active"))usersTab.click();
    inboxSearchQuery="";
    if($("inboxSearchInput"))$("inboxSearchInput").value="";
    renderUsers();
    $("messagesPage")?.scrollIntoView({block:"start"});
    setTimeout(()=>$("inboxSearchInput")?.focus(),60);
  };
}

function chatFlags(){
  try{return JSON.parse(localStorage.getItem("atta-inbox:"+me.username)||"{}")||{};}catch{return {};}
}
$("showArchive").onchange=renderUsers;
for(const [id,field] of [["pinChat","pin"],["archiveChat","archived"]]){
  $(id).onclick=()=>{
    if(!selectedUser||selectedGroup)return;
    const flags=chatFlags(),state=flags[selectedUser]||{};
    flags[selectedUser]={...state,[field]:!state[field]};
    localStorage.setItem("atta-inbox:"+me.username,JSON.stringify(flags));
    if(field==="archived")resetMessagesInbox();else updateChatFlags();
    renderUsers();
  };
}
function updateChatFlags(){
  const state=chatFlags()[selectedUser];
  $("pinChat").textContent=state?.pin?"إلغاء التثبيت":"تثبيت";
  $("archiveChat").textContent=state?.archived?"استعادة":"أرشفة";
  $("chatFlags").hidden=!selectedUser||!!selectedGroup;
}
function resetMessagesInbox(){
  $("chatFlags").hidden=true;
  conversationRequest++;
  selectedUser="";
  selectedGroup=null;
  lastConversationSignature="";
  document.body.classList.remove("chat-fullscreen-open");
  $("messagesLayout")?.classList.remove("has-chat");
  $("messages").innerHTML="";
  $("selectedLabel").textContent="اختر صديقًا";
  $("typingIndicator")?.classList.add("hidden");
  clearPendingChatMedia?.();
}

function openDirectChat(username,userInfo=null){
  if(!username)return;

  if(username!==selectedUser||selectedGroup){$("messageInput").value="";clearPendingChatMedia();}
  selectedUser=username;
  selectedGroup=null;
  lastConversationSignature="";

  updateChatFlags();
  const user=userInfo ||
    chatFriends.find(u=>u.username===username) ||
    users.find(u=>u.username===username);

  $("selectedLabel").textContent=
    user?.fullName||user?.displayName||username;

  $("messages").innerHTML="";
  $("messagesLayout")?.classList.add("has-chat");
  document.body.classList.add("chat-fullscreen-open");

  // فتح المحادثة فقط (لا مجرد عرض القائمة) يصفّر الشارة: محليًا فورًا،
  // ثم إعادة تحميل بعد إشارة القراءة الحالية عبر WebSocket في loadConversation.
  const summary=inboxSummaries.get(username);
  if(summary&&Number(summary.unreadCount)>0){summary.unreadCount=0;renderUsers();}
  loadConversation(username);
  scheduleInboxRefresh();

  setTimeout(()=>$("messageInput")?.focus(),120);
}
function addMessage(from,text,mine){addRichMessage({from,to:mine?selectedUser:me?.username,text,media:"",mediaType:"text",read:false,ts:Date.now()})}
function callEventLabel(msg){
  const base=msg.callType==='video'?'مكالمة فيديو':'مكالمة صوتية';
  const status=msg.callStatus;
  const outgoing=msg.from===me?.username;
  const state=status==='completed'||status==='answered'?'انتهت المكالمة':
    status==='rejected'?'تم رفض المكالمة':
    status==='busy'?'المستخدم مشغول':
    status==='missed'||status==='cancelled'||
      (status==='ringing'&&Date.now()-Number(msg.ts||0)>55000)?
      outgoing?'لم يتم الرد':'مكالمة فائتة':'اتصال وارد';
  return base+' • '+state;
}

function addRichMessage(msg){
  if(msg?.mediaType==="call-signal" || msg?.deletedForEveryone)return;
  const mine=msg.from===me?.username;
  const div=document.createElement("div");

  div.className="bubble"+(mine?" mine":"");
  if(msg.id)div.dataset.messageId=msg.id;

  let media="";
  if(msg.media){
    media=msg.mediaType==="image"
      ? `<img class="chat-media-image" src="${safeMediaSrc(msg.media)}">`
      : msg.mediaType==="audio"
        ? `<audio class="chat-audio" controls src="${safeMediaSrc(msg.media)}"></audio>`
        : `<a class="chat-file-link" href="${safeMediaSrc(msg.media)}" target="_blank" rel="noopener noreferrer">${uiIcon("paperclip")}<span>فتح المرفق</span></a>`;
  }

  const state=msg.read
    ?"✓✓ تمت القراءة"
    : msg.deliveredAt
      ?"✓✓ تم التسليم"
      :"✓ تم الإرسال";

  div.innerHTML=`
    <div class="meta">${esc(msg.from)}</div>
    ${msg.mediaType==='call-event'?`<div>📞 ${esc(callEventLabel(msg))}</div>`:
      (msg.text?`<div>${esc(msg.text)}</div>`:"")}
    ${media}
    ${mine&&msg.mediaType!=='call-event'?`<div class="message-read-state">${state}</div>`:""}
  `;

  if(msg.mediaType==='call-event'){
    const peer=msg.from===me?.username?msg.to:msg.from;
    div.classList.add('chat-call-history');div.tabIndex=0;div.setAttribute('role','button');
    div.setAttribute('aria-label',callEventLabel(msg)+'؛ إعادة الاتصال');
    const redial=()=>{if(peer&&peer===selectedUser)requestCall(msg.callType==='video'?'video':'audio');};
    div.onclick=redial;div.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();redial();}};
  }
  if(msg.text){
    const copy=document.createElement('button');copy.className='message-copy';copy.type='button';copy.textContent='نسخ';
    copy.onclick=e=>{e.stopPropagation();copyPrivateMessage(msg.text,copy);};div.append(copy);
    if(!selectedGroup&&msg.id&&msg.mediaType!=="call-event"){
      const peer=mine?msg.to:msg.from;
      const action=(label,fn)=>{
        const b=document.createElement("button");b.type="button";b.className="message-action";b.textContent=label;
        b.onclick=async()=>{try{await fn();}catch(e){alert(e.message);}};div.append(b);
      };
      action("رد",()=>{if(chatVisible(peer)){$("messageInput").value="↩ @"+msg.from+" «"+msg.text.slice(0,120)+"»\n";$("messageInput").focus();}});
      action("تحويل",async()=>{
        const to=prompt("اسم مستخدم الصديق المستلم");
        if(to&&confirm("إرسال النص إلى @"+to+"؟"))await api("/api/message-send",{method:"POST",body:JSON.stringify({token,to,text:msg.text,mediaType:"text",clientId:crypto.randomUUID()})});
      });
      if(mine&&msg.mediaType==="text"&&!msg.media&&Date.now()-msg.ts<900000)action("تعديل",async()=>{
        const text=prompt("تعديل الرسالة",msg.text);if(!text?.trim()||text===msg.text)return;
        await api("/api/message-edit",{method:"POST",body:JSON.stringify({token,with:peer,id:msg.id,text})});
        if(chatVisible(peer))await loadConversation(peer);
      });
      if(msg.editedAt)div.append(document.createTextNode(" · معدّلة"));
    }
    const code=privateRoomInviteCode(msg.text);
    if(code){const button=document.createElement('button');button.type='button';button.className='message-copy';button.textContent='نسخ كود الغرفة';
      button.onclick=e=>{e.stopPropagation();copyPrivateMessage(code,button);};div.append(button);}
  }

  const messagesBox=$("messages");
  if(mine&&msg.mediaType!=="call-event")messagesBox.querySelectorAll(".message-read-state").forEach(el=>el.remove());
  messagesBox.appendChild(div);
  $("messages").scrollTop=$("messages").scrollHeight;
}

function privateRoomInviteCode(text){return String(text||'').match(/(?:الكود|كود الغرفة|room code)\s*[:：]\s*([A-Za-z]{3})(?![A-Za-z0-9])/i)?.[1]?.toUpperCase()||'';}
async function copyPrivateMessage(text,button){
  try{await navigator.clipboard.writeText(text);const previous=button.textContent;button.textContent='تم النسخ';setTimeout(()=>{if(button.isConnected)button.textContent=previous;},1200);}
  catch{alert('تعذر النسخ؛ حدّد نص الرسالة وانسخه من قائمة الهاتف');}
}

function conversationSignature(messages){
  return (messages||[])
    .filter(m=>m.mediaType!=="call-signal")
    .map(m=>`${m.id||""}:${m.editedAt||0}:${m.read?1:0}:${m.deliveredAt||0}`)
    .join("|");
}

function renderConversationMessages(messages,{preserveScroll=false}={}){
  const box=$("messages");
  if(!box)return;

  const wasNearBottom=box.scrollHeight-box.scrollTop-box.clientHeight<90;
  box.innerHTML="";
  const seenIds=new Set();
  (messages||[]).filter(m=>m.mediaType!=="call-signal").forEach(m=>{
    if(m.id){if(seenIds.has(m.id))return;seenIds.add(m.id);}
    addRichMessage(m);
  });

  if(!preserveScroll || wasNearBottom){
    box.scrollTop=box.scrollHeight;
  }
}

let conversationRequest=0,syncBusy=false;
function chatVisible(peer){
  return !!peer && peer===selectedUser && !selectedGroup && !document.hidden &&
    $("messagesPage")?.classList.contains("active-page") && $("messagesLayout")?.classList.contains("has-chat");
}
async function loadConversation(username,{silent=false}={}){
  const request=++conversationRequest,account=token;
  if(!username)return;

  try{
    const d=await api(`/api/conversation?token=${encodeURIComponent(token)}&with=${encodeURIComponent(username)}`);
    if(request!==conversationRequest || account!==token || !chatVisible(username))return;
    const messages=d.messages||[];
    const sig=conversationSignature(messages);

    if(!silent || sig!==lastConversationSignature){
      renderConversationMessages(messages,{preserveScroll:silent});
      if(d.before)installHistory(username,d.before,account);
      lastConversationSignature=sig;
    }

    if(ws?.readyState===WebSocket.OPEN && messages.some(m=>m.from===username&&!m.read&&m.mediaType!=="call-signal")){
      send({type:"read",with:username});
    }
  }catch(e){
    console.error("loadConversation",e);
  }
}


function installHistory(peer,before,account){
  const box=$("messages"),btn=document.createElement("button");
  btn.type="button";btn.className="native-button";btn.textContent="رسائل أقدم";
  box.prepend(btn);
  btn.onclick=async()=>{
    btn.disabled=true;
    try{
      const d=await api("/api/history?"+new URLSearchParams({token:account,with:peer,before}));
      if(!btn.isConnected||!chatVisible(peer)||account!==token)return;
      const old=box.scrollHeight,top=box.scrollTop;
      btn.remove();
      const fragment=document.createDocumentFragment();
      for(const m of d.messages){addRichMessage(m);fragment.append(box.lastElementChild);}
      box.prepend(fragment);
      if(d.before)installHistory(peer,d.before,account);
      box.scrollTop=top+box.scrollHeight-old;
    }catch(e){btn.disabled=false;showInAppToast("المحادثة",e.message);}
  };
}
async function syncSocialState(){
  if(syncBusy||document.hidden)return;
  if(!token || !me || callState!=="idle" || pc)return;

  syncBusy=true;
  try{await Promise.allSettled([
    loadChatContacts(),
    loadFriendRequests(),
    chatVisible(selectedUser) ? loadConversation(selectedUser,{silent:true}) : Promise.resolve(),
    loadNotifications()
  ]);}finally{syncBusy=false;}
}
document.addEventListener("visibilitychange",()=>{if(!document.hidden)syncSocialState();});

function startSocialSync(){
  clearInterval(syncTimer);
  syncTimer=setInterval(syncSocialState,25000);
}

async function loadGroups(){
  const d=await api(`/api/groups?token=${encodeURIComponent(token)}`);
  groups=d.groups||[];

  $("groupsList").innerHTML=groups.map(g=>
    `<button class="group-item" data-group="${g.id}">${esc(g.name)}</button>`
  ).join("");

  document.querySelectorAll("[data-group]").forEach(btn=>{
    btn.onclick=()=>{
      selectedGroup=groups.find(g=>g.id===btn.dataset.group)||null;
      selectedUser="";updateChatFlags();$("messageInput").value="";clearPendingChatMedia();
      $("selectedLabel").textContent=selectedGroup?.name||"مجموعة";
      $("messagesLayout")?.classList.add("has-chat");
      document.body.classList.add("chat-fullscreen-open");
      $("messages").innerHTML="";
    };
  });
}

async function loadCalls(){
  const d=await api(`/api/calls?token=${encodeURIComponent(token)}`);
  $("callsList").innerHTML=(d.calls||[]).map(c=>`
    <div class="call-item">
      ${esc(c.with)} — ${c.kind==="audio"?"صوت":"فيديو"}<br>
      <small>${new Date(c.ts).toLocaleString("ar-SA")}</small>
    </div>`).join("") || "لا يوجد سجل";
}

async function getMedia(type,{force=false}={}){
  if(!force && hasUsableLocalStream(type)){
    const localVideo=$("localVideo");
    localVideo.srcObject=localStream;
    localVideo.muted=true;
    localVideo.playsInline=true;
    try{await localVideo.play()}catch{}
    return localStream;
  }

  localStream?.getTracks().forEach(t=>t.stop());
  localStream=null;

  const audioConstraints={
    echoCancellation:true,
    noiseSuppression:true,
    autoGainControl:true
  };

  const primaryConstraints=type==="audio"
    ? {audio:audioConstraints,video:false}
    : {
        audio:audioConstraints,
        video:{
          facingMode:{ideal:"user"},
          width:{ideal:1280,max:1280},
          height:{ideal:720,max:720},
          frameRate:{ideal:24,max:24}
        }
      };

  try{
    try{
      localStream=await navigator.mediaDevices.getUserMedia(primaryConstraints);
    }catch(firstErr){
      if(type!=="video")throw firstErr;

      console.warn("Primary video constraints failed; retrying simple video",firstErr);
      localStream=await navigator.mediaDevices.getUserMedia({
        audio:audioConstraints,
        video:true
      });
    }

    const audioTrack=localStream.getAudioTracks()[0]||null;
    const videoTrack=localStream.getVideoTracks()[0]||null;

    if(!audioTrack){
      throw new Error("لم يتم العثور على مايك فعال");
    }

    if(type==="video" && !videoTrack){
      throw new Error("لم يتم العثور على كاميرا فعالة");
    }

    audioTrack.enabled=true;
    if(videoTrack)videoTrack.enabled=true;

    const localVideo=$("localVideo");
    localVideo.srcObject=localStream;
    localVideo.muted=true;
    localVideo.playsInline=true;
    localVideo.autoplay=true;

    try{await localVideo.play()}catch{}

    return localStream;
  }catch(err){
    console.error("getUserMedia error",err);

    let msg="تعذر تشغيل الكاميرا أو المايك.";

    if(err?.name==="NotAllowedError"){
      msg="اسمح للموقع باستخدام الكاميرا والمايك ثم جرّب مرة أخرى.";
    }else if(err?.name==="NotFoundError"){
      msg="لم يتم العثور على كاميرا أو مايك على هذا الجهاز.";
    }else if(err?.name==="NotReadableError"){
      msg="الكاميرا أو المايك مستخدمان في تطبيق آخر.";
    }else if(err?.name==="OverconstrainedError"){
      msg="إعدادات الكاميرا غير مدعومة على هذا الجهاز.";
    }

    if($("callPeerState"))$("callPeerState").textContent=msg;
    alert(msg);
    throw err;
  }
}
async function flushPendingIce(){
  if(!pc || !pc.remoteDescription)return;

  const queue=[...pendingIceCandidates];
  pendingIceCandidates=[];

  for(const candidate of queue){
    try{
      await pc.addIceCandidate(candidate);
    }catch(err){
      console.warn("ICE add failed",err);
    }
  }
}

async function ensurePeer(){
  if(pc)return pc;

  // جهّز بيانات اعتماد الترحيل والوسائط المحلية بالتوازي لتقليل زمن الإعداد.
  const [turnOk,stream]=await Promise.all([
    ensureTurnIceServers(),
    getMedia(currentCallType)
  ]);

  pendingIceCandidates=[];
  videoSender=null;
  audioSender=null;
  remoteMediaStream=new MediaStream();

  pc=new RTCPeerConnection({
    ...rtcConfig,
    iceCandidatePoolSize:6,
    bundlePolicy:"max-bundle",
    rtcpMuxPolicy:"require"
  });

  for(const track of stream.getTracks()){
    const sender=pc.addTrack(track,stream);

    if(track.kind==="audio")audioSender=sender;
    if(track.kind==="video")videoSender=sender;

    // حافظ على استجابة المكالمات على الهواتف والاتصالات الأبطأ.
    try{
      const params=sender.getParameters();
      params.encodings=params.encodings?.length?params.encodings:[{}];
      if(track.kind==="video"){
        params.encodings[0].maxBitrate=1400000;
        params.encodings[0].maxFramerate=24;
        params.degradationPreference="balanced";
      }else{
        params.encodings[0].maxBitrate=48000;
      }
      await sender.setParameters(params);
    }catch(err){
      console.warn("media sender tuning skipped",err);
    }
  }

  // ننتظر اكتمال ICE في offer/answer؛ لذلك يظل ICE المتدرج ميزة إضافية فقط.
  pc.onicecandidate=e=>{
    if(!e.candidate || !selectedUser || !activeCallId)return;

    sendCallSignal({
      type:"ice",
      to:selectedUser,
      callId:activeCallId,
      candidate:e.candidate
    }).catch(err=>console.warn("ICE signal failed",err));
  };

  pc.ontrack=async e=>{
    if(!remoteMediaStream){
      remoteMediaStream=new MediaStream();
    }

    if(!remoteMediaStream.getTracks().some(t=>t.id===e.track.id)){
      remoteMediaStream.addTrack(e.track);
    }

    const remoteVideo=$("remoteVideo");
    const remoteAudio=$("remoteAudio");

    // أبقِ صوت الطرف الآخر على عنصر واحد فقط. أدى استخدام الدفق نفسه في
    // <video> و<audio> إلى تكرار الصوت أو كتمه في بعض إصدارات Chrome والهواتف.
    remoteVideo.srcObject=remoteMediaStream;
    remoteVideo.playsInline=true;
    remoteVideo.autoplay=true;
    remoteVideo.muted=true;

    if(remoteAudio){
      const remoteAudioTracks=remoteMediaStream.getAudioTracks();
      remoteAudio.srcObject=remoteAudioTracks.length?new MediaStream(remoteAudioTracks):null;
      remoteAudio.autoplay=true;
      remoteAudio.volume=1;
      remoteAudio.muted=false;
    }

    const revealVideo=()=>{
      if(e.track.kind==="video"){
        const empty=document.querySelector(".remote-empty-state");
        if(empty)empty.style.display="none";
        $("callOverlay")?.classList.add("video-established");
        $("callPeerState").textContent="الفيديو متصل";
        $("callStatusText").textContent="مكالمة فيديو جارية";
      }
    };

    e.track.onunmute=async()=>{
      revealVideo();
      try{await remoteVideo.play()}catch{}
      try{await remoteAudio?.play()}catch{}
    };

    revealVideo();

    const playback=[];
    if(e.track.kind==="video")playback.push(remoteVideo.play());
    if(remoteAudio?.srcObject)playback.push(remoteAudio.play());

    const playbackResults=await Promise.allSettled(playback);
    const blocked=playbackResults.some(r=>r.status==="rejected");
    if(blocked){
      console.warn("remote autoplay blocked",playbackResults);
      $("resumeRemoteMediaBtn")?.classList.remove("hidden");
    }else{
      $("resumeRemoteMediaBtn")?.classList.add("hidden");
    }

    if(e.track.kind==="audio" && currentCallType==="audio"){
      $("callPeerState").textContent="الصوت متصل";
    }
  };

  pc.oniceconnectionstatechange=()=>{
    const state=pc?.iceConnectionState||"";

    const labels={
      checking:turnOk?"فحص الاتصال عبر STUN / TURN...":"فحص الاتصال...",
      connected:"تم ربط الوسائط",
      completed:"تم توصيل الوسائط",
      disconnected:"الاتصال ضعيف — إعادة المحاولة...",
      failed:"فشل مسار الوسائط",
      closed:"انتهت المكالمة"
    };

    if(labels[state] && $("callPeerState")){
      $("callPeerState").textContent=labels[state];
    }
  };

  pc.onconnectionstatechange=async()=>{
    const state=pc?.connectionState||"";

    if(state==="connected"){
      setCallState("connected",activeCallPeer,activeCallId);

      if(currentCallType==="video"){
        const remoteHasVideo=remoteMediaStream?.getVideoTracks().some(t=>t.readyState==="live");

        if(!remoteHasVideo){
          $("callPeerState").textContent="الصوت متصل — جاري تشغيل الفيديو...";
        }
      }else{
        $("callPeerState").textContent="الصوت متصل";
      }
    }

    if(state==="failed"){
      $("callPeerState").textContent="إعادة توصيل المكالمة عبر TURN...";

      try{
        await ensureTurnIceServers(true);

        if(pc && selectedUser){
          pc.setConfiguration({
            ...rtcConfig,
            iceCandidatePoolSize:6,
            bundlePolicy:"max-bundle",
            rtcpMuxPolicy:"require"
          });

          const restartOffer=await pc.createOffer({
            iceRestart:true,
            offerToReceiveAudio:true,
            offerToReceiveVideo:currentCallType==="video"
          });

          await pc.setLocalDescription(restartOffer);
          await waitForIceGatheringComplete(pc);

          await sendCallSignal({
            type:"offer",
            to:selectedUser,
            callId:activeCallId,
            sdp:pc.localDescription,
            callType:currentCallType,
            renegotiate:true,
            turnRetry:true,
            iceComplete:true
          });
        }
      }catch(err){
        console.error("ICE restart failed",err);
        $("callPeerState").textContent="تعذر توصيل المكالمة";
      }
    }
  };

  console.log("Local call media",{
    turnReady,
    audio:!!audioSender?.track,
    video:!!videoSender?.track,
    audioState:audioSender?.track?.readyState,
    videoState:videoSender?.track?.readyState
  });

  return pc;
}
async function requestCall(type){
  if(globalThis.AttaMeet?.active)return alert("غادر المكالمة الجماعية أولًا");
  if(window.AttaWatchRoom?.active)return alert("غادر غرفة المشاهدة الحالية أولًا");
  if(!selectedUser)return alert("اختر مستخدمًا أولًا");

  if(callState!=="idle"){
    return alert("في مكالمة أو اتصال جاري بالفعل.");
  }

  currentCallType=type;
  const peer=selectedUser;
  const callId=crypto.randomUUID();

  setCallState("preparing",peer,callId);
  remoteRinging=false;
  showCallOverlay(peer,"جارٍ تجهيز المكالمة...");

  try{
    // يمكن تشغيل إذن الميكروفون والكاميرا وإعداد TURN بالتوازي.
    const [turnOk]=await Promise.all([
      ensureTurnIceServers(),
      getMedia(type)
    ]);

    const empty=document.querySelector(".remote-empty-state");
    if(empty)empty.style.display="grid";

    showCallOverlay(
      peer,
      turnOk?"TURN جاهز — جاري الاتصال...":"جاري الاتصال..."
    );

    // تنتظر نغمة الاتصال تأكيد call-ringing من واجهة المستلم.
    setCallState("outgoing",peer,callId);

    const result=await sendCallSignal({
      type:"call-request",
      to:peer,
      callId,
      callType:type
    });

    // تجنب سباق تأكيد الرنين السريع الذي يصل أثناء انتظار إرسال الطلب.
    const stateText=remoteRinging
      ?"يرن الآن..."
      :"تم إرسال الاتصال — في انتظار الطرف الآخر...";
    $("callPeerState").textContent=stateText;
    $("callStatusText").textContent=stateText;

    clearOutgoingCallTimer();

    outgoingCallTimer=setTimeout(async()=>{
      if(callState==="outgoing" && activeCallId===callId){
        stopCallSounds();

        await sendCallSignal({
          type:"hangup",
          to:peer,
          callId,
          callType:type,
          reason:"timeout"
        }).catch(()=>{});

        await teardownPeer(false);
        hideCallOverlay(false);
        resetCallState();
      }
    },45000);
  }catch(err){
    stopCallSounds();
    await teardownPeer(false).catch(()=>{});
    hideCallOverlay(false);
    resetCallState();

    if(err?.message){
      console.warn("Call start failed",err);
      const denied=err.name==="NotAllowedError"||err.name==="SecurityError";
      showInAppToast("تعذر بدء المكالمة",denied?"اسمح للمتصفح باستخدام الميكروفون والكاميرا ثم حاول مجددًا.":err.message);
    }
  }
}
async function startOffer(){
  await ensurePeer();

  const offer=await pc.createOffer({
    offerToReceiveAudio:true,
    offerToReceiveVideo:currentCallType==="video"
  });

  await pc.setLocalDescription(offer);
  await waitForIceGatheringComplete(pc);

  await sendCallSignal({
    type:"offer",
    to:selectedUser,
    callId:activeCallId,
    sdp:pc.localDescription,
    callType:currentCallType,
    iceComplete:true
  });
}
async function teardownPeer(stopLocal=true){
  stopScreenCapture();
  try{pc?.close()}catch{}
  pc=null;
  videoSender=null;
  audioSender=null;
  pendingIceCandidates=[];
  remoteMediaStream=null;

  const empty=document.querySelector(".remote-empty-state");
  if(empty)empty.style.display="grid";

  if(stopLocal){
    localStream?.getTracks().forEach(t=>t.stop());
    localStream=null;
  }

  $("localVideo").srcObject=null;
  $("remoteVideo").srcObject=null;
  if($("remoteAudio"))$("remoteAudio").srcObject=null;
  $("resumeRemoteMediaBtn")?.classList.add("hidden");
}

async function hangup(notifyPeer=true){
  const peer=activeCallPeer||selectedUser;
  const callId=activeCallId;

  if(notifyPeer && peer && callId){
    await sendCallSignal({
      type:"hangup",
      to:peer,
      callId,
      callType:currentCallType
    }).catch(()=>{});
  }

  await teardownPeer(true);
  resetCallState();
}
let screenCapture=null;
function stopScreenCapture(){
  if(!screenCapture)return;
  const stream=screenCapture;screenCapture=null;
  stream.getTracks().forEach(t=>{t.onended=null;t.stop();});
}
async function shareScreen(){
  const session=pc,sender=session?.getSenders().find(s=>s.track?.kind==="video");
  if(!sender)return alert("ابدأ مكالمة فيديو أولاً");
  if(!navigator.mediaDevices?.getDisplayMedia)return alert("مشاركة الشاشة غير متاحة في هذا المتصفح");
  const restore=async()=>{
    stopScreenCapture();
    if(pc!==session)return;
    await sender.replaceTrack(localStream?.getVideoTracks()[0]||null);
    $("localVideo").srcObject=localStream;
  };
  try{
    if(screenCapture)return await restore();
    const stream=await navigator.mediaDevices.getDisplayMedia({video:true});
    if(pc!==session||screenCapture){stream.getTracks().forEach(t=>t.stop());return;}
    screenCapture=stream;
    const track=stream.getVideoTracks()[0];
    track.onended=()=>restore().catch(()=>{});
    await sender.replaceTrack(track);
    if(screenCapture===stream)$("localVideo").srcObject=stream;
  }catch(e){stopScreenCapture();if(e.name!=="NotAllowedError")alert("تعذرت مشاركة الشاشة");}
}

let postImageData="";
let postVideoData="";
let postVideoUrl="";
let postVideoUploading=false;

const advancedReactions=["love","haha","wow","sad","angry"];
const reactionEmoji={like:"👍",love:"❤️",haha:"😂",wow:"😮",sad:"😢",angry:"😡",dislike:"👎"};



let callAudioCtx=null;
let ringtoneTimer=null;
// أعد الضبط لكل محاولة اتصال صادرة؛ فالتسليم لا يثبت أن الطرف الآخر يرن.
let remoteRinging=false;
let activeRingType="";

function ensureCallAudio(){
  if(!callAudioCtx){
    const AC=window.AudioContext||window.webkitAudioContext;
    if(AC)callAudioCtx=new AC();
  }
  if(callAudioCtx && callAudioCtx.state==="suspended"){
    callAudioCtx.resume().catch(()=>{});
  }
}

function chimeTone(freq,duration=0.20,volume=0.035,delay=0){
  if(!callAudioCtx)return;

  const now=callAudioCtx.currentTime+delay;
  const master=callAudioCtx.createGain();
  const osc1=callAudioCtx.createOscillator();
  const osc2=callAudioCtx.createOscillator();

  osc1.type="sine";
  osc2.type="triangle";

  osc1.frequency.setValueAtTime(freq,now);
  osc2.frequency.setValueAtTime(freq*2,now);

  master.gain.setValueAtTime(0.0001,now);
  master.gain.exponentialRampToValueAtTime(volume,now+0.018);
  master.gain.exponentialRampToValueAtTime(volume*0.62,now+duration*0.42);
  master.gain.exponentialRampToValueAtTime(0.0001,now+duration);

  const overtone=callAudioCtx.createGain();
  overtone.gain.setValueAtTime(0.13,now);

  osc1.connect(master);
  osc2.connect(overtone);
  overtone.connect(master);
  master.connect(callAudioCtx.destination);

  osc1.start(now);
  osc2.start(now);
  osc1.stop(now+duration+0.02);
  osc2.stop(now+duration+0.02);
}

function playIncomingPattern(){
  if(activeRingType!=="incoming")return;
  ensureCallAudio();

  // نمط أصلي لامع وخفيف مستوحى من إحساس تطبيقات المراسلة الحديثة.
  chimeTone(783.99,0.18,0.040,0.00);   // G5
  chimeTone(987.77,0.18,0.040,0.19);   // B5
  chimeTone(1174.66,0.22,0.037,0.38);  // D6
  chimeTone(987.77,0.17,0.032,0.67);   // B5
  chimeTone(1318.51,0.28,0.035,0.86);  // E6
}

function playOutgoingPattern(){
  if(activeRingType!=="outgoing")return;
  ensureCallAudio();

  // انتظار أهدأ للطرف الذي يجري الاتصال.
  chimeTone(523.25,0.22,0.024,0.00);   // C5
  chimeTone(659.25,0.22,0.022,0.28);   // E5
}

function stopCallSounds(){
  activeRingType="";

  if(ringtoneTimer){
    clearInterval(ringtoneTimer);
    ringtoneTimer=null;
  }

  // لا نشغّل ملفات WAV بالتوازي مع WebAudio حتى لا تتداخل الأصوات.
  ["incomingRingAudio","outgoingRingAudio"].forEach(id=>{
    const audio=$(id);
    if(!audio)return;
    try{
      audio.pause();
      audio.currentTime=0;
    }catch{}
  });

  if(navigator.vibrate){
    try{navigator.vibrate(0)}catch{}
  }
}

async function playIncomingRing(){
  stopCallSounds();
  ensureCallAudio();

  activeRingType="incoming";
  playIncomingPattern();
  ringtoneTimer=setInterval(playIncomingPattern,2450);

  if(!callAudioCtx){
    const audio=$("incomingRingAudio");
    if(audio){
      audio.volume=0.35;
      try{await audio.play()}catch{}
    }
  }

  if(navigator.vibrate){
    try{navigator.vibrate([220,140,220,1000])}catch{}
  }
}

async function playOutgoingRing(){
  stopCallSounds();
  ensureCallAudio();

  activeRingType="outgoing";
  playOutgoingPattern();
  ringtoneTimer=setInterval(playOutgoingPattern,2800);

  if(!callAudioCtx){
    const audio=$("outgoingRingAudio");
    if(audio){
      audio.volume=0.25;
      try{await audio.play()}catch{}
    }
  }
}

["pointerdown","touchstart","keydown"].forEach(evt=>{
  document.addEventListener(evt,ensureCallAudio,{once:true,capture:true});
});

let storyMediaData="", pendingChatMedia=null, typingTimer=null, mediaRecorder=null, voiceChunks=[], profileCoverData="";

let callConnectedAt=0,callDisplayTimer=null;
function updateCallPresentation(state){
  const overlay=$("callOverlay");
  if(state==="connected" && !callConnectedAt){
    callConnectedAt=Date.now();
    callDisplayTimer=setInterval(()=>{
      if(currentCallType!=="audio")return;
      const seconds=Math.floor((Date.now()-callConnectedAt)/1000);
      $("callPeerState").textContent=`${String(Math.floor(seconds/60)).padStart(2,"0")}:${String(seconds%60).padStart(2,"0")}`;
    },1000);
  }
  if(state==="idle"){
    clearInterval(callDisplayTimer);callDisplayTimer=null;callConnectedAt=0;
    overlay?.classList.remove("video-established");
    for(const id of ["muteBtn","cameraBtn","speakerBtn"]){$(id)?.classList.remove("is-off");$(id)?.setAttribute("aria-pressed","false")}
    setRoundCallButton("muteBtn","mic","الميكروفون");setRoundCallButton("cameraBtn","video","الكاميرا");
  }
  if(currentCallType==="video" && callConnectedAt)overlay?.classList.add("video-established");
}

let callOverlayOpen=false;


async function setIncomingCallText(peer){
  const update=user=>{if(incomingFrom===peer)$("incomingText").textContent=`${user?.fullName||user?.displayName||"جهة اتصال"} يتصل بك`;};
  update(users.find(u=>u.username===peer));
  try{const d=await api(`/api/profile-public?token=${encodeURIComponent(token)}&username=${encodeURIComponent(peer)}`);update(d.user)}catch{}
}

async function setCallPeerIdentity(username){
  const name=String(username||"").trim();
  if(!name)return;

  let peer=users.find(u=>u.username===name)||null;

  if(!peer && token){
    try{
      const d=await api(`/api/profile-public?token=${encodeURIComponent(token)}&username=${encodeURIComponent(name)}`);
      peer=d.user||null;
    }catch{}
  }

  const display=peer?.fullName||peer?.displayName||peer?.username||name;
  const avatar=peer?.avatar||avatarFallback(display);

  if($("callPeerName"))$("callPeerName").textContent=display;
  if($("remoteEmptyName"))$("remoteEmptyName").textContent=display;

  if($("callPeerAvatar")){
    $("callPeerAvatar").src=avatar;
    $("callPeerAvatar").alt=display;
  }

  if($("remoteEmptyAvatar")){
    $("remoteEmptyAvatar").src=avatar;
    $("remoteEmptyAvatar").alt=display;
  }
}

function showCallOverlay(peerName,stateText="مكالمة جارية"){
  $("screenBtn")?.classList.toggle("hidden",currentCallType!=="video"||!navigator.mediaDevices?.getDisplayMedia);
  callOverlayOpen=true;
  const audioOnly=currentCallType==="audio";
  $("callOverlay")?.classList.toggle("audio-only-call",audioOnly);
  $("cameraBtn")?.classList.toggle("hidden",audioOnly);
  $("localVideo")?.closest(".local-pip")?.classList.toggle("hidden",audioOnly);
  updateCallPresentation(callState);
  $("callTypeLabel").textContent=audioOnly?"مكالمة صوتية":"مكالمة فيديو";
  $("callOverlay").classList.remove("hidden");
  $("callStatusBar").classList.remove("hidden");

  const peer=peerName||selectedUser||incomingFrom||"";
  $("callPeerName").textContent=peer||"مكالمة";
  $("remoteEmptyName").textContent=peer||"الطرف الآخر";
  $("callPeerState").textContent=stateText;
  $("callStatusText").textContent=stateText;

  setCallPeerIdentity(peer);
}

function hideCallOverlay(keepBar=false){
  callOverlayOpen=false;
  $("callOverlay").classList.add("hidden");
  if(!keepBar)$("callStatusBar").classList.add("hidden");
}

$("minimizeCallBtn").onclick=()=>hideCallOverlay(true);
$("openCallViewBtn").onclick=()=>showCallOverlay(selectedUser||incomingFrom||"مكالمة","مكالمة جارية");




function adminEscape(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function adminDate(v){try{return new Date(Number(v)||0).toLocaleString("ar-SA")}catch{return ""}}
function adminSecret(){
  return new Promise(resolve=>{
    const dialog=document.createElement("dialog");dialog.className="admin-secret-dialog";
    dialog.innerHTML=`<form><h3>كلمة حماية الإدارة</h3><p>كلمة مستقلة خاصة بالمدير الرئيسي.</p><label>كلمة الحماية<input type="password" maxlength="128" autocomplete="off" required></label><div><button type="submit">تأكيد</button><button type="button" data-cancel>إلغاء</button></div></form>`;
    const input=dialog.querySelector("input"),form=dialog.querySelector("form");
    const finish=value=>{input.value="";dialog.close();dialog.remove();resolve(value);};
    dialog.addEventListener("cancel",e=>{e.preventDefault();finish(null)});
    dialog.querySelector("[data-cancel]").onclick=()=>finish(null);
    form.onsubmit=e=>{e.preventDefault();if(input.value)finish(input.value)};
    document.body.append(dialog);dialog.showModal();input.focus();
  });
}
async function loadAdminDashboard(){
  if(!["super_admin","moderator"].includes(me?.role))return;
  try{
    const d=await api(`/api/admin/summary?token=${encodeURIComponent(token)}`);
    me.role=d.role;
    document.querySelectorAll("[data-owner-only]").forEach(el=>el.classList.toggle("hidden",d.role!=="super_admin"));
    $("adminSecurityStatus").textContent=d.securityConfigured?"🔒 حذف الحسابات يتطلب كلمة الحماية كل مرة":"🔒 اضبط كلمة مرور حذف الحسابات أولًا";
    const fields={adminUsersCount:"users",adminPostsCount:"posts",adminReportsCount:"reports",adminBannedCount:"banned",adminDisabledCount:"disabled",adminActiveCount:"active",adminOnlineCount:"online",adminRecentCount:"seen24h",adminUsersTodayCount:"usersToday",adminPostsTodayCount:"postsToday",adminUsersWeekCount:"users7Days",adminPostsWeekCount:"posts7Days",adminArchivedCount:"archivedPosts"};
    for(const [id,key] of Object.entries(fields))if($(id))$(id).textContent=d.counts[key]||0;
    const maximum=Math.max(1,...(d.daily||[]).flatMap(day=>[day.users,day.posts]));
    $("adminActivityChart").innerHTML=(d.daily||[]).map(day=>`<div class="activity-row"><time>${adminEscape(day.date.slice(5))}</time><div class="activity-bars"><div class="activity-track"><span style="width:${day.users/maximum*100}%"></span></div><div class="activity-track posts"><span style="width:${day.posts/maximum*100}%"></span></div></div><span>${day.users} / ${day.posts}</span></div>`).join("");
    const resume=$("adminDeleteResume"),canDelete=d.role==="super_admin";
    resume.classList.toggle("hidden",!d.deletion || !canDelete);
    resume.innerHTML=d.deletion&&canDelete?`حذف قيد الاستكمال: @${adminEscape(d.deletion.username)} <button class="danger" data-admin-action="delete_user" data-user="${adminEscape(d.deletion.username)}">استكمال الحذف</button>`:"";
    $("adminRoleBadge").textContent=canDelete?"👑 المدير الرئيسي":"مشرف • دون صلاحية حذف";
    await loadAdminUsers();
  }catch(e){alert(e.message||"تعذر تحميل لوحة الإدارة")}
}
$("adminSecurityCodeBtn").onclick=async()=>{
  try{const d=await api("/api/admin/security/code",{method:"POST",body:JSON.stringify({token})});$("adminSecurityStatus").textContent=`أُرسل الكود إلى ${d.email}`;}catch(e){alert(e.message)}
};
$("adminSecurityForm").onsubmit=async e=>{
  e.preventDefault();const form=e.target,button=form.querySelector("button");button.disabled=true;
  const body={token,code:form.elements.code.value,currentPassword:form.elements.currentPassword.value,newPassword:form.elements.newPassword.value,confirmPassword:form.elements.confirmPassword.value};
  form.elements.newPassword.value="";form.elements.confirmPassword.value="";form.elements.currentPassword.value="";
  try{await api("/api/admin/security/password",{method:"POST",body:JSON.stringify(body)});form.reset();$("adminSecurityStatus").textContent="تم حفظ كلمة الحماية";await loadAdminDashboard();}catch(err){alert(err.message)}finally{body.newPassword="";body.confirmPassword="";body.currentPassword="";button.disabled=false;}
};
let ownerResetPlan=null;
const resetPreviewButton=$("adminResetPreviewBtn"),resetExecuteButton=$("adminResetExecuteBtn"),resetConfirmation=$("adminResetConfirmation");
$("adminResetScope").onchange=()=>{ownerResetPlan=null;$("adminResetConfirmArea").classList.add("hidden");};
resetPreviewButton.onclick=async()=>{
  if(me?.role!=="super_admin")return;
  resetPreviewButton.disabled=true;
  try{
    ownerResetPlan=await api("/api/admin/reset/plan",{method:"POST",body:JSON.stringify({token,scope:$("adminResetScope").value})});
    const scope=ownerResetPlan.scope;
    $("adminResetPreviewReport").textContent=`حسابات للحذف: ${scope.accountsToDelete} • منشورات للحذف: ${scope.postsToDelete} • حساب المدير محفوظ`;
    $("adminResetPhrase").textContent=`اكتب: ${ownerResetPlan.confirmation}`;
    $("adminResetConfirmArea").classList.remove("hidden");resetConfirmation.value="";resetExecuteButton.disabled=true;
  }catch(e){alert(e.message)}finally{resetPreviewButton.disabled=false;}
};
resetConfirmation.oninput=()=>{resetExecuteButton.disabled=!ownerResetPlan || resetConfirmation.value!==ownerResetPlan.confirmation;};
resetExecuteButton.onclick=async()=>{
  if(!ownerResetPlan || resetConfirmation.value!==ownerResetPlan.confirmation)return;
  let adminPassword=ownerResetPlan.scope.kind==="accounts"?await adminSecret():"";if(adminPassword===null)return;
  const report=$("adminResetPreviewReport");resetExecuteButton.disabled=true;resetPreviewButton.disabled=true;resetConfirmation.disabled=true;
  try{
    let result;
    do{result=await api("/api/admin/reset/execute",{method:"POST",body:JSON.stringify({token,planId:ownerResetPlan.planId,confirmation:ownerResetPlan.confirmation,adminPassword})});report.textContent=`تمت معالجة ${result.completed||0} • حساب المدير محفوظ`;}while(!result.done);
    ownerResetPlan=null;$("adminResetConfirmArea").classList.add("hidden");await loadAdminDashboard();
  }catch(e){report.textContent=e.message+" — يمكنك استكمال الحذف من لوحة الإدارة";resetExecuteButton.disabled=false;}
  finally{adminPassword="";resetPreviewButton.disabled=false;resetConfirmation.disabled=false;}
};
let adminUsersNextOffset=null;
async function loadAdminUsers(append=false){
  const q=$("adminUserSearch").value.trim(),canDelete=me?.role==="super_admin";
  const d=await api(`/api/admin/users?token=${encodeURIComponent(token)}&q=${encodeURIComponent(q)}&offset=${append?adminUsersNextOffset||0:0}`);
  const markup=d.users.map(u=>{
    const owner=u.role==="super_admin",moderator=u.role==="moderator",status=u.banned?"محظور":u.disabled?"معطّل":moderator?"مشرف":"مفعّل",username=adminEscape(u.username);
    const action=(name,label)=>`<button type="button" data-admin-action="${name}" data-user="${username}" data-name="${adminEscape(u.displayName||u.username)}">${label}</button>`;
    let actions="";
    if(!owner && (canDelete || !moderator))actions+=u.banned||u.disabled?action("activate","إعادة تفعيل"):action("suspend","تعطيل")+action("ban","حظر");
    if(canDelete && !owner)actions+=action(u.verified?"unverify":"verify",u.verified?"إلغاء التوثيق":"توثيق الحساب")+action("update_user","تعديل الاسم")+action(moderator?"remove_moderator":"make_moderator",moderator?"إزالة الإشراف":"＋ إضافة مشرف")+action("delete_user","🔒 حذف نهائي");
    return `<div class="admin-item"><div class="admin-item-main"><img alt="" src="${safeMediaSrc(u.avatar||avatarFallback(u.displayName||u.username))}"><div class="admin-item-text"><strong>${adminEscape(u.displayName||u.username)}</strong><span>@${username} · ${owner?'مدير رئيسي • محمي':status}</span><span>${adminDate(u.createdAt)}</span></div></div><div class="admin-actions">${actions}</div></div>`;
  }).join("");
  if(append)$("adminUsersList").insertAdjacentHTML("beforeend",markup);else $("adminUsersList").innerHTML=markup||'<div class="admin-empty">لا يوجد مستخدمون</div>';
  adminUsersNextOffset=d.nextOffset;$("adminMoreUsersBtn").classList.toggle("hidden",d.nextOffset===null);
}
$("adminRefreshBtn").onclick=loadAdminDashboard;
$("adminUserSearchBtn").onclick=()=>loadAdminUsers().catch(e=>alert(e.message));
$("adminMoreUsersBtn").onclick=()=>loadAdminUsers(true).catch(e=>alert(e.message));
$("adminPostSearchBtn").onclick=()=>loadAdminPosts().catch(e=>alert(e.message));
async function loadAdminPosts(){
  const d=await api(`/api/admin/posts?token=${encodeURIComponent(token)}&q=${encodeURIComponent($("adminPostSearch").value.trim())}`),owner=me?.role==="super_admin";
  $("adminPostsList").innerHTML=d.posts.map(p=>`<div class="admin-item"><div class="admin-item-text"><strong>@${adminEscape(p.author)}</strong><p class="admin-post-text">${adminEscape(p.text||'منشور وسائط')}</p><span>${adminDate(p.createdAt)}</span></div><div class="admin-actions">${owner?`<button data-admin-action="update_post" data-post="${adminEscape(p.id)}" data-text="${adminEscape(p.text)}">تعديل المنشور</button><button data-admin-action="delete_post" data-post="${adminEscape(p.id)}">🔒 حذف المنشور</button>`:''}</div></div>`).join("")||'<div class="admin-empty">لا توجد منشورات</div>';
}
async function loadAdminReports(){
  const d=await api(`/api/admin/reports?token=${encodeURIComponent(token)}`);
  $("adminReportsList").innerHTML=d.reports.map(r=>`<div class="admin-item"><div class="admin-item-text"><strong>بلاغ من @${adminEscape(r.reporter)}</strong><span>${adminEscape(r.targetType)} · ${adminEscape(r.reason||'بدون سبب')}</span><span>${adminDate(r.createdAt)} ${r.resolved?'· تمت المراجعة':''}</span></div><div class="admin-actions">${r.resolved?'':`<button data-admin-action="resolve_report" data-report="${adminEscape(r.id)}">تمت المراجعة</button>`}</div></div>`).join("")||'<div class="admin-empty">لا توجد بلاغات</div>';
}
document.addEventListener("click",async e=>{
  const tab=e.target.closest("[data-admin-tab]");
  if(tab){
    document.querySelectorAll("[data-admin-tab]").forEach(x=>x.classList.toggle("active",x===tab));
    const name=tab.dataset.adminTab;["users","posts","reports"].forEach(x=>$("admin"+x[0].toUpperCase()+x.slice(1)+"Panel").classList.toggle("hidden",x!==name));
    try{if(name==="users")await loadAdminUsers();if(name==="posts")await loadAdminPosts();if(name==="reports")await loadAdminReports();}catch(err){alert(err.message)}return;
  }
  const btn=e.target.closest("[data-admin-action]");if(!btn)return;
  const action=btn.dataset.adminAction,body={token,action,username:btn.dataset.user||"",postId:btn.dataset.post||"",reportId:btn.dataset.report||""};
  if(["verify","unverify","ban","suspend","delete_post","make_moderator","remove_moderator"].includes(action) && await fbDialog({title:"تأكيد الإجراء",message:"تأكيد تنفيذ الإجراء على العنصر المحدد؟",confirmText:"تأكيد"})===null)return;
  if(action==="delete_user"){if(await fbDialog({title:"حذف الحساب نهائيًا",message:`سيُحذف حساب @${body.username} مع بياناته نهائيًا. هل تريد المتابعة؟`,confirmText:"حذف نهائي"})===null)return;body.confirmation=body.username;}
  if(action==="update_user"){const v=await fbDialog({title:"تعديل الاسم",confirmText:"حفظ",fields:[{label:"الاسم الجديد للحساب",value:btn.dataset.name||""}]});if(v===null)return;body.displayName=v[0];}
  if(action==="update_post"){const v=await fbDialog({title:"تعديل المنشور",confirmText:"حفظ",fields:[{label:"نص المنشور الجديد",value:btn.dataset.text||""}]});if(v===null)return;body.text=v[0];}
  if(action==="delete_user"){body.adminPassword=await adminSecret();if(body.adminPassword===null)return;}
  btn.disabled=true;
  try{
    if(action==="delete_user"){let result;do{result=await api("/api/admin/users/delete",{method:"POST",body:JSON.stringify(body)});btn.textContent=`جاري الحذف... ${result.deletedMedia||0}`;}while(!result.done);}
    else await api("/api/admin/action",{method:"POST",body:JSON.stringify(body)});
    await loadAdminDashboard();const active=document.querySelector("[data-admin-tab].active")?.dataset.adminTab;
    if(active==="posts")await loadAdminPosts();if(active==="reports")await loadAdminReports();
  }catch(err){alert(err.message)}finally{body.adminPassword="";btn.disabled=false;}
});

// الزر العائم يعيش خارج هذا النطاق، فيحتاج مرجعًا عامًا للتنقل
// وإلا أغلق القوس عند الضغط دون دخول الصفحة المختارة.
globalThis.AttaShowPage=pageId=>showPage(pageId);
function showPage(pageId){
  if(pageId!=="homePage")notificationPostTarget="";
  // واجهة المالك فقط. ويرفض Cloudflare بشكل مستقل واجهات الإدارة غير المصرح بها.
  if(pageId==="adminPage" && !["super_admin","moderator"].includes(me?.role))return false;
  const page=$(pageId);
  if(!page || !page.classList.contains("page"))return false;
  document.querySelectorAll(".page").forEach(p=>p.classList.remove("active-page"));
  $(pageId).classList.add("active-page");
  $("appView").dataset.page=pageId;
  window.scrollTo(0,0);
  document.querySelectorAll(".nav-btn").forEach(b=>b.classList.toggle("active",b.dataset.page===pageId));
  document.querySelectorAll(".rail-btn").forEach(b=>b.classList.toggle("active",b.dataset.page===pageId));
  document.querySelectorAll(".fb-lite-tab").forEach(b=>{
    const active=b.dataset.page===pageId;
    b.classList.toggle("active",active);
    if(active)b.setAttribute("aria-current","page");else b.removeAttribute("aria-current");
  });

  document.querySelectorAll("[data-top-page]").forEach(b=>b.setAttribute("aria-current",b.dataset.topPage===pageId?"page":"false"));
  document.dispatchEvent(new CustomEvent("atta:page",{detail:{pageId}}));
  if(pageId==="homePage"){loadPosts();loadStories();}
  if(pageId==="friendsPage"){ loadFriendRequests().catch(()=>{}); loadDesktopSuggestions().catch(()=>{}); if(me?.username)loadFriends(me.username).catch(()=>{}); }
  if(pageId==="adminPage")loadAdminDashboard();
  if(pageId==="notificationsPage"){loadNotifications();loadNotificationPrefs();}
  if(pageId==="profilePage"){
    if(!viewedProfileUsername)viewedProfileUsername=me?.username||"";
    renderProfilePage(viewedProfileUsername);
  }
  if(pageId==="searchPage")resetExploreSearch();
  if(pageId==="savedPage")loadSavedPostsPage();
  if(pageId==="messagesPage"){
    loadStories();
    resetMessagesInbox();
    loadChatContacts();
  }
}


if($("headerSearchBtn")){
  $("headerSearchBtn").onclick=()=>{
    showPage("searchPage");
    setTimeout(()=>$("exploreSearchInput")?.focus(),50);
  };
}

if($("headerCreateBtn")){
  $("headerCreateBtn").onclick=()=>{
    showPage("homePage");
    setTimeout(()=>$("postText")?.focus(),80);
  };
}
if($("mobileHeaderSearchBtn")){
  $("mobileHeaderSearchBtn").onclick=()=>{
    showPage("searchPage");
    setTimeout(()=>$("exploreSearchInput")?.focus(),50);
  };
}


let logoutInProgress=false;

async function logoutCurrentAccount(){
  globalThis.AttaMeet?.close();
  await window.AttaWatchRoom?.leave();
  if(logoutInProgress)return;
  logoutInProgress=true;

  const currentToken=token;
  try{sessionStorage.removeItem(outboxKey());}catch{}

  try{
    if(callState!=="idle" || pc || localStream){
      await hangup(false).catch(()=>{});
    }

    if(currentToken){
      await api("/api/logout",{
        method:"POST",
        body:JSON.stringify({token:currentToken})
      }).catch(()=>{});
    }
  }finally{
    token="";resetPostMedia();
    me=null;
    viewedProfileUsername="";
    viewedFriendState="none";
    selectedUser="";
    selectedGroup=null;
    users=[];
    groups=[];
    chatFriends=[];
    inboxSummaries=new Map();
    inboxSearchQuery="";
    if($("inboxSearchInput"))$("inboxSearchInput").value="";
    inboxStoriesSignature="";
    appSessionStarted=false;

    clearSavedSession();

    clearTimeout(reconnectTimer);
    reconnectTimer=null;
    clearInterval(syncTimer);
    syncTimer=null;
    clearInterval(callSignalPollTimer);
    callSignalPollTimer=null;
    clearInterval(verificationCountdownTimer);
    verificationCountdownTimer=null;

    try{
      if(ws){
        ws.onclose=null;
        ws.close();
      }
    }catch{}
    ws=null;

    resetMessagesInbox();

    document.body.classList.remove("chat-fullscreen-open");
    $("appView").classList.add("hidden");
    $("authView").classList.remove("hidden");
    $("moreMenuPanel")?.classList.add("hidden");

    authMode="login";
    pendingVerificationId="";

    $("authMainFields").classList.remove("hidden");
    $("verificationFields").classList.add("hidden");
    $("registerFields").classList.add("hidden");
    $("confirmPasswordInput").classList.add("hidden");

    $("loginTab").disabled=false;
    $("registerTab").disabled=false;
    $("loginTab").classList.add("active");
    $("registerTab").classList.remove("active");

    $("usernameInput").value="";
    $("passwordInput").value="";
    $("confirmPasswordInput").value="";
    $("verificationCodeInput").value="";

    $("authBtn").disabled=false;
    $("authBtn").textContent="تسجيل الدخول";
    $("authMsg").textContent="تم تسجيل الخروج بنجاح.";

    if($("attaRegisterShortcut")){
      $("attaRegisterShortcut").classList.remove("hidden");
    }

    logoutInProgress=false;
  }
}

function bindLogoutButton(id){
  const btn=$(id);
  if(!btn || btn.dataset.logoutBound==="1")return;

  btn.dataset.logoutBound="1";

  btn.addEventListener("click",async e=>{
    e.preventDefault();
    e.stopPropagation();

    if(await fbDialog({title:"تسجيل الخروج",message:"هل تريد تسجيل الخروج من AL-ATTA؟",confirmText:"تسجيل الخروج"})===null)return;
    await logoutCurrentAccount();
  });
}


document.querySelectorAll(".rail-btn:not(#logoutBtn)").forEach(btn=>{
  btn.onclick=()=>{
    document.querySelectorAll(".rail-btn").forEach(x=>x.classList.remove("active"));
    btn.classList.add("active");
    if(!btn.dataset.page)return;
    if(btn.dataset.page==="profilePage")viewedProfileUsername=me?.username||"";
    showPage(btn.dataset.page);
  };
});

if($("railStoryBtn")){
  $("railStoryBtn").onclick=()=>$("addStoryBtn")?.click();
}



if($("brandProfileBtn")){
  $("brandProfileBtn").onclick=()=>{
    showPage("homePage");
  };
}

document.querySelectorAll("[data-top-page]").forEach(btn=>{
  btn.onclick=()=>showPage(btn.dataset.topPage);
});

if($("friendsFindPeopleBtn")){
  $("friendsFindPeopleBtn").onclick=()=>{
    showPage("searchPage");
    setTimeout(()=>$("exploreSearchInput")?.focus(),80);
  };
}

if($("sideAddStoryBtn"))$("sideAddStoryBtn").onclick=()=>$("addStoryBtn")?.click();


if($("railSavedBtn"))$("railSavedBtn").onclick=()=>showPage("savedPage");
if($("railMoreBtn"))$("railMoreBtn").onclick=()=>showPage("morePage");

if($("postFeelingBtn")){
  $("postFeelingBtn").onclick=async()=>{
    const feeling=await fbDialog({title:"كيف تشعر؟",chips:[{label:"😊 سعيد",value:"سعيد"},{label:"🤩 متحمس",value:"متحمس"},{label:"🙏 ممتن",value:"ممتن"},{label:"😌 فخور",value:"فخور"},{label:"🌿 هادئ",value:"هادئ"}]});
    if(feeling){
      const current=$("postText").value.trim();
      $("postText").value=(current?current+" ":"")+`— أشعر أنني ${feeling}`;
      savePostDraft();
      $("postText").focus();
    }
  };
}

if($("postPollBtn")){
  $("postPollBtn").onclick=async()=>{
    const poll=await openPollDialog();
    if(!poll)return;
    pendingPoll=poll;
    renderPendingPollPreview();
    $("postText")?.focus();
  };
}

if($("postVideoBtn")){
  $("postVideoBtn").onclick=()=>$("postVideoInput")?.click();
}

if($("postVideoInput")){
  $("postVideoInput").onchange=async e=>{
    const f=e.target.files?.[0];
    if(!f)return;
    const preview=$("postVideoPreview");
    const wrap=$("postVideoPreviewWrap");
    const publishBtn=$("publishPostBtn");
    postVideoData="";
    postVideoUrl="";
    wrap?.classList.add("hidden");
    preview?.removeAttribute("src");
    syncCardColorPickerVisibility();
    if(!String(f.type||"").startsWith("video/")){
      showInAppToast("ملف غير صالح","اختر ملف فيديو مدعومًا.");
      e.target.value="";
      return;
    }
    if(f.size>50*1024*1024){
      showInAppToast("الفيديو كبير","الحد الأقصى للفيديو 50 MB.");
      e.target.value="";
      return;
    }
    if(postVideoUploading)return;
    postVideoUploading=true;
    syncCardColorPickerVisibility();
    if(publishBtn)publishBtn.disabled=true;
    showInAppToast("جاري رفع الفيديو","انتظر حتى يكتمل الرفع قبل النشر.");
    try{
      const up=await fetch(`/api/media-upload?kind=video&name=${encodeURIComponent(f.name||"video.mp4")}`,{
        method:"POST",
        headers:{Authorization:"Bearer "+token,"content-type":f.type||"application/octet-stream"},
        body:f
      });
      const d=await up.json().catch(()=>({}));
      if(!up.ok || !d.url){
        if(d.error==="MEDIA_BUCKET_NOT_CONFIGURED")throw new Error("مخزن R2 غير مربوط بالتطبيق. تأكد من MEDIA_BUCKET ثم أعد النشر.");
        throw new Error(d.error||`فشل رفع الفيديو (HTTP ${up.status})`);
      }
      postVideoUrl=String(d.url);
      if(preview)preview.src=postVideoUrl;
      wrap?.classList.remove("hidden");
      showInAppToast("تم رفع الفيديو","الفيديو جاهز للنشر.");
    }catch(err){
      console.error("Video upload failed",err);
      // احتفظ ببديل الفيديو المصغّر الحالي فقط عند تعذر R2.
      if(f.size<=1100000){
        try{
          const data=await new Promise((resolve,reject)=>{
            const reader=new FileReader();
            reader.onload=()=>resolve(String(reader.result||""));
            reader.onerror=()=>reject(new Error("تعذر قراءة الفيديو"));
            reader.readAsDataURL(f);
          });
          postVideoData=data;
          if(preview)preview.src=data;
          wrap?.classList.remove("hidden");
          showInAppToast("تم تجهيز فيديو صغير","سيتم نشره بالطريقة القديمة.");
        }catch(readErr){showInAppToast("تعذر تجهيز الفيديو",readErr.message);}
      }else{
        showInAppToast("تعذر رفع الفيديو",err?.message||"حاول مرة أخرى.");
        e.target.value="";
      }
    }finally{
      postVideoUploading=false;
      syncCardColorPickerVisibility();
      if(publishBtn)publishBtn.disabled=false;
    }
  };
}

document.querySelectorAll(".nav-btn").forEach(btn=>{
  btn.onclick=()=>{
    if(!btn.dataset.page)return;
    if(btn.dataset.page==="profilePage")viewedProfileUsername=me?.username||"";
    showPage(btn.dataset.page);
  };
});

document.querySelectorAll(".fb-lite-tab").forEach(btn=>{
  btn.onclick=()=>{
    if(!btn.dataset.page)return;
    showPage(btn.dataset.page);
    window.scrollTo({top:0,behavior:"smooth"});
  };
});

if($("profileStoryBtn"))$("profileStoryBtn").onclick=()=>$("addStoryBtn")?.click();
document.querySelectorAll('#morePage [data-web-go="profilePage"]').forEach(btn=>{
  btn.addEventListener("click",()=>{viewedProfileUsername=me?.username||"";});
});

if($("openProfileBtn")){
  $("openProfileBtn").onclick=()=>{
    viewedProfileUsername=me?.username||"";
    showPage("profilePage");
  };
}

async function renderProfilePage(username=me?.username){
  if(!me || !username)return;
  viewedProfileUsername=username;

  try{
    const d=await api(`/api/profile-public?token=${encodeURIComponent(token)}&username=${encodeURIComponent(username)}`);
    const p=d.user;
    const self=username===me.username;
    viewedFriendState=d.friendState||"none";

    $("profileAvatarLarge").src=p.avatar||avatarFallback(p.fullName||p.displayName||p.username);
    $("profileName").textContent=(p.fullName||p.displayName||p.username)+(p.verified?" ☑":"");
    $("profileUsername").textContent=""; $("profileUsername").hidden=true; $("profileUsername").style.display="none";
    $("profileBio").textContent=p.bio||"لا توجد نبذة بعد";
    const coverImg=$("profileCoverImage");
    if(coverImg){
      if(p.cover){ coverImg.src=p.cover; coverImg.classList.remove("hidden"); }
      else{ coverImg.removeAttribute("src"); coverImg.classList.add("hidden"); }
    }
    $("friendsCount").textContent=d.friendCount||0;

    $("friendActionBtn").classList.toggle("hidden", self || d.blockRestricted || (d.friendState==="none" && p.allowFriendRequests===false));
    if($("muteUserBtn")){
      $("muteUserBtn").classList.toggle("hidden",self);
      $("muteUserBtn").textContent=d.mutedByMe?"إلغاء الكتم":"كتم";
      if(d.mutedByMe)mutedUsernames.add(username);else mutedUsernames.delete(username);
    }
    $("messageProfileBtn").classList.toggle("hidden", self || d.blockRestricted || d.friendState!=="friends");
    $("myProfileBtn").classList.toggle("hidden",self);
    $("profileEditArea").classList.add("hidden");
    $("toggleProfileEditBtn").classList.toggle("hidden",!self);
    $("profileStoryBtn")?.classList.toggle("hidden",!self);
    $("profileAvatarEditBtn")?.classList.toggle("hidden",!self);
    $("profileCoverEditBtn")?.classList.toggle("hidden",!self);
    $("privateInfoCard").classList.toggle("hidden",!self);
    $("ownAccountActions")?.classList.toggle("hidden",!self);
    $("friendRequestsSection").classList.toggle("hidden",!self);

    if(self){
      const mine=await api(`/api/me?token=${encodeURIComponent(token)}`);
      me={...me,...mine.user};
      $("bioInput").value=me.bio||"";
      $("privateAccountInput").checked=!!me.accountPrivate;
      $("allowFriendRequestsInput").checked=me.allowFriendRequests!==false;
      $("profileCountryInput").value=me.country||"";
      $("profileCityInput").value=me.city||"";
      $("profileEducationInput").value=me.education||"";
      $("profileWorkInput").value=me.work||"";
      const rows=[];
      if(me.phone)rows.push(`<div><span>رقم الهاتف</span><strong>${esc(me.phone)}</strong></div>`);
      if(me.email)rows.push(`<div><span>البريد الإلكتروني</span><strong>${esc(me.email)}</strong></div>`);
      if(me.age)rows.push(`<div><span>العمر</span><strong>${esc(me.age)}</strong></div>`);
      $("profilePrivateMeta").innerHTML=rows.join("")||"<div>لا توجد بيانات خاصة.</div>";
      await loadFriendRequests();
    }else{
      updateFriendButton(viewedFriendState);
    }

    const accountFacts=[["الدولة",p.country],["المدينة",p.city],["التعليم",p.education],["العمل",p.work]];
    $("profileMeta").innerHTML=accountFacts.filter(([,value])=>value).map(([label,value])=>`<div><span>${label}</span><strong>${esc(value)}</strong></div>`).join("")+
      (p.createdAt?`<div><span>إنشاء الحساب</span><strong>${new Date(p.createdAt).toLocaleDateString("ar-SA")}</strong></div>`:"");
    await loadFriends(username);
    await loadProfilePosts(username);
  }catch(e){
    alert(e.message||"تعذر تحميل الملف الشخصي");
  }
}

document.addEventListener("click",e=>{
  const section=e.target.closest("[data-profile-section]"),filter=e.target.closest("[data-profile-filter]");
  if(section){
    document.querySelectorAll("#profilePostsList > *").forEach(card=>card.hidden=false);
    $(section.dataset.profileSection)?.scrollIntoView({behavior:"smooth",block:"start"});
  }
  if(filter){
    const video=filter.dataset.profileFilter==="videos";
    document.querySelectorAll("#profilePostsList > *").forEach(card=>{card.hidden=video?!card.querySelector("video,.post-video-preview,.atta-youtube-post-media"):!card.querySelector(".post-media-img,.post-media-image,img[data-full-src],.profile-post-image");});
    $("profilePostsSection").scrollIntoView({behavior:"smooth",block:"start"});
  }
});

// عارض غامر واحد لوسائط المنشور؛ ويظل مشغّل YouTube الحالي مستقلًا.
const postMediaUI={catalogue:new Map(),playlist:[],index:0,kind:"image",root:null,panel:null,session:null,viewerOpen:false,controls:true,hideTimer:0,panelSerial:0,playSerial:0,zoom:1,panX:0,panY:0,wantPlaying:false,ytId:"",ytMuted:false,ytPlaying:false,ytTime:0,ytDuration:0};

// بطاقات فيديو الموجز: مراقب واحد، تشغيل صامت تلقائي عند الظهور،
// وإيقاف عند الابتعاد، وفيديو واحد فقط يعمل في الموجز في أي وقت.
const feedVideoRatios=new Map();
let feedVideoMuted=true; // زر السماعة في البطاقة يبدّل صوت فيديوهات الموجز كلها
let feedVideoObserver=null,feedVideoPlaying=null;
function pauseFeedVideos(except=null){
  document.querySelectorAll(".post-video-preview video").forEach(v=>{
    if(v!==except&&!v.paused)v.pause();
    if(v!==except)v.closest(".post-video-preview")?.classList.remove("is-playing");
  });
  if(feedVideoPlaying&&feedVideoPlaying!==except)feedVideoPlaying=null;
}
function savingData(){return navigator.connection?.saveData||localStorage.getItem("atta-save-data")==="1";}
$("saveDataChoice").checked=savingData();
$("saveDataChoice").onchange=e=>{localStorage.setItem("atta-save-data",e.target.checked?"1":"0");refreshFeedVideoAutoplay();};
function refreshFeedVideoAutoplay(){
  if(savingData()){pauseFeedVideos();return;}
  for(const v of [...feedVideoRatios.keys()])if(!v.isConnected){feedVideoRatios.delete(v);feedVideoObserver?.unobserve(v);}
  if(postMediaUI.viewerOpen){pauseFeedVideos();return;}
  // تبديل التبويب/تصغير المتصفح لا يوقف فيديو الموجز: نتركه يعمل في
  // الخلفية، وإن أوقفه المتصفح (يفعلها مع الصامت أحيانًا) نستأنفه عند
  // العودة لأن هذا المستمع نفسه يُستدعى عند ظهور التبويب من جديد.
  if(document.hidden)return;
  let best=null,bestRatio=0.6;
  for(const [v,ratio] of feedVideoRatios){
    if(ratio>=bestRatio&&v.isConnected){best=v;bestRatio=ratio;}
  }
  if(!best){pauseFeedVideos();return;}
  pauseFeedVideos(best);
  best.muted=feedVideoMuted;best.loop=true;best.playsInline=true;
  if(best.paused){
    const attempt=best.play();
    if(attempt?.catch)attempt.catch(()=>{
      // المتصفح رفض التشغيل بصوت: أكمل صامتًا وزر السماعة يفتحه.
      if(!best.muted){best.muted=true;feedVideoMuted=true;syncFeedMuteButtons();best.play().catch(()=>{});}
      else best.closest(".post-video-preview")?.classList.remove("is-playing");
    });
  }
  feedVideoPlaying=best;
  best.closest(".post-video-preview")?.classList.add("is-playing");
}
function syncFeedMuteButtons(){
  document.querySelectorAll(".post-video-muted").forEach(btn=>{
    btn.classList.toggle("is-unmuted",!feedVideoMuted);
    btn.setAttribute("aria-label",feedVideoMuted?"تشغيل الصوت":"كتم الصوت");
    btn.setAttribute("title",feedVideoMuted?"تشغيل الصوت":"كتم الصوت");
  });
}
function observeFeedVideos(scope){
  if(!("IntersectionObserver" in window))return;
  if(!feedVideoObserver){
    feedVideoObserver=new IntersectionObserver(entries=>{
      // أثناء إخفاء التبويب قد يبلّغ المراقب بنسبة صفر؛ تجاهلها حتى لا
      // نوقف الفيديو ولا نفسد النسب التي نستأنف بها عند العودة.
      if(document.hidden)return;
      for(const entry of entries)feedVideoRatios.set(entry.target,entry.isIntersecting?entry.intersectionRatio:0);
      refreshFeedVideoAutoplay();
    },{threshold:[0,0.25,0.5,0.6,0.75,1]});
    document.addEventListener("visibilitychange",refreshFeedVideoAutoplay);
  }
  scope.querySelectorAll(".post-video-preview video").forEach(v=>{
    v.muted=feedVideoMuted;v.loop=true;v.playsInline=true;
    if(!feedVideoRatios.has(v)){feedVideoRatios.set(v,0);feedVideoObserver.observe(v);}
    if(!v.dataset.feedBound){v.dataset.feedBound="1";v.addEventListener("pause",()=>v.closest(".post-video-preview")?.classList.remove("is-playing"));}
  });
  refreshFeedVideoAutoplay();
}
function formatMediaTime(seconds){
  if(!Number.isFinite(seconds)||seconds<0)return "0:00";
  const total=Math.floor(seconds),h=Math.floor(total/3600),m=Math.floor(total%3600/60),sec=total%60;
  return (h?h+":"+String(m).padStart(2,"0"):String(m))+":"+String(sec).padStart(2,"0");
}
function postTotalReactionCount(post){
  if(Number.isFinite(post.reactionCount))return Math.max(0,post.reactionCount);
  const names=new Set(post.likes||[]);
  for(const list of Object.values(post.reactions||{}))if(Array.isArray(list))for(const name of list)names.add(name);
  return names.size;
}
function currentMediaPost(){return postMediaUI.playlist[postMediaUI.index]||null;}
// منشور فيديو للعارض: مرفوع، أو YouTube بعلامته في النص. قبل هذا كانت
// منشورات YouTube خارج قائمة الريلز أصلًا (لا post.video لها) فلا تظهر
// عند السحب، ونقرها يشغّلها صغيرة داخل الموجز فقط.
function postMediaIsVideo(post){return !!post?.video||!!youtubePostInfo(post?.text).id;}

// ---- تشغيل الخلفية لفيديوهات المنشورات المرفوعة (العارض) ----
// Media Session: عنوان/مؤلف/صورة على شاشة القفل وإشعار الوسائط،
// وتحكم تشغيل/إيقاف/تقديم/تأخير/إيقاف كامل. لا نطالب بها لفيديو
// الموجز الصامت حتى لا نخطف تحكم نظام التشغيل بلا صوت.
function mediaSessionArtwork(post,author){
  for(const value of [author?.avatar,post?.image]){
    const s=String(value||"");
    if(!s||s.length>524288)continue;
    if(/^\/media\/[a-z0-9_-]+\/[a-z0-9._-]+$/i.test(s))return [{src:new URL(s,location.origin).href}];
    if(/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(s))return [{src:s}];
    try{const u=new URL(s);if(u.protocol==="https:"&&u.hostname&&!u.username&&!u.password)return [{src:u.href}];}catch(_){}
  }
  return [];
}
function syncMediaSessionState(video){
  if(!("mediaSession" in navigator)||!postMediaUI.viewerOpen||postMediaUI.kind!=="video")return;
  const state=video.ended?"none":video.paused?"paused":"playing";
  const key=state+"|"+Math.floor(video.currentTime||0)+"|"+Math.floor(video.duration||0);
  if(postMediaUI.mediaSessionKey===key)return;
  postMediaUI.mediaSessionKey=key;
  try{navigator.mediaSession.playbackState=state;}catch(_){}
  if(Number.isFinite(video.duration)&&video.duration>0&&navigator.mediaSession.setPositionState){
    try{navigator.mediaSession.setPositionState({duration:video.duration,
      playbackRate:video.playbackRate||1,
      position:Math.min(Math.max(0,video.currentTime||0),video.duration)});}catch(_){}
  }
}
function updateViewerMediaSession(video){
  if(!("mediaSession" in navigator)||typeof MediaMetadata!=="function")return;
  const post=currentMediaPost();
  if(!post||!postMediaUI.viewerOpen||postMediaUI.kind!=="video")return;
  const author=post.authorInfo||{username:post.author,displayName:post.author};
  const authorName=author.fullName||author.displayName||author.username||post.author||"مستخدم";
  const caption=youtubePostInfo(post.text).text.split("\n").find(line=>line.trim())?.trim()||"";
  try{
    navigator.mediaSession.metadata=new MediaMetadata({
      title:(caption||"فيديو من "+authorName).slice(0,120),
      artist:authorName,album:"AL-ATTA",
      artwork:mediaSessionArtwork(post,author)});
  }catch(_){}
  const seekBy=delta=>{if(Number.isFinite(video.duration))
    video.currentTime=Math.min(video.duration,Math.max(0,video.currentTime+delta));};
  const handlers={
    play:()=>{postMediaUI.wantPlaying=true;postMediaUI.playViewerVideo?.(false);},
    pause:()=>{postMediaUI.wantPlaying=false;video.pause();},
    stop:()=>{postMediaUI.wantPlaying=false;video.pause();try{video.currentTime=0;}catch(_){}},
    seekbackward:details=>seekBy(-(details?.seekOffset||10)),
    seekforward:details=>seekBy(details?.seekOffset||10),
    seekto:details=>{if(Number.isFinite(details?.seekTime)){
      if(details.fastSeek&&video.fastSeek)video.fastSeek(details.seekTime);
      else video.currentTime=details.seekTime;}},
    previoustrack:()=>changePostVideo(-1),
    nexttrack:()=>changePostVideo(1),
    // متصفحات تدعمها (Chrome): نافذة مصغرة تلقائيًا عند مغادرة التبويب
    // إن فعّلها المستخدم من إعدادات المتصفح؛ غيرها يتجاهلها بأمان.
    enterpictureinpicture:()=>{video.requestPictureInPicture?.().catch(()=>{});}
  };
  for(const [action,handler] of Object.entries(handlers)){
    try{navigator.mediaSession.setActionHandler(action,handler);}catch(_){}
  }
  postMediaUI.mediaSessionKey="";
  syncMediaSessionState(video);
}
function clearViewerMediaSession(){
  if(!("mediaSession" in navigator))return;
  postMediaUI.mediaSessionKey="";
  try{navigator.mediaSession.metadata=null;navigator.mediaSession.playbackState="none";}catch(_){}
  for(const action of ["play","pause","stop","seekbackward","seekforward","seekto","previoustrack","nexttrack","enterpictureinpicture"]){
    try{navigator.mediaSession.setActionHandler(action,null);}catch(_){}
  }
}

/** Share only public HTTPS reels; don't expose session credentials or local data URLs. */
function externalReelUrl(post){
  const ytId=!post?.video?youtubePostInfo(post?.text).id:"";
  if(ytId)return "https://www.youtube.com/watch?v="+ytId;
  if(!post||typeof post.video!=="string"||!post.video.trim())return "";
  try{
    const url=new URL(post.video,location.origin);
    if(url.protocol!=="https:"||url.username||url.password)return "";
    const privateKeys=new Set(["token","access_token","auth","signature","sig","key"]);
    if([...url.searchParams.keys()].some(key=>privateKeys.has(key.toLowerCase())))return "";
    return url.href;
  }catch{return "";}
}
async function shareReelExternally(){
  const url=externalReelUrl(currentMediaPost());
  const note=msg=>postMediaUI.showMediaError?.(msg,false);
  if(!url){note("هذا الفيديو ليس له رابط عام قابل للمشاركة.");return;}
  try{
    if(navigator.share){await navigator.share({title:"AL-ATTA Media",url});return;}
    if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(url);
      note("تم نسخ رابط الفيديو للمشاركة.");return;}
    const copyVals=await fbDialog({title:"رابط الفيديو",confirmText:"نسخ الرابط",fields:[{label:"انسخ الرابط وشاركه",value:url,readonly:true}]});
    if(copyVals!==null){try{await navigator.clipboard.writeText(url);note("تم نسخ رابط الفيديو للمشاركة.");}catch(_){}}
  }catch(error){
    if(error?.name!=="AbortError")note("تعذر فتح المشاركة. انسخ الرابط وأعد المحاولة.");
  }
}

function mediaLayerState(panel=null){return {session:postMediaUI.session,viewer:postMediaUI.viewerOpen,panel};}
function pushMediaHistory(panel=null){history.pushState({...history.state,attaPostMedia:mediaLayerState(panel)},"");}
function postMediaBack(){history.back();}
function refreshMediaBody(){document.body.classList.toggle("post-media-open",postMediaUI.viewerOpen||!!postMediaUI.panel);}
// مثل يوتيوب: في ملء الشاشة يظهر التحكم فوق الفيديو بالضغط ويختفي
// تلقائيًا بعد 3 ثوانٍ أثناء التشغيل؛ خارج ملء الشاشة يبقى ظاهرًا.
function setMediaControls(){
  postMediaUI.controls=true;
  postMediaUI.root?.classList.remove("controls-hidden");
  clearTimeout(postMediaUI.hideTimer);
  if(document.fullscreenElement===postMediaUI.root&&postMediaUI.root?.classList.contains("playing")){
    postMediaUI.hideTimer=setTimeout(()=>{
      if(document.fullscreenElement===postMediaUI.root&&postMediaUI.root?.classList.contains("playing")){
        postMediaUI.controls=false;
        postMediaUI.root?.classList.add("controls-hidden");
      }
    },3000);
  }
}
function syncMediaSaveState(post){
  const btn=postMediaUI.root?.querySelector('[data-media-save]');
  if(!btn||!post)return;
  btn.classList.toggle("active",!!post.savedByMe);
  btn.setAttribute("aria-pressed",String(!!post.savedByMe));
  btn.setAttribute("aria-label",post.savedByMe?"إلغاء حفظ المنشور":"حفظ المنشور");
  btn.querySelector(".post-media-count").textContent=post.savedByMe?"محفوظ":"حفظ";
}
function updateMediaStats(id,data){
  const post=postMediaUI.catalogue.get(id);
  for(const item of [post,...postMediaUI.playlist.filter(p=>p.id===id)])if(item){item.reactionCount=data.reactionCount??item.reactionCount;item.commentCount=data.commentCount??item.commentCount;item.myReaction=data.myReaction??item.myReaction;}
  if(currentMediaPost()?.id!==id||!postMediaUI.viewerOpen)return;
  const root=postMediaUI.root;
  root.querySelector('[data-media-people]').textContent=String(postTotalReactionCount(post||data));
  root.querySelector('[data-media-comments] .post-media-count').textContent=String(Number(data.commentCount??post?.commentCount??0));
  if(data.saved!==undefined&&post)post.savedByMe=!!data.saved;
  syncMediaSaveState(post);
  root.querySelector('[data-media-react]').classList.toggle("active",!!(data.myReaction??post?.myReaction));
}
function closePostPanel(){
  postMediaUI.panelSerial++;
  postMediaUI.panel?.remove();postMediaUI.panel=null;
  refreshMediaBody();setMediaControls(true);
  if(postMediaUI.viewerOpen)postMediaUI.root?.focus();
}
function closePostViewer(){
  postMediaUI.viewerOpen=false;postMediaUI.wasFullscreen=false;postMediaUI.wantPlaying=false;clearTimeout(postMediaUI.hideTimer);postMediaUI.playSerial++;
  const video=postMediaUI.root?.querySelector("video");
  if(video&&document.pictureInPictureElement===video)document.exitPictureInPicture?.().catch(()=>{});
  if(video){video.pause();video.removeAttribute("src");video.load();}
  postMediaUI.root?.querySelector(".post-media-youtube")?.replaceChildren();
  postMediaUI.ytId="";postMediaUI.ytPlaying=false;
  clearViewerMediaSession();
  if(postMediaUI.root)postMediaUI.root.hidden=true;
  if(document.fullscreenElement===postMediaUI.root)postMediaUI.exitPromise=document.exitFullscreen?.().catch(()=>{});
  refreshMediaBody();postMediaUI.previousFocus?.focus?.();
  refreshFeedVideoAutoplay();
}
function resetPostMedia(){postMediaUI.preload?.removeAttribute("src");postMediaUI.preload?.load();closePostPanel();closePostViewer();postMediaUI.catalogue.clear();postMediaUI.playlist=[];postMediaUI.session=null;}
window.addEventListener("popstate",event=>{
  if(!postMediaUI.viewerOpen&&!postMediaUI.panel)return;
  const target=event.state?.attaPostMedia;
  if(!target||target.session!==postMediaUI.session){closePostPanel();closePostViewer();postMediaUI.session=null;return;}
  if(!target.panel)closePostPanel();
  if(!target.viewer)closePostViewer();
});
document.addEventListener("fullscreenchange",()=>{
  // الخروج من ملء الشاشة يرجع للعارض نفسه بنفس الموضع والوقت مثل
  // يوتيوب، ولا يغلق العارض (كان يغلقه فيبدو الزر معطّلًا).
  postMediaUI.wasFullscreen=document.fullscreenElement===postMediaUI.root;
  postMediaUI.syncMediaControls?.();
  setMediaControls();
});
function needsPostReader(text){return text.length>320||(text.match(/\n/g)||[]).length>5;}
function postTextPreview(text){return Array.from(text).slice(0,320).join('').split('\n').slice(0,6).join('\n').trimEnd();}

const CARD_GRADIENTS=[["#1877F2","#7B2FF7"],["#F02849","#F5533D"],["#0BA360","#3CBA92"],["#F7971E","#FFD200"],["#8E2DE2","#FF6A95"],["#11998E","#38EF7D"],["#FC4A1A","#F7B733"],["#232526","#414345"]];
function cardColorIndex(post){
  if(Number.isInteger(post?.cardColor)&&post.cardColor>=0&&post.cardColor<8)return post.cardColor;
  const seed=String(post?.id||"")+String(post?.text||"");let h=0;
  for(let i=0;i<seed.length;i++)h=(h*31+seed.charCodeAt(i))>>>0;
  return h%8;
}
function isColorCardPost(post){
  const text=youtubePostInfo(post?.text||"").text.trim();
  return text.length>0&&Array.from(text).length<=130&&!post.image&&!post.video&&!post.sharedPost&&!post.poll&&!youtubePostInfo(post.text).id;
}
function renderPostText(post,classes='post-text reference-post-text'){
  const text=youtubePostInfo(post.text).text;if(!text)return '';
  if(isColorCardPost(post)&&(classes.includes('reference-post-text')||classes.includes('profile-post-text'))){
    const g=CARD_GRADIENTS[cardColorIndex(post)];
    return `<div class="color-card-post" style="background:linear-gradient(135deg,${g[0]},${g[1]})"><span>${mentionHtml(text)}</span></div>`;
  }
  if(!needsPostReader(text))return `<div class="${classes}">${mentionHtml(text)}</div>`;
  return `<button type="button" class="${classes} post-text-preview" data-read-post="${esc(post.id)}"><span>${esc(postTextPreview(text))}…</span><strong>عرض المزيد</strong></button>`;
}

// ---- مزايا المنشورات: استطلاعات حقيقية، تثبيت، كتم، رابط، مسودة ----
let pendingPoll=null;
let selectedCardColor=null;
// ألوان الكارت لا تظهر في المنشئ إلا بعد كتابة نص قصير فعلي، وتختفي
// تمامًا بلا نص أو مع صورة/فيديو/استطلاع لأن الكارت للنصي القصير وحده.
function syncCardColorPickerVisibility(){
  const picker=document.querySelector(".card-color-picker");
  if(!picker)return;
  const text=($("postText")?.value||"").trim();
  const show=Array.from(text).length>=1&&Array.from(text).length<=130&&
    !postImageData&&!postVideoData&&!postVideoUrl&&!postVideoUploading&&!pendingPoll;
  picker.classList.toggle("picker-hidden",!show);
  picker.setAttribute("aria-hidden",show?"false":"true");
  if("inert" in picker)picker.inert=!show;
}
const mutedUsernames=new Set();

function pollTimeLeftAr(endsAt){
  const ms=Number(endsAt||0)-Date.now();
  if(ms<=0)return "انتهى الاستطلاع";
  const hours=Math.floor(ms/3600000),minutes=Math.floor(ms%3600000/60000);
  if(hours>=24)return `يتبقى ${Math.floor(hours/24)} يوم`;
  if(hours>=1)return `يتبقى ${hours} ساعة`;
  return `يتبقى ${Math.max(1,minutes)} دقيقة`;
}

// مكوّن عرض واحد للاستطلاع في الموجز والبروفايل والمحفوظة والمشاركات.
function renderPoll(post){
  const poll=post?.poll;
  if(!poll||!Array.isArray(poll.options))return "";
  const ended=Number(poll.endsAt||0)<=Date.now();
  const total=Number(poll.totalVotes||0);
  const options=poll.options.map(option=>{
    const count=Number(option.count||0);
    const percent=total?Math.round(count*100/total):0;
    const mine=String(poll.myVote||"")===String(option.id);
    return `<button type="button" class="poll-option${mine?" mine":""}" data-poll-vote="${esc(post.id)}" data-poll-option="${esc(option.id)}" ${ended?"disabled":""} aria-pressed="${mine}">
      <span class="poll-option-fill" style="width:${percent}%"></span>
      <span class="poll-option-text">${mine?"✓ ":""}${esc(option.text)}</span>
      <span class="poll-option-count">${percent}% · ${count}</span>
    </button>`;
  }).join("");
  return `<div class="post-poll" data-poll-for="${esc(post.id)}">
    <div class="poll-question">${esc(poll.question)}</div>
    <div class="poll-options">${options}</div>
    <div class="poll-meta"><span>${total} صوت</span><span>${ended?"انتهى الاستطلاع":pollTimeLeftAr(poll.endsAt)}</span>${poll.myVote&&!ended?"<span>يمكنك تغيير صوتك</span>":""}</div>
  </div>`;
}

function pinnedBadge(post){
  return post?.pinned?`<span class="pinned-badge">مثبت</span>`:"";
}

function editedBadge(post){
  return post?.editedAt?`<span class="edited-badge">تم التعديل</span>`:"";
}

function commentPinnedBadge(comment){
  return comment?.pinned?`<span class="pinned-badge comment-pinned-badge">مثبت</span>`:"";
}

// آخر نسخة معروضة من كل منشور، لحوار التعديل من دون جلب إضافي.
const knownPosts=new Map();

function postMenuHtml(post){
  knownPosts.set(post.id,post);
  const own=post.author===me?.username;
  const muted=mutedUsernames.has(post.author);
  return `<span class="fb-lite-post-menu-wrap"><button class="post-menu-btn" type="button" data-post-menu="${esc(post.id)}" aria-label="المزيد" aria-haspopup="menu">${iconDots()}</button><span class="fb-lite-post-menu hidden" role="menu">
    ${own?`<button type="button" data-edit-post="${esc(post.id)}">تعديل المنشور</button>
    <button type="button" data-pin-post="${esc(post.id)}" data-pinned="${post.pinned?"1":""}">${post.pinned?"إلغاء تثبيت المنشور":"تثبيت المنشور في ملفي"}</button>`:`<button type="button" data-mute-author="${esc(post.author)}">${muted?"إلغاء كتم المؤلف":"كتم المؤلف"}</button>`}
    <button type="button" data-hide-post="${esc(post.id)}" data-hidden="${post.hiddenByMe?"1":""}">${post.hiddenByMe?"إظهار في موجزي":"إخفاء من موجزي"}</button>
    <button type="button" data-assign-collection="${esc(post.id)}">نقل إلى مجموعة محفوظة</button>
    <button type="button" data-copy-post-link="${esc(post.id)}">نسخ رابط المنشور</button>
    <button type="button" data-external-share-post="${esc(post.id)}">مشاركة خارجية</button>
    ${own?`<button type="button" data-delete-post="${esc(post.id)}">حذف المنشور</button>`:""}
    <button type="button" data-report-post="${esc(post.id)}">إبلاغ عن المنشور</button>
  </span></span>${!own&&!post.hiddenByMe?`<button class="post-close-btn" type="button" data-hide-post="${esc(post.id)}" data-hidden="" aria-label="إخفاء المنشور" title="إخفاء المنشور">${uiIcon("x")}</button>`:""}`;
}

function postLink(postId){
  return `${location.origin}${location.pathname}?post=${encodeURIComponent(postId)}`;
}

async function copyTextToClipboard(text){
  try{await navigator.clipboard.writeText(text);return true;}catch{}
  const area=document.createElement("textarea");
  area.value=text;area.style.position="fixed";area.style.opacity="0";
  document.body.append(area);area.select();
  let ok=false;
  try{ok=document.execCommand("copy");}catch{}
  area.remove();
  return ok;
}

async function loadMutedUsers(){
  try{
    const d=await api(`/api/muted-users?token=${encodeURIComponent(token)}`);
    mutedUsernames.clear();
    (d.muted||[]).forEach(name=>mutedUsernames.add(name));
  }catch{}
}

async function toggleMuteUser(username,muted){
  const d=await api("/api/user-mute",{method:"POST",body:JSON.stringify({token,username,muted})});
  if(d.muted)mutedUsernames.add(username);else mutedUsernames.delete(username);
  document.querySelectorAll(`[data-mute-author="${CSS.escape(username)}"]`)
    .forEach(btn=>btn.textContent=d.muted?"إلغاء كتم المؤلف":"كتم المؤلف");
  return d.muted;
}

// مسودة نص المنشور محفوظة لكل مستخدم على حدة، وتُمسح بعد نجاح النشر فقط.
function draftKey(){return me?.username?`tawasol_alatta_draft_${me.username}`:"";}
function savePostDraft(){
  syncCardColorPickerVisibility();
  const key=draftKey();if(!key)return;
  try{
    const value=$("postText")?.value||"";
    if(value)localStorage.setItem(key,value.slice(0,50000));
    else localStorage.removeItem(key);
  }catch{}
}
function restorePostDraft(){
  const key=draftKey();if(!key||!$("postText")||$("postText").value){syncCardColorPickerVisibility();return;}
  try{$("postText").value=localStorage.getItem(key)||"";}catch{}
  syncCardColorPickerVisibility();
}
function clearPostDraft(){
  const key=draftKey();if(!key)return;
  try{localStorage.removeItem(key);}catch{}
}

function renderPendingPollPreview(){
  syncCardColorPickerVisibility();
  const wrap=$("postPollPreview");if(!wrap)return;
  if(!pendingPoll){wrap.classList.add("hidden");wrap.innerHTML="";return;}
  wrap.classList.remove("hidden");
  wrap.innerHTML=`<div class="poll-preview-head"><strong>استطلاع</strong><span>${pendingPoll.durationHours} ساعة</span>
    <button type="button" data-remove-pending-poll>إزالة الاستطلاع</button></div>
    <div class="poll-question">${esc(pendingPoll.question)}</div>
    ${pendingPoll.options.map(option=>`<div class="poll-preview-option">${esc(option)}</div>`).join("")}`;
  wrap.querySelector("[data-remove-pending-poll]").onclick=()=>{
    pendingPoll=null;renderPendingPollPreview();
  };
}

function openPollDialog(){
  return new Promise(resolve=>{
    const overlay=document.createElement("div");
    overlay.className="fb-dialog-overlay";
    const card=document.createElement("div");
    card.className="fb-dialog-card poll-dialog-card";
    card.setAttribute("role","dialog");card.setAttribute("aria-modal","true");card.setAttribute("aria-label","إنشاء استطلاع");
    card.innerHTML=`<h3>إنشاء استطلاع</h3>
      <label class="fb-dialog-label">سؤال الاستطلاع</label>
      <input class="fb-dialog-input" data-poll-question maxlength="280" placeholder="اكتب سؤال الاستطلاع...">
      ${[1,2,3,4].map(n=>`<label class="fb-dialog-label">الخيار ${["الأول","الثاني","الثالث","الرابع"][n-1]}${n>2?" (اختياري)":""}</label>
      <input class="fb-dialog-input" data-poll-option-input maxlength="80" placeholder="خيار ${n}">`).join("")}
      <label class="fb-dialog-label">مدة الاستطلاع</label>
      <select class="fb-dialog-input" data-poll-duration>
        <option value="1">ساعة واحدة</option><option value="6">6 ساعات</option>
        <option value="12">12 ساعة</option><option value="24" selected>يوم واحد</option>
        <option value="72">3 أيام</option><option value="168">أسبوع</option>
      </select>
      <p class="poll-dialog-error" role="alert"></p>
      <div class="fb-dialog-actions">
        <button type="button" class="fb-dialog-cancel">إلغاء</button>
        <button type="button" class="fb-dialog-ok">إضافة الاستطلاع</button>
      </div>`;
    overlay.append(card);document.body.append(overlay);
    const questionInput=card.querySelector("[data-poll-question]");
    const optionInputs=[...card.querySelectorAll("[data-poll-option-input]")];
    const durationSelect=card.querySelector("[data-poll-duration]");
    if(pendingPoll){
      questionInput.value=pendingPoll.question;
      pendingPoll.options.forEach((option,i)=>{if(optionInputs[i])optionInputs[i].value=option;});
      durationSelect.value=String(pendingPoll.durationHours);
    }
    const close=value=>{overlay.remove();resolve(value);};
    card.querySelector(".fb-dialog-cancel").onclick=()=>close(null);
    overlay.addEventListener("click",e=>{if(e.target===overlay)close(null);});
    card.querySelector(".fb-dialog-ok").onclick=()=>{
      const question=questionInput.value.trim();
      const options=optionInputs.map(input=>input.value.trim()).filter(Boolean);
      const error=card.querySelector(".poll-dialog-error");
      if(!question){error.textContent="اكتب سؤال الاستطلاع أولًا.";questionInput.focus();return;}
      if(options.length<2){error.textContent="أضف خيارين على الأقل.";return;}
      if(new Set(options).size!==options.length){error.textContent="خيارات الاستطلاع مكررة، عدّلها.";return;}
      close({question,options,durationHours:Number(durationSelect.value)||24});
    };
    questionInput.focus();
  });
}

// حوار تعديل نص منشوري؛ الوسائط والاستطلاع لا يتغيران.
function openEditPostDialog(post){
  return new Promise(resolve=>{
    const overlay=document.createElement("div");
    overlay.className="fb-dialog-overlay";
    const card=document.createElement("div");
    card.className="fb-dialog-card edit-post-dialog-card";
    card.setAttribute("role","dialog");card.setAttribute("aria-modal","true");card.setAttribute("aria-label","تعديل المنشور");
    card.innerHTML=`<h3>تعديل المنشور</h3>
      <label class="fb-dialog-label">نص المنشور</label>
      <textarea class="fb-dialog-input edit-post-text" maxlength="50000" rows="6" placeholder="اكتب نص المنشور..."></textarea>
      <p class="poll-dialog-error" role="alert"></p>
      <div class="fb-dialog-actions">
        <button type="button" class="fb-dialog-cancel">إلغاء</button>
        <button type="button" class="fb-dialog-ok">حفظ التعديل</button>
      </div>`;
    overlay.append(card);document.body.append(overlay);
    const textInput=card.querySelector(".edit-post-text");
    textInput.value=post?.text||"";
    const close=value=>{overlay.remove();resolve(value);};
    card.querySelector(".fb-dialog-cancel").onclick=()=>close(null);
    overlay.addEventListener("click",e=>{if(e.target===overlay)close(null);});
    card.querySelector(".fb-dialog-ok").onclick=async()=>{
      const error=card.querySelector(".poll-dialog-error");
      const okBtn=card.querySelector(".fb-dialog-ok");
      okBtn.disabled=true;error.textContent="";
      try{
        const d=await api("/api/post-edit",{method:"POST",body:JSON.stringify({token,postId:post.id,text:textInput.value})});
        close(d.post||true);
      }catch(err){error.textContent=err.message;okBtn.disabled=false;}
    };
    textInput.focus();
  });
}

// ---- جدولة المنشورات من المؤلّف ----
let pendingPublishAt=null;

function scheduleInputBounds(){
  const input=$("postScheduleInput");if(!input)return;
  const fmt=ts=>{const d=new Date(ts);const pad=n=>String(n).padStart(2,"0");
    return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;};
  input.min=fmt(Date.now()+60000);
  input.max=fmt(Date.now()+30*24*60*60*1000);
}

function renderScheduleState(){
  const row=$("postScheduleRow"),label=$("postScheduleLabel"),btn=$("postScheduleBtn");
  if(!row)return;
  row.classList.toggle("hidden",!pendingPublishAt);
  if(label&&pendingPublishAt)
    label.textContent="سيُنشر في: "+new Date(pendingPublishAt).toLocaleString("ar-EG",{dateStyle:"medium",timeStyle:"short"});
  if(btn)btn.classList.toggle("active",!!pendingPublishAt);
  const publishLabel=$("publishPostBtn")?.querySelector("span:last-child");
  if(publishLabel)publishLabel.textContent=pendingPublishAt?"جدولة":"نشر";
}

function clearSchedule(){
  pendingPublishAt=null;
  if($("postScheduleInput"))$("postScheduleInput").value="";
  renderScheduleState();
}

if($("postScheduleBtn")){
  $("postScheduleBtn").onclick=()=>{
    const row=$("postScheduleRow");
    scheduleInputBounds();
    row?.classList.remove("hidden");
    $("postScheduleInput")?.focus();
  };
}
if($("postScheduleInput")){
  $("postScheduleInput").onchange=e=>{
    const value=e.target.value?new Date(e.target.value).getTime():null;
    if(!value){clearSchedule();return;}
    if(value<Date.now()+60000||value>Date.now()+30*24*60*60*1000){
      showInAppToast("وقت غير صالح","اختر وقتًا بعد دقيقة على الأقل وخلال 30 يومًا.");
      clearSchedule();return;
    }
    pendingPublishAt=value;
    renderScheduleState();
  };
}
if($("postScheduleClearBtn"))$("postScheduleClearBtn").onclick=clearSchedule;

async function loadScheduledPosts(){
  const box=$("scheduledPostsBox");
  if(!box||!token)return;
  try{
    const d=await api(`/api/scheduled-posts?token=${encodeURIComponent(token)}`);
    const posts=d.posts||[];
    box.classList.toggle("hidden",!posts.length);
    if(!posts.length){box.innerHTML="";return;}
    box.innerHTML=`<div class="scheduled-posts-head"><strong>منشوراتي المجدولة (${posts.length})</strong></div>`+
      posts.map(post=>{
        knownPosts.set(post.id,post);
        const when=new Date(Number(post.publishAt)).toLocaleString("ar-EG",{dateStyle:"medium",timeStyle:"short"});
        const preview=(post.text||post.poll?.question||"منشور بوسائط").slice(0,140);
        return `<div class="scheduled-post-row">
          <div class="scheduled-post-main"><p>${esc(preview)}</p><small>سيُنشر في: ${esc(when)}</small></div>
          <button type="button" data-edit-post="${esc(post.id)}">تعديل</button>
          <button type="button" data-cancel-scheduled="${esc(post.id)}">إلغاء الجدولة</button>
        </div>`;
      }).join("");
  }catch{box.classList.add("hidden");}
}

// إجراءات المنشور والتصويت بتفويض واحد، فتعمل في الموجز والبروفايل والمحفوظة.
document.addEventListener("click",async e=>{
  const voteBtn=e.target.closest?.("[data-poll-vote]");
  if(voteBtn&&!voteBtn.disabled){
    const postId=voteBtn.dataset.pollVote;
    voteBtn.disabled=true;
    try{
      const d=await api("/api/post-poll-vote",{method:"POST",body:JSON.stringify({token,postId,optionId:voteBtn.dataset.pollOption})});
      const cached=postMediaUI.catalogue.get(postId);if(cached)cached.poll=d.poll;
      document.querySelectorAll(`[data-poll-for="${CSS.escape(postId)}"]`).forEach(el=>{
        el.outerHTML=renderPoll({id:postId,poll:d.poll});
      });
    }catch(err){showInAppToast("تعذر التصويت",err.message);voteBtn.disabled=false;}
    return;
  }
  const menuBtn=e.target.closest?.("[data-post-menu]");
  if(menuBtn){
    e.stopPropagation();
    const menu=menuBtn.parentElement?.querySelector(".fb-lite-post-menu");
    document.querySelectorAll(".fb-lite-post-menu").forEach(m=>{if(m!==menu)m.classList.add("hidden");});
    menu?.classList.toggle("hidden");
    return;
  }
  const closeMenus=()=>document.querySelectorAll(".fb-lite-post-menu").forEach(m=>m.classList.add("hidden"));
  const editBtn=e.target.closest?.("[data-edit-post]");
  if(editBtn){
    closeMenus();
    const post=knownPosts.get(editBtn.dataset.editPost);
    if(!post){alert("حدّث الصفحة ثم حاول مجددًا");return;}
    const saved=await openEditPostDialog(post);
    if(saved){
      showInAppToast("تم تعديل المنشور","");
      await loadPosts();
      if(viewedProfileUsername)await loadProfilePosts(viewedProfileUsername);
      await loadScheduledPosts();
    }
    return;
  }
  const hideBtn=e.target.closest?.("[data-hide-post]");
  if(hideBtn){
    closeMenus();
    const hidden=hideBtn.dataset.hidden!=="1";
    try{
      await api("/api/post-hide",{method:"POST",body:JSON.stringify({token,postId:hideBtn.dataset.hidePost,hidden})});
      showInAppToast(hidden?"تم إخفاء المنشور من موجزك":"سيظهر المنشور في موجزك مجددًا",
        hidden?"يبقى متاحًا في بروفايل مؤلفه، ويمكنك إظهاره من هناك.":"");
      await loadPosts();
      if(viewedProfileUsername)await loadProfilePosts(viewedProfileUsername);
    }catch(err){alert(err.message);}
    return;
  }
  const pinCommentBtn=e.target.closest?.("[data-pin-comment]");
  if(pinCommentBtn){
    const pinned=pinCommentBtn.dataset.pinned!=="1";
    pinCommentBtn.disabled=true;
    try{
      await api("/api/post-comment-pin",{method:"POST",body:JSON.stringify({
        token,postId:pinCommentBtn.dataset.postId,commentId:pinCommentBtn.dataset.pinComment,pinned})});
      showInAppToast(pinned?"تم تثبيت التعليق":"أُلغي تثبيت التعليق","");
      await loadPosts();
    }catch(err){alert(err.message);pinCommentBtn.disabled=false;}
    return;
  }
  const cancelScheduledBtn=e.target.closest?.("[data-cancel-scheduled]");
  if(cancelScheduledBtn){
    if(await fbDialog({title:"إلغاء الجدولة",message:"هل تريد إلغاء هذا المنشور المجدول نهائيًا؟",confirmText:"إلغاء الجدولة"})===null)return;
    try{
      await api("/api/scheduled-post-cancel",{method:"POST",body:JSON.stringify({token,postId:cancelScheduledBtn.dataset.cancelScheduled})});
      showInAppToast("تم إلغاء المنشور المجدول","");
      await loadScheduledPosts();
    }catch(err){alert(err.message);}
    return;
  }
  const pinBtn=e.target.closest?.("[data-pin-post]");
  if(pinBtn){
    closeMenus();
    const pinned=pinBtn.dataset.pinned!=="1";
    try{
      await api("/api/post-pin",{method:"POST",body:JSON.stringify({token,postId:pinBtn.dataset.pinPost,pinned})});
      showInAppToast(pinned?"تم تثبيت المنشور":"أُلغي تثبيت المنشور","");
      await loadPosts();
      if(viewedProfileUsername)await loadProfilePosts(viewedProfileUsername);
    }catch(err){alert(err.message);}
    return;
  }
  const muteBtn=e.target.closest?.("[data-mute-author]");
  if(muteBtn){
    closeMenus();
    const username=muteBtn.dataset.muteAuthor;
    try{
      const muted=await toggleMuteUser(username,!mutedUsernames.has(username));
      showInAppToast(muted?"تم كتم المؤلف":"أُلغي كتم المؤلف",muted?"لن تظهر منشوراته في موجزك، وبروفايله يبقى متاحًا.":"");
      await loadPosts();
    }catch(err){alert(err.message);}
    return;
  }
  const copyBtn=e.target.closest?.("[data-copy-post-link]");
  if(copyBtn){
    closeMenus();
    const ok=await copyTextToClipboard(postLink(copyBtn.dataset.copyPostLink));
    showInAppToast(ok?"تم نسخ رابط المنشور":"تعذر نسخ الرابط",ok?"":postLink(copyBtn.dataset.copyPostLink));
    return;
  }
  const shareBtn=e.target.closest?.("[data-external-share-post]");
  if(shareBtn){
    closeMenus();
    const url=postLink(shareBtn.dataset.externalSharePost);
    if(navigator.share){
      try{await navigator.share({title:"AL-ATTA",text:"منشور على AL-ATTA",url});return;}
      catch(err){if(err?.name==="AbortError")return;}
    }
    const ok=await copyTextToClipboard(url);
    showInAppToast(ok?"تم نسخ رابط المنشور":"تعذر نسخ الرابط",ok?"":url);
    return;
  }
  const deleteBtn=e.target.closest?.("[data-delete-post]");
  if(deleteBtn){
    closeMenus();
    if(await fbDialog({title:"حذف المنشور",message:"هل تريد حذف هذا المنشور نهائيًا؟",confirmText:"حذف"})===null)return;
    try{
      await api("/api/post-delete",{method:"POST",body:JSON.stringify({token,postId:deleteBtn.dataset.deletePost})});
      showInAppToast("تم حذف المنشور","");
      await loadPosts();
      if(viewedProfileUsername)await loadProfilePosts(viewedProfileUsername);
    }catch(err){alert(err.message);}
    return;
  }
  const reportBtn=e.target.closest?.("[data-report-post]");
  if(reportBtn){
    closeMenus();
    const reportVals=await fbDialog({title:"الإبلاغ عن المنشور",confirmText:"إرسال البلاغ",fields:[{label:"سبب الإبلاغ",placeholder:"اكتب سبب الإبلاغ..."}]});
    const reason=reportVals?.[0];
    if(!reason)return;
    try{
      await api("/api/report",{method:"POST",body:JSON.stringify({token,targetType:"post",targetId:reportBtn.dataset.reportPost,reason})});
      showInAppToast("تم إرسال البلاغ","شكرًا، سنراجع المنشور.");
    }catch(err){alert(err.message);}
  }
});

function bindPostMedia(posts,scope){
  for(const post of posts){postMediaUI.catalogue.set(post.id,post);if(post.sharedPost)postMediaUI.catalogue.set(post.sharedPost.id,post.sharedPost);}
  scope.querySelectorAll("[data-read-post]").forEach(button=>button.onclick=()=>openPostPanel(button.dataset.readPost,"text"));
  scope.querySelectorAll('[data-open-post-media]').forEach(el=>{
    const open=()=>openPostMedia(el.dataset.openPostMedia,el.dataset.mediaKind||"image",posts);
    el.onclick=open;
    if(el.tagName==="IMG"){el.setAttribute("role","button");el.tabIndex=0;el.onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();open();}};}
  });
  // نقر معاينة YouTube يفتح عارض الريلز (حيث يدخل المنشور قائمة
  // السحب مع بقية الفيديوهات)؛ وstopPropagation يمنع المشغّل الصغير
  // داخل الموجز، الذي يبقى احتياطيًا لأي إطار خارج هذا الربط.
  scope.querySelectorAll('[data-youtube-post-play]').forEach(el=>{
    el.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();openPostMedia(el.dataset.youtubePostPlay,"video",posts);});
  });
  scope.querySelectorAll('[data-post-people]').forEach(button=>button.onclick=()=>openPostPanel(button.dataset.postPeople,"reactions"));
  scope.querySelectorAll('[data-post-comments]').forEach(button=>button.onclick=()=>openPostPanel(button.dataset.postComments,"comments"));
  scope.querySelectorAll(".post-video-muted").forEach(btn=>{
    btn.setAttribute("role","button");btn.tabIndex=0;
    const toggle=e=>{
      e.preventDefault();e.stopPropagation();
      feedVideoMuted=!feedVideoMuted;
      document.querySelectorAll(".post-video-preview video").forEach(v=>{v.muted=feedVideoMuted;});
      syncFeedMuteButtons();
      if(!feedVideoMuted)refreshFeedVideoAutoplay();
    };
    btn.onclick=toggle;
    btn.onkeydown=e=>{if(e.key==="Enter"||e.key===" "){toggle(e);}};
  });
  syncFeedMuteButtons();
  observeFeedVideos(scope);
}
function createPostMediaRoot(){
  if(postMediaUI.root)return postMediaUI.root;
  const root=document.createElement("section");root.id="postMediaViewer";root.className="post-media-viewer";root.hidden=true;root.tabIndex=-1;
  root.setAttribute("role","dialog");root.setAttribute("aria-modal","true");root.setAttribute("aria-label","وسائط المنشور");
  // على طراز Facebook Reels: فيديو بملء الشاشة، شريط تفاعل عمودي
  // على اليسار، مؤلف وكابشن أسفل الفيديو فوق تدرّج ظل، تحكم علوي
  // (رجوع/كتم/PiP) وشريط تقدم رفيع ملتصق بالأسفل. لا لوحة سفلية.
  root.innerHTML=`<div class="post-media-stage"><img alt="صورة المنشور" draggable="false"><video playsinline preload="metadata"></video>
    <div class="post-media-youtube" hidden></div>
    <div class="post-media-flash" aria-hidden="true"></div>
    <button class="post-media-play" aria-label="تشغيل الفيديو">${uiIcon("play")}</button></div>
    <div class="post-media-shade post-media-shade-top" aria-hidden="true"></div>
    <div class="post-media-shade post-media-shade-bottom" aria-hidden="true"></div>
    <div class="post-media-top">
      <strong class="post-media-reels-title">ريلز</strong>
      <span class="post-media-top-spacer"></span>
      <button class="post-media-mute" type="button" aria-label="كتم الصوت" aria-pressed="false">${uiIcon("volume")}</button>
      <button class="post-media-pip" type="button" aria-label="تشغيل في نافذة مصغرة" aria-pressed="false" title="نافذة مصغرة" hidden><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="2.5" y="5" width="19" height="14" rx="2"/><rect x="12" y="12" width="7" height="5" rx="1" fill="currentColor" stroke="none"/></svg></button>
      <button class="post-media-head-btn" type="button" data-media-search aria-label="بحث">${uiIcon("search")}</button>
      <button class="post-media-head-btn" type="button" data-media-create aria-label="إنشاء منشور أو ريلز">${uiIcon("camera")}</button>
      <button class="post-media-head-btn post-media-my-profile" type="button" data-media-my-profile aria-label="بروفايلي"><img class="post-media-my-avatar" alt=""></button>
      <button class="post-media-close" type="button" aria-label="الرجوع إلى المنشورات">${uiIcon("arrow-left")}</button>
    </div>
    <button class="post-media-nav post-media-nav-prev" type="button" data-media-prev aria-label="الفيديو السابق">${uiIcon("chevron-down")}</button>
    <button class="post-media-nav post-media-nav-next" type="button" data-media-next aria-label="الفيديو التالي">${uiIcon("chevron-down")}</button>
    <div class="post-media-swipe-edge" aria-hidden="true"></div>
    <div class="post-media-meta">
      <button class="post-media-meta-author" type="button" data-media-author aria-label="فتح ملف المؤلف">
        <img class="post-media-avatar" alt="">
        <span class="post-media-meta-text"><strong class="post-media-author"></strong><small class="post-media-username"></small></span>
      </button>
      <p class="post-media-caption"></p>
      <button class="post-media-caption-more" type="button" data-media-caption-more hidden>المزيد</button>
    </div>
    <div class="post-media-error-row" hidden><span class="post-media-error" role="alert"></span><button class="post-media-retry" type="button">إعادة المحاولة</button></div>
    <nav class="post-media-rail" aria-label="تفاعل مع المنشور">
      <div class="post-media-rail-item">
        <button class="post-media-rail-btn" type="button" data-media-react aria-label="إعجاب"><span class="post-media-rail-circle">${iconHeart()}</span></button>
        <button class="post-media-count post-media-people-count" type="button" data-media-people aria-label="عرض أصحاب التفاعلات">0</button>
      </div>
      <button class="post-media-rail-item post-media-rail-btn" type="button" data-media-comments aria-label="عرض التعليقات"><span class="post-media-rail-circle">${iconComment()}</span><span class="post-media-count">0</span></button>
      <button class="post-media-rail-item post-media-rail-btn" type="button" data-media-external-share aria-label="مشاركة الفيديو خارج التطبيق"><span class="post-media-rail-circle">${iconShare()}</span><span class="post-media-count">مشاركة</span></button>
      <button class="post-media-rail-item post-media-rail-btn" type="button" data-media-save aria-label="حفظ المنشور" aria-pressed="false"><span class="post-media-rail-circle">${iconBookmark()}</span><span class="post-media-count">حفظ</span></button>
    </nav>
    <div class="post-media-progress-wrap">
      <span class="post-media-time" dir="ltr">0:00 / 0:00</span>
      <button class="post-media-seek-btn" type="button" data-media-seek="-10" aria-label="تأخير 10 ثوانٍ" title="تأخير 10 ثوانٍ"><svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg><span>10</span></button>
      <input class="post-media-progress" type="range" min="0" max="1000" step="1" value="0" dir="ltr" aria-label="موضع تشغيل الفيديو">
      <button class="post-media-seek-btn" type="button" data-media-seek="10" aria-label="تقديم 10 ثوانٍ" title="تقديم 10 ثوانٍ"><svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg><span>10</span></button>
      <button class="post-media-fullscreen-btn" type="button" aria-label="ملء الشاشة" title="ملء الشاشة"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M16 3h3a2 2 0 0 1 2 2v3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/><path d="M8 21H5a2 2 0 0 1-2-2v-3"/></svg></button>
    </div>`;
  document.body.append(root);postMediaUI.root=root;
  const video=root.querySelector("video"),play=root.querySelector(".post-media-play"),range=root.querySelector(".post-media-progress"),
    stage=root.querySelector(".post-media-stage"),image=root.querySelector(".post-media-stage img"),
    mute=root.querySelector(".post-media-mute"),pip=root.querySelector(".post-media-pip"),fsBtn=root.querySelector(".post-media-fullscreen-btn"),
    progressWrap=root.querySelector(".post-media-progress-wrap"),timeBubble=root.querySelector(".post-media-time"),
    flash=root.querySelector(".post-media-flash"),
    errorRow=root.querySelector(".post-media-error-row"),errorText=root.querySelector(".post-media-error"),
    retry=root.querySelector(".post-media-retry");
  let flashTimer=0;
  function showFlash(name){
    flash.innerHTML=uiIcon(name);flash.classList.remove("show");void flash.offsetWidth;
    flash.classList.add("show");clearTimeout(flashTimer);
    flashTimer=setTimeout(()=>flash.classList.remove("show"),550);
  }
  // أوامر مشغّل YouTube داخل العارض عبر postMessage الرسمي.
  function ytCommand(func,args=[]){
    const frame=root.querySelector(".post-media-youtube iframe");
    try{frame?.contentWindow?.postMessage(JSON.stringify({event:"command",func,args}),"https://www.youtube-nocookie.com");}catch(_){}
  }
  postMediaUI.ytCommand=ytCommand;
  // حالة مشغّل YouTube الحقيقية (تشغيل/كتم/وقت) تصل عبر postMessage
  // بعد مصافحة listening، فتبقى أزرارنا وشريط التقدم صادقة.
  window.addEventListener("message",e=>{
    if(!postMediaUI.ytId||e.origin!=="https://www.youtube-nocookie.com")return;
    const frame=root.querySelector(".post-media-youtube iframe");
    if(!frame||e.source!==frame.contentWindow)return;
    let data=e.data;try{if(typeof data==="string")data=JSON.parse(data);}catch(_){return;}
    const info=data?.info;if(!info)return;
    if(info.playerState!==undefined)postMediaUI.ytPlaying=info.playerState===1;
    if(info.muted!==undefined)postMediaUI.ytMuted=!!info.muted;
    if(Number.isFinite(info.currentTime))postMediaUI.ytTime=info.currentTime;
    if(Number.isFinite(info.duration)&&info.duration>0)postMediaUI.ytDuration=info.duration;
    syncMediaControls();
  });
  let scrubbing=false;
  function showMediaError(message,canRetry=false){
    errorText.textContent=message||"";
    errorRow.hidden=!message;
    retry.hidden=!canRetry;
  }
  function syncMediaControls(){
    const isVideo=postMediaUI.kind==="video",isYt=!!postMediaUI.ytId;
    const paused=video.paused||video.ended;
    play.hidden=!isVideo||isYt||!paused;
    play.setAttribute("aria-label",video.ended?"إعادة تشغيل الفيديو":"تشغيل الفيديو");
    const muted=isYt?postMediaUI.ytMuted:(video.muted||video.volume===0);
    mute.classList.toggle("is-muted",muted);
    mute.setAttribute("aria-pressed",String(muted));
    mute.setAttribute("aria-label",muted?"تشغيل الصوت":"كتم الصوت");
    const pipSupported=!!((document.pictureInPictureEnabled&&video.requestPictureInPicture)||video.webkitSupportsPresentationMode);
    pip.hidden=!isVideo||isYt||!pipSupported;
    const pipActive=document.pictureInPictureElement===video||video.webkitPresentationMode==="picture-in-picture";
    pip.classList.toggle("is-active",pipActive);
    pip.setAttribute("aria-pressed",String(pipActive));
    pip.setAttribute("aria-label",pipActive?"إغلاق النافذة المصغرة":"تشغيل في نافذة مصغرة");
    root.classList.toggle("playing",isVideo&&(isYt?postMediaUI.ytPlaying:!paused));
    const fsActive=document.fullscreenElement===root;
    fsBtn.hidden=!isVideo;
    fsBtn.setAttribute("aria-label",fsActive?"الخروج من ملء الشاشة":"ملء الشاشة");
    fsBtn.title=fsActive?"الخروج من ملء الشاشة":"ملء الشاشة";
    if(isYt){
      if(!scrubbing&&postMediaUI.ytDuration>0){
        range.value=Math.round(postMediaUI.ytTime/postMediaUI.ytDuration*1000);
        timeBubble.textContent=formatMediaTime(postMediaUI.ytTime)+" / "+formatMediaTime(postMediaUI.ytDuration);
        const pct=Number(range.value)/10;
        range.style.background=`linear-gradient(to right,#1877F2 ${pct}%,rgba(255,255,255,.35) ${pct}%)`;
      }
      return;
    }
    syncMediaSessionState(video);
    if(!scrubbing){
      range.value=Number.isFinite(video.duration)&&video.duration>0?Math.round(video.currentTime/video.duration*1000):0;
      timeBubble.textContent=formatMediaTime(video.currentTime)+" / "+formatMediaTime(video.duration);
    }
    const pct=Number(range.value)/10;
    range.style.background=`linear-gradient(to right,#1877F2 ${pct}%,rgba(255,255,255,.35) ${pct}%)`;
  }
  async function playViewerVideo(autoplay=false,resume=false){
    const serial=postMediaUI.playSerial;
    postMediaUI.wantPlaying=true;
    if(video.ended)video.currentTime=0;
    try{await video.play();}
    catch(error){
      if(serial!==postMediaUI.playSerial||!postMediaUI.viewerOpen||postMediaUI.kind!=="video")return;
      // رفض المتصفح التشغيل بصوت: جرّب صامتًا، ويبقى زر الصوت متاحًا.
      if(autoplay&&!video.muted){
        video.muted=true;postMediaUI.mutedByFallback=true;syncMediaControls();
        try{await video.play();return;}catch(_){/* يبقى زر التشغيل الكبير ظاهرًا */}
      }else if(!resume&&error?.name!=="AbortError"&&!video.error){
        showMediaError("تعذر تشغيل الفيديو. تحقق من الاتصال ثم حاول مجددًا.",true);
      }
    }finally{
      // رفض التشغيل والتبويب ظاهر يعني أن النية انتهت؛ أما في الخلفية
      // فنحتفظ بها لنستأنف عند العودة إن كان المتصفح هو من أوقف.
      if(serial===postMediaUI.playSerial&&video.paused&&!document.hidden)postMediaUI.wantPlaying=false;
      if(serial===postMediaUI.playSerial)syncMediaControls();
    }
  }
  function toggleViewerVideo(){
    if(postMediaUI.kind!=="video")return;
    if(postMediaUI.ytId){
      postMediaUI.ytPlaying=!postMediaUI.ytPlaying;
      ytCommand(postMediaUI.ytPlaying?"playVideo":"pauseVideo");
      showFlash(postMediaUI.ytPlaying?"play":"pause");syncMediaControls();return;
    }
    if(video.paused){
      if(postMediaUI.mutedByFallback){video.muted=false;postMediaUI.mutedByFallback=false;}
      if(video.error){retry.onclick();return;}
      showFlash("play");playViewerVideo(false);
    }else{postMediaUI.wantPlaying=false;video.pause();showFlash("pause");}
    syncMediaControls();
  }
  postMediaUI.showMediaError=showMediaError;
  postMediaUI.syncMediaControls=syncMediaControls;
  postMediaUI.playViewerVideo=playViewerVideo;
  play.onclick=toggleViewerVideo;
  mute.onclick=()=>{
    if(postMediaUI.ytId){
      postMediaUI.ytMuted=!postMediaUI.ytMuted;
      ytCommand(postMediaUI.ytMuted?"mute":"unMute");syncMediaControls();return;
    }
    video.muted=!video.muted;postMediaUI.mutedByFallback=false;
    if(!video.muted&&video.volume===0)video.volume=1;
    syncMediaControls();
  };
  pip.onclick=async()=>{
    try{
      if(document.pictureInPictureElement===video)await document.exitPictureInPicture();
      else if(video.requestPictureInPicture&&document.pictureInPictureEnabled)await video.requestPictureInPicture();
      else if(video.webkitSupportsPresentationMode)
        video.webkitSetPresentationMode(video.webkitPresentationMode==="picture-in-picture"?"inline":"picture-in-picture");
    }catch(_){showMediaError("تعذر فتح النافذة المصغرة في هذا المتصفح.",false);}
    syncMediaControls();
  };
  fsBtn.onclick=async()=>{
    try{
      if(document.fullscreenElement===root){
        await document.exitFullscreen();
        try{screen.orientation?.unlock?.();}catch(_){}
      }else{
        await root.requestFullscreen();
        // تدوير أفقي مثل يوتيوب حيث يسمح المتصفح؛ رفضه لا يلغي ملء الشاشة.
        try{await screen.orientation?.lock?.("landscape");}catch(_){}
      }
    }catch(_){showMediaError("تعذر ملء الشاشة في هذا المتصفح.",false);}
    setMediaControls();syncMediaControls();
  };
  video.addEventListener("enterpictureinpicture",syncMediaControls);
  video.addEventListener("leavepictureinpicture",()=>{
    syncMediaControls();
    // إغلاق النافذة المصغرة قد يوقف الفيديو؛ إن عدنا للصفحة وكان
    // يعمل بنية المستخدم نستأنفه، ولا نعيد تشغيله في الخلفية.
    if(!document.hidden&&postMediaUI.viewerOpen&&postMediaUI.kind==="video"&&postMediaUI.wantPlaying&&video.paused&&!video.ended)
      playViewerVideo(false,true);
  });
  retry.onclick=()=>{
    if(postMediaUI.ytId){showMediaError("");renderPostMedia(true);return;}
    const resumeAt=Number.isFinite(video.currentTime)?video.currentTime:0;
    showMediaError("");
    video.load();
    if(resumeAt>0)video.addEventListener("loadedmetadata",()=>{try{video.currentTime=resumeAt;}catch(_){}},{once:true});
    playViewerVideo(false);
  };
  video.addEventListener("play",()=>{showMediaError("");updateViewerMediaSession(video);syncMediaControls();});
  // إيقاف المتصفح في الخلفية لا يلغي نية المستخدم؛ الإيقاف اليدوي فقط
  // (زر/شاشة قفل) يصفّر wantPlaying قبل pause.
  video.addEventListener("pause",syncMediaControls);
  video.addEventListener("ended",()=>{postMediaUI.wantPlaying=false;syncMediaControls();});
  video.addEventListener("timeupdate",syncMediaControls);
  video.addEventListener("loadedmetadata",()=>{
    video.classList.toggle("is-vertical",video.videoHeight>=video.videoWidth&&video.videoWidth>0);
    syncMediaControls();
  });
  video.addEventListener("durationchange",syncMediaControls);
  video.addEventListener("seeked",syncMediaControls);
  video.addEventListener("volumechange",syncMediaControls);
  video.addEventListener("error",()=>{
    if(postMediaUI.viewerOpen&&postMediaUI.kind==="video"&&video.getAttribute("src")){
      showMediaError("تعذر تحميل الفيديو. تحقق من الاتصال ثم حاول مجددًا.",true);syncMediaControls();
    }
  });
  range.addEventListener("input",()=>{
    scrubbing=true;progressWrap.classList.add("scrubbing");
    const dur=postMediaUI.ytId?postMediaUI.ytDuration:video.duration;
    if(Number.isFinite(dur)&&dur>0)
      timeBubble.textContent=formatMediaTime(Number(range.value)/1000*dur)+" / "+formatMediaTime(dur);
    const pct=Number(range.value)/10;
    range.style.background=`linear-gradient(to right,#1877F2 ${pct}%,rgba(255,255,255,.35) ${pct}%)`;
  });
  range.addEventListener("change",()=>{
    if(postMediaUI.ytId&&postMediaUI.ytDuration>0)
      ytCommand("seekTo",[Number(range.value)/1000*postMediaUI.ytDuration,true]);
    else if(Number.isFinite(video.duration)&&video.duration>0)
      video.currentTime=Number(range.value)/1000*video.duration;
    scrubbing=false;progressWrap.classList.remove("scrubbing");syncMediaControls();
  });
  // تقديم/تأخير 10 ثوانٍ (طلب عمر) بنفس شكل الأندرويد: للمرفوع
  // currentTime مباشرة، وليوتيوب seekTo الرسمي عبر postMessage مع
  // تحديث متفائل للوقت حتى تصل infoDelivery التالية. الهدف محصور
  // بين صفر والمدة إن عُرفت، والضغطات المتتالية تتراكم.
  function seekViewerBy(delta){
    if(postMediaUI.kind!=="video")return;
    if(postMediaUI.ytId){
      let target=Math.max(0,postMediaUI.ytTime+delta);
      if(postMediaUI.ytDuration>0)target=Math.min(target,postMediaUI.ytDuration);
      postMediaUI.ytTime=target;
      ytCommand("seekTo",[target,true]);
    }else if(Number.isFinite(video.currentTime)){
      let target=Math.max(0,video.currentTime+delta);
      if(Number.isFinite(video.duration)&&video.duration>0)target=Math.min(target,video.duration);
      video.currentTime=target;
    }
    setMediaControls(true);syncMediaControls();
  }
  root.querySelectorAll("[data-media-seek]").forEach(btn=>{
    btn.onclick=()=>seekViewerBy(Number(btn.dataset.mediaSeek)||0);
  });
  root.querySelector('[data-media-react]').onclick=async e=>{
    const post=currentMediaPost();if(!post)return;const button=e.currentTarget;button.disabled=true;
    try{const data=await api('/api/post-react',{method:'POST',body:JSON.stringify({token,postId:post.id,reaction:"like",remove:post.myReaction==="like"})});updateMediaStats(post.id,data);await loadPosts();}
    catch(error){showMediaError(error.message);}finally{button.disabled=false;}
  };
  root.querySelector('[data-media-people]').onclick=()=>openPostPanel(currentMediaPost().id,"reactions");
  root.querySelector('[data-media-comments]').onclick=()=>openPostPanel(currentMediaPost().id,"comments");
  root.querySelector('[data-media-external-share]').onclick=shareReelExternally;
  root.querySelector('[data-media-save]').onclick=async e=>{
    const post=currentMediaPost();if(!post)return;const button=e.currentTarget;button.disabled=true;
    try{
      const d=await api("/api/post-save",{method:"POST",body:JSON.stringify({token,postId:post.id})});
      for(const item of [post,...postMediaUI.playlist.filter(p=>p.id===post.id)])item.savedByMe=!!d.saved;
      const cat=postMediaUI.catalogue.get(post.id);if(cat)cat.savedByMe=!!d.saved;
      document.querySelectorAll("[data-save-post]").forEach(btn=>{
        if(String(btn.dataset.savePost)!==String(post.id))return;
        btn.classList.toggle("active",!!d.saved);
        const span=btn.querySelector("span");if(span)span.textContent=d.saved?"محفوظ":"حفظ";
      });
      syncMediaSaveState(post);
    }catch(error){showMediaError(error.message);}finally{button.disabled=false;}
  };
  root.querySelectorAll('[data-media-author]').forEach(btn=>btn.onclick=()=>{
    const username=root.dataset.author;if(!username)return;
    closePostPanel();closePostViewer();postMediaUI.session=null;
    history.replaceState({...history.state,attaPostMedia:null},'');openUserProfile(username);
  });
  root.querySelector('.post-media-close').onclick=postMediaBack;
  // رأس الريلز على طراز فيسبوك: بحث/كاميرا-إنشاء/بروفايلي مربوطة
  // بصفحات حقيقية موجودة، ويُغلق العارض قبل الانتقال إليها.
  const leaveViewerTo=go=>{
    closePostPanel();closePostViewer();postMediaUI.session=null;
    history.replaceState({...history.state,attaPostMedia:null},'');go();
  };
  root.querySelector('[data-media-search]').onclick=()=>leaveViewerTo(()=>{
    showPage("searchPage");setTimeout(()=>$("exploreSearchInput")?.focus(),50);
  });
  root.querySelector('[data-media-create]').onclick=()=>leaveViewerTo(()=>{
    showPage("homePage");setTimeout(()=>$("postText")?.focus(),80);
  });
  root.querySelector('[data-media-my-profile]').onclick=()=>leaveViewerTo(()=>{
    viewedProfileUsername=me?.username||"";showPage("profilePage");
  });
  root.querySelector('[data-media-caption-more]').onclick=e=>{
    const captionEl=root.querySelector(".post-media-caption");
    const expanded=captionEl.classList.toggle("expanded");
    e.currentTarget.textContent=expanded?"عرض أقل":"المزيد";
  };
  root.querySelector('[data-media-prev]').onclick=()=>changePostVideo(-1);
  root.querySelector('[data-media-next]').onclick=()=>changePostVideo(1);
  // حافة سحب عمودي على يمين الشاشة: iframe يوتيوب يبتلع اللمس في
  // المنتصف، فتبقى هذه الحافة (وأزرار السابق/التالي على سطح المكتب
  // وعجلة الفأرة والأسهم) طريق التنقل بين الريلز.
  const edge=root.querySelector(".post-media-swipe-edge");let edgeDown=null;
  edge.addEventListener("pointerdown",e=>{edgeDown={x:e.clientX,y:e.clientY};edge.setPointerCapture?.(e.pointerId);});
  edge.addEventListener("pointerup",e=>{
    if(!edgeDown)return;const dy=e.clientY-edgeDown.y,dx=e.clientX-edgeDown.x;edgeDown=null;
    if(postMediaUI.kind==="video"&&Math.abs(dy)>60&&Math.abs(dy)>Math.abs(dx)*1.5)changePostVideo(dy<0?1:-1);
  });
  edge.addEventListener("pointercancel",()=>{edgeDown=null;});
  let wheelAt=0;
  root.addEventListener("wheel",e=>{
    if(postMediaUI.panel||postMediaUI.kind!=="video"||Math.abs(e.deltaY)<30)return;
    e.preventDefault();const now=Date.now();if(now-wheelAt<650)return;wheelAt=now;
    changePostVideo(e.deltaY>0?1:-1);
  },{passive:false});
  // لا إيقاف عند تبديل التبويب/تصغير المتصفح: الفيديو يكمل في الخلفية
  // (مع Media Session والنافذة المصغرة حيث يدعمها المتصفح). وإن أوقفه
  // المتصفح نفسه وكان يعمل بنية المستخدم، نستأنفه تلقائيًا عند العودة.
  function resumeViewerIfWanted(){
    if(document.hidden||!postMediaUI.viewerOpen||postMediaUI.kind!=="video")return;
    if(postMediaUI.wantPlaying&&video.paused&&!video.ended)playViewerVideo(false,true);
  }
  document.addEventListener("visibilitychange",resumeViewerIfWanted);
  window.addEventListener("focus",resumeViewerIfWanted);
  const points=new Map();let down=null,pinch=0,baseZoom=1,moved=false,wasPinch=false;
  function transformImage(){
    const bounds=stage.getBoundingClientRect();
    postMediaUI.panX=Math.max(-bounds.width*(postMediaUI.zoom-1)/2,Math.min(bounds.width*(postMediaUI.zoom-1)/2,postMediaUI.panX));
    postMediaUI.panY=Math.max(-bounds.height*(postMediaUI.zoom-1)/2,Math.min(bounds.height*(postMediaUI.zoom-1)/2,postMediaUI.panY));
    image.style.transform=`translate(${postMediaUI.panX}px,${postMediaUI.panY}px) scale(${postMediaUI.zoom})`;
  }
  stage.addEventListener("pointerdown",e=>{
    if(e.target.closest(".post-media-play"))return;
    points.set(e.pointerId,{x:e.clientX,y:e.clientY});stage.setPointerCapture?.(e.pointerId);
    if(points.size===1){down={x:e.clientX,y:e.clientY};moved=false;wasPinch=false;}
    if(points.size===2){const [a,b]=[...points.values()];pinch=Math.hypot(a.x-b.x,a.y-b.y);baseZoom=postMediaUI.zoom;wasPinch=true;}
  });
  stage.addEventListener("pointermove",e=>{
    const old=points.get(e.pointerId);if(!old)return;points.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(down&&Math.hypot(e.clientX-down.x,e.clientY-down.y)>10)moved=true;
    if(postMediaUI.kind!=="image")return;
    if(points.size===2&&pinch){const [a,b]=[...points.values()];postMediaUI.zoom=Math.min(5,Math.max(1,baseZoom*Math.hypot(a.x-b.x,a.y-b.y)/pinch));transformImage();}
    else if(points.size===1&&postMediaUI.zoom>1){postMediaUI.panX+=e.clientX-old.x;postMediaUI.panY+=e.clientY-old.y;transformImage();}
  });
  stage.addEventListener("pointerup",e=>{
    points.delete(e.pointerId);
    if(e.target.closest(".post-media-play")){down=null;return;}
    if(wasPinch||points.size||!down)return;
    const dy=e.clientY-down.y,dx=e.clientX-down.x;
    if(postMediaUI.kind==="video"&&Math.abs(dy)>80&&Math.abs(dy)>Math.abs(dx)*1.5){changePostVideo(dy<0?1:-1);}
    else if(!moved&&postMediaUI.kind==="video"){
      if(root.classList.contains("controls-hidden"))setMediaControls();
      else{toggleViewerVideo();setMediaControls();}
    }
    down=null;
  });
  stage.addEventListener("pointercancel",()=>{points.clear();down=null;wasPinch=false;});
  image.ondblclick=()=>{postMediaUI.zoom=postMediaUI.zoom>1?1:2;postMediaUI.panX=0;postMediaUI.panY=0;transformImage();};
  root.addEventListener("keydown",e=>{
    if(e.key==="Escape"){e.preventDefault();postMediaBack();}
    if(!postMediaUI.panel&&postMediaUI.kind==="video"){
      if(["ArrowUp","ArrowDown"].includes(e.key)){e.preventDefault();changePostVideo(e.key==="ArrowUp"?1:-1);}
      else if((e.key===" "||e.key.toLowerCase()==="k")&&!/BUTTON|INPUT/.test(document.activeElement?.tagName||"")){e.preventDefault();toggleViewerVideo();}
      else if(e.key.toLowerCase()==="m"&&document.activeElement?.tagName!=="INPUT"){mute.onclick();}
      else if(["ArrowRight","ArrowLeft"].includes(e.key)&&document.activeElement!==range){
        e.preventDefault();seekViewerBy(e.key==="ArrowRight"?10:-10);
      }
    }
    if(e.key==="Tab"){
      const host=postMediaUI.panel||root,items=[...host.querySelectorAll('button:not(:disabled),input:not(:disabled)')].filter(x=>x.offsetParent!==null);
      const first=items[0],last=items.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
    }
  });
  return root;
}
function renderPostMedia(autoplay=false){
  const post=currentMediaPost(),root=postMediaUI.root;if(!post||!root)return;
  const video=root.querySelector("video"),image=root.querySelector(".post-media-stage img");
  postMediaUI.playSerial++;postMediaUI.wantPlaying=false;
  video.pause();postMediaUI.showMediaError?.("");
  postMediaUI.zoom=1;postMediaUI.panX=0;postMediaUI.panY=0;image.style.transform="";
  root.dataset.postId=post.id;root.dataset.kind=postMediaUI.kind;
  const isVideo=postMediaUI.kind==="video";
  const ytId=isVideo&&!post.video?youtubePostInfo(post.text).id:"";
  postMediaUI.ytId=ytId;postMediaUI.ytMuted=false;postMediaUI.ytPlaying=!!ytId;
  postMediaUI.ytTime=0;postMediaUI.ytDuration=0;
  const ytBox=root.querySelector(".post-media-youtube");
  ytBox.replaceChildren();ytBox.hidden=!ytId;
  video.hidden=!isVideo||!!ytId;image.hidden=isVideo;
  root.querySelector(".post-media-progress-wrap").hidden=!isVideo;
  root.querySelector(".post-media-swipe-edge").hidden=!isVideo;
  root.querySelector(".post-media-mute").hidden=!isVideo;
  root.querySelector(".post-media-reels-title").hidden=!isVideo;
  root.querySelectorAll("[data-media-search],[data-media-create]").forEach(btn=>btn.hidden=!isVideo);
  const myProfileBtn=root.querySelector("[data-media-my-profile]");
  myProfileBtn.hidden=!isVideo||!me?.username;
  if(me?.username)root.querySelector(".post-media-my-avatar").src=
    safeMediaSrc(me.avatar||avatarFallback(me.fullName||me.displayName||me.username));
  root.querySelectorAll(".post-media-nav").forEach(btn=>btn.hidden=!isVideo);
  root.querySelector('[data-media-prev]').disabled=postMediaUI.index<=0;
  const nextVideo=postMediaUI.playlist[postMediaUI.index+1]?.video;
  if(isVideo&&nextVideo&&!savingData()&&!document.hidden&&nextVideo.startsWith("/media/")){
    const warm=postMediaUI.preload||(postMediaUI.preload=document.createElement("video"));
    warm.muted=true;warm.preload="metadata";warm.src=nextVideo;
  }
  root.querySelector('[data-media-next]').disabled=postMediaUI.index>=postMediaUI.playlist.length-1;
  root.querySelector('[data-media-external-share]').hidden=!isVideo;
  const author=post.authorInfo||{username:post.author,displayName:post.author};
  const authorName=author.fullName||author.displayName||author.username||post.author||"مستخدم";
  root.querySelector(".post-media-author").textContent=authorName;
  root.querySelector(".post-media-username").textContent=author.username?"@"+author.username:"";
  root.dataset.author=author.username||"";
  root.querySelector(".post-media-avatar").src=safeMediaSrc(author.avatar||avatarFallback(authorName));
  syncMediaSaveState(post);
  const caption=youtubePostInfo(post.text).text;
  const captionEl=root.querySelector(".post-media-caption");
  captionEl.textContent=caption;captionEl.hidden=!caption;captionEl.title=caption;
  captionEl.classList.remove("expanded");
  // «المزيد» عند طول الكابشن فقط، كما في فيسبوك.
  const captionMore=root.querySelector("[data-media-caption-more]");
  captionMore.textContent="المزيد";
  captionMore.hidden=!caption||!(caption.length>90||(caption.match(/\n/g)||[]).length>=2);
  if(isVideo&&ytId){
    // يوتيوب داخل الريلز بنفس منشئ التضمين المشترك (تشغيل تلقائي)،
    // ويُزال الإطار عند الانتقال/الإغلاق فيتوقف فورًا.
    image.removeAttribute('src');
    pauseFeedVideos();
    video.removeAttribute('src');video.load();
    clearViewerMediaSession();
    if(window.AttaYouTubeEmbed){
      try{
        const frame=window.AttaYouTubeEmbed.create(ytId,"فيديو المنشور");
        frame.addEventListener("load",()=>{
          try{frame.contentWindow?.postMessage(JSON.stringify({event:"listening",id:ytId}),"https://www.youtube-nocookie.com");}catch(_){}
        });
        ytBox.append(frame);
      }
      catch(_){postMediaUI.showMediaError?.("تعذر تحميل مشغّل YouTube. تحقق من الاتصال ثم حاول مجددًا.",true);}
    }else postMediaUI.showMediaError?.("تعذر تحميل مشغّل YouTube. تحقق من الاتصال ثم حاول مجددًا.",true);
    postMediaUI.syncMediaControls?.();
  }else if(isVideo){
    image.removeAttribute('src');
    pauseFeedVideos();
    video.classList.remove("is-vertical");
    video.src=post.video;video.load();
    updateViewerMediaSession(video);
    postMediaUI.syncMediaControls?.();
    if(autoplay)postMediaUI.playViewerVideo?.(true);
  }else{
    video.removeAttribute('src');video.load();image.src=post.image;
    clearViewerMediaSession();
    postMediaUI.syncMediaControls?.();
  }
  updateMediaStats(post.id,{reactionCount:postTotalReactionCount(post),commentCount:post.commentCount||post.comments?.length||0,myReaction:post.myReaction||""});
  setMediaControls(true);
}
function changePostVideo(delta){
  const next=postMediaUI.index+delta;if(next<0||next>=postMediaUI.playlist.length)return;
  postMediaUI.index=next;renderPostMedia(true);
}
function openPostMedia(id,kind,posts){
  const post=postMediaUI.catalogue.get(id);
  if(!post||(kind==="video"?!postMediaIsVideo(post):!post[kind]))return;
  const root=createPostMediaRoot();
  pauseFeedVideos();
  document.querySelectorAll('.atta-youtube-post-media iframe').forEach(frame=>{
    try{frame.contentWindow?.postMessage(JSON.stringify({event:"command",func:"pauseVideo",args:[]}),"https://www.youtube-nocookie.com");}catch(_){}
  });
  postMediaUI.previousFocus=document.activeElement;postMediaUI.session=Date.now()+":"+Math.random();
  postMediaUI.playlist=posts.filter(p=>kind==="video"?postMediaIsVideo(p):p[kind]);
  postMediaUI.index=postMediaUI.playlist.findIndex(p=>p.id===id);postMediaUI.kind=kind;
  // منشور مشارَك يوتيوب/فيديو ليس في قائمة المنشورات نفسها: يعرض وحده.
  if(postMediaUI.index<0){postMediaUI.playlist=[post];postMediaUI.index=0;}
  const video=root.querySelector("video");
  video.muted=false;postMediaUI.mutedByFallback=false;
  postMediaUI.viewerOpen=true;root.hidden=false;refreshMediaBody();pushMediaHistory();
  renderPostMedia(kind==="video");root.focus();
}
async function openPostPanel(id,kind){
  closePostPanel();
  if(!postMediaUI.viewerOpen)postMediaUI.session=Date.now()+":"+Math.random();
  pushMediaHistory({id,kind});
  const panel=document.createElement('div');panel.className='post-interactions-overlay';panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-label',kind==='text'?'المنشور كاملًا':kind==='comments'?'التعليقات':'أصحاب التفاعلات');panel.tabIndex=-1;
  panel.innerHTML=`<section class="post-interactions-sheet"><div class="post-interactions-title"><strong>${kind==='text'?'المنشور كاملًا':kind==='comments'?'التعليقات':'الأشخاص الذين تفاعلوا'}</strong><button aria-label="إغلاق القائمة">×</button></div><div class="post-interactions-rows"></div><div class="post-interactions-error" role="status"></div><button class="post-interactions-more" hidden>عرض المزيد</button>${kind==='comments'?'<form class="post-interactions-compose"><input maxlength="1000" placeholder="اكتب تعليقًا" aria-label="اكتب تعليقًا" required><button>إرسال</button></form>':''}</section>`;
  (postMediaUI.viewerOpen?postMediaUI.root:document.body).append(panel);postMediaUI.panel=panel;refreshMediaBody();setMediaControls(true);panel.focus();
  panel.querySelector('.post-interactions-title button').onclick=postMediaBack;
  panel.addEventListener('click',e=>{if(e.target===panel)postMediaBack();});
  panel.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();postMediaBack();}});
  if(kind==='text'){
    const rows=panel.querySelector('.post-interactions-rows');rows.classList.add('post-reader-text');
    const text=youtubePostInfo(postMediaUI.catalogue.get(id)?.text||'').text;
    for(const paragraph of text.split('\n\n')){const p=document.createElement('p');p.innerHTML=mentionHtml(paragraph);rows.append(p);}
    return;
  }
  const serial=++postMediaUI.panelSerial;let offset=0,busy=false;
  const rows=panel.querySelector('.post-interactions-rows'),more=panel.querySelector('.post-interactions-more'),error=panel.querySelector('.post-interactions-error');
  async function fetchRows(reset=false){
    if(busy)return;busy=true;more.disabled=true;error.textContent='';
    if(reset){offset=0;rows.textContent='جارٍ التحميل…';}
    try{
      const data=await api(`/api/post-interactions?token=${encodeURIComponent(token)}&postId=${encodeURIComponent(id)}&kind=${kind}&offset=${offset}`);
      if(serial!==postMediaUI.panelSerial)return;
      if(reset)rows.replaceChildren();
      for(const item of data[kind==='comments'?'comments':'people']||[]){
        const person=kind==='comments'?item.authorInfo||{username:item.author}:item,name=person.fullName||person.displayName||person.username||'مستخدم';
        const row=document.createElement('div');row.className='post-interaction-person';
        row.innerHTML=`<button class="post-interaction-profile"><img alt="" src="${safeMediaSrc(person.avatar||avatarFallback(name))}"><strong>${esc(name)}</strong></button>${kind==='comments'?`<p>${mentionHtml(item.text)}</p>`:`<span>${esc(reactionEmoji[item.reaction]||'👍')}</span>`}`;
        row.querySelector('button').disabled=!!person.anonymous;
        if(kind==='comments'&&item.pinned){
          const badge=document.createElement('span');badge.className='pinned-badge comment-pinned-badge';
          badge.textContent='مثبت';row.append(badge);
        }
        if(kind==='comments'&&postMediaUI.catalogue.get(id)?.author===me?.username){
          const pinBtn=document.createElement('button');pinBtn.type='button';
          pinBtn.className='reply-open-btn comment-pin-btn';
          pinBtn.textContent=item.pinned?'إلغاء تثبيت التعليق':'تثبيت التعليق';
          pinBtn.onclick=async()=>{
            pinBtn.disabled=true;
            try{
              await api('/api/post-comment-pin',{method:'POST',body:JSON.stringify({token,postId:id,commentId:item.id,pinned:!item.pinned})});
              await fetchRows(true);await loadPosts();
            }catch(e){error.textContent=e.message;pinBtn.disabled=false;}
          };
          row.append(pinBtn);
        }
        row.querySelector('button').onclick=()=>{
          closePostPanel();closePostViewer();postMediaUI.session=null;
          history.replaceState({...history.state,attaPostMedia:null},'');openUserProfile(person.username);
        };
        if(kind==='comments')for(const reply of item.replies||[]){const text=document.createElement('p');text.className='post-interaction-reply';text.innerHTML=`<strong>${esc(reply.authorInfo?.fullName||reply.author)}</strong> ${mentionHtml(reply.text)}`;row.append(text);}
        rows.append(row);
      }
      if(!rows.childElementCount)rows.textContent=kind==='comments'?'اكتب أول تعليق':'لا توجد تفاعلات بعد';
      more.hidden=data.nextOffset===null;offset=data.nextOffset;updateMediaStats(id,data);
    }catch(e){if(serial===postMediaUI.panelSerial){error.textContent=e.message;more.hidden=false;more.textContent='إعادة المحاولة';}}
    finally{busy=false;more.disabled=false;}
  }
  more.onclick=()=>fetchRows(rows.childElementCount===0);
  const form=panel.querySelector('form');if(form)form.onsubmit=async e=>{
    e.preventDefault();const input=form.querySelector('input'),button=form.querySelector('button'),text=input.value.trim();if(!text||button.disabled)return;
    button.disabled=true;error.textContent='';
    try{await api('/api/post-comment',{method:'POST',body:JSON.stringify({token,postId:id,text})});input.value='';await fetchRows(true);await loadPosts();}
    catch(e){error.textContent=e.message;}finally{button.disabled=false;}
  };
  await fetchRows(true);
}

const timelines=new Map();
$("rankFeed").onchange=()=>loadPosts();
async function timeline(kind,author,more){
  const prior=timelines.get(kind);
  if(more&&(!prior?.cursor||prior.loading||prior.author!==author||prior.token!==token))return;
  const state=more?prior:{author,token,posts:[],cursor:null};
  timelines.set(kind,state);state.loading=true;
  try{
    do{
      const query=new URLSearchParams({token,page:"1",limit:"20"});
      if(author)query.set("author",author);else if($("rankFeed").checked)query.set("rank","friends");
      if(state.cursor)query.set("before",state.cursor);
      let page;
      try{page=await api("/api/posts?"+query);}
      catch(e){
        if(e.status===409&&state.cursor)return timeline(kind,author,false);
        throw e;
      }
      if(timelines.get(kind)!==state||state.token!==token)return;
      const known=new Set(state.posts.map(p=>p.id));
      state.posts.push(...(page.posts||[]).filter(p=>!known.has(p.id)));
      state.cursor=page.nextCursor||null;
    }while(state.cursor&&state.posts.length===0);
    const button=$(kind+"More");
    button.hidden=!state.cursor;
    button.onclick=()=>kind==="home"?loadPosts(true):loadProfilePosts(author,true);
    return [...state.posts];
  }finally{state.loading=false;}
}
async function loadProfilePosts(username,more=false){
  const listEl=$("profilePostsList");
  const countEl=$("profilePostsCount");
  if(!listEl)return;
  if(!more)listEl.innerHTML='<div class="profile-post-empty">جاري تحميل المنشورات...</div>';
  try{
    const posts=await timeline("profile",username,more);
    if(!posts)return;
    if(countEl)countEl.textContent=posts.length;
    if(!posts.length){
      listEl.innerHTML='<div class="profile-post-empty">لا توجد منشورات لهذا الحساب حتى الآن.</div>';
      return;
    }
    listEl.innerHTML=posts.map(post=>renderFeedPostCard(post,0)).join("");
    bindFeedPostActions(posts,listEl,()=>loadProfilePosts(username));
  }catch(e){
    if(countEl)countEl.textContent="0";
    listEl.innerHTML=`<div class="profile-post-empty">${esc(e.message||"تعذر تحميل المنشورات")}</div>`;
  }
}

function updateFriendButton(state){
  const b=$("friendActionBtn");
  const wasHidden=b.classList.contains("hidden");
  if(state==="friends"){b.textContent="✓ صديق";b.className="dark-outline";}
  else if(state==="outgoing"){b.textContent="تم إرسال الطلب";b.className="dark-outline";}
  else if(state==="incoming"){b.textContent="قبول طلب الصداقة";b.className="gold-action";}
  else{b.textContent="إضافة صديق";b.className="gold-action";}
  if(wasHidden)b.classList.add("hidden");
}

async function runFriendAction(username,state){
  try{
    let d;
    if(state==="none"){
      d=await api("/api/friend-request",{method:"POST",body:JSON.stringify({token,username})});
    }else{
      const action=state==="incoming"?"accept":state==="outgoing"?"cancel":"remove";
      if((action==="cancel"||action==="remove")&&await fbDialog({title:action==="remove"?"إزالة الصديق":"إلغاء طلب الصداقة",message:action==="remove"?"إزالة الصديق؟":"إلغاء طلب الصداقة؟",confirmText:"تأكيد"})===null)return;
      d=await api("/api/friend-action",{method:"POST",body:JSON.stringify({token,username,action})});
    }
    viewedFriendState=d.state;
    updateFriendButton(viewedFriendState);
    await renderProfilePage(viewedProfileUsername);
    await loadFriends(viewedProfileUsername);
    await loadChatContacts();
  }catch(e){alert(e.message)}
}

async function loadFriendRequests(){
  const d=await api(`/api/friend-requests?token=${encodeURIComponent(token)}`);
  const list=d.requests||[];
  const markup=list.length?list.map(r=>{
    const u=r.user,a=u.avatar||avatarFallback(u.fullName||u.displayName||u.username);
    return `<div class="person-card">
      <button class="person-main" data-open-profile="${esc(u.username)}"><img src="${safeMediaSrc(a)}"><span><strong>${esc(u.fullName||u.displayName||u.username)}</strong><small>@${esc(u.username)}</small></span></button>
      <div class="person-actions"><button class="gold-mini" data-accept-friend="${esc(u.username)}">تأكيد</button><button class="dark-mini" data-decline-friend="${esc(u.username)}">حذف</button></div>
    </div>`;
  }).join(""):`<div class="empty-line">لا توجد طلبات صداقة جديدة.</div>`;

  if($("friendRequestsCount"))$("friendRequestsCount").textContent=list.length;
  if($("friendRequestsList"))$("friendRequestsList").innerHTML=markup;
  if($("friendsPageRequestsCount"))$("friendsPageRequestsCount").textContent=list.length;
  if($("friendsPageRequestsList"))$("friendsPageRequestsList").innerHTML=markup;

  if($("fbLiteFriendBadge")){
    $("fbLiteFriendBadge").textContent=list.length>99?"99+":String(list.length);
    $("fbLiteFriendBadge").classList.toggle("hidden",list.length===0);
  }
  bindProfileLinks();

  document.querySelectorAll("[data-accept-friend]").forEach(b=>b.onclick=async()=>{
    await api("/api/friend-action",{method:"POST",body:JSON.stringify({token,username:b.dataset.acceptFriend,action:"accept"})});
    await loadFriendRequests(); await loadFriends(me.username); await loadChatContacts();
  });
  document.querySelectorAll("[data-decline-friend]").forEach(b=>b.onclick=async()=>{
    await api("/api/friend-action",{method:"POST",body:JSON.stringify({token,username:b.dataset.declineFriend,action:"decline"})});
    await loadFriendRequests();
  });
}

async function loadFriends(username){
  const d=await api(`/api/friends?token=${encodeURIComponent(token)}&username=${encodeURIComponent(username)}`);
  const list=d.friends||[];
  const markup=list.length?list.map(u=>{
    const a=u.avatar||avatarFallback(u.fullName||u.displayName||u.username);
    return `<button class="friend-card" data-open-profile="${esc(u.username)}"><img src="${safeMediaSrc(a)}"><span><strong>${esc(u.fullName||u.displayName||u.username)}</strong><small>@${esc(u.username)}</small></span></button>`;
  }).join(""):`<div class="empty-line">لا يوجد أصدقاء لعرضهم.</div>`;
  if($("friendsCount"))$("friendsCount").textContent=list.length;
  if($("friendsList"))$("friendsList").innerHTML=markup;
  if(username===me?.username){
    if($("friendsPageCount"))$("friendsPageCount").textContent=list.length;
    if($("friendsPageList"))$("friendsPageList").innerHTML=markup;
  }
  bindProfileLinks();
}

function openUserProfile(username){
  viewedProfileUsername=username;
  showPage("profilePage");
}

function bindProfileLinks(){
  document.querySelectorAll("[data-open-profile]").forEach(el=>{
    el.onclick=()=>openUserProfile(el.dataset.openProfile);
  });
}

$("friendActionBtn").onclick=()=>runFriendAction(viewedProfileUsername,viewedFriendState);
if($("muteUserBtn"))$("muteUserBtn").onclick=async()=>{
  const username=viewedProfileUsername;
  if(!username||username===me?.username)return;
  try{
    const muted=await toggleMuteUser(username,!mutedUsernames.has(username));
    $("muteUserBtn").textContent=muted?"إلغاء الكتم":"كتم";
    showInAppToast(muted?"تم كتم المستخدم":"أُلغي كتم المستخدم",muted?"لن تظهر منشوراته في موجزك، وبروفايله يبقى متاحًا.":"");
    await loadPosts();
  }catch(e){alert(e.message);}
};
$("messageProfileBtn").onclick=()=>{
  const peer=viewedProfileUsername;
  showPage("messagesPage");openDirectChat(peer);
};
$("myProfileBtn").onclick=()=>{viewedProfileUsername=me.username;renderProfilePage(me.username)};
$("friendsStatBtn").onclick=()=>$("friendsSection").scrollIntoView({behavior:"smooth"});

let notificationPostTarget="";
if("IntersectionObserver" in window){
  const observer=new IntersectionObserver(entries=>{
    if(entries.some(e=>e.isIntersecting)&&!$("homeMore").hidden&&!document.hidden&&!savingData())loadPosts(true);
  },{rootMargin:"200px"});
  observer.observe($("homeMore"));
}
function renderFeedPostCard(post,shareCountArg=0){
      const a=post.authorInfo||{username:post.author,displayName:post.author};
      const avatar=a.avatar||avatarFallback(a.fullName||a.displayName||a.username);
      const likeCount=postTotalReactionCount(post);
      const commentCount=post.commentCount||0;
      const shareCount=shareCountArg||0;
      const allComments=post.comments||[];
      const pinnedComments=allComments.filter(c=>c.pinned);
      const shownComments=[...pinnedComments,
        ...allComments.filter(c=>!c.pinned).slice(-Math.max(0,5-pinnedComments.length))];
      const comments=shownComments.map(c=>{
        const commentAvatar=c.authorInfo?.avatar||avatarFallback(c.authorInfo?.fullName||c.authorInfo?.displayName||c.author);
        const replies=(c.replies||[]).map(r=>{
          const replyAvatar=r.authorInfo?.avatar||avatarFallback(r.authorInfo?.fullName||r.authorInfo?.displayName||r.author);
          return `<div class="comment-reply"><img class="comment-avatar" src="${safeMediaSrc(replyAvatar)}" alt=""><div class="comment-bubble"><strong>${esc(r.authorInfo?.fullName||r.authorInfo?.displayName||r.author)}</strong> ${mentionHtml(r.text)}</div></div>`;
        }).join("");

        return `<div class="comment-row">
          <img class="comment-avatar" src="${safeMediaSrc(commentAvatar)}" alt="">
          <div class="comment-main">
            <div class="comment-bubble"><strong>${esc(c.authorInfo?.fullName||c.authorInfo?.displayName||c.author)}</strong> ${commentPinnedBadge(c)} ${mentionHtml(c.text)}</div>
            <button class="reply-open-btn" data-reply-open="${c.id}" data-post-id="${post.id}">رد</button>
            ${post.author===me?.username?`<button class="reply-open-btn comment-pin-btn" data-pin-comment="${esc(c.id)}" data-post-id="${esc(post.id)}" data-pinned="${c.pinned?"1":""}">${c.pinned?"إلغاء تثبيت التعليق":"تثبيت التعليق"}</button>`:""}
            ${replies}
            <div class="reply-compose hidden" data-reply-box="${c.id}">
              <input data-reply-input="${c.id}" placeholder="اكتب ردًا...">
              <button data-reply-send="${c.id}" data-post-id="${post.id}">إرسال</button>
            </div>
          </div>
        </div>`;
      }).join("");

      return `
      <article class="post-card reference-post-card" data-post="${post.id}">
        <div class="reference-post-header">
          <button class="post-head profile-link-button reference-post-head" data-open-profile="${esc(a.username)}">
            <img src="${safeMediaSrc(avatar)}" class="avatar" alt="">
            <span class="reference-post-meta">
              <strong>${esc(a.fullName||a.displayName||a.username)}</strong>
              <small>${timeAgoAr(post.createdAt)} <i>•</i> <span class="globe-inline" title="منشور عام">${iconGlobe()}</span> عام ${pinnedBadge(post)} ${editedBadge(post)}</small>
            </span>
          </button>
          ${postMenuHtml(post)}
        </div>
        ${renderPostText(post)}
        ${renderPoll(post)}
        ${youtubePostFrame(post)}
        ${post.image&&!post.video&&!youtubePostInfo(post.text).id?`<img class="post-image reference-post-image" data-open-post-media="${esc(post.id)}" data-media-kind="image" loading="lazy" decoding="async" src="${safeMediaSrc(post.image)}" alt="صورة المنشور">`:""}
        ${post.video?`<button class="post-video-preview" data-open-post-media="${esc(post.id)}" data-media-kind="video" aria-label="فتح الفيديو"><video muted loop playsinline preload="metadata" ${post.image?`poster="${safeMediaSrc(post.image)}"`:""} src="${safeMediaSrc(post.video)}"></video><span class="post-video-play">${uiIcon("play")}</span><span class="post-video-muted" aria-hidden="true">${uiIcon("volume")}</span></button>`:""}
        ${post.sharedPost?`
        <div class="shared-post-box">
          <div class="shared-post-head">@${esc(post.sharedPost.authorInfo?.username||post.sharedPost.author)} ${pinnedBadge(post.sharedPost)} ${editedBadge(post.sharedPost)}</div>
          ${renderPostText(post.sharedPost)}
          ${renderPoll(post.sharedPost)}
          ${youtubePostFrame(post.sharedPost)}
          ${post.sharedPost.image&&!post.sharedPost.video&&!youtubePostInfo(post.sharedPost.text).id?`<img loading="lazy" decoding="async" src="${safeMediaSrc(post.sharedPost.image)}" class="shared-post-image" alt="">`:""}
        </div>`:""}
        <div class="reference-post-footer fb-lite-post-footer">
          <div class="fb-lite-post-counts">
            <button class="stat-btn post-people-trigger" data-post-people="${esc(post.id)}" aria-label="عرض أسماء المعجبين والمتفاعلين"><span class="fb-lite-reaction-count-icon">${reactionSymbol(post.myReaction||"like")}</span><span>${likeCount}</span></button>
            <span class="fb-lite-counts-end">
              <button class="stat-btn post-comments-trigger" data-post-comments="${esc(post.id)}" aria-label="عرض أسماء المعلقين وتعليقاتهم"><span>${commentCount} تعليق</span></button>
              <span class="fb-lite-share-count">${shareCount} مشاركة</span>
              <button class="text-action-btn ${post.savedByMe?"active":""}" data-save-post="${post.id}" aria-label="حفظ المنشور">${iconBookmark()}<span>${post.savedByMe?"محفوظ":"حفظ"}</span></button>
            </span>
          </div>
          <div class="reference-post-stats fb-lite-post-actions">
            <button class="stat-btn fb-lite-action-btn ${post.myReaction?"active":""}" data-react-main="${post.id}" data-current-reaction="${esc(post.myReaction||"")}" title="${reactionLabel(post.myReaction)}" aria-label="${reactionLabel(post.myReaction)}">${reactionSymbol(post.myReaction)}<span>${post.myReaction?reactionLabel(post.myReaction):"أعجبني"}</span></button>
            <button class="stat-btn fb-lite-action-btn" type="button" data-focus-comment="${post.id}" aria-label="التعليق على المنشور">${iconComment()}<span>تعليق</span></button>
            <button class="stat-btn fb-lite-action-btn" data-share-post="${post.id}" aria-label="مشاركة المنشور">${iconShare()}<span>مشاركة</span></button>
          </div>
        </div>
        <div class="reaction-picker hidden reference-reaction-picker" data-reaction-picker="${post.id}">
          ${advancedReactions.map(k=>`<button data-react="${post.id}" data-reaction="${k}" aria-label="${reactionLabel(k)}">${reactionEmoji[k]}</button>`).join("")}
        </div>
        <div class="comments-box reference-comments-box">
          <div class="comments-list">${comments}</div>
          <div class="comment-compose">
            <input data-comment-input="${post.id}" placeholder="اكتب تعليقًا...">
            <button data-comment-send="${post.id}">إرسال</button>
          </div>
        </div>
      </article>`;
}
function bindFeedPostActions(posts,container,reload){
  bindProfileLinks();
  bindPostMedia(posts,container);

  container.querySelectorAll("[data-like]").forEach(btn=>{
    btn.onclick=async()=>{
      try{
        await api("/api/post-like",{method:"POST",body:JSON.stringify({token,postId:btn.dataset.like})});
        await reload();
      }catch(e){alert(e.message)}
    };
  });

  container.querySelectorAll("[data-comment-send]").forEach(btn=>{
    btn.onclick=async()=>{
      const id=btn.dataset.commentSend;
      const input=container.querySelector(`[data-comment-input="${id}"]`);
      const text=input.value.trim();
      if(!text)return;
      try{
        await api("/api/post-comment",{method:"POST",body:JSON.stringify({token,postId:id,text})});
        await reload();
      }catch(e){alert(e.message)}
    };
  });

  // يفتح عدّاد التعليقات العارض المقسّم إلى صفحات الموجود أصلًا،
  // بما فيه الأسماء والصور ومربع التعليق عبر bindPostMedia.

  container.querySelectorAll("[data-focus-comment]").forEach(btn=>{
    btn.onclick=()=>openPostPanel(btn.dataset.focusComment,"comments");
  });

  container.querySelectorAll("[data-react-main]").forEach(btn=>{
    // النقر العادي يبدّل الإعجاب فورًا. فيظل التفاعل الأساسي متاحًا
    // على الكمبيوتر والهاتف، لا مجرد زر يفتح منتقيًا مخفيًا.
    btn.onclick=async()=>{
      try{
        const current=btn.dataset.currentReaction||"";
        await api("/api/post-react",{method:"POST",body:JSON.stringify({
          token,
          postId:btn.dataset.reactMain,
          reaction:"like",
          remove:current==="like"
        })});
        await reload();
      }catch(e){alert(e.message)}
    };

    // النقر بالزر الأيمن على الكمبيوتر يفتح منتقي التفاعلات كاملًا.
    btn.oncontextmenu=(e)=>{
      e.preventDefault();
      container.querySelector(`[data-reaction-picker="${btn.dataset.reactMain}"]`)?.classList.toggle("hidden");
    };
  });


  container.querySelectorAll("[data-react-main]").forEach(btn=>{
    let holdTimer=null,held=false,startPoint=null;
    btn.addEventListener("click",e=>{if(held){e.preventDefault();e.stopImmediatePropagation();held=false;}},true);
    btn.addEventListener("pointerdown",e=>{
      held=false;startPoint={x:e.clientX,y:e.clientY};
      holdTimer=setTimeout(()=>{held=true;
        const picker=container.querySelector(`[data-reaction-picker="${btn.dataset.reactMain}"]`);
        if(picker)picker.classList.remove("hidden");
        holdTimer=null;
      },550);
    });
    btn.addEventListener("pointermove",e=>{if(startPoint&&Math.hypot(e.clientX-startPoint.x,e.clientY-startPoint.y)>10&&holdTimer){clearTimeout(holdTimer);holdTimer=null;}});
    ["pointerup","pointercancel","pointerleave"].forEach(evt=>btn.addEventListener(evt,()=>{
      if(holdTimer){clearTimeout(holdTimer);holdTimer=null;}
    }));
  });

  container.querySelectorAll("[data-react]").forEach(btn=>{
    btn.onclick=async()=>{
      try{
        await api("/api/post-react",{method:"POST",body:JSON.stringify({
          token,
          postId:btn.dataset.react,
          reaction:btn.dataset.reaction
        })});
        await reload();
      }catch(e){alert(e.message)}
    };
  });

  container.querySelectorAll("[data-save-post]").forEach(btn=>{
    btn.onclick=async()=>{
      try{
        const d=await api("/api/post-save",{method:"POST",body:JSON.stringify({token,postId:btn.dataset.savePost})});
        btn.classList.toggle("active",!!d.saved); const span=btn.querySelector("span"); if(span) span.textContent=d.saved?"محفوظ":"حفظ";
      }catch(e){alert(e.message)}
    };
  });

  container.querySelectorAll("[data-share-post]").forEach(btn=>{
    btn.onclick=async()=>{
      const shareVals=await fbDialog({title:"مشاركة المنشور",confirmText:"مشاركة",fields:[{label:"تعليق على المشاركة (اختياري)",placeholder:"اكتب تعليقًا..."}]});
      if(shareVals===null)return;
      const text=shareVals[0]||"";
      try{
        await api("/api/post-share",{method:"POST",body:JSON.stringify({token,postId:btn.dataset.sharePost,text})});
        await reload();
      }catch(e){alert(e.message)}
    };
  });

  container.querySelectorAll("[data-reply-open]").forEach(btn=>{
    btn.onclick=()=>{
      container.querySelector(`[data-reply-box="${btn.dataset.replyOpen}"]`)?.classList.toggle("hidden");
    };
  });

  container.querySelectorAll("[data-reply-send]").forEach(btn=>{
    btn.onclick=async()=>{
      const input=container.querySelector(`[data-reply-input="${btn.dataset.replySend}"]`);
      const text=input?.value.trim();
      if(!text)return;
      try{
        await api("/api/comment-reply",{method:"POST",body:JSON.stringify({
          token,
          postId:btn.dataset.postId,
          commentId:btn.dataset.replySend,
          text
        })});
        await reload();
      }catch(e){alert(e.message)}
    };
  });

}
async function loadPosts(more=false){
  if(!token)return;
  if(!$("postsFeed").children.length)$("postsFeed").innerHTML='<div class="native-load-state" role="status">جاري تحميل المنشورات...</div>';
  try{
    const posts=await timeline("home","",more===true);
    if(!posts)return;
    if(notificationPostTarget){
      try{
        const result=await api(`/api/post?token=${encodeURIComponent(token)}&postId=${encodeURIComponent(notificationPostTarget)}`);
        const index=posts.findIndex(p=>String(p.id)===String(result.post.id));
        if(index>=0)posts.splice(index,1);posts.unshift(result.post);
      }catch{
        showInAppToast("المنشور غير متاح","ربما حُذف أو لا تملك صلاحية عرضه.");
      }finally{notificationPostTarget="";}
    }

    const shareCounts={};
    posts.forEach(p=>{
      if(p.sharedPostId)shareCounts[p.sharedPostId]=(shareCounts[p.sharedPostId]||0)+1;
    });

    $("postsFeed").innerHTML=posts.length?posts.map(post=>renderFeedPostCard(post,shareCounts[post.id]||0)).join(""):`<div class="empty-card">لا توجد منشورات بعد.</div>`;

    bindFeedPostActions(posts,$("postsFeed"),()=>loadPosts());
  }catch(e){
    $("postsFeed").innerHTML=`<div class="empty-card" role="alert">${esc(e.message)} <button class="native-button" id="retryFeedBtn">إعادة المحاولة</button></div>`;
    $("retryFeedBtn").onclick=()=>loadPosts();
  }
}

$("postImageInput").onchange=async e=>{
  const f=e.target.files?.[0];
  if(!f)return;
  try{
    // كانت الصورة تُرسل خامًا فتتجاوز حد الخادم 500k حرف وتُرفض؛
    // 1600px بجودة .88 حادة على الهاتف وداخل الحد دائمًا.
    postImageData=await compressProfileImage(f,{maxWidth:1600,maxHeight:1600,maxChars:480000,quality:.88});
    $("postImagePreview").src=postImageData;
    $("postImagePreviewWrap").classList.remove("hidden");
    syncCardColorPickerVisibility();
  }catch(err){alert(err.message||"تعذر قراءة الصورة");}
};

$("publishPostBtn").onclick=async()=>{
  if(postVideoUploading)return alert("انتظر حتى يكتمل رفع الفيديو أولاً");
  const text=$("postText").value.trim();
  if(!text && !postImageData && !postVideoData && !postVideoUrl && !pendingPoll)return alert("اكتب منشورًا أو أضف صورة أو فيديو أو استطلاعًا");
  try{
    const wasScheduled=!!pendingPublishAt;
    await api("/api/posts",{method:"POST",body:JSON.stringify({token,text,audience:"public",image:postImageData,video:postVideoUrl||postVideoData,...(selectedCardColor!==null&&!postImageData&&!postVideoData&&!postVideoUrl&&!pendingPoll?{cardColor:selectedCardColor}:{}),...(pendingPoll?{poll:pendingPoll}:{}),...(pendingPublishAt?{publishAt:pendingPublishAt}:{})})});
    $("postText").value="";
    clearPostDraft();
    pendingPoll=null;renderPendingPollPreview();
    clearSchedule();
    if(wasScheduled)showInAppToast("تمت جدولة المنشور","سيظهر في موجز الجميع عند حلول وقته.");
    await loadScheduledPosts();
    $("postImageInput").value="";
    if($("postVideoInput"))$("postVideoInput").value="";
    postImageData="";postVideoData="";postVideoUrl="";
    $("postImagePreviewWrap").classList.add("hidden");
    $("postVideoPreviewWrap")?.classList.add("hidden");
    if($("postVideoPreview"))$("postVideoPreview").removeAttribute("src");
    syncCardColorPickerVisibility();
    await loadPosts();
  }catch(e){alert(e.message)}
};

$("postText")?.addEventListener("input",savePostDraft);
syncCardColorPickerVisibility();
document.querySelectorAll("[data-card-color]").forEach(btn=>{
  btn.onclick=()=>{
    const idx=Number(btn.dataset.cardColor);
    selectedCardColor=selectedCardColor===idx?null:idx;
    document.querySelectorAll("[data-card-color]").forEach(b=>b.classList.toggle("selected",Number(b.dataset.cardColor)===selectedCardColor));
    const ta=$("postText");
    if(selectedCardColor!==null){const g=CARD_GRADIENTS[selectedCardColor];ta.style.background=`linear-gradient(135deg,${g[0]},${g[1]})`;ta.style.color="#fff";}
    else{ta.style.background="";ta.style.color="";}
  };
});


async function searchUsers(){
  setSearchType("people");
  await loadExplore();
}

async function openNotificationTarget(notification){
  if(!notification)return;

  try{
    if(notification.id){
      await api("/api/notifications/read-one",{
        method:"POST",
        body:JSON.stringify({token,notificationId:notification.id})
      });
    }
  }catch(err){
    console.warn("notification read update failed",err);
  }

  if(notification.postId){
    notificationPostTarget=String(notification.postId);
    showPage("homePage");
    await loadPosts();
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const post=document.querySelector(`[data-post="${CSS.escape(String(notification.postId))}"]`);
    if(post){
      post.classList.add("notification-target-highlight");
      post.scrollIntoView({behavior:"smooth",block:"center"});
      setTimeout(()=>post.classList.remove("notification-target-highlight"),2600);
    }else{
      showInAppToast("المنشور","تعذر العثور على المنشور؛ قد يكون حُذف.");
    }
    return;
  }

  if(notification.type==="friend-request"){
    showPage("friendsPage");
    return;
  }

  if(notification.from && ["friend-accepted","follow"].includes(notification.type)){
    openUserProfile(notification.from);
    return;
  }
}

async function loadNotifications(){
  try{
    const d=await api(`/api/notifications?token=${encodeURIComponent(token)}`);
    const list=d.notifications||[];

    $("notificationsList").innerHTML=list.length?list.map(n=>{
      const sender=esc(n.fromName||n.from||"AL-ATTA");
      const labels={
        like:`أعجب ${sender} بمنشورك`,
        reaction:`تفاعل ${sender} مع منشورك`,
        follow:`بدأ ${sender} بمتابعتك`,
        "friend-request":`أرسل ${sender} لك طلب صداقة`,
        "friend-accepted":`قبل ${sender} طلب الصداقة`,
        share:`شارك ${sender} منشورك`,
        mention:`أشار إليك ${sender} في منشور${n.text?`: ${esc(n.text)}`:""}`,
        "comment-reply":`رد ${sender} على تعليقك${n.text?`: ${esc(n.text)}`:""}`,
        message:`أرسل ${sender} لك رسالة`,
        "new-post":`نشر ${sender} منشورًا جديدًا`
      };
      const label=labels[n.type]||`علّق ${sender} على منشورك${n.text?`: ${esc(n.text)}`:""}`;
      const hint=n.postId?"اضغط لعرض المنشور":(n.type==="friend-request"?"اضغط لعرض طلبات الصداقة":(["friend-accepted","follow"].includes(n.type)?"اضغط لعرض الحساب":""));
      const typeIcons={like:"heart",reaction:"smile",follow:"user-plus","friend-request":"users","friend-accepted":"check",share:"share","new-post":"image"};
      return `<button type="button" class="notification-card smart-notification-card ${n.read?"read":"unread"}" data-notification-id="${esc(n.id||"")}" data-notification-post="${esc(n.postId||"")}" data-notification-type="${esc(n.type||"")}" data-notification-from="${esc(n.from||"")}">
        <span class="notification-avatar-wrap"><img src="${safeMediaSrc(n.fromAvatar||n.avatar||avatarFallback(n.fromName||n.from||"AL-ATTA"))}" alt=""><span class="notification-type-badge">${uiIcon(typeIcons[n.type]||"message-circle")}</span></span>
        <span class="notification-copy">
          <span class="notification-main-text">${label}</span>
          ${hint?`<span class="notification-action-hint">${hint}</span>`:""}
          <small>${timeAgoAr(n.createdAt)}</small>
        </span>
        ${n.read?"":'<span class="notification-unread-dot" aria-label="غير مقروء"></span>'}
      </button>`;
    }).join(""):`<div class="empty-card">لا توجد إشعارات</div>`;

    document.querySelectorAll("[data-notification-id]").forEach(btn=>{
      btn.onclick=()=>openNotificationTarget({
        id:btn.dataset.notificationId||"",
        postId:btn.dataset.notificationPost||"",
        type:btn.dataset.notificationType||"",
        from:btn.dataset.notificationFrom||""
      }).then(()=>loadNotifications().catch(()=>{}));
    });

    const unread=list.filter(n=>!n.read).length;
    const badge=$("fbLiteNotifyBadge");
    if(badge){
      badge.textContent=unread>99?"99+":String(unread);
      badge.classList.toggle("hidden",unread===0);
    }
    ["railNotifyBadge"].forEach(id=>{
      const el=$(id);
      if(el){
        el.textContent=unread>99?"99+":String(unread);
        el.classList.toggle("hidden",unread===0);
      }
    });
  }catch(e){alert(e.message)}
}

$("markNotificationsRead").onclick=async()=>{
  try{
    await api("/api/notifications/read",{method:"POST",body:JSON.stringify({token})});
    await loadNotifications();
  }catch(e){alert(e.message)}
};



let storiesList=[],storyIndex=-1,storyTimer=null;
function storyIsVideo(story){
  const media=String(story?.media||"");
  return story?.mediaType==="video"||story?.kind==="video"||
    media.startsWith("data:video/")||/\.(mp4|webm|ogg)(\?|$)/i.test(media);
}
let inboxStoriesSignature="";
function renderInboxStories(){
  const strip=$("storiesStrip");
  if(!strip||!me)return;
  const onlineNames=new Set(users.filter(u=>u.isOnline!==false).map(u=>u.username));
  for(const f of chatFriends)if(f?.isOnline)onlineNames.add(f.username);
  for(const [name,s] of inboxSummaries)if(s?.user?.isOnline)onlineNames.add(name);

  const seen=new Set(),circles=[];
  for(const story of storiesList){
    const u=story.authorInfo||{username:story.author};
    if(!u.username||u.username===me.username||seen.has(u.username))continue;
    seen.add(u.username);
    circles.push({story,u,online:!!u.isOnline||onlineNames.has(u.username)});
  }

  const ownAvatar=me.avatar||avatarFallback(me.fullName||me.displayName||me.username);
  const signature=ownAvatar+"|"+circles.map(c=>
    [c.story.id,c.u.username,c.u.displayName||"",c.u.avatar||"",c.online?1:0].join(":")).join("|");
  if(signature===inboxStoriesSignature&&strip.children.length)return;
  inboxStoriesSignature=signature;

  const scrollLeft=strip.scrollLeft;
  strip.innerHTML=
    `<button id="inboxAddStoryBtn" class="msgr-story msgr-story-add" type="button" aria-label="أضف حالة">
       <span class="msgr-story-ring"><img src="${safeMediaSrc(ownAvatar)}" alt=""><span class="msgr-story-plus">+</span></span>
       <small>أضف حالة</small>
     </button>`+
    circles.map(({story,u,online})=>{
      const avatar=u.avatar||avatarFallback(u.displayName||u.username);
      const name=u.displayName||u.fullName||u.username;
      return `<button class="msgr-story" data-inbox-story="${esc(story.id)}" type="button" aria-label="قصة ${esc(name)}">
        <span class="msgr-story-ring"><img src="${safeMediaSrc(avatar)}" alt="">${online?'<span class="msgr-story-presence" aria-label="نشط الآن"></span>':""}</span>
        <small>${esc(name)}</small>
      </button>`;
    }).join("");
  strip.scrollLeft=scrollLeft;

  $("inboxAddStoryBtn").onclick=()=>$("addStoryBtn")?.click();
  strip.querySelectorAll("[data-inbox-story]").forEach(b=>{
    b.onclick=()=>{
      const index=storiesList.findIndex(x=>String(x.id)===String(b.dataset.inboxStory));
      if(index>=0)openStoryViewer(index);
    };
  });
}
async function loadStories(){
  if(!token)return;
  try{
    const d=await api(`/api/stories?token=${encodeURIComponent(token)}`);
    storiesList=d.stories||[];
    const renderFeedStory=story=>{
      const u=story.authorInfo||{username:story.author};
      const avatar=u.avatar||avatarFallback(u.displayName||u.username);
      if(!story.media&&story.text){
        return `<button class="inbox-story fb-lite-story-card fb-lite-status-story" data-story="${esc(story.id)}" type="button"><span class="fb-lite-status-text">${esc(story.text)}</span><img class="fb-lite-story-avatar" src="${safeMediaSrc(avatar)}" alt=""><small>${esc(u.displayName||u.username)}</small></button>`;
      }
      const cover=storyIsVideo(story)
        ?`<video class="fb-lite-story-cover" muted playsinline preload="metadata" src="${safeMediaSrc(story.media)}"></video>`
        :`<img class="fb-lite-story-cover" src="${safeMediaSrc(story.media||avatar)}" alt="">`;
      return `<button class="inbox-story fb-lite-story-card" data-story="${esc(story.id)}" type="button">${cover}<img class="fb-lite-story-avatar" src="${safeMediaSrc(avatar)}" alt=""><small>${esc(u.displayName||u.username)}</small></button>`;
    };
    const ownAvatar=me?.avatar||avatarFallback(me?.fullName||me?.displayName||me?.username);
    const renderStoriesInto=(strip,addId)=>{
      if(!strip)return;
      const add=`<button id="${addId}" class="inbox-story fb-lite-story-card fb-lite-create-story" type="button"><img class="fb-lite-story-cover" src="${safeMediaSrc(ownAvatar)}" alt=""><span class="story-add-circle">+</span><small>إنشاء قصة</small></button>`;
      strip.innerHTML=add+storiesList.map(renderFeedStory).join("");
      const addBtn=$(addId);
      if(addBtn)addBtn.onclick=()=>$("addStoryBtn")?.click();
    };
    renderInboxStories();
    renderStoriesInto($("homeStoriesStrip"),"homeAddStoryBtn");
    document.querySelectorAll("[data-story]").forEach(b=>{
      b.onclick=()=>{
        const index=storiesList.findIndex(x=>String(x.id)===String(b.dataset.story));
        if(index>=0)openStoryViewer(index);
      };
    });
  }catch(e){
    console.error(e);
  }
}
let storyMusic;
function playStoryMusic(track){
  if(!track||!window.AudioContext)return;
  try{
    const c=storyMusic=new AudioContext();
    const notes=track==="calm"?[261,329,392,493,392,329,293,261]:[523,659,784,659,880,784,659,523];
    notes.forEach((frequency,i)=>{
      const osc=c.createOscillator(),level=c.createGain(),time=c.currentTime+i*0.5;
      osc.frequency.value=frequency;level.gain.setValueAtTime(0,time);
      level.gain.linearRampToValueAtTime(0.055,time+0.04);
      level.gain.exponentialRampToValueAtTime(0.0001,time+0.49);
      osc.connect(level).connect(c.destination);osc.start(time);osc.stop(time+0.5);
    });
  }catch{}
}
$("storySticker").onchange=e=>{
  $("storyTextInput").value+=e.target.value;e.target.value="";
};
function stopStoryTimer(){
  storyMusic?.close().catch(()=>{});storyMusic=null;
  if(storyTimer){clearTimeout(storyTimer);storyTimer=null;}
  const video=$("storyViewerVideo");
  if(video){video.pause();video.removeAttribute("src");video.load();}
}
function closeStoryViewer(){
  stopStoryTimer();storyIndex=-1;
  $("storyViewer")?.classList.add("hidden");
}
function openStoryViewer(index){
  if(index<0||index>=storiesList.length){closeStoryViewer();return;}
  storyIndex=index;
  const story=storiesList[index];
  stopStoryTimer();
  $("storyViewerAuthor").textContent=story.authorInfo?.displayName||story.author;
  playStoryMusic(story.music);
  $("storyViewerText").textContent=story.text||"";
  const views=$("storyViews");
  views.onclick=null;views.textContent="";
  api("/api/story-view",{method:"POST",body:JSON.stringify({token,id:story.id})}).then(r=>{
    if(storiesList[storyIndex]?.id===story.id&&r.viewers){
      views.textContent="المشاهدات المسجّلة · "+r.viewers.length;
      views.onclick=()=>alert(r.viewers.join("، ")||"لم تُسجّل مشاهدات");
    }
  }).catch(()=>{});
  const img=$("storyViewerImage"),video=$("storyViewerVideo");
  const isVideo=storyIsVideo(story);
  img.classList.toggle("hidden",!story.media||isVideo);
  video.classList.toggle("hidden",!isVideo);
  if(story.media&&!isVideo)img.src=safeMediaSrc(story.media);
  if(isVideo){video.src=safeMediaSrc(story.media);video.play().catch(()=>{});}
  $("storyDeleteBtn")?.classList.toggle("hidden",story.author!==me?.username);
  $("storyPrevBtn").disabled=index===0;
  $("storyNextBtn").disabled=index===storiesList.length-1;
  const progress=$("storyProgress");
  progress.innerHTML=storiesList.map((_,i)=>
    `<span class="story-progress-seg${i<index?" done":""}${i===index?" active":""}"><i></i></span>`).join("");
  $("storyViewer").classList.remove("hidden");
  const durationMs=isVideo?30000:5000;
  const fill=progress.querySelector(".story-progress-seg.active i");
  if(fill){fill.style.transition="none";fill.style.width="0";
    requestAnimationFrame(()=>{fill.style.transition=`width ${durationMs}ms linear`;fill.style.width="100%";});}
  storyTimer=setTimeout(()=>openStoryViewer(storyIndex+1),durationMs);
  if(isVideo)video.onended=()=>openStoryViewer(storyIndex+1);
}
$("addStoryBtn").onclick=()=>$("storyModal").classList.remove("hidden");
$("closeStoryModalBtn").onclick=()=>{$("storyPlace").value="";clearStoryMedia();$("storyMediaInput").value="";$("storyModal").classList.add("hidden");};
$("closeStoryViewer").onclick=closeStoryViewer;
$("storyPrevBtn").onclick=()=>openStoryViewer(storyIndex-1);
$("storyNextBtn").onclick=()=>openStoryViewer(storyIndex+1);
$("storyViewer").addEventListener("click",e=>{if(e.target===$("storyViewer"))closeStoryViewer();});
document.addEventListener("keydown",e=>{
  if($("storyViewer")?.classList.contains("hidden"))return;
  if(e.key==="Escape")closeStoryViewer();
  if(e.key==="ArrowLeft")openStoryViewer(storyIndex+1);
  if(e.key==="ArrowRight")openStoryViewer(storyIndex-1);
});
$("storyDeleteBtn").onclick=async()=>{
  const story=storiesList[storyIndex];
  if(!story||story.author!==me?.username)return;
  if(await fbDialog({title:"حذف القصة",message:"هل تريد حذف قصتك نهائيًا؟",confirmText:"حذف"})===null)return;
  try{
    await api("/api/story-delete",{method:"POST",body:JSON.stringify({token,id:story.id})});
    showInAppToast("تم حذف القصة","");
    closeStoryViewer();
    await loadStories();
  }catch(e){alert(e.message);}
};
$("storyMediaInput").onchange=e=>{
  const f=e.target.files?.[0];if(!f)return;
  clearStoryMedia();
  const isVideo=f.type.startsWith("video/");
  if(f.size>(isVideo?15:8)*1024*1024){
    alert(isVideo?"حجم فيديو القصة كبير، اختر فيديو أصغر من 15 ميغابايت":"حجم صورة القصة كبير، اختر صورة أصغر من 8 ميغابايت");
    e.target.value="";return;
  }
  clearStoryMedia();
  storyMediaData=f;
  const preview=$(isVideo?"storyVideoPreview":"storyPreview");
  preview.src=URL.createObjectURL(f);preview.classList.remove("hidden");
};
function clearStoryMedia(){
  for(const id of ["storyVideoPreview","storyPreview"]){
    const el=$(id);if(el.src.startsWith("blob:"))URL.revokeObjectURL(el.src);
    el.removeAttribute("src");el.classList.add("hidden");
  }
  storyMediaData=null;
}
$("publishStoryBtn").onclick=async()=>{
  const place=$("storyPlace").value.trim();
  const text=[$("storyTextInput").value.trim(),place?"📍 "+place:""].filter(Boolean).join("\n");
  if(text.length>500)return alert("النص واسم المكان معًا بحد أقصى 500 حرف");
  if(!text&&!storyMediaData)return alert("اكتب قصة أو أضف صورة أو فيديو");
  const btn=$("publishStoryBtn");btn.disabled=true;
  try{
    const file=storyMediaData,session=token;
    const mediaType=file?(file.type.startsWith("video/")?"video":"image"):"";
    let media="";
    if(file){
      const upload=await fetch("/api/media-upload?kind="+mediaType+"&name="+encodeURIComponent(file.name),{
        method:"POST",headers:{Authorization:"Bearer "+session,"content-type":file.type},body:file
      });
      const result=await upload.json();
      if(!upload.ok||!result.url)throw Error(result.error||"تعذر رفع القصة");
      media=result.url;
    }
    if(session!==token||file!==storyMediaData)return;
    await api("/api/stories",{method:"POST",body:JSON.stringify({token,text,media,mediaType,music:$("storyMusic").value})});
    clearStoryMedia();
    $("storyPlace").value="";$("storyTextInput").value="";$("storyMusic").value="";storyMediaData="";
    $("storyMediaInput").value="";
    $("storyModal").classList.add("hidden");
    $("storyPreview").classList.add("hidden");
    $("storyVideoPreview").classList.add("hidden");
    showInAppToast("تم نشر القصة","");
    await loadStories();
  }catch(e){alert(e.message);}finally{btn.disabled=false;}
};

async function compressProfileImage(file,{maxWidth,maxHeight,maxChars,quality=.86}){
  const dataUrl=await new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onerror=()=>reject(new Error("تعذر قراءة الصورة"));
    reader.onload=()=>resolve(String(reader.result||""));
    reader.readAsDataURL(file);
  });
  const img=await new Promise((resolve,reject)=>{
    const x=new Image();
    x.onload=()=>resolve(x);
    x.onerror=()=>reject(new Error("صيغة الصورة غير مدعومة"));
    x.src=dataUrl;
  });
  let w=img.naturalWidth||img.width,h=img.naturalHeight||img.height;
  const scale=Math.min(1,maxWidth/w,maxHeight/h);
  w=Math.max(1,Math.round(w*scale));
  h=Math.max(1,Math.round(h*scale));
  let q=quality;
  for(let pass=0;pass<10;pass++){
    const canvas=document.createElement("canvas");
    canvas.width=w; canvas.height=h;
    const ctx=canvas.getContext("2d");
    ctx.fillStyle="#111";ctx.fillRect(0,0,w,h);ctx.drawImage(img,0,0,w,h);
    const out=canvas.toDataURL("image/jpeg",q);
    if(out.length<=maxChars)return out;
    q=Math.max(.68,q-.04);
    if(pass>=4){w=Math.max(480,Math.round(w*.88));h=Math.max(270,Math.round(h*.88));}
  }
  const canvas=document.createElement("canvas");canvas.width=w;canvas.height=h;canvas.getContext("2d").drawImage(img,0,0,w,h);
  return canvas.toDataURL("image/jpeg",.68);
}

async function uploadOwnProfileImage(kind,file){
  if(!file)return;
  const isAvatar=kind==="avatar";
  const trigger=isAvatar?$("profileAvatarEditBtn"):$("profileCoverEditBtn");
  try{
    trigger?.classList.add("profile-image-uploading");
    // الصورة الشخصية تُعرض بعرض الشاشة في منشور التحديث، فـ520px
    // كانت تتمدد وتظهر ضبابية؛ 1080px داخل حد الخادم 250k حرف.
    const data=await compressProfileImage(file,isAvatar
      ?{maxWidth:1080,maxHeight:1080,maxChars:240000,quality:.90}
      :{maxWidth:1920,maxHeight:1080,maxChars:480000,quality:.88});
    if(isAvatar){
      $("profileAvatarLarge").src=data;
      if($("homeAvatar"))$("homeAvatar").src=data;
      if($("menuAvatar"))$("menuAvatar").src=data;
    }else{
      const coverImg=$("profileCoverImage");
      if(coverImg){ coverImg.src=data; coverImg.classList.remove("hidden"); }
    }
    // V13.43: استخدم مسارات API المستقرة فقط لأقصى توافق عند النشر.
    // 1) حدّث وسائط الملف الشخصي للمستخدم عبر /api/profile.
    const profilePayload=kind==="avatar"?{token,avatar:data}:{token,cover:data};
    const d=await api("/api/profile",{method:"POST",body:JSON.stringify(profilePayload)});
    me={...me,...d.user};
    renderProfile();
    await renderProfilePage(me.username);

    // 2) انشر منشورًا عاديًا في الموجز عبر المسار الحالي /api/posts.
    const postText=isAvatar?"قام بتحديث صورته الشخصية.":"قام بتحديث صورة الغلاف.";
    const posted=await api("/api/posts",{method:"POST",body:JSON.stringify({token,text:postText,image:data})});

    showPage("homePage");
    await loadPosts();
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const targetId=String(posted?.post?.id||"");
    if(targetId){
      const post=[...document.querySelectorAll("[data-post]")].find(el=>String(el.dataset.post||"")===targetId);
      if(post){
        post.classList.add("notification-target-highlight");
        post.scrollIntoView({behavior:"smooth",block:"center"});
        setTimeout(()=>post.classList.remove("notification-target-highlight"),3600);
      }
    }
    showInAppToast("تم النشر",isAvatar?"تم تحديث الصورة الشخصية ونشرها في الصفحة الرئيسية.":"تم تحديث صورة الغلاف ونشرها في الصفحة الرئيسية.");
  }catch(err){alert(err.message||"تعذر رفع الصورة");}
  finally{trigger?.classList.remove("profile-image-uploading");}
}

if($("profileAvatarEditBtn"))$("profileAvatarEditBtn").onclick=()=>$("profileAvatarInput")?.click();
if($("profileAvatarEditListBtn"))$("profileAvatarEditListBtn").onclick=()=>$("profileAvatarInput")?.click();
if($("profileCoverEditBtn"))$("profileCoverEditBtn").onclick=()=>$("coverInput")?.click();
if($("profileCoverEditListBtn"))$("profileCoverEditListBtn").onclick=()=>$("coverInput")?.click();
if($("profileAvatarLarge"))$("profileAvatarLarge").onclick=()=>{if(viewedProfileUsername===me?.username)$("profileAvatarInput")?.click()};

if($("profileAvatarInput"))$("profileAvatarInput").onchange=async e=>{const f=e.target.files?.[0];e.target.value="";await uploadOwnProfileImage("avatar",f)};
if($("coverInput"))$("coverInput").onchange=async e=>{const f=e.target.files?.[0];e.target.value="";await uploadOwnProfileImage("cover",f)};

$("toggleProfileEditBtn").onclick=()=>$("profileEditArea").classList.toggle("hidden");
$("saveProfileBtn").onclick=async()=>{try{const body={token,bio:$("bioInput").value.trim(),country:$("profileCountryInput").value.trim(),city:$("profileCityInput").value.trim(),education:$("profileEducationInput").value.trim(),work:$("profileWorkInput").value.trim(),accountPrivate:$("privateAccountInput").checked,allowFriendRequests:$("allowFriendRequestsInput").checked};const d=await api('/api/profile',{method:'POST',body:JSON.stringify(body)});me={...me,...d.user};renderProfile();renderProfilePage();$("profileEditArea").classList.add("hidden")}catch(e){alert(e.message)}};

function readFileDataUrl(file){
  return new Promise((resolve,reject)=>{
    const r=new FileReader();
    r.onload=()=>resolve(String(r.result||""));
    r.onerror=()=>reject(new Error("تعذر قراءة الملف"));
    r.readAsDataURL(file);
  });
}

async function compressChatImage(file){
  const original=await readFileDataUrl(file);

  if(file.size<=420000){
    return original;
  }

  const image=await new Promise((resolve,reject)=>{
    const img=new Image();
    img.onload=()=>resolve(img);
    img.onerror=()=>reject(new Error("تعذر فتح الصورة"));
    img.src=original;
  });

  const maxSide=1600;
  let width=image.naturalWidth||image.width;
  let height=image.naturalHeight||image.height;

  const scale=Math.min(1,maxSide/Math.max(width,height));
  width=Math.max(1,Math.round(width*scale));
  height=Math.max(1,Math.round(height*scale));

  const canvas=document.createElement("canvas");
  canvas.width=width;
  canvas.height=height;

  const ctx=canvas.getContext("2d");
  ctx.fillStyle="#fff";
  ctx.fillRect(0,0,width,height);
  ctx.drawImage(image,0,0,width,height);

  let quality=.88;
  let data=canvas.toDataURL("image/jpeg",quality);

  while(data.length>880000 && quality>.68){
    quality-=.04;
    data=canvas.toDataURL("image/jpeg",quality);
  }

  if(data.length>930000){
    const scale2=.78;
    const c2=document.createElement("canvas");
    c2.width=Math.max(1,Math.round(width*scale2));
    c2.height=Math.max(1,Math.round(height*scale2));
    const x2=c2.getContext("2d");
    x2.fillStyle="#fff";
    x2.fillRect(0,0,c2.width,c2.height);
    x2.drawImage(canvas,0,0,c2.width,c2.height);
    data=c2.toDataURL("image/jpeg",.68);
  }

  return data;
}

function updateChatMediaPreview(){
  const box=$("chatMediaPreview");
  if(!box)return;

  if(!pendingChatMedia){
    box.classList.add("hidden");
    $("chatPreviewImage")?.classList.add("hidden");
    return;
  }

  box.classList.remove("hidden");

  const img=$("chatPreviewImage");
  const title=$("chatPreviewTitle");
  const info=$("chatPreviewInfo");

  if(pendingChatMedia.type==="image"){
    img.src=pendingChatMedia.data;
    img.classList.remove("hidden");
    title.textContent="الصورة جاهزة للإرسال";
  }else{
    img.classList.add("hidden");
    title.textContent=pendingChatMedia.type==="audio"?"الصوت جاهز للإرسال":"الملف جاهز للإرسال";
  }

  info.textContent=pendingChatMedia.name||"";
}

function clearPendingChatMedia(){
  pendingChatMedia=null;

  if($("chatImageInput"))$("chatImageInput").value="";
  if($("chatFileInput"))$("chatFileInput").value="";

  $("messageInput").placeholder="اكتب رسالة...";
  updateChatMediaPreview();
}

$("clearChatMediaBtn").onclick=clearPendingChatMedia;

$("chatImageInput").onchange=async e=>{
  const f=e.target.files?.[0];
  if(!f)return;

  try{
    $("chatPreviewTitle").textContent="جاري تجهيز الصورة...";
    $("chatMediaPreview").classList.remove("hidden");

    const data=await compressChatImage(f);

    if(data.length>950000){
      clearPendingChatMedia();
      return alert("الصورة ما زالت كبيرة جدًا. اختر صورة أصغر.");
    }

    pendingChatMedia={data,type:"image",name:f.name};
    $("messageInput").placeholder="يمكنك كتابة تعليق مع الصورة...";
    updateChatMediaPreview();
  }catch(err){
    clearPendingChatMedia();
    alert(err.message||"تعذر تجهيز الصورة");
  }
};

$("chatFileInput").onchange=async e=>{
  const f=e.target.files?.[0];
  if(!f)return;

  if(f.size>650000){
    e.target.value="";
    return alert("حجم الملف كبير. الحد الحالي حوالي 650 كيلوبايت للملفات.");
  }

  try{
    const data=await readFileDataUrl(f);
    pendingChatMedia={
      data,
      type:f.type.startsWith("audio/")?"audio":"file",
      name:f.name
    };
    $("messageInput").placeholder=`مرفق جاهز: ${f.name}`;
    updateChatMediaPreview();
  }catch(err){
    clearPendingChatMedia();
    alert(err.message||"تعذر قراءة الملف");
  }
};

$("recordVoiceBtn").onclick=async()=>{
  if(mediaRecorder?.state==="recording"){
    mediaRecorder.stop();
    setVoiceRecordButton(false);
    return;
  }

  try{
    const s=await navigator.mediaDevices.getUserMedia({audio:true});
    mediaRecorder=new MediaRecorder(s);
    voiceChunks=[];

    mediaRecorder.ondataavailable=e=>{
      if(e.data.size)voiceChunks.push(e.data);
    };

    mediaRecorder.onstop=()=>{
      setVoiceRecordButton(false);
      const b=new Blob(voiceChunks,{type:"audio/webm"});
      const r=new FileReader();

      r.onload=()=>{
        pendingChatMedia={
          data:String(r.result||""),
          type:"audio",
          name:"رسالة صوتية"
        };
        $("messageInput").placeholder="رسالة صوتية جاهزة";
        updateChatMediaPreview();
      };

      r.readAsDataURL(b);
      s.getTracks().forEach(t=>t.stop());
    };

    mediaRecorder.start();
    setVoiceRecordButton(true);
  }catch(e){
    setVoiceRecordButton(false);
    alert("تعذر تشغيل الميكروفون");
  }
};
$("messageInput").addEventListener('input',()=>{if(!selectedUser)return;send({type:'typing',to:selectedUser,active:true});clearTimeout(typingTimer);typingTimer=setTimeout(()=>send({type:'typing',to:selectedUser,active:false}),900)});


let searchType="all",searchSerial=0;
function setSearchType(type){
  searchType=["all","posts","people","videos","photos"].includes(type)?type:"all";
  document.querySelectorAll("[data-search-type]").forEach(btn=>{
    const active=btn.dataset.searchType===searchType;
    btn.classList.toggle("active",active);
    btn.setAttribute("aria-pressed",String(active));
  });
}
function resetExploreSearch(){
  const input=$("exploreSearchInput");
  if(input)input.value="";
  setSearchType("all");
  if($("exploreFeed"))$("exploreFeed").innerHTML='<div class="empty-card">اكتب كلمة في البحث لعرض النتائج.</div>';
}
function searchPeopleHtml(people){
  if(!people.length)return "";
  return `<h3 class="atta-search-heading">الأشخاص</h3><div class="atta-search-people">`+
    people.map(u=>`
      <div class="user-search-card">
        <img src="${safeMediaSrc(u.avatar||avatarFallback(u.fullName||u.displayName||u.username))}" class="avatar" alt="">
        <div>
          <strong>${esc(u.fullName||u.displayName||u.username)}</strong>
          <small dir="ltr">@${esc(u.username)}</small>
        </div>
        <div class="user-search-actions">
          ${u.username!==me?.username&&u.allowFriendRequests!==false&&u.friendState==="none"?`<button class="gold-mini" data-search-friend="${esc(u.username)}">إضافة صديق</button>`:""}
          <button class="dark-mini" data-open-profile="${esc(u.username)}">الملف</button>
          ${u.friendState==="friends"?`<button class="dark-mini" data-message-user="${esc(u.username)}">رسالة</button>`:""}
        </div>
      </div>`).join("")+"</div>";
}
function featurePostCardHtml(post,{collectionSelect=false}={}){
  const author=post.authorInfo?.username||post.author;
  const collectionOptions=collectionSelect?`
    <label class="atta-collection-assign">المجموعة
      <select data-collection-assign="${esc(post.id)}" aria-label="نقل المنشور إلى مجموعة">
        <option value="">بدون مجموعة</option>
        ${savedCollections.map(c=>`<option value="${esc(c.id)}"${String(post.collectionId||"")===String(c.id)?" selected":""}>${esc(c.name)}</option>`).join("")}
      </select>
    </label>`:"";
  return `<article class="saved-page-card atta-feature-post-card">
    <div class="saved-post-top"><div class="saved-page-author"><button type="button" class="mention-link" dir="ltr" data-mention-profile="${esc(author)}">@${esc(author)}</button> ${pinnedBadge(post)} ${editedBadge(post)}</div>${postMenuHtml(post)}</div>
    ${post.text?`<p>${mentionHtml(youtubePostInfo(post.text).text)}</p>`:""}
    ${renderPoll(post)}
    ${post.sharedPost?renderPoll(post.sharedPost):""}
    ${youtubePostFrame(post)}
    ${post.image&&!post.video&&!youtubePostInfo(post.text).id?`<img src="${safeMediaSrc(post.image)}" data-open-post-media="${esc(post.id)}" data-media-kind="image" loading="lazy" alt="صورة المنشور">`:""}
    ${post.video?`<button class="post-video-preview" data-open-post-media="${esc(post.id)}" data-media-kind="video" aria-label="فتح الفيديو"><video muted loop playsinline preload="metadata" ${post.image?`poster="${safeMediaSrc(post.image)}"`:""} src="${safeMediaSrc(post.video)}"></video><span class="post-video-play">${uiIcon("play")}</span></button>`:""}
    ${collectionOptions}
  </article>`;
}
function bindSearchPeopleActions(scope){
  bindProfileLinks();
  scope.querySelectorAll("[data-search-friend]").forEach(btn=>{
    btn.onclick=async()=>{
      try{
        await api("/api/friend-request",{method:"POST",body:JSON.stringify({token,username:btn.dataset.searchFriend})});
        btn.textContent="تم إرسال الطلب";btn.disabled=true;
      }catch(e){alert(e.message);}
    };
  });
  scope.querySelectorAll("[data-message-user]").forEach(btn=>{
    btn.onclick=()=>{
      const username=btn.dataset.messageUser;
      const friend=chatFriends.find(u=>u.username===username);
      if(!friend)return alert("يجب أن يكون المستخدم ضمن أصدقائك لبدء محادثة.");
      showPage("messagesPage");openDirectChat(username,friend);
    };
  });
}
async function loadExplore(query=null){
  const q=String(query ?? $("exploreSearchInput")?.value ?? "").trim();
  const feed=$("exploreFeed");
  if(!feed)return;
  if(!q){
    feed.innerHTML='<div class="empty-card">اكتب كلمة في البحث لعرض النتائج.</div>';
    return;
  }
  const serial=++searchSerial;
  feed.innerHTML='<div class="empty-card atta-loading" role="status">جارٍ البحث...</div>';
  try{
    const d=await api(`/api/search-advanced?token=${encodeURIComponent(token)}&q=${encodeURIComponent(q)}&type=${encodeURIComponent(searchType)}`);
    if(serial!==searchSerial)return;
    const people=d.people||[],posts=d.posts||[];
    const emptyText={all:"لا توجد نتائج مطابقة للبحث",posts:"لا توجد منشورات مطابقة",people:"لا يوجد أشخاص مطابقون",videos:"لا توجد فيديوهات مطابقة",photos:"لا توجد صور مطابقة"}[searchType];
    if(!people.length&&!posts.length){
      feed.innerHTML=`<div class="empty-card">${emptyText} عن «${esc(q)}».</div>`;
      return;
    }
    feed.innerHTML=searchPeopleHtml(people)+
      (posts.length?`<h3 class="atta-search-heading">${searchType==="videos"?"الفيديوهات":searchType==="photos"?"الصور":"المنشورات"}</h3><div class="atta-search-posts">${posts.map(p=>featurePostCardHtml(p)).join("")}</div>`:"");
    bindSearchPeopleActions(feed);
    bindPostMedia(posts,feed);
  }catch(e){
    if(serial!==searchSerial)return;
    feed.innerHTML=`<div class="empty-card" role="alert">${esc(e.message)} <button type="button" class="native-button" id="retrySearchBtn">إعادة المحاولة</button></div>`;
    $("retrySearchBtn").onclick=()=>loadExplore(q);
  }
}

let savedCollections=[],savedPostsCache=[],savedCollectionFilter="all";
function normalizeCollections(list){
  return (Array.isArray(list)?list:[])
    .filter(c=>c&&(c.id!==undefined&&c.id!==null))
    .map(c=>({id:String(c.id),name:String(c.name||c.title||"مجموعة")}));
}
async function fetchSavedCollections(){
  const d=await api(`/api/saved-collections?token=${encodeURIComponent(token)}`);
  savedCollections=normalizeCollections(d.collections||d.items||[]);
  return savedCollections;
}
async function loadSavedPosts(){
  const list=$("savedPostsList");
  if(!list)return;
  list.innerHTML='<div class="empty-card atta-loading" role="status">جارٍ تحميل المحفوظات...</div>';
  try{
    const d=await api(`/api/saved-posts?token=${encodeURIComponent(token)}`);
    const posts=d.posts||[];
    savedCollections=normalizeCollections(d.collections||savedCollections);
    list.innerHTML=posts.length?posts.map(p=>featurePostCardHtml(p,{collectionSelect:true})).join("")
      :'<div class="empty-card">لا توجد منشورات محفوظة</div>';
    bindPostMedia(posts,list);
    bindCollectionAssigns(list);
  }catch(e){list.innerHTML=`<div class="empty-card" role="alert">${esc(e.message)}</div>`;}
}

$("loadSavedBtn").onclick=loadSavedPosts;



async function loadDesktopSuggestions(){
  const targets=[$("suggestionsList"),$("mobileSuggestionsList"),$("friendsSuggestionsList")].filter(Boolean);
  if(!targets.length || !token)return;
  try{
    const d=await api(`/api/users?token=${encodeURIComponent(token)}&q=&suggest=1`);
    const users=(d.users||[]).filter(u=>u.username!==me?.username && u.allowFriendRequests!==false && (!u.friendState || u.friendState==="none")).slice(0,6);

    const html=users.length?users.map(u=>{
      const avatar=u.avatar||avatarFallback(u.fullName||u.displayName||u.username);
      return `<div class="reference-suggestion-row">
        <button class="reference-suggestion-user" data-open-profile="${esc(u.username)}">
          <img src="${safeMediaSrc(avatar)}" alt="">
          <span><strong>${esc(u.fullName||u.displayName||u.username)}</strong><small>@${esc(u.username)}${u.mutual?" · "+Number(u.mutual)+" مشترك":""}</small></span>
        </button>
        <button class="reference-friend-btn" data-side-friend="${esc(u.username)}">إضافة صديق</button>
      </div>`;
    }).join(""):`<div class="reference-side-empty">لا توجد اقتراحات الآن</div>`;

    targets.forEach(el=>el.innerHTML=html);
    bindProfileLinks();

    document.querySelectorAll("[data-side-friend]").forEach(btn=>{
      btn.onclick=async()=>{
        try{
          const username=btn.dataset.sideFriend;
          await api("/api/friend-request",{method:"POST",body:JSON.stringify({token,username})});
          document.querySelectorAll(`[data-side-friend="${CSS.escape(username)}"]`).forEach(b=>{
            b.textContent="تم الإرسال";
            b.disabled=true;
          });
          setTimeout(()=>loadDesktopSuggestions().catch(()=>{}),250);
        }catch(e){alert(e.message)}
      };
    });
  }catch(e){
    targets.forEach(el=>el.innerHTML='<div class="reference-side-empty">تعذر تحميل الاقتراحات</div>');
  }
}

function renderSavedCollectionFilters(){
  const wrap=$("savedCollectionFilters");
  if(!wrap)return;
  const chip=(value,label)=>`<button type="button" class="atta-collection-chip${savedCollectionFilter===value?" active":""}" data-collection-filter="${esc(value)}" aria-pressed="${savedCollectionFilter===value}">${esc(label)}</button>`;
  wrap.innerHTML=chip("all","الكل")+chip("none","بدون مجموعة")+
    savedCollections.map(c=>`<span class="atta-collection-chip-wrap">${chip(c.id,c.name)}<button type="button" class="atta-collection-delete" data-collection-delete="${esc(c.id)}" aria-label="حذف مجموعة ${esc(c.name)}" title="حذف المجموعة">×</button></span>`).join("");
  wrap.querySelectorAll("[data-collection-filter]").forEach(btn=>{
    btn.onclick=()=>{savedCollectionFilter=btn.dataset.collectionFilter;renderSavedCollectionFilters();renderSavedPostsPageList();};
  });
  wrap.querySelectorAll("[data-collection-delete]").forEach(btn=>{
    btn.onclick=async()=>{
      const collection=savedCollections.find(c=>c.id===btn.dataset.collectionDelete);
      if(await fbDialog({title:"حذف المجموعة",message:`هل تريد حذف مجموعة «${collection?.name||""}»؟ ستبقى المنشورات محفوظة بدون مجموعة.`,confirmText:"حذف"})===null)return;
      try{
        await api("/api/saved-collections-delete",{method:"POST",body:JSON.stringify({token,id:btn.dataset.collectionDelete})});
        if(savedCollectionFilter===btn.dataset.collectionDelete)savedCollectionFilter="all";
        showInAppToast("تم حذف المجموعة","");
        await loadSavedPostsPage();
      }catch(e){alert(e.message);}
    };
  });
}
function renderSavedPostsPageList(){
  const list=$("savedPostsPageList");
  if(!list)return;
  const posts=savedPostsCache.filter(p=>
    savedCollectionFilter==="all"||
    (savedCollectionFilter==="none"?!p.collectionId:String(p.collectionId)===savedCollectionFilter));
  list.innerHTML=posts.length?posts.map(p=>featurePostCardHtml(p,{collectionSelect:true})).join("")
    :`<div class="empty-card">${savedPostsCache.length?"لا توجد منشورات في هذه المجموعة":"لا توجد منشورات محفوظة"}</div>`;
  bindPostMedia(posts,list);
  bindCollectionAssigns(list);
}
function bindCollectionAssigns(scope){
  scope.querySelectorAll("[data-collection-assign]").forEach(select=>{
    select.onchange=async()=>{
      const postId=select.dataset.collectionAssign;
      const collectionId=select.value||null;
      select.disabled=true;
      try{
        await api("/api/saved-collections-assign",{method:"POST",body:JSON.stringify({token,postId,collectionId})});
        const cached=savedPostsCache.find(p=>String(p.id)===String(postId));
        if(cached)cached.collectionId=collectionId;
        showInAppToast(collectionId?"تم نقل المنشور إلى المجموعة":"أُخرج المنشور من المجموعة","");
        if($("savedPage")?.classList.contains("active-page"))renderSavedPostsPageList();
      }catch(e){alert(e.message);await loadSavedPostsPage();}
      finally{select.disabled=false;}
    };
  });
}
async function loadSavedPostsPage(){
  const list=$("savedPostsPageList");
  if(!list)return;
  list.innerHTML='<div class="empty-card atta-loading" role="status">جارٍ تحميل المحفوظات...</div>';
  try{
    const d=await api(`/api/saved-posts?token=${encodeURIComponent(token)}`);
    savedPostsCache=d.posts||[];
    if(Array.isArray(d.collections))savedCollections=normalizeCollections(d.collections);
    else await fetchSavedCollections().catch(()=>{});
    if(savedCollectionFilter!=="all"&&savedCollectionFilter!=="none"&&
       !savedCollections.some(c=>c.id===savedCollectionFilter))savedCollectionFilter="all";
    renderSavedCollectionFilters();
    renderSavedPostsPageList();
  }catch(e){
    list.innerHTML=`<div class="empty-card" role="alert">${esc(e.message)} <button type="button" class="native-button" id="retrySavedBtn">إعادة المحاولة</button></div>`;
    $("retrySavedBtn").onclick=loadSavedPostsPage;
  }
}
if($("refreshSavedPageBtn"))$("refreshSavedPageBtn").onclick=loadSavedPostsPage;
if($("createCollectionBtn")){
  const createCollection=async()=>{
    const input=$("newCollectionInput"),name=input.value.trim();
    if(!name){input.focus();return;}
    $("createCollectionBtn").disabled=true;
    try{
      await api("/api/saved-collections",{method:"POST",body:JSON.stringify({token,name})});
      input.value="";
      showInAppToast("تم إنشاء المجموعة",name);
      await loadSavedPostsPage();
    }catch(e){alert(e.message);}
    finally{$("createCollectionBtn").disabled=false;}
  };
  $("createCollectionBtn").onclick=createCollection;
  $("newCollectionInput").addEventListener("keydown",e=>{if(e.key==="Enter")createCollection();});
}


let authMode="login";
// AL-ATTA v1.0.14: استخدم أعياد الميلاد من التقويم الفعلي، لا عمرًا مكتوبًا يدويًا.
function attaCalendarLimit(offsetYears){
  const now=new Date();
  const d=new Date(now.getFullYear()+offsetYears,now.getMonth(),now.getDate());
  const p=n=>String(n).padStart(2,"0");
  return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`;
}
// استخدم قوائم اختيار عادية بدل أجزاء إدخال تاريخ أصلية تختلف حسب لغة الموقع في PWA.
function setupBirthDateFields(input){
  if(!input || input.attaReadBirthDate)return;
  const initial=input.value,minimum=attaCalendarLimit(-120),maximum=attaCalendarLimit(-13);
  const group=document.createElement("div");
  group.className="atta-birth-date";group.setAttribute("role","group");group.setAttribute("aria-label","تاريخ الميلاد");
  const makeSelect=(part,label)=>{
    const field=document.createElement("select");field.dataset.birthPart=part;field.required=true;
    field.setAttribute("aria-label",label);field.add(new Option(label,""));group.append(field);return field;
  };
  const day=makeSelect("day","اليوم"),month=makeSelect("month","الشهر"),year=makeSelect("year","السنة");
  const pad=n=>String(n).padStart(2,"0");
  const months=["يناير","فبراير","مارس","أبريل","مايو","يونيو","يوليو","أغسطس","سبتمبر","أكتوبر","نوفمبر","ديسمبر"];
  months.forEach((name,index)=>month.add(new Option(`${index+1} - ${name}`,pad(index+1))));
  for(let y=Number(maximum.slice(0,4));y>=Number(minimum.slice(0,4));y--)year.add(new Option(String(y),String(y)));
  function sync(){
    const chosen=day.value,count=month.value?new Date(Number(year.value)||2000,Number(month.value),0).getDate():31;
    day.length=1;for(let d=1;d<=count;d++)day.add(new Option(String(d),pad(d)));
    day.value=Number(chosen)<=count?chosen:"";
    input.value=year.value&&month.value&&day.value?`${year.value}-${month.value}-${day.value}`:"";
    year.setCustomValidity(input.value && (input.value<minimum || input.value>maximum)?"العمر المسموح من 13 إلى 120 سنة":"");
  }
  input.type="hidden";input.required=false;input.style.display="none";
  input.insertAdjacentElement("afterend",group);
  const label=input.previousElementSibling;
  if(label?.tagName==="LABEL" && label.htmlFor===input.id){day.id=input.id+"Day";label.htmlFor=day.id;}
  if(/^\d{4}-\d{2}-\d{2}$/.test(initial)){
    const [y,m,d]=initial.split("-");year.value=y;month.value=m;sync();day.value=d;
  }
  sync();for(const field of [day,month,year])field.addEventListener("change",sync);
  input.attaReadBirthDate=()=>{
    sync();
    for(const field of [day,month,year])if(!field.reportValidity())throw Error(field.validationMessage||"اختر تاريخ ميلاد صحيحًا");
    return input.value;
  };
}
function readBirthDate(input){return input.attaReadBirthDate();}
setupBirthDateFields(document.getElementById("ageInput"));

let pendingVerificationId="";
// تلميح تسجيل الدخول أو التسجيل AL-ATTA v1.0.10
function refreshLoginIdentifierHint(){
  const field=document.getElementById("usernameInput");
  if(field)field.placeholder=authMode==="register" ? "اختر اسم مستخدم لحسابك" : "الهاتف أو البريد أو اسم المستخدم";
}
["loginTab","registerTab","attaRegisterShortcut"].forEach(id=>document.getElementById(id)?.addEventListener("click",refreshLoginIdentifierHint));
let verificationCountdownTimer=null;



function setVerificationCountdown(seconds=600){
  clearInterval(verificationCountdownTimer);

  let remaining=Math.max(0,Number(seconds)||0);

  const paint=()=>{
    const mins=Math.floor(remaining/60);
    const secs=String(remaining%60).padStart(2,"0");
    if($("verificationExpiryText")){
      $("verificationExpiryText").textContent=
        remaining>0
          ? `الكود صالح لمدة ${mins}:${secs}`
          : "انتهت صلاحية الكود. اطلب إعادة الإرسال.";
    }
    remaining=Math.max(0,remaining-1);
  };

  paint();
  verificationCountdownTimer=setInterval(paint,1000);
}

function showVerificationStep(data){
  pendingVerificationId=String(data?.verificationId||pendingVerificationId||"");
  authMode="verify";

  $("authMainFields").classList.add("hidden");
  $("registerFields").classList.add("hidden");
  $("confirmPasswordInput").classList.add("hidden");
  $("verificationFields").classList.remove("hidden");
  $("authBtn").textContent="تأكيد الكود وإنشاء الحساب";

  if($("verificationDeliveryText")){
    $("verificationDeliveryText").textContent=
      `أرسلنا كود التأكيد إلى ${data?.delivery||"بريدك الإلكتروني"}`;
  }

  $("verificationCodeInput").value="";
  $("verificationCodeInput").focus();
  $("loginTab").disabled=true;
  $("registerTab").disabled=true;
  if($("attaRegisterShortcut"))$("attaRegisterShortcut").classList.add("hidden");

  setVerificationCountdown(data?.expiresIn||600);
}

function exitVerificationStep(){
  clearInterval(verificationCountdownTimer);
  pendingVerificationId="";
  authMode="register";

  $("authMainFields").classList.remove("hidden");
  $("registerFields").classList.remove("hidden");
  $("confirmPasswordInput").classList.remove("hidden");
  $("verificationFields").classList.add("hidden");
  $("authBtn").textContent="إرسال كود التأكيد";
  $("loginTab").disabled=false;
  $("registerTab").disabled=false;
  $("registerTab").classList.add("active");
  $("loginTab").classList.remove("active");
  $("authMsg").textContent="";
}

if($("attaRegisterShortcut")){
  $("attaRegisterShortcut").onclick=()=>{
    authMode="register";
    $("registerFields").classList.remove("hidden");
    $("confirmPasswordInput").classList.remove("hidden");
    $("authBtn").textContent="إرسال كود التأكيد";
  if($("attaRegisterShortcut"))$("attaRegisterShortcut").classList.add("hidden");
    $("attaRegisterShortcut").classList.add("hidden");
  };
}

$("loginTab").onclick=()=>{
  clearInterval(verificationCountdownTimer);
  pendingVerificationId="";
  authMode="login";
  $("authMainFields").classList.remove("hidden");
  $("verificationFields").classList.add("hidden");
  $("loginTab").classList.add("active");
  $("registerTab").classList.remove("active");
  $("registerFields").classList.add("hidden");
  $("confirmPasswordInput").classList.add("hidden");
  $("authBtn").textContent="تسجيل الدخول";
  if($("attaRegisterShortcut"))$("attaRegisterShortcut").classList.remove("hidden");
};

$("registerTab").onclick=()=>{
  clearInterval(verificationCountdownTimer);
  pendingVerificationId="";
  authMode="register";
  $("authMainFields").classList.remove("hidden");
  $("verificationFields").classList.add("hidden");
  $("registerTab").classList.add("active");
  $("loginTab").classList.remove("active");
  $("registerFields").classList.remove("hidden");
  $("confirmPasswordInput").classList.remove("hidden");
  $("authBtn").textContent="إرسال كود التأكيد";
};

$("authBtn").onclick=async()=>{
  ensureCallAudio();

  try{
    $("authMsg").textContent="";

    if(authMode==="verify"){
      const code=$("verificationCodeInput").value.trim().replace(/\D/g,"");

      if(!/^\d{6}$/.test(code)){
        throw new Error("اكتب كود التأكيد المكون من 6 أرقام");
      }

      $("authBtn").disabled=true;
      $("authBtn").textContent="جاري التأكيد...";

      const d=await api("/api/register-verify",{
        method:"POST",
        body:JSON.stringify({
          verificationId:pendingVerificationId,
          code
        })
      });

      clearInterval(verificationCountdownTimer);
      pendingVerificationId="";
      $("authBtn").disabled=false;
      $("authBtn").textContent="تم إنشاء الحساب";

      await startAuthenticatedApp(d.token,d.user);
      return;
    }

    const body={
      username:$("usernameInput").value.trim(),
      password:$("passwordInput").value
    };

    if(authMode==="register"){
      if(!$("registerPrivacyAgreement")?.checked || !$("registerTermsAgreement")?.checked)throw new Error("اقرأ شروط الاستخدام وسياسة الخصوصية ووافق عليهما قبل إنشاء الحساب");
      const gender=$("genderInput").value;
      const hidden=$("hiddenAccountInput").value;
      if(!["male","female"].includes(gender))throw new Error("اختيار النوع (ذكر أو أنثى) إجباري");
      if(gender==="female" && !["true","false"].includes(hidden))throw new Error("اختاري هل تريدين إخفاء الحساب أم لا");
      body.accountHidden=gender==="female" && hidden==="true";
      body.fullName=$("fullNameInput").value.trim();
      body.birthDate=readBirthDate($("ageInput"));
      body.phone=$("phoneInput").value.trim();
      body.email=$("emailInput").value.trim();
      body.gender=$("genderInput").value;
      body.country=$("countryInput").value.trim();
      body.confirmPassword=$("confirmPasswordInput").value;
      body.legalAccepted=true;
      body.legalVersion="2026-10-20";

      $("authBtn").disabled=true;
      $("authBtn").textContent="جاري إرسال الكود...";

      const d=await api("/api/register-request",{
        method:"POST",
        body:JSON.stringify(body)
      });

      $("authBtn").disabled=false;
      showVerificationStep(d);
      return;
    }

    $("authBtn").disabled=true;
    $("authBtn").textContent="جاري تسجيل الدخول...";

    const d=await api("/api/login",{
      method:"POST",
      body:JSON.stringify(body)
    });

    $("authBtn").disabled=false;
    $("authBtn").textContent="تسجيل الدخول";
    await completeLogin(d);
  }catch(e){
    $("authBtn").disabled=false;

    if(authMode==="verify"){
      $("authBtn").textContent="تأكيد الكود وإنشاء الحساب";
    }else if(authMode==="register"){
      $("authBtn").textContent="إرسال كود التأكيد";
    }else{
      $("authBtn").textContent="تسجيل الدخول";
    }

    if(authMode==="login" && String(e.message||"").includes("EMAIL_NOT_REGISTERED") && body?.username?.includes("@")){
      $("authMsg").innerHTML="";
      const msg=document.createElement("p");
      msg.textContent="هذا البريد غير مسجّل في AL-ATTA. هل تريد إنشاء حساب جديد؟";
      const signup=document.createElement("button");
      signup.type="button";signup.className="atta-create-button";
      signup.textContent="إنشاء حساب بهذا البريد";
      signup.onclick=()=>{
        const email=body.username;
        $("registerTab").click();
        $("emailInput").value=email;
        $("authMsg").textContent="";
      };
      $("authMsg").append(msg,signup);
    } else $("authMsg").textContent=e.message;
  }
};

$("verificationCodeInput").addEventListener("input",e=>{
  e.target.value=e.target.value.replace(/\D/g,"").slice(0,6);
  if(e.target.value.length===6){
    $("authMsg").textContent="";
  }
});

$("verificationCodeInput").addEventListener("keydown",e=>{
  if(e.key==="Enter")$("authBtn").click();
});

$("cancelVerificationBtn").onclick=exitVerificationStep;

$("resendVerificationBtn").onclick=async()=>{
  if(!pendingVerificationId)return;

  try{
    $("authMsg").textContent="";
    $("resendVerificationBtn").disabled=true;
    $("resendVerificationBtn").textContent="جاري الإرسال...";

    const d=await api("/api/register-resend",{
      method:"POST",
      body:JSON.stringify({verificationId:pendingVerificationId})
    });

    if($("verificationDeliveryText")){
      $("verificationDeliveryText").textContent=
        `أرسلنا كودًا جديدًا إلى ${d.delivery||"بريدك الإلكتروني"}`;
    }

    $("verificationCodeInput").value="";
    $("verificationCodeInput").focus();
    setVerificationCountdown(d.expiresIn||600);
    $("authMsg").textContent="تم إرسال كود جديد.";
  }catch(e){
    $("authMsg").textContent=e.message;
  }finally{
    $("resendVerificationBtn").disabled=false;
    $("resendVerificationBtn").textContent="إعادة إرسال الكود";
  }
};

$("avatarInput").onchange=async e=>{
  const f=e.target.files?.[0];
  e.target.value="";
  await uploadOwnProfileImage("avatar",f);
};

$("newGroupBtn").onclick=async()=>{
  const groupVals=await fbDialog({title:"إنشاء مجموعة",confirmText:"إنشاء",fields:[{label:"اسم المجموعة",placeholder:"اكتب اسم المجموعة..."},{label:"أسماء المستخدمين مفصولة بفاصلة",placeholder:"مثال: ahmed, sara"}]});
  if(!groupVals||!groupVals[0])return;
  const name=groupVals[0];
  const members=(groupVals[1]||"").split(",").map(x=>x.trim()).filter(Boolean);

  try{
    await api("/api/groups",{
      method:"POST",
      body:JSON.stringify({token,name,members})
    });
    await loadGroups();
  }catch(e){
    alert(e.message);
  }
};

document.querySelectorAll(".side-tab").forEach(btn=>{
  btn.onclick=()=>{
    document.querySelectorAll(".side-tab").forEach(x=>x.classList.remove("active"));
    btn.classList.add("active");

    ["users","groups","calls"].forEach(t=>{
      $(t+"Panel").classList.toggle("hidden",btn.dataset.tab!==t);
    });

    if(btn.dataset.tab==="groups")loadGroups();
    if(btn.dataset.tab==="calls")loadCalls();
  };
});

let flushing=false;
const outboxKey=()=>"atta-pending:"+me?.username;
function pendingTexts(){
  try{return JSON.parse(sessionStorage.getItem(outboxKey())||"[]");}catch{return [];}
}
function showQueue(){
  const n=pendingTexts().length;
  $("outboxStatus").hidden=!n;
  $("outboxStatus").textContent="رسائل معلقة في هذا التبويب: "+n+" · إعادة المحاولة";
}
async function flushTexts(){
  if(!token||!me||flushing||!navigator.onLine)return;
  const account=token,key=outboxKey();flushing=true;
  try{
    for(const entry of pendingTexts()){
      if(token!==account)break;
      await api("/api/message-send",{method:"POST",body:JSON.stringify({...entry,token:account})});
      if(token!==account)break;
      sessionStorage.setItem(key,JSON.stringify(pendingTexts().filter(x=>x.clientId!==entry.clientId)));
      if(chatVisible(entry.to))await loadConversation(entry.to);
    }
  }catch(e){showInAppToast("رسائل معلقة",e.message);}
  finally{flushing=false;showQueue();}
}
window.addEventListener("online",flushTexts);
$("outboxStatus").onclick=flushTexts;
let sendingChatMessage=false;
$("sendBtn").onclick=async()=>{
  if(sendingChatMessage)return;
  const text=$("messageInput").value.trim();
  if(!text&&!pendingChatMedia)return;
  const destination=selectedUser,sessionAtSend=token,clientId=crypto.randomUUID();
  sendingChatMessage=true;
  $("sendBtn").disabled=true;

  if(selectedGroup){
    if(ws?.readyState!==WebSocket.OPEN){
      sendingChatMessage=false;$("sendBtn").disabled=false;return alert("المجموعات تحتاج اتصالًا مباشرًا الآن.");
    }
    send({type:"group-chat",groupId:selectedGroup.id,text});
  }else if(selectedUser){
    try{
      const d=await api("/api/message-send",{
        method:"POST",
        body:JSON.stringify({
          token,
          clientId,
          to:selectedUser,
          text,
          media:pendingChatMedia?.data||"",
          mediaType:pendingChatMedia?.type||"text"
        })
      });

      if(sessionAtSend!==token||destination!==selectedUser||selectedGroup){
        sendingChatMessage=false;$("sendBtn").disabled=false;return;
      }
      if(d.message){
        const exists=d.message.id && document.querySelector(`[data-message-id="${d.message.id}"]`);
        if(!exists)addRichMessage(d.message);
        lastConversationSignature="";
        scheduleInboxRefresh();
      }
    }catch(e){
      sendingChatMessage=false;$("sendBtn").disabled=false;
      if(!e.status&&text&&!pendingChatMedia&&token===sessionAtSend&&selectedUser===destination&&text.length<=6000){
        const entries=pendingTexts();
        if(entries.length<40){
          try{
            entries.push({to:destination,clientId,text,mediaType:"text"});
            sessionStorage.setItem(outboxKey(),JSON.stringify(entries));showQueue();
            if($("messageInput").value.trim()===text)$("messageInput").value="";
            showInAppToast("الرسالة معلّقة","سيُعاد إرسالها عند عودة الاتصال ما دام التبويب مفتوحًا");
            setTimeout(flushTexts,10000);return;
          }catch{}
        }
      }
      return alert(e.message||"تعذر إرسال الرسالة");
    }
  }else{
    sendingChatMessage=false;$("sendBtn").disabled=false;return alert("اختر صديقًا أو مجموعة");
  }

  $("messageInput").value="";
  clearPendingChatMedia();
  sendingChatMessage=false;
  $("sendBtn").disabled=false;
};

$("messageInput").onkeydown=e=>{
  if(e.key==="Enter")$("sendBtn").click();
};


if($("mobileBackContactsBtn")){
  $("mobileBackContactsBtn").onclick=()=>{
    resetMessagesInbox();
    loadChatContacts();
  };
}

if($("composerAudioCallBtn")){
  $("composerAudioCallBtn").onclick=()=>{
    ensureCallAudio();
    requestCall("audio");
  };
}

if($("composerVideoCallBtn")){
  $("composerVideoCallBtn").onclick=()=>{
    ensureCallAudio();
    requestCall("video");
  };
}

$("audioCallBtn").onclick=()=>{ensureCallAudio();requestCall("audio")};
$("videoCallBtn").onclick=()=>{ensureCallAudio();requestCall("video")};

$("acceptCallBtn").onclick=async()=>{
  if(callState!=="incoming" || !incomingFrom)return;

  stopCallSounds();
  $("incomingModal").classList.add("hidden");

  const peer=incomingFrom;
  const callId=activeCallId;
  selectedUser=peer;

  setCallState("connecting",peer,callId);
  showCallOverlay(peer,"جاري تجهيز الكاميرا والمايك...");

  try{
    await getMedia(currentCallType);
    await ensurePeer();

    await sendCallSignal({
      type:"call-accept",
      to:peer,
      callId,
      callType:currentCallType
    });

    $("callPeerState").textContent="تم الرد — جاري توصيل الوسائط...";
  }catch(err){
    await sendCallSignal({
      type:"call-reject",
      to:peer,
      callId,
      callType:currentCallType,
      reason:"media-unavailable"
    }).catch(()=>{});

    await teardownPeer(true);
    hideCallOverlay(false);
    resetCallState();
  }
};

$("rejectCallBtn").onclick=async()=>{
  if(callState!=="incoming" || !incomingFrom)return;

  const peer=incomingFrom;
  const callId=activeCallId;

  stopCallSounds();

  await sendCallSignal({
    type:"call-reject",
    to:peer,
    callId,
    callType:currentCallType
  }).catch(()=>{});

  $("incomingModal").classList.add("hidden");
  await teardownPeer(true);
  hideCallOverlay(false);
  resetCallState();
};

$("hangupBtn").onclick=async()=>{
  stopCallSounds();
  await hangup(true);
  hideCallOverlay(false);
};

$("muteBtn").onclick=()=>{
  const tracks=localStream?.getAudioTracks()||[];
  tracks.forEach(t=>t.enabled=!t.enabled);
  const muted=tracks[0]?.enabled===false;
  setRoundCallButton("muteBtn",muted?"mic-off":"mic","الميكروفون");
  $("muteBtn").setAttribute("aria-pressed",String(muted));
  $("muteBtn").classList.toggle("is-off",muted);
};

$("cameraBtn").onclick=async()=>{
  // المكالمة الصوتية لا تفتح الكاميرا تلقائيًا. تشغيلها يدويًا يحولها لفيديو.
  let tracks=localStream?.getVideoTracks()||[];
  if(!tracks.length){
    try{
      const cam=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"user"},width:{ideal:1280,max:1280},height:{ideal:720,max:720},frameRate:{ideal:24,max:30}},audio:false});
      const track=cam.getVideoTracks()[0];
      if(!track)return;
      localStream.addTrack(track);
      if(videoSender) await videoSender.replaceTrack(track);
      else if(pc){ videoSender=pc.addTrack(track,localStream); }
      currentCallType="video";
      $("callOverlay")?.classList.remove("audio-only-call");
      $("localVideo")?.closest(".local-pip")?.classList.remove("hidden");
      $("localVideo").srcObject=localStream;
      await $("localVideo").play().catch(()=>{});
      tracks=[track];
    }catch(err){ console.warn("Camera start failed",err); return; }
  }else{
    tracks.forEach(t=>t.enabled=!t.enabled);
  }
  const off=tracks[0]?.enabled===false;
  setRoundCallButton("cameraBtn",off?"camera-off":"video","الكاميرا");
  $("cameraBtn").setAttribute("aria-pressed",String(off));
  $("cameraBtn").classList.toggle("is-off",off);
};


if($("resumeRemoteMediaBtn")){
  $("resumeRemoteMediaBtn").onclick=async()=>{
    try{
      const rv=$("remoteVideo");
      const ra=$("remoteAudio");
      rv.muted=true;
      await rv.play().catch(()=>{});
      if(ra?.srcObject){
        ra.muted=false;
        ra.volume=1;
        await ra.play();
      }
      $("resumeRemoteMediaBtn").classList.add("hidden");
    }catch(err){
      console.warn("manual remote playback failed",err);
    }
  };
}

let switchingWebCamera=false;
$("switchCameraBtn").onclick=async()=>{
  if(switchingWebCamera || currentCallType!=="video")return;
  const previous=localStream?.getVideoTracks()[0];
  if(!previous || !videoSender)return;
  switchingWebCamera=true;
  $("switchCameraBtn").disabled=true;
  let replacement,previousReleased=false;
  const session=localStream;
  const priorFacing=previous.getSettings?.().facingMode || ($("localVideo").closest(".local-pip").classList.contains("rear-camera")?"environment":"user");
  try{
    const rear=previous.getSettings?.().facingMode==="environment" || $("localVideo").closest(".local-pip").classList.contains("rear-camera");
    const constraints={audio:false,video:{facingMode:{exact:rear?"user":"environment"}}};
    let stream;
    try{stream=await navigator.mediaDevices.getUserMedia(constraints)}
    catch(error){
      // تسمح بعض الهواتف بفتح كاميرا واحدة فقط. أبقِ الصوت يعمل أثناء تسليم
      // الكاميرا، وأعد اتجاه العدسة السابق إذا تعذر فتحها.
      if(error.name!=="NotReadableError")throw error;
      previous.stop();previousReleased=true;
      stream=await navigator.mediaDevices.getUserMedia(constraints);
    }
    replacement=stream.getVideoTracks()[0];
    if(!replacement)throw new Error("camera unavailable");
    replacement.enabled=previous.enabled;
    if(localStream!==session || !pc)throw new Error("call ended");
    await videoSender.replaceTrack(replacement);
    localStream.removeTrack(previous);localStream.addTrack(replacement);previous.stop();
    $("localVideo").srcObject=localStream;
    $("localVideo").closest(".local-pip").classList.toggle("rear-camera",!rear);
    await $("localVideo").play().catch(()=>{});
  }catch(err){
    replacement?.stop();
    if(previousReleased && localStream===session && pc){
      try{
        const restored=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{exact:priorFacing}}});
        const track=restored.getVideoTracks()[0];
        if(localStream!==session || !pc){restored.getTracks().forEach(t=>t.stop());return}
        track.enabled=previous.enabled;
        await videoSender.replaceTrack(track);
        session.removeTrack(previous);session.addTrack(track);$("localVideo").srcObject=session;
      }catch{}
    }
    if(localStream===session)alert("تعذر تبديل الكاميرا. تأكد من توفر كاميرا أخرى والسماح باستخدامها.");
  }
  finally{switchingWebCamera=false;$("switchCameraBtn").disabled=false}
};
$("speakerBtn").onclick=async()=>{
  const audio=$("remoteAudio"),button=$("speakerBtn");
  if(!audio?.setSinkId || !navigator.mediaDevices?.selectAudioOutput){
    alert("تغيير السماعة غير مدعوم في هذا المتصفح. استخدم اختيار مخرج الصوت من إعدادات الجهاز.");return;
  }
  try{
    const output=await navigator.mediaDevices.selectAudioOutput();
    await audio.setSinkId(output.deviceId);
    button.setAttribute("aria-pressed",String(output.deviceId!=="default"));
  }catch{}
};
$("screenBtn").onclick=shareScreen;
window.addEventListener("beforeunload",stopCallSounds);

// افتح الحساب المحفوظ تلقائيًا بعد تجهيز كل عناصر الواجهة.
// ربط تسجيل الخروج بعد جميع أحداث التنقل حتى لا يتم استبدال onclick.
bindLogoutButton("logoutBtn");
bindLogoutButton("moreLogoutBtn");
bindLogoutButton("profileLogoutBtn");
$("securityPanelBtn").onclick=async()=>{
  const account=token,dialog=$("securityDialog"),list=$("myDeviceList");
  const request=payload=>api("/api/my-security",{method:"POST",body:JSON.stringify({token:account,...payload})});
  try{
    const refresh=async payload=>{
      const d=await request(payload);
      if(token!==account)return;
      list.replaceChildren();
      $("hidePresence").checked=d.hidePresence;$("disableReads").checked=d.disableReads;
      $("twoStepBtn").textContent=d.twoStep?"إيقاف التحقق بخطوتين":"تفعيل التحقق بخطوتين بالبريد";
      $("twoStepBtn").onclick=async()=>{
        const password=$("securityPassword").value;$("securityPassword").value="";
        if(!password)return alert("اكتب كلمة المرور أولاً");
        try{await request({action:"twoStep",password,enabled:!d.twoStep});await refresh({});}catch(e){alert(e.message);}
      };
      for(const item of d.devices){
        const row=document.createElement("li");
        row.textContent=(item.current?"هذا الجهاز · ":"")+new Date(item.createdAt).toLocaleString("ar-EG")+" · "+item.device;
        if(!item.current&&item.id){
          const btn=document.createElement("button");btn.textContent="إنهاء";btn.className="native-button";
          btn.onclick=()=>refresh({action:"revoke",id:item.id}).catch(e=>alert(e.message));row.append(btn);
        }
        list.append(row);
      }
      if(!dialog.open)dialog.showModal();
    };
    $("savePresence").onclick=async()=>{
      try{await request({action:"privacy",hidePresence:$("hidePresence").checked,disableReads:$("disableReads").checked});dialog.close();}catch(e){alert(e.message);}
    };
    $("endOthers").onclick=()=>{if(confirm("إنهاء كل الجلسات الأخرى؟"))refresh({action:"revoke",id:"others"}).catch(e=>alert(e.message));};
    dialog.onclose=()=>{$("securityPassword").value="";list.replaceChildren();};
    await refresh({});
  }catch(e){alert(e.message);}
};

queueMicrotask(()=>{
  window.AttaIcons?.hydrate(document);
  setVoiceRecordButton(false);
  restoreSavedLogin().catch(err=>console.warn("restore login failed",err));
});


// منتقي خصوصية واحد لنموذج التسجيل الحالي بالبريد الإلكتروني.
const registerGender=$("genderInput"), registerHidden=$("hiddenAccountChoice");
registerGender?.addEventListener("change",()=>{
  registerHidden?.classList.toggle("hidden",registerGender.value!=="female");
  if(registerGender.value!=="female")$("hiddenAccountInput").value="";
});

// V13.8 — خدمات هوية Google (تسجيل الدخول/إنشاء الحساب ببريد موثّق مجانًا).
// تتحقق Google من ملكية البريد؛ ولا يُرسل رمز تحقق أو يُكشف.
// AL-ATTA v1.0.10: اختر الملف الشخصي يدويًا لحسابات Google الجديدة.
function requestGoogleProfile(submitProfile){
  return new Promise(resolve=>{
    const overlay=document.createElement("div");
    overlay.className="google-profile-overlay";
    overlay.setAttribute("role","dialog");overlay.setAttribute("aria-modal","true");overlay.setAttribute("aria-label","إنشاء حساب باستخدام Google");
    overlay.style.cssText="position:fixed;inset:0;z-index:999999;background:rgba(0,0,0,.85);display:grid;place-items:center;padding:12px;direction:rtl;overflow-y:auto";
    overlay.innerHTML=`<form style="width:min(100%,420px);min-width:0;max-height:calc(100dvh - 24px);overflow-y:auto;background:#ffffff;border:1px solid #E4E6EB;border-radius:22px;padding:24px;display:grid;gap:12px;box-shadow:0 12px 28px rgba(0,0,0,.2);color:#050505" autocomplete="on">
      <h2 style="margin:0;color:#050505;font-size:21px">إنشاء حساب AL-ATTA</h2>
      <p style="margin:0;color:#65676B;font-size:13px">اختَر اسمك بنفسك. اسم المستخدم لا يظهر تحت اسمك في الملف الشخصي.</p>
      <input name="fullName" required minlength="2" maxlength="60" placeholder="اسمك الذي يظهر للآخرين" style="padding:13px;border-radius:11px;background:#F0F2F5;color:#050505;border:1px solid #E4E6EB">
      <input name="username" required minlength="3" maxlength="24" pattern="[a-zA-Z0-9_]{3,24}" placeholder="اسم مستخدم فريد (إنجليزي/أرقام)" style="padding:13px;border-radius:11px;background:#F0F2F5;color:#050505;border:1px solid #E4E6EB" autocapitalize="off">
      <label style="color:#050505;font-size:13px">تاريخ الميلاد (اليوم / الشهر / السنة)</label>
      <input name="birthDate" type="date" required aria-label="تاريخ الميلاد" style="padding:13px;border-radius:11px;background:#F0F2F5;color:#050505;border:1px solid #E4E6EB">
      <input name="city" maxlength="80" placeholder="المدينة (اختياري)" style="padding:13px;border-radius:11px;background:#F0F2F5;color:#050505;border:1px solid #E4E6EB">
      <select name="gender" required style="padding:13px;border-radius:11px;background:#F0F2F5;color:#050505;border:1px solid #E4E6EB">
        <option value="">النوع (إجباري)</option><option value="male">ذكر</option><option value="female">أنثى</option>
      </select>
      <label data-hidden-label style="display:none;color:#050505;font-size:13px">هل تريدين إخفاء الحساب؟
        <select name="accountHidden" style="width:100%;padding:12px;background:#F0F2F5;color:#050505;border:1px solid #E4E6EB">
          <option value="">اختاري نعم أو لا</option><option value="true">نعم، إخفاء</option><option value="false">لا، إظهار</option>
        </select>
      </label>
      <label style="color:#050505;font-size:12px"><input type="checkbox" name="legalAccepted" required> قرأت <a href="/terms.html" target="_blank" rel="noopener noreferrer" style="color:#1877F2">الشروط</a> و<a href="/privacy.html" target="_blank" rel="noopener noreferrer" style="color:#1877F2">سياسة الخصوصية</a> وأوافق عليهما</label>
      <p data-google-profile-error role="alert" style="margin:0;color:#E41E3F;font-size:13px"></p>
      <button type="submit" style="border:0;background:#1877F2;color:#fff;padding:13px;border-radius:13px;font-weight:800">تأكيد وإنشاء الحساب</button>
      <button type="button" data-cancel style="background:#E4E6EB;color:#050505;border:1px solid #E4E6EB;padding:11px;border-radius:13px">إلغاء</button>
    </form>`;
    const form=overlay.querySelector("form");
    const finish=value=>{overlay.remove();resolve(value)};
    overlay.querySelector("[data-cancel]").onclick=()=>finish(null);
    form.elements.gender.onchange=()=>{
      const female=form.elements.gender.value==="female";
      form.querySelector("[data-hidden-label]").style.display=female?"block":"none";
      if(!female)form.elements.accountHidden.value="";
    };
    form.onsubmit=async e=>{
      e.preventDefault();
      try{readBirthDate(form.elements.birthDate);}catch(error){form.querySelector('[data-google-profile-error]').textContent=error.message;return;}
      if(!form.reportValidity())return;
      if(form.elements.gender.value==="female" && !["true","false"].includes(form.elements.accountHidden.value)){
        alert("اختاري هل تريدين إخفاء الحساب أم لا");return;
      }
      const profile={fullName:form.elements.fullName.value.trim(),username:form.elements.username.value.trim().toLowerCase(),birthDate:form.elements.birthDate.value,city:form.elements.city.value.trim(),gender:form.elements.gender.value,accountHidden:form.elements.gender.value==="female" && form.elements.accountHidden.value==="true",legalAccepted:form.elements.legalAccepted.checked,legalVersion:"2026-10-20"};
      const submit=form.querySelector('[type="submit"]'),error=form.querySelector('[data-google-profile-error]');
      submit.disabled=true;form.querySelector("[data-cancel]").disabled=true;error.textContent="جاري إنشاء الحساب...";
      try{finish(await submitProfile(profile));}
      catch(e){error.textContent=e.message||"تعذر إنشاء الحساب. راجع البيانات وأعد المحاولة.";}
      finally{submit.disabled=false;form.querySelector("[data-cancel]").disabled=false;}
    };
    document.body.appendChild(overlay);
    const born=form.elements.birthDate;
    setupBirthDateFields(born);
    form.elements.fullName.focus();
  });
}

let googleWidgetStarted=false;
async function completeLogin(result){
  if(result.challenge){
    const code=prompt("أرسلنا رمز الدخول إلى "+result.delivery+"، أدخله خلال خمس دقائق");
    if(!code)throw Error("تم إلغاء الدخول");
    result=await api("/api/login-confirm",{method:"POST",body:JSON.stringify({username:result.username,challenge:result.challenge,code})});
  }
  await startAuthenticatedApp(result.token,result.user);
}
async function setupGoogleSignIn(){
  const hint=document.getElementById("googleSetupHint");
  const holder=document.getElementById("googleSignInBtn");
  if(!hint || !holder || googleWidgetStarted)return;
  try{
    const config=await api("/api/google-config");
    if(!config.enabled){
      hint.textContent="";
      hint.style.display="none";
      return;
    }
    hint.style.display="";
    await new Promise((resolve,reject)=>{
      if(window.google?.accounts?.id)return resolve();
      const script=document.createElement("script");
      script.src="https://accounts.google.com/gsi/client";
      script.async=true;script.defer=true;
      script.onload=resolve;script.onerror=()=>reject(new Error("تعذر تحميل تسجيل Google"));
      document.head.appendChild(script);
    });
    window.google.accounts.id.initialize({
      client_id:config.clientId,
      callback:async ({credential})=>{
        try{
          hint.textContent="جاري تأكيد البريد بواسطة Google...";
          let result;
          try{
            result=await api("/api/google-login",{
              method:"POST",body:JSON.stringify({credential})
            });
          }catch(firstError){
            if(firstError.code!=="USERNAME_REQUIRED" && !String(firstError.message||"").includes("USERNAME_REQUIRED"))throw firstError;
            result=await requestGoogleProfile(profile=>api("/api/google-login",{
              method:"POST",body:JSON.stringify({credential,...profile})
            }));
            if(!result){hint.textContent="لم يتم إنشاء الحساب";return;}
          }
          await completeLogin(result);
        }catch(e){hint.textContent=e.message||"تعذر تسجيل الدخول بواسطة Google";}
      }
    });
    window.google.accounts.id.renderButton(holder,{
      type:"standard",theme:"filled_black",size:"large",shape:"pill",
      text:"continue_with",width:300,locale:"ar"
    });
    googleWidgetStarted=true;
  }catch(e){hint.textContent=e.message||"تعذر تفعيل تسجيل Google";}
}
window.addEventListener("load",setupGoogleSignIn);

// ===== حزمة المزايا الثالثة: وضع ليلي، فلاتر بحث، مجموعات، تنبيهات، منشن =====

// -- الوضع الليلي/النهاري: كلاس على html وbody، محفوظ في localStorage --
const ATTA_THEME_KEY="atta_theme";
function applyAttaTheme(mode){
  const dark=mode==="dark";
  document.documentElement.classList.toggle("atta-dark",dark);
  document.body?.classList.toggle("atta-dark",dark);
  try{localStorage.setItem(ATTA_THEME_KEY,dark?"dark":"light");}catch{}
  document.querySelector('meta[name="theme-color"]')
    ?.setAttribute("content",dark?"#18191A":"#1877F2");
  document.querySelectorAll(".atta-theme-glyph").forEach(el=>el.textContent=dark?"☀":"☾");
  document.querySelectorAll(".atta-theme-label").forEach(el=>
    el.textContent=dark?"الوضع النهاري":"الوضع الليلي");
  [document.getElementById("themeToggleBtn"),document.getElementById("themeToggleMenuBtn")].forEach(btn=>{
    if(btn)btn.setAttribute("aria-pressed",String(dark));
  });
}
function currentAttaTheme(){
  try{return localStorage.getItem(ATTA_THEME_KEY)==="dark"?"dark":"light";}
  catch{return "light";}
}
applyAttaTheme(currentAttaTheme());
[document.getElementById("themeToggleBtn"),document.getElementById("themeToggleMenuBtn")].forEach(btn=>{
  if(btn)btn.onclick=()=>applyAttaTheme(currentAttaTheme()==="dark"?"light":"dark");
});

// -- قائمة بأسلوب فيسبوك: بحث يفلتر البطاقات محليًا دون أي طلب للخادم --
function normalizeMenuSearch(value){
  return String(value||"").normalize("NFKC")
    .replace(/[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed]/g,"")
    .replace(/[أإآ]/g,"ا").replace(/ى/g,"ي").replace(/ة/g,"ه").replace(/ـ/g,"")
    .toLowerCase().trim();
}
function filterMenuCards(){
  const input=document.getElementById("menuSearchInput");
  const query=normalizeMenuSearch(input?.value);
  let visible=0;
  document.querySelectorAll("#morePage [data-menu-item]").forEach(item=>{
    const haystack=normalizeMenuSearch((item.dataset.menuSearch||"")+" "+item.textContent);
    const match=!query||haystack.includes(query);
    item.classList.toggle("menu-filtered-out",!match);
    if(match&&!item.hidden)visible++;
  });
  document.getElementById("menuSearchEmpty")?.classList.toggle("hidden",visible>0);
  const clear=document.getElementById("menuSearchClearBtn");
  if(clear)clear.hidden=!input?.value;
}
if(document.getElementById("menuSearchToggleBtn")){
  document.getElementById("menuSearchToggleBtn").onclick=()=>{
    const row=document.getElementById("menuSearchRow");
    const open=row.classList.toggle("hidden")===false;
    document.getElementById("menuSearchToggleBtn").setAttribute("aria-expanded",String(open));
    if(open)document.getElementById("menuSearchInput")?.focus();
    else{
      const input=document.getElementById("menuSearchInput");
      if(input)input.value="";
      filterMenuCards();
    }
  };
  document.getElementById("menuSearchInput")?.addEventListener("input",filterMenuCards);
  document.getElementById("menuSearchClearBtn")?.addEventListener("click",()=>{
    const input=document.getElementById("menuSearchInput");
    if(input){input.value="";input.focus();}
    filterMenuCards();
  });
}
async function openMenuReels(){
  // لا صفحة ريلز مستقلة على الموقع: العارض نفسه يفتح من أول فيديو في الموجز.
  let videos=[...postMediaUI.catalogue.values()].filter(postMediaIsVideo);
  if(!videos.length){
    await loadPosts().catch(()=>{});
    videos=[...postMediaUI.catalogue.values()].filter(postMediaIsVideo);
  }
  if(!videos.length){
    showPage("homePage");
    showInAppToast("لا توجد فيديوهات للريلز حاليًا","");
    return;
  }
  openPostMedia(videos[0].id,"video",videos);
}
document.querySelectorAll("#morePage [data-menu-action]").forEach(btn=>{
  btn.addEventListener("click",()=>{
    const action=btn.dataset.menuAction;
    if(action==="reels")openMenuReels();
    else if(action==="groups"){
      showPage("messagesPage");
      document.querySelector('.side-tab[data-tab="groups"]')?.click();
    }else if(action==="notif-prefs"){
      showPage("notificationsPage");
      const body=document.getElementById("notifPrefsBody");
      if(body&&body.classList.contains("hidden"))document.getElementById("notifPrefsToggleBtn")?.click();
    }
  });
});

// -- فلاتر البحث المتقدم --
document.querySelectorAll("[data-search-type]").forEach(btn=>{
  btn.onclick=()=>{
    setSearchType(btn.dataset.searchType);
    if(document.getElementById("exploreSearchInput")?.value.trim())loadExplore();
  };
});

// -- روابط المنشن تفتح البروفايل (تفويض يعمل في كل العروض) --
document.addEventListener("click",e=>{
  const link=e.target.closest?.("[data-mention-profile]");
  if(link&&link.dataset.mentionProfile)openUserProfile(link.dataset.mentionProfile);
});

// -- نقل منشور إلى مجموعة محفوظة من قائمته --
document.addEventListener("click",async e=>{
  const btn=e.target.closest?.("[data-assign-collection]");
  if(!btn)return;
  document.querySelectorAll(".fb-lite-post-menu").forEach(m=>m.classList.add("hidden"));
  const postId=btn.dataset.assignCollection;
  try{
    await fetchSavedCollections();
    if(!savedCollections.length){
      const vals=await fbDialog({title:"مجموعة محفوظة جديدة",
        message:"لا توجد مجموعات بعد. أنشئ مجموعة وسيُنقل المنشور إليها.",
        confirmText:"إنشاء ونقل",fields:[{label:"اسم المجموعة",placeholder:"مثال: للقراءة لاحقًا"}]});
      const name=vals?.[0]?.trim();
      if(!name)return;
      await api("/api/saved-collections",{method:"POST",body:JSON.stringify({token,name})});
      await fetchSavedCollections();
    }
    const choice=await fbDialog({title:"نقل إلى مجموعة محفوظة",confirmText:"نقل",
      chips:[{label:"بدون مجموعة",value:""},
        ...savedCollections.map(c=>({label:c.name,value:c.id}))]});
    if(choice===null)return;
    await api("/api/saved-collections-assign",{method:"POST",
      body:JSON.stringify({token,postId,collectionId:choice||null})});
    const cached=savedPostsCache.find(p=>String(p.id)===String(postId));
    if(cached)cached.collectionId=choice||null;
    showInAppToast(choice?"تم نقل المنشور إلى المجموعة":"حُفظ المنشور بدون مجموعة","");
    if(document.getElementById("savedPage")?.classList.contains("active-page"))await loadSavedPostsPage();
  }catch(err){alert(err.message);}
});

// -- تنبيهات مخصصة --
const NOTIF_PREF_TYPES=[
  ["like","الإعجاب بمنشوراتي"],
  ["comment","التعليق على منشوراتي"],
  ["comment-reply","الرد على تعليقاتي"],
  ["mention","الإشارة إليّ بـ @"],
  ["friend","طلبات وقبول الصداقة"],
  ["post","منشورات جديدة من الأصدقاء"],
  ["message","الرسائل الجديدة"]
];
let notifPrefs={types:{},mutedUsers:[]};
NOTIF_PREF_TYPES.forEach(([key])=>notifPrefs.types[key]=true);
let notifPrefsLoaded=false;
function renderNotificationPrefs(){
  const typesBox=document.getElementById("notifPrefsTypes");
  if(!typesBox)return;
  typesBox.innerHTML=NOTIF_PREF_TYPES.map(([key,label])=>`
    <label class="atta-notif-pref-row">
      <span>${label}</span>
      <input type="checkbox" class="atta-switch" data-notif-pref-type="${key}"
        ${notifPrefs.types[key]!==false?"checked":""} aria-label="${label}">
    </label>`).join("");
  typesBox.querySelectorAll("[data-notif-pref-type]").forEach(input=>{
    input.onchange=()=>{
      notifPrefs.types[input.dataset.notifPrefType]=input.checked;
      document.getElementById("notifPrefsStatus").textContent="تغييرات غير محفوظة";
    };
  });
  const mutedBox=document.getElementById("notifMutedList");
  mutedBox.innerHTML=notifPrefs.mutedUsers.length
    ?notifPrefs.mutedUsers.map(name=>`<span class="atta-notif-muted-chip" dir="ltr">@${esc(name)}<button type="button" data-notif-unmute="${esc(name)}" aria-label="إلغاء كتم ${esc(name)}">×</button></span>`).join("")
    :'<span class="atta-notif-prefs-note">لا يوجد مستخدمون مكتومون.</span>';
  mutedBox.querySelectorAll("[data-notif-unmute]").forEach(btn=>{
    btn.onclick=()=>{
      notifPrefs.mutedUsers=notifPrefs.mutedUsers.filter(n=>n!==btn.dataset.notifUnmute);
      renderNotificationPrefs();
      document.getElementById("notifPrefsStatus").textContent="تغييرات غير محفوظة";
    };
  });
}
async function loadNotificationPrefs(){
  if(!token||!document.getElementById("notifPrefsTypes"))return;
  try{
    const d=await api(`/api/notification-prefs?token=${encodeURIComponent(token)}`);
    const prefs=d.prefs||d.notificationPrefs||{};
    NOTIF_PREF_TYPES.forEach(([key])=>{
      notifPrefs.types[key]=prefs.types?.[key]!==false;
    });
    notifPrefs.mutedUsers=Array.isArray(prefs.mutedUsers)
      ?prefs.mutedUsers.map(n=>String(n).replace(/^@/,"")):[];
    notifPrefsLoaded=true;
    renderNotificationPrefs();
    document.getElementById("notifPrefsStatus").textContent="";
  }catch(e){
    document.getElementById("notifPrefsTypes").innerHTML=`<div class="empty-line" role="alert">${esc(e.message)}</div>`;
  }
}
if(document.getElementById("notifPrefsToggleBtn")){
  document.getElementById("notifPrefsToggleBtn").onclick=()=>{
    const body=document.getElementById("notifPrefsBody");
    const open=body.classList.toggle("hidden")===false;
    document.getElementById("notifPrefsToggleBtn").setAttribute("aria-expanded",String(open));
    if(open&&!notifPrefsLoaded)loadNotificationPrefs();
  };
}
if(document.getElementById("notifMuteAddBtn")){
  const addMuted=()=>{
    const input=document.getElementById("notifMuteInput");
    const name=input.value.trim().replace(/^@/,"");
    if(!name){input.focus();return;}
    if(name===me?.username){alert("لا يمكنك كتم تنبيهات نفسك");return;}
    if(!notifPrefs.mutedUsers.includes(name))notifPrefs.mutedUsers.push(name);
    input.value="";
    renderNotificationPrefs();
    document.getElementById("notifPrefsStatus").textContent="تغييرات غير محفوظة";
  };
  document.getElementById("notifMuteAddBtn").onclick=addMuted;
  document.getElementById("notifMuteInput").addEventListener("keydown",e=>{if(e.key==="Enter")addMuted();});
}
if(document.getElementById("notifPrefsSaveBtn")){
  document.getElementById("notifPrefsSaveBtn").onclick=async()=>{
    const btn=document.getElementById("notifPrefsSaveBtn");btn.disabled=true;
    try{
      await api("/api/notification-prefs",{method:"POST",
        body:JSON.stringify({token,prefs:{types:notifPrefs.types,mutedUsers:notifPrefs.mutedUsers}})});
      document.getElementById("notifPrefsStatus").textContent="تم حفظ الإعدادات ✓";
      showInAppToast("تم حفظ إعدادات التنبيهات","");
    }catch(e){document.getElementById("notifPrefsStatus").textContent=e.message;}
    finally{btn.disabled=false;}
  };
}

// -- إدراج @ واقتراح أسماء المستخدمين أثناء الكتابة --
let mentionSuggestBox=null,mentionSuggestTimer=null,mentionSuggestSerial=0;
function closeMentionSuggest(){
  mentionSuggestBox?.remove();mentionSuggestBox=null;
}
function insertMention(input,username){
  const caret=input.selectionStart??input.value.length;
  const before=input.value.slice(0,caret);
  const replaced=before.replace(/@[\p{L}\p{N}_.-]*$/u,"@"+username+" ");
  input.value=replaced+input.value.slice(caret);
  const pos=replaced.length;
  input.focus();input.setSelectionRange(pos,pos);
  input.dispatchEvent(new Event("input",{bubbles:true}));
  closeMentionSuggest();
}
document.addEventListener("input",e=>{
  const input=e.target;
  if(!(input instanceof HTMLInputElement||input instanceof HTMLTextAreaElement))return;
  if(!input.matches("#postText,[data-comment-input],[data-reply-input],.post-interactions-compose input"))return;
  const caret=input.selectionStart??input.value.length;
  const match=input.value.slice(0,caret).match(/(^|\s)@([\p{L}\p{N}_.-]{0,30})$/u);
  clearTimeout(mentionSuggestTimer);
  if(!match){closeMentionSuggest();return;}
  const partial=match[2];
  mentionSuggestTimer=setTimeout(async()=>{
    const serial=++mentionSuggestSerial;
    try{
      const d=await api(`/api/users?token=${encodeURIComponent(token)}&q=${encodeURIComponent(partial)}`);
      if(serial!==mentionSuggestSerial||document.activeElement!==input)return;
      const users=(d.users||[]).filter(u=>u.username!==me?.username).slice(0,6);
      closeMentionSuggest();
      if(!users.length)return;
      mentionSuggestBox=document.createElement("div");
      mentionSuggestBox.className="atta-mention-suggest";
      mentionSuggestBox.innerHTML=users.map(u=>
        `<button type="button" data-mention-pick="${esc(u.username)}"><img src="${safeMediaSrc(u.avatar||avatarFallback(u.fullName||u.displayName||u.username))}" alt=""><span><strong>${esc(u.fullName||u.displayName||u.username)}</strong><small dir="ltr">@${esc(u.username)}</small></span></button>`).join("");
      const rect=input.getBoundingClientRect();
      mentionSuggestBox.style.left=Math.max(8,rect.left)+"px";
      mentionSuggestBox.style.bottom=(window.innerHeight-rect.top+6)+"px";
      mentionSuggestBox.style.width=Math.min(rect.width,340)+"px";
      document.body.append(mentionSuggestBox);
      mentionSuggestBox.querySelectorAll("[data-mention-pick]").forEach(btn=>{
        btn.onmousedown=ev=>{ev.preventDefault();insertMention(input,btn.dataset.mentionPick);};
      });
    }catch{closeMentionSuggest();}
  },220);
});
document.addEventListener("click",e=>{
  if(mentionSuggestBox&&!e.target.closest(".atta-mention-suggest"))closeMentionSuggest();
});
if(document.getElementById("postMentionBtn")){
  document.getElementById("postMentionBtn").onclick=()=>{
    const input=document.getElementById("postText");
    if(!input)return;
    const caret=input.selectionStart??input.value.length;
    const prefix=caret>0&&!/\s$/.test(input.value.slice(0,caret))?" ":"";
    input.value=input.value.slice(0,caret)+prefix+"@"+input.value.slice(caret);
    const pos=caret+prefix.length+1;
    input.focus();input.setSelectionRange(pos,pos);
    input.dispatchEvent(new Event("input",{bubbles:true}));
  };
}

window.AttaWeb=Object.freeze({
  navigate:showPage,
  community:payload=>api("/api/community",{method:"POST",body:JSON.stringify({...payload,token})}),
  openGroup:async id=>{showPage("messagesPage");await loadGroups();$("groupsList").querySelector('[data-group="'+id+'"]')?.click();},
  user:()=>({username:me?.username||"",role:me?.role||""}),
  callBusy:()=>callState!=="idle"||!!globalThis.AttaMeet?.active,
  meetPacket:payload=>{
    if(ws?.readyState!==WebSocket.OPEN)throw Error("انتظر عودة الاتصال");
    send({...payload,type:"meet"});
  },
  watchRequest:(payload,keepalive=false)=>api("/api/watch-room",{method:"POST",keepalive,body:JSON.stringify({...payload,token})}),
  // نفس مسار البث المباشر في أندرويد؛ تبقى جلسة المستخدم داخل عميل العطا فقط.
  sportsPlayback:(channelId)=>{
    if(!token)throw new Error("سجّل الدخول أولًا لتشغيل القناة.");
    if(typeof channelId!=="string" || channelId.length>128 || !channelId.trim())throw new Error("معرّف القناة غير صالح.");
    return api("/api/football/playback",{method:"POST",body:JSON.stringify({token,channelId})});
  },
  async watchIce(){await ensureTurnIceServers();return rtcConfig;},
  preparePost(text,image=""){
    if(image && postImageData)throw new Error("يوجد منشور بصورة قيد التجهيز. انشره أولًا أو احذف صورته قبل مشاركة صفحة جديدة.");
    const current=$("postText").value.trim();
    $("postText").value=current?current+"\n\n"+text:text;
    if(image){postImageData=image;$("postImagePreview").src=image;$("postImagePreviewWrap").classList.remove("hidden");}
    syncCardColorPickerVisibility();
    showPage("homePage");$("postText").scrollIntoView({behavior:"smooth",block:"center"});$("postText").focus();
  },
  async changePassword(oldPassword,newPassword,confirmPassword){
    await api("/api/change-password",{method:"POST",body:JSON.stringify({token,oldPassword,newPassword,confirmPassword})});
    await logoutCurrentAccount();
  }
});
})();


/* ===== دعم التثبيت في Android وPWA، الإصدار V13.28 ===== */
(() => {
  let deferredInstallPrompt = null;
  const installButtons = [...document.querySelectorAll('[data-pwa-install]')];
  const installHelp = document.getElementById("pwaInstallHelp");
  const standaloneQuery = window.matchMedia("(display-mode: standalone)");
  const fullscreenQuery = window.matchMedia("(display-mode: fullscreen)");
  const isStandalone = () => standaloneQuery.matches || fullscreenQuery.matches || window.navigator.standalone === true;
  let installedThisSession = false;
  const actions=document.getElementById("mobileInstallActions"),mount=document.getElementById("authInstallMount");
  if(actions&&mount)mount.append(actions);
  const refreshInstallButton = () => {
    const installed = isStandalone() || installedThisSession;
    installButtons.forEach(button => button.classList.toggle("hidden", installed));
    if (installHelp) installHelp.hidden = installed;
  };
  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    deferredInstallPrompt = event;
    refreshInstallButton();
  });
  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    installedThisSession = true;
    refreshInstallButton();
  });
  standaloneQuery.addEventListener?.("change", refreshInstallButton);
  fullscreenQuery.addEventListener?.("change", refreshInstallButton);
  installButtons.forEach(button => button.addEventListener("click", async () => {
    if (!deferredInstallPrompt) {
      alert("من Chrome على Android: افتح القائمة ⋮ ثم «تثبيت التطبيق». لو ظهر «إضافة إلى الشاشة الرئيسية»، اختَر التثبيت وليس إنشاء اختصار. افتح الموقع بعدها من أيقونته. على iPhone: من Safari اضغط مشاركة ثم إضافة إلى الشاشة الرئيسية.");
      return;
    }
    const prompt = deferredInstallPrompt;
    deferredInstallPrompt = null;
    installButtons.forEach(button => button.disabled = true);
    try { await prompt.prompt(); await prompt.userChoice; } catch (_) {}
    finally { installButtons.forEach(button => button.disabled = false); refreshInstallButton(); }
  }));

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js?v=14.70", { scope: "/" }).catch(() => {});
    });
  }

  refreshInstallButton();


})();

// زر عائم أزرق على الرئيسية: سحب حر وفتح قوسي مرن متتابع بنفس أرقام التطبيق (طلب عمر 2026-12-18)
(()=>{const bubble=document.getElementById("attaFloatingBubble"),main=document.getElementById("attaFloatingMain");if(!bubble||!main)return;let startX=0,startY=0,startLeft=0,startTop=0,dragged=false;
const clampPos=(left,top)=>[Math.min(Math.max(left,6),innerWidth-64),Math.min(Math.max(top,6),innerHeight-64)];
const placeArc=()=>{const r=bubble.getBoundingClientRect(),cx=r.left+24,cy=r.top+24,base=Math.atan2(innerHeight/2-cy,innerWidth/2-cx);bubble.querySelectorAll(".afb-item").forEach((item,i)=>{const a=base+(i-1)*55*Math.PI/180;let dx=Math.cos(a)*94,dy=Math.sin(a)*94;dx=Math.min(Math.max(cx+dx,38),innerWidth-38)-cx;dy=Math.min(Math.max(cy+dy,38),innerHeight-52)-cy;item.style.setProperty("--afb-x",dx+"px");item.style.setProperty("--afb-y",dy+"px")})};
main.addEventListener("pointerdown",e=>{const r=bubble.getBoundingClientRect();startX=e.clientX;startY=e.clientY;startLeft=r.left;startTop=r.top;dragged=false;main.setPointerCapture(e.pointerId)});
main.addEventListener("pointermove",e=>{if(!e.buttons)return;const dx=e.clientX-startX,dy=e.clientY-startY;if(Math.hypot(dx,dy)>6)dragged=true;if(dragged){bubble.classList.add("afb-dragging");const[left,top]=clampPos(startLeft+dx,startTop+dy);bubble.style.left=left+"px";bubble.style.top=top+"px";bubble.style.transform="none";if(bubble.classList.contains("open"))placeArc()}});
main.addEventListener("pointerup",()=>bubble.classList.remove("afb-dragging"));
main.addEventListener("click",()=>{if(dragged){dragged=false;return}placeArc();const open=bubble.classList.toggle("open");const icon=document.getElementById("attaFloatingIcon");if(icon){icon.dataset.attaIcon=open?"x":"book-open";window.AttaIcons?.hydrate(main)}});
bubble.querySelectorAll("[data-afb-go]").forEach(btn=>btn.addEventListener("click",()=>{bubble.classList.remove("open");const icon=document.getElementById("attaFloatingIcon");if(icon){icon.dataset.attaIcon="book-open";window.AttaIcons?.hydrate(main)}globalThis.AttaShowPage?.(btn.dataset.afbGo)}));})();
