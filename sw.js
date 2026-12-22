// Орбита. Cache only this deployment's application files.
const base=self.registration.scope, key='rtk-pwa-1:'+base
const path=f=>new URL(f,base).href
const home=path('index.html'),stage=path('.rtk-next'),assets=['manifest.json','icon-192.png','icon-512.png'].map(path)
const open=()=>caches.open(key)
async function request(url,timeout=45000){
 const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),timeout)
 try{
  const r=await fetch(url,{cache:'no-store',redirect:'error',signal:ctrl.signal})
  if(!r.ok)throw Error('HTTP '+r.status)
  return await r.arrayBuffer()
 }finally{clearTimeout(timer)}
}
async function metadata(){
 const m=JSON.parse(new TextDecoder().decode(await request(path('version.json')+'?t='+Date.now(),2850)))
 if(!/^\d+(\.\d+){1,3}$/.test(m.version)||!/^([a-f0-9]{64})$/.test(m.sha256)||!Array.isArray(m.changes))throw Error('Invalid metadata')
 return m
}
const version=r=>r&&JSON.parse(decodeURIComponent(r.headers.get('X-RTK')||'null'))
async function download(m){
 const bytes=await request(home+'?build='+m.sha256)
 const digest=await crypto.subtle.digest('SHA-256',bytes)
 if(Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')!==m.sha256)throw Error('Incomplete release')
 return new Response(bytes,{headers:{'Content-Type':'text/html; charset=utf-8','X-RTK':encodeURIComponent(JSON.stringify(m)),'Cache-Control':'no-store'}})
}
async function seed(){
 const c=await open()
 const current=version(await c.match(home))
 if(!current)await c.put(home,await download(await metadata()))
 await Promise.all(assets.map(async url=>{
  const r=await fetch(url+'?v=1302',{cache:'reload'})
  if(r.ok)await c.put(url,r)
 }))
}
self.addEventListener('install',event=>event.waitUntil(seed().then(()=>self.skipWaiting())))
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()))
self.addEventListener('fetch',event=>{
 const req=event.request,u=new URL(req.url);u.search=''
 if(req.method!=='GET')return
 const target=u.href===base?home:u.href
 if(target!==home&&!assets.includes(target))return
 event.respondWith((async()=>await (await open()).match(target)||fetch(req))())
})
function newer(a,b){
 const x=a.split('.').map(Number),y=b.split('.').map(Number)
 for(let i=0;i<Math.max(x.length,y.length);i++)if((x[i]||0)!==(y[i]||0))return (x[i]||0)>(y[i]||0)
 return false
}
function ahead(a,b){
 // Treat only the withdrawn 13.1 build as older than the restored release.
 const restored=v=>v.version==='13.0'&&v.build>=2
 const withdrawn=v=>v.version==='13.1'&&(v.build||1)===1
 if(restored(a)&&withdrawn(b))return true
 if(restored(b)&&withdrawn(a))return false
 return newer(a.version,b.version)||(a.version===b.version&&(a.build||1)>(b.build||1))
}
async function job(msg,port){
 const c=await open()
 let current=version(await c.match(home)),next=version(await c.match(stage)),failed=false
 if(msg.action==='check'){
  try{
   const m=await metadata()
   if(msg.probe&&current&&ahead(m,current)&&ahead(m,msg)&&next?.sha256!==m.sha256)port.postMessage({found:m})
   if(!current||ahead(m,current)){
    if(!next||next.sha256!==m.sha256)await c.put(stage,await download(m))
    next=m
    if(!current){
     await c.put(home,await c.match(stage));current=m
     await c.delete(stage);next=null
    }
   }
  }catch{failed=true}
 }
 if(msg.action==='apply'&&current?.sha256!==msg.hash){
  if(!next||next.sha256!==msg.hash||current&&!ahead(next,current))throw Error('Release changed')
  await c.put(home,await c.match(stage));current=next;next=null
  await c.delete(stage).catch(()=>{})
 }
 if(current?.version==="13.0"&&current.build>=2)await caches.delete("orbita-ocr-131:"+base).catch(()=>{})
 const ready=next&&(!current||ahead(next,current))?next:current
 return {offline:!!current,available:ready&&ahead(ready,msg)?ready:null,failed}
}
let queue=Promise.resolve()
self.addEventListener('message',event=>{
 const port=event.ports[0],m=event.data
 if(!port||!['status','check','apply'].includes(m?.action))return
 queue=queue.then(()=>job(m,port)).then(data=>port.postMessage(data),()=>port.postMessage({error:true})).catch(()=>{})
 event.waitUntil(queue)
})
