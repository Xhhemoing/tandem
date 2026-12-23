// Explicitly authorised local JSONL clients. Never load user code in the process
// holding credentials. The worker and the client have different IPC channels.
import {fork} from 'node:child_process'
import {createHash,createHmac} from 'node:crypto'
import {realpathSync,readFileSync,statSync} from 'node:fs'
import {setTimeout as sleep} from 'node:timers/promises'

// Returned as source so the operator can inspect and modify their entry file.
export const sampleClient=String.raw`// Read-only scan of the complete prompt, including any task instructions.
import {createInterface} from 'node:readline'
let ref,scan
for await(const line of createInterface({input:process.stdin})){
 const event=JSON.parse(line)
 if(event.type==='task'){
  const {id,step,attempt,session,resume}=event
  ref={id,step,attempt,session}
  if(resume)scan=JSON.parse(resume.text)
  else{
   const lines=event.prompt.split(/\r?\n/)
   const hits=[]
   let count=0
   for(const [i,text] of lines.entries()){
    if(!/\b(?:TODO|TBD|FIXME)\b|待确认|待补充/i.test(text))continue
    count++
    if(hits.length<40)hits.push(i+1)
   }
   scan={lines:lines.length,count,hits}
   console.log(JSON.stringify({...ref,type:'checkpoint',seq:1,text:JSON.stringify(scan)}))
   continue
  }
 }else if(event.type!=='checkpointed'||event.seq!==1)process.exit(1)
 const text='已扫描完整提示共 '+scan.lines+' 行，含待办标记的有 '+scan.count+' 行。'+
   (scan.count?'行号为 '+scan.hits.join('、')+'（最多显示前 40 行）。':'')
 console.log(JSON.stringify({...ref,type:'result',text}))
 break
}`

if(process.send&&process.env.TANDEM_WATCH_CLIENT==='1'){
 delete process.env.TANDEM_WATCH_CLIENT
 process.once('disconnect',()=>process.exit(1))
 if(!process.connected)process.exit(1)
}
function digest(path){
 const stat=statSync(path)
 if(!stat.isFile()||stat.size>1024*1024||!path.endsWith('.mjs'))throw Error('Invalid client')
 return createHash('sha256').update(readFileSync(path)).digest('hex')
}
export function clientConfig(file,settings,tokens,secret,resume){
 const path=realpathSync(file)
 const hash=digest(path)
 // The binding cannot reconstruct a grant. A restart cannot repurpose a
 // checkpoint under a different role, entry point, policy or destination.
 const binding=createHmac('sha256',Buffer.from(secret,'hex'))
  .update(JSON.stringify(['watch-1',path,hash,process.cwd(),settings,[...tokens]])).digest('hex')
 return {path,hash,binding,resume}
}

export function managedClient(config,task,reply,failed){
 const {path,hash}=config.watch
 if(digest(path)!==hash)throw Error('Client changed')
 const env={TANDEM_WATCH_CLIENT:'1'}
 for(const name of ['SystemRoot','ComSpec','PATH','PATHEXT','TEMP','TMP','TMPDIR','LANG','LC_ALL']){
  if(process.env[name]!==undefined)env[name]=process.env[name]
 }
 const proc=fork(path,[],{windowsHide:true,stdio:['pipe','pipe','ignore','ipc'],env,
   execArgv:['--no-warnings','--import',import.meta.url]})
 let timer,buffer='',closed=false
 const finish=()=>{
  if(closed)return
  closed=true;clearTimeout(timer)
  if(proc.connected)proc.disconnect()
  if(proc.exitCode===null&&proc.signalCode===null)proc.kill('SIGKILL')
 }
 function fail(invalid=false){
  if(closed)return
  finish()
  failed(invalid)
 }
 function send(event){
  if(closed)return
  clearTimeout(timer)
  timer=setTimeout(()=>fail(),1000*(config.idleSeconds??900))
  timer.unref()
  proc.stdin.write(JSON.stringify(event)+'\n')
 }
 proc.on('error',()=>fail())
 proc.once('close',()=>fail())
 proc.stdin.on('error',()=>fail())
 proc.stdout.setEncoding('utf8').on('data',chunk=>{
  try{
   const lines=(buffer+chunk).split('\n')
   buffer=lines.pop()
   if(buffer.length>1200000)throw Error()
   for(const line of lines){
    if(closed)return
    if(!line.trim())continue
    if(line.length>1200000)throw Error()
    const msg=JSON.parse(line)
    if(msg.id!==task.id||!['checkpoint','result'].includes(msg.type)||
     !Object.keys(msg).every(k=>['type','id','step','attempt','session','text'].includes(k)||msg.type==='checkpoint'&&k==='seq'))throw Error()
    reply(msg)
    if(msg.type==='result')finish()
   }
  }catch{fail(true)}
 })
 send(task)
 return {send,finish}
}
export function watchStatus(db,live,session){
 const info=db.prepare('SELECT state,supervisor,retries,restarts,retryAt,startAt FROM watch').get()
 if(!info)return undefined
 const pending=db.prepare('SELECT id,role,step,attempt,tries,due FROM watch_tasks JOIN ledger USING(id) WHERE due IS NOT NULL ORDER BY due').all()
 const recoveries=db.prepare('SELECT coalesce(sum(tries),0) AS count FROM watch_tasks').get().count
 if(!live&&info.state==='running'){
  info.state=session.stopping?'stopped':Date.now()>=session.deadline?'deadline':'interrupted'
  info.supervisor=null
 }
 if(live&&info.state==='running'&&info.startAt>Date.now())info.state='scheduled'
 return {...info,recoveries,pending:['running','interrupted'].includes(info.state)?pending:[]}
}

// The outer process owns the directory lock for the entire watch, including
// backoff. A killed guardian cannot leave a runner writing through a new owner.
export async function watchdog(db,cfg,deadline,emit){
 let proc,stopping=false,final='failed'
 const stop=()=>{
  if(stopping)return
  stopping=true
  db.exec('UPDATE run SET stopping=1')
  if(proc?.connected)proc.send({stop:true},()=>{})
 }
 const interrupted=()=>stopping||db.prepare('SELECT stopping FROM run').get().stopping||Date.now()>=deadline
 process.once('SIGINT',stop)
 process.once('SIGTERM',stop)
 process.stdout.on('error',stop)
 try{
  const {startAt}=db.prepare('SELECT startAt FROM watch').get()
  if(startAt>Date.now()){
   emit({type:'scheduled',startAt,deadline})
   while(!interrupted()&&startAt>Date.now())await sleep(Math.min(500,Math.max(1,startAt-Date.now())))
  }
  while(!interrupted()){
   const current=db.prepare('SELECT * FROM watch').get()
   if(current.retryAt>Date.now()){await sleep(100);continue}
   proc=fork(new URL('./runtime.mjs',import.meta.url),['watch-runner'],{execArgv:['--no-warnings'],
    env:{...process.env,TANDEM_RUNTIME_HOME:cfg.home,TANDEM_WORKER_ADDRESS:cfg.host},
    windowsHide:true,stdio:['ignore','inherit','ignore','ipc']})
   const outcome=await new Promise(resolve=>{
    let finished
    proc.once('error',()=>{})
    proc.on('message',msg=>{if(msg?.finished)finished=msg.finished})
    proc.once('close',()=>resolve(finished))
    db.prepare('UPDATE watch SET supervisor=?,retryAt=NULL').run(proc.pid??null)
    proc.send({cfg:{...cfg,tokens:[...cfg.tokens]},deadline},()=>{})
   })
   proc=null
   db.exec('UPDATE watch SET supervisor=NULL')
   if(outcome){
    final=['stopped','deadline'].includes(outcome.reason)?outcome.reason:outcome.failed?'failed':'finished'
    emit({type:'done',...outcome})
    if(outcome.failed)process.exitCode=1
    return
   }
   if(interrupted())break
   if(current.restarts>=current.retries){process.exitCode=1;emit({type:'done',reason:'restart-limit'});return}
   const delayMs=500*2**current.restarts
   db.prepare('UPDATE watch SET restarts=restarts+1,retryAt=?').run(Date.now()+delayMs)
   emit({type:'retry',operation:'supervisor',number:current.restarts+1,delayMs})
  }
  final=Date.now()>=deadline?'deadline':'stopped'
  emit({type:'done',reason:final})
 }finally{
  if(proc?.connected)proc.send({stop:true},()=>{})
  db.prepare('UPDATE watch SET state=?,supervisor=NULL,retryAt=NULL').run(final)
  db.exec("UPDATE ledger SET state='review' WHERE state='active';UPDATE watch_tasks SET due=NULL")
 }
}
