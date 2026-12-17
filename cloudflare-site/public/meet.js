(()=>{
  const api=window.AttaWeb;
  const el=(tag,text="")=>{const node=document.createElement(tag);node.textContent=text;return node};
  let session=null;
  const send=(action,data={})=>api.meetPacket({action,id:session?.id,...data});
  const button=(label,fn)=>{
    const b=el("button",label);b.className="native-button";b.type="button";
    b.onclick=()=>Promise.resolve().then(fn).catch(e=>alert(e.message));return b;
  };
  function close(notify=true){
    if(!session)return;
    if(notify)try{send("leave")}catch{}
    const s=session;session=null;clearTimeout(s.timer);
    s.stream?.getTracks().forEach(t=>t.stop());
    for(const peer of s.peers.values())peer.pc.close();
    s.dialog.remove();
  }
  function tile(s,name,stream,local=false){
    const frame=el("figure"),video=el("video");
    video.style.cssText="display:block;width:100%;max-height:36vh;border-radius:12px;background:#141922";
    video.muted=local;video.autoplay=true;video.playsInline=true;video.controls=true;video.srcObject=stream;
    frame.style.margin="0";frame.append(video,el("figcaption",name));s.grid.append(frame);return frame;
  }
  async function start(mode,invite=null){
    if(session||api.callBusy()||window.AttaWatchRoom?.active)throw Error("أنهِ المكالمة الحالية أولاً");
    let invited=[];
    if(!invite){
      const raw=prompt("أسماء الأصدقاء مفصولة بفاصلة، حتى "+(mode==="live"?8:3));
      if(!raw)return;
      invited=[...new Set(raw.toLowerCase().split(/[,،]/).map(n=>n.trim()).filter(Boolean))];
      if(!invited.length||invited.length>(mode==="live"?8:3))throw Error("تحقق من عدد المدعوين");
    }
    const dialog=el("dialog"),grid=el("div"),log=el("div"),input=el("input"),status=el("p","جارٍ تجهيز الاتصال…");
    const s=session={dialog,grid,log,status,peers:new Map(),mode,owner:invite?.owner||api.user().username,id:invite?.id};
    dialog.dir="rtl";dialog.style.cssText="margin:auto;width:min(680px,94vw);max-height:92dvh;overflow:auto;background:#101727;color:white;padding:16px;border:none;border-radius:20px";
    grid.style.cssText="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(210px,100%),1fr));gap:10px";
    log.style.cssText="max-height:120px;overflow:auto;overflow-wrap:anywhere";
    input.placeholder="اكتب تعليقًا";input.maxLength=280;input.style.cssText="padding:10px;border-radius:12px;color:black;background:white";
    dialog.append(button("مغادرة",()=>close()),status,grid,log,input,button("إرسال",()=>{if(s.id&&input.value.trim()){send("comment",{text:input.value});input.value=""}}),button("❤️",()=>send("comment",{text:"❤️"})));
    document.body.append(dialog);dialog.oncancel=()=>close();dialog.showModal();
    try{
      s.config=await api.watchIce();if(session!==s)return;
      if(mode==="call"||!invite){
        const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true},video:{width:{ideal:640},height:{ideal:360},frameRate:{ideal:20}}});
        if(session!==s){stream.getTracks().forEach(t=>t.stop());return}
        s.stream=stream;tile(s,"أنت",stream,true);
        for(const t of stream.getTracks()){
          const label=t.kind==="video"?"الكاميرا":"الميكروفون";
          const toggle=button("إيقاف "+label,()=>{t.enabled=!t.enabled;toggle.textContent=(t.enabled?"إيقاف ":"تشغيل ")+label});
          dialog.insertBefore(toggle,status);
        }
      }
      s.timer=setTimeout(()=>{if(session===s){close();alert("انتهت مهلة الاتصال")}},20000);
      send(invite?"join":"open",{mode,invited});
    }catch(e){if(session===s)close();throw e}
  }
  function peerFor(s,name){
    if(s.peers.has(name))return s.peers.get(name);
    const pc=new RTCPeerConnection(s.config),peer={pc,pending:[]};
    s.peers.set(name,peer);
    s.stream?.getTracks().forEach(t=>pc.addTrack(t,s.stream));
    pc.onicecandidate=e=>{if(session===s&&e.candidate)send("ice",{to:name,value:JSON.stringify(e.candidate)})};
    pc.ontrack=e=>{if(session===s&&!peer.frame)peer.frame=tile(s,name,e.streams[0])};
    pc.onconnectionstatechange=()=>{if(session===s&&pc.connectionState==="failed")s.status.textContent="انقطع اتصال "+name};
    return peer;
  }
  async function receive(m){
    if(m.action==="invite"){
      if(!session&&!api.callBusy()&&confirm("@"+m.owner+(m.mode==="live"?" يدعوك لمشاهدة بث مباشر دون تشغيل كاميرتك":" يدعوك لمكالمة جماعية بالصوت والصورة")+"، هل تنضم؟"))await start(m.mode,m);
      return;
    }
    const s=session;if(!s)return;
    if(m.action==="error"){close();alert(m.message);return}
    if(m.action==="ready"){
      clearTimeout(s.timer);s.id=m.id;
      s.status.textContent=s.mode==="live"?"بث للأصدقاء":"مكالمة جماعية";
      return;
    }
    if(m.id!==s.id)return;
    if(m.action==="ended"){close(false);return}
    if(m.action==="comment"){
      s.log.append(el("p",m.from+" · "+m.text));
      if(s.log.children.length>60)s.log.firstChild.remove();
      s.log.scrollTop=s.log.scrollHeight;return;
    }
    if(m.action==="left"){
      const peer=s.peers.get(m.from);peer?.pc.close();peer?.frame?.remove();s.peers.delete(m.from);return;
    }
    if(s.mode==="live"&&s.owner!==api.user().username&&m.from!==s.owner)return;
    const {pc,pending}=peerFor(s,m.from);
    const transmit=()=>{if(session===s)send(pc.localDescription.type,{to:m.from,value:pc.localDescription.sdp})};
    if(m.action==="joined"){
      await pc.setLocalDescription(await pc.createOffer());transmit();
    }else if(m.action==="ice"){
      const candidate=JSON.parse(m.value);
      if(pc.remoteDescription)await pc.addIceCandidate(candidate);else if(pending.length<100)pending.push(candidate);
    }else if(["offer","answer"].includes(m.action)){
      await pc.setRemoteDescription({type:m.action,sdp:m.value});
      for(const candidate of pending.splice(0))await pc.addIceCandidate(candidate);
      if(m.action==="offer"){await pc.setLocalDescription(await pc.createAnswer());transmit()}
    }
  }
  window.AttaMeet={get active(){return !!session},close,receive:m=>receive(m).catch(e=>{if(session)session.status.textContent="تعذر الاتصال بأحد المشاركين";else alert(e.message)})};
  window.addEventListener("pagehide",()=>close());
  document.getElementById("meetBtn").onclick=()=>{
    const choice=el("dialog");choice.style.cssText="margin:auto;padding:20px;border:0;border-radius:16px";
    choice.append(el("h3","الاتصال بالأصدقاء المتصلين على الموقع"));
    for(const [label,mode] of [["مكالمة فيديو حتى ٤ أشخاص","call"],["بث مباشر حتى ٨ مشاهدين","live"]])
      choice.append(button(label,()=>{choice.remove();return start(mode)}));
    choice.append(button("رجوع",()=>choice.remove()));choice.oncancel=()=>choice.remove();document.body.append(choice);choice.showModal();
  };
})();
