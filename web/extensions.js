import {format,permissions,evaluate,showMetric} from './manifest.js'

// Every element and event is created by the host. Manifest strings are text nodes.
const sample={
 format,id:'interview-plan',version:1,title:'访谈排期',
 description:'调整参与人数，估算访谈时长，核对准备事项。',
 fields:[
  {id:'people',type:'number',label:'参与人数',min:1,max:60,initial:6},
  {id:'minutes',type:'number',label:'每场分钟',min:5,max:180,initial:30},
  {id:'mode',type:'select',label:'访谈形式',options:['线上','线下']},
  {id:'room',type:'text',label:'会场',when:{ref:'mode',op:'eq',value:'线下'}},
  {id:'invited',type:'checkbox',label:'已发出邀请'},
  {id:'record',type:'checkbox',label:'已确认记录方式'}
 ],
 metrics:[
  {id:'total',op:'product',args:['people','minutes'],label:'访谈时长',unit:'分钟'},
  {id:'done',op:'count',args:['invited','record'],label:'准备进度',unit:'/ 2'}
 ],
 rules:[{when:{ref:'total',op:'gt',value:240},message:'超过四小时，建议分成两场并安排休息。'}],
 permissions:['material','draft']
}
function recipe(goal){
 return [
  '为并肩制作一个可安装的项目插件。用户需求如下。',
  goal,
  '交付单个 tandem-extension 代码块中的严格 JSON，不含注释、HTML、脚本、链接、外部操作或私人数据。',
  '遵循下例。format 固定。新插件用唯一 id，更新时保持原 id 并递增正整数 version。标识只用小写字母开头和小写字母、数字、-、_。不添加其他字段。',
  'fields 1 至 24 项，type 为 number（需要 min 和 max）、text（单行）、select（options 为 2 至 20 个选项）或 checkbox。initial 可选。字段 when 仅引用较早的字段。',
  'metrics 不超过 12 项，op 支持 sum、product、mean、min、max、divide、difference（除减取两个参数），args 是已有的数值字段 ID、前面指标 ID 或数字常量。count 统计勾选项，只接受 checkbox ID。digits 可选 0 到 6。避免初始除数为零。',
  'rules 最多 12 项，when 的 op 支持 eq、ne，数值还可用 gt、gte、lt、lte。permissions 默认为空数组，只有用户需要带入材料或填入草稿时才声明 material 或 draft，声明不代表获准。',
  '示例供参考，请按需求更名和设计。',
  JSON.stringify(sample)
 ].join('\n')
}
function el(tag,cls='',...children){
 const n=document.createElement(tag)
 if(cls)n.className=cls
 n.append(...children)
 return n
}
const hint=text=>el('p','hint',text)
const row=(...children)=>el('div','bar',...children)
const ref=item=>({id:item.manifest.id,rev:item.rev})
const control=(type,name)=>{
 const n=el(type==='textarea'||type==='select'?type:'input')
 if(n.tagName==='INPUT')n.type=type
 n.autocomplete='off'
 n.setAttribute('aria-label',name)
 return n
}
const field=(label,n)=>el('label','field',label,n)
const details=(label,content)=>el('details','ex-more',el('summary','',label),content)
const meta=m=>el('small','ex-meta',m.id+' · v'+m.version)
function grantPanel(manifest,grants=[]){
 const panel=el('div','ex-perms')
 const boxes=[]
 for(const id of manifest.permissions){
  const n=control('checkbox',permissions[id])
  n.checked=grants.includes(id)
  panel.append(el('label','choices',n,permissions[id]))
  boxes.push([id,n])
 }
 if(!boxes.length)panel.append(hint('未请求额外权限。'))
 return {panel,read:()=>boxes.filter(([,n])=>n.checked).map(([id])=>id)}
}
function inputs(m,initial,change){
 const grid=el('div','ex-fields'),summary=el('div','ex-summary'),hints=el('div','ex-hints')
 const body=el('div','ex-tool',summary,grid,hints)
 const controls=new Map()
 summary.setAttribute('aria-live','polite')
 for(const f of m.fields){
   const n=control(f.type,f.label),v=initial[f.id]??f.initial
   if(f.type==='select')for(const option of f.options)n.add(new Option(option,option))
   if(f.type==='number'){n.min=String(f.min);n.max=String(f.max);n.step='any'}
   if(f.type==='text')n.maxLength=1000
   const check=f.type==='checkbox'
   if(check)n.checked=v
   else n.value=String(v)
   const box=check?el('label','choices',n,f.label):field(f.label,n)
   controls.set(f.id,{n,box})
   grid.append(box)
 }
 function read(){
  const values={}
  for(const [id,{n}] of controls){
   values[id]=n.type==='checkbox'?n.checked:n.type==='number'?n.valueAsNumber:n.value
  }
  return evaluate(m,values)
 }
 function recalc(){
  try{
    const result=read()
    for(const [id,{box}] of controls)box.hidden=!Object.hasOwn(result.values,id)
    summary.replaceChildren(...m.metrics.map(metric=>el('div','',el('small','',metric.label),
      el('strong','',showMetric(metric,result.metrics[metric.id])))))
    hints.replaceChildren(...result.messages.map(x=>el('p','ex-message',x)))
    return true
  }catch(e){
    summary.replaceChildren()
    hints.replaceChildren(el('p','red',e.message))
    return false
  }
 }
 grid.addEventListener('input',()=>{const valid=recalc();change?.(valid)})
 recalc()
 return {body,read}
}

export function openExtensions({call,onResult,onPrompt,text='',title=''}){
 const dialog=el('dialog','extensions')
 dialog.setAttribute('aria-label','项目插件')
 const heading=el('b','','项目插件'),close=el('button','quiet','关闭')
 const view=el('div','stack'),error=el('p','ex-error red'),status=el('div','ex-status hint')
 status.setAttribute('role','status')
 error.setAttribute('role','alert')
 dialog.append(el('div','modalhead',heading,close),error,status,view)
 let busy=false,dirty=false
 const leave=()=>!dirty||confirm('尚未保存输入，放弃这次修改？')
 close.onclick=()=>{if(leave())dialog.close()}
 dialog.oncancel=e=>{if(!leave())e.preventDefault()}
 dialog.onclose=()=>dialog.remove()
 dialog.onkeydown=e=>e.stopPropagation()
 document.body.append(dialog)
 dialog.showModal()
 async function perform(fn){
   if(busy||!dialog.open)return
   busy=true
   error.textContent=''
   view.inert=true
   try{await fn()}
   catch(e){
     if(!dialog.open)return
     error.textContent=e.message||'未能完成操作。'
     dialog.scrollTop=0
   }
   finally{busy=false;view.inert=false}
 }
 function button(name,fn,cls='line'){
   const n=el('button',cls,name)
   n.type='button'
   n.onclick=()=>perform(fn)
   return n
 }
 function show(name,...items){
   if(!dialog.open)return
   dirty=false;heading.textContent=name;status.textContent=''
   view.replaceChildren(...items)
   dialog.scrollTop=0
 }
 const back=()=>button('返回插件列表',()=>{if(leave())return library()},'quiet')
 const open=async id=>tool(await call('get',{id}))
 async function library(){
   const {items}=await call('list')
   const list=el('div','ex-list')
   if(!items.length)list.append(hint('此项目尚未安装插件。可先试用访谈排期，或请 Agent 按自己的需要制作工具。'))
   for(const item of items){
     const info=el('div','',el('h3','',item.title),meta(item))
     if(item.description)info.append(hint(item.description))
     list.append(el('div','ex-item',info,item.enabled?button('打开',()=>open(item.id)):
       button('已停用 · 管理',async()=>manage(await call('get',{id:item.id})))))
   }
   const actions=row()
   if(onPrompt)actions.append(button('让 Agent 制作',make,'main'))
   actions.append(button('导入插件',()=>importer()),button('预览访谈排期',()=>preview(JSON.stringify(sample)),'quiet'))
   show('项目插件',actions,list,hint('每个插件只保存本项目中的表单输入。安装前可以检查声明并选择授权。'))
 }
 function make(){
   const goal=control('textarea','工具需求')
   goal.rows=4;goal.maxLength=1200
   goal.placeholder='例如，统计本周评审清单的进度，遇到阻塞项时给出提醒。'
   show('让 Agent 制作',field('工具需求',goal),
     hint('将制作说明和你的需求放入新对话。你可以先编辑，再选择执行者并发送。收到回复后可直接预览插件。'),
     row(back(),button('生成对话草稿',async()=>{
       if(!goal.value.trim())throw Error('请先写下工具需求。')
       await onPrompt(recipe(goal.value.trim()))
       dialog.close()
     },'main')))
 }
 function importer(source=''){
   const fieldArea=control('textarea','插件 JSON')
   fieldArea.rows=8;fieldArea.maxLength=180000
   fieldArea.value=source
   fieldArea.spellcheck=false
   const file=control('file','选择 JSON 文件')
   file.accept='.json,.txt,.md,application/json'
   file.onchange=()=>perform(async()=>{
     const selection=file.files[0]
     if(!selection)return
     if(selection.size>720000)throw Error('文件过大。')
     const value=await selection.text()
     if(value.length>180000)throw Error('请节选插件声明。')
     fieldArea.value=value
   })
   show('导入插件',field('选择 JSON 文件',file),field('插件 JSON',fieldArea),
     hint('可粘贴完整 JSON 或单个插件代码块。仅支持并肩声明格式，不运行第三方脚本。'),
     row(back(),button('预览插件',()=>preview(fieldArea.value),'main')))
 }
 async function preview(source,origin=''){
   let staged
   try{staged=await call('preview',{text:source})}catch(e){importer(source);throw e}
   const {manifest:m,previous,values,kept}=staged
   const blocked=previous&&previous.version>=m.version
   const grants=grantPanel(m)
   const actions=row(back(),button('编辑声明',()=>importer(source),'quiet'))
   if(!blocked)actions.append(button(previous?'确认更新':'安装到此项目',async()=>{
     const item=await call('install',{stage:staged.stage,confirmed:true,grants:grants.read()})
     if(item.enabled)tool(item)
     else manage(item)
     status.textContent=previous?'已更新插件。':'已安装。输入只保存在此项目。'
   },'main'))
   const section=el('div','ex-review',el('h3','',m.title),meta(m))
   if(m.description)section.append(hint(m.description))
   if(origin)section.append(hint('来自本机文稿 · '+origin.slice(0,70)))
   if(blocked)section.append(hint('本项目已有 v'+previous.version+'。更新需使用更高版本，当前仅可试用。'))
   else if(previous)section.append(hint('将替换「'+previous.title+'」v'+previous.version+'，沿用 '+kept.length+' 项兼容输入。未沿用的字段将重置，权限需重新勾选。'))
   const body=[section,inputs(m,values).body,
     hint('试用输入不会保存。安装后使用声明中的初始值或已兼容的旧值。'),
     details('检查完整声明',el('pre','',JSON.stringify(m,null,2)))]
   if(!blocked){
     body.push(el('div','',el('h3','','允许的操作'),grants.panel,
       hint('可留空。已授权的操作仍需预览并确认。插件不能读取其他材料、联网或执行代码。')))
   }
   show('预览插件',...body,actions)
 }
 function tool(item){
   if(!item.enabled)return manage(item)
   const m=item.manifest
   const save=button('保存输入',async()=>{
     const next=await call('save',{...ref(item),values:form.read().values})
     tool(next);status.textContent='已保存，重新打开后仍可使用。'
   },'main')
   const outbound=[]
   for(const grant of item.grants){
     const send=grant==='draft'?onPrompt:onResult
     if(send)outbound.push(button(permissions[grant],()=>review(item,grant,send)))
   }
   const form=inputs(m,item.values,valid=>{
     dirty=true;save.disabled=!valid
     for(const b of outbound)b.disabled=true
     status.textContent='有未保存输入。保存后可带回对话。'
   })
   const tools=row(back(),button('管理插件',()=>{if(leave())manage(item)},'quiet'))
   const footer=row(save,...outbound,button('重读已保存值',()=>{if(leave())return open(m.id)},'quiet'))
   show(m.title,tools,form.body,footer)
   status.textContent='v'+m.version+' · '+(m.description||'本机表单')
 }
 async function review(item,permission,send){
   const request={...ref(item),permission}
   const {text}=await call('prepare',request)
   show('核对插件输出',el('pre','ex-preview',text),hint('请检查是否包含敏感信息。此步骤不会向 Agent 发送消息。'),
     row(button('返回',()=>tool(item)),button('确认带入',async()=>{
       const fresh=await call('prepare',request)
       if(fresh.text!==text)throw Error('输出已更改，请重新核对。')
       if(!dialog.open)return
       await send(text)
       dialog.close()
     },'main')))
 }
 function manage(item){
   const m=item.manifest,grants=grantPanel(m,item.grants)
   const controls=row(back())
   if(item.enabled)controls.append(button('使用插件',()=>tool(item)))
   controls.append(button(item.enabled?'停用':'启用',async()=>{
     manage(await call('toggle',{...ref(item),enabled:!item.enabled}))
   }))
   const auth=row()
   if(m.permissions.length)auth.append(button('保存授权',async()=>{
      manage(await call('grants',{...ref(item),confirmed:true,grants:grants.read()}))
      status.textContent='已保存权限。'
   },'main'))
   const exporting=button('导出声明',async()=>{
     const {manifest}=await call('export',ref(item))
     const href=URL.createObjectURL(new Blob([JSON.stringify(manifest)],{type:'application/json'}))
     const a=el('a')
     a.href=href;a.download=manifest.id+'-v'+manifest.version+'.json'
     document.body.append(a);a.click();a.remove()
     setTimeout(()=>URL.revokeObjectURL(href),15000)
   })
   const remove=button('移除插件',()=>{
     show('移除「'+m.title+'」？',hint('这会删除本项目的插件、授权和已保存输入。其他项目不会受影响。'),
       row(button('取消',()=>manage(item)),button('确认移除',async()=>{
         await call('remove',{...ref(item),confirmed:true});await library()
       },'red line')))
   },'red quiet')
   show('管理插件',controls,el('div','',el('h3','',m.title),meta(m)),
     el('div','',el('strong','','允许的操作'),grants.panel,auth),
     details('检查完整声明',el('pre','',JSON.stringify(m,null,2))),
     hint('导出包含声明及其初始值，不含已保存输入或授权。分享前请检查内容。'),
     row(exporting,button('导入更新',()=>importer()),remove))
 }
 perform(()=>text?preview(text,title):library())
 return dialog
}
