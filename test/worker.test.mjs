import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {createApp} from '../server.mjs'

const worker=fileURLToPath(new URL('../worker.mjs',import.meta.url))
const quota=['--limit','1','--seconds','10']
const stdio=['--stdio',...quota]
const key=()=>randomBytes(32).toString('hex')
async function sandbox(t){
 const dir=await mkdtemp(join(tmpdir(),'tandem-worker-'))
 t.after(()=>rm(dir,{force:true,recursive:true,maxRetries:5}))
 return dir
}
function client(dir,address,token,args=stdio,onTask,extra={}){
 const env={...process.env,HOME:dir,USERPROFILE:dir,TANDEM_HOME:dir,TANDEM_WORKER_ADDRESS:address,TANDEM_WORKER_TOKEN:token,...extra}
 for(const k of Object.keys(env))if(k.toUpperCase()==='PATH')delete env[k]
 env.PATH=dir
 const proc=spawn(process.execPath,[worker,...args],{cwd:dir,windowsHide:true,timeout:14000,env})
 let stdout='',rest='',stderr='',events=[]
 proc.stderr.setEncoding('utf8').on('data',s=>stderr+=s)
 proc.stdin.on('error',()=>{})
 proc.stdout.setEncoding('utf8').on('data',s=>{
  stdout+=s
  const lines=(rest+s).split('\n')
  rest=lines.pop()
  for(const line of lines){
   const e=JSON.parse(line)
   events.push(e)
   if(e.type==='task'&&onTask)proc.stdin.write(JSON.stringify(onTask(e))+'\n')
  }
 })
 return new Promise((resolve,reject)=>{
  proc.on('error',reject)
  proc.on('close',(code,signal)=>resolve({code,signal,events,stderr,stdout}))
 })
}
async function channel(t,dir,handler){
 const requests=[]
 const server=createServer(async(req,res)=>{
  let s=''
  for await(const buf of req)s+=buf
  const route=req.url.split('/').at(-1),body=JSON.parse(s)
  requests.push({route,body})
  const value=handler?.(route,res,body)
  if(res.destroyed)return
  const task={project:'team',job:'job',step:'step-id',attempt:3,role:'复核'}
  res.end(JSON.stringify(value??({inbox:{tasks:[task]},take:{prompt:'核对时长'},submit:{ok:true}}[route])))
 })
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
 t.after(()=>{server.close();server.closeAllConnections()})
 const address='http://127.0.0.1:'+server.address().port
 await writeFile(join(dir,'local.json'),JSON.stringify({address,pickup:key()}))
 return {address,requests}
}
const reply=(e,text)=>({type:'result',step:e.step,attempt:e.attempt,text})
test('supervised workers do not take a later attempt or dispatch to an unreserved worker',async t=>{
 const dir=await sandbox(t),{address,requests}=await channel(t,dir)
 const run=attempt=>client(dir,address,key(),stdio,e=>reply(e,'no'),{
  TANDEM_WORKER_EXPECT:JSON.stringify({project:'team',job:'job',step:'step-id',attempt})
 })
 const changed=await run(2)
 assert.equal(changed.code,0)
 assert.deepEqual(changed.events,[{type:'done',reason:'idle',submitted:0}])
 const stale=await run(3)
 assert.equal(stale.code,1)
 assert.deepEqual(stale.events,[])
 assert.deepEqual(requests.map(r=>r.route),['inbox','inbox','take'])
})
test('standalone stdio process handles a real crew member step and only its exact attempt',async t=>{
 let app
 t.after(()=>app?.close())
 const dir=await sandbox(t)
 app=await createApp({dir:join(dir,'host'),engineCatalog:async()=>[]})
 const project=app.db.list()[0].id
 const call=(name,b={})=>app.api(name,{project,...b})
 const {id:job}=await call('run',{goal:'只核对排期',mode:'crew',memory:false,approved:true,
  crew:{planner:'external',reviewer:'external',width:1,limit:1,pool:[{name:'排期员',engine:'external',skills:['audit']}]}})
 const [plan]=(await call('inbox')).tasks
 await call('submit',{...plan,text:JSON.stringify({steps:[{name:'核算',skill:'audit',task:'计算六人每人半小时',needs:[]}]})})
 const [step]=(await call('inbox')).tasks
 const {token}=await call('agent/issue',{role:'crew',job,member:'p0',name:'专职排期员',minutes:10})
 const r=await client(dir,app.address,token,stdio,e=>reply(e,'六人共 180 分钟。\n扣除并行时间另计。'))
 assert.equal(r.code,0,r.stderr)
 assert.deepEqual(r.events.map(e=>e.type),['task','submitted','done'])
 assert.ok(!(r.stdout+r.stderr).includes(token))
 assert.equal(r.events[0].step,step.step)
 assert.match(r.events[0].prompt,/计算六人/)
 assert.equal(r.events[0].attempt,step.attempt)
 const j=app.db.read(project).jobs[0]
 assert.equal(j.stages[1].actor,'专职排期员')
 assert.match(j.stages[1].text,/180 分钟/)
 assert.equal(j.stages.at(-1).status,'waiting')
})
test('no profile fallback, overbroad budget, undeclared client or implicit model authorization',async t=>{
 const dir=await sandbox(t),{address,requests}=await channel(t,dir)
 for(const [url,token,args] of [
  [address,'',stdio],['',key(),stdio],[address,key().slice(0,48),stdio],['http://127.0.0.1:1@localhost',key(),stdio],
  [address,key(),['--engine','pi',...quota]],[address,key(),['--stdio','--limit','1']],
  [address,key(),['--stdio','--limit','21','--seconds','4']],[address,key(),['--engine','gemini','--approve-model',...quota]]
 ]){
  const r=await client(dir,url,token,args,()=>({type:'stop'}))
  assert.equal(r.code,1)
  if(token)assert.ok(!(r.stdout+r.stderr).includes(token))
 }
 assert.equal(requests.length,0)
})
test('unknown submit acknowledgement is never replayed and stale replies never write',async t=>{
 const dir=await sandbox(t),{address,requests}=await channel(t,dir,(route,res)=>{
  if(route==='submit')res.destroy()
 })
 const a=await client(dir,address,key(),stdio,e=>({...reply(e,'late'),attempt:4}))
 assert.equal(a.code,1)
 assert.match(a.stderr,/轮次/)
 const b=await client(dir,address,key(),['--stdio','--seconds','8','--limit','2','--wait'],e=>reply(e,'新结果'))
 assert.equal(b.code,1)
 assert.match(b.stderr,/核实/)
 assert.deepEqual(requests.filter(r=>r.route==='submit').map(r=>r.body),
   [{project:'team',job:'job',step:'step-id',attempt:3,text:'新结果'}])
})
test('engine subprocess has no worker credentials or host profile pointer and never receives prompt on argv',async t=>{
 const dir=await sandbox(t),{address,requests}=await channel(t,dir)
 const pkg=join(dir,'node_modules','@earendil-works','pi-coding-agent')
 await mkdir(pkg,{recursive:true})
 await writeFile(join(pkg,'package.json'),JSON.stringify({name:'@earendil-works/pi-coding-agent',bin:{pi:'entry.mjs'}}))
 await writeFile(join(pkg,'entry.mjs'),[
   'let data=""; process.stdin.setEncoding("utf8"); for await(const s of process.stdin)data+=s',
   'const bad=Object.keys(process.env).some(k=>/^TANDEM_(WORKER_|HOME)/i.test(k))',
   'if(bad||process.argv.some(s=>s.includes("核对时长"))||!data.includes("核对时长"))process.exit(3)',
   'console.log("夹具结果")'
 ].join('\n'))
 const r=await client(dir,address,key(),['--engine','pi','--approve-model',...quota])
 assert.equal(r.code,0,r.stderr)
 assert.doesNotMatch(r.stdout,/夹具结果|核对时长/)
 assert.equal(requests.at(-1).body.text,'夹具结果')
})
test('waiting for a client stops cleanly on stop or deadline, and a step selector cannot claim others',async t=>{
 const dir=await sandbox(t),{address,requests}=await channel(t,dir)
 const skip=await client(dir,address,key(),[...stdio,'--step','absent'])
 assert.equal(skip.code,0)
 assert.equal(skip.events.at(-1).submitted,0)
 const stopped=await client(dir,address,key(),stdio,()=>({type:'stop'}))
 assert.equal(stopped.code,0)
 assert.equal(stopped.events.at(-1).reason,'stopped')
 const expired=await client(dir,address,key(),['--stdio','--seconds','1','--limit','1'])
 assert.equal(expired.code,1)
 assert.match(expired.stderr,/时限/)
 assert.deepEqual(requests.map(r=>r.route),['inbox','inbox','take','inbox','take'])
})
test('a worker can wait for a new assignment and exits at its declared number of committed steps',async t=>{
 const dir=await sandbox(t)
 let turn=0
 const {address,requests}=await channel(t,dir,route=>{
  if(route==='inbox')return {tasks:turn++?[{project:'a',job:'b',step:'id'+turn,attempt:turn,role:'校稿'}]:[]}
 })
 const r=await client(dir,address,key(),['--stdio','--limit','2','--seconds','10','--wait'],e=>reply(e,'完成 '+e.attempt))
 assert.equal(r.code,0,r.stderr)
 assert.deepEqual(r.events.at(-1),{type:'done',reason:'limit',submitted:2})
 assert.deepEqual(requests.filter(r=>r.route==='submit').map(r=>r.body.text),['完成 2','完成 3'])
 assert.equal(turn,3)
})
