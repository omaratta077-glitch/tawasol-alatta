import assert from 'node:assert/strict';
import fs from 'node:fs';
import {JSDOM,VirtualConsole} from 'jsdom';
const pub=new URL('../../cloudflare-site/public/',import.meta.url);
const read=name=>fs.readFileSync(new URL(name,pub),'utf8');
for(const mobile of [true,false]){
 const errors=[];
 const dom=new JSDOM(read('index.html'),{runScripts:'outside-only',url:'https://unit.test/',virtualConsole:new VirtualConsole().on('jsdomError',e=>errors.push(e.message))});
 const w=dom.window,d=w.document;let pageListener,shared;
 w.matchMedia=()=>({matches:mobile,addEventListener(){}});
 w.IntersectionObserver=class{observe(){}disconnect(){}};w.requestAnimationFrame=cb=>cb();
 w.HTMLElement.prototype.scrollIntoView=function(){};
 let shortEligible=true,shortCheckCount=0;
 w.fetch=async url=>{
  if(String(url).startsWith('/api/youtube-short?id=')){
   shortCheckCount++;
   return Response.json({ok:true,eligible:shortEligible,durationSeconds:60});
  }
  return Response.json({ok:true,items:[{id:'dQw4w9WgXcQ',title:'عنوان تجريبي',channel:'قناة',thumbnail:'/logo-premium.png'}]});
 };
 w.AttaWeb={navigate(pageId){d.querySelector('#appView').dataset.page=pageId;d.dispatchEvent(new w.CustomEvent('atta:page',{detail:{pageId}}));},preparePost(text){shared=text}};
 w.AttaYouTubeEmbed={create(){const iframe=d.createElement('iframe');iframe.title='fixture';return iframe}};
 w.eval(read('youtube-section.js'));
 w.AttaWeb.navigate('youtubePage');
 if(!mobile)d.querySelector('#attaYouTubeBtn').click();
 await new Promise(r=>setTimeout(r,0));
 const panel=d.querySelector('.atta-youtube-panel');
 assert.equal(panel.parentNode.id==='youtubeInlineMount',mobile);
 assert.equal(d.querySelectorAll('.atta-yt-card').length,1);
 d.querySelector('.atta-yt-card').click();assert.equal(d.querySelectorAll('.atta-yt-swipe-stage iframe').length,1,'tap opens the full-screen swipe player');d.querySelector('.atta-yt-swipe-close').click();assert.equal(d.querySelectorAll('.atta-yt-swipe').length,0,'swipe player closes back to results');
 const share=d.querySelector('.atta-yt-share');
 assert.equal(d.querySelectorAll('.atta-yt-short-form').length,0,'No separate Shorts paste form');
 share.click();
 const menu=d.querySelector('.atta-yt-share-options');
 assert.equal(menu.style.display,'flex');
 assert.equal(menu.querySelectorAll('[data-share]').length,3);
 menu.querySelector('[data-share=post]').click();
 assert.match(shared,/\[\[alatta-youtube:dQw4w9WgXcQ\]\]/);
 assert.equal(menu.style.display,'none');
 shared=undefined;share.click();menu.querySelector('[data-share=reels]').click();
 await new Promise(r=>setTimeout(r,0));
 assert.equal(shortCheckCount,1);
 assert.match(shared,/\[\[alatta-youtube-short:dQw4w9WgXcQ\]\]/);
 shared=undefined;shortEligible=false;
 share.click();menu.querySelector('[data-share=reels]').click();
 await new Promise(r=>setTimeout(r,0));
 assert.equal(shared,undefined,'Long videos cannot be shared as Reels');
 assert.match(menu.querySelector('.atta-yt-share-message').textContent,/لا يسمح بتضمين/);
 menu.querySelector('[data-share=cancel]').click();
 assert.equal(menu.style.display,'none');
 if(mobile){
  w.AttaWeb.navigate('homePage');assert.equal(d.querySelectorAll('.atta-youtube-frame iframe').length,0);
  // Android no longer injects a bridge into the website; the website's own
  // player remains independently functional after navigation.
  w.AttaWeb.navigate('youtubePage');
  await new Promise(r=>setTimeout(r,0));
  d.querySelector('.atta-yt-card').click();
  assert.equal(d.querySelectorAll('.atta-yt-swipe-stage iframe').length,1);
  d.querySelector('.atta-yt-swipe-close').click();
  assert.equal(d.querySelector('.atta-youtube-panel').parentNode.id,'youtubeInlineMount');
 }else{d.querySelector('.atta-youtube-close').click();assert.equal(d.querySelector('.atta-youtube-overlay').hidden,true);}
 assert.deepEqual(errors,[]);dom.window.close();
}
console.log('PASS YouTube share chooser: post, validated Reels, rejection, mobile inline, desktop dialog and independent Android iframe');
