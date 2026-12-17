(()=>{
  const web=window.AttaWeb,api=web.community;
  const el=(tag,text="")=>{const e=document.createElement(tag);e.textContent=text;return e};
  const link=(text,fn)=>{
    const b=el("button",text);b.type="button";b.className="native-button";
    b.onclick=async()=>{b.disabled=true;try{await fn()}catch(e){alert(e.message)}finally{b.disabled=false}};
    return b;
  };
  let dialog,body,serial=0;
  async function show(){
    const version=++serial,user=web.user().username;
    if(!user)return;
    if(!dialog?.open){
      dialog=el("dialog");dialog.dir="rtl";
      dialog.style.cssText="margin:auto;width:min(540px,94vw);max-height:88dvh;overflow:auto;padding:20px;background:#f3f6fa;color:#182738;border:0;border-radius:20px;line-height:1.8";
      body=el("div");dialog.append(link("إغلاق",()=>dialog.close()),body);
      dialog.onclose=()=>{serial++;dialog.remove()};document.body.append(dialog);dialog.showModal();
    }
    body.replaceChildren(el("p","جارٍ تحميل المجتمع…"));
    const data=await api({action:"directory"});
    if(version!==serial||user!==web.user().username)return;
    const card=title=>{
      const section=el("section");
      section.style.cssText="border-radius:14px;background:white;padding:14px;margin-block:12px;overflow-wrap:anywhere";
      section.append(el("h3",title));body.append(section);return section;
    };
    const act=(name,action,id,extra={})=>link(name,async()=>{await api({action,id,...extra});await show()});
    const create=kind=>link(kind==="business"?"صفحة تجارية":"صفحة شخصية",async()=>{
      const text=prompt("اسم الصفحة، حتى 60 حرفًا")?.trim();
      if(text){await api({action:"page-create",kind,text});await show()}
    });
    body.replaceChildren(el("h2","الصفحات"),create("personal"),create("business"));
    data.pages.sort((a,b)=>Number(b.following)-Number(a.following));
    for(const p of data.pages){
      const own=p.owner===user,section=card(p.name),id=p.id;
      section.append(el("p",(p.kind==="business"?"تجارية":"شخصية")+" · @"+p.owner+" · المتابعون "+p.count+" · المنشورات "+p.entries));
      if(own){
        const input=el("textarea");input.placeholder="اكتب تحديثًا للصفحة";input.maxLength=1600;input.style.width="100%";
        section.append(input,link("نشر",async()=>{
          if(!input.value.trim())return;
          await api({action:"page-write",id,text:input.value});await show();
        }),link("حذف الصفحة",async()=>{if(confirm("حذف الصفحة وكل منشوراتها؟")){await api({action:"page-delete",id});await show()}}));
      }else section.append(act(p.following?"إلغاء المتابعة":"متابعة","page-follow",id,{follow:!p.following}));
      const list=el("div");
      section.append(link("عرض المنشورات",async()=>{
        const result=await api({action:"page-read",id});
        list.replaceChildren();
        for(const item of result.entries){
          list.append(el("hr"),el("small",new Date(item.at).toLocaleString("ar-EG")),el("p",item.text));
          if(own)list.append(act("حذف","page-remove",id,{entry:item.id}));
        }
        if(!result.entries.length)list.append(el("p","لا توجد منشورات بعد"));
      }),list);
    }
    body.append(el("h2","المجموعات"),link("إنشاء مجموعة",()=>{dialog.close();web.navigate("messagesPage");document.getElementById("newGroupBtn").click()}));
    for(const g of data.groups){
      const section=card(g.name),id=g.id;
      section.append(el("p",g.discoverable?"ظاهرة في الدليل · الانضمام بموافقة":"خاصة"));
      if(!g.member){section.append(act(g.pending?"إلغاء الطلب":"طلب الانضمام",g.pending?"leave":"join",id));continue}
      section.append(link("فتح المحادثة",async()=>{dialog.close();await web.openGroup(id)}));
      if(g.owner)section.append(act(g.discoverable?"إخفاء من الدليل":"إظهار في الدليل","discover",id,{enabled:!g.discoverable}));
      else section.append(act("مغادرة","leave",id));
      for(const target of g.requests)section.append(el("p","طلب من @"+target),act("قبول","approve",id,{target}),act("رفض","deny",id,{target}));
      if(g.owner)for(const target of g.members.filter(t=>t!==user)){
        const enabled=!g.admins.includes(target);
        section.append(el("p","@"+target),act(enabled?"تعيين مشرف":"إلغاء الإشراف","role",id,{target,enabled}));
      }
    }
  }
  document.getElementById("communityBtn").onclick=()=>show().catch(e=>alert(e.message));
})();
