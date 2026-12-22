// Poll a publisher's JSON list only. No probe of guessed hostnames.
export async function readSources(endpoint, request=fetch) {
  const url=new URL(endpoint)
  if(url.protocol!=='https:' || url.username || url.password) throw Error()
  const res=await request(url,{redirect:'error', signal:AbortSignal.timeout(8000),
    headers:{Accept:'application/json','Cache-Control':'no-cache'}})
  if(!res.ok || !res.body) throw Error()
  const decoder=new TextDecoder('utf-8',{fatal:true})
  let size=0,raw=''
  for await(const chunk of res.body){
    size+=chunk.length
    if(size>8192) throw Error()
    raw+=decoder.decode(chunk,{stream:true})
  }
  const {version,sources}=JSON.parse(raw+decoder.decode())
  if(!Number.isSafeInteger(version)||version<1||version>2147483647||
    !Array.isArray(sources)||!sources.length||sources.length>8||
    sources.some(x=>typeof x!=='string'||!/^https:\/\/[a-z0-9-]{1,63}\.ycnapi\.com\/api\/$/.test(x))||
    new Set(sources).size!==sources.length) throw Error()
  return {version,sources}
}
export async function updateSources(storage,endpoint,request=fetch){
  const next=await readSources(endpoint,request)
  return storage.transaction(async tx=>{
    const current=await tx.get('ytv:source-config')
    if(current && next.version<=current.version)return false
    await tx.put('ytv:source-config',next)
    return true
  })
}
