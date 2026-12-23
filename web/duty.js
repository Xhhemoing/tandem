import {tr as uiText} from './locale.js'
const escape=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const btn=(action,title,style='line',value='')=>'<button data-duty="'+action+'" data-key="'+escape(value)+'" class="'+style+'">'+escape(title)+'</button>'
const field=(name,body)=>'<label class="field">'+escape(name)+body+'</label>'
const note=text=>'<p class="hint">'+escape(text)+'</p>'
const checkbox=(key,name,on=false,value='1')=>'<label class="dutyCheck"><input type="checkbox" name="'+key+'" value="'+escape(value)+'" '+(on?'checked':'')+'>'+escape(name)+'</label>'
const options=(key,label,rows,selected)=>field(label,'<select aria-label="'+label+'" name="'+key+'">'+rows.map(([id,text])=>'<option value="'+escape(id)+'" '+(selected===id?'selected':'')+'>'+escape(text)+'</option>').join('')+'</select>')
const caps=[['general',uiText("通用")],['research',uiText("调研")],['writing',uiText("写作")],['code',uiText("代码")],['audit',uiText("复核")]]
const slots=[['primary','直接执行 / 独立方案 A'],['peer',uiText("独立方案 B")],['judge',uiText("最终复核")]]
const expiry=[['15',uiText("15 分钟")],['30',uiText("30 分钟")],['60',uiText("1 小时")],['240',uiText("4 小时")],['480',uiText("8 小时")]]
const grantExpiry=[...expiry,['1440',uiText("24 小时")],['4320',uiText("72 小时")]]
const time=t=>new Date(t).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})
const delivered={working:uiText("执行中"),paused:uiText("已暂停"),failed:uiText("未完成"),proposed:uiText("已提交"),draft:uiText("个人草稿"),unconfirmed:uiText("需核实")}
export function openDuty({call,state,selection,engines,onChange,openJob}){
 const el=document.createElement('dialog')
 el.className='duty'
 el.setAttribute('aria-label',uiText("Agent 值班"))
 el.innerHTML=('<div class="modalhead"><b>'+uiText("Agent 值班")+'</b>')+btn('close',uiText("关闭"),'quiet')+'</div><div class="bar dutyNav"></div><div role="alert" class="red"></div><div class="dutyContent stack"></div>'
 const find=s=>el.querySelector(s),val=k=>find('[name="'+k+'"]')?.value,flag=k=>find('[name="'+k+'"]')?.checked,
   values=k=>Array.from(el.querySelectorAll('[name="'+k+'"]:checked'),n=>n.value)
 const body=find('.dutyContent'),banner=find('[role=alert]')
 let tab='auto',busy=false,people=state.members,me=state.me,opening=false
 const workers=engines.map(e=>[e.id,e.label])
 const skills=(name,selected)=>'<div class="dutyGrid">'+caps.map(([id,name2])=>checkbox(name,name2,selected.includes(id),id)).join('')+'</div>'
 const control=(id,label)=>options(id,label,workers,'external')
 function config(){
   return ('<div><h3>'+uiText("让我的 Agent 接手任务")+'</h3>')+note(uiText("只处理发布时允许自动接单的任务。默认仅处理你发起且已分派给自己的任务。"))+'</div>'+
    '<div class="dutyPair">'+options('mode',uiText("执行方式"),[['team',uiText("双路作答，再复核")],['solo',uiText("直接执行")],['crew',uiText("自主组队")]],'team')+control('engine',uiText("执行者"))+'</div>'+
    '<div class="dutyPair" id="otherRoles">'+control('peer',uiText("第二路"))+control('judge',uiText("复核人"))+'</div>'+
    ('<div><h3>'+uiText("接单范围")+'</h3>')+skills('capabilities',me.capabilities?.length?me.capabilities:['general'])+'</div>'+
    ('<details><summary>'+uiText("可信发起人")+'</summary><div class="dutyGrid">')+people.filter(m=>m.role!=='viewer').map(m=>checkbox('creators',m.display+(m.id===me.id?uiText("（我）"):''),m.id===me.id,m.id)).join('')+'</div></details>'+
    '<div>'+checkbox('open',uiText("也认领开放任务"))+checkbox('deliver',uiText("完成后自动提交提案"))+checkbox('learn',uiText("参考本项目已审核的本机方法"))+'</div>'+
    '<div class="dutyPair">'+options('minutes',uiText("持续时间"),expiry,'60')+options('limit',uiText("任务上限"),[1,2,3,5,10,20].map(n=>[String(n),n+(' '+uiText("项"))]),'1')+'</div>'+
    '<div class="dutyPolicy"><strong id="limitHint"></strong><p class="hint" id="costHint"></p>'+note(uiText("每次只接一项。可见正文、上次退回稿及选中的方法将交给执行者，可能产生费用。项目记忆和私人会话不会附带。停服后须重新授权。"))+
    checkbox('approve',uiText("我已核对授权范围与调用上限"))+'</div>'+btn('start',uiText("开始值班"),'main')
 }
 function updateLimits(){
   const crew=val('mode')==='crew',team=val('mode')!=='solo'
   for(const [k,name] of [['engine',crew?uiText("协调者"):uiText("执行者")],['peer',crew?uiText("各执行组员"):uiText("第二路")]]){
     const control=find('[name="'+k+'"]')
     control.parentNode.firstChild.nodeValue=name
     control.setAttribute('aria-label',name)
   }
   find('#otherRoles').hidden=!team
   find('#limitHint').textContent=(uiText("本次最多")+' ')+(Number(val('limit'))*(crew?7:team?3:1))+(' '+uiText("个执行步骤 ·")+' ')+(flag('deliver')?uiText("完成后提交，等待人工采纳"):uiText("仅留在个人草稿"))
   find('#costHint').textContent=crew?uiText("每单拆成最多三项，并行两项，可退回一次。启用经验时只用已复现的本机方法。外部组员需要到本单会话签发凭据。"):
     (team?['engine','peer','judge']:['engine']).some(k=>val(k)==='external')?uiText("外部接单须使用本项目的接单凭据。未接入外部客户端时，请在个人会话手动填入回复。"):uiText("将调用选中的模型。只授权你信任的任务来源。")
   find('[data-duty=start]').disabled=!flag('approve')
 }
 async function screen(token){
   find('.dutyNav').innerHTML=[['auto',uiText("自动接单")],['skills',uiText("能力名片")],['keys',uiText("接单凭据")]].map(([k,n])=>btn('tab',n,k===tab?'tag':'quiet',k)).join('')
   if(tab==='skills'){
     body.innerHTML=('<h3>'+uiText("我能处理的工作")+'</h3>')+note(uiText("只向团队展示你勾选的能力。分派时可以按匹配能力和任务数量推荐人选。保存名片不会开启自动接单。"))+skills('advertise',me.capabilities||[])+btn('save',uiText("更新能力"),'main')
   }else if(tab==='keys'){
     const {grants}=await call('agent/list')
     body.innerHTML=('<div><h3>'+uiText("给外部 Agent 授权")+'</h3>')+note(uiText("允许读取所选步骤的完整提示和材料并交回结果。项目范围也包含个人对话中交给外部的同类步骤。到期、撤销或重启后失效。"))+'</div>'+
       (token?'<div class="stack dutyPolicy">'+field(uiText("本次接单凭据"),'<input spellcheck="false" type="password" autocomplete="off" readonly id="grant" value="'+escape(token)+'">')+
       '<div class="bar">'+btn('copy',uiText("复制凭据"))+note(uiText("只显示这一次。请勿发到对话。"))+'</div>'+note(uiText("在同机客户端设置 TANDEM_WORKER_TOKEN 和 TANDEM_WORKER_ADDRESS（")+location.origin+uiText("），运行 node bridge.mjs --stdio。"))+'</div>':'')+
       field(uiText("Agent 名称"),('<input name="name" placeholder="'+uiText("例如  复核助手")+'" maxlength="48" autocomplete="off">'))+
       options('scope',uiText("任务范围"),[...state.tasks.map(t=>[t.id,t.title]),['',uiText("本项目全部同类步骤")]],selection||state.tasks[0]?.id||'')+
       '<div class="dutyPair">'+options('role',uiText("允许步骤"),slots,'primary')+options('minutes',uiText("凭据有效期"),grantExpiry,'60')+'</div>'+
       note(uiText("跨日凭据建议只授权给单项任务。结束后可提前撤销。"))+btn('issue',uiText("生成凭据"),'main')+
       grants.map(g=>'<div class="row"><span>'+escape(g.name)+'<br><small>'+escape(g.role==='crew'?uiText("自主组队 · 指定成员"):(g.task?state.tasks.find(t=>t.id===g.task)?.title||uiText("指定任务"):uiText("整个项目"))+' · '+slots.find(s=>s[0]===g.role)?.[1])+' · '+time(g.expires)+(' '+uiText("到期")+'</small></span><span class="push"></span>')+btn('revoke',uiText("撤销"),'quiet red',g.id)+'</div>').join('')
   }else{
     const p=await call('duty/status')
     body.innerHTML=(p.active?('<div class="dutyPolicy"><h3>'+uiText("值班中 ·")+' ')+p.used+' / '+p.limit+(' '+uiText("项")+'</h3><p>')+escape(p.message)+'</p>'+note((uiText("至")+' ')+time(p.expires)+' · '+(p.deliver?uiText("完成后提交提案"):uiText("只生成个人草稿")))+'</div><div class="bar">'+btn('check',uiText("立即同步"))+btn('stop',uiText("停止值班"),'line red')+'</div>':
       (p.message?note(p.message):'')+config())+
       (p.history.length?('<div class="dutyHistory"><h3>'+uiText("最近接单")+'</h3>')+p.history.map(j=>btn('job',(delivered[j.delivery]||uiText("已记录"))+' · '+j.title.slice(0,45)+(j.methods?' · '+j.methods+(' '+uiText("条经验")):''),'listitem',j.id)).join('')+'</div>':'')
     if(!p.active)updateLimits()
   }
   el.scrollTop=0
 }
 async function run(fn){
   if(busy)return
   banner.textContent='';busy=true
   body.inert=true
   try{await fn()}catch(e){banner.textContent=e.message;el.scrollTop=0}
   finally{busy=false;body.inert=false}
 }
 el.onchange=e=>{
   if(!find('#limitHint'))return
   if(e.target.name!=='approve')find('[name=approve]').checked=false
   updateLimits()
 }
 el.onclick=e=>{
   const b=e.target.closest('button[data-duty]')
   if(!b)return
   const {duty:a,key}=b.dataset
   if(a==='close'){el.close();return}
   run(async()=>{
     if(a==='tab')tab=key
     if(a==='start')await call('duty/start',{mode:val('mode'),engine:val('engine'),peer:val('peer'),judge:val('judge'),
       minutes:Number(val('minutes')),limit:Number(val('limit')),capabilities:values('capabilities'),creators:values('creators'),
       open:flag('open'),deliver:flag('deliver'),approved:flag('approve'),useLocal:flag('learn')})
     if(a==='stop'||a==='check')await call('duty/'+a)
     if(a==='save'){
       await call('team/profile',{capabilities:values('advertise')})
       const data=await call('team/state');me=data.me;people=data.members;tab='auto'
     }
     if(a==='issue'){
       const grant=await call('agent/issue',{name:val('name'),role:val('role'),task:val('scope'),minutes:Number(val('minutes'))})
       return screen(grant.token)
     }
     if(a==='copy'){await navigator.clipboard.writeText(find('#grant').value);b.textContent=uiText("已复制");return}
     if(a==='revoke')await call('agent/revoke',{id:key})
     if(a==='job'){opening=true;el.close();return openJob(key)}
     await screen()
   })
 }
 el.onclose=()=>{el.remove();if(!opening)onChange().catch(()=>{})}
 document.body.append(el);el.showModal();run(()=>screen())
}
