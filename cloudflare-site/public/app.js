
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
document.addEventListener('click',event=>{
  const button=event.target.closest?.('[data-youtube-post-play]');
  if(!button)return;
  const id=button.dataset.youtubeId;
  if(!/^[A-Za-z0-9_-]{11}$/.test(id)||!window.AttaYouTubeEmbed)return;
  document.querySelectorAll('.atta-youtube-post-media iframe').forEach(frame=>frame.remove());
  const media=button.closest('.atta-youtube-post-media');
  media.classList.add('is-playing');media.replaceChildren(window.AttaYouTubeEmbed.create(id,'فيديو المنشور'));
});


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
  loadPosts();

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
    token="";resetPostMedia();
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
    try{const notice=new Notification(title,{body,icon:"/logo-premium.png"});if(target)notice.onclick=()=>{window.focus();openNotificationTarget(target);notice.close();};}catch{}
  }
}

function wsUrl(){
  const p=location.protocol==="https:"?"wss":"ws";
  return `${p}://${location.host}/ws?token=${encodeURIComponent(token)}`;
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
    if(callState!=="idle" || globalThis.AttaWatchRoom?.active){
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
  ws=new WebSocket(wsUrl());
  $("connectionState").textContent="جاري الاتصال...";

  ws.onopen=()=>{$("connectionState").textContent="متصل"};
  ws.onclose=()=>{
    if(!token){
      $("connectionState").textContent="غير متصل";
      return;
    }

    $("connectionState").textContent="إعادة الاتصال...";
    reconnectTimer=setTimeout(connect,1500);
  };

  ws.onmessage=async e=>{
    const msg=JSON.parse(e.data);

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
      const isOpen=selectedUser===counterpart && !selectedGroup;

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

      return;
    }

    if(msg.type==="delivered"){
      if(msg.messageId){
        const el=document.querySelector(`[data-message-id="${msg.messageId}"] .message-read-state`);
        if(el)el.textContent="✓✓ تم التسليم";
      }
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
    if(msg.type==="read"){document.querySelectorAll(".message-read-state").forEach(el=>el.textContent="✓✓ تمت القراءة");return;}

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
  if($("headerAvatar"))$("headerAvatar").src="data:image/jpeg;base64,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";
  if($("headerProfileName"))$("headerProfileName").textContent="AL-ATTA";
  if($("headerProfileUsername"))$("headerProfileUsername").textContent="@"+me.username;
  if($("homeAvatar"))$("homeAvatar").src=me.avatar||avatarFallback(me.fullName||me.displayName||me.username);
  if($("profileAvatarLarge") && viewedProfileUsername===me.username)$("profileAvatarLarge").src=me.avatar||avatarFallback(me.fullName||me.displayName||me.username);
  if($("headerUserName"))$("headerUserName").textContent=me.fullName||me.displayName||me.username;
  if($("composerUserName"))$("composerUserName").textContent=me.fullName||me.displayName||me.username;
  if($("menuAvatar"))$("menuAvatar").src=me.avatar||avatarFallback(me.fullName||me.displayName||me.username);
  if($("menuProfileName"))$("menuProfileName").textContent=me.fullName||me.displayName||me.username;
  if($("menuProfileUsername"))$("menuProfileUsername").textContent="@"+me.username;
}

async function loadChatContacts(){
  if(!token || !me)return;

  try{
    const d=await api(`/api/friends?token=${encodeURIComponent(token)}&username=${encodeURIComponent(me.username)}`);
    chatFriends=d.friends||[];
    renderUsers();
  }catch(e){
    console.error("loadChatContacts",e);
  }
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

    friendMap.set(friend.username,{
      ...friend,
      ...(live||{}),
      isOnline:!!live
    });
  }

  const all=[...friendMap.values()].sort((a,b)=>{
    const ao=a.isOnline?1:0;
    const bo=b.isOnline?1:0;
    return bo-ao ||
      String(a.fullName||a.displayName||a.username)
        .localeCompare(String(b.fullName||b.displayName||b.username),"ar");
  });

  $("usersList").innerHTML=all.length
    ? all.map(u=>{
        const avatar=u.avatar||avatarFallback(u.fullName||u.displayName||u.username);

        return `
          <button class="user-item chat-contact-item" data-user="${esc(u.username)}">
            <img class="chat-contact-avatar" src="${avatar}" alt="">
            <span class="chat-contact-copy">
              <strong>${esc(u.fullName||u.displayName||u.username)}</strong>
              <small>${lastActivityText(u)}</small>
            </span>
            <span class="presence-dot ${u.isOnline?"online":"offline"}"></span>
            <span class="contact-open-arrow">${uiIcon("chevron-left")}</span>
          </button>`;
      }).join("")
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
}

function resetMessagesInbox(){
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

  selectedUser=username;
  selectedGroup=null;
  lastConversationSignature="";

  const user=userInfo ||
    chatFriends.find(u=>u.username===username) ||
    users.find(u=>u.username===username);

  $("selectedLabel").textContent=
    user?.fullName||user?.displayName||username;

  $("messages").innerHTML="";
  $("messagesLayout")?.classList.add("has-chat");
  document.body.classList.add("chat-fullscreen-open");

  loadConversation(username);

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
      ? `<img class="chat-media-image" src="${msg.media}">`
      : msg.mediaType==="audio"
        ? `<audio class="chat-audio" controls src="${msg.media}"></audio>`
        : `<a class="chat-file-link" href="${msg.media}" target="_blank">${uiIcon("paperclip")}<span>فتح المرفق</span></a>`;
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
    ${mine?`<div class="message-read-state">${state}</div>`:""}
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
    const code=privateRoomInviteCode(msg.text);
    if(code){const button=document.createElement('button');button.type='button';button.className='message-copy';button.textContent='نسخ كود الغرفة';
      button.onclick=e=>{e.stopPropagation();copyPrivateMessage(code,button);};div.append(button);}
  }

  $("messages").appendChild(div);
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
    .map(m=>`${m.id||""}:${m.read?1:0}:${m.deliveredAt||0}`)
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

async function loadConversation(username,{silent=false}={}){
  if(!username)return;

  try{
    const d=await api(`/api/conversation?token=${encodeURIComponent(token)}&with=${encodeURIComponent(username)}`);
    const messages=d.messages||[];
    const sig=conversationSignature(messages);

    if(!silent || sig!==lastConversationSignature){
      renderConversationMessages(messages,{preserveScroll:silent});
      lastConversationSignature=sig;
    }

    if(ws?.readyState===WebSocket.OPEN){
      send({type:"read",with:username});
    }
  }catch(e){
    console.error("loadConversation",e);
  }
}


async function syncSocialState(){
  if(!token || !me || callState!=="idle" || pc)return;

  await Promise.allSettled([
    loadChatContacts(),
    loadFriendRequests(),
    selectedUser && !selectedGroup ? loadConversation(selectedUser,{silent:true}) : Promise.resolve(),
    loadNotifications()
  ]);
}

function startSocialSync(){
  clearInterval(syncTimer);
  syncTimer=setInterval(syncSocialState,8000);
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
      selectedUser="";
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
async function shareScreen(){
  if(!pc)return alert("ابدأ مكالمة أولاً");

  const ds=await navigator.mediaDevices.getDisplayMedia({video:true});
  const track=ds.getVideoTracks()[0];
  const sender=pc.getSenders().find(s=>s.track?.kind==="video");

  if(sender)await sender.replaceTrack(track);
  $("localVideo").srcObject=ds;

  track.onended=async()=>{
    const cam=localStream?.getVideoTracks()[0];
    if(sender && cam)await sender.replaceTrack(cam);
    $("localVideo").srcObject=localStream;
  };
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
    const fields={adminUsersCount:"users",adminPostsCount:"posts",adminReportsCount:"reports",adminBannedCount:"banned",adminDisabledCount:"disabled",adminActiveCount:"active",adminOnlineCount:"online",adminUsersTodayCount:"usersToday",adminPostsTodayCount:"postsToday",adminUsersWeekCount:"users7Days",adminPostsWeekCount:"posts7Days",adminArchivedCount:"archivedPosts"};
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
    if(canDelete && !owner)actions+=action("update_user","تعديل الاسم")+action(moderator?"remove_moderator":"make_moderator",moderator?"إزالة الإشراف":"＋ إضافة مشرف")+action("delete_user","🔒 حذف نهائي");
    return `<div class="admin-item"><div class="admin-item-main"><img alt="" src="${adminEscape(u.avatar||avatarFallback(u.displayName||u.username))}"><div class="admin-item-text"><strong>${adminEscape(u.displayName||u.username)}</strong><span>@${username} · ${owner?'مدير رئيسي • محمي':status}</span><span>${adminDate(u.createdAt)}</span></div></div><div class="admin-actions">${actions}</div></div>`;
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
  if(["ban","suspend","delete_post","make_moderator","remove_moderator"].includes(action) && await fbDialog({title:"تأكيد الإجراء",message:"تأكيد تنفيذ الإجراء على العنصر المحدد؟",confirmText:"تأكيد"})===null)return;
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
  if(pageId==="notificationsPage")loadNotifications();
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
    setTimeout(()=>$("userSearchInput")?.focus(),50);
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
    setTimeout(()=>$("userSearchInput")?.focus(),50);
  };
}


let logoutInProgress=false;

async function logoutCurrentAccount(){
  await window.AttaWatchRoom?.leave();
  if(logoutInProgress)return;
  logoutInProgress=true;

  const currentToken=token;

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

    if(await fbDialog({title:"تسجيل الخروج",message:"هل تريد تسجيل الخروج من تواصل العطا؟",confirmText:"تسجيل الخروج"})===null)return;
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

if($("headerFriendsBtn")){
  $("headerFriendsBtn").onclick=()=>showPage("friendsPage");
}
if($("friendsFindPeopleBtn")){
  $("friendsFindPeopleBtn").onclick=()=>{
    showPage("searchPage");
    setTimeout(()=>$("userSearchInput")?.focus(),80);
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
      $("postText").focus();
    }
  };
}

if($("postPollBtn")){
  $("postPollBtn").onclick=async()=>{
    const vals=await fbDialog({title:"إنشاء استطلاع",confirmText:"إضافة",fields:[{label:"سؤال الاستطلاع",placeholder:"اكتب سؤال الاستطلاع..."},{label:"الخيار الأول",value:"نعم"},{label:"الخيار الثاني",value:"لا"}]});
    if(!vals||!vals[0])return;
    const q=vals[0],a=vals[1]||"نعم",b=vals[2]||"لا";
    const current=$("postText").value.trim();
    $("postText").value=(current?current+"\n\n":"")+`📊 ${q}\n1) ${a}\n2) ${b}`;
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
    if(publishBtn)publishBtn.disabled=true;
    showInAppToast("جاري رفع الفيديو","انتظر حتى يكتمل الرفع قبل النشر.");
    try{
      const up=await fetch(`/api/media-upload?token=${encodeURIComponent(token)}&kind=video&name=${encodeURIComponent(f.name||"video.mp4")}`,{
        method:"POST",
        headers:{"content-type":f.type||"application/octet-stream"},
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
    $("profileName").textContent=p.fullName||p.displayName||p.username;
    $("profileUsername").textContent=""; $("profileUsername").hidden=true; $("profileUsername").style.display="none";
    $("profileBio").textContent=p.bio||"لا توجد نبذة بعد";
    const coverImg=$("profileCoverImage");
    if(coverImg){
      if(p.cover){ coverImg.src=p.cover; coverImg.classList.remove("hidden"); }
      else{ coverImg.removeAttribute("src"); coverImg.classList.add("hidden"); }
    }
    $("friendsCount").textContent=d.friendCount||0;

    $("friendActionBtn").classList.toggle("hidden", self || d.blockRestricted || (d.friendState==="none" && p.allowFriendRequests===false));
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
const postMediaUI={catalogue:new Map(),playlist:[],index:0,kind:"image",root:null,panel:null,session:null,viewerOpen:false,controls:true,hideTimer:0,panelSerial:0,zoom:1,panX:0,panY:0};
function postTotalReactionCount(post){
  if(Number.isFinite(post.reactionCount))return Math.max(0,post.reactionCount);
  const names=new Set(post.likes||[]);
  for(const list of Object.values(post.reactions||{}))if(Array.isArray(list))for(const name of list)names.add(name);
  return names.size;
}
function currentMediaPost(){return postMediaUI.playlist[postMediaUI.index]||null;}

/** Share only public HTTPS reels; don't expose session credentials or local data URLs. */
function externalReelUrl(post){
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
  const note=postMediaUI.root?.querySelector('.post-media-error');
  if(!url){if(note)note.textContent="هذا الفيديو ليس له رابط عام قابل للمشاركة.";return;}
  try{
    if(navigator.share){await navigator.share({title:"AL-ATTA Media",url});return;}
    if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(url);
      if(note)note.textContent="تم نسخ رابط الفيديو للمشاركة.";return;}
    const copyVals=await fbDialog({title:"رابط الفيديو",confirmText:"نسخ الرابط",fields:[{label:"انسخ الرابط وشاركه",value:url,readonly:true}]});
    if(copyVals!==null){try{await navigator.clipboard.writeText(url);if(note)note.textContent="تم نسخ رابط الفيديو للمشاركة.";}catch(_){}}
  }catch(error){
    if(error?.name!=="AbortError"&&note)note.textContent="تعذر فتح المشاركة. انسخ الرابط وأعد المحاولة.";
  }
}

function mediaLayerState(panel=null){return {session:postMediaUI.session,viewer:postMediaUI.viewerOpen,panel};}
function pushMediaHistory(panel=null){history.pushState({...history.state,attaPostMedia:mediaLayerState(panel)},"");}
function postMediaBack(){history.back();}
function refreshMediaBody(){document.body.classList.toggle("post-media-open",postMediaUI.viewerOpen||!!postMediaUI.panel);}
function setMediaControls(show){
  postMediaUI.controls=show;
  postMediaUI.root?.classList.toggle("controls-hidden",!show);
  clearTimeout(postMediaUI.hideTimer);
  const video=postMediaUI.root?.querySelector("video");
  if(show&&postMediaUI.viewerOpen&&postMediaUI.kind==="video"&&video&&!video.paused&&!postMediaUI.panel){
    postMediaUI.hideTimer=setTimeout(()=>setMediaControls(false),2500);
  }
}
function updateMediaStats(id,data){
  const post=postMediaUI.catalogue.get(id);
  for(const item of [post,...postMediaUI.playlist.filter(p=>p.id===id)])if(item){item.reactionCount=data.reactionCount??item.reactionCount;item.commentCount=data.commentCount??item.commentCount;item.myReaction=data.myReaction??item.myReaction;}
  if(currentMediaPost()?.id!==id||!postMediaUI.viewerOpen)return;
  const root=postMediaUI.root;
  root.querySelector('[data-media-people]').textContent=String(postTotalReactionCount(post||data));
  root.querySelector('[data-media-comments]').innerHTML=iconComment()+`<span>${Number(data.commentCount??post?.commentCount??0)}</span>`;
  root.querySelector('[data-media-react]').classList.toggle("active",!!(data.myReaction??post?.myReaction));
}
function closePostPanel(){
  postMediaUI.panelSerial++;
  postMediaUI.panel?.remove();postMediaUI.panel=null;
  refreshMediaBody();setMediaControls(true);
  if(postMediaUI.viewerOpen)postMediaUI.root?.focus();
}
function closePostViewer(){
  postMediaUI.viewerOpen=false;postMediaUI.wasFullscreen=false;clearTimeout(postMediaUI.hideTimer);
  const video=postMediaUI.root?.querySelector("video");
  if(video){video.pause();video.removeAttribute("src");video.load();}
  if(postMediaUI.root)postMediaUI.root.hidden=true;
  if(document.fullscreenElement===postMediaUI.root)postMediaUI.exitPromise=document.exitFullscreen?.().catch(()=>{});
  refreshMediaBody();postMediaUI.previousFocus?.focus?.();
}
function resetPostMedia(){closePostPanel();closePostViewer();postMediaUI.catalogue.clear();postMediaUI.playlist=[];postMediaUI.session=null;}
window.addEventListener("popstate",event=>{
  if(!postMediaUI.viewerOpen&&!postMediaUI.panel)return;
  const target=event.state?.attaPostMedia;
  if(!target||target.session!==postMediaUI.session){closePostPanel();closePostViewer();postMediaUI.session=null;return;}
  if(!target.panel)closePostPanel();
  if(!target.viewer)closePostViewer();
});
document.addEventListener("fullscreenchange",()=>{
  if(document.fullscreenElement===postMediaUI.root){postMediaUI.wasFullscreen=true;return;}
  if(postMediaUI.wasFullscreen){postMediaUI.wasFullscreen=false;if(postMediaUI.viewerOpen)postMediaBack();}
});
function needsPostReader(text){return text.length>500||(text.match(/\n/g)||[]).length>8;}
function postTextPreview(text){return Array.from(text).slice(0,320).join('').split('\n').slice(0,6).join('\n').trimEnd();}
function renderPostText(post,classes='post-text reference-post-text'){
  const text=youtubePostInfo(post.text).text;if(!text)return '';
  if(!needsPostReader(text))return `<div class="${classes}">${esc(text)}</div>`;
  return `<button type="button" class="${classes} post-text-preview" data-read-post="${esc(post.id)}"><span>${esc(postTextPreview(text))}…</span><strong>قراءة المنشور كاملًا</strong></button>`;
}
function bindPostMedia(posts,scope){
  for(const post of posts){postMediaUI.catalogue.set(post.id,post);if(post.sharedPost)postMediaUI.catalogue.set(post.sharedPost.id,post.sharedPost);}
  scope.querySelectorAll("[data-read-post]").forEach(button=>button.onclick=()=>openPostPanel(button.dataset.readPost,"text"));
  scope.querySelectorAll('[data-open-post-media]').forEach(el=>{
    const open=()=>openPostMedia(el.dataset.openPostMedia,el.dataset.mediaKind||"image",posts);
    el.onclick=open;
    if(el.tagName==="IMG"){el.setAttribute("role","button");el.tabIndex=0;el.onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();open();}};}
  });
  scope.querySelectorAll('[data-post-people]').forEach(button=>button.onclick=()=>openPostPanel(button.dataset.postPeople,"reactions"));
  scope.querySelectorAll('[data-post-comments]').forEach(button=>button.onclick=()=>openPostPanel(button.dataset.postComments,"comments"));
}
function createPostMediaRoot(){
  if(postMediaUI.root)return postMediaUI.root;
  const root=document.createElement("section");root.id="postMediaViewer";root.className="post-media-viewer";root.hidden=true;root.tabIndex=-1;
  root.setAttribute("role","dialog");root.setAttribute("aria-modal","true");root.setAttribute("aria-label","وسائط المنشور");
  root.innerHTML=`<div class="post-media-stage"><img alt="صورة المنشور" draggable="false"><video playsinline preload="metadata"></video></div>
    <button class="post-media-play" aria-label="تشغيل الفيديو">${uiIcon("play")}</button>
    <div class="post-media-tools"><div class="post-media-error" role="status"></div><input class="post-media-progress" type="range" min="0" max="1000" value="0" aria-label="موضع تشغيل الفيديو">
    <div class="post-media-actions"><button data-media-react aria-label="إعجاب">${iconHeart()}</button><button data-media-people aria-label="عرض أصحاب التفاعلات">0</button><button data-media-comments aria-label="عرض التعليقات">${iconComment()}<span>0</span></button><button data-media-external-share aria-label="مشاركة الفيديو خارج التطبيق">${iconShare()}</button></div></div>
    <button class="post-media-accessible-close" aria-label="الرجوع إلى المنشورات">الرجوع</button>`;
  document.body.append(root);postMediaUI.root=root;
  const video=root.querySelector("video"),play=root.querySelector(".post-media-play"),range=root.querySelector("input"),stage=root.querySelector(".post-media-stage"),image=root.querySelector("img");
  play.onclick=async()=>{if(video.paused){if(video.error)video.load();if(video.ended)video.currentTime=0;try{await video.play()}catch{root.querySelector('.post-media-error').textContent="تعذر تشغيل الفيديو. تحقق من الاتصال ثم حاول مجددًا.";}}else video.pause();setMediaControls(true);};
  video.addEventListener("play",()=>{root.querySelector('.post-media-error').textContent="";play.textContent="Ⅱ";play.setAttribute("aria-label","إيقاف مؤقت");root.classList.add("playing");setMediaControls(true);});
  video.addEventListener("pause",()=>{play.innerHTML=uiIcon("play");play.setAttribute("aria-label","تشغيل الفيديو");root.classList.remove("playing");setMediaControls(true);});
  video.addEventListener("ended",()=>setMediaControls(true));
  video.addEventListener("error",()=>{if(postMediaUI.viewerOpen&&postMediaUI.kind==="video"){root.querySelector('.post-media-error').textContent="تعذر تحميل الفيديو. تحقق من الاتصال ثم حاول مجددًا.";setMediaControls(true);}});
  video.addEventListener("timeupdate",()=>{range.value=Number.isFinite(video.duration)&&video.duration>0?Math.round(video.currentTime/video.duration*1000):0;});
  range.oninput=()=>{if(Number.isFinite(video.duration)&&video.duration>0)video.currentTime=Number(range.value)/1000*video.duration;};
  root.querySelector('[data-media-react]').onclick=async e=>{
    const post=currentMediaPost();if(!post)return;const button=e.currentTarget;button.disabled=true;
    try{const data=await api('/api/post-react',{method:'POST',body:JSON.stringify({token,postId:post.id,reaction:"like",remove:post.myReaction==="like"})});updateMediaStats(post.id,data);await loadPosts();}
    catch(error){root.querySelector('.post-media-error').textContent=error.message;setMediaControls(true);}finally{button.disabled=false;}
  };
  root.querySelector('[data-media-people]').onclick=()=>openPostPanel(currentMediaPost().id,"reactions");
  root.querySelector('[data-media-comments]').onclick=()=>openPostPanel(currentMediaPost().id,"comments");
  root.querySelector('[data-media-external-share]').onclick=shareReelExternally;
  root.querySelector('.post-media-accessible-close').onclick=postMediaBack;
  const points=new Map();let down=null,pinch=0,baseZoom=1,moved=false,wasPinch=false;
  function transformImage(){
    const bounds=stage.getBoundingClientRect();
    postMediaUI.panX=Math.max(-bounds.width*(postMediaUI.zoom-1)/2,Math.min(bounds.width*(postMediaUI.zoom-1)/2,postMediaUI.panX));
    postMediaUI.panY=Math.max(-bounds.height*(postMediaUI.zoom-1)/2,Math.min(bounds.height*(postMediaUI.zoom-1)/2,postMediaUI.panY));
    image.style.transform=`translate(${postMediaUI.panX}px,${postMediaUI.panY}px) scale(${postMediaUI.zoom})`;
  }
  stage.addEventListener("pointerdown",e=>{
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
    if(wasPinch||points.size||!down)return;
    const dy=e.clientY-down.y,dx=e.clientX-down.x;
    if(postMediaUI.kind==="video"&&Math.abs(dy)>80&&Math.abs(dy)>Math.abs(dx)*1.5){changePostVideo(dy<0?1:-1);}
    else if(!moved)setMediaControls(!postMediaUI.controls);
    down=null;
  });
  stage.addEventListener("pointercancel",()=>{points.clear();down=null;wasPinch=false;});
  image.ondblclick=()=>{postMediaUI.zoom=postMediaUI.zoom>1?1:2;postMediaUI.panX=0;postMediaUI.panY=0;transformImage();};
  root.addEventListener("keydown",e=>{
    if(e.key==="Escape"){e.preventDefault();postMediaBack();}
    if(!postMediaUI.panel&&postMediaUI.kind==="video"&&["ArrowUp","ArrowDown"].includes(e.key)){e.preventDefault();changePostVideo(e.key==="ArrowUp"?1:-1);}
    if(e.key==="Tab"){
      const host=postMediaUI.panel||root,items=[...host.querySelectorAll('button:not(:disabled),input:not(:disabled)')].filter(x=>x.offsetParent!==null);
      const first=items[0],last=items.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
    }
  });
  return root;
}
function renderPostMedia(autoplay=false){
  const post=currentMediaPost(),root=postMediaUI.root;if(!post||!root)return;
  const video=root.querySelector("video"),image=root.querySelector("img");
  video.pause();root.querySelector('.post-media-error').textContent="";
  postMediaUI.zoom=1;postMediaUI.panX=0;postMediaUI.panY=0;image.style.transform="";
  root.dataset.postId=post.id;root.dataset.kind=postMediaUI.kind;
  const isVideo=postMediaUI.kind==="video";video.hidden=!isVideo;image.hidden=isVideo;
  root.querySelector('.post-media-play').hidden=!isVideo;root.querySelector('.post-media-progress').hidden=!isVideo;
  root.querySelector('[data-media-external-share]').hidden=!isVideo;
  if(isVideo){image.removeAttribute('src');video.src=post.video;video.load();if(autoplay)video.play().catch(()=>setMediaControls(true));}
  else{video.removeAttribute('src');video.load();image.src=post.image;}
  updateMediaStats(post.id,{reactionCount:postTotalReactionCount(post),commentCount:post.commentCount||post.comments?.length||0,myReaction:post.myReaction||""});
  setMediaControls(true);
}
function changePostVideo(delta){
  const next=postMediaUI.index+delta;if(next<0||next>=postMediaUI.playlist.length)return;
  const wasPlaying=!postMediaUI.root.querySelector('video').paused;
  postMediaUI.index=next;renderPostMedia(wasPlaying);
}
function openPostMedia(id,kind,posts){
  const post=postMediaUI.catalogue.get(id);if(!post||!post[kind])return;
  const root=createPostMediaRoot();
  document.querySelectorAll('video').forEach(v=>v.pause());
  postMediaUI.previousFocus=document.activeElement;postMediaUI.session=Date.now()+":"+Math.random();
  postMediaUI.playlist=posts.filter(p=>p[kind]);postMediaUI.index=postMediaUI.playlist.findIndex(p=>p.id===id);postMediaUI.kind=kind;
  if(postMediaUI.index<0)return;
  postMediaUI.viewerOpen=true;root.hidden=false;refreshMediaBody();pushMediaHistory();renderPostMedia();root.focus();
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
    for(const paragraph of text.split('\n\n')){const p=document.createElement('p');p.textContent=paragraph;rows.append(p);}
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
        row.innerHTML=`<button class="post-interaction-profile"><img alt="" src="${esc(person.avatar||avatarFallback(name))}"><strong>${esc(name)}</strong></button>${kind==='comments'?`<p>${esc(item.text)}</p>`:`<span>${esc(reactionEmoji[item.reaction]||'👍')}</span>`}`;
        row.querySelector('button').disabled=!!person.anonymous;
        row.querySelector('button').onclick=()=>{
          closePostPanel();closePostViewer();postMediaUI.session=null;
          history.replaceState({...history.state,attaPostMedia:null},'');openUserProfile(person.username);
        };
        if(kind==='comments')for(const reply of item.replies||[]){const text=document.createElement('p');text.className='post-interaction-reply';text.textContent=(reply.authorInfo?.fullName||reply.author)+': '+reply.text;row.append(text);}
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

async function loadProfilePosts(username){
  const listEl=$("profilePostsList");
  const countEl=$("profilePostsCount");
  if(!listEl)return;
  listEl.innerHTML='<div class="profile-post-empty">جاري تحميل المنشورات...</div>';
  try{
    const d=await api(`/api/posts?token=${encodeURIComponent(token)}&limit=20`);
    const posts=(d.posts||[]).filter(p=>String(p.author||"").toLowerCase()===String(username||"").toLowerCase());
    if(countEl)countEl.textContent=posts.length;
    if(!posts.length){
      listEl.innerHTML='<div class="profile-post-empty">لا توجد منشورات لهذا الحساب حتى الآن.</div>';
      return;
    }
    listEl.innerHTML=posts.map(post=>{
      const a=post.authorInfo||{username:post.author,displayName:post.author};
      const avatar=a.avatar||avatarFallback(a.fullName||a.displayName||a.username);
      const reactionCount=postTotalReactionCount(post);
      const commentCount=post.commentCount||0;
      return `<article class="profile-post-card" data-profile-post="${esc(post.id)}">
        <button class="profile-post-head profile-link-button" data-open-profile="${esc(a.username)}">
          <img src="${avatar}" alt="">
          <span><strong>${esc(a.fullName||a.displayName||a.username)}</strong><small>@${esc(a.username)} • ${timeAgoAr(post.createdAt)}</small></span>
        </button>
        ${renderPostText(post,"profile-post-text")}
        ${youtubePostFrame(post)}
        ${post.image?`<img class="profile-post-image" data-open-post-media="${esc(post.id)}" data-media-kind="image" loading="lazy" decoding="async" src="${esc(post.image)}" alt="صورة المنشور">`:""}
        ${post.video?`<button class="post-video-preview" data-open-post-media="${esc(post.id)}" data-media-kind="video" aria-label="فتح الفيديو"><video muted playsinline preload="metadata" src="${esc(post.video)}"></video><span class="post-video-play">${uiIcon("play")}</span></button>`:""}
        ${post.sharedPost?`<div class="shared-post-box"><div class="shared-post-head">@${esc(post.sharedPost.authorInfo?.username||post.sharedPost.author)}</div>${renderPostText(post.sharedPost)}
          ${youtubePostFrame(post.sharedPost)}${post.sharedPost.image?`<img loading="lazy" decoding="async" src="${post.sharedPost.image}" class="shared-post-image" alt="">`:""}</div>`:""}
        <div class="profile-post-footer"><div class="profile-post-stats"><button data-post-people="${esc(post.id)}" aria-label="عرض المعجبين والمتفاعلين">${iconHeart()} ${reactionCount} <span>المتفاعلون</span></button><button data-post-comments="${esc(post.id)}" aria-label="عرض أصحاب التعليقات">${iconComment()} ${commentCount} <span>التعليقات</span></button></div><button class="profile-post-open" data-profile-post-open="${esc(post.id)}">عرض المنشور</button></div>
      </article>`;
    }).join("");
    bindProfileLinks();
    bindPostMedia(posts,listEl);
    document.querySelectorAll("[data-profile-post-open]").forEach(btn=>{
      btn.onclick=async()=>{
        showPage("homePage");
        await loadPosts();
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        const id=String(btn.dataset.profilePostOpen||"");
        const post=[...document.querySelectorAll("[data-post]")].find(el=>String(el.dataset.post||"")===id);
        if(post){
          post.classList.add("notification-target-highlight");
          post.scrollIntoView({behavior:"smooth",block:"center"});
          setTimeout(()=>post.classList.remove("notification-target-highlight"),2600);
        }
      };
    });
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
      <button class="person-main" data-open-profile="${esc(u.username)}"><img src="${a}"><span><strong>${esc(u.fullName||u.displayName||u.username)}</strong><small>@${esc(u.username)}</small></span></button>
      <div class="person-actions"><button class="gold-mini" data-accept-friend="${esc(u.username)}">تأكيد</button><button class="dark-mini" data-decline-friend="${esc(u.username)}">حذف</button></div>
    </div>`;
  }).join(""):`<div class="empty-line">لا توجد طلبات صداقة جديدة.</div>`;

  if($("friendRequestsCount"))$("friendRequestsCount").textContent=list.length;
  if($("friendRequestsList"))$("friendRequestsList").innerHTML=markup;
  if($("friendsPageRequestsCount"))$("friendsPageRequestsCount").textContent=list.length;
  if($("friendsPageRequestsList"))$("friendsPageRequestsList").innerHTML=markup;

  if($("headerFriendBadge")){
    $("headerFriendBadge").textContent=list.length;
    $("headerFriendBadge").classList.toggle("hidden",list.length===0);
  }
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
    return `<button class="friend-card" data-open-profile="${esc(u.username)}"><img src="${a}"><span><strong>${esc(u.fullName||u.displayName||u.username)}</strong><small>@${esc(u.username)}</small></span></button>`;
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
$("messageProfileBtn").onclick=()=>{
  selectedUser=viewedProfileUsername;selectedGroup=null;
  $("selectedLabel").textContent=selectedUser;
  showPage("messagesPage");loadConversation(selectedUser);
};
$("myProfileBtn").onclick=()=>{viewedProfileUsername=me.username;renderProfilePage(me.username)};
$("friendsStatBtn").onclick=()=>$("friendsSection").scrollIntoView({behavior:"smooth"});

let notificationPostTarget="";
async function loadPosts(){
  if(!token)return;
  if(!$("postsFeed").children.length)$("postsFeed").innerHTML='<div class="native-load-state" role="status">جاري تحميل المنشورات...</div>';
  try{
    const d=await api(`/api/posts?token=${encodeURIComponent(token)}&limit=20`);
    const posts=(d.posts||[]).slice(0,20);
    if(notificationPostTarget){
      const result=await api(`/api/post?token=${encodeURIComponent(token)}&postId=${encodeURIComponent(notificationPostTarget)}`);
      const index=posts.findIndex(p=>String(p.id)===String(result.post.id));
      if(index>=0)posts.splice(index,1);posts.unshift(result.post);
    }

    const shareCounts={};
    posts.forEach(p=>{
      if(p.sharedPostId)shareCounts[p.sharedPostId]=(shareCounts[p.sharedPostId]||0)+1;
    });

    $("postsFeed").innerHTML=posts.length?posts.map(post=>{
      const a=post.authorInfo||{username:post.author,displayName:post.author};
      const avatar=a.avatar||avatarFallback(a.fullName||a.displayName||a.username);
      const likeCount=postTotalReactionCount(post);
      const commentCount=post.commentCount||0;
      const shareCount=shareCounts[post.id]||0;
      const comments=(post.comments||[]).slice(-5).map(c=>{
        const commentAvatar=c.authorInfo?.avatar||avatarFallback(c.authorInfo?.fullName||c.authorInfo?.displayName||c.author);
        const replies=(c.replies||[]).map(r=>{
          const replyAvatar=r.authorInfo?.avatar||avatarFallback(r.authorInfo?.fullName||r.authorInfo?.displayName||r.author);
          return `<div class="comment-reply"><img class="comment-avatar" src="${esc(replyAvatar)}" alt=""><div class="comment-bubble"><strong>${esc(r.authorInfo?.fullName||r.authorInfo?.displayName||r.author)}</strong> ${esc(r.text)}</div></div>`;
        }).join("");

        return `<div class="comment-row">
          <img class="comment-avatar" src="${esc(commentAvatar)}" alt="">
          <div class="comment-main">
            <div class="comment-bubble"><strong>${esc(c.authorInfo?.fullName||c.authorInfo?.displayName||c.author)}</strong> ${esc(c.text)}</div>
            <button class="reply-open-btn" data-reply-open="${c.id}" data-post-id="${post.id}">رد</button>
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
            <img src="${avatar}" class="avatar" alt="">
            <span class="reference-post-meta">
              <strong>${esc(a.fullName||a.displayName||a.username)}</strong>
              <small>@${esc(a.username)} <i>•</i> ${timeAgoAr(post.createdAt)} <span class="globe-inline">${iconGlobe()}</span></small>
            </span>
          </button>
          <span class="fb-lite-post-menu-wrap"><button class="post-menu-btn" type="button" data-post-menu="${post.id}" aria-label="المزيد" aria-haspopup="menu">${iconDots()}</button><span class="fb-lite-post-menu hidden" role="menu">${post.author===me?.username?`<button type="button" data-delete-post="${post.id}">حذف المنشور</button>`:'' }<button type="button" data-report-post="${post.id}">إبلاغ عن المنشور</button></span></span>
        </div>
        ${renderPostText(post)}
        ${youtubePostFrame(post)}
        ${post.image?`<img class="post-image reference-post-image" data-open-post-media="${esc(post.id)}" data-media-kind="image" loading="lazy" decoding="async" src="${esc(post.image)}" alt="صورة المنشور">`:""}
        ${post.video?`<button class="post-video-preview" data-open-post-media="${esc(post.id)}" data-media-kind="video" aria-label="فتح الفيديو"><video muted playsinline preload="metadata" src="${esc(post.video)}"></video><span class="post-video-play">${uiIcon("play")}</span></button>`:""}
        ${post.sharedPost?`
        <div class="shared-post-box">
          <div class="shared-post-head">@${esc(post.sharedPost.authorInfo?.username||post.sharedPost.author)}</div>
          ${renderPostText(post.sharedPost)}
          ${youtubePostFrame(post.sharedPost)}
          ${post.sharedPost.image?`<img loading="lazy" decoding="async" src="${post.sharedPost.image}" class="shared-post-image" alt="">`:""}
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
    }).join(""):`<div class="empty-card">لا توجد منشورات بعد.</div>`;

    bindProfileLinks();
    bindPostMedia(posts,$("postsFeed"));

    document.querySelectorAll("[data-like]").forEach(btn=>{
      btn.onclick=async()=>{
        try{
          await api("/api/post-like",{method:"POST",body:JSON.stringify({token,postId:btn.dataset.like})});
          await loadPosts();
        }catch(e){alert(e.message)}
      };
    });

    document.querySelectorAll("[data-comment-send]").forEach(btn=>{
      btn.onclick=async()=>{
        const id=btn.dataset.commentSend;
        const input=document.querySelector(`[data-comment-input="${id}"]`);
        const text=input.value.trim();
        if(!text)return;
        try{
          await api("/api/post-comment",{method:"POST",body:JSON.stringify({token,postId:id,text})});
          await loadPosts();
        }catch(e){alert(e.message)}
      };
    });

    // يفتح عدّاد التعليقات العارض المقسّم إلى صفحات الموجود أصلًا،
    // بما فيه الأسماء والصور ومربع التعليق عبر bindPostMedia.

    document.querySelectorAll("[data-post-menu]").forEach(btn=>{
      btn.onclick=e=>{
        e.stopPropagation();
        const menu=btn.parentElement?.querySelector(".fb-lite-post-menu");
        document.querySelectorAll(".fb-lite-post-menu").forEach(m=>{if(m!==menu)m.classList.add("hidden")});
        menu?.classList.toggle("hidden");
      };
    });

    document.querySelectorAll("[data-focus-comment]").forEach(btn=>{
      btn.onclick=()=>openPostPanel(btn.dataset.focusComment,"comments");
    });

    document.querySelectorAll("[data-react-main]").forEach(btn=>{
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
          await loadPosts();
        }catch(e){alert(e.message)}
      };

      // النقر بالزر الأيمن على الكمبيوتر يفتح منتقي التفاعلات كاملًا.
      btn.oncontextmenu=(e)=>{
        e.preventDefault();
        document.querySelector(`[data-reaction-picker="${btn.dataset.reactMain}"]`)?.classList.toggle("hidden");
      };
    });


    document.querySelectorAll("[data-react-main]").forEach(btn=>{
      let holdTimer=null,held=false,startPoint=null;
      btn.addEventListener("click",e=>{if(held){e.preventDefault();e.stopImmediatePropagation();held=false;}},true);
      btn.addEventListener("pointerdown",e=>{
        held=false;startPoint={x:e.clientX,y:e.clientY};
        holdTimer=setTimeout(()=>{held=true;
          const picker=document.querySelector(`[data-reaction-picker="${btn.dataset.reactMain}"]`);
          if(picker)picker.classList.remove("hidden");
          holdTimer=null;
        },550);
      });
      btn.addEventListener("pointermove",e=>{if(startPoint&&Math.hypot(e.clientX-startPoint.x,e.clientY-startPoint.y)>10&&holdTimer){clearTimeout(holdTimer);holdTimer=null;}});
      ["pointerup","pointercancel","pointerleave"].forEach(evt=>btn.addEventListener(evt,()=>{
        if(holdTimer){clearTimeout(holdTimer);holdTimer=null;}
      }));
    });

    document.querySelectorAll("[data-react]").forEach(btn=>{
      btn.onclick=async()=>{
        try{
          await api("/api/post-react",{method:"POST",body:JSON.stringify({
            token,
            postId:btn.dataset.react,
            reaction:btn.dataset.reaction
          })});
          await loadPosts();
        }catch(e){alert(e.message)}
      };
    });

    document.querySelectorAll("[data-save-post]").forEach(btn=>{
      btn.onclick=async()=>{
        try{
          const d=await api("/api/post-save",{method:"POST",body:JSON.stringify({token,postId:btn.dataset.savePost})});
          btn.classList.toggle("active",!!d.saved); const span=btn.querySelector("span"); if(span) span.textContent=d.saved?"محفوظ":"حفظ";
        }catch(e){alert(e.message)}
      };
    });

    document.querySelectorAll("[data-share-post]").forEach(btn=>{
      btn.onclick=async()=>{
        const shareVals=await fbDialog({title:"مشاركة المنشور",confirmText:"مشاركة",fields:[{label:"تعليق على المشاركة (اختياري)",placeholder:"اكتب تعليقًا..."}]});
        if(shareVals===null)return;
        const text=shareVals[0]||"";
        try{
          await api("/api/post-share",{method:"POST",body:JSON.stringify({token,postId:btn.dataset.sharePost,text})});
          await loadPosts();
        }catch(e){alert(e.message)}
      };
    });

    document.querySelectorAll("[data-report-post]").forEach(btn=>{
      btn.onclick=async()=>{
        const reportVals=await fbDialog({title:"الإبلاغ عن المنشور",confirmText:"إرسال البلاغ",fields:[{label:"سبب الإبلاغ",placeholder:"اكتب سبب الإبلاغ..."}]});
        const reason=reportVals?.[0];
        if(!reason)return;
        try{
          await api("/api/report",{method:"POST",body:JSON.stringify({
            token,targetType:"post",targetId:btn.dataset.reportPost,reason
          })});
          showInAppToast("تم إرسال البلاغ","شكرًا، سنراجع المنشور.");
        }catch(e){alert(e.message)}
      };
    });

    document.querySelectorAll("[data-delete-post]").forEach(btn=>{
      btn.onclick=async()=>{
        if(await fbDialog({title:"حذف المنشور",message:"هل تريد حذف هذا المنشور نهائيًا؟",confirmText:"حذف"})===null)return;
        try{
          await api("/api/post-delete",{method:"POST",body:JSON.stringify({token,postId:btn.dataset.deletePost})});
          showInAppToast("تم حذف المنشور","");
          await loadPosts();
        }catch(e){alert(e.message)}
      };
    });

    document.querySelectorAll("[data-reply-open]").forEach(btn=>{
      btn.onclick=()=>{
        document.querySelector(`[data-reply-box="${btn.dataset.replyOpen}"]`)?.classList.toggle("hidden");
      };
    });

    document.querySelectorAll("[data-reply-send]").forEach(btn=>{
      btn.onclick=async()=>{
        const input=document.querySelector(`[data-reply-input="${btn.dataset.replySend}"]`);
        const text=input?.value.trim();
        if(!text)return;
        try{
          await api("/api/comment-reply",{method:"POST",body:JSON.stringify({
            token,
            postId:btn.dataset.postId,
            commentId:btn.dataset.replySend,
            text
          })});
          await loadPosts();
        }catch(e){alert(e.message)}
      };
    });

  }catch(e){
    $("postsFeed").innerHTML=`<div class="empty-card" role="alert">${esc(e.message)} <button class="native-button" id="retryFeedBtn">إعادة المحاولة</button></div>`;
    $("retryFeedBtn").onclick=()=>loadPosts();
  }
}

$("postImageInput").onchange=e=>{
  const f=e.target.files?.[0];
  if(!f)return;
  const r=new FileReader();
  r.onload=()=>{
    postImageData=String(r.result||"");
    $("postImagePreview").src=postImageData;
    $("postImagePreviewWrap").classList.remove("hidden");
  };
  r.readAsDataURL(f);
};

$("publishPostBtn").onclick=async()=>{
  if(postVideoUploading)return alert("انتظر حتى يكتمل رفع الفيديو أولاً");
  const text=$("postText").value.trim();
  if(!text && !postImageData && !postVideoData && !postVideoUrl)return alert("اكتب منشورًا أو أضف صورة أو فيديو");
  try{
    await api("/api/posts",{method:"POST",body:JSON.stringify({token,text,image:postImageData,video:postVideoUrl||postVideoData})});
    $("postText").value="";
    $("postImageInput").value="";
    if($("postVideoInput"))$("postVideoInput").value="";
    postImageData="";postVideoData="";postVideoUrl="";
    $("postImagePreviewWrap").classList.add("hidden");
    $("postVideoPreviewWrap")?.classList.add("hidden");
    if($("postVideoPreview"))$("postVideoPreview").removeAttribute("src");
    await loadPosts();
  }catch(e){alert(e.message)}
};

async function searchUsers(){
  const q=$("userSearchInput").value.trim();
  try{
    const d=await api(`/api/users?token=${encodeURIComponent(token)}&q=${encodeURIComponent(q)}`);
    const found=(d.users||[]).filter(u=>u.username!==me?.username);

    $("searchResults").innerHTML=found.length?found.map(u=>`
      <div class="user-search-card">
        <img src="${u.avatar||avatarFallback(u.fullName||u.displayName||u.username)}" class="avatar" alt="">
        <div>
          <strong>${esc(u.fullName||u.displayName||u.username)}</strong>
          <small>@${esc(u.username)}</small>
        </div>
        <div class="user-search-actions">
          ${u.allowFriendRequests!==false && u.friendState==="none"?`<button class="gold-mini" data-search-friend="${esc(u.username)}">إضافة صديق</button>`:""}
          <button class="dark-mini" data-open-profile="${esc(u.username)}">الملف</button>
          ${u.friendState==="friends"?`<button class="dark-mini" data-message-user="${esc(u.username)}">رسالة</button>`:""}
        </div>
      </div>
    `).join(""):`<div class="empty-card">لا توجد نتائج</div>`;
    bindProfileLinks();

    document.querySelectorAll("[data-search-friend]").forEach(btn=>{
      btn.onclick=async()=>{
        try{
          await api("/api/friend-request",{method:"POST",body:JSON.stringify({
            token,username:btn.dataset.searchFriend
          })});
          btn.textContent="تم إرسال الطلب";
          btn.disabled=true;
        }catch(e){alert(e.message)}
      };
    });

    document.querySelectorAll("[data-message-user]").forEach(btn=>{
      btn.onclick=()=>{
        const username=btn.dataset.messageUser;
        const friend=chatFriends.find(u=>u.username===username);

        if(!friend){
          return alert("يجب أن يكون المستخدم ضمن أصدقائك لبدء محادثة.");
        }

        showPage("messagesPage");
        openDirectChat(username,friend);
      };
    });
  }catch(e){alert(e.message)}
}

$("userSearchBtn").onclick=searchUsers;
$("userSearchInput").onkeydown=e=>{if(e.key==="Enter")searchUsers()};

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
      const sender=esc(n.fromName||n.from||"تواصل العطا");
      const labels={
        like:`أعجب ${sender} بمنشورك`,
        reaction:`تفاعل ${sender} مع منشورك`,
        follow:`بدأ ${sender} بمتابعتك`,
        "friend-request":`أرسل ${sender} لك طلب صداقة`,
        "friend-accepted":`قبل ${sender} طلب الصداقة`,
        share:`شارك ${sender} منشورك`,
        "new-post":`نشر ${sender} منشورًا جديدًا`
      };
      const label=labels[n.type]||`علّق ${sender} على منشورك${n.text?`: ${esc(n.text)}`:""}`;
      const hint=n.postId?"اضغط لعرض المنشور":(n.type==="friend-request"?"اضغط لعرض طلبات الصداقة":(["friend-accepted","follow"].includes(n.type)?"اضغط لعرض الحساب":""));
      const typeIcons={like:"heart",reaction:"smile",follow:"user-plus","friend-request":"users","friend-accepted":"check",share:"share","new-post":"image"};
      return `<button type="button" class="notification-card smart-notification-card ${n.read?"read":"unread"}" data-notification-id="${esc(n.id||"")}" data-notification-post="${esc(n.postId||"")}" data-notification-type="${esc(n.type||"")}" data-notification-from="${esc(n.from||"")}">
        <span class="notification-avatar-wrap"><img src="${esc(n.fromAvatar||n.avatar||avatarFallback(n.fromName||n.from||"تواصل العطا"))}" alt=""><span class="notification-type-badge">${uiIcon(typeIcons[n.type]||"message-circle")}</span></span>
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
    const badge=$("headerNotifyBadge");
    if(badge){
      badge.textContent=unread>99?"99+":String(unread);
      badge.classList.toggle("hidden",unread===0);
    }
    ["fbLiteNotifyBadge","railNotifyBadge"].forEach(id=>{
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



async function loadStories(){
  if(!token)return;
  try{
    const d=await api(`/api/stories?token=${encodeURIComponent(token)}`);
    const stories=d.stories||[];

    const renderFeedStory=s=>{
      const u=s.authorInfo||{username:s.author};
      const avatar=u.avatar||avatarFallback(u.displayName||u.username);
      const cover=s.media||avatar;
      return `<button class="inbox-story fb-lite-story-card" data-story="${esc(s.id)}" type="button"><img class="fb-lite-story-cover" src="${esc(cover)}" alt=""><img class="fb-lite-story-avatar" src="${esc(avatar)}" alt=""><small>${esc(u.displayName||u.username)}</small></button>`;
    };
    const ownAvatar=me?.avatar||avatarFallback(me?.fullName||me?.displayName||me?.username);
    const renderStoriesInto=(strip,addId)=>{
      if(!strip)return;
      const add=`<button id="${addId}" class="inbox-story fb-lite-story-card fb-lite-create-story" type="button"><img class="fb-lite-story-cover" src="${esc(ownAvatar)}" alt=""><span class="story-add-circle">+</span><small>إنشاء قصة</small></button>`;
      strip.innerHTML=add+stories.map(renderFeedStory).join("");
      const addBtn=$(addId);
      if(addBtn)addBtn.onclick=()=>$("addStoryBtn")?.click();
    };
    renderStoriesInto($("storiesStrip"),"feedAddStoryBtn");
    renderStoriesInto($("homeStoriesStrip"),"homeAddStoryBtn");

    document.querySelectorAll("[data-story]").forEach(b=>{
      b.onclick=()=>{
        const s=stories.find(x=>x.id===b.dataset.story);
        if(!s)return;
        $("storyViewerAuthor").textContent=s.authorInfo?.displayName||s.author;
        $("storyViewerText").textContent=s.text||"";
        if(s.media){
          $("storyViewerImage").src=s.media;
          $("storyViewerImage").classList.remove("hidden");
        }else{
          $("storyViewerImage").classList.add("hidden");
        }
        $("storyViewer").classList.remove("hidden");
      };
    });
  }catch(e){
    console.error(e);
  }
}

$("addStoryBtn").onclick=()=>$("storyModal").classList.remove("hidden");$("closeStoryModalBtn").onclick=()=>$("storyModal").classList.add("hidden");$("closeStoryViewer").onclick=()=>$("storyViewer").classList.add("hidden");
$("storyMediaInput").onchange=e=>{const f=e.target.files?.[0];if(!f)return;const r=new FileReader();r.onload=()=>{storyMediaData=String(r.result||"");$("storyPreview").src=storyMediaData;$("storyPreview").classList.remove("hidden")};r.readAsDataURL(f)};
$("publishStoryBtn").onclick=async()=>{const text=$("storyTextInput").value.trim();if(!text&&!storyMediaData)return alert("اكتب حالة أو أضف صورة");try{await api('/api/stories',{method:'POST',body:JSON.stringify({token,text,media:storyMediaData})});$("storyTextInput").value="";storyMediaData="";$("storyModal").classList.add("hidden");$("storyPreview").classList.add("hidden");loadStories()}catch(e){alert(e.message)}};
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
  for(let pass=0;pass<7;pass++){
    const canvas=document.createElement("canvas");
    canvas.width=w; canvas.height=h;
    const ctx=canvas.getContext("2d");
    ctx.fillStyle="#111";ctx.fillRect(0,0,w,h);ctx.drawImage(img,0,0,w,h);
    const out=canvas.toDataURL("image/jpeg",q);
    if(out.length<=maxChars)return out;
    q=Math.max(.52,q-.08);
    if(pass>=3){w=Math.max(320,Math.round(w*.86));h=Math.max(220,Math.round(h*.86));}
  }
  const canvas=document.createElement("canvas");canvas.width=w;canvas.height=h;canvas.getContext("2d").drawImage(img,0,0,w,h);
  return canvas.toDataURL("image/jpeg",.5);
}

async function uploadOwnProfileImage(kind,file){
  if(!file)return;
  const isAvatar=kind==="avatar";
  const trigger=isAvatar?$("profileAvatarEditBtn"):$("profileCoverEditBtn");
  try{
    trigger?.classList.add("profile-image-uploading");
    const data=await compressProfileImage(file,isAvatar
      ?{maxWidth:520,maxHeight:520,maxChars:150000,quality:.88}
      :{maxWidth:1400,maxHeight:700,maxChars:390000,quality:.82});
    if(isAvatar){
      $("profileAvatarLarge").src=data;
      if($("headerAvatar"))$("headerAvatar").src="data:image/jpeg;base64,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";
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

  const maxSide=1280;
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

  let quality=.82;
  let data=canvas.toDataURL("image/jpeg",quality);

  while(data.length>880000 && quality>.52){
    quality-=.08;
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


function resetExploreSearch(){
  const input=$("exploreSearchInput");
  if(input)input.value="";
  if($("exploreFeed"))$("exploreFeed").innerHTML='<div class="empty-card">اكتب كلمة في البحث لعرض المنشورات.</div>';
}

async function loadExplore(query=null){
  const q=String(query ?? $("exploreSearchInput")?.value ?? "").trim();
  if(!q){
    if($("exploreFeed"))$("exploreFeed").innerHTML='<div class="empty-card">اكتب كلمة في البحث لعرض المنشورات.</div>';
    return;
  }
  try{
    const d=await api(`/api/explore?token=${encodeURIComponent(token)}&q=${encodeURIComponent(q)}`);
    const posts=d.posts||[];

    $("exploreFeed").innerHTML=posts.length?posts.map(p=>`
      <article class="explore-card">
        ${p.image?`<img src="${p.image}" alt="">`:`<div class="explore-text">${esc(p.text||"منشور")}</div>`}
        <div class="explore-overlay">
          <strong>@${esc(p.authorInfo?.username||p.author)}</strong>
          <span>⭐ ${p.score||0}</span>
        </div>
      </article>
    `).join(""):`<div class="empty-card">لا توجد منشورات مطابقة للبحث</div>`;
  }catch(e){
    $("exploreFeed").innerHTML=`<div class="empty-card">${esc(e.message)}</div>`;
  }
}

async function loadSavedPosts(){
  try{
    const d=await api(`/api/saved-posts?token=${encodeURIComponent(token)}`);
    const posts=d.posts||[];

    $("savedPostsList").innerHTML=posts.length?posts.map(p=>`
      <div class="saved-post-card">
        <strong>@${esc(p.authorInfo?.username||p.author)}</strong>
        ${p.text?`<p>${esc(p.text)}</p>`:""}
        ${p.image?`<img src="${p.image}" alt="">`:""}
      </div>
    `).join(""):`<div class="empty-card">لا توجد منشورات محفوظة</div>`;
  }catch(e){alert(e.message)}
}

$("refreshExploreBtn").onclick=()=>loadExplore();
if($("exploreSearchBtn"))$("exploreSearchBtn").onclick=()=>loadExplore();
if($("exploreSearchInput")){
  let exploreSearchTimer=null;
  $("exploreSearchInput").addEventListener("input",()=>{
    clearTimeout(exploreSearchTimer);
    const q=$("exploreSearchInput").value.trim();
    if(!q){resetExploreSearch();return;}
    exploreSearchTimer=setTimeout(()=>loadExplore(q),320);
  });
  $("exploreSearchInput").addEventListener("keydown",e=>{if(e.key==="Enter")loadExplore()});
}
$("loadSavedBtn").onclick=loadSavedPosts;



async function loadDesktopSuggestions(){
  const targets=[$("suggestionsList"),$("mobileSuggestionsList"),$("friendsSuggestionsList")].filter(Boolean);
  if(!targets.length || !token)return;
  try{
    const d=await api(`/api/users?token=${encodeURIComponent(token)}&q=`);
    const users=(d.users||[]).filter(u=>u.username!==me?.username && u.allowFriendRequests!==false && (!u.friendState || u.friendState==="none")).slice(0,6);

    const html=users.length?users.map(u=>{
      const avatar=u.avatar||avatarFallback(u.fullName||u.displayName||u.username);
      return `<div class="reference-suggestion-row">
        <button class="reference-suggestion-user" data-open-profile="${esc(u.username)}">
          <img src="${avatar}" alt="">
          <span><strong>${esc(u.fullName||u.displayName||u.username)}</strong><small>@${esc(u.username)}</small></span>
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

async function loadSavedPostsPage(){
  if(!$("savedPostsPageList"))return;
  try{
    const d=await api(`/api/saved-posts?token=${encodeURIComponent(token)}`);
    const posts=d.posts||[];
    $("savedPostsPageList").innerHTML=posts.length?posts.map(p=>`
      <article class="saved-page-card">
        <div class="saved-page-author">@${esc(p.authorInfo?.username||p.author)}</div>
        ${p.text?`<p>${esc(p.text)}</p>`:""}
        ${p.image?`<img src="${p.image}" alt="">`:""}
      </article>
    `).join(""):`<div class="empty-card">لا توجد منشورات محفوظة</div>`;
  }catch(e){
    $("savedPostsPageList").innerHTML=`<div class="empty-card">${esc(e.message)}</div>`;
  }
}

if($("refreshSavedPageBtn"))$("refreshSavedPageBtn").onclick=loadSavedPostsPage;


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
    await startAuthenticatedApp(d.token,d.user);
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
      msg.textContent="هذا البريد غير مسجّل في تواصل العطا. هل تريد إنشاء حساب جديد؟";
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

let sendingChatMessage=false;
$("sendBtn").onclick=async()=>{
  if(sendingChatMessage)return;
  const text=$("messageInput").value.trim();
  if(!text&&!pendingChatMedia)return;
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
          clientId:crypto.randomUUID(),
          to:selectedUser,
          text,
          media:pendingChatMedia?.data||"",
          mediaType:pendingChatMedia?.type||"text"
        })
      });

      if(d.message){
        const exists=d.message.id && document.querySelector(`[data-message-id="${d.message.id}"]`);
        if(!exists)addRichMessage(d.message);
        lastConversationSignature="";
      }
    }catch(e){
      sendingChatMessage=false;$("sendBtn").disabled=false;return alert(e.message||"تعذر إرسال الرسالة");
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
      <h2 style="margin:0;color:#050505;font-size:21px">إنشاء حساب تواصل العطا</h2>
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
          await startAuthenticatedApp(result.token,result.user);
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

window.AttaWeb=Object.freeze({
  navigate:showPage,
  user:()=>({username:me?.username||"",role:me?.role||""}),
  callBusy:()=>callState!=="idle",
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
      navigator.serviceWorker.register("/sw.js?v=14.17", { scope: "/" }).catch(() => {});
    });
  }

  refreshInstallButton();


})();
