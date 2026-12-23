'use strict'
let zh=location.hash==='#zh'||(!location.hash&&navigator.language.startsWith('zh'))
let current=null,origin='',request=0
const $=id=>document.getElementById(id)
const t=(en,cn)=>zh?cn:en
function el(tag,text,cls){
 const e=document.createElement(tag)
 if(text!==undefined)e.textContent=text
 if(cls)e.className=cls
 return e
}
const names=()=>({expression:t('Local calculation','本机核算'),direct:t('Direct','直接作答'),solo:t('One agent','单路执行'),method:t('With a method','带方法执行'),team:t('Two + review','双路复核')})
function check(d){
 if(d.format!=='tandem-model-trial-v1'||typeof d.model!=='string'||!Array.isArray(d.workload)||!Array.isArray(d.answers))throw Error()
 const keys=Object.keys(d.arms)
 if(!keys.length||!keys.every(k=>Object.hasOwn(names(),k))||!d.workload.length||d.workload.length>100||d.answers.length!==keys.length*d.workload.length)throw Error()
 const ids=new Set(d.workload.map(i=>i.id))
 if(ids.size!==d.workload.length||!d.workload.every(i=>typeof i.id==='string'&&typeof i.task==='string'&&Number.isFinite(i.expected)))throw Error()
 for(const k of keys){
  const rows=d.answers.filter(r=>r.arm===k)
  if(rows.length!==ids.size||new Set(rows.map(r=>r.id)).size!==ids.size)throw Error()
  if(rows.some(r=>!ids.has(r.id)||!Array.isArray(r.responses)||r.responses.length!==(k==='team'?3:1)||typeof r.pass!=='boolean'||!Number.isFinite(r.ms)||!r.responses.every(c=>typeof c.text==='string')))throw Error()
 }
 return d
}
function draw(){
 document.documentElement.lang=zh?'zh-CN':'en'
 $('lang').textContent=t('中文','English')
 $('kicker').textContent=t('MODEL TRIALS   /   TANDEM','模型实测   /   并肩')
 document.querySelector('h1').textContent=t('Check the answers yourself.','逐题核对模型的回答')
 $('lead').textContent=t('Two small experiments on different tasks. Compare approaches within a trial. Expand a task to see the original Chinese prompt and every response.','两轮实验使用不同的模拟任务，只在同一轮内比较。展开题目可查看中文原题、参考答案和每次原始回复。')
 $('tools').textContent=t('Local calculation','本机核算')
 $('drafts').textContent=t('Multiple drafts','多路执行')
 $('source').textContent=t('Reproduce the trials ↗','复现实验 ↗')
 $('import').textContent=t('Open your own JSON','查看自己的 JSON')
 $('privacy').textContent=t('Local files stay in this tab. Imported scores are supplied by the file and have not been verified.','只在本页读取文件，不上传。导入的分数来自文件，未经独立验证。')
 $('tools').setAttribute('aria-pressed',origin==='arithmetic-run.json')
 $('drafts').setAttribute('aria-pressed',origin==='model-run.json')
 const out=$('output')
 out.replaceChildren()
 if(!current)return
 const d=current,labels=names(),keys=Object.keys(d.arms)
 const top=el('div',undefined,'legend')
 top.append(el('span',d.model+'  ·  '+(origin?'Tandem '+d.version:t('Local file','本地文件'))))
 if(origin){
  const link=el('a',t('Raw data ↓','原始数据 ↓'))
  link.href=origin;link.download=origin;top.append(link)
 }
 out.append(top)
 for(const k of keys){
  const rows=d.answers.filter(a=>a.arm===k),calls=rows.flatMap(r=>r.responses)
  const total=key=>calls.every(c=>Number.isFinite(c[key]))?calls.reduce((sum,c)=>sum+c[key],0):'—'
  const row=el('div',undefined,'row')
  const bar=el('div',undefined,'meter')
  bar.setAttribute('aria-hidden','true')
  for(const r of rows)bar.append(el('i',undefined,r.pass?'passed':''))
  const cost=d.arms[k].estimatedUSD
  row.append(el('strong',labels[k]),bar,el('b',rows.filter(r=>r.pass).length+' / '+rows.length),
    el('small',calls.length+t(' calls · ',' 次调用 · ')+(rows.reduce((n,r)=>n+r.ms,0)/1000).toFixed(1)+' s · '+
      total('input')+' / '+total('output')+t(' tokens in / out',' 输入 / 输出 token')+(Number.isFinite(cost)?' · $'+cost:'')))
  out.append(row)
 }
 out.append(el('p',t('Each square is a task in order. Filled squares passed. Time includes startup effects. Missing prices are unknown.','每格按题号排列，实心格代表通过。耗时受预热影响，缺少单价时费用未知。')))
 if(origin)out.append(el('p',origin.startsWith('arithmetic')?
   t('One call per task and approach. A calculator can evaluate 94 ÷ 8, but the model still needs to round up to 12 boxes.','每种方式每题调用一次。本机能算出 94 ÷ 8，模型仍需理解盒数要向上取整到 12。'):
   t('A valid final line must contain RESULT followed by one integer. An invalid format or any truncated call fails the task. The review uses three calls.','结果行必须是 RESULT 和一个整数。格式错误或任一步截断都算失败。双路复核每题调用三次。')))
 out.append(el('h2',t('Task log','逐题记录')))
 d.workload.forEach((item,index)=>{
  const details=el('details'),summary=el('summary',String(index+1).padStart(2,'0')+'   /   '+item.id)
  summary.append(el('small',t('Expected ','参考答案 ')+item.expected))
  details.append(summary,el('p',item.task))
  for(const k of keys){
   const row=d.answers.find(r=>r.arm===k&&r.id===item.id)
   const part=el('section',undefined,row.pass?'pass':'miss')
   const verdict=row.pass?t('Pass','通过'):row.truncated?t('Truncated','截断'):row.formatError?t('Format error','格式错误'):t('Incorrect','答案错误')
   part.append(el('b',labels[k]+' · '+verdict+(row.value==null?'':' · '+row.value)))
   row.responses.forEach((c,i)=>{
    if(row.responses.length>1)part.append(el('div',[t('Draft A','初稿 A'),t('Draft B','初稿 B'),t('Review','复核')][i]))
    part.append(el('pre',c.text))
   })
   details.append(part)
  }
  out.append(details)
 })
}
async function load(name,file){
 const i=++request
 $('error').textContent=''
 try{
  if(file&&file.size>4000000)throw Error()
  const data=check(file?JSON.parse(await file.text()):await (await fetch(name)).json())
  if(i!==request)return
  current=data;origin=name;draw()
 }catch{
  if(i===request)$('error').textContent=t('Could not open this trial. Choose a valid evaluation JSON file under 4 MB.','无法打开本次记录。请选择 4 MB 以内的有效评测 JSON。')
 }
}
$('tools').onclick=()=>load('arithmetic-run.json')
$('drafts').onclick=()=>load('model-run.json')
$('lang').onclick=()=>{zh=!zh;draw()}
$('local').onchange=event=>{const f=event.target.files[0];if(f)load('',f);event.target.value=''}
draw()
load('arithmetic-run.json')
