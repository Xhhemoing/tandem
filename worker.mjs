// A standalone, bounded step runner. The local browser key, database and desktop
// configuration are deliberately outside this process's protocol.
import {request} from 'node:http'
import {setTimeout as sleep} from 'node:timers/promises'
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'

const usage='node worker.mjs (--stdio | --engine ollama|codex|pi|claude --approve-model) --limit N --seconds N [--wait] [--step ID]'
const unknown='提交状态未知。请先在工作台核实结果，本进程不会重发。'
class Problem extends Error{}
const check=(ok,message=usage)=>{if(!ok)throw new Problem(message)}
function options(args){
 const address=process.env.TANDEM_WORKER_ADDRESS,token=process.env.TANDEM_WORKER_TOKEN
 const expect=process.env.TANDEM_WORKER_EXPECT
 const continuation=process.env.TANDEM_WORKER_CONTINUATION
 const recover=process.env.TANDEM_WORKER_RECOVER==='1'
 // runEngine starts children with process.env. Strip the grant and the
 // supervisor's selection before loading it, including Windows case variants.
 for(const name of Object.keys(process.env)){
  if(/^TANDEM_(?!OLLAMA_MODEL$)/i.test(name))delete process.env[name]
 }
 const flags=new Set(['--stdio','--wait','--approve-model'])
 const params=new Set(['--limit','--seconds','--engine','--step'])
 const parsed=new Map()
 for(let i=0;i<args.length;i++){
  const k=args[i]
  check(!parsed.has(k))
  if(flags.has(k))parsed.set(k,true)
  else{
   check(params.has(k)&&i+1<args.length&&!args[i+1].startsWith('--'))
   parsed.set(k,args[++i])
  }
 }
 const engine=parsed.get('--engine'),step=parsed.get('--step')
 if(parsed.has('--stdio'))check(engine===undefined&&!parsed.has('--approve-model'))
 else{
  check(['ollama','pi','codex','claude'].includes(engine))
  check(parsed.has('--approve-model'),'调用模型可能传送资料或收费。请核对后显式指定 --approve-model。')
 }
 const integer=(k,max)=>{
  const value=parsed.get(k)
  check(/^[1-9]\d{0,5}$/.test(value)&&Number(value)<=max,k+' 须为 1 至 '+max+' 的整数。')
  return Number(value)
 }
 check(step===undefined||/^[\w-]{1,128}$/.test(step))
 check(/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(address)&&Number(address.split(':').at(-1))<=65535&&
       /^[a-f0-9]{64}$/.test(token),'请同时设置本机 TANDEM_WORKER_ADDRESS 与专属 TANDEM_WORKER_TOKEN。')
 const expected=expect===undefined?null:JSON.parse(expect)
 if(expect!==undefined)check(expected&&[expected.project,expected.job,expected.step].every(x=>typeof x==='string'&&x.length)&&
   Number.isSafeInteger(expected.attempt)&&expected.attempt>0)
 if(continuation!==undefined||recover)check(process.send&&expected&&/^[a-f0-9]{64}$/.test(continuation)&&(!recover||!engine))
 return {address,token,expected,engine,step,continuation,recover,wait:parsed.has('--wait'),limit:integer('--limit',20),seconds:integer('--seconds',continuation&&!engine?259200:28800)}
}

// A new direct loopback connection for each request. No redirect, proxy,
// application-level retry, or copying of server error text into logs.
export function pickup(address,token,route,body,session){
 session.throwIfAborted()
 const signal=AbortSignal.any([session,AbortSignal.timeout(10000)])
 return new Promise((resolve,reject)=>{
  const fail=()=>reject(Object.assign(new Problem(route==='submit'?unknown:'本机接单服务未返回有效结果。'),{retryable:route==='inbox'}))
  const req=request(address+'/api/'+route,{method:'POST',agent:false,signal,
    headers:{'Content-Type':'application/json','X-Tandem':token}},res=>{
   const parts=[]
   let size=0
   res.on('error',fail)
   res.on('aborted',fail)
   res.on('data',chunk=>{
    size+=chunk.length
    if(size>8*1024*1024){fail();res.destroy()}
    else parts.push(chunk)
   })
   res.on('end',()=>{
    if(res.statusCode>=400&&res.statusCode<500){
     reject(Object.assign(new Problem('接单请求被拒绝，请检查授权、步骤轮次和返回格式。'),{refused:true}));return
    }
    if(res.statusCode!==200||!res.complete){fail();return}
    try{
     const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts)))
     if(!data||typeof data!=='object'||Array.isArray(data)||route==='submit'&&data.ok!==true){fail();return}
     resolve(data)
    }catch{fail()}
   })
  })
  req.on('error',fail)
  req.end(JSON.stringify(body))
 })
}

function emit(event){process.stdout.write(JSON.stringify(event)+'\n')}

function stdio(channel,stop){
 let pending,rest=''
 const invalid=()=>channel.abort(new Problem('需要与当前步骤和轮次匹配的单行 JSON。'))
 process.stdin.setEncoding('utf8')
 process.stdin.on('data',chunk=>{
  if(channel.signal.aborted)return
  const lines=(rest+chunk).split('\n')
  rest=lines.pop()
  if(rest.length>1200000)return invalid()
  for(const line of lines){
   if(!line.trim())continue
   if(line.length>1200000)return invalid()
   let reply
   try{reply=JSON.parse(line)}catch{return invalid()}
   if(reply?.type==='stop'&&Object.keys(reply).length===1)return stop()
   if(!pending||reply?.type!=='result'||reply.step!==pending.step||reply.attempt!==pending.attempt||
      Object.keys(reply).length!==4||typeof reply.text!=='string')return invalid()
   pending.resolve(reply.text)
   pending=null
  }
 })
 process.stdin.on('error',invalid)
 process.stdin.on('end',()=>{if(pending||rest.trim())invalid()})
 return (ref,role,prompt)=>new Promise((resolve,reject)=>{
  const {step,attempt}=ref
  if(process.stdin.readableEnded||process.stdin.destroyed){reject(new Problem('客户端未连接。'));return}
  const abort=()=>reject(channel.signal.reason)
  channel.signal.addEventListener('abort',abort,{once:true})
  pending={step,attempt,resolve:value=>{channel.signal.removeEventListener('abort',abort);resolve(value)}}
  emit({type:'task',step,attempt,role,prompt})
 })
}

// A supervised worker never submits a result before the journal owner has
// confirmed durable storage and, separately, authorized this specific send.
function notifyOwner(message,signal){
 signal.throwIfAborted()
 return new Promise((resolve,reject)=>{
  function finish(error,data){
   process.off('message',reply)
   signal.removeEventListener('abort',abort)
   if(error)reject(error);else resolve(data)
  }
  const abort=()=>finish(signal.reason)
  const reply=msg=>{if(msg?.ack===message.type)finish(null,msg)}
  signal.addEventListener('abort',abort,{once:true})
  process.on('message',reply)
  process.send(message,e=>{if(e)finish(e)})
 })
}

async function main({address,token,expected,engine,step,wait,limit,seconds,continuation,recover}){
 const post=(...args)=>pickup(address,token,...args)
 const channel=new AbortController(),{signal}=channel
 const stopped=new Problem('已停止。')
 const stop=()=>channel.abort(stopped)
 const deadline=setTimeout(()=>channel.abort(new Problem('已达到运行时限。')),seconds*1000)
 const until=Date.now()+seconds*1000
 const seen=new Set()
 let submitted=0
 process.once('SIGINT',stop)
 process.once('SIGTERM',stop)
 if(process.send){
  process.once('disconnect',stop)
  process.on('message',m=>{if(m==='stop')stop()})
  if(!process.connected)stop()
 }
 process.stdout.on('error',stop)
 const ask=engine?null:stdio(channel,stop)
 let reason='limit'
 try{
  while(submitted<limit){
   const {tasks}=recover?{tasks:[{...expected,role:'恢复'}]}:await post('inbox',{},signal)
   check(Array.isArray(tasks),'接单清单格式错误。')
   const row=tasks.find(r=>(!step||r?.step===step)&&
      (!expected||['project','job','step','attempt'].every(k=>r?.[k]===expected[k])))
   if(!row){
    if(!wait){reason='idle';break}
    await sleep(1500,undefined,{signal})
    continue
   }
   const ref={project:row.project,job:row.job,step:row.step,attempt:row.attempt}
   check([ref.project,ref.job,ref.step].every(x=>typeof x==='string'&&x.length&&x.length<=128)&&
    Number.isSafeInteger(ref.attempt)&&ref.attempt>0&&typeof row.role==='string','等待步骤格式错误。')
   const id=JSON.stringify(ref)
   check(!seen.has(id),'同一轮次再次出现，请在工作台核实。')
   seen.add(id)
   const {prompt,lease}=await post('take',{...ref,reserve:Math.max(1,Math.ceil((until-Date.now())/1000)),
    continuation,recover:recover||undefined},signal)
   if(expected)check(typeof lease==='string'&&lease.length>0,'本机服务未确认占用本轮步骤。')
   check(typeof prompt==='string'&&prompt.trim()&&!prompt.includes(token),'任务内容无效。')
   if(continuation)await notifyOwner({type:'claim',fingerprint:createHash('sha256').update(prompt).digest('hex')},signal)
   signal.throwIfAborted()
   let text
   if(engine){
    const {runEngine}=await import('./engines.mjs')
    try{text=await runEngine({engine,prompt,signal})}
    catch{throw new Problem('执行者未返回有效结果。请检查本机配置和用量，未自动重试。')}
   }else text=await ask(ref,row.role,prompt)
   signal.throwIfAborted()
   check(typeof text==='string'&&text.trim()&&text.length<=180000&&text.isWellFormed()&&
     !text.includes('\0')&&!text.includes(token),'请返回 1 至 180000 字符的有效结果。')
   if(continuation){
    const receipt=await notifyOwner({type:'prepare',text},signal)
    if(receipt.hold===true){reason='held';break}
    check(receipt.submit===true)
   }
   await post('submit',{...ref,lease,text},signal)
   submitted++
   emit({type:'submitted',step:ref.step,attempt:ref.attempt})
   if(step){reason='step';break}
  }
 }catch(e){
  if(e.refused&&process.connected)process.send({type:'refused'},()=>{})
  // Cancellation cannot tell whether an already-posted result committed.
  if(e instanceof Problem&&e.message===unknown)throw e
  if(signal.reason===stopped)reason='stopped'
  else throw signal.reason||e
 }finally{
  clearTimeout(deadline)
  if(!engine)process.stdin.destroy()
 }
 emit({type:'done',reason,submitted})
}
if(import.meta.main??(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url))try{
 const args=process.argv.slice(2)
 if(args.length===1&&args[0]==='--help')console.log(usage)
 else await main(options(args))
}catch(e){
 process.exitCode=1
 console.error(e instanceof Problem?e.message:'工作进程异常退出，请在工作台核对记录。')
}finally{
 if(process.connected)process.disconnect()
}
