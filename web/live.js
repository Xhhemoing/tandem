import {tr as uiText} from './locale.js'
// A contiguous edit from each side can be composed when their spans do not
// overlap. Multiple separated edits on one side are treated conservatively
// as one span. Never pick a winner for simultaneous inserts or overlapping edits.
function edit(base,next){
 let start=0,tail=0
 while(start<base.length&&base[start]===next[start])start++
 while(tail<Math.min(base.length,next.length)-start&&base.at(-1-tail)===next.at(-1-tail))tail++
 return {start,end:base.length-tail,value:next.slice(start,next.length-tail)}
}
export function mergeDraft(base,local,remote){
 if(local===remote||remote===base)return {text:local,conflict:false}
 if(local===base)return {text:remote,conflict:false}
 const [a,b]=[edit(base,local),edit(base,remote)].sort((x,y)=>x.start-y.start)
 if(a.end<=b.start&&a.start!==b.start){
   const text=base.slice(0,a.start)+a.value+base.slice(a.end,b.start)+b.value+base.slice(b.end)
   if(text.length<=140000&&text.isWellFormed())return {text,conflict:false}
 }
 return {text:local,conflict:true}
}
function node(tag,cls,...contents){
 const el=document.createElement(tag)
 if(cls)el.className=cls
 el.append(...contents)
 return el
}
function button(name,fn,cls='line'){
 const el=node('button',cls,name)
 el.type='button';el.onclick=fn
 return el
}
function select(label,options,selected){
 const el=node('select')
 el.setAttribute('aria-label',label)
 for(const [value,text] of options)el.add(new Option(text,value))
 el.value=selected
 return el
}
function checkbox(label,checked){
 const el=node('input')
 el.type='checkbox';el.checked=checked;el.setAttribute('aria-label',label)
 return el
}
const hint=t=>node('p','hint',t)
const field=(title,el)=>node('label','field',title,el)
const bar=(...items)=>node('div','bar',...items)
const spacer=()=>node('span','push')
const kinds={'general':uiText("通用"),'research':uiText("研究"),'writing':uiText("写作"),'code':uiText("代码"),'audit':uiText("复核")}
const lf=text=>text.replace(/\r\n?/g,'\n')
function access({state,task,call},box,close,alert){
 const scope=select(uiText("任务可见范围"),[['all',uiText("全团队可见")],['limited',uiText("指定成员可见")]],task.audience===null?'all':'limited')
 const writers=select(uiText("共稿写入范围"),[['all',uiText("全部可见的编辑成员")],['limited',uiText("仅指定执笔人")]],task.writers===null?'all':'limited')
 const capability=select(uiText("任务所需能力"),Object.entries(kinds),task.capability)
 const enabled=checkbox(uiText("允许自动接单"),task.automation)
 const rows=state.members.map(m=>{
   const fixed=task.creator===m.id||m.role==='owner'
   const read=checkbox(m.display+(' '+uiText("可见")),fixed||task.audience===null||task.audience.includes(m.id))
   const write=checkbox(m.display+(' '+uiText("执笔")),fixed||task.writers===null||task.writers.includes(m.id))
   const review=checkbox(m.display+(' '+uiText("审阅")),fixed||task.reviewers.includes(m.id))
   const name=node('div','',node('b','',m.display),node('small','',[
     m.role==='owner'?uiText("负责人"):m.role==='viewer'?uiText("只读成员"):uiText("协作者"),
     task.creator===m.id?uiText("发起人"):'',task.assignee===m.id?uiText("执行人"):''
   ].filter(Boolean).join(' · ')))
   const row=node('div','tlRow',name,...[read,write,review].map(check=>node('label','tlTick',check)))
   function refresh(){
     read.disabled=fixed||scope.value==='all'
     if(read.disabled)read.checked=true
     write.disabled=fixed||m.role==='viewer'||!read.checked||writers.value==='all'
     if(write.disabled)write.checked=read.checked&&m.role!=='viewer'
     review.disabled=fixed||!read.checked
     if(!read.checked)review.checked=false
   }
   read.onchange=refresh
   return {m,fixed,read,write,review,row,refresh}
 })
 function refresh(){for(const row of rows)row.refresh()}
 scope.onchange=refresh;writers.onchange=refresh;refresh()
 const selected=key=>rows.filter(r=>r[key].checked&&!r.fixed).map(r=>r.m.id)
 const save=button(uiText("保存权限"),async()=>{
   const next={task:task.id,base:task.rev,epoch:task.epoch,
    audience:scope.value==='all'?null:selected('read'),
    reviewers:selected('review'),writers:writers.value==='all'?null:selected('write'),
    automation:enabled.checked,capability:capability.value}
   const action=rows.some(r=>r.m.id===task.assignee&&!r.write.checked)&&task.status!=='accepted'
   const broaden=rows.some(r=>r.read.checked&&task.audience!==null&&!task.audience.includes(r.m.id)&&!r.fixed)
   if((action||broaden)&&!confirm([action?uiText("执行人将被移出，任务会重新开放，待审提案会失效。"):'',
       broaden?uiText("新增读者将看到这项任务的所有历史、共稿和留言。"):'',uiText("确认修改权限？")].filter(Boolean).join('\n')))return
   save.disabled=true;alert('')
   try{await call('access',next);close()}catch(e){alert(e.message);save.disabled=false}
 },'main')
 box.append(node('div','tlPair',field(uiText("任务可见范围"),scope),field(uiText("共稿写入范围"),writers)),
   node('div','tlMatrix',node('div','tlRow tlHead',...[uiText("成员"),uiText("可见"),uiText("执笔"),uiText("审阅")].map(x=>node('span','',x))),...rows.map(r=>r.row)),
   hint(uiText("负责人和发起人保留管理权。执笔人可认领任务和修改共稿，只有执行人能提案。审阅人可以留言、采纳和退回，不能自审。")),
   bar(node('label','choices',enabled,uiText("允许自动接单")),capability),
   hint(uiText("可见范围涵盖历史、提案、共稿和留言。已被复制到别人本机的材料无法通过撤权收回。")),
   bar(spacer(),save))
}
export function openLive(options){
 const {view,task,state,call,onChange,onDraft}=options
 const managing=view==='access'
 const dialog=node('dialog','tLive'+(managing?' tlAccess':''))
 const title=managing?uiText("任务权限"):uiText("实时共稿")
 dialog.setAttribute('aria-label',title)
 const alertBox=node('p','red tlAlert')
 alertBox.setAttribute('role','alert')
 const box=node('div','stack tlContent')
 const alert=message=>{alertBox.textContent=message}
 let submitted=false,cleanup=()=>{},askClose=()=>true
 const close=()=>{if(dialog.open)dialog.close()}
 const requestClose=()=>{if(askClose())close()}
 const head=node('div','modalhead',node('b','',title),node('small','truncate',task.title),spacer(),button(uiText("关闭"),requestClose,'quiet'))
 dialog.append(head,alertBox,box)
 dialog.onkeydown=e=>e.stopPropagation()
 dialog.oncancel=e=>{e.preventDefault();requestClose()}
 dialog.onclose=()=>{
   cleanup()
   dialog.remove()
   if(!submitted)Promise.resolve(onChange?.()).catch(()=>{})
 }
 document.body.append(dialog);dialog.showModal()
 if(managing){
   access(options,box,close,alert)
   return dialog
 }

 const people=node('div','tlPeople')
 const status=node('span','tlStatus',uiText("正在连接…"))
 status.setAttribute('role','status')
 const writing=node('textarea','tlEditor')
 writing.setAttribute('aria-label',uiText("共享草稿"));writing.maxLength=140000;writing.readOnly=true
 const newer=node('div','tlNewer')
 const conflictView=node('div','tlConflict')
 const feedback=node('div','tlComments')
 const note=node('textarea','tlNote')
 note.setAttribute('aria-label',uiText("新增留言"));note.placeholder=uiText("给同伴留言…");note.maxLength=2000;note.rows=2
 const ref={task:task.id,base:task.rev,epoch:task.epoch}
 const name=id=>state.members.find(m=>m.id===id)?.display||uiText("团队成员")
 const memoKey=['tandem-live',state.room.id,task.id,state.me.id].join(':')
 let busy=false,composing=false,conflict=false,paused=false,timer,lastInput=0,latest
 function dirty(){return !!latest&&writing.value!==latest.text}
 function remember(){
   if(!latest||!latest.permissions.edit)return
   try{
     if(dirty())sessionStorage.setItem(memoKey,JSON.stringify({local:writing.value,before:latest.text,
       epoch:task.epoch,conflict}))
     else sessionStorage.removeItem(memoKey)
   }catch{}
 }
 const retry=button(uiText("重新连接"),()=>sync(true),'quiet')
 retry.hidden=true
 const manual=button(uiText("立即同步"),()=>sync(true),'line')
 const submit=button(uiText("带回提案"),()=>doAction(async()=>{
   await refresh()
   if(conflict||paused||dirty()||!latest?.permissions.propose||!writing.value.trim())throw Error(uiText("请先确认共稿已同步，正文不能为空。"))
   if(!dialog.open)return
   await onDraft(writing.value)
   submitted=true;close()
 }),'main')
 submit.hidden=true
 const send=button(uiText("发送留言"),()=>doAction(async()=>{
   if(!note.value.trim())throw Error(uiText("请先写下留言。"))
   const text=note.value
   await call('comment',{...ref,note:text,version:latest.version})
   if(note.value===text)note.value=''
   await refresh()
 }))
 const compose=node('div','tlCompose',note,bar(spacer(),send))
 compose.hidden=true
 const shared=Array.isArray(task.audience)?uiText("指定成员可见"):uiText("全团队可见")
 const footer=bar(node('small','',shared),spacer(),manual,submit)
 box.append(bar(status,spacer(),retry),people,
   node('div','tlColumns',node('div','stack tlWrite',newer,writing,conflictView,footer),
    node('div','stack tlDiscuss',node('h3','',uiText("讨论")),feedback,compose)))
 function controls(){
   const locked=busy||paused||!latest
   submit.disabled=locked||dirty()||conflict||!writing.value.trim()
   manual.disabled=locked||conflict
   send.disabled=locked||conflict||dirty()
   for(const b of feedback.querySelectorAll('button'))b.disabled=locked
 }
 function setText(next){
   if(writing.value===next)return
   const prev=writing.value,delta=edit(prev,next)
   const start=writing.selectionStart,end=writing.selectionEnd,top=writing.scrollTop
   writing.value=next
   const shift=n=>n<=delta.start?n:n>=delta.end?n+next.length-prev.length:delta.start+delta.value.length
   writing.setSelectionRange(shift(start),shift(end))
   writing.scrollTop=top
 }
 function resolveConflict(useRemote){
   if(useRemote)setText(latest.text)
   conflict=false;conflictView.replaceChildren()
   remember();controls();sync(true)
 }
 function renderConflict(){
   conflictView.replaceChildren()
   if(!conflict)return
   const current=node('textarea','tlTheirs')
   current.setAttribute('aria-label',uiText("同伴的最新稿"));current.readOnly=true;current.value=latest.text
   conflictView.append(node('strong','',uiText("同一处有不同修改")),hint(uiText("上方保留你的编辑。对照下方团队稿修改上文，确认后再同步。")),
    current,bar(button(uiText("改用团队稿"),()=>resolveConflict(true)),button(uiText("同步我的合稿"),()=>resolveConflict(false),'main')))
 }
 function renderNotes(){
   const items=[...latest.comments].reverse().map(c=>{
     const who=bar(node('b','',name(c.author)),node('small','',(uiText("草稿")+' ')+c.version))
     if(c.author===state.me.id||latest.permissions.manage||task.assignee===state.me.id){
       who.append(spacer(),button(c.resolved?uiText("重开"):uiText("解决"),()=>doAction(async()=>{
         await call('resolve',{...ref,comment:c.id,resolved:!c.resolved});await refresh()
       }),'link'))
     }
     return node('div','tlComment'+(c.resolved?' tlDone':''),who,node('p','',c.note))
   })
   feedback.replaceChildren(...(items.length?items:[hint(uiText("还没有留言。"))]))
 }
 function renderStatus(){
   if(paused)return
   if(conflict){status.textContent=uiText("请处理冲突");return}
   if(!latest)return
   status.textContent=dirty()?uiText("修改待同步"):(uiText("已同步 · 草稿")+' ')+latest.version+' · '+name(latest.author)
 }
 function pause(){
   paused=true;clearTimeout(timer);remember();writing.readOnly=true;controls()
   status.textContent=uiText("任务有更新")
   alert(uiText("任务版本、权限或分派状态已改变。已暂停同步，请保留你的修改，关闭后重新打开。"))
 }
 async function refresh(){
   const r=await call('live',{task:task.id,seen:latest?.seq,editing:Date.now()-lastInput<3000})
   if(!dialog.open||composing)return
   retry.hidden=true
   if(r.epoch!==task.epoch||r.rev!==task.rev){pause();return}
   const online=r.people.filter(p=>p.id!==state.me.id).map(p=>name(p.id)+(p.editing?(' '+uiText("正在输入")):''))
   people.textContent=online.length?(uiText("同时在线 ·")+' ')+online.join('、'):uiText("当前仅你在线")
   if(r.text!==undefined){
     r.text=lf(r.text)
     let before=latest?.text??r.text,local=latest?writing.value:r.text
     if(!latest&&r.permissions.edit){
       try{
         const saved=JSON.parse(sessionStorage.getItem(memoKey))
         if(typeof saved?.local==='string'&&typeof saved.before==='string'){
           before=saved.before;local=saved.local;conflict=saved.conflict||saved.epoch!==r.epoch
         }
       }catch{}
     }
     const merged=conflict?{text:local,conflict:true}:mergeDraft(before,local,r.text)
     latest=r;conflict=merged.conflict&&local!==r.text;setText(merged.text)
     writing.readOnly=!r.permissions.edit
     submit.hidden=!r.permissions.propose
     compose.hidden=!r.permissions.comment
     renderNotes();renderConflict();remember()
     newer.replaceChildren()
     if(r.base!==r.rev){
       newer.append(hint((uiText("共稿基于第")+' ')+r.base+(' '+uiText("版。第")+' ')+r.rev+(' '+uiText("版已采纳，尚未替换此处的独立编辑。"))))
       if(r.permissions.edit)newer.append(button(uiText("载入最新定稿"),()=>{
         if(confirm(uiText("将使用最新定稿替换本次共稿，其他成员也会看到。继续？"))){
           setText(lf(task.body));resolveConflict(false)
         }
       },'link'))
     }
   }
   renderStatus()
 }
 async function doAction(f){
   if(busy||paused||!dialog.open||composing)return
   busy=true;alert('');controls()
   try{await f();retry.hidden=true}
   catch(e){
     if(/当前项目没有|没有执行此操作|身份无效|身份发生变化|已被移除/.test(e.message)){close();return}
     if(/任务已变更/.test(e.message)){
       try{await refresh();if(conflict||paused||dirty())return}catch{}
     }
     retry.hidden=false;alert(e.message||uiText("连接失败，请重试。"))
   }finally{busy=false;controls()}
 }
 function sync(explicit=false){
   if(composing||paused||!dialog.open)return
   return doAction(async()=>{
     if(!latest||conflict||!dirty()||(!explicit&&Date.now()-lastInput<340)){await refresh();return}
     const text=writing.value
     status.textContent=uiText("正在同步…")
     const written=await call('draft',{...ref,version:latest.version,text})
     if(!dialog.open)return
     // Keep keystrokes made while the write was in flight.
     latest={...latest,version:written.version,text}
     remember()
     await refresh()
   })
 }
 function changed(){
   lastInput=Date.now()
   remember();renderStatus();controls()
   clearTimeout(timer)
   if(!composing&&!conflict)timer=setTimeout(()=>sync(),380)
 }
 writing.oninput=changed
 writing.oncompositionstart=()=>{composing=true}
 writing.oncompositionend=()=>{composing=false;changed()}
 askClose=()=>!dirty()||confirm(uiText("有未同步的编辑。请先复制要保留的改动，确定关闭？"))
 const poll=setInterval(()=>{if(!document.hidden)sync()},1200)
 const onVisible=()=>{if(!document.hidden)sync()}
 document.addEventListener('visibilitychange',onVisible)
 cleanup=()=>{
   clearInterval(poll);clearTimeout(timer);remember()
   document.removeEventListener('visibilitychange',onVisible)
   call('leave',{task:task.id}).catch(()=>{})
 }
 controls();sync()
 return dialog
}
