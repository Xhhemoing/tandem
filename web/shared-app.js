import {tr as uiText} from './locale.js'
import {parseApp,sampleApp,appPrompt,compatible,report,displayValue,availableActions,recordValues,independentCells} from './app-schema.js'
import {evaluate,showMetric} from './manifest.js'

const h=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const btn=(action,label,style='line',id='',step='')=>'<button type="button" data-app="'+action+'" class="'+style+'" data-row="'+h(id)+'" data-step="'+h(step)+'">'+h(label)+'</button>'
const hint=message=>'<p class="hint">'+h(message)+'</p>'
const opt=(v,s)=>'<option value="'+h(v)+'" '+(v===s?'selected':'')+'>'+h(v)+'</option>'
const label=(title,content)=>'<label class="field">'+h(title)+content+'</label>'
const area=(title,id,value,rows)=>label(title,'<textarea id="'+id+'" aria-label="'+h(title)+'" rows="'+rows+'" spellcheck="false">'+h(value)+'</textarea>')
const date=t=>new Date(t).toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})
const rowText=(model,item)=>[...model.fields,...model.metrics].map(f=>f.label+' · '+displayValue(f,item.values[f.id])).join('，')
function summary(model,filtered){
 return [uiText("共享应用「")+model.title+(uiText("」· 筛选结果")+' ')+filtered.items.length+(' '+uiText("条")),
  filtered.totals.map(s=>s.label+' '+s.text).join('，'),
  ...filtered.items.map((item,i)=>(i+1)+'. '+rowText(model,item))].filter(Boolean).join('\n')
}

export function openApp({task,state,call,makeSharedApp,onChange,onDraft}){
 const el=document.createElement('dialog')
 el.className='sharedApp'
 el.setAttribute('aria-label',uiText("共享应用"))
 el.innerHTML=('<div class="modalhead"><b>'+uiText("共享应用")+'</b><small class="truncate">')+h(task.title)+'</small><span class="push"></span>'+btn('close',uiText("关闭"),'quiet')+'</div>'+
   ('<div class="saAlert" role="alert" tabindex="-1"></div><div class="stack saBody">'+uiText("正在读取…")+'</div>')
 const find=selector=>el.querySelector(selector),body=find('.saBody'),alert=find('.saAlert')
 const ref={task:task.id,base:task.rev,epoch:task.epoch}
 let data,mode='list',editing,stage,sending=false,polling=false,serial=0,depart=false,dirty=false
 let filter={group:'',search:'',archived:false}
 const name=id=>state.members.find(m=>m.id===id)?.display||uiText("团队成员")
 const row=id=>data?.rows.find(r=>r.id===id)
 const scope=Array.isArray(task.audience)?uiText("任务指定成员可见"):uiText("全体团队成员可见")
 function announce(message){
  alert.textContent=message
  if(message){el.scrollTop=0;alert.focus()}
 }
 function switchTo(next,html){
  mode=next
  dirty=false
  body.hidden=false
  announce('')
  body.innerHTML=html
  el.scrollTop=0
 }
 function itemHTML(item){
  const {row:r,values,messages}=item,{model,permissions:p}=data
  const [first,...rest]=model.fields
  const chips=[...rest,...model.metrics].map(f=>'<span>'+h(f.label)+' · '+h(displayValue(f,values[f.id]))+'</span>').join('')
  const controls=availableActions(model,r,p).map(s=>btn('step',s.label,'line',r.id,s.id)).join('')+
   (p.edit&&!r.archived?btn('edit',uiText("编辑记录"),'quiet',r.id):'')+
   (p.manage?btn('archive',r.archived?uiText("恢复记录"):uiText("归档"),'quiet',r.id):'')
  return '<article class="saItem"><div><h3>'+h(values[first.id])+'</h3><div class="saFields">'+chips+'</div>'+
   messages.map(m=>'<p class="saNote">'+h(m)+'</p>').join('')+
   '<div class="saState">'+h(name(r.editor))+' · '+date(r.updated)+(' '+uiText("· 第")+' ')+h(r.rev)+(' '+uiText("版")+'</div></div>')+
   '<div class="bar">'+controls+'</div></article>'
 }
 function results(){
  const filtered=report(data.model,data.rows,filter)
  find('.saResults').innerHTML=('<div class="saTotals"><div><small>'+uiText("当前记录")+'</small><b>')+filtered.items.length+(' '+uiText("条")+'</b></div>')+
    filtered.totals.map(t=>'<div><small>'+h(t.label)+'</small><b>'+h(t.text)+'</b></div>').join('')+'</div>'+
    (filtered.items.map(itemHTML).join('')||hint(data.rows.length?uiText("当前筛选没有匹配的记录。"):uiText("尚未添加记录。")))+
    (data.permissions.propose&&!filter.archived&&filtered.items.length?btn('proposal',uiText("汇总到提案"),'line')+hint(uiText("把当前筛选结果追加到提案草稿，核对后再提交。")):'')
 }
 function list(){
  const {model,permissions:p}=data
  if(!model){
   if(!p.manage)return switchTo('list',('<h3>'+uiText("等待安装应用")+'</h3>')+hint(uiText("负责人或任务发起人可以在这里安装应用。安装后会自动显示。")))
   return settings()
  }
  const group=model.fields.find(f=>f.id===model.group)
  switchTo('list','<div class="saHead"><div><h3>'+h(model.title)+'</h3><span class="saState">'+scope+' · '+(p.edit?uiText("可编辑"):uiText("只读"))+(' '+uiText("· 版本")+' ')+model.version+'</span></div>'+
   '<div class="bar">'+(p.manage?btn('settings',uiText("应用设置"),'quiet'):'')+
    (p.edit?btn('new',uiText("新增记录"),'main'):'')+'</div></div>'+
   (model.description?hint(model.description):'')+
   ('<div class="saFilter"><input type="search" aria-label="'+uiText("搜索记录")+'" placeholder="'+uiText("搜索记录")+'" value="')+h(filter.search)+'" id="saSearch">'+
   (group?('<select aria-label="'+uiText("按"))+h(group.label)+(uiText("筛选")+'" id="saGroup"><option value="">'+uiText("全部"))+h(group.label)+'</option>'+group.options.map(v=>opt(v,filter.group)).join('')+'</select>':'')+
   ('<select aria-label="'+uiText("归档筛选")+'" id="saArchived"><option value="open">'+uiText("使用中")+'</option><option value="archived" ')+(filter.archived?'selected':'')+('>'+uiText("已归档")+'</option></select></div>')+
   '<div class="saResults"></div>')
  results()
 }
 function settings(){
  const {model}=data
  stage=null
  switchTo('settings','<div class="saHead"><h3>'+(model?uiText("应用设置"):uiText("在任务里共用一份数据"))+'</h3>'+(model?btn('back',uiText("返回记录"),'quiet'):'')+'</div>'+
   hint(uiText("一项任务一个应用。")+scope+uiText("，执笔人可以添加和修改记录。修改不会替换任务正文。"))+
   (!model?('<div class="saHint stack"><div><h3>'+uiText("采购核对")+'</h3>')+hint(uiText("登记品名和数量，按进度汇总金额。协作者送审，管理者核准。"))+'</div><div>'+btn('sample',uiText("预览采购核对"),'main')+'</div></div>':'')+
   area(uiText("描述需要的应用"),'saBrief','',2)+
   '<div>'+btn('generate',uiText("生成对话草稿"))+'</div>'+hint(uiText("把需求和格式交给自己的 Agent。回复后复制声明，再回到这里粘贴预览。不会附带团队记录。"))+
   area(uiText("应用声明"),'saSource',model?JSON.stringify(model,null,2):'',6)+
   '<div>'+btn('preview',uiText("预览声明"),model?'main':'line')+'</div>')
  find('#saBrief').maxLength=2300
  find('#saSource').maxLength=180000
 }
 function preview(text){
  const next=parseApp(text),old=data.model
  if(old&&!compatible(old,next))throw Error(uiText("升级需保留原标识、原字段和流程字段，提高版本号。新字段只能追加。"))
  stage={model:next,seq:data.seq,source:text}
  const steps=next.flow?.steps.map(s=>'<div>'+h(s.label)+' · '+h(s.from)+' → '+h(s.to)+' · '+(s.manager?uiText("仅管理者"):uiText("所有执笔人"))+'</div>').join('')||''
  switchTo('preview','<div class="saHead"><h3>'+h(next.title)+(' '+uiText("· 第")+' ')+next.version+(' '+uiText("版")+'</h3>')+btn('source',uiText("修改声明"),'quiet')+'</div>'+
   hint(next.description||uiText("请检查需要填写的数据和可用操作。"))+
   '<div class="saHint">'+hint((uiText("记录字段 ·")+' ')+next.fields.map(f=>f.label).join('、'))+
   (next.metrics.length?hint((uiText("计算指标 ·")+' ')+next.metrics.map(f=>f.label).join('、')):'')+steps+'</div>'+
   ('<details><summary>'+uiText("查看完整声明")+'</summary>')+area(uiText("完整声明"),'saJson',JSON.stringify(next,null,2),9)+'</details>'+
   hint(scope+uiText("。包括初始值和归档记录。仅运行表单、计算、提示和流程动作，不能访问设备或执行脚本。"))+
   (old?('<p class="saNote">'+uiText("已有")+' ')+data.rows.length+(' '+uiText("条记录。升级会保留输入，所有记录的流程状态将重置。")+'</p>'):'')+
   ('<label class="saCheck"><input type="checkbox" id="saConsent">'+uiText("已核对声明和共享范围")+'</label><div>')+btn('install',old?uiText("确认升级"):uiText("安装到任务"),'main')+'</div>')
  find('#saJson').readOnly=true
  find('[data-app=install]').disabled=true
  dirty=true
 }
 function editor(r){
  const {model}=data
  editing={id:r?.id||crypto.randomUUID(),rev:r?.rev??0,model,initial:r?.values}
  const input=f=>{
   const value=r?.values[f.id]??f.initial
   const attr=' data-col="'+h(f.id)+'" aria-label="'+h(f.label)+'"'
   if(f.type==='checkbox')return '<label class="saCheck"><input type="checkbox"'+attr+(value?' checked':'')+'>'+h(f.label)+'</label>'
   if(f.type==='select')return label(f.label,'<select'+attr+'>'+f.options.map(v=>opt(v,value)).join('')+'</select>')
   return label(f.label,'<input'+attr+' value="'+h(value)+'" '+(f.type==='number'?'type="number" step="any" min="'+f.min+'" max="'+f.max+'"':'maxlength="1000" autocomplete="off"')+'>')
  }
  switchTo('edit','<div class="saHead"><h3>'+(r?uiText("编辑记录"):uiText("新增记录"))+'</h3>'+btn('back',uiText("返回记录"),'quiet')+'</div>'+
   '<div class="saConflict" role="status"></div><div class="saCells">'+
   model.fields.filter(f=>f.id!==model.flow?.field).map(f=>'<div>'+input(f)+'</div>').join('')+'</div>'+
   '<div class="saFormula"></div>'+
   hint(scope+'。'+(model.flow?uiText("保存后流程回到「")+model.fields.find(f=>f.id===model.flow.field).initial+'」。':''))+
   '<div>'+btn('save',uiText("保存记录"),'main')+'</div>')
  formula()
  find('[data-col]').focus()
 }
 function fields(){
  const values={}
  for(const e of el.querySelectorAll('[data-col]')){
   values[e.dataset.col]=e.type==='checkbox'?e.checked:e.type==='number'?e.valueAsNumber:e.value
  }
  return values
 }
 function formula(){
  const model=editing.model,out=find('.saFormula')
  try{
   const {values,metrics,messages}=evaluate(model,fields())
   for(const f of el.querySelectorAll('[data-col]'))f.parentElement.parentElement.hidden=!Object.hasOwn(values,f.dataset.col)
   out.innerHTML=model.metrics.map(m=>'<p class="saStatus">'+h(m.label)+' · '+h(showMetric(m,metrics[m.id]))+'</p>').join('')+
    messages.map(m=>'<p class="saNote">'+h(m)+'</p>').join('')
  }catch(e){out.textContent=e.message}
 }
 function changedCells(values){
  if(!editing.initial||!independentCells(editing.model))return
  return Object.keys(values).filter(k=>values[k]!==editing.initial[k])
 }
 function checkEdit(){
  const r=row(editing.id)
  const changed=(r?.rev??0)!==editing.rev
  const cells=changed&&changedCells(fields())
  const stale=!data.permissions.edit||data.model.version!==editing.model.version||r?.archived||
    changed&&(!r||!cells||cells.some(k=>(r.cells?.[k]??r.rev)>editing.rev))
  if(changed&&!stale){
   for(const input of el.querySelectorAll('[data-col]')){
    const key=input.dataset.col
    if(cells.includes(key))continue
    if(input.type==='checkbox')input.checked=r.values[key]
    else input.value=r.values[key]
   }
   editing.initial=r.values;editing.rev=r.rev
   formula()
   find('.saConflict').textContent=uiText("已同步同伴修改的其他字段。你的输入已保留，请核对后保存。")
   find('[data-app=save]').disabled=false
   return
  }
  find('.saConflict').innerHTML=stale?uiText("记录或权限已变更。请先复制要保留的输入。")+(r&&!r.archived&&data.permissions.edit?btn('latest',uiText("读取最新记录"),'link'):''):''
  find('[data-app=save]').disabled=!!stale
 }
 function lost(){
  if(!el.open)return
  // Hide stale records immediately. A fresh open checks the new task epoch.
  data=null
  editing=stage=null
  switchTo('lost',('<h3>'+uiText("无法同步共享应用")+'</h3>')+hint(uiText("任务权限、版本或连接可能已变化。关闭后刷新团队，再试一次。")))
 }
 async function sync(force=false){
  const ticket=++serial
  let answer
  try{answer=await call('app',{task:task.id,seen:force?undefined:data?.seq})}
  catch(e){
   if(ticket!==serial||!el.open)return false
   if(e instanceof TypeError||e.message?.startsWith('无法连接协作中心')){
    if(!body.hidden)announce(uiText("连接中断。应用暂时隐藏，恢复后将重新检查权限。请勿关闭窗口。"))
    body.hidden=true
   }else lost()
   return false
  }
  if(ticket!==serial||!el.open)return false
  if(answer.epoch!==task.epoch||answer.base!==task.rev){lost();return false}
  if(body.hidden){body.hidden=false;announce('')}
  if(!answer.rows)return true
  const old=data
  if(answer.model)answer.model=parseApp(JSON.stringify(answer.model))
  data=answer
  if(force||!old){list();return true}
  if(mode==='edit'){checkEdit();return true}
  if(['settings','preview'].includes(mode)){
   if(mode==='preview'||old.model?.version!==data.model?.version){
    announce(uiText("应用或记录已变更。请关闭后重新检查。"))
    if(find('[data-app=install]'))find('[data-app=install]').disabled=true
   }
   return true
  }
  if(old.model?.version!==data.model?.version){filter={group:'',search:'',archived:false};list()}
  else if(data.model)results()
  return true
 }
 async function mutate(action,fields){
  await call(action,{...ref,version:data.model?.version,...fields})
  if(!el.open)return
  if(action==='appsave'||action==='appinstall')filter={group:'',search:'',archived:false}
  await sync(true)
 }
 const discard=()=>!dirty||confirm(uiText("未保存的输入会丢失，确定离开？"))
 async function handle(action,id,step){
  const r=row(id)
  const base=r?{row:r.id,rev:r.rev}:{}
  switch(action){
   case 'settings':return settings()
   case 'back':if(discard())list();return
   case 'generate':{
    const goal=find('#saBrief').value.trim()
    if(!goal)throw Error(uiText("请先描述需要的应用。"))
    if(find('#saSource').value.trim()&&!data.model&&!confirm(uiText("应用声明尚未安装。请先复制需要保存的内容，继续生成草稿？")))return
    depart=true;el.close();return makeSharedApp(appPrompt(goal))
   }
   case 'sample':return preview(JSON.stringify(sampleApp,null,2))
   case 'preview':return preview(find('#saSource').value)
   case 'source':{const source=stage.source;settings();find('#saSource').value=source;dirty=true;return}
   case 'install':
    if(!find('#saConsent').checked||stage.seq!==data.seq)throw Error(uiText("应用已更新，请先核对最新状态。"))
    return mutate('appinstall',{confirmed:true,seq:stage.seq,text:JSON.stringify(stage.model)})
   case 'new':return editor()
   case 'edit':return editor(r)
   case 'latest':return editor(row(editing.id))
   case 'save':{
    const values=recordValues(editing.model,fields())
    if(editing.model.flow)delete values[editing.model.flow.field]
    const changes=changedCells(values)
    if(changes&&!changes.length)return list()
    return mutate('appsave',{row:editing.id,rev:editing.rev,values,changes,version:editing.model.version})
   }
   case 'step':return mutate('appaction',{...base,step})
   case 'archive':return mutate('apparchive',{...base,archived:!r.archived})
   case 'proposal':{
    const seq=data.seq
    if(!await sync())return
    if(seq!==data.seq)throw Error(uiText("记录已更新，请核对后再汇总。"))
    if(!data.permissions.propose||filter.archived)return
    onDraft(summary(data.model,report(data.model,data.rows,filter)))
    depart=true;el.close();return
   }
  }
 }
 el.onclick=async e=>{
  const b=e.target.closest('[data-app]')
  if(!b||sending)return
  if(b.dataset.app==='close'){if(discard())el.close();return}
  ++serial
  sending=true
  body.inert=true
  announce('')
  try{await handle(b.dataset.app,b.dataset.row,b.dataset.step)}
  catch(error){
   if(el.open&&mode!=='lost'){
    await sync()
    if(mode!=='lost'&&!body.hidden)announce(error.message)
   }
  }finally{body.inert=false;sending=false}
 }
 el.oninput=e=>{
  if(e.target.id==='saSearch'){filter.search=e.target.value;results();return}
  if(mode==='edit'){dirty=true;formula();if(find('[data-app=save]').disabled)checkEdit()}
  if(mode==='settings')dirty=true
 }
 el.onchange=e=>{
  const f=e.target
  if(f.id==='saConsent')find('[data-app=install]').disabled=!f.checked||stage.seq!==data.seq
  if(f.id==='saGroup'){filter.group=f.value;results()}
  if(f.id==='saArchived'){filter.archived=f.value==='archived';results()}
 }
 el.oncancel=e=>{if(sending||!discard())e.preventDefault()}
 async function poll(){
  if(!el.open||polling||sending||mode==='lost'||document.hidden)return
  polling=true
  try{await sync()}catch{lost()}finally{polling=false}
 }
 const timer=setInterval(poll,1700)
 el.onclose=()=>{++serial;clearInterval(timer);el.remove();if(!depart)onChange().catch(()=>{})}
 document.body.append(el)
 el.showModal()
 void poll()
}
