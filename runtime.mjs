// Standalone multi-role supervisor for the same loopback protocol as worker.mjs.
import {fork} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync,mkdirSync,readFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {setTimeout as sleep} from 'node:timers/promises'
import {pickup} from './worker.mjs'

const usage='node runtime.mjs sample | start team.json [--once] [--approve-model] | status | stop | pause ROLE | resume ROLE | engine ROLE NAME | resolve ID'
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
function settings(path,flags){
 check(new Set(flags).size===flags.length&&flags.every(s=>s==='--once'||s==='--approve-model'))
 const approve=flags.includes('--approve-model'),once=flags.includes('--once')
 let cfg
 try{
  const raw=readFileSync(path,'utf8')
  if(raw.length<32000)cfg=JSON.parse(raw.replace(/^\uFEFF/,''))
 }catch{}
 check(shape(cfg,['seconds','parallel','limit','roles'])&&integer(cfg.seconds,28800)&&integer(cfg.parallel,4)&&
   integer(cfg.limit,20)&&Array.isArray(cfg.roles)&&integer(cfg.roles.length,8),'无效配置。请用 sample 查看示例。')
 check(/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(address)&&Number(address.split(':').at(-1))<=65535,
   '请设置本机 TANDEM_WORKER_ADDRESS。')
 const ids=new Set(),tokens=new Map()
 for(const r of cfg.roles){
  check(shape(r,['id','engine','allow','limit'])&&typeof r.id==='string'&&/^[a-z][a-z0-9_]{0,23}$/.test(r.id)&&
   !ids.has(r.id)&&integer(r.limit,20)&&Array.isArray(r.allow)&&integer(r.allow.length,5)&&
   r.allow.every(e=>engines.has(e))&&r.allow.includes(r.engine),'角色标识、执行者、允许列表或限额无效。')
  check(r.engine==='stdio'||approve,'启动模型须显式指定 --approve-model。')
  ids.add(r.id)
  const token=process.env[field(r.id)]
  check(/^[a-f0-9]{64}$/.test(token)&&![...tokens.values()].includes(token),'请为每个角色设置不同的专属接单凭据。')
  tokens.set(r.id,token)
 }
 // Only the selected grant will be passed to a worker. No model process gets
 // the supervisor's set of tokens or its database path.
 for(const k of Object.keys(process.env)){
  if(/^TANDEM_(?!OLLAMA_MODEL$)|^NODE_OPTIONS$/i.test(k))delete process.env[k]
 }
 return {...cfg,tokens,approve,once}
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
function initialize(db,cfg){
 db.exec(`PRAGMA synchronous=FULL;
 CREATE TABLE IF NOT EXISTS run(started INTEGER,deadline INTEGER,capacity INTEGER,parallel INTEGER,approved INTEGER,stopping INTEGER);
 CREATE TABLE IF NOT EXISTS roles(id TEXT PRIMARY KEY,engine TEXT,allowed TEXT,cap INTEGER,used INTEGER,paused INTEGER,queued INTEGER,fault INTEGER);
 CREATE TABLE IF NOT EXISTS ledger(id TEXT PRIMARY KEY,step TEXT,attempt INTEGER,role TEXT,engine TEXT,state TEXT,changed INTEGER);
 CREATE INDEX IF NOT EXISTS ledger_by_state ON ledger(state,changed);`)
 const started=Date.now(),deadline=started+cfg.seconds*1000
 transaction(db,()=>{
  db.exec("UPDATE ledger SET state='review' WHERE state='active';DELETE FROM run;DELETE FROM roles")
  db.prepare('INSERT INTO run VALUES(?,?,?,?,?,0)').run(started,deadline,cfg.limit,cfg.parallel,+cfg.approve)
  const add=db.prepare('INSERT INTO roles VALUES(?,?,?,?,0,0,0,0)')
  for(const r of cfg.roles)add.run(r.id,r.engine,JSON.stringify(r.allow),r.limit)
 })
 return deadline
}
function status(db,live){
 const session=db.prepare('SELECT * FROM run').get()
 const roles=db.prepare('SELECT * FROM roles ORDER BY rowid').all().map(({allowed,...r})=>({
  ...r,queued:live?r.queued:0,paused:!!r.paused,fault:!!r.fault,allow:JSON.parse(allowed)
 }))
 const rows=db.prepare("SELECT * FROM ledger WHERE state IN ('active','review') ORDER BY changed DESC").all()
 const active=live?rows.filter(r=>r.state==='active'):[]
 const review=rows.filter(r=>!live||r.state==='review').map(r=>({...r,state:'review'}))
 const submitted=db.prepare("SELECT count(*) AS n FROM ledger WHERE state='submitted' AND changed>=?").get(session.started).n
 return {running:live,...session,approved:!!session.approved,stopping:live&&!!session.stopping,roles,submitted,
   active:active.length,working:active,review}
}
function control(db,live,op,args){
 const [id,engine]=args
 if(op==='status'&&!args.length)return status(db,live)
 if(op==='resolve'&&args.length===1){
  const states=live?"state='review'":"state IN ('active','review')"
  // Keep the tombstone: reviewing an uncertain result never enables replay.
  check(db.prepare("UPDATE ledger SET state='reviewed' WHERE id=? AND "+states).run(id).changes===1,
    '没有需要核实的此项记录。')
  return {type:'reviewed',id}
 }
 check(live,'运行时未启动。')
 if(op==='stop'&&!args.length){
  db.exec('UPDATE run SET stopping=1')
  return {type:'stopping'}
 }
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
function childWorker(record,token,seconds,onReceipt){
 const {id,ref,role,engine}=record,{step,attempt}=ref
 const base={id,role,step,attempt}
 const args=['--limit','1','--seconds',String(seconds),...(engine==='stdio'?['--stdio']:['--engine',engine,'--approve-model'])]
 const proc=fork(new URL('./worker.mjs',import.meta.url),args,{
  execArgv:['--no-warnings'],stdio:['pipe','pipe','ignore','ipc'],windowsHide:true,
  env:{...process.env,TANDEM_WORKER_ADDRESS:address,TANDEM_WORKER_TOKEN:token,TANDEM_WORKER_EXPECT:JSON.stringify(ref)}
 })
 let rest='',waiting=false,ack=false,idle=false,stopped=false,kill
 function stop(){
  if(stopped)return
  stopped=true
  if(proc.connected)proc.send('stop',()=>{})
  kill=setTimeout(()=>proc.kill(),6000)
  kill.unref()
 }
 function reply(msg){
  check(waiting&&!stopped&&msg.step===step&&msg.attempt===attempt&&typeof msg.text==='string'&&msg.text.trim()&&
   msg.text.length<=180000&&msg.text.isWellFormed()&&!msg.text.includes('\0'),'不匹配的回填。')
  waiting=false
  proc.stdin.write(JSON.stringify({type:'result',step,attempt,text:msg.text})+'\n')
 }
 proc.stdin.on('error',()=>{})
 proc.on('error',stop)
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
     emit({type:'task',...base,prompt:e.prompt})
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
  resolve(ack?'submitted':idle&&code===0?'missed':'review')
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
    check(shape(msg,['type','id','step','attempt','text'])&&msg.type==='result'&&active.has(msg.id))
    active.get(msg.id).reply(msg)
   }
  }catch{stop('invalid')}
 }
 process.stdin.setEncoding('utf8').on('data',read)
 process.stdin.on('error',()=>stop('invalid'))
 process.stdin.on('end',()=>{if(rest.trim())stop('invalid')})
}

async function supervise(db,cfg){
 const deadline=initialize(db,cfg)
 const active=new Map(),pending=new Map()
 const controller=new AbortController()
 const {signal}=controller
 let reason='',used=0,submitted=0,failed=false,last=0,nextPoll=0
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
 if(cfg.roles.some(r=>r.allow.includes('stdio')))attachInput(active,stop)
 const seen=db.prepare('SELECT 1 FROM ledger WHERE id=?')
 const queue=db.prepare('UPDATE roles SET queued=? WHERE id=?')
 const end=db.prepare('UPDATE ledger SET state=?,changed=? WHERE id=?')
 const blocked=r=>r.paused||r.fault||r.used>=r.cap||[...active.values()].some(w=>w.role===r.id)
 async function poll(r){
  if(blocked(r)){pending.delete(r.id);return}
  try{
   const {tasks}=await pickup(address,cfg.tokens.get(r.id),'inbox',{},signal)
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
 function launch({id,role,engine,ref}){
  let worker
  try{
   worker=childWorker({id,ref,role,engine},cfg.tokens.get(role),Math.max(1,Math.ceil((deadline-Date.now())/1000)),()=>{
    end.run('submitted',Date.now(),id)
    submitted++
   })
  }catch{end.run('review',Date.now(),id);stop('error');return}
  active.set(id,worker)
  worker.done.then(state=>{
   active.delete(id)
   nextPoll=0
   if(state==='review'){
    end.run('review',Date.now(),id)
    db.prepare('UPDATE roles SET fault=1,queued=0 WHERE id=?').run(role)
    emit({type:'review',id,role,step:ref.step,attempt:ref.attempt})
    failed=true
   }else if(state==='missed'){
    // No reserved attempt was found, so the worker neither invoked a model
    // nor sent any result. A racing owner may still be working on it.
    end.run('missed',Date.now(),id)
   }
  }).catch(()=>stop('error'))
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
  emit({type:'started',roles:cfg.roles.map(r=>r.id),deadline,parallel:cfg.parallel,limit:cfg.limit})
  while(!reason){
   checkControl()
   if(reason)break
   const roles=readRoles()
   const full=used>=cfg.limit||roles.every(r=>r.used>=r.cap||r.fault)
   if(full&&!active.size){stop('limit');break}
   if(!full&&active.size<cfg.parallel&&Date.now()>=nextPoll){
    nextPoll=Date.now()+1300
    await Promise.all(roles.map(poll))
    if(reason)break
    schedule()
    if(!active.size&&cfg.once&&nextPoll){stop('idle');break}
   }
   await sleep(120)
  }
 }finally{
  clearInterval(timer)
  stop('error')
  await Promise.all([...active.values()].map(w=>w.done))
  if(cfg.roles.some(r=>r.allow.includes('stdio')))process.stdin.destroy()
  db.exec("UPDATE ledger SET state='review' WHERE state='active';UPDATE roles SET queued=0")
 }
 emit({type:'done',reason,submitted,used})
 if(failed||['error','invalid'].includes(reason))process.exitCode=1
}

async function main([action,...args]){
 if(action==='--help')return console.log(usage)
 if(action==='sample')return console.log(JSON.stringify(sample,null,2))
 check(['start','pause','resume','engine','stop','status','resolve'].includes(action))
 const cfg=action==='start'?settings(args[0],args.slice(1)):null
 if(action==='status'&&!args.length&&!existsSync(join(runtimeHome,'state.sqlite'))){
  return emit({running:false,active:0,submitted:0,working:[],review:[],roles:[]})
 }
 if(cfg)mkdirSync(runtimeHome,{recursive:true,mode:0o700})
 const owner=new DatabaseSync(join(runtimeHome,'owner.sqlite'))
 let db
 try{
  const live=!acquire(owner)
  check(!cfg||!live,'此目录已有运行时。')
  db=new DatabaseSync(join(runtimeHome,'state.sqlite'))
  db.exec('PRAGMA busy_timeout=2500')
  if(cfg)await supervise(db,cfg)
  else emit(transaction(db,()=>control(db,live,action,args)))
 }finally{db?.close();owner.close()}
}
try{await main(process.argv.slice(2))}
catch(e){process.exitCode=1;console.error(e instanceof Problem?e.message:'运行时已停止，请核对状态。')}
