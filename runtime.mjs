// Standalone multi-role supervisor for the same loopback protocol as worker.mjs.
import {fork} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {existsSync,mkdirSync,readFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {setTimeout as sleep} from 'node:timers/promises'
import {pickup} from './worker.mjs'
import {ensureJournal,journal,receipt} from './runtime-journal.mjs'
import {clientConfig,managedClient,watchStatus,watchdog,sampleClient} from './runtime-watch.mjs'

const usage='node runtime.mjs sample | sample-client | start team.json [--once] [--approve-model] [--durable [--hold]] | watch team.json --client client.mjs --durable [--once] [--hold] [--resume] | status | history [ID] | stop | pause ROLE | resume ROLE | engine ROLE NAME | resolve ID | recover ID --confirm | deliver ID --confirm | inspect ID --show | discard ID --confirm'
const sample={seconds:900,parallel:2,limit:4,roles:[
 {id:'writer',engine:'stdio',allow:['stdio'],limit:2},
 {id:'audit',engine:'stdio',allow:['stdio'],limit:2}
]}
const emit=o=>process.stdout.write(JSON.stringify(o)+'\n')
class Problem extends Error {}
function check(ok,message=usage){if(!ok)throw new Problem(message)}

const engines=new Set(['stdio','ollama','codex','claude','pi'])
const integer=(n,max)=>Number.isSafeInteger(n)&&n>0&&n<=max
const shape=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>keys.includes(k))
const runtimeHome=process.env.TANDEM_RUNTIME_HOME||join(homedir(),'.tandem-runtime')
const address=process.env.TANDEM_WORKER_ADDRESS
const field=id=>'TANDEM_WORKER_'+id.toUpperCase()+'_TOKEN'
function checkAddress(){
 check(/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(address)&&Number(address.split(':').at(-1))<=65535,
   '请设置本机 TANDEM_WORKER_ADDRESS。')
}
function checkpointKey(){
 const key=process.env.TANDEM_RUNTIME_KEY
 check(/^[a-f0-9]{64}$/.test(key),'请通过 TANDEM_RUNTIME_KEY 提供专用的 32 字节随机密钥（64 位小写十六进制）。')
 return key
}
function cleanEnvironment(){
 for(const k of Object.keys(process.env)){
  if(/^TANDEM_(?!OLLAMA_MODEL$)|^NODE_OPTIONS$/i.test(k))delete process.env[k]
 }
}
function settings(path,flags,watch){
 const index=flags.indexOf('--client')
 let file,resume=false
 if(watch){
  check(index>=0&&flags[index+1]&&flags.includes('--durable')&&!flags.includes('--approve-model'))
  file=flags.splice(index,2)[1]
  resume=flags.includes('--resume')
  if(resume)flags.splice(flags.indexOf('--resume'),1)
 }
 check(new Set(flags).size===flags.length&&flags.every(s=>['--once','--approve-model','--durable','--hold'].includes(s)))
 const secret=flags.includes('--durable')?checkpointKey():null,hold=flags.includes('--hold')
 check(!hold||secret,'暂存成果需要 --durable 和独立密钥。')
 const approve=flags.includes('--approve-model'),once=flags.includes('--once')
 let cfg
 try{
  const raw=readFileSync(path,'utf8')
  if(raw.length<32000)cfg=JSON.parse(raw.replace(/^\uFEFF/,''))
 }catch{}
 check(shape(cfg,['seconds','parallel','limit','roles','inboxRetries',...(watch?['recoveries','idleSeconds','pollSeconds','startAt']:[])])&&integer(cfg.seconds,watch?259200:28800)&&integer(cfg.parallel,4)&&
   (cfg.inboxRetries===undefined||Number.isInteger(cfg.inboxRetries)&&cfg.inboxRetries>=0&&cfg.inboxRetries<=3)&&
   integer(cfg.limit,20)&&Array.isArray(cfg.roles)&&integer(cfg.roles.length,8),'无效配置。请用 sample 查看示例。')
 checkAddress()
 const ids=new Set(),tokens=new Map()
 for(const r of cfg.roles){
  check(shape(r,['id','engine','allow','limit'])&&typeof r.id==='string'&&/^[a-z][a-z0-9_]{0,23}$/.test(r.id)&&
   !ids.has(r.id)&&integer(r.limit,20)&&Array.isArray(r.allow)&&integer(r.allow.length,5)&&
   r.allow.every(e=>engines.has(e))&&r.allow.includes(r.engine),'角色标识、执行者、允许列表或限额无效。')
  check(r.engine==='stdio'||approve,'启动模型须显式指定 --approve-model。')
  ids.add(r.id)
  const token=process.env[field(r.id)]
  check(/^[a-f0-9]{64}$/.test(token)&&token!==secret&&![...tokens.values()].includes(token),'请为每个角色设置不同的专属接单凭据。')
  tokens.set(r.id,token)
 }
 if(watch){
  if(cfg.startAt!==undefined){
   const when=Date.parse(cfg.startAt)
   check(typeof cfg.startAt==='string'&&/^\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(cfg.startAt)&&
    Number.isFinite(when)&&new Date(when).toISOString()===cfg.startAt.replace(/(:\d\d)Z$/,'$1.000Z')&&
    (resume||when>Date.now())&&when<Date.now()+cfg.seconds*1000,'startAt 需为本次时限内的未来 UTC 时间，如 2030-01-02T01:00:00Z。')
  }
  check(cfg.pollSeconds===undefined||integer(cfg.pollSeconds,120),'pollSeconds 需为 1 至 120 秒。')
  check(cfg.roles.every(r=>r.allow.length===1&&r.engine==='stdio')&&
    (cfg.recoveries===undefined||integer(cfg.recoveries,5))&&
    (cfg.idleSeconds===undefined||integer(cfg.idleSeconds,28800)),'值守仅允许 stdio。接续次数 1 至 5，静默时限 1 至 28800 秒。')
  try{cfg.watch=clientConfig(file,{cfg,address,once,hold},tokens,secret,resume)}
  catch{throw new Problem('请使用 --client 指定可信的本机 .mjs 客户端。')}
 }
 // Only the selected grant will be passed to a worker. No model process gets
 // the supervisor's set of tokens or its database path.
 cleanEnvironment()
 return {...cfg,tokens,approve,once,secret,hold}
}

// The separate SQLite lock is released by the OS on crash. A second process
// can still inspect the journal and request a control change while it is held.
function acquire(owner){
 try{owner.exec('BEGIN IMMEDIATE');return true}
 catch(e){if(e.errcode===5)return false;throw e}
}
function transaction(db,fn){
 db.exec('BEGIN IMMEDIATE')
 try{const r=fn();db.exec('COMMIT');return r}
 catch(e){db.exec('ROLLBACK');throw e}
}
function initialize(db,cfg,focus){
 db.exec(`PRAGMA synchronous=FULL;
 CREATE TABLE IF NOT EXISTS run(started INTEGER,deadline INTEGER,capacity INTEGER,parallel INTEGER,approved INTEGER,stopping INTEGER);
 CREATE TABLE IF NOT EXISTS roles(id TEXT PRIMARY KEY,engine TEXT,allowed TEXT,cap INTEGER,used INTEGER,paused INTEGER,queued INTEGER,fault INTEGER);
 CREATE TABLE IF NOT EXISTS ledger(id TEXT PRIMARY KEY,step TEXT,attempt INTEGER,role TEXT,engine TEXT,state TEXT,changed INTEGER);
 CREATE INDEX IF NOT EXISTS ledger_by_state ON ledger(state,changed);`)
 ensureJournal(db)
 const started=Date.now(),deadline=started+cfg.seconds*1000
 transaction(db,()=>{
  const old=db.prepare('SELECT * FROM watch').get()
  const session=db.prepare('SELECT * FROM run').get()
  const pending=old?.state==='running'&&session&&!session.stopping&&session.deadline>started
  if(cfg.watch?.resume){
   check(pending&&old.binding===cfg.watch.binding,'无法接续，请检查原值守时限、凭据、密钥、配置、脚本和启动选项。')
   return
  }
  check(!pending,'上次值守意外中断。请用原命令追加 --resume 接续，或先执行 stop。')
  db.exec('DELETE FROM watch;DELETE FROM watch_tasks')
  if(cfg.watch)db.prepare("INSERT INTO watch VALUES(?,'running',NULL,0,?,NULL,?)").run(cfg.watch.binding,cfg.recoveries??3,cfg.startAt?Date.parse(cfg.startAt):started)
  db.prepare("UPDATE ledger SET state='review',changed=? WHERE state='active'").run(started)
  db.exec('DELETE FROM run;DELETE FROM roles')
  db.prepare('INSERT INTO run VALUES(?,?,?,?,?,0)').run(started,deadline,cfg.limit,cfg.parallel,+cfg.approve)
  const add=db.prepare('INSERT INTO roles VALUES(?,?,?,?,0,0,0,0)')
  for(const r of cfg.roles)add.run(r.id,r.engine,JSON.stringify(r.allow),r.limit)
  if(focus){
   // Claim the saved step in this transaction before any asynchronous I/O.
   // A concurrent discard may finish first, but it can't race the handoff.
   check(db.prepare("UPDATE ledger SET state='active',changed=? WHERE id=? AND state='review'")
     .run(started,focus).changes===1,'此记录已处理，未执行。')
   db.exec('UPDATE roles SET used=1')
  }
 })
 return cfg.watch?.resume?db.prepare('SELECT deadline FROM run').get().deadline:deadline
}
function status(db,live){
 const session=db.prepare('SELECT * FROM run').get()
 const roles=db.prepare('SELECT * FROM roles ORDER BY rowid').all().map(({allowed,...r})=>({
  ...r,queued:live?r.queued:0,paused:!!r.paused,fault:!!r.fault,allow:JSON.parse(allowed)
 }))
 const rows=db.prepare(`SELECT ledger.*,phase,seq,saved FROM ledger LEFT JOIN checkpoints USING(id)
  WHERE state IN ('active','review') ORDER BY changed DESC`).all()
 const active=live?rows.filter(r=>r.state==='active'):[]
 const idle=rows.filter(r=>!live||r.state==='review').map(r=>({...r,state:'review'}))
 const ready=idle.filter(r=>r.phase==='ready')
 const recoverable=idle.filter(r=>r.phase==='progress')
 const review=idle.filter(r=>!['ready','progress'].includes(r.phase))
 const submitted=db.prepare("SELECT count(*) AS n FROM ledger WHERE state='submitted' AND changed>=?").get(session.started).n
 return {running:live,...session,approved:!!session.approved,stopping:live&&!!session.stopping,roles,submitted,
   active:active.length,working:active,review,ready,recoverable,watch:watchStatus(db,live,session)}
}
function control(db,live,op,args){
 const [id,engine]=args
 if(op==='status'&&!args.length)return status(db,live)
 if(op==='history'&&args.length<=1){
  check(!args.length||/^[a-f0-9]{32}$/.test(id))
  const events=db.prepare(`SELECT e.id,e.at,e.event,e.seq,l.step,l.attempt,l.role,l.engine
    FROM journal_events e JOIN ledger l ON l.id=e.id WHERE (? IS NULL OR e.id=?) ORDER BY e.rowid DESC LIMIT 50`)
    .all(id??null,id??null).reverse()
  return {events}
 }
 if(op==='resolve'&&args.length===1||op==='discard'&&args.length===2&&engine==='--confirm'){
  const states=live?"state='review'":"state IN ('active','review')"
  const saved=db.prepare('SELECT phase FROM checkpoints WHERE id=?').get(id)
  check(op==='discard'?saved:!['ready','progress'].includes(saved?.phase),'有可继续的记录。放弃请使用 discard ID --confirm。')
  // Keep the tombstone: reviewing an uncertain result never enables replay.
  check(db.prepare("UPDATE ledger SET state='reviewed',changed=? WHERE id=? AND "+states).run(Date.now(),id).changes===1,
    '没有需要核实的此项记录。')
  db.prepare('DELETE FROM checkpoints WHERE id=?').run(id)
  db.prepare('UPDATE watch_tasks SET due=NULL WHERE id=?').run(id)
  return {type:op==='discard'?'discarded':'reviewed',id}
 }
 if(op==='stop'&&!args.length){
  check(live||db.prepare("SELECT 1 FROM watch WHERE state='running'").get(),'运行时未启动。')
  db.exec('UPDATE run SET stopping=1')
  if(!live)db.exec("UPDATE watch SET state='stopped',supervisor=NULL")
  return {type:'stopping'}
 }
 check(live,'运行时未启动。')
 const role=db.prepare('SELECT * FROM roles WHERE id=?').get(id||'')
 check(role,'未找到此角色。')
 if((op==='pause'||op==='resume')&&args.length===1){
  db.prepare('UPDATE roles SET paused=?,queued=0 WHERE id=?').run(+(op==='pause'),id)
 }else if(op==='engine'&&args.length===2){
  check(JSON.parse(role.allowed).includes(engine)&&(engine==='stdio'||db.prepare('SELECT approved FROM run').get().approved),
    '执行者未获本次启动授权。')
  db.prepare('UPDATE roles SET engine=? WHERE id=?').run(engine,id)
 }else throw new Problem(usage)
 return {type:op,role:id,engine}
}

function identity(row){
 const {project,job,step,attempt}=row
 check([project,job,step].every(s=>typeof s==='string'&&/^[\w-]{1,128}$/.test(s))&&Number.isSafeInteger(attempt)&&attempt>0)
 const ref={project,job,step,attempt}
 // Independent of port, token and role. A restart or handover can't bypass a
 // previous dispatch. The grant and project name never go into the journal.
 const id=createHash('sha256').update(JSON.stringify(ref)).digest('hex').slice(0,32)
 return {id,ref}
}
function childWorker(record,token,seconds,onReceipt,options={}){
 const {id,ref,role,engine}=record,{step,attempt}=ref
 const {book,hold,recover,managed,approveDelivery}=options
 const session=recover?randomUUID():undefined
 const base={id,role,step,attempt}
 const args=['--limit','1','--seconds',String(seconds),...(engine==='stdio'?['--stdio']:['--engine',engine,'--approve-model'])]
 const proc=fork(new URL('./worker.mjs',import.meta.url),args,{
  execArgv:['--no-warnings'],stdio:['pipe','pipe','ignore','ipc'],windowsHide:true,
  env:{...process.env,TANDEM_WORKER_ADDRESS:address,TANDEM_WORKER_TOKEN:token,TANDEM_WORKER_EXPECT:JSON.stringify(ref),
    ...(book?{TANDEM_WORKER_CONTINUATION:book.continuation}:{}),...(recover?{TANDEM_WORKER_RECOVER:'1'}:{})}
 })
 let rest='',waiting=false,ack=false,idle=false,stopped=false,kill,client,refused=false
 function stop(){
  if(stopped)return
  stopped=true
  client?.finish()
  if(proc.connected)proc.send('stop',()=>{})
  kill=setTimeout(()=>proc.kill(),6000)
  kill.unref()
 }
 function reply(msg){
  check(msg.session===session,'此结果不属于当前接续。')
  if(msg.type==='checkpoint'){
   check(waiting&&!stopped&&book&&msg.attempt===attempt&&msg.step===step&&typeof msg.text==='string'&&
    msg.text.trim()&&msg.text.length<=32000&&msg.text.isWellFormed()&&!msg.text.includes('\0')&&!msg.text.includes(token))
   book.checkpoint(msg.seq,msg.text)
   const saved={type:'checkpointed',...base,seq:book.seq}
   emit(saved)
   client?.send(saved)
   return
  }
  check(waiting&&!stopped&&msg.step===step&&msg.attempt===attempt&&typeof msg.text==='string'&&msg.text.trim()&&
   msg.text.length<=180000&&msg.text.isWellFormed()&&!msg.text.includes('\0'),'不匹配的回填。')
  waiting=false
  proc.stdin.write(JSON.stringify({type:'result',step,attempt,text:msg.text})+'\n')
 }
 proc.stdin.on('error',()=>{})
 proc.on('error',stop)
 if(book)proc.on('message',message=>{
  if(stopped)return
  try{
   const {type}=message
   if(type==='refused'){refused=true;return}
   if(type==='claim'){
    book.verify(message.fingerprint)
    proc.send({ack:type},e=>{if(e)stop()})
   }else if(type==='prepare'){
    book.stage(message.text)
    const paused=hold||approveDelivery&&!approveDelivery(book)
    if(!paused&&!approveDelivery)book.sending()
    proc.send({ack:type,hold:!!paused,submit:!paused},e=>{if(e)stop()})
   }else stop()
  }catch{refused=true;stop()}
 })
 proc.stdout.setEncoding('utf8').on('data',chunk=>{
  try{
   const lines=(rest+chunk).split('\n')
   rest=lines.pop()
   check(rest.length<=1400000)
   for(const line of lines){
    const e=JSON.parse(line)
    if(e.type==='done'){idle=e.reason==='idle';continue}
    check(e.step===step&&e.attempt===attempt)
    if(e.type==='task'&&engine==='stdio'&&!stopped){
     waiting=true
     const task={type:'task',...base,prompt:e.prompt,session,...(book?{workerPid:proc.pid}:{}),
       ...(recover?{resume:{seq:book.seq,text:book.text}}:{})}
     if(managed){
      try{
       client=managedClient(managed,task,reply,invalid=>{refused=invalid;stop()})
       emit({type:'assigned',...base,workerPid:proc.pid,seq:book.seq})
      }catch{refused=true;stop()}
     }else emit(task)
    }else if(e.type==='submitted'&&!ack){
     onReceipt()
     ack=true
     emit({type:'submitted',...base})
    }
   }
  }catch{stop()}
 })
 const done=new Promise(resolve=>proc.once('close',code=>{
  clearTimeout(kill)
  client?.finish()
  resolve(ack?'submitted':book?.phase==='ready'?'ready':book?.phase==='progress'&&!(managed&&refused)?'recoverable':idle&&code===0?'missed':'review')
 }))
 return {done,reply,stop,role}
}

function attachInput(active,stop){
 let rest=''
 function read(data){
  try{
   const lines=(rest+data).split('\n')
   rest=lines.pop()
   check(rest.length<=1200000)
   for(const line of lines){
    if(!line.trim())continue
    const msg=JSON.parse(line)
    if(msg.type==='stop'){stop();return}
    check(['result','checkpoint'].includes(msg.type)&&shape(msg,['type','id','step','attempt','text','session',...(msg.type==='checkpoint'?['seq']:[])])&&active.has(msg.id))
    active.get(msg.id).reply(msg)
   }
  }catch{stop('invalid')}
 }
 process.stdin.setEncoding('utf8').on('data',read)
 process.stdin.on('error',()=>stop('invalid'))
 process.stdin.on('end',()=>{if(rest.trim())stop('invalid')})
}

async function supervise(db,cfg,deadline=initialize(db,cfg)){
 const active=new Map(),pending=new Map()
 const controller=new AbortController()
 const {signal}=controller
 const watching=!!cfg.watch
 const current=watching?status(db,true):null
 let reason='',used=current?.roles.reduce((n,r)=>n+r.used,0)??0,submitted=current?.submitted??0,
   failed=current?.roles.some(r=>r.fault)??false,last=0,nextPoll=0
 const stop=(why='stopped')=>{
  if(reason)return
  reason=why
  controller.abort()
  for(const w of active.values())w.stop()
 }
 const readRoles=()=>db.prepare('SELECT * FROM roles ORDER BY rowid').all()
 const checkControl=()=>{
  if(Date.now()>=deadline)stop('deadline')
  else if(db.prepare('SELECT stopping FROM run').get().stopping)stop()
 }
 const timer=setInterval(()=>{try{checkControl()}catch{stop('error')}},200)
 process.once('SIGINT',()=>stop())
 process.once('SIGTERM',()=>stop())
 process.stdout.on('error',()=>stop('error'))
 if(watching){
  process.once('disconnect',()=>stop('disconnected'))
  process.on('message',m=>{if(m?.stop)stop()})
  if(!process.connected)stop('disconnected')
 }else if(cfg.roles.some(r=>r.allow.includes('stdio')))attachInput(active,stop)
 const seen=db.prepare('SELECT 1 FROM ledger WHERE id=?')
 const queue=db.prepare('UPDATE roles SET queued=? WHERE id=?')
 const end=db.prepare('UPDATE ledger SET state=?,changed=? WHERE id=?')
 const backlog=db.prepare(`SELECT l.*,t.due,t.tries FROM watch_tasks t JOIN ledger l USING(id)
   WHERE t.due IS NOT NULL AND l.state='review' ORDER BY t.due`)
 const running=r=>[...active.values()].some(w=>w.role===r.id)
 const blocked=r=>r.paused||r.fault||r.used>=r.cap||running(r)||watching&&backlog.all().some(t=>t.role===r.id)
 async function poll(r){
  if(blocked(r)){pending.delete(r.id);return}
  try{
   let tasks
   for(let n=0;;n++){
    try{
     tasks=(await pickup(address,cfg.tokens.get(r.id),'inbox',{},signal)).tasks
     break
    }catch(e){
     if(reason||!e.retryable||n>=(cfg.inboxRetries||0))throw e
     const delayMs=500*2**n
     emit({type:'retry',role:r.id,operation:'inbox',number:n+1,delayMs})
     await sleep(delayMs,undefined,{signal})
    }
   }
   if(reason)return
   check(Array.isArray(tasks))
   const entries=tasks.map(identity).filter(({id})=>!seen.get(id)).slice(0,cfg.limit-used)
   pending.set(r.id,entries)
  }catch{
   if(reason)return
   pending.delete(r.id)
   db.prepare('UPDATE roles SET fault=1,queued=0 WHERE id=?').run(r.id)
   emit({type:'unavailable',role:r.id})
   failed=true
  }
 }
 function launch({id,role,engine,ref,restored}){
  let worker
  try{
   const book=restored|| (cfg.secret?journal(db,{id,role,engine,ref,step:ref.step,attempt:ref.attempt},cfg.secret):null)
   worker=childWorker({id,ref,role,engine},cfg.tokens.get(role),Math.max(1,Math.ceil((deadline-Date.now())/1000)),()=>{
    receipt(db,id)
    submitted++
   },{book,hold:cfg.hold,recover:!!restored,managed:watching?cfg:null,
     approveDelivery:watching?entry=>transaction(db,()=>{
      if(reason||!process.connected||Date.now()>=deadline||db.prepare('SELECT stopping FROM run').get().stopping)return false
      entry.sending()
      return true
     }):null})
  }catch{end.run('review',Date.now(),id);stop('error');return}
  active.set(id,worker)
  worker.done.then(state=>{
   active.delete(id)
   nextPoll=0
   if(watching&&state==='recoverable'&&!reason&&enqueueRecovery({id,role,step:ref.step,attempt:ref.attempt}))return
   if(reason==='disconnected')return
   if(state==='ready'){
    end.run('review',Date.now(),id)
    emit({type:'ready',id,role,step:ref.step,attempt:ref.attempt})
   }else if(state==='review'||state==='recoverable'){
    end.run('review',Date.now(),id)
    // Intentional stops leave the confirmed cursor available to the operator.
    // An unknown submission always remains a fault, even during shutdown.
    if(!(watching&&state==='recoverable'&&['stopped','deadline'].includes(reason))){
     db.prepare('UPDATE roles SET fault=1,queued=0 WHERE id=?').run(role)
     failed=true
    }
    emit({type:state,id,role,step:ref.step,attempt:ref.attempt})
   }else if(state==='missed'){
    // No reserved attempt was found, so the worker neither invoked a model
    // nor sent any result. A racing owner may still be working on it.
    end.run('missed',Date.now(),id)
   }
  }).catch(()=>stop('error'))
 }
 function enqueueRecovery({id,role,step,attempt}){
  const {tries}=db.prepare('SELECT tries FROM watch_tasks WHERE id=?').get(id)
  const delayMs=500*2**tries
  if(tries>=(cfg.recoveries??3)||Date.now()+delayMs>=deadline)return false
  transaction(db,()=>{
   end.run('review',Date.now(),id)
   db.prepare('UPDATE watch_tasks SET due=? WHERE id=?').run(Date.now()+delayMs,id)
   db.prepare("INSERT INTO journal_events VALUES(?,?,'retry',NULL)").run(id,Date.now())
  })
  emit({type:'retry',operation:'checkpoint',number:tries+1,delayMs,id,role,step,attempt})
  return true
 }
 function recoverPending(){
  if(!watching)return false
  for(const item of backlog.all()){
   if(active.size>=cfg.parallel||item.due>Date.now())break
   const {id,role}=item
   const entry=transaction(db,()=>{
    const r=db.prepare('SELECT * FROM roles WHERE id=?').get(role)
    if(r.paused||r.fault||running(r)||db.prepare('SELECT stopping FROM run').get().stopping)return
    if(!db.prepare("UPDATE ledger SET state='active',changed=? WHERE id=? AND state='review'").run(Date.now(),id).changes)return
    const restored=journal(db,item,cfg.secret)
    check(restored.phase==='progress'&&identity(restored.ref).id===id)
    db.prepare('UPDATE watch_tasks SET tries=tries+1,due=NULL WHERE id=?').run(id)
    return {...item,ref:restored.ref,restored}
   })
   if(entry)launch(entry)
  }
  return backlog.all().length>0
 }
 function schedule(){
  const batch=[]
  transaction(db,()=>{
   checkControl()
   if(reason)return
   const roles=readRoles()
   const start=last
   for(let n=0;n<roles.length;n++){
    const i=(n+start)%roles.length,r=roles[i],entries=pending.get(r.id)
    if(!entries||blocked(r))continue
    if(active.size+batch.length<cfg.parallel&&used<cfg.limit){
     const task=entries.find(t=>!seen.get(t.id))
     if(task){
      const {id,ref}=task
      // The durable dispatch marker MUST commit before creating the worker.
      db.prepare("INSERT INTO ledger VALUES(?,?,?,?,?,'active',?)").run(id,ref.step,ref.attempt,r.id,r.engine,Date.now())
      if(watching)db.prepare('INSERT INTO watch_tasks VALUES(?,0,NULL)').run(id)
      db.prepare('UPDATE roles SET used=used+1 WHERE id=?').run(r.id)
      batch.push({...task,role:r.id,engine:r.engine})
      used++
      last=(i+1)%roles.length
     }
    }
    queue.run(entries.filter(t=>!seen.get(t.id)).length,r.id)
   }
  })
  for(const r of batch)launch(r)
 }
 try{
  emit({type:'started',roles:cfg.roles.map(r=>r.id),deadline,parallel:cfg.parallel,limit:cfg.limit,
   ...(watching?{supervisor:process.pid}:{})})
  for(const prior of current?.working??[]){
   if(prior.phase==='progress'&&enqueueRecovery(prior))continue
   end.run('review',Date.now(),prior.id)
   if(prior.phase!=='ready'){
    failed=true
    db.prepare('UPDATE roles SET fault=1,queued=0 WHERE id=?').run(prior.role)
    emit({type:'review',id:prior.id,role:prior.role})
   }
  }
  while(!reason){
   checkControl()
   if(reason)break
   const waiting=recoverPending()
   const roles=readRoles()
   const full=used>=cfg.limit||roles.every(r=>r.used>=r.cap||r.fault)
   if(full&&!active.size&&!waiting){stop('limit');break}
   if(!full&&active.size<cfg.parallel&&Date.now()>=nextPoll){
    nextPoll=Date.now()+(watching?(cfg.pollSeconds??5)*1000:1300)
    await Promise.all(roles.map(poll))
    if(reason)break
    schedule()
    if(!active.size&&cfg.once&&nextPoll&&!waiting&&(!watching||!backlog.all().length)){stop('idle');break}
   }
   await sleep(120)
  }
 }finally{
  clearInterval(timer)
  stop('error')
  await Promise.all([...active.values()].map(w=>w.done))
  if(!watching&&cfg.roles.some(r=>r.allow.includes('stdio')))process.stdin.destroy()
  if(reason!=='disconnected')db.prepare("UPDATE ledger SET state='review',changed=? WHERE state='active'").run(Date.now())
  db.exec("UPDATE roles SET queued=0")
 }
 if(watching)return {reason,submitted,used,failed:failed||['error','invalid'].includes(reason)}
 emit({type:'done',reason,submitted,used})
 if(failed||['error','invalid'].includes(reason))process.exitCode=1
}

async function continueOne(db,action,[id,approval,...extra]){
 check(!extra.length&&/^[a-f0-9]{32}$/.test(id)&&approval===(action==='inspect'?'--show':'--confirm'))
 const row=db.prepare("SELECT * FROM ledger WHERE id=? AND state IN ('review','active')").get(id)
 check(row,'没有匹配的待核对记录。')
 const secret=checkpointKey()
 let book
 try{book=journal(db,row,secret)}
 catch{throw new Problem('无法读取已保存的记录。请检查专用密钥和数据完整性。')}
 check(book.ref&&identity(book.ref).id===id,'此步骤没有可用的加密快照。')
 const {step,attempt,role}=row
 const base={id,step,attempt,role}
 if(action==='inspect')return emit({type:'snapshot',...base,phase:book.phase,seq:book.seq,text:book.text})
 checkAddress()
 const token=process.env[field(role)]
 check(token!==secret&&/^[a-f0-9]{64}$/.test(token),'请设置对应角色的专属接单凭据，未提交。')
 cleanEnvironment()
 const single={seconds:action==='deliver'?20:1800,limit:1,parallel:1,approve:false,roles:[{id:role,engine:'stdio',allow:['stdio'],limit:1}]}
 const release=()=>db.prepare("UPDATE ledger SET state='review',changed=? WHERE id=? AND state='active'").run(Date.now(),id)
 if(action==='deliver'){
  check(book.phase==='ready','仅能交付尚未尝试提交的完整结果。回执不明时请先在工作台核对。')
  initialize(db,single,id)
  try{
   const reply=await pickup(address,token,'take',{...book.ref,reserve:60,continuation:book.continuation,recover:true},
     AbortSignal.timeout(10000))
   const lease=reply.lease
   check(typeof lease==='string'&&lease.length>0&&typeof reply.prompt==='string')
   book.verify(createHash('sha256').update(reply.prompt).digest('hex'))
   transaction(db,()=>{
    check(!db.prepare('SELECT stopping FROM run').get().stopping,'已停止，未提交，保留暂存结果。')
    book.sending()
   })
   await pickup(address,token,'submit',{...book.ref,text:book.text,lease},AbortSignal.timeout(10000))
   receipt(db,id)
  }catch(e){
   if(book.phase==='sending')throw new Problem('提交回执未确认。请在工作台核对，本轮禁止重发。')
   if(e instanceof Problem&&e.message!==usage)throw e
   throw new Problem('工作台未确认原授权、轮次或提示。未提交，保留暂存结果。')
  }finally{release()}
  return emit({type:'submitted',...base})
 }
 check(action==='recover'&&book.phase==='progress'&&row.engine==='stdio','只有已确认的客户端进度可以继续。')
 // Recovery explicitly takes over a single attempt. Neither an old model
 // authorization nor a previously configured grant is reused.
 initialize(db,single,id)
 const worker=childWorker({...row,ref:book.ref},token,1800,()=>receipt(db,id),{book,hold:true,recover:true})
 const stop=()=>worker.stop()
 const timer=setInterval(()=>{
  try{if(db.prepare('SELECT stopping FROM run').get().stopping)stop()}
  catch{stop()}
 },200)
 process.once('SIGINT',stop)
 process.once('SIGTERM',stop)
 process.stdout.on('error',stop)
 attachInput(new Map([[id,worker]]),stop)
 try{
  const state=await worker.done
  check(state==='ready','未提交。请检查原授权、轮次或工作进程，先前进度仍保留。')
  emit({type:'ready',...base})
 }finally{clearInterval(timer);process.stdin.destroy();release()}
}

async function monitor(){
 check(process.send&&process.connected)
 const input=await new Promise(resolve=>{
  process.once('disconnect',()=>resolve(null))
  process.once('message',resolve)
 })
 if(!input)return
 cleanEnvironment()
 const {cfg,deadline}=input
 cfg.tokens=new Map(cfg.tokens)
 const lock=new DatabaseSync(join(runtimeHome,'runner.sqlite'))
 let db
 try{
  lock.exec('PRAGMA busy_timeout=2500')
  check(acquire(lock))
  db=new DatabaseSync(join(runtimeHome,'state.sqlite'))
  db.exec('PRAGMA busy_timeout=2500;PRAGMA synchronous=FULL')
  const row=db.prepare('SELECT * FROM watch').get()
  check(row.state==='running'&&row.binding===cfg.watch.binding&&row.supervisor===process.pid)
  const finished=await supervise(db,cfg,deadline)
  if(process.connected)process.send({finished},()=>{})
 }finally{db?.close();lock.close();if(process.connected)process.disconnect()}
}
async function main([action,...args]){
 if(action==='watch-runner')return monitor()
 if(action==='--help')return console.log(usage)
 if(action==='sample')return console.log(JSON.stringify(sample,null,2))
 if(action==='sample-client')return console.log(sampleClient)
 const single=['inspect','recover','deliver'].includes(action)
 check(single||['watch','start','pause','resume','engine','stop','status','history','resolve','discard'].includes(action))
 const cfg=action==='start'||action==='watch'?settings(args[0],args.slice(1),action==='watch'):null
 if(!cfg&&!existsSync(join(runtimeHome,'state.sqlite'))){
  if(action==='status'&&!args.length)return emit({running:false,active:0,submitted:0,working:[],review:[],roles:[],ready:[],recoverable:[]})
  if(action==='history'&&args.length<=1)return emit({events:[]})
  throw new Problem('此目录尚无运行记录。')
 }
 if(cfg)mkdirSync(runtimeHome,{recursive:true,mode:0o700})
 const owner=new DatabaseSync(join(runtimeHome,'owner.sqlite'))
 let db
 try{
  let live=!acquire(owner)
  if(!live&&existsSync(join(runtimeHome,'runner.sqlite'))){
   const runner=new DatabaseSync(join(runtimeHome,'runner.sqlite'))
   try{live=!acquire(runner)}finally{runner.close()}
  }
  check(!(cfg||single)||!live,'此目录已有运行时。请先等待其退出或执行 stop。')
  db=new DatabaseSync(join(runtimeHome,'state.sqlite'))
  db.exec('PRAGMA busy_timeout=2500')
  if(!cfg)ensureJournal(db)
  if(cfg?.watch)await watchdog(db,{...cfg,home:runtimeHome,host:address},initialize(db,cfg),emit)
  else if(cfg)await supervise(db,cfg)
  else if(single)await continueOne(db,action,args)
  else emit(transaction(db,()=>control(db,live,action,args)))
 }finally{db?.close();owner.close()}
}
try{await main(process.argv.slice(2))}
catch(e){process.exitCode=1;console.error(e instanceof Problem?e.message:'运行时已停止，请核对状态。')}
