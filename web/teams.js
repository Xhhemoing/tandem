import {tr as uiText,english} from './locale.js'
import {diffLines} from './workspace.js'
const roles={owner:uiText("负责人"),editor:uiText("协作者"),viewer:uiText("只读成员")}
const status={open:uiText("待认领"),claimed:uiText("进行中"),review:uiText("待采纳"),accepted:uiText("已采纳")}
const specialties={general:uiText("通用"),research:uiText("调研"),writing:uiText("写作"),code:uiText("代码"),audit:uiText("复核")}
const actions={create:uiText("创建了团队"),join:uiText("加入了团队"),invite:uiText("生成了邀请"),revoke:uiText("移除了成员"),task:uiText("发布"),claim:uiText("认领"),assign:uiText("分派"),propose:uiText("提交了提案"),accept:uiText("采纳了提案"),reject:uiText("退回了提案")}
Object.assign(actions,{access:uiText("更新了权限"),profile:uiText("更新了能力"),comment:uiText("发表了留言"),resolve:uiText("处理了留言"),draft:uiText("更新了共稿")})
Object.assign(actions,{appinstall:'配置了共享应用',appsave:'保存了应用记录',appaction:'更新了应用状态',apparchive:'调整了应用归档'})
const byId=id=>document.getElementById(id)
const value=id=>byId(id)?.value||''
const esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const icon=name=>'<svg aria-hidden="true"><use href="#'+name+'"/></svg>'
const label=(name,html)=>'<label class="field">'+name+html+'</label>'
const input=(name,id,text='',max=160,ph='')=>label(name,'<input id="'+id+'" maxlength="'+max+'" placeholder="'+esc(ph)+'" value="'+esc(text)+'" autocomplete="off">')
const area=(name,id,text='',max=140000,rows=9)=>label(name,'<textarea aria-label="'+esc(name)+'" id="'+id+'" maxlength="'+max+'" rows="'+rows+'">'+esc(text)+'</textarea>')
const btn=(key,name,css='line',symbol='',id='')=>'<button type="button" class="'+css+'" data-team="'+key+'" data-val="'+esc(id)+'">'+(symbol?icon(symbol):'')+name+'</button>'
const hint=text=>'<p class="hint">'+esc(text)+'</p>'
const main=(k,label,symbol)=>btn(k,label,'main',symbol)
const date=v=>new Date(v).toLocaleString(english?'en':'zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})
const compare=(before,after)=>'<div class="lines">'+diffLines(before,after).map(([type,v])=>'<div class="'+type+'">'+(type==='add'?'+ ':type==='del'?'− ':'  ')+esc(v)+'</div>').join('')+'</div>'
const listIcon=(key,name,symbol)=>'<button type="button" class="icon" title="'+name+'" aria-label="'+name+'" data-team="'+key+'">'+icon(symbol)+'</button>'

export function teamWorkspace({api,project,openAIN,openLearning,openT3,toChat,openDoc,openSample,notify,saveDraft,scratch,teamGlance,getEngines,openJob,composeRecall,makeSharedApp}) {
 const root=byId('board'),nav=byId('teamNav'),personal=document.querySelector('main')
 let pid='',state,selection='',view='',source,filter='all',invite,locked=false,ticket=0,info,version=0,proposed,notice=''
 const request=(key,data={})=>api('team/'+key,{...data,project:pid})
 const current=()=>state?.tasks.find(t=>t.id===selection)
 const member=id=>state.members.find(m=>m.id===id)?.display||(id?uiText("已离开的成员"):uiText("暂未分派"))
 const manage=t=>t.permissions?.manage??(state.me.role==='owner'||t.creator===state.me.id)
 const mine=t=>t.status==='review'?(t.permissions?.review??manage(t)):t.status==='claimed'&&t.assignee===state.me.id
 const write=t=>t.permissions?.propose??(t.status==='claimed'&&t.assignee===state.me.id)
 const key=()=>['share',pid,state?.room.id,current()?.id,current()?.rev,current()?.epoch].join(':')
 const linked=()=>state?.origins.find(r=>r.task===selection)
 const back=()=>btn('back',uiText("返回项目"),'quiet','back')
 const visible=()=>!root.hidden
 const name=()=>state?.room?.name||uiText("团队工作台")
 const setBadge=()=>{
   const n=state?.tasks.filter(mine).length
   byId('teamPending').textContent=n?(uiText("待办")+' ')+n:''
 }
 function show(yes){
   root.hidden=!yes;personal.hidden=yes
   nav.setAttribute('aria-current',yes?'page':'false')
   document.body.classList.remove('wide','open')
   if(pid)scratch('team:'+pid,yes?{id:selection}:null)
 }
 function leave(){
   if(!visible())return
   ticket++;show(false);root.innerHTML='';state=null;invite=null;source=null;proposed=null;view=''
 }
 function error(e){
   const box=byId('teamError')
   if(box){box.textContent=e.message||uiText("操作未完成");box.focus()}
   else notify(e.message)
 }
 function select(id){
   selection=id||''
   if(visible())scratch('team:'+pid,{id:selection})
 }
 async function update({silent=false,preferred=selection}={}){
   const n=++ticket
   const data=await request('state')
   if(n!==ticket||!visible())return false
   if(silent&&JSON.stringify(data)===JSON.stringify(state))return false
   if(silent&&(locked||view!=='board'||document.querySelector('dialog[open]')||root.contains(document.activeElement)&&document.activeElement.matches('select,input,textarea')))return false
   state=data;setBadge()
   select(state.tasks.find(t=>t.id===preferred)?.id||state.tasks.find(mine)?.id||state.tasks[0]?.id)
   return true
 }
 async function enter({share,reply,id}={}){
   saveDraft()
   if(pid!==project().id){filter='all';selection='';state=null}
   pid=project().id
   const saved=scratch('team:'+pid)
   source=share;proposed=undefined;invite=undefined;notice=''
   selection=reply?.ref.task||id||saved?.id||selection
   show(true)
   root.innerHTML='<div class="teamWait">正在打开团队工作台…</div>'
   const n=++ticket
   try{
     info=await request('info')
     if(n!==ticket)return
     if(!info.connected){state=null;view='create';setBadge()}
     else{
       if(!await update())return
       view=source?'new':'board'
       if(reply){
         const t=current()
         if(reply.ref.room!==state.room.id||t?.id!==reply.ref.task||t.rev!==reply.ref.base||
          reply.ref.epoch!==undefined&&t.epoch!==reply.ref.epoch||!write(t)){
           notice=uiText("这份回复所对应的任务已更新或转交。请核对最新版，个人原答仍保留在会话中。")
         }else{proposed=reply.text;view='write'}
       }
     }
     render()
   }catch(e){if(visible()){view='offline';render();error(e)}}
 }
 function setup(){
   const join=view==='join'
   return `<div class="teamIntro">
   <div class="introMark">${icon('people')}</div>
   <h1>${uiText("和团队一起工作")}</h1>
   <p class="teamLead">${uiText("把任务分给同伴，各自用熟悉的 Agent 完成，再一起核对改动。")}</p>
   <div class="teamToggle">${btn('create',uiText("创建新团队"),join?'':'chosen')}${btn('join',uiText("加入已有团队"),join?'chosen':'')}</div>
   <div class="stack">${input(uiText("我的称呼"),'teamDisplay','',40,uiText("成员看到的名字"))}
   ${join?input(uiText("中心地址"),'teamUrl','',512,'https://…')+input(uiText("邀请码"),'teamCode','',160,uiText("一次有效，向负责人索取")):
     input(uiText("团队名称"),'teamName',project().name,64)+
     ('<details class="hostChoice"><summary>'+uiText("使用独立协作中心")+'</summary><div class="stack">')+input(uiText("中心地址"),'teamUrl','',512,'https://…')+label(uiText("创建密钥"),'<input type="password" id="teamAdmin" autocomplete="off">')+hint(uiText("由中心管理员提供，仅建组时使用。"))+'</div></details>'}
   ${hint(join?uiText("加入后，可查看获授权的任务。本机对话、材料和记忆仍然私有。"):uiText("默认只在本机协作。跨设备请在创建时填写独立中心的 HTTPS 地址。"))}
   ${main('connect',join?uiText("加入团队"):uiText("创建团队"),'next')}</div>
   ${!join&&!source?'<div class="sampleLink">'+btn('sample',uiText("先用示例团队试一次"),'link','layout')+('<small>'+uiText("单独创建本机项目")+'</small></div>'):''}
   </div>`
 }
 function pick(selected='',task){
   const allowed=m=>m.role!=='viewer'&&(!task||m.role==='owner'||task.creator===m.id||
      (!task.audience||task.audience.includes(m.id))&&(!task.writers||task.writers.includes(m.id)))
   return label(uiText("执行人"),('<select aria-label="'+uiText("执行人")+'" id="teamAssignee"><option value="">'+uiText("开放认领")+'</option>')+state.members.filter(allowed).map(m=>'<option value="'+esc(m.id)+'" '+(m.id===selected?'selected':'')+'>'+esc(m.display)+(m.id===state.me.id?uiText("（我）"):'')+(m.capabilities?.length?' · '+m.capabilities.map(v=>specialties[v]).filter(Boolean).join(' / '):'')+'</option>').join('')+'</select>')
 }
 function assignment(prior){
   const users=state.members.filter(m=>m.id!==state.me.id&&m.role!=='owner')
   return `<div class="dutyPair">${pick(prior?.assignee)}
     ${label(uiText("需要的能力"),('<select aria-label="'+uiText("需要的能力")+'" id="taskType">')+Object.entries(specialties).map(([id,name])=>'<option value="'+id+'" '+(prior?.capability===id?'selected':'')+'>'+name+'</option>').join('')+'</select>')}</div>
     <div id="suitable"></div>
     <div class="bar taskOptions"><label><input type="checkbox" id="narrow" ${Array.isArray(prior?.audience)?'checked':''}>${uiText("仅指定成员可见")}</label>
     <label><input type="checkbox" id="allowDuty">${uiText("允许自动接单")}</label></div>
     <div class="selectAudience" hidden>${hint('负责人、发起人和选定的执行人始终可见。以下成员可额外查看任务和全部历史。')}
      ${users.map(m=>'<label><input type="checkbox" name="audience" value="'+esc(m.id)+'" '+(prior?.audience?.includes(m.id)?'checked':'')+'>'+esc(m.display)+'</label>').join('')}</div>
     <div class="taskPolicy" hidden>${hint(uiText("授权的执行人可把任务交给自己的模型或外部 Agent，结果先进入提案，须人工采纳。"))}</div>`
 }
 function options(draft=false){
   if(!byId('narrow'))return {}
   const audience=byId('narrow').checked?[...new Set([draft?'':value('teamAssignee'),...Array.from(root.querySelectorAll('[name=audience]:checked'),e=>e.value)].filter(Boolean))]:null
   return {audience,automation:!draft&&byId('allowDuty').checked,capability:value('taskType')}
 }
 function suggestions(){
   const box=byId('suitable')
   if(!box)return
   const {audience,capability}=options()
   const count=m=>state.tasks.filter(t=>t.assignee===m.id&&t.status==='claimed').length
   const list=state.members.filter(m=>m.role!=='viewer'&&m.capabilities?.includes(capability)&&
     (!audience||m.role==='owner'||m.id===state.me.id||audience.includes(m.id))).sort((a,b)=>count(a)-count(b))
   box.innerHTML=list.length?hint('按可见任务负载推荐')+list.slice(0,4).map(m=>btn('suggest',esc(m.display)+' · '+count(m)+' 项进行中','link','',m.id)).join(''):''
   root.querySelector('.selectAudience').hidden=!audience
   root.querySelector('.taskPolicy').hidden=!byId('allowDuty').checked
 }
 function members(){
   const owner=state.me.role==='owner'
   return `<div class="teamForm">${back()}<h2>${uiText("团队成员")}</h2>
   ${state.members.map(m=>`<div class="teamPerson"><span class="teamAvatar">${esc(Array.from(m.display)[0])}</span><strong>${esc(m.display)}</strong><small>${roles[m.role]}${m.id===state.me.id?' · 我':''}</small><span class="push"></span>${owner&&m.id!==state.me.id?btn('revoke',uiText("移除"),'quiet red','',m.id):''}</div>`).join('')}
   ${owner?`<h3>${uiText("邀请同伴")}</h3><div class="bar"><select aria-label="${uiText("邀请权限")}" id="teamRole"><option value="editor">${uiText("协作者")}</option><option value="viewer">${uiText("只读成员")}</option></select>${main('invite',uiText("生成邀请码"))}</div>
   ${hint(uiText("每个邀请码限用一次，24 小时内有效。成员能查看团队公开任务和获得授权的任务。"))}
   ${invite?`<div class="stack">${label(uiText("中心地址"),'<input readonly id="centerValue" value="'+esc(invite.url)+'">')}${label(uiText("邀请码"),'<input readonly id="codeValue" value="'+esc(invite.code)+'">')}<div class="bar">${btn('copy',uiText("复制邀请"),'line','copy')}<small>${uiText("有效期至")} ${date(invite.expires)}</small></div></div>`:''}`:''}
   ${hint(state.local?uiText("中心运行在本机，邀请适用于同一台机器上的另一个并肩项目或实例。其他设备请使用独立中心。"):(uiText("当前中心")+' ')+state.url)}
   <h3>${uiText("最近动态")}</h3>${state.events.slice(0,20).map(ev=>'<div class="teamEvent"><span>'+esc(member(ev.actor))+' '+esc(actions[ev.action])+' '+esc(state.tasks.find(t=>t.id===ev.task)?.title||'')+'</span><small>'+date(ev.at)+'</small></div>').join('')}
   </div>`
 }
 function form(){
   if(view==='members')return members()
   const t=current(),newTask=view==='new'
   const prior=newTask?(source?null:scratch('new-task:'+pid)):scratch(key())
   const text=newTask?(source?.text??prior?.text??''):(proposed??prior?.text??t.body)
   return `<div class="teamForm">${back()}<h2>${newTask?uiText("发布团队任务"):'修订 · '+esc(t.title)}</h2>
   <div class="stack">
   ${newTask?input(uiText("任务名称"),'teamTitle',source?.title||prior?.title||'',160,uiText("要交付什么？"))+(state.room.protocol===2?assignment(prior):pick(prior?.assignee)):hint('基于第 '+t.rev+' 版。提交后，负责人、发起人或指定审阅人可以采纳。')}
   ${area(newTask?uiText("共享正文"):uiText("修订后全文"),'teamText',text)}
   ${newTask?'':area(uiText("修改说明"),'teamNote',prior?.note||'',4000,3)}
   ${hint('共享范围内的成员能阅读正文与历史，请检查私密信息。'+(newTask&&source?'采纳后可手动写回关联文稿。':''))}
   <div class="bar">${newTask?'':btn('preview',uiText("预览差异"),'line','layout')}<span class="push"></span>${main('submit',newTask?uiText("发布任务"):uiText("提交提案"),'send')}</div>
   <div id="diffPreview"></div></div></div>`
 }
 function tasks(){
   const list=state.tasks.filter(t=>filter==='all'||(filter==='mine'?mine(t):t.status==='open'))
   const n=state.tasks.filter(mine).length
   return `<section class="teamList" aria-label="${uiText("团队任务")}"><div class="teamCounter"><h2>${uiText("团队任务")}</h2>${state.me.role==='viewer'?'':main('new',uiText("新建任务"),'plus')}</div>
   <div class="teamFilter">${[['all',uiText("全部")],['mine',(uiText("我的待办")+' ')+n],['open',uiText("待认领")]].map(([k,label])=>btn('filter',label,k===filter?'chosen':'','',k)).join('')}</div>
   <div class="teamRows">${list.map(t=>`<button data-team="choose" data-val="${esc(t.id)}" aria-pressed="${selection===t.id}" class="teamRow"><span class="taskDot t-${esc(t.status)}"></span><span><strong>${esc(t.title)}</strong><small>${status[t.status]} · ${esc(member(t.assignee))}${t.hasApp?' · 共享应用':''}</small></span>${mine(t)?icon('next'):''}</button>`).join('')||hint(filter==='all'?'团队里还没有任务。':'当前筛选下没有任务。')}</div></section>`
 }
 function detail(){
   const t=current()
   if(!t)return `<div class="noTasks">${icon('file')}<h2>${state.tasks.length?uiText("选择任务查看详情"):uiText("准备好一起工作了")}</h2>${hint(state.me.role==='viewer'?'成员发布任务后，可以在这里查看。':'新建任务，或从对话中的文稿发起协作。')}<div class="bar">${state.me.role==='owner'?btn('members',uiText("邀请同伴"),'line','people'):''}${btn('chat',uiText("回到对话"),'quiet','chat')}</div></div>`
   const pending=t.proposals.find(p=>p.status==='pending')
   const versions=t.versions
   const rev=versions.find(v=>v.rev===version)||versions.at(-1)
   const currentRev=rev.rev===t.rev
   const canReview=(t.permissions?.review??manage(t))&&pending
   const history=t.proposals.filter(p=>p!==pending)
   const ret=history.at(-1)
   return `<article class="teamPaper">
   <div class="bar"><span class="teamStatus t-${esc(t.status)}">${status[t.status]}</span><small>${english?'Created by ':''}${esc(member(t.creator))} ${english?'·':uiText("发起 ·")} ${date(t.updated)}</small>
    ${currentRev&&manage(t)&&state.room.guest?'<span class="push"></span>'+btn('guest',t.guestReplies?(uiText("评审反馈 ·")+' ')+Number(t.guestReplies):uiText("邀请评审"),'line') : ''}</div>
   <h1>${esc(t.title)}</h1>
   ${state.room.protocol===2?'<div class="bar teamAccess">'+btn('live',uiText("实时共稿"),'link','compose')+btn('app',uiText("共享应用"),'link','layout')+(manage(t)?btn('access',uiText("权限"),'quiet','sliders'):'')+hint((Array.isArray(t.audience)?uiText("指定成员可见"):uiText("团队可见"))+(t.automation?' · 允许自动接单':'')+' · '+(specialties[t.capability]||uiText("通用")))+'</div>':''}
   <div class="teamOwner"><span class="teamAvatar">${esc(Array.from(member(t.assignee))[0])}</span><span>${esc(member(t.assignee))}</span>
   ${manage(t)&&!pending?btn('assign',uiText("分派"),'link'):''}<span class="push"></span>
   <select id="teamVersion" aria-label="${uiText("查看版本")}">${[...versions].reverse().map(v=>'<option value="'+v.rev+'" '+(rev.rev===v.rev?'selected':'')+'>'+(english?'Version '+v.rev:'第 '+v.rev+' 版')+'</option>').join('')}</select></div>
   ${currentRev&&pending?`<div class="proposal"><h3>${english?'Proposed by ':''}${esc(member(pending.author))}${english?'':' 的提案'}</h3><p>${esc(pending.note)}</p>
   ${compare(t.body,pending.text)}
   ${canReview?'<div class="bar">'+main('accept',uiText("采纳提案"),'check')+btn('reject',uiText("退回修改"))+'</div>':hint(english?'Awaiting approval.':'等待发起人或负责人采纳。')}</div><details><summary>${uiText("查看原文")}</summary><div class="teamBody">${esc(t.body)}</div></details>`:
     '<div class="teamBody">'+esc(rev.text)+'</div>'}
   ${ret?.reason&&ret.status==='rejected'&&!pending&&currentRev?('<blockquote>'+uiText("退回意见 ·")+' ')+esc(ret.reason)+'</blockquote>':''}
   ${currentRev?`<div class="bar taskActions">
    ${(t.permissions?.claim??(t.status==='open'&&state.me.role!=='viewer'))?main('claim',uiText("认领任务"),'check'):''}
    ${write(t)?main('write',ret?.status==='rejected'?uiText("继续修改"):uiText("撰写提案"),'compose')+btn('agent','交给我的 Agent','line','chat')+btn('t3',uiText("交给 T3"),'line','next'):''}
    ${t.status==='accepted'&&linked()?main('applyCheck',uiText("写回原文稿"),'return'):''}
    ${btn('attach',uiText("保存到材料"),'quiet','book')}${btn('localLearn',uiText("项目经验"),'quiet','branch')}${btn('ain',t.status==='accepted'?uiText("提炼到信息网"):uiText("查找经验"),'quiet','network')}</div>`:
     '<div class="bar">'+btn('latest',uiText("回到最新版"))+'</div>'}
   ${history.length?('<details class="proposalHistory"><summary>'+uiText("提案历史 ·")+' ')+history.length+'</summary>'+[...history].reverse().map(p=>'<details><summary>'+esc(member(p.author))+' · '+({accepted:uiText("已采纳"),stale:uiText("已失效"),rejected:uiText("已退回")})[p.status]+'</summary><p>'+esc(p.note)+'</p><div class="teamBody">'+esc(p.text)+'</div></details>').join('')+'</details>':''}
   </article>`
 }
 async function dutyBadge(){
   const b=root.querySelector('[data-team=duty]')
   if(!b)return
   try{
     const p=await api('duty/status',{project:pid})
     b.classList.toggle('onDuty',p.active)
     b.querySelector('span').textContent=p.active?(uiText("值班中")+' ')+p.used+'/'+p.limit:uiText("Agent 值班")
     b.title=p.active?p.message+' · 点击管理或停止值班':uiText("Agent 值班")
   }catch{b.title='未能确认值班状态'}
 }
 function render(){
   const y=byId('teamDetail')?.scrollTop||0
   const board=view==='board'
   const content=view==='offline'?('<div class="teamForm"><h2>'+uiText("暂时无法连接团队")+'</h2><div class="bar">')+btn('retry',uiText("重试"))+btn('chat',uiText("打开本机对话"))+'</div></div>':
     !state?setup():board?'<div class="teamSplit '+(selection?'taskOpen':'')+'">'+tasks()+'<section id="teamDetail">'+detail()+'</section></div>':form()
   root.innerHTML=`<header><div class="showrail"><button data-act="menu" class="icon" aria-label="${uiText("打开侧栏")}">${icon('side')}</button></div>
   ${board&&selection?btn('list',uiText("任务"),'quiet mobileOnly','back'):''}
   <strong class="truncate">${esc(name())}</strong><span class="push"></span>
   ${board?listIcon('refresh',uiText("刷新团队"),'sync')+(state.room.protocol===2&&state.me.role!=='viewer'?('<button class="quiet" data-team="duty" aria-label="'+uiText("Agent 值班")+'" title="'+uiText("Agent 值班")+'">')+icon('team')+('<span class="deskOnly">'+uiText("Agent 值班")+'</span></button>'):'')+btn('members',uiText("团队成员"),'quiet','people'):''}
   ${listIcon('chat',uiText("返回对话"),'cross')}</header>
   <div id="teamError" tabindex="-1" role="alert"></div>
   ${notice?'<div class="teamNotice">'+esc(notice)+'</div>':''}
   ${content}`
   if(byId('teamDetail'))byId('teamDetail').scrollTop=y
   if(board)void dutyBadge()
   suggestions()
 }
 function remember(){
   if(view==='write')scratch(key(),{text:value('teamText'),note:value('teamNote')})
   if(view==='new'&&!source)scratch('new-task:'+pid,{text:value('teamText'),title:value('teamTitle'),assignee:value('teamAssignee'),...options(true)})
 }
 async function act(a,id){
   const t=current(),ref=t?{task:t.id,base:t.rev,epoch:t.epoch}:{}
   notice=''
   const pending=t?.proposals.find(x=>x.status==='pending')
   switch(a){
    case 'guest':{
      const {openGuest}=await import('./guest-panel.js')
      const projectId=pid
      const same=()=>visible()&&projectId===pid&&t===current()
      return openGuest({task:t,local:state.local||/^http:/.test(state.url),
       call:(action,data)=>api('team/'+action,{...data,project:projectId}),
       refresh:async()=>{try{if(same()&&await update())render()}catch(e){error(e)}},
       reject:t.permissions?.review&&pending?note=>{
         if(!same())return
         const box=root.querySelector('.proposal .bar')
         box.innerHTML=area(uiText("退回意见"),'rejectNote',note,4000,3)+main('reject',uiText("确认退回"))+btn('latest',uiText("取消"),'quiet')
         byId('rejectNote').focus()
       }:undefined})
    }
    case 'app':{
      if(!state.room.apps)throw Error('当前项目中心不支持共享应用，请先升级中心和客户端。')
      const {openApp}=await import('./shared-app.js')
      const room=state.room.id,projectId=pid
      return openApp({task:t,state,makeSharedApp,call:(action,b)=>api('team/'+action,{project:projectId,...b}),
       onChange:async()=>{
         if(!visible()||state?.room.id!==room)return
         try{if(await update())render()}catch(e){error(e)}
       },
       onDraft:text=>{
         if(projectId!==pid||t!==current()||!write(t))throw Error('请重新核对当前任务。')
         const prior=scratch(key())?.text
         const combined=(prior??t.body)+'\n\n'+text
         if(combined.length>140000)throw Error('提案过长，请缩小筛选范围。')
         proposed=combined;view='write';render();remember()
       }})
    }
    case 'duty':{
      const {openDuty}=await import('./duty.js')
      const project=pid
      return openDuty({state,selection,engines:getEngines(),call:(route,b)=>api(route,{...b,project}),openJob,
       onChange:async()=>{if(visible()&&pid===project&&await update())render()}})
    }
    case 'localLearn':return openLearning(undefined,write(t)?t:null)
    case 'suggest':byId('teamAssignee').value=id;suggestions();remember();return
    case 'access':case 'live':{
     const {openLive}=await import('./live.js')
     const room=state.room.id
     return openLive({call:request,state,task:t,view:a,onChange:async()=>{
       if(!visible()||state?.room.id!==room)return
       try{if(await update())render()}catch(e){error(e)}
     },onDraft:text=>{proposed=text;view='write';render();remember()}})
    }
    case 'create':case 'join':{
     const display=value('teamDisplay')
     view=a;render();byId('teamDisplay').value=display;return
    }
    case 'connect':{
     const join=view==='join'
     await request(join?'join':'create',{display:value('teamDisplay').trim(),url:value('teamUrl').trim(),...(join?{code:value('teamCode').trim()}:{name:value('teamName'),admin:value('teamAdmin')})})
     return enter({share:source})
    }
    case 'retry':return enter()
    case 'sample':return openSample()
    case 'chat':leave();teamGlance();composeRecall();return
    case 'members':invite=null;view='members';break
    case 'invite':invite=await request('invite',{role:value('teamRole')});break
    case 'copy':{
     try{await navigator.clipboard.writeText('并肩 · '+name()+'\n中心地址 '+invite.url+'\n邀请码 '+invite.code);notify(uiText("已复制邀请"))}
     catch{byId('codeValue').select();notify('请复制邀请码和中心地址。')}
     return
    }
    case 'revoke':
     if(!confirm((uiText("移除")+' ')+member(id)+' 的访问权限？已保存到对方本机的副本会保留。'))return
     await request('revoke',{member:id});await update();break
    case 'filter':filter=id;break
    case 'list':select('');break
    case 'choose':select(id);version=0;break
    case 'back':case 'refresh':case 'latest':
     source=null;proposed=null;version=0;view='board';await update();break
    case 'new':await update();view='new';source=null;break
    case 'write':view='write';proposed=scratch(key())?.text??(t.proposals.at(-1)?.status==='rejected'?t.proposals.at(-1).text:t.body);break
    case 'preview':byId('diffPreview').innerHTML=compare(t.body,value('teamText'));byId('diffPreview').scrollIntoView();return
    case 'submit':{
      const isNew=view==='new',draftKey=isNew?'new-task:'+pid:key()
      const result=isNew?await request('task',{title:value('teamTitle'),body:value('teamText'),assignee:value('teamAssignee'),source:source?.source,...options()}):
        await request('propose',{...ref,text:value('teamText'),note:value('teamNote')})
      if(!isNew||!source)scratch(draftKey,null)
      source=null;proposed=null;view='board';filter='all';version=0
      select(isNew?result.id:t.id)
      render()
      await update()
      break
    }
    case 'assign':{
     const box=root.querySelector('.teamOwner')
     box.innerHTML=pick(t.status==='accepted'?'':t.assignee,t)+main('doAssign',uiText("确认分派"))+btn('latest',uiText("取消"),'quiet')
     byId('teamAssignee').focus();return
    }
    case 'reject':
      if(state.room.protocol===2&&!byId('rejectNote')){
        const box=root.querySelector('.proposal .bar')
        box.innerHTML=area(uiText("退回意见"),'rejectNote','',4000,3)+main('reject',uiText("确认退回"))+btn('latest',uiText("取消"),'quiet')
        byId('rejectNote').focus();return
      }
    case 'claim':case 'doAssign':case 'accept':
      await request(a==='doAssign'?'assign':a,{...ref,assignee:value('teamAssignee'),proposal:pending?.id,reason:byId('rejectNote')?.value})
      if(a==='accept')composeRecall()
      await update();break
    case 'agent':case 'attach':{
      const {id:doc}=await request('attach',ref)
      if(a==='agent'){leave();await toChat(doc,t.title)}
      else notify('已保存到本机项目材料。')
      return
    }
    case 't3':return openT3({title:t.title,text:t.body,ref:[pid,state.room.id,t.id,t.rev,t.epoch].filter(v=>v!=null).join('/'),onResult:text=>{
      proposed=text;view='write';render();remember()
    }})
    case 'ain':return openAIN({title:t.title,text:t.status==='accepted'?t.body:'',task:write(t)?t:null})
    case 'applyCheck':{
      const origin=linked()
      const {document:doc}=await api('document',{project:pid,job:origin.job})
      byId('teamDetail').innerHTML='<article class="teamPaper">'+back()+('<h2>'+uiText("写回本机文稿")+'</h2>')+hint('以下是完整替换的差异。原文保留在版本记录里。')+
      compare(doc.versions.at(-1).text,t.body)+(doc.rev===origin.rev?main('apply',uiText("确认写入新版")):hint('本机原文已改动，请另存为材料。'))+'</article>'
      view='apply';return
    }
    case 'apply':{
      const result=await request('apply',ref)
      leave();return openDoc(result.job)
    }
    default:return
   }
   render()
   if(['choose','submit','list'].includes(a)&&byId('teamDetail'))byId('teamDetail').scrollTop=0
 }
 root.addEventListener('input',remember)
 root.addEventListener('change',e=>{
   if(view==='new'){suggestions();remember()}
   if(e.target.id==='teamVersion'){version=Number(e.target.value);render()}
 })
 root.addEventListener('click',async e=>{
    const button=e.target.closest('[data-team]')
    if(!button||locked)return
    byId('teamError').textContent=''
    locked=true;button.disabled=true
    try{await act(button.dataset.team,button.dataset.val)}
    catch(e){error(e)}
    finally{locked=false;button.disabled=false}
 })
 setInterval(async()=>{
   if(document.hidden||!visible()||view!=='board'||locked||byId('teamAssignee')||byId('rejectNote')||document.querySelector('dialog[open]'))return
   try{if(await update({silent:true}))render();else void dutyBadge()}catch(e){if(visible()&&view==='board'){state=null;view='offline';render();error(e)}}
 },6500)
 return {enter,leave,visible}
}
