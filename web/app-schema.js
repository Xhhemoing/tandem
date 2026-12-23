import {parseExtension,evaluate,showMetric} from './manifest.js'

// Each record uses the local plugin grammar. Only the fields below add shared
// state, and every decision used by the page is checked again at the hub.
export const sampleApp={format:'tandem-app-1',id:'purchase',title:'采购核对',version:1,
 description:'逐项登记采购，交负责人核准，再按进度核对金额。',
 fields:[
  {id:'name',label:'品名',type:'text'},
  {id:'count',label:'数量',type:'number',min:1,max:10000},
  {id:'price',label:'单价',type:'number',min:0,max:1000000},
  {id:'stage',label:'进度',type:'select',options:['草稿','待核对','已核准']},
  {id:'remark',label:'备注',type:'text'}
 ],
 metrics:[{id:'cost',label:'小计',op:'product',args:['price','count'],unit:'元'}],
 rules:[{when:{ref:'cost',op:'gt',value:3000},message:'大额采购，请先比对报价。'}],
 totals:['cost'],group:'stage',
 flow:{field:'stage',steps:[
  {id:'submit',label:'送审',from:'草稿',to:'待核对'},
  {id:'approve',label:'核准',from:'待核对',to:'已核准',manager:true},
  {id:'return',label:'退回草稿',from:'待核对',to:'草稿',manager:true}
 ]}
}
function requireValue(ok,reason='请检查共享应用格式。'){
 if(!ok)throw Error(reason)
}
const plain=x=>x!=null&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype
const known=(x,keys)=>plain(x)&&Object.keys(x).every(k=>keys.includes(k))
const name=s=>typeof s==='string'&&/^[a-z][a-z0-9_-]{0,47}$/.test(s)&&!(s in Object.prototype)
function flowSpec(flow,fields){
 const field=fields.find(f=>f.id===flow?.field)
 requireValue(known(flow,['field','steps'])&&field?.type==='select'&&!field.when&&
   !fields.some(f=>f.when?.ref===field.id),'流程必须使用始终可见的选项，且不能控制其他字段的显示。')
 requireValue(Array.isArray(flow.steps)&&flow.steps.length>0&&flow.steps.length<=24,'请声明 1 至 24 个流程动作。')
 const seen=new Set()
 for(const s of flow.steps){
  requireValue(known(s,['id','label','from','to','manager'])&&name(s.id)&&!seen.has(s.id)&&
    typeof s.label==='string'&&s.label.trim()&&s.label.length<=36&&s.label.isWellFormed()&&
    !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(s.label)&&
    s.from!==s.to&&[s.from,s.to].every(v=>field.options.includes(v))&&
    (!Object.hasOwn(s,'manager')||typeof s.manager==='boolean'),'请检查流程动作的名称、选项和授权。')
  seen.add(s.id)
 }
}
export function parseApp(text){
 requireValue(typeof text==='string'&&text.length<=180000,'请粘贴一份应用声明。')
 let body=text.trim()
 if(!body.startsWith('{')){
  const blocks=[...body.matchAll(/^\s*\x60{3}(?:json|tandem-app)?[ \t]*\r?\n([\s\S]*?)^\s*\x60{3}[ \t]*$/gm)]
  requireValue(blocks.length===1,'需要一份完整 JSON 或一个 JSON 代码块。')
  body=blocks[0][1]
 }
 requireValue(body.length<=48000,'应用声明最长 48,000 字符。')
 let obj
 try{obj=JSON.parse(body)}catch{throw Error('无法解析应用声明，请检查 JSON。')}
 requireValue(plain(obj)&&obj.format==='tandem-app-1'&&!Object.hasOwn(obj,'permissions'),
  '需要 tandem-app-1 应用，不允许请求额外权限。')
 const {totals=[],group,flow,...base}=obj
 const model=parseExtension(JSON.stringify({...base,format:'tandem-extension-1'}))
 delete model.permissions
 model.format=obj.format
 const fields=model.fields,first=fields[0]
 requireValue(first.type==='text'&&!first.when,'第一个字段需为必填的文本名称。')
 if(group!==undefined){
  requireValue(fields.some(f=>f.id===group&&f.type==='select'&&!f.when),'请选择常显的选项字段作为分组。')
  model.group=group
 }
 if(flow!==undefined){flowSpec(flow,fields);model.flow=flow}
 const numeric=new Set([...fields.filter(f=>f.type==='number'),...model.metrics].map(f=>f.id))
 requireValue(Array.isArray(totals)&&totals.length<=4&&new Set(totals).size===totals.length&&
   totals.every(id=>numeric.has(id)),'最多合计 4 个数字字段或计算指标。')
 model.totals=totals
 requireValue(JSON.stringify(model).length<=48000,'展开初始值后的声明超过 48,000 字符。')
 return model
}

function same(a,b){
 if(a===b)return true
 if(Array.isArray(a)&&Array.isArray(b))return a.length===b.length&&a.every((x,i)=>same(x,b[i]))
 return plain(a)&&plain(b)&&Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>Object.hasOwn(b,k)&&same(a[k],b[k]))
}
export function compatible(old,next){
 return old.id===next.id&&old.version<next.version&&old.flow?.field===next.flow?.field&&
   old.fields.every((f,i)=>same(f,next.fields[i]))
}
export function availableActions(model,row,perm){
 if(!perm.edit||row.archived||!model.flow)return []
 return model.flow.steps.filter(s=>s.from===row.values[model.flow.field]&&(!s.manager||perm.manage))
}
export const independentCells=model=>!model.flow&&!model.fields.some(f=>f.when)
export function recordValues(model,fields){
 requireValue(plain(fields)&&(!model.flow||!Object.hasOwn(fields,model.flow.field)),
  '流程状态仅可通过动作变更。')
 const {values}=evaluate(model,fields)
 requireValue(values[model.fields[0].id].trim(),'请填写'+model.fields[0].label+'。')
 return values
}
export function report(model,rows,{search='',group='',archived=false}={}){
 const term=search.trim().toLocaleLowerCase()
 const items=[]
 const sums=model.totals.map(id=>({column:[...model.metrics,...model.fields].find(x=>x.id===id),value:0,count:0}))
 for(const row of rows){
  if(row.archived!==archived||group&&row.values[model.group]!==group)continue
  if(term&&!Object.values(row.values).some(v=>String(v).toLocaleLowerCase().includes(term)))continue
  const {metrics,messages}=evaluate(model,row.values)
  const values={...row.values,...metrics}
  for(const s of sums){
    const v=values[s.column.id]
    if(v!=null){s.value+=v;s.count++}
  }
  items.push({row,values,messages})
 }
 const totals=sums.map(({column:c,value,count})=>({label:c.label+'合计',text:count?
  (Math.abs(value)>Number.MAX_SAFE_INTEGER?'超出范围':showMetric({digits:2,...c},value)):'—'}))
 return {items,totals}
}
export function displayValue(f,v){
 if(v==null||v==='')return '—'
 if(f.type==='checkbox')return v?'是':'否'
 return f.type?String(v):showMetric(f,v)
}
export function appPrompt(brief){
 return ['请为并肩生成一份共享应用声明，目标如下。',brief,
 '只返回一个 JSON 代码块。不要返回脚本、网络操作、示例记录、账号、私密信息或额外权限。',
 '格式 tandem-app-1，id 使用小写英文字母开头，仅含小写英文、数字、连字符和下划线，version 为正整数。',
 'fields 定义 1 至 24 项，第一项必须为 text 名称。其余可为 text、设定 min 和 max 的 number、checkbox、带 options 的 select，可用 initial 指定初始值。',
 'metrics 计算数值。op 可用 sum、product、difference、divide、mean、min、max。args 可用前面定义的数值字段或数字。rules 提供条件提示，op 可用 eq、ne、gt、gte、lt、lte。',
 '可选 group 按一个 select 的 id 分组，totals 合计至多四个数字或指标。可选 flow 绑定一个 select。steps 的 from 和 to 须为该列选项，manager 为 true 表示仅负责人和任务发起人能操作。修改记录后回到初始状态。',
 '以下结构仅为格式示例。请按目标重写。',JSON.stringify(sampleApp)].join('\n')
}
