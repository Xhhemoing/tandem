import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {dbAt} from '../store.mjs'
import {extensions} from '../extensions.mjs'
import {parseExtension,detectExtension,evaluate} from '../web/manifest.js'

const template={
 format:'tandem-extension-1',id:'lab-time',version:1,title:'采访安排',
 description:'审核人数、总时长及招募准备。',
 fields:[
  {id:'people',type:'number',label:'人数',min:1,max:14,initial:6},
  {id:'minutes',type:'number',label:'单场分钟',min:0,max:1000,initial:30},
  {id:'mode',type:'select',label:'方式',options:['线上','到场'],initial:'线上'},
  {id:'room',type:'text',label:'房间',when:{ref:'mode',op:'eq',value:'到场'}},
  {id:'check1',type:'checkbox',label:'核对时间'},
  {id:'check2',type:'checkbox',label:'邀请成员'}
 ],
 metrics:[
  {id:'duration',label:'总时长',op:'product',args:['people','minutes'],unit:'分钟'},
  {id:'hours',label:'小时',op:'divide',args:['duration',60],digits:1},
  {id:'ready',label:'已完成',op:'count',args:['check1','check2']}
 ],
 rules:[{when:{ref:'hours',op:'gt',value:3},message:'请增加访谈人员'}],
 permissions:['material','draft']
}
const json=JSON.stringify(template)
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'tandem-addons-'))
 const db=dbAt(dir),a=db.add('甲'),b=db.add('乙')
 let registry=extensions(dir,db)
 t.after(()=>{registry.close();db.close();rmSync(dir,{recursive:true,force:true,maxRetries:3})})
 const run=(action,body={},project=a)=>registry.call(action,{...body,project})
 const preview=(manifest=template,project=a)=>run('preview',{text:JSON.stringify(manifest)},project)
 const install=(manifest=template,grants=[],project=a)=>run('install',{stage:preview(manifest,project).stage,grants,confirmed:true},project)
 return {a,b,run,preview,install,restart(){registry.close();registry=extensions(dir,db)}}
}
const ref=x=>({id:x.manifest.id,rev:x.rev})

test('can recognize a single complete or fenced plugin, not ambiguous proposals or normal chat',()=>{
 const fence='```tandem-extension\n'+json+'\n```'
 for(const text of [json,'答复\n'+fence+'\n更多',fence.replace('tandem-extension','json')]){
  assert.equal(detectExtension(text),true)
  assert.equal(parseExtension(text).title,template.title)
 }
 for(const t of ['not json',fence+'\n'+fence,JSON.stringify({...template,format:'tandem-1'}),'x'.repeat(500000)+json])assert.equal(detectExtension(t),false)
})
test('the shipped example runs its checklist and numeric rules, with hidden values excluded from staged output',t=>{
 const {run,install}=setup(t)
 const example=readFileSync(new URL('../docs/EXTENSIONS.md',import.meta.url),'utf8')
 const m=parseExtension(example)
 const initial=install(m,['draft'])
 const values={...initial.values,pages:48,figures:true,why:'hidden'}
 const x=run('save',{...ref(initial),values})
 const {text}=run('prepare',{...ref(x),permission:'draft'})
 assert.match(text,/预计用时 · 288 分钟/)
 assert.match(text,/完成项 · 1 \/ 2/)
 assert.match(text,/请安排中途休息/)
 assert.doesNotMatch(text,/hidden/)
})
test('a normalized declaration exceeding the re-import ceiling is refused before installation',()=>{
 const m={format:'tandem-extension-1',id:'large',title:'Large',version:1,
   fields:Array.from({length:24},(_,i)=>({id:'v'+i,label:'option',type:'select',options:Array.from({length:20},(_,j)=>String(j).padStart(80,'0'))})),
   rules:Array.from({length:12},()=>({message:'z'.repeat(240),when:{ref:'v0',op:'eq',value:'0'.repeat(80)}}))}
 const raw=JSON.stringify(m)
 assert.ok(raw.length<48000)
 assert.throws(()=>parseExtension(raw),/48,000/)
})
test('rejects script hooks, new host privileges, unsafe keys, ambiguous formulas and bad state',()=>{
 const wrong=[
  {onLoad:'spawn'}, {permissions:['network']},{permissions:['material','material']},
  {id:'__proto__'},{id:'constructor'},{metrics:[{id:'f',op:'eval',args:[1],label:'Z'}]},
  {version:-1},{title:'X\u202eY'},{description:'A'.repeat(8192)},
  {fields:[{...template.fields[0],initial:99}]},{fields:[template.fields[0],template.fields[0]]},
  {rules:[{when:{ref:'mode',op:'gt',value:2},message:'x'}]},
  {fields:[{...template.fields[0],when:{ref:'people',op:'gt',value:1}}]},
  {metrics:[{id:'wrong',op:'sum',args:['mode'],label:'bad'}]},
  {metrics:[{id:'loop',op:'sum',args:['loop'],label:'bad'}]},
  {metrics:[{id:'p',op:'sum',args:['people'],label:'x',html:'<b>'}]}
 ]
 for(const changes of wrong)assert.throws(()=>parseExtension(JSON.stringify({...template,...changes})),JSON.stringify(changes))
 const m=parseExtension(json),{values}=evaluate(m)
 for(const invalid of [{people:28},{people:'12'},{check1:'true'},{mode:'other'},{mode:'到场',room:'x'.repeat(4096)},{secret:'x'}])
   assert.throws(()=>evaluate(m,{...values,...invalid}))
})
test('evaluates conditional forms and progress, no hidden private text in generated output or state',()=>{
 const m=parseExtension(json),start=evaluate(m)
 assert.equal(start.metrics.hours,3)
 assert.equal(start.metrics.ready,0)
 assert.equal(start.messages.length,0)
 const inPerson=evaluate(m,{...start.values,people:8,check1:true,mode:'到场',room:'现场地址'})
 assert.equal(inPerson.metrics.duration,240)
 assert.equal(inPerson.metrics.hours,4)
 assert.equal(inPerson.metrics.ready,1)
 assert.deepEqual(inPerson.messages,['请增加访谈人员'])
 assert.match(inPerson.text,/现场地址/)
 const back=evaluate(m,{...inPerson.values,mode:'线上'})
 assert.equal(Object.hasOwn(back.values,'room'),false)
 assert.doesNotMatch(back.text,/现场地址/)
 const zero=parseExtension(JSON.stringify({...template,metrics:[{id:'rate',op:'divide',args:[1,'minutes'],label:'速率'}],rules:[]}))
 assert.throws(()=>evaluate(zero,{...start.values,minutes:0}),/零|0/)
})
test('preview is ephemeral, confirmed grants are project-local and backend only stages computed text',t=>{
 const {b,preview,run}=setup(t)
 const p=preview()
 assert.deepEqual(run('list').items,[])
 assert.throws(()=>run('install',{stage:p.stage,confirmed:true,grants:[]},b))
 assert.throws(()=>run('install',{stage:p.stage,grants:[]}))
 const stage=preview().stage
 const installed=run('install',{stage,confirmed:true,grants:['material']})
 assert.deepEqual(run('list',{},b).items,[])
 assert.throws(()=>run('get',{id:template.id},b))
 assert.throws(()=>run('install',{stage,confirmed:true,grants:['draft']}))
 const x={...ref(installed),permission:'material',text:'forged',values:{people:999}}
 const {text}=run('prepare',x)
 assert.match(text,/180/)
 assert.doesNotMatch(text,/forged|999/)
 assert.throws(()=>run('prepare',{...x,permission:'draft'}))
 assert.throws(()=>run('prepare',{...x,permission:'network'}))
 assert.throws(()=>run('grants',{...x,confirmed:true,grants:['network']}))
 assert.throws(()=>run('grants',{...x,grants:['draft']}))
 const revoked=run('grants',{...x,confirmed:true,grants:[]})
 assert.throws(()=>run('prepare',{...ref(revoked),permission:'material'}))
})
test('stale edits fail even across restart and reinstall; an update refrains from copying grants or incompatible data',t=>{
 const {preview,install,run,restart}=setup(t)
 const first=install(template,['material'])
 const v2={...template,version:2,fields:[{...template.fields[0],max:7},...template.fields.slice(1)]}
 const staged=preview(v2)
 const values={...first.values,people:9,minutes:60,mode:'到场',room:'仅本地输入'}
 const current=run('save',{...ref(first),values})
 assert.throws(()=>run('save',{...ref(first),values:first.values}))
 assert.throws(()=>run('install',{stage:staged.stage,confirmed:true,grants:[]}))
 restart()
 const loaded=run('get',{id:template.id})
 assert.equal(loaded.values.people,9)
 assert.doesNotMatch(JSON.stringify(run('export',ref(loaded))),/仅本地输入|grants|enabled/)
 assert.equal(run('export',ref(loaded)).manifest.version,1)
 assert.throws(()=>install(template))
 const upgrade=install(v2)
 assert.deepEqual(upgrade.grants,[])
 assert.equal(upgrade.values.people,6)
 assert.equal(upgrade.values.minutes,60)
 assert.throws(()=>run('prepare',{...ref(upgrade),permission:'material'}))
 assert.throws(()=>install(template))
 const off=run('toggle',{...ref(upgrade),enabled:false})
 assert.throws(()=>run('save',{...ref(off),values:off.values}))
 assert.throws(()=>run('prepare',{...ref(off),permission:'material'}))
 const on=run('toggle',{...ref(off),enabled:true})
 assert.equal(on.values.minutes,60)
 assert.throws(()=>run('remove',ref(on)))
 run('remove',{...ref(on),confirmed:true})
 assert.deepEqual(run('list').items,[])
 install()
 assert.throws(()=>run('save',{...ref(current),values:current.values}))
 assert.throws(()=>run('remove',{...ref(first),confirmed:true}))
})
