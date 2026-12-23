// Offline workflow benchmark. CLI execution uses a temporary, isolated profile.
import {pathToFileURL} from 'node:url'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'

const usage='node --no-warnings benchmark.mjs [--json] [--repetitions 1..25]'
const ids=['crew-repair','approval','evidence']
const expected={
 'crew-repair':{minutes:180,end:'17:30',status:'done',repairs:1,roleDenied:true,staleDenied:true,scoped:true},
 approval:{before:320,after:250,accepted:true,reset:true,staleDenied:true,editorDenied:true},
 evidence:{single:'paired',both:'reproduced',fixed:2,held:2,duplicateDenied:true,paused:true,broken:1}
}
export function gradeCase(name,observation){
 if(!Object.hasOwn(expected,name))throw Error('Unknown benchmark')
 return Object.entries(expected[name]).filter(([k,v])=>!isDeepStrictEqual(observation?.[k],v)).map(([k])=>k)
}
async function denied(action,match){
 try{await action();return false}catch(e){if(match(e))return true;throw e}
}
async function project(app,name){
 const {project}=await app.api('add',{name})
 return (op,params={})=>app.api(op,{project,...params})
}
async function crewRepair(app){
 const {pickup}=await import('./worker.mjs')
 const call=await project(app,'Interview schedule')
 const crew={planner:'external',reviewer:'external',limit:2,width:2,revise:true,
  pool:[{name:'Calendar',skills:['writing'],engine:'external'},{name:'Audit',skills:['audit'],engine:'external'}]}
 const {id:job}=await call('run',{goal:'6 interviews of 30 min from 14:00, followed by 30 min for notes',mode:'crew',crew,approved:true,memory:false})
 const [plan]=(await call('inbox')).tasks.filter(t=>t.job===job)
 await call('submit',{...plan,text:JSON.stringify({steps:[
  {name:'Calendar',skill:'writing',task:'Compute end time',needs:[]},
  {name:'Audit',skill:'audit',task:'Compute interview minutes',needs:[]}
 ]})})
 async function agent(member){
  const {token}=await call('agent/issue',{name:member,member,job,role:'crew',minutes:5})
  return (route,body={})=>pickup(app.address,token,route,body,AbortSignal.timeout(5000))
 }
 const writer=await agent('p0'),auditor=await agent('p1')
 const a=(await writer('inbox')).tasks,b=(await auditor('inbox')).tasks
 const scoped=a.length===1&&b.length===1&&a[0].step!==b[0].step
 const rejected=e=>e.message.includes('接单请求被拒绝')
 const roleDenied=await denied(()=>writer('take',b[0]),rejected)
 const take=async(client,row)=>{
  const {lease}=await client('take',{...row,reserve:30})
  if(!lease)throw Error('Missing reservation')
  return text=>client('submit',{...row,text,lease})
 }
 const [sendDraft,sendAudit]=await Promise.all([take(writer,a[0]),take(auditor,b[0])])
 await Promise.all([sendDraft('end=17:00'),sendAudit('durationMinutes='+String(6*30))])
 const staleDenied=await denied(()=>sendDraft('end=16:30'),rejected)
 const judge=async()=>{
  const [row]=(await call('inbox')).tasks.filter(t=>t.job===job)
  return {row,prompt:(await call('take',row)).prompt}
 }
 const review=await judge()
 if(!review.prompt.includes('end=17:00')||!review.prompt.includes('durationMinutes='))throw Error('Missing evidence')
 await call('submit',{...review.row,text:JSON.stringify({revise:1,reason:'Add the missing wrap-up time.'})})
 const [correction]=(await writer('inbox')).tasks
 const fix=await take(writer,correction)
 const end=14*60+6*30+30
 await fix('end='+Math.floor(end/60)+':'+end%60)
 const final=await judge()
 const matches=[...final.prompt.matchAll(/\bend=(\d{2}:\d{2})\b/g)]
 const minutes=Number(final.prompt.match(/\bdurationMinutes=(\d+)\b/)?.[1])
 await call('submit',{...final.row,text:JSON.stringify({minutes,end:matches.at(-1)?.[1]})})
 const finished=(await call('state')).p.jobs.find(j=>j.id===job)
 const output=JSON.parse(finished.stages.at(-1).text)
 return {minutes:output.minutes,end:output.end,status:finished.state,
  repairs:finished.stages.filter(s=>s.role==='repair'&&s.status==='done').length,roleDenied,staleDenied,scoped}
}
async function approval(app){
 const {sampleApp,report}=await import('./web/app-schema.js')
 const owner=await project(app,'Purchasing'),editor=await project(app,'Stock')
 await owner('team/create',{name:'Exhibition',display:'Manager'})
 const {url,code}=await owner('team/invite',{role:'editor'})
 await editor('team/join',{url,code,display:'Buyer'})
 const {id:task}=await owner('team/task',{title:'Order list',body:'Approve before purchase.'})
 const ref={task,base:1,epoch:1,version:1}
 await owner('team/appinstall',{...ref,confirmed:true,seq:0,text:JSON.stringify(sampleApp)})
 const save=(name,count,price)=>({...ref,row:randomUUID(),rev:0,values:{name,count,price}})
 const order=save('Film',8,35)
 await editor('team/appsave',order)
 await owner('team/appsave',save('Tape',2,20))
 const query=async read=>{
  const {model,rows}=await read('team/app',{task})
  const total=report(model,rows).totals[0].text
  return {total:Number.parseFloat(total),stage:rows.find(r=>r.id===order.row).values.stage}
 }
 const action={...ref,row:order.row,rev:1,step:'submit'}
 await editor('team/appaction',action)
 const approve={...action,rev:2,step:'approve'}
 const editorDenied=await denied(()=>editor('team/appaction',approve),e=>e.status===403)
 await owner('team/appaction',approve)
 const before=await query(editor)
 await editor('team/appsave',{...order,rev:3,values:{...order.values,count:6}})
 const staleDenied=await denied(()=>owner('team/appsave',{...order,rev:3}),e=>e.status===409)
 const after=await query(owner)
 return {before:before.total,after:after.total,accepted:before.stage==='已核准',reset:after.stage==='草稿',staleDenied,editorDenied}
}
async function evidence(app){
 const base=await project(app,'Review lab')
 const {project:training,task}=await base('team/sample')
 const call=(op,b={})=>app.api(op,{project:training,...b})
 const work=(await call('team/state')).tasks.find(t=>t.id===task)
 await call('team/accept',{task,proposal:work.proposals[0].id,base:work.rev,epoch:work.epoch})
 const ref=r=>({id:r.id,rev:r.rev})
 const candidate=(await call('learning/state')).rows[0]
 let row=(await call('learning/approve',{...ref(candidate),lesson:{...candidate.lesson,method:'Compute the duration of every interview separately.'},assertions:[],confirmed:true})).row
 const lock=(n)=>call('learning/plan',{...ref(row),confirmed:true,samples:[
  {sample:n+' interviews of 10 minutes',before:String(n*10),expected:String(n*10)},
  {sample:n+' interviews of 20 minutes',before:String(n*10),expected:String(n*20)}
 ]})
 async function batch(n,regress=false){
  const {plan,row:locked}=await lock(n)
  const results=plan.samples.map(({key},i)=>({key,after:String(n*(i?20:regress?15:10))}))
  row=(await call('learning/complete',{...ref(locked),batch:plan.id,confirmed:true,results})).row
  return row.proof
 }
 const single=await batch(2)
 const duplicateDenied=await denied(()=>lock(2),e=>e.message.includes('重复'))
 const both=await batch(3)
 const last=await batch(4,true)
 return {single:single.level,both:both.level,fixed:both.counts.fixed,held:both.counts.held,duplicateDenied,
  paused:row.status==='paused',broken:last.counts.broken}
}
const scenarios={'crew-repair':crewRepair,approval,evidence}
const ms=start=>Math.round((performance.now()-start)*1000)/1000
async function benchmark(repetitions){
 const start=performance.now()
 const root=mkdtempSync(join(tmpdir(),'tandem-benchmark-'))
 let providerCalls=0
 try{
  // Set before loading connectors. No local model or provider discovery.
  for(const k of Object.keys(process.env))if(/^(TANDEM_|T3CODE_|NODE_OPTIONS$|CODEX_HOME$)/i.test(k))delete process.env[k]
  Object.assign(process.env,{HOME:root,USERPROFILE:root,TANDEM_HOME:root,PATH:root})
  const {createApp}=await import('./server.mjs')
  const version=JSON.parse(readFileSync(new URL('./package.json',import.meta.url),'utf8')).version
  const cases=ids.map(name=>({name,passed:0,total:repetitions,checks:Object.keys(expected[name]).length,timingsMs:[],failures:[]}))
  const refuse=async()=>{providerCalls++;throw Error('External calls disabled')}
  for(let run=1;run<=repetitions;run++){
   const app=await createApp({dir:join(root,'run-'+run),cwd:root,worker:refuse,localRunner:refuse,engineCatalog:async()=>[]})
   try{
    for(const c of cases){
     const beginning=performance.now()
     let checks
     try{checks=gradeCase(c.name,await scenarios[c.name](app))}
     catch{checks=['operation']}
     c.timingsMs.push(ms(beginning))
     if(checks.length)c.failures.push({run,checks})
     else c.passed++
    }
   }finally{app.close()}
  }
  const passed=cases.reduce((n,c)=>n+c.passed,0),total=cases.length*repetitions
  return {format:'tandem-workflows-v1',version,node:process.version,platform:process.platform,arch:process.arch,
   repetitions,providerCalls,passed,total,passRate:passed/total,elapsedMs:ms(start),cases}
 }finally{rmSync(root,{force:true,recursive:true,maxRetries:8,retryDelay:150})}
}
async function main(args){
 if(args.length===1&&args[0]==='--help')return console.log(usage)
 let json=false,reps
 for(let i=0;i<args.length;i++){
  if(args[i]==='--json'&&!json)json=true
  else if(args[i]==='--repetitions'&&!reps&&/^([1-9]|1[0-9]|2[0-5])$/.test(args[i+1]))reps=Number(args[++i])
  else throw Error(usage)
 }
 const data=await benchmark(reps||1)
 if(json)console.log(JSON.stringify(data))
 else{
  console.log('Tandem offline workflow benchmark · fixed inputs · no model scoring')
  for(const c of data.cases)console.log(c.name,c.passed+'/'+c.total,c.checks+' checks per run',c.timingsMs.join(', ')+' ms',...c.failures.map(f=>'run '+f.run+' failed '+f.checks.join(',')))
  console.log(data.passed+'/'+data.total+' cases, '+data.elapsedMs+' ms total, provider calls '+data.providerCalls)
 }
 if(data.passed<data.total||data.providerCalls)process.exitCode=1
}
if(import.meta.main??(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)){
 try{await main(process.argv.slice(2))}
 catch(e){console.error(e.message===usage?usage:'Benchmark setup failed.');process.exitCode=1}
}
