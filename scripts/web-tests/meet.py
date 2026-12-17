from playwright.sync_api import sync_playwright
import subprocess,json,time
with sync_playwright() as p:
 b=p.chromium.launch(channel="chrome",args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required','--disable-background-timer-throttling'])
 for mode in ['call','live']:
  bridge=subprocess.Popen(['node','scripts/web-tests/meet-bridge.mjs'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
  pages=[]
  for name in ['alice','bob','carol']:
   t=b.new_page();pages.append(t)
   t.on('pageerror',lambda err: print('ERROR',err))
   t.route('**/*',lambda r:r.fulfill(body='<button id="meetBtn">start</button>',content_type="text/html"))
   t.goto('https://test.invalid/')
   t.evaluate("""name=>{window.prompt=()=>'bob,carol';window.confirm=()=>true;window.alert=console.log;window.queue=[];window.AttaWeb={user:()=>({username:name}),watchIce:async()=>({iceServers:[]}),callBusy:()=>false,meetPacket:m=>queue.push(m)}}""",name)
   t.add_script_tag(path='cloudflare-site/public/meet.js')
  pages[0].click('#meetBtn');pages[0].locator('dialog button').nth(int(mode=='live')).click()
  until=time.time()+18
  while time.time()<until:
   for i,t in enumerate(pages):
    for msg in t.evaluate('queue.splice(0)'):
     bridge.stdin.write(json.dumps([i,msg])+'\n');bridge.stdin.flush()
     for j,m in json.loads(bridge.stdout.readline()):pages[j].evaluate('m=>AttaMeet.receive(m)',m)
   counts=[t.evaluate('''[...document.querySelectorAll('video')].filter(v=>v.videoWidth>0&&v.currentTime>0&&v.srcObject.getAudioTracks().some(t=>t.readyState==='live')).length''') for t in pages]
   if counts==([3]*3 if mode=='call' else [1]*3):break
   time.sleep(.1)
  print(mode,counts,flush=True)
  assert counts==([3]*3 if mode=='call' else [1]*3)
  for t in pages:t.close()
  bridge.terminate()
 b.close()
