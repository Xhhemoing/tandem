import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {createServer} from 'node:http'
import {randomBytes} from 'node:crypto'
import {mkdir,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {setTimeout as wait} from 'node:timers/promises'
import {createApp} from '../server.mjs'

const key=()=>randomBytes(32).toString('hex')
const binary=fileURLToPath(new URL('../runtime.mjs',import.meta.url))
const role=(id,engine='stdio',allow=[engine])=>({id,engine,allow,limit:3})
const base={seconds:40,parallel:2,limit:3,roles:[role('writer'),role('audit')]}
const task=(step,attempt=1)=>({project:'p',job:'j',step,attempt,role:'组员',goal:'never persist this'})
async function setup(t,config=base){
 const dir=await mkdtemp(join(tmpdir(),'tandem runtime-')),home=join(dir,'state')
 const env={...process.env,HOME:dir,USERPROFILE:dir,TANDEM_RUNTIME_HOME:home}
 for(const k in env)if(/^PATH$|^TANDEM_WORKER_/i.test(k))delete env[k]
 Object.assign(env,{PATH:dir,TANDEM_WORKER_WRITER_TOKEN:key(),TANDEM_WORKER_AUDIT_TOKEN:key()})
 const processes=new Set(),cleanup=[]
 t.after(async()=>{
  for(const child of processes)child.kill()
  for(const close of cleanup)close()
  await rm(dir,{recursive:true,force:true,maxRetries:8,retryDelay:200})
 })
 await writeFile(join(dir,'team.json'),JSON.stringify(config))
 function run(...args){
  const proc=spawn(process.execPath,['--no-warnings',binary,...args],{env,cwd:dir,timeout:50000,windowsHide:true})
  processes.add(proc)
  let stdout='',stderr='',rest=''
  const events=[]
  proc.stdin.on('error',()=>{})
  proc.stdout.setEncoding('utf8').on('data',chunk=>{
   stdout+=chunk
   const lines=(rest+chunk).split('\n')
   rest=lines.pop()
   for(const line of lines){
    if(line.trim())events.push(JSON.parse(line))
   }
  })
  proc.stderr.setEncoding('utf8').on('data',chunk=>{stderr+=chunk})
  let closed=false
  const done=new Promise(resolve=>proc.once('close',code=>{
   closed=true
   processes.delete(proc)
   resolve({code,stdout,stderr,events})
  }))
  return {proc,events,done,async event(type,count=1){
   for(let n=0;n<500;n++){
    const matching=events.filter(e=>e.type===type)
    if(matching.length>=count)return matching[count-1]
    if(closed)break
    await wait(30)
   }
   assert.fail('missing '+type+' '+count+' '+JSON.stringify(events)+' '+stderr)
  },reply(e,text){proc.stdin.write(JSON.stringify({type:'result',id:e.id,step:e.step,attempt:e.attempt,text})+'\n')}}
 }
 const start=(...flags)=>run('start','team.json',...flags)
 const control=async(...args)=>{
  const {code,events,stderr}=await run(...args).done
  assert.equal(code,0,stderr)
  return events[0]
 }
 return {dir,home,env,run,start,control,cleanup}
}
async function mockHost(t,env,handler){
 const requests=[]
 const server=createServer(async(req,res)=>{
  let raw=''
  for await(const chunk of req)raw+=chunk
  const token=req.headers['x-tandem']
  const role=token===env.TANDEM_WORKER_WRITER_TOKEN?'writer':token===env.TANDEM_WORKER_AUDIT_TOKEN?'audit':'unknown'
  const route=req.url.split('/').at(-1),body=JSON.parse(raw)
  requests.push({role,route,body})
  const response=handler?.({role,route,body,res})
  if(!res.destroyed)res.end(JSON.stringify(response??{inbox:{tasks:[task(role)]},take:{lease:key(),prompt:'sensitive-only'},submit:{ok:true}}[route]))
 })
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
 t.after(()=>{server.close();server.closeAllConnections()})
 env.TANDEM_WORKER_ADDRESS='http://127.0.0.1:'+server.address().port
 return requests
}

test('status is usable before first launch and does not require a credential or a running workspace',async t=>{
 const {control,home}=await setup(t)
 const first=await control('status')
 assert.equal(first.running,false)
 assert.equal(first.active,0)
 assert.deepEqual(first.review,[])
 await assert.rejects(readdir(home),e=>e.code==='ENOENT')
})
test('runtime takes two real independent crew steps concurrently then passes both to a scoped reviewer',async t=>{
 const {dir,env,start,control,cleanup}=await setup(t,{...base,roles:[...base.roles,role('editor')]})
 const app=await createApp({dir:join(dir,'host'),engineCatalog:async()=>[]})
 cleanup.push(()=>app.close())
 const project=app.db.list()[0].id
 const call=(op,b={})=>app.api(op,{project,...b})
 const {id:job}=await call('run',{goal:'排期和说明',mode:'crew',memory:false,approved:true,crew:{
  planner:'external',reviewer:'external',limit:2,width:2,revise:false,
  pool:[{name:'甲',skills:['writing'],engine:'external'},{name:'乙',skills:['audit'],engine:'external'}]}})
 const [plan]=(await call('inbox')).tasks
 await call('submit',{...plan,text:JSON.stringify({steps:[
  {name:'说明',skill:'writing',task:'写一份说明',needs:[]},{name:'核算',skill:'audit',task:'核对账目',needs:[]}]})})
 env.TANDEM_WORKER_ADDRESS=app.address
 for(const [name,member] of [['writer','p0'],['audit','p1'],['editor','reviewer']]){
  const grant=await call('agent/issue',{role:'crew',job,member,name,minutes:5})
  env['TANDEM_WORKER_'+name.toUpperCase()+'_TOKEN']=grant.token
 }
 const r=start('--once')
 const a=await r.event('task'),b=await r.event('task',2)
 assert.deepEqual([a.role,b.role].sort(),['audit','writer'])
 assert.equal((await control('status')).active,2)
 r.reply(b,'结论 '+b.role)
 r.reply(a,'结论 '+a.role)
 const judge=await r.event('task',3)
 assert.equal(judge.role,'editor')
 assert.match(judge.prompt,/结论 writer/)
 assert.match(judge.prompt,/结论 audit/)
 r.reply(judge,'确认排期')
 const result=await r.done
 assert.equal(result.code,0,result.stderr)
 assert.equal(result.events.filter(e=>e.type==='submitted').length,3)
 assert.equal(app.db.read(project).jobs[0].state,'done')
 assert.equal((await control('status')).running,false)
 assert.equal((await control('status')).submitted,3)
})

test('unknown acknowledgements stay quarantined across supervisor restarts, even after changing role and endpoint',async t=>{
 const {dir,home,env,start,control}=await setup(t,{...base,roles:[role('writer')]})
 let attempt=1
 const requests=await mockHost(t,env,({route,res})=>{
  if(route==='inbox')return {tasks:[task('shared',attempt)]}
  if(route==='submit'&&attempt===1)res.destroy()
 })
 const a=start('--once'),first=await a.event('task')
 a.reply(first,'private result')
 assert.equal((await a.done).code,1)
 const state=await control('status')
 assert.equal(state.review.length,1)
 assert.equal(state.review[0].step,'shared')
 await writeFile(join(dir,'team.json'),JSON.stringify({...base,roles:[role('audit')]}))
 const replacement=await mockHost(t,env,({route})=>{
  if(route==='inbox')return {tasks:[task('shared',attempt)]}
 })
 assert.equal((await start('--once').done).code,0)
 assert.equal(requests.filter(r=>r.route==='take').length,1)
 assert.equal(replacement.filter(r=>r.route==='take').length,0)
 await control('resolve',first.id)
 assert.equal((await control('status')).review.length,0)
 assert.equal((await start('--once').done).code,0)
 assert.equal(requests.filter(r=>r.route==='submit').length,1)
 assert.equal(replacement.filter(r=>r.route==='submit').length,0)
 attempt=2
 const b=start('--once'),second=await b.event('task')
 assert.equal(second.role,'audit')
 assert.notEqual(first.id,second.id)
 b.reply(second,'next')
 assert.equal((await b.done).code,0)
 const bytes=Buffer.concat(await Promise.all((await readdir(home)).map(file=>readFile(join(home,file)))))
 for(const secret of ['private result','sensitive-only','never persist this',env.TANDEM_WORKER_WRITER_TOKEN,env.TANDEM_WORKER_AUDIT_TOKEN]){
  assert.equal(bytes.includes(secret),false)
 }
})

test('a crash and a duplicate start cannot dispatch the same attempt twice',async t=>{
 const {env,start,control}=await setup(t,{...base,roles:[role('writer')]})
 const requests=await mockHost(t,env)
 const a=start()
 await a.event('task')
 assert.equal((await start('--once').done).code,1)
 a.proc.kill('SIGKILL')
 await a.done
 assert.equal((await control('status')).running,false)
 assert.equal((await control('status')).review.length,1)
 assert.equal((await start('--once').done).code,0)
 assert.equal(requests.filter(r=>r.route==='take').length,1)
 assert.equal(requests.filter(r=>r.route==='submit').length,0)
})

test('bounded queue respects pause, role engine allowlist, stop, and keeps secrets out of engine subprocesses',async t=>{
 const {env,dir,run,control,start}=await setup(t,{...base,parallel:1,roles:[role('writer','stdio',['stdio','pi'])]})
 env.TANDEM_HUB_ADMIN='private placeholder'
 let live=false
 const requests=await mockHost(t,env,({route})=>{
  if(route==='inbox')return {tasks:live?[task('one'),task('two')]:[]}
 })
 const pkg=join(dir,'node_modules','@earendil-works','pi-coding-agent')
 await mkdir(pkg,{recursive:true})
 await writeFile(join(pkg,'package.json'),JSON.stringify({name:'@earendil-works/pi-coding-agent',bin:{pi:'entry.mjs'}}))
 await writeFile(join(pkg,'entry.mjs'),[
   'let input="";for await(const s of process.stdin)input+=s',
   'if(!input.includes("sensitive-only")||Object.keys(process.env).some(k=>/^TANDEM_(?:WORKER_|RUNTIME_|HOME|HUB_ADMIN)/i.test(k)))process.exit(3)',
   'console.log("isolated model fixture")'
 ].join('\n'))
 const noApproval=start()
 await noApproval.event('started')
 assert.equal((await run('engine','writer','pi').done).code,1)
 await control('stop')
 assert.equal((await noApproval.done).code,0)
 const r=start('--approve-model')
 await r.event('started')
 await control('pause','writer')
 live=true
 await wait(1700)
 assert.equal(requests.filter(x=>x.route==='take').length,0)
 assert.equal((await run('engine','writer','claude').done).code,1)
 await control('resume','writer')
 const one=await r.event('task')
 assert.equal(one.step,'one')
 assert.equal((await control('status')).roles[0].queued,1)
 await control('engine','writer','pi')
 r.reply(one,'manual answer')
 await r.event('submitted',2)
 await control('stop')
 const result=await r.done
 assert.equal(result.code,0,result.stderr)
 assert.deepEqual(requests.filter(x=>x.route==='submit').map(x=>x.body.text),['manual answer','isolated model fixture'])
 assert.doesNotMatch(result.stdout,/isolated model fixture/)
 assert.equal(result.events.filter(e=>e.type==='task').length,1)
})

test('config validation and approval fail before any network request, without echoing secrets',async t=>{
 const {env,dir,start}=await setup(t)
 const requests=await mockHost(t,env)
 for(const cfg of [
  {...base,roles:[role('writer','pi')]},
  {...base,parallel:9},{...base,limit:200},{...base,roles:[role('writer'),role('writer')]},
  {...base,roles:[role('writer','shell')]},{...base,seconds:0},
  {...base,roles:[{...role('writer'),token:env.TANDEM_WORKER_WRITER_TOKEN}]}]){
  await writeFile(join(dir,'team.json'),JSON.stringify(cfg))
  const r=await start('--once').done
  assert.equal(r.code,1)
  assert.ok(!(r.stdout+r.stderr).includes(env.TANDEM_WORKER_WRITER_TOKEN))
 }
 assert.equal(requests.length,0)
})
