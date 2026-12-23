import {tr as uiText} from './locale.js'
import {format,permissions,evaluate,showMetric,programFormat,available,transition} from './manifest.js'
import {sdkFormat,sdkAction,sdkSource} from './sdk.js'
import {sdkUI} from './sdk-ui.js'
import {board as boardTemplate,notebook as notebookTemplate,sdkPrompt} from './sdk-demo.js'

// Translate only string literals from the two bundled demos, before preview.
// Installed apps, imports, user input and stored state never enter this path.
const starter=source=>source.replace(/"(?:[^"\\]|\\.)*"/g,literal=>{
 const value=JSON.parse(literal)
 return /[\u4e00-\u9fff]/.test(value)?JSON.stringify(uiText(value)):literal
})
const board=starter(boardTemplate),notebook=starter(notebookTemplate)

// Every element and event is created by the host. Manifest strings are text nodes.
const sample={
 format,id:'interview-plan',version:1,title:uiText("访谈排期"),
 description:uiText("调整参与人数，估算访谈时长，核对准备事项。"),
 fields:[
  {id:'people',type:'number',label:uiText("参与人数"),min:1,max:60,initial:6},
  {id:'minutes',type:'number',label:uiText("每场分钟"),min:5,max:180,initial:30},
  {id:'mode',type:'select',label:uiText("访谈形式"),options:[uiText("线上"),uiText("线下")]},
  {id:'room',type:'text',label:uiText("会场"),when:{ref:'mode',op:'eq',value:uiText("线下")}},
  {id:'invited',type:'checkbox',label:uiText("已发出邀请")},
  {id:'record',type:'checkbox',label:uiText("已确认记录方式")}
 ],
 metrics:[
  {id:'total',op:'product',args:['people','minutes'],label:uiText("访谈时长"),unit:uiText("分钟")},
  {id:'done',op:'count',args:['invited','record'],label:uiText("准备进度"),unit:'/ 2'}
 ],
 rules:[{when:{ref:'total',op:'gt',value:240},message:uiText("超过四小时，建议分成两场并安排休息。")}],
 permissions:['material','draft']
}
const desk={
 format:programFormat,id:'review-desk',version:1,title:uiText("审稿台"),
 description:uiText("每轮 5 篇。录入稿件标题后选择处理结果，保留最近一篇与本轮计数。"),
 fields:[
  {id:'title',type:'text',label:uiText("稿件标题")},
  {id:'last',type:'text',label:uiText("最近处理"),state:true},
  {id:'decision',type:'select',label:uiText("结果"),options:[uiText("未处理"),uiText("收录"),uiText("退修")],state:true},
  {id:'accepted',type:'number',label:uiText("收录数"),min:0,max:5,state:true},
  {id:'returned',type:'number',label:uiText("退修数"),min:0,max:5,state:true}
 ],
 metrics:[{id:'done',label:uiText("已审"),op:'sum',args:['accepted','returned'],unit:uiText("篇")}],
 gauges:[{label:uiText("本轮进度"),ref:'done',total:5}],
 rules:[{when:{ref:'done',op:'eq',value:5},message:uiText("本轮已结束。请先留存汇总，再开始下一轮。")}],
 actions:[
  ...[['accepted',uiText("收录")],['returned',uiText("退修")]].map(([id,label])=>({
    id,label,when:[{ref:'title',op:'ne',value:''},{ref:'done',op:'lt',value:5}],
    effects:[{op:'copy',target:'last',ref:'title'},{op:'set',target:'decision',value:label},
      {op:'add',target:id,value:1},{op:'reset',target:'title'}]
  })),
  {id:'again',label:uiText("开始下一轮"),when:[{ref:'done',op:'eq',value:5}],
   effects:['accepted','returned','decision','last'].map(target=>({op:'reset',target}))}
 ],
 output:[uiText("请核对最近一篇「"),{ref:'last'},uiText("」的处理结果（"),{ref:'decision'},uiText("）。本轮共审 "),{ref:'done'},uiText("，收录 "),{ref:'accepted'},uiText(" 篇，退修 "),{ref:'returned'},uiText(" 篇。")],
 draftInput:'title',
 permissions:['material','draft','readDraft']
}
function recipe(goal,interactive){
 return [
  '为并肩制作一个可安装的项目插件。用户需求如下。',
  goal,
  '交付单个 tandem-extension 代码块中的严格 JSON，不含注释、HTML、脚本、链接、外部操作或私人数据。',
  '遵循下例。format 固定。新插件用唯一 id，更新时保持原 id 并递增正整数 version。标识只用小写字母开头和小写字母、数字、-、_。不添加其他字段。',
  'fields 1 至 24 项，type 为 number（需要 min 和 max）、text（单行）、select（options 为 2 至 20 个选项）或 checkbox。initial 可选。字段 when 仅引用较早的字段。',
  'metrics 不超过 12 项，op 支持 sum、product、mean、min、max、divide、difference（除减取两个参数），args 是已有的数值字段 ID、前面指标 ID 或数字常量。count 统计勾选项，只接受 checkbox ID。digits 可选 0 到 6。避免初始除数为零。',
  'rules 最多 12 项，when 的 op 支持 eq、ne，数值还可用 gt、gte、lt、lte。permissions 默认为空数组，只有用户需要带入材料或填入草稿时才声明 material 或 draft，声明不代表获准。',
  interactive?'交互版字段可选 state:true，只读且不得带 when。gauges 最多 4 项，ref 引用数字字段或指标，total 为正数常量。':'',
  interactive?'actions 必需，1 至 16 个。每个有 id、label（不超过 36 字）、可选的 when 数组（1 至 8 个条件，须全部成立）、effects 数组（1 至 24 个动作）。每步只写一个已显示的字段 target，同一按钮不可重复写同一字段。取值都用点击前快照。':'',
  interactive?'effects 格式为 {op,target}，set 另带常量 value，copy 另带同类型字段或指标 ref，add 另带数值 value（可负），toggle 翻转勾选，reset 恢复初始值。禁止额外字段。':'',
  interactive?'仅在用户需要手动从输入框选取一行时声明 readDraft 权限，须同时提供 draftInput，值为常显可编辑 text 字段 ID。可选输出模板 output 有 1 至 40 项，每项为 1 至 240 字单行文字，或 {"ref":"字段或指标的ID"}。':'',
  '示例供参考，请按需求更名和设计。',
  JSON.stringify(interactive?desk:sample)
 ].filter(Boolean).join('\n')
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
  const label=uiText(permissions[id])
  const n=control('checkbox',label)
  n.checked=grants.includes(id)
  panel.append(el('label','choices',n,label))
  boxes.push([id,n])
 }
 if(!boxes.length)panel.append(hint(uiText("未请求额外权限。")))
 return {panel,read:()=>boxes.filter(([,n])=>n.checked).map(([id])=>id)}
}
function inputs(m,initial,change,act){
 const grid=el('div','ex-fields'),summary=el('div','ex-summary'),hints=el('div','ex-hints')
 const state=el('dl','ex-state'),actions=row(),gauges=el('div','ex-gauges')
 const body=el('div','ex-tool',summary,gauges,grid,actions,state,hints)
 const buttons=new Map()
 actions.classList.add('ex-actions')
 if(m.actions){
   actions.setAttribute('role','group')
   actions.setAttribute('aria-label',uiText("插件动作"))
   for(const a of m.actions){
     const n=act(a,()=>read().values)
     actions.append(n)
     buttons.set(a,n)
   }
 }
 const controls=new Map()
 summary.setAttribute('aria-live','polite')
 for(const f of m.fields){
   if(f.state)continue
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
  const values={...initial}
  for(const [id,{n}] of controls){
   values[id]=n.type==='checkbox'?n.checked:n.type==='number'?n.valueAsNumber:n.value
  }
  return evaluate(m,values)
 }
 function recalc(){
  try{
    const result=read()
    for(const [id,{box}] of controls)box.hidden=!Object.hasOwn(result.values,id)
    const enabled=available(m,result)
    for(const [a,b] of buttons)b.disabled=!enabled.includes(a)
    state.replaceChildren(...m.fields.filter(f=>f.state).map(f=>{
      const value=result.values[f.id]
      return el('div','',el('dt','',f.label),el('dd','',f.type==='checkbox'?(value?uiText("是"):uiText("否")):String(value)||'—'))
    }))
    gauges.replaceChildren(...(m.gauges||[]).map(g=>{
      const progress=el('progress'),value=result.values[g.ref]??result.metrics[g.ref]
      progress.max=g.total
      progress.setAttribute('aria-label',g.label)
      if(value!=null)progress.value=Math.max(0,Math.min(value,g.total))
      else progress.hidden=true
      return el('div','',row(el('strong','',g.label),el('span','push'),el('span','',value==null?'—':Number(value.toFixed(6))+' / '+g.total)),progress)
    }))
    summary.replaceChildren(...m.metrics.filter(metric=>!m.gauges?.some(g=>g.ref===metric.id)).map(metric=>el('div','',el('small','',metric.label),
      el('strong','',showMetric(metric,result.metrics[metric.id])))))
    hints.replaceChildren(...result.messages.map(x=>el('p','ex-message',x)))
    return true
  }catch(e){
    for(const b of buttons.values())b.disabled=true
    gauges.replaceChildren()
    summary.replaceChildren()
    hints.replaceChildren(el('p','red',e.message))
    return false
  }
 }
 grid.addEventListener('input',()=>{const valid=recalc();change?.(valid)})
 recalc()
 return {body,read,fill(id,value){
   const n=controls.get(id).n
   n.value=value
   n.dispatchEvent(new Event('input',{bubbles:true}))
 }}
}

// A shortcut is chosen by the host user, never by a declaration. Drop delayed
// list results when a different project or a newer refresh has taken over.
let shelfTicket=0
export function mountExtension(project,api,open){
 const entry=document.querySelector('#rail [data-act=extensions]')
 const ticket=++shelfTicket
 const old=document.getElementById('extensionShortcut')
 if(old?.dataset.project!==project)old?.remove()
 if(!entry||!project)return
 return api('extensions/list',{project}).then(({items})=>{
   if(ticket!==shelfTicket)return
   const item=items.find(x=>x.pinned&&x.enabled)
   if(!item){old?.remove();return}
   const shortcut=old?.isConnected?old:el('button','navitem')
   shortcut.id='extensionShortcut'
   shortcut.dataset.project=project
   shortcut.title=uiText("固定插件 · ")+item.title
   shortcut.setAttribute('aria-label',shortcut.title)
   shortcut.replaceChildren(el('b','truncate',item.title))
   shortcut.onclick=()=>open('','',item.id)
   if(!shortcut.isConnected)entry.after(shortcut)
 }).catch(()=>{if(ticket===shelfTicket)old?.remove()})
}
export function openExtensions({call,onResult,onPrompt,readDraft,text='',title='',installed='',refresh}){
 const dialog=el('dialog','extensions')
 dialog.setAttribute('aria-label',uiText("项目插件"))
 const heading=el('b','',uiText("项目插件")),close=el('button','quiet',uiText("关闭"))
 const view=el('div','stack'),error=el('p','ex-error red'),status=el('div','ex-status hint')
 status.setAttribute('role','status')
 error.setAttribute('role','alert')
 dialog.append(el('div','modalhead',heading,close),error,status,view)
 let busy=false,dirty=false
 const leave=()=>!dirty||confirm(uiText("尚未保存输入，放弃这次修改？"))
 close.onclick=()=>{if(leave())dialog.close()}
 dialog.oncancel=e=>{if(!leave())e.preventDefault()}
 dialog.onclose=()=>{dialog.remove();refresh?.()}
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
     error.textContent=e.message||uiText("未能完成操作。")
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
 const back=()=>button(uiText("返回插件列表"),()=>{if(leave())return library()},'quiet')
 const open=async id=>tool(await call('get',{id}))
 async function library(){
   const {items}=await call('list')
   const list=el('div','ex-list')
   if(!items.length)list.append(hint(uiText("此项目尚未安装插件。试用审稿台可体验多步操作，访谈排期可估算工时。")))
   for(const item of items){
     const info=el('div','',el('h3','',item.title),meta(item))
     if(item.sdk)info.append(el('small','ex-meta',uiText(" · 小应用")))
     if(item.pinned)info.append(el('small','ex-meta',uiText(" · 已固定")))
     if(item.description)info.append(hint(item.description))
     list.append(el('div','ex-item',info,item.enabled?button(uiText("打开"),()=>open(item.id)):
       button(uiText("已停用 · 管理"),async()=>manage(await call('get',{id:item.id})))))
   }
   const actions=row()
   if(onPrompt)actions.append(button(uiText("让 Agent 制作"),make,'main'))
   actions.append(button(uiText("小应用工坊"),workshop),button(uiText("导入插件"),()=>importer()),button(uiText("预览审稿台"),()=>preview(JSON.stringify(desk)),'quiet'),
     button(uiText("预览访谈排期"),()=>preview(JSON.stringify(sample)),'quiet'))
   show(uiText("项目插件"),actions,list,hint(uiText("输入和操作只保存在此项目。可在管理中把常用插件固定到侧栏。")))
 }
 function workshop(){
   show(uiText("小应用工坊"),row(back(),button(uiText("编写小应用"),()=>importer(board),'line'),
     ...(onPrompt?[button(uiText("让 Agent 编写"),()=>make(true),'main')]:[])),
     hint(uiText("这里运行并肩 SDK 的受限程序。只访问本应用的状态和手动输入，无法读取浏览器、账户或文件。")),
     el('div','ex-list',
       el('div','ex-item',el('div','',el('h3','',uiText("交付看板")),hint(uiText("动态添加事项，逐一核对，生成待办摘要。"))),
         button(uiText("预览交付看板"),()=>preview(board))),
       el('div','ex-item',el('div','',el('h3','',uiText("交接簿")),hint(uiText("接收摘要，附上复核意见，保存到此项目。"))),
         button(uiText("预览交接簿"),()=>preview(notebook)))),
     hint(uiText("想把待办交给交接簿，请安装两个示例，并分别勾选「允许手动交接应用摘要」。每次交接都要核对内容和接收方。")))
 }
 function make(sdk=false){
   const goal=control('textarea',uiText("工具需求"))
   const mode=control('select',uiText("插件类型"))
   mode.add(new Option(uiText("交互应用 · 按钮、状态与进度"),'program'))
   mode.add(new Option(uiText("计算表单 · 输入、指标与提示"),'form'))
   mode.add(new Option(uiText("SDK 小应用 · 列表、组件、函数和交接"),'sdk'))
   if(sdk)mode.value='sdk'
   goal.rows=4;goal.maxLength=1200
   goal.placeholder=uiText("例如，统计本周评审清单的进度，遇到阻塞项时给出提醒。")
   show(uiText("让 Agent 制作"),field(uiText("插件类型"),mode),field(uiText("工具需求"),goal),
     hint(uiText("将制作说明和你的需求放入新对话。你可以先编辑，再选择执行者并发送。收到回复后可直接预览插件。")),
     row(back(),button(uiText("生成对话草稿"),async()=>{
       if(!goal.value.trim())throw Error(uiText("请先写下工具需求。"))
       const value=goal.value.trim()
       await onPrompt(mode.value==='sdk'?sdkPrompt(value):recipe(value,mode.value==='program'))
       dialog.close()
     },'main')))
 }
 function importer(source=''){
   const fieldArea=control('textarea',uiText("插件 JSON"))
   fieldArea.rows=8;fieldArea.maxLength=180000
   fieldArea.value=source
   fieldArea.spellcheck=false
   const file=control('file',uiText("选择 JSON 文件"))
   file.accept='.json,.txt,.md,.tandem,application/json'
   file.onchange=()=>perform(async()=>{
     const selection=file.files[0]
     if(!selection)return
     if(selection.size>720000)throw Error(uiText("文件过大。"))
     const value=await selection.text()
     if(value.length>180000)throw Error(uiText("请节选插件声明。"))
     fieldArea.value=value
   })
   show(uiText("导入插件"),field(uiText("选择插件文件"),file),field(uiText("插件 JSON 或 SDK 源码"),fieldArea),
     hint(uiText("可粘贴完整 JSON、单个插件代码块或并肩 SDK 源码。普通 JavaScript、HTML 与第三方库不可用。")),
     row(back(),button(uiText("预览插件"),()=>preview(fieldArea.value),'main')))
 }
 async function preview(source,origin=''){
   let staged
   try{staged=await call('preview',{text:source})}catch(e){importer(source);throw e}
   const {manifest:m,previous,values,kept}=staged
   const sdk=m.format===sdkFormat
   const blocked=previous&&previous.version>=m.version
   const grants=grantPanel(m)
   const actions=row(back(),button(uiText("编辑声明"),()=>importer(source),'quiet'))
   if(!blocked)actions.append(button(previous?uiText("确认更新"):uiText("安装到此项目"),async()=>{
     const item=await call('install',{stage:staged.stage,confirmed:true,grants:grants.read()})
     if(item.enabled)tool(item)
     else manage(item)
     status.textContent=previous?uiText("已更新插件。"):uiText("已安装。输入只保存在此项目。")
   },'main'))
   const section=el('div','ex-review',el('h3','',m.title),meta(m))
   if(m.description)section.append(hint(m.description))
   if(origin)section.append(hint(uiText("来自本机文稿 · ")+origin.slice(0,70)))
   if(blocked)section.append(hint(uiText("本项目已有 v")+previous.version+uiText("。更新需使用更高版本，当前仅可试用。")))
   else if(previous)section.append(hint(uiText("将替换「")+previous.title+uiText("」v")+previous.version+uiText("。")+(sdk?
     (staged.compatible?uiText("安装后沿用原应用状态。"):uiText("原状态无法显示，更新时将重置。"))+uiText("仅保留上一版及更新前的数据，可回退一次。"):
     uiText("沿用 ")+kept.length+uiText(" 项兼容输入。未沿用的字段将重置。"))+uiText("权限需重新勾选。")))
   const trial=el('div','ex-trial')
   function draw(values){
      if(sdk)return trial.replaceChildren(sdkUI(m,values,{button,invoke:(slot,fields)=>{
        draw(sdkAction(m,values,slot,fields))
        status.textContent=uiText("正在试用。关闭预览或安装时会丢弃试用数据。")
      }}))
      const form=inputs(m,values,null,(a,read)=>button(a.label,()=>{
        const next=transition(m,read(),a.id)
        draw(next.values)
        status.textContent=uiText("试用中，已执行「")+a.label+uiText("」。本次修改不会写入项目。")
      }))
      trial.replaceChildren(form.body)
   }
   draw(values)
   if(m.actions)section.append(hint(m.actions.length+uiText(" 个按钮。每次点击都只修改此插件，不能代你发送或发布。")))
   const body=[section,trial,
     hint(uiText("试用输入不会保存。安装后使用声明中的初始值或已兼容的旧值。")),
     details(sdk?uiText("检查小应用源码"):uiText("检查完整声明"),el('pre','',sdk?sdkSource(m):JSON.stringify(m,null,2)))]
   if(!blocked){
     body.push(el('div','',el('h3','',uiText("允许的操作")),grants.panel,
       hint(uiText("可以留空。带出内容需另行核对和确认。小应用只在受限解释器中运行，不能联网或访问系统。"))))
   }
   show(uiText("预览插件"),...body,actions)
 }
 function tool(item){
   if(!item.enabled)return manage(item)
   const m=item.manifest
   if(m.format===sdkFormat)return sdkTool(item)
   const save=button(uiText("保存输入"),async()=>{
     const next=await call('save',{...ref(item),values:form.read().values})
     tool(next);status.textContent=uiText("已保存，重新打开后仍可使用。")
   },'main')
   const outbound=[]
   for(const grant of item.grants){
     if(grant==='readDraft')continue
     const send=grant==='draft'?onPrompt:onResult
     if(send)outbound.push(button(uiText(permissions[grant]),()=>review(item,grant,send)))
   }
   const form=inputs(m,item.values,valid=>{
     dirty=true;save.disabled=!valid
     for(const b of outbound)b.disabled=true
     status.textContent=m.actions?uiText("有未保存输入。点击插件按钮也会保存当前输入。"):uiText("有未保存输入。保存后可带回对话。")
   },(a,read)=>button(a.label,async()=>{
     const next=await call('act',{...ref(item),action:a.id,values:read()})
     tool(next)
     status.textContent=uiText("已保存「")+a.label+uiText("」的结果。可撤销至上次保存。")
   }))
   const tools=row(back(),button(uiText("管理插件"),()=>{if(leave())manage(item)},'quiet'))
   const incoming=el('div','ex-incoming')
   incoming.hidden=true
   if(readDraft&&item.grants.includes('readDraft')){
     tools.append(button(uiText("从输入框节选"),async()=>{
       const {field:id}=await call('draftInput',ref(item))
       if(!dialog.open)return
       const value=readDraft()?.split(/\r?\n/).find(s=>s.trim())?.trim()
       if(!value)throw Error(uiText("当前对话输入框为空，请先写一行草稿。"))
       const edit=control('text',uiText("待带入的节选"))
       edit.maxLength=1000
       edit.value=value.slice(0,1000).toWellFormed()
       const label=m.fields.find(f=>f.id===id).label
       function dismiss(){incoming.hidden=true;incoming.replaceChildren()}
       incoming.replaceChildren(field(uiText("待带入的节选"),edit),
         hint(uiText("只取输入框首个非空行的前 1000 个字符。确认后将替换「")+label+uiText("」，你仍需保存或点击插件按钮。")),
         row(button(uiText("取消"),dismiss,'quiet'),button(uiText("确认填入字段"),async()=>{
           await call('draftInput',ref(item))
           if(!dialog.open)return
           form.fill(id,edit.value)
           dismiss()
         },'main')))
       incoming.hidden=false
     }))
   }
   const undo=item.undo?button(uiText("撤销上次操作"),async()=>{
     if(!leave())return
     tool(await call('undo',ref(item)))
     status.textContent=uiText("已恢复到操作前保存的内容。")
   }):null
   if(m.actions)save.className='line'
   const footer=row(...(m.fields.some(f=>!f.state)?[save]:[]),...(undo?[undo]:[]),...outbound,
     button(uiText("重读已保存值"),()=>{if(leave())return open(m.id)},'quiet'))
   show(m.title,tools,incoming,form.body,footer)
   status.textContent='v'+m.version+' · '+(m.description||uiText("本机表单"))
 }
 function sdkTool(item){
   const m=item.manifest
   const toolbar=row(back(),button(uiText("管理插件"),()=>{if(leave())manage(item)},'quiet'))
   const footer=row()
   if(item.undo)footer.append(button(uiText("撤销上次操作"),async()=>{
     if(!leave())return
     tool(await call('undo',ref(item)))
     status.textContent=uiText("已恢复到上一次保存的状态。")
   }))
   const gated=[]
   for(const grant of item.grants){
     const send=grant==='draft'?onPrompt:onResult
     if(grant==='transfer')gated.push(button(uiText("交给小应用"),()=>handoff(item),'main'))
     else if(send)gated.push(button(uiText(permissions[grant]),()=>review(item,grant,send)))
   }
   footer.append(...gated,button(uiText("重新读取"),()=>{if(leave())return open(m.id)},'quiet'))
   const body=sdkUI(m,item.values,{button,dirty(){
     dirty=true
     for(const n of gated)n.disabled=true
     status.textContent=uiText("输入尚未保存。请先用应用内按钮处理本次输入。")
   },async invoke(slot,fields){
     const next=await call('invoke',{...ref(item),slot,fields})
     tool(next)
     status.textContent=uiText("已保存到此项目。可撤销一次。")
   }})
   show(m.title,toolbar,body,footer)
   status.textContent=uiText("小应用 · v")+m.version+(m.description?' · '+m.description:'')
 }
 async function handoff(item){
   const {text}=await call('prepare',{...ref(item),permission:'transfer'})
   const {items}=await call('list')
   const choices=items.filter(t=>t.id!==item.manifest.id&&t.enabled&&t.sdk&&t.grants.includes('transfer'))
   if(!choices.length)throw Error(uiText("请先安装另一个小应用，并在管理插件中为双方开启手动交接。"))
   const target=control('select',uiText("接收应用"))
   for(const t of choices)target.add(new Option(t.title+' · '+t.id,t.id))
   show(uiText("交接应用摘要"),field(uiText("接收应用"),target),el('pre','ex-preview',text),
     hint(uiText("确认后会将以上文字交给接收应用，运行一次接收操作并保存。仅限本项目，确认前请检查敏感信息。")),
     row(button(uiText("返回"),()=>tool(item)),button(uiText("确认交接"),async()=>{
       const {id,rev}=choices.find(t=>t.id===target.value)
       tool(await call('handoff',{...ref(item),target:{id,rev},confirmed:true}))
       status.textContent=uiText("已保存接收应用的处理结果。可撤销一次。")
     },'main')))
 }
 async function review(item,permission,send){
   const request={...ref(item),permission}
   const {text}=await call('prepare',request)
   show(uiText("核对插件输出"),el('pre','ex-preview',text),hint(uiText("请检查是否包含敏感信息。此步骤不会向 Agent 发送消息。")),
     row(button(uiText("返回"),()=>tool(item)),button(uiText("确认带入"),async()=>{
       const fresh=await call('prepare',request)
       if(fresh.text!==text)throw Error(uiText("输出已更改，请重新核对。"))
       if(!dialog.open)return
       await send(text)
       dialog.close()
     },'main')))
 }
 function manage(item){
   const m=item.manifest,grants=grantPanel(m,item.grants)
   const controls=row(back())
   if(item.enabled)controls.append(button(uiText("使用插件"),()=>tool(item)))
   if(item.enabled)controls.append(button(item.pinned?uiText("取消固定"):uiText("固定到侧栏"),async()=>{
     const next=await call('pin',{...ref(item),pinned:!item.pinned,confirmed:true})
     manage(next)
     status.textContent=next.pinned?uiText("已固定到侧栏。"):uiText("已取消固定。")
     refresh?.()
   }))
   controls.append(button(item.enabled?uiText("停用"):uiText("启用"),async()=>{
     manage(await call('toggle',{...ref(item),enabled:!item.enabled}))
   }))
   const auth=row()
   if(m.format===sdkFormat){
     controls.append(button(uiText("编辑新版本"),()=>importer(sdkSource({...m,version:m.version+1}))))
     if(item.previous)controls.append(button(uiText("回退版本"),()=>{
       show(uiText("回退到 v")+item.previous.manifest.version+uiText("？"),
         hint(uiText("将恢复上一版代码和当时的数据。本版新增内容会被丢弃，授权与固定入口也会清除。")),
         row(button(uiText("取消"),()=>manage(item)),button(uiText("确认回退"),async()=>{
           manage(await call('rollback',{...ref(item),confirmed:true}))
           status.textContent=uiText("已回退。需要时请重新授权。")
         },'line red')))
     }))
   }
   if(m.permissions.length)auth.append(button(uiText("保存授权"),async()=>{
      manage(await call('grants',{...ref(item),confirmed:true,grants:grants.read()}))
      status.textContent=uiText("已保存权限。")
   },'main'))
   const exporting=button(uiText("导出声明"),async()=>{
     const {manifest}=await call('export',ref(item))
     const href=URL.createObjectURL(new Blob([JSON.stringify(manifest)],{type:'application/json'}))
     const a=el('a')
     a.href=href;a.download=manifest.id+'-v'+manifest.version+'.json'
     document.body.append(a);a.click();a.remove()
     setTimeout(()=>URL.revokeObjectURL(href),15000)
   })
   const remove=button(uiText("移除插件"),()=>{
     show(uiText("移除「")+m.title+uiText("」？"),hint(uiText("这会删除本项目的插件、授权和已保存输入。其他项目不会受影响。")),
       row(button(uiText("取消"),()=>manage(item)),button(uiText("确认移除"),async()=>{
         await call('remove',{...ref(item),confirmed:true});await library()
       },'red line')))
   },'red quiet')
   show(uiText("管理插件"),controls,el('div','',el('h3','',m.title),meta(m)),
     hint(uiText("本项目可固定一个插件，固定后会替换原快捷入口。停用或升级后需重新固定。")),
     el('div','',el('strong','',uiText("允许的操作")),grants.panel,auth),
     details(m.format===sdkFormat?uiText("检查小应用源码"):uiText("检查完整声明"),el('pre','',m.format===sdkFormat?sdkSource(m):JSON.stringify(m,null,2))),
     hint(uiText("导出包含声明及其初始值，不含已保存输入或授权。分享前请检查内容。")),
     row(exporting,button(uiText("导入更新"),()=>importer()),remove))
 }
 perform(async()=>{
   if(!installed)return text?preview(text,title):library()
   try{
     const item=await call('get',{id:installed})
     if(item.enabled&&item.pinned)return tool(item)
   }catch{/* Another tab may already have removed this plugin. */}
   await library()
   status.textContent=uiText("原快捷入口已失效，请重新选择插件。")
 })
 return dialog
}
