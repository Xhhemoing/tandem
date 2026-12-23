// A one-use review link is not a team credential. All operations run inside
// the hub transaction. No desktop or work database is opened by this module.
import {createServer} from 'node:http'
import {gzipSync} from 'node:zlib'
import {readFileSync} from 'node:fs'
import {randomBytes,randomUUID,createHash} from 'node:crypto'
const hash=x=>createHash('sha256').update(x).digest('hex')
const fail=(status,message)=>{throw Object.assign(Error(message),{status})}
const closed=()=>fail(403,'链接已被使用、撤回或过期，或评审稿已经更新。请向发起人索取新链接。')
const invalid=()=>fail(400,'请核对内容、访问时限和分享范围。')
const pending=t=>t.proposals.find(p=>p.status==='pending')?.id||''
const matches=(r,t)=>t&&t.rev===r.base&&t.epoch===r.epoch&&pending(t)===r.proposal
const flag=(r,t)=>r.closed?'closed':r.expires<=Date.now()?'expired':!matches(r,t)?'changed':r.note?'answered':r.display?'opened':'sent'
export const guestActions=['guestinvite','guestcard','guestimport','guestclose','guestlist','guestclaim','guestread','guestreply']
export function reviews(db,{load,text,rights}){
 db.exec(`CREATE TABLE IF NOT EXISTS guest_reviews (
 id TEXT PRIMARY KEY,room TEXT NOT NULL REFERENCES rooms(id),task TEXT NOT NULL,issuer TEXT NOT NULL,
 base INTEGER NOT NULL,epoch INTEGER NOT NULL,proposal TEXT NOT NULL,mode TEXT NOT NULL,
 title TEXT NOT NULL,body TEXT NOT NULL,expires INTEGER NOT NULL,created INTEGER NOT NULL,
 digest TEXT UNIQUE,display TEXT,decision TEXT,note TEXT,answered INTEGER,closed INTEGER DEFAULT 0);
 CREATE INDEX IF NOT EXISTS guest_task ON guest_reviews(room,task);`)
 const lookup=db.prepare('SELECT * FROM guest_reviews WHERE digest=?')
 const count=db.prepare('SELECT count(*) AS n FROM guest_reviews WHERE room=? AND task=? AND note IS NOT NULL')
 const invalidate=db.prepare("UPDATE guest_reviews SET digest=NULL,body='',closed=1 WHERE room=? AND issuer=?")
 const clean=db.prepare("UPDATE guest_reviews SET digest=NULL,body='' WHERE room=? AND expires<=? AND digest IS NOT NULL")
 const clearVersion=db.prepare("UPDATE guest_reviews SET digest=NULL,body='' WHERE room=? AND task=? AND digest IS NOT NULL AND (base<>? OR epoch<>? OR proposal<>?)")
 const stale=(room,t)=>clearVersion.run(room,t.id,t.rev,t.epoch,pending(t))
 const activeVersions=db.prepare('SELECT DISTINCT task,base,epoch,proposal FROM guest_reviews WHERE room=? AND digest IS NOT NULL')
 const discard=db.prepare('DELETE FROM guest_reviews WHERE room=? AND note IS NULL AND digest IS NULL')
 const quota=db.prepare(`SELECT
   count(*) FILTER(WHERE note IS NULL AND task=?) AS awaitingTask,
   count(*) FILTER(WHERE note IS NULL) AS awaitingRoom,
   count(*) FILTER(WHERE (note IS NOT NULL OR mode IN ('comment','card')) AND task=?) AS reservedTask,
   count(*) FILTER(WHERE note IS NOT NULL OR mode IN ('comment','card')) AS reservedRoom
   FROM guest_reviews WHERE room=?`)
 function admit(s,task,mode){
   const room=s.room.id
   // Sweep the whole room, including links left behind by older hub versions.
   const tasks=new Map(s.tasks.map(t=>[t.id,t]))
   for(const r of activeVersions.all(room)){
     const current=tasks.get(r.task)
     if(current&&!matches(r,current))stale(room,current)
   }
   discard.run(room)
   // Reserve a history slot at invitation time so an invited reviewer can
   // still reply if other reviews arrive in the meantime.
   const n=quota.get(task.id,task.id,room)
   if(n.awaitingTask>=50)fail(409,'本任务已有 50 个未反馈的有效链接，请撤回闲置链接或等待过期。')
   if(n.awaitingRoom>=400)fail(409,'本团队已有 400 个未反馈的有效链接，请先撤回闲置链接或等待过期。')
   if(mode!=='comment')return
   if(n.reservedTask>=200)fail(409,'本任务已保存或预留 200 份反馈。可撤回尚未反馈的评审邀请，或改发只读链接。')
   if(n.reservedRoom>=2000)fail(409,'本团队已保存或预留 2000 份反馈。可撤回尚未反馈的评审邀请，或改发只读链接。')
 }
 function manage(action,b,s,me,task){
   if(!rights(task,me).manage)fail(403,'仅任务管理者可以管理评审链接。')
   const keys=[s.room.id,task.id]
   clean.run(keys[0],Date.now())
   if(action==='guestlist'){
     stale(keys[0],task)
     const rows=db.prepare(`SELECT id,base,epoch,proposal,mode,title,expires,created,closed,display,decision,note,answered
        FROM guest_reviews WHERE room=? AND task=? ORDER BY created DESC,rowid DESC`).all(...keys)
     return {items:rows.map(r=>({...r,status:flag(r,task),current:!!matches(r,task)}))}
   }
   if(action==='guestclose'){
     if(!db.prepare("UPDATE guest_reviews SET digest=NULL,body='',closed=1 WHERE room=? AND task=? AND id=?").run(...keys,text(b.id,64)).changes)closed()
     return {ok:true}
   }
   if(action==='guestimport'){
     if(typeof b.receipt!=='string'||!/^TR1\.[A-Za-z0-9_-]{20,18000}$/.test(b.receipt))invalid()
     let reply
     try{reply=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(Buffer.from(b.receipt.slice(4),'base64url')))}catch{invalid()}
     if(typeof reply?.code!=='string'||!/^[a-f0-9]{48}$/.test(reply.code)||!['ok','revise','unclear'].includes(reply.decision))invalid()
     const row=lookup.get(hash('card:'+reply.code))
     if(!row||row.mode!=='card'||row.room!==keys[0]||row.task!==task.id||row.issuer!==me.id||
        row.closed||row.note||row.expires<=Date.now()||!matches(row,task))
       fail(409,'回执已使用、已停收、已过期或稿件不匹配。请由原发起人在对应的任务导入。')
     db.prepare('UPDATE guest_reviews SET digest=NULL,display=?,decision=?,note=?,answered=? WHERE id=?')
       .run(text(reply.display,40),reply.decision,text(reply.note,2000,true),Date.now(),row.id)
     return {ok:true}
   }
   if(b.base!==task.rev||b.epoch!==task.epoch||(b.proposal??'')!==pending(task))fail(409,'任务有变更，请重新核对评审稿。')
   if(b.confirmed!==true||!['read','comment'].includes(b.mode)||![1,24,168].includes(b.hours))invalid()
   admit(s,task,b.mode)
   const id=randomUUID(),code=randomBytes(24).toString('hex'),created=Date.now(),expires=created+b.hours*3600000
   if(action==='guestcard'){
     if(b.portable!==true||b.mode!=='comment')invalid()
     const title=text(b.title,160),body=text(b.text,4000,true)
     const fragment=gzipSync(JSON.stringify({v:1,code,title,text:body,expires})).toString('base64url')
     if(fragment.length>1800)fail(400,'内容压缩后仍超出手机链接容量，请缩短节选。')
     // The recipient owns a copy. Only the reply capability can be withdrawn.
     db.prepare(`INSERT INTO guest_reviews(id,room,task,issuer,base,epoch,proposal,mode,title,body,expires,created,digest)
       VALUES(?,?,?,?,?,?,?,'card',?,'',?,?,?)`).run(id,...keys,me.id,task.rev,task.epoch,pending(task),title,expires,created,hash('card:'+code))
     return {id,fragment,expires}
   }
   db.prepare(`INSERT INTO guest_reviews(id,room,task,issuer,base,epoch,proposal,mode,title,body,expires,created,digest)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id,...keys,me.id,task.rev,task.epoch,pending(task),b.mode,text(b.title,160),text(b.text,60000,true),expires,created,hash('invite:'+code))
   return {code,id,expires}
 }
 function visit(action,b,key){
   const claim=action==='guestclaim'
   if(typeof key!=='string'||!(claim?/^[a-f0-9]{48}$/:/^[a-f0-9]{64}$/).test(key))closed()
   const r=lookup.get(hash((claim?'invite:':'session:')+key))
   if(!r||r.closed||r.expires<=Date.now())closed()
   const s=load(r.room),task=s.tasks.find(t=>t.id===r.task),me=s.members.find(m=>m.id===r.issuer)
   if(!matches(r,task)||!me||!rights(task,me).manage)closed()
   if(claim){
     const token=randomBytes(32).toString('hex')
     db.prepare('UPDATE guest_reviews SET digest=?,display=? WHERE id=?').run(hash('session:'+token),text(b.display,40),r.id)
     return {token}
   }
   if(action==='guestread'){
     if(b.seen===true)return {active:true,answered:!!r.note}
     return {title:r.title,text:r.body,mode:r.mode,display:r.display,expires:r.expires,decision:r.decision,note:r.note}
   }
   if(action!=='guestreply'||r.mode!=='comment')closed()
   if(r.note)fail(409,'已经收到反馈，请刷新查看回执。')
   if(!['ok','revise','unclear'].includes(b.decision))invalid()
   db.prepare('UPDATE guest_reviews SET decision=?,note=?,answered=? WHERE id=?').run(b.decision,text(b.note,2000,true),Date.now(),r.id)
   return {ok:true}
 }
 const endLocalSession=()=>db.exec("UPDATE guest_reviews SET digest=NULL,body='',closed=1 WHERE mode<>'card' AND (digest IS NOT NULL OR body<>'')")
 return {manage,visit,stale,endLocalSession,revoke:(room,member)=>invalidate.run(room,member),count:(room,task)=>count.get(room,task).n}
}

const files=new Map([['/guest/',['guest.html','text/html']],['/guest/guest.js',['guest.js','text/javascript']],['/guest/guest.css',['guest.css','text/css']]])
const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff',
 'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Resource-Policy':'same-origin',
 'Content-Security-Policy':"default-src 'none'; connect-src 'self'; style-src 'self'; script-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'"}
export async function serveGuest(hub,req,res,localHost){
 function send(code,data,type='application/json'){
   if(!req.complete)req.resume()
   res.writeHead(code,{...headers,'Content-Type':type+'; charset=utf-8'})
   res.end(type==='application/json'?JSON.stringify(data):data)
 }
 try{
   const host=req.headers.host,origin=req.headers.origin
   if(!host||localHost&&host!==localHost)closed()
   if(req.method==='GET'&&files.has(req.url)){
     const [file,type]=files.get(req.url)
     return send(200,readFileSync(new URL('./web/'+file,import.meta.url)),type)
   }
   const action=/^\/guest\/(claim|read|reply)$/.exec(req.url)?.[1]
   if(req.method!=='POST'||!action)return send(404,{error:'找不到页面。'})
   if(origin!=='https://'+host&&!(origin==='http://'+host&&/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)))closed()
   if(!/^application\/json\s*(;|$)/i.test(req.headers['content-type']||''))invalid()
   const token=/^Bearer ([a-f0-9]+)$/.exec(req.headers.authorization||'')?.[1]
   const bytes=[]
   let n=0
   for await(const chunk of req.iterator({destroyOnReturn:false})){
     if((n+=chunk.length)>16384)fail(413,'反馈过长。')
     bytes.push(chunk)
   }
   let data
   try{data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(bytes)))}catch{invalid()}
   return send(200,hub.dispatch('guest'+action,data,token))
 }catch(e){if(!res.destroyed)send(e.status||500,{error:e.status?e.message:'评审暂时不可用。'})}
}
export function localGuest(hub){
 let running,server,host
 return {
   start(){
    if(!running)running=new Promise((ok,fail)=>{
     server=createServer({requestTimeout:12000,headersTimeout:10000},(req,res)=>serveGuest(hub,req,res,host))
     server.once('error',e=>{running=null;fail(e)})
     server.listen(0,'127.0.0.1',()=>{host='127.0.0.1:'+server.address().port;ok('http://'+host)})
    })
    return running
   },
   close(){server?.close();server?.closeAllConnections()}
 }
}
