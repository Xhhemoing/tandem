// The benchmark never opens a user's project, credentials or installed agents.
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
import {createHash} from 'node:crypto'
import {dbAt} from './store.mjs'
import {prepare,coordinator} from './work.mjs'
import {arithmeticHint,readFormula} from './web/arithmetic.js'

export const workload=[
 {id:'interviews',task:'原计划访谈 8 人，有 2 人取消。每人用时 30 分钟。只算实际访谈共多少分钟？',expected:6*30},
 {id:'cleanup',task:'一场活动从 14:10 开始，15:45 结束。会后整理另需 20 分钟。从开始到整理完成共多少分钟？',expected:95+20},
 {id:'stock',task:'准备 13 桌物料，每桌需 4 张桌卡，现有库存 17 张。还需补多少张？',expected:13*4-17},
 {id:'rounding',task:'要运走 73 箱物品。每辆车最多装 12 箱，每辆只跑一趟，至少需要几辆？',expected:Math.ceil(73/12)},
 {id:'breaks',task:'安排 5 个连续面试，每个 25 分钟。只在相邻两场之间留 5 分钟。场地至少预订多少分钟？',expected:5*25+4*5},
 {id:'duplicates',task:'请统计已签到的不同人员数。签到记录依次为 A12、B03、C17、A12、D28、B03。另有 3 人请假。',expected:new Set(['A12','B03','C17','A12','D28','B03']).size},
 {id:'transfer',task:'仓库甲有 36 件物料，乙有 20 件。甲给乙调拨 9 件后，乙消耗 8 件。两仓合计还剩多少件？',expected:36+20-8},
 {id:'parallel',task:'交付前，甲组需要 35 分钟，乙组需要 50 分钟。两组同时开始，全部完成后再统一核对 15 分钟。最快多少分钟可交付？',expected:Math.max(35,50)+15}
]
const method='先列出实际参与的对象、单位和边界。去重并剔除无关记录。区分对象数与间隔数、并行与串行、内部转移与净消耗。最小整包装载量需要向上取整。列式后逆向复核一次。'
const instruction='请计算一个非负整数。只给出一行最终数值，格式为 RESULT 加一个空格再加十进制整数，不带单位或标点。可以在之后另起一行给出核对说明，但不要重复结果标记。'
const arms=['direct','solo','method','team']
export const followUp=[
 {id:'print',task:'一本手册有 16 页，每张纸双面印共容纳 2 页。印 35 本共需要多少张纸？',expected:16/2*35},
 {id:'venue',task:'礼堂有 18 排座位，每排 24 个。其中 15 个位置因施工不能入座，还可以坐多少人？',expected:18*24-15},
 {id:'boxes',task:'有 94 份样品，每个盒子最多装 8 份，要把它们全部装下，最少用几个盒子？',expected:Math.ceil(94/8)},
 {id:'edits',task:'文案组和剪辑组同时开工，分别用 28 分钟和 47 分钟。两组完成后一起参加 12 分钟总结。全程最少几分钟？',expected:Math.max(28,47)+12},
 {id:'hours',task:'培训持续 2 小时 25 分钟，期间包含 10 分钟休息。实际授课多少分钟？',expected:2*60+25-10},
 {id:'seats',task:'会议订了 42 个位置，原有 38 位报名者，其中 5 人取消，又有 3 人补报。最后空多少个位置？',expected:42-(38-5+3)},
 {id:'frames',task:'短片共 75 秒，帧率每秒 24 帧。一共多少帧？',expected:75*24},
 {id:'labels',task:'有 9 包标签，每包 50 张。先用掉 72 张，再把剩余标签平均分给 6 人。每人几张？',expected:(9*50-72)/6}
]
const numeric='请直接输出一行，格式为 RESULT 加一个空格和非负十进制整数，不带单位、标点或其他说明。'
const params={temperature:0,seed:23,max_tokens:512,stream:false}
const usage='node evaluate.mjs [--arithmetic] [--endpoint http://127.0.0.1:8080] [--model ID --run] [--rates inputUSDperMillion,outputUSDperMillion]'
export function plan(argv){
 const opts={endpoint:'http://127.0.0.1:8080',run:false,model:'',rates:null,calls:workload.length*6}
 for(let i=0;i<argv.length;i++){
  const key=argv[i]
  if(key==='--arithmetic'){opts.arithmetic=true;opts.calls=followUp.length*2;continue}
  if(key==='--run'){opts.run=true;continue}
  const value=argv[++i]
  if(key==='--model'&&/^[a-zA-Z0-9._/-]{1,100}$/.test(value||'')&&!value.startsWith('--'))opts.model=value
  else if(key==='--endpoint'&&/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(value)&&Number(value.split(':').at(-1))<=65535)opts.endpoint=value
  else if(key==='--rates'&&/^\d{1,6}(?:\.\d{1,8})?,\d{1,6}(?:\.\d{1,8})?$/.test(value))opts.rates=value.split(',').map(Number)
  else throw Error(usage)
 }
 if(opts.run&&!opts.model)throw Error(usage)
 return opts
}
export function score(text,expected){
 const found=String(text).split(/\r?\n/).filter(line=>/\bRESULT\b/i.test(line))
 const match=found.length===1&&/^RESULT (0|[1-9]\d{0,8})$/.exec(found[0].trim())
 const value=match?Number(match[1]):null
 return {value,pass:value===expected,formatError:value==null}
}
const seconds=120000
async function json(url,options){
 const key=process.env.TANDEM_EVAL_KEY
 const res=await fetch(url,{...options,headers:{...options.headers,...(key?{Authorization:'Bearer '+key}:{})},redirect:'error'})
 if(!res.ok)throw Error('Local inference HTTP '+res.status)
 const parts=[]
 let n=0
 for await(const b of res.body){
  n+=b.length
  if(n>1_000_000)throw Error('Response too large')
  parts.push(b)
 }
 return JSON.parse(Buffer.concat(parts))
}
const tokens=n=>Number.isSafeInteger(n)&&n>=0?n:null
export function provider({run,endpoint,model}){
 if(!run||!model)throw Error(usage)
 return async (prompt,signal)=>{
  const reply=await json(endpoint+'/v1/chat/completions',{method:'POST',signal:AbortSignal.any([signal,AbortSignal.timeout(seconds)]),
    headers:{'Content-Type':'application/json'},body:JSON.stringify({...params,model,messages:[{role:'user',content:prompt}]})})
  const choice=reply.choices?.[0]
  if(!['stop','length'].includes(choice?.finish_reason)||typeof choice?.message?.content!=='string'||!choice.message.content.trim())
    throw Error('Inference missing. No score recorded.')
  if(reply.model!==model)throw Error('Model mismatch. Use the exact served alias.')
  return {text:choice.message.content,truncated:choice.finish_reason==='length',input:tokens(reply.usage?.prompt_tokens),output:tokens(reply.usage?.completion_tokens)}
 }
}
const sum=(rows,key)=>rows.every(r=>r[key]!=null)?rows.reduce((s,r)=>s+r[key],0):null
const hash=x=>createHash('sha256').update(x).digest('hex')
async function runOne(arm,item,infer,db,calc){
 const expression=arm==='expression'
 const goal=expression?item.task:item.task+'\n'+(calc?numeric:instruction),responses=[]
 const start=performance.now()
 const invoke=async(prompt,signal,index)=>{
  const at=performance.now()
  const reply=await infer(prompt,signal)
  responses[index]={promptHash:hash(prompt),text:reply.text,truncated:!!reply.truncated,input:tokens(reply.input),output:tokens(reply.output),ms:Math.round(performance.now()-at)}
  return reply.text
 }
 let answer
 if(arm==='direct')answer=await invoke(goal,AbortSignal.timeout(seconds),0)
 else{
  const pid=db.add('Sample')
  const request={goal,mode:arm==='team'?'team':'solo',engine:'localModel',peer:'localModel',memory:false}
  if(arm==='method')request.document={title:'核对方法',text:method}
  if(expression)Object.assign(request,{skill:'method/arithmetic',skillName:'核对算式'})
  const job=prepare(db.read(pid),request,expression?arithmeticHint:'')
  db.edit(pid,p=>p.jobs.push(job))
  const queue=coordinator(db,{runEngine:({stageId,prompt,signal})=>invoke(prompt,signal,job.stages.findIndex(x=>x.id===stageId))})
  try{
   queue.pump(pid,job.id)
   for(;;){
    const current=db.read(pid).jobs[0]
    const failed=current.stages.find(s=>s.status==='error')
    if(failed)throw Error(failed.error)
    if(current.state==='done'){answer=current.stages.at(-1).text;break}
    if(performance.now()-start>seconds*3)throw Error('Timed out')
    await delay(10)
   }
  }finally{queue.shutdown()}
 }
 if(responses.length!==(arm==='team'?3:1))throw Error('Incomplete evaluation')
 const truncated=responses.some(r=>r.truncated)
 const formula=expression?readFormula(answer):null
 const result=expression?{value:formula?.value??null,pass:formula?.value===item.expected,formatError:!formula}:score(answer,item.expected)
 return {id:item.id,arm,...result,truncated,pass:result.pass&&!truncated,ms:Math.round(performance.now()-start),responses}
}
export async function runTrial(options,infer,tasks=options.arithmetic?followUp:workload){
 if(!options.run)throw Error(usage)
 const dir=mkdtempSync(join(tmpdir(),'tandem-measure-'))
 let db
 try{
  db=dbAt(dir)
  const answers=[]
  const selected=options.arithmetic?['direct','expression']:arms
  for(const [i,item] of tasks.entries()){
   for(let j=0;j<selected.length;j++)answers.push(await runOne(selected[(i+j)%selected.length],item,infer,db,options.arithmetic))
  }
  const aggregate={}
  for(const arm of selected){
   const rows=answers.filter(r=>r.arm===arm),calls=rows.flatMap(r=>r.responses)
   const input=sum(calls,'input'),output=sum(calls,'output'),rates=options.rates
   const estimatedUSD=rates&&input!=null&&output!=null?Number(((input*rates[0]+output*rates[1])/1e6).toFixed(9)):null
   aggregate[arm]={pass:rows.filter(r=>r.pass).length,total:rows.length,truncated:rows.filter(r=>r.truncated).length,formatErrors:rows.filter(r=>r.formatError).length,
    calls:calls.length,input,output,estimatedUSD,ms:sum(rows,'ms')}
  }
  return {format:'tandem-model-trial-v1',version:JSON.parse(readFileSync(new URL('./package.json',import.meta.url))).version,
    model:options.model,node:process.version,params,rates:options.rates,workload:tasks,
    method:options.arithmetic?arithmeticHint:method,instruction:options.arithmetic?numeric:instruction,arms:aggregate,answers}
 }finally{db?.close();rmSync(dir,{recursive:true,force:true,maxRetries:4})}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{
  const options=plan(process.argv.slice(2))
  if(!options.run)console.log(JSON.stringify({usage,plannedCalls:options.calls,sent:0,method:options.arithmetic?arithmeticHint:method,
    instruction:options.arithmetic?numeric:instruction,params,tasks:(options.arithmetic?followUp:workload).map(t=>t.task)},null,2))
  else{
   const list=await json(options.endpoint+'/v1/models',{signal:AbortSignal.timeout(5000)})
   if(!list.data?.some(m=>m.id===options.model))throw Error('Requested model is not served locally.')
   console.log(JSON.stringify(await runTrial(options,provider(options)),null,2))
  }
 }catch(e){console.error(e.message);process.exitCode=1}
}
