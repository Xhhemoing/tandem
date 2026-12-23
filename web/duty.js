const escape=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const btn=(action,title,style='line',value='')=>'<button data-duty="'+action+'" data-key="'+escape(value)+'" class="'+style+'">'+escape(title)+'</button>'
const field=(name,body)=>'<label class="field">'+escape(name)+body+'</label>'
const note=text=>'<p class="hint">'+escape(text)+'</p>'
const checkbox=(key,name,on=false,value='1')=>'<label class="dutyCheck"><input type="checkbox" name="'+key+'" value="'+escape(value)+'" '+(on?'checked':'')+'>'+escape(name)+'</label>'
const options=(key,label,rows,selected)=>field(label,'<select aria-label="'+label+'" name="'+key+'">'+rows.map(([id,text])=>'<option value="'+escape(id)+'" '+(selected===id?'selected':'')+'>'+escape(text)+'</option>').join('')+'</select>')
const caps=[['general','通用'],['research','调研'],['writing','写作'],['code','代码'],['audit','复核']]
const slots=[['primary','直接执行 / 独立方案 A'],['peer','独立方案 B'],['judge','最终复核']]
const expiry=[['15','15 分钟'],['30','30 分钟'],['60','1 小时'],['240','4 小时'],['480','8 小时']]
const time=t=>new Date(t).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})
const delivered={working:'执行中',paused:'已暂停',failed:'未完成',proposed:'已提交',draft:'个人草稿',unconfirmed:'需核实'}
export function openDuty({call,state,selection,engines,onChange,openJob}){
 const el=document.createElement('dialog')
 el.className='duty'
 el.setAttribute('aria-label','Agent 值班')
 el.innerHTML='<div class="modalhead"><b>Agent 值班</b>'+btn('close','关闭','quiet')+'</div><div class="bar dutyNav"></div><div role="alert" class="red"></div><div class="dutyContent stack"></div>'
 const find=s=>el.querySelector(s),val=k=>find('[name="'+k+'"]')?.value,flag=k=>find('[name="'+k+'"]')?.checked,
   values=k=>Array.from(el.querySelectorAll('[name="'+k+'"]:checked'),n=>n.value)
 const body=find('.dutyContent'),banner=find('[role=alert]')
 let tab='auto',busy=false,people=state.members,me=state.me,opening=false
 const workers=engines.map(e=>[e.id,e.label])
 const skills=(name,selected)=>'<div class="dutyGrid">'+caps.map(([id,name2])=>checkbox(name,name2,selected.includes(id),id)).join('')+'</div>'
 const control=(id,label)=>options(id,label,workers,'external')
 function config(){
   return '<div><h3>让我的 Agent 接手任务</h3>'+note('只处理发布时允许自动接单的任务。默认仅处理你发起且已分派给自己的任务。')+'</div>'+
    '<div class="dutyPair">'+options('mode','执行方式',[['team','双路作答，再复核'],['solo','直接执行'],['crew','自主组队']],'team')+control('engine','执行者')+'</div>'+
    '<div class="dutyPair" id="otherRoles">'+control('peer','第二路')+control('judge','复核人')+'</div>'+
    '<div><h3>接单范围</h3>'+skills('capabilities',me.capabilities?.length?me.capabilities:['general'])+'</div>'+
    '<details><summary>可信发起人</summary><div class="dutyGrid">'+people.filter(m=>m.role!=='viewer').map(m=>checkbox('creators',m.display+(m.id===me.id?'（我）':''),m.id===me.id,m.id)).join('')+'</div></details>'+
    '<div>'+checkbox('open','也认领开放任务')+checkbox('deliver','完成后自动提交提案')+checkbox('learn','参考本项目已审核的本机方法')+'</div>'+
    '<div class="dutyPair">'+options('minutes','持续时间',expiry,'60')+options('limit','任务上限',[1,2,3,5,10,20].map(n=>[String(n),n+' 项']),'1')+'</div>'+
    '<div class="dutyPolicy"><strong id="limitHint"></strong><p class="hint" id="costHint"></p>'+note('每次只接一项。可见正文、上次退回稿及选中的方法将交给执行者，可能产生费用。项目记忆和私人会话不会附带。停服后须重新授权。')+
    checkbox('approve','我已核对授权范围与调用上限')+'</div>'+btn('start','开始值班','main')
 }
 function updateLimits(){
   const crew=val('mode')==='crew',team=val('mode')!=='solo'
   for(const [k,name] of [['engine',crew?'协调者':'执行者'],['peer',crew?'各执行组员':'第二路']]){
     const control=find('[name="'+k+'"]')
     control.parentNode.firstChild.nodeValue=name
     control.setAttribute('aria-label',name)
   }
   find('#otherRoles').hidden=!team
   find('#limitHint').textContent='本次最多 '+(Number(val('limit'))*(crew?7:team?3:1))+' 个执行步骤 · '+(flag('deliver')?'完成后提交，等待人工采纳':'仅留在个人草稿')
   find('#costHint').textContent=crew?'每单拆成最多三项，并行两项，可退回一次。启用经验时只用已复现的本机方法。外部组员需要到本单会话签发凭据。':
     (team?['engine','peer','judge']:['engine']).some(k=>val(k)==='external')?'外部接单须使用本项目的接单凭据。未接入外部客户端时，请在个人会话手动填入回复。':'将调用选中的模型。只授权你信任的任务来源。'
   find('[data-duty=start]').disabled=!flag('approve')
 }
 async function screen(token){
   find('.dutyNav').innerHTML=[['auto','自动接单'],['skills','能力名片'],['keys','接单凭据']].map(([k,n])=>btn('tab',n,k===tab?'tag':'quiet',k)).join('')
   if(tab==='skills'){
     body.innerHTML='<h3>我能处理的工作</h3>'+note('只向团队展示你勾选的能力。分派时可以按匹配能力和任务数量推荐人选。保存名片不会开启自动接单。')+skills('advertise',me.capabilities||[])+btn('save','更新能力','main')
   }else if(tab==='keys'){
     const {grants}=await call('agent/list')
     body.innerHTML='<div><h3>给外部 Agent 授权</h3>'+note('允许读取所选步骤的完整提示和材料并交回结果。项目范围也包含个人对话中交给外部的同类步骤。到期、撤销或重启后失效。')+'</div>'+
       (token?'<div class="stack dutyPolicy">'+field('本次接单凭据','<input spellcheck="false" type="password" autocomplete="off" readonly id="grant" value="'+escape(token)+'">')+
       '<div class="bar">'+btn('copy','复制凭据')+note('只显示这一次。请勿发到对话。')+'</div>'+note('在同机客户端设置 TANDEM_WORKER_TOKEN 和 TANDEM_WORKER_ADDRESS（'+location.origin+'），运行 node bridge.mjs --stdio。')+'</div>':'')+
       field('Agent 名称','<input name="name" placeholder="例如  复核助手" maxlength="48" autocomplete="off">')+
       options('scope','任务范围',[...state.tasks.map(t=>[t.id,t.title]),['','本项目全部同类步骤']],selection||state.tasks[0]?.id||'')+
       '<div class="dutyPair">'+options('role','允许步骤',slots,'primary')+options('minutes','凭据有效期',expiry,'60')+'</div>'+btn('issue','生成凭据','main')+
       grants.map(g=>'<div class="row"><span>'+escape(g.name)+'<br><small>'+escape(g.role==='crew'?'自主组队 · 指定成员':(g.task?state.tasks.find(t=>t.id===g.task)?.title||'指定任务':'整个项目')+' · '+slots.find(s=>s[0]===g.role)?.[1])+' · '+time(g.expires)+' 到期</small></span><span class="push"></span>'+btn('revoke','撤销','quiet red',g.id)+'</div>').join('')
   }else{
     const p=await call('duty/status')
     body.innerHTML=(p.active?'<div class="dutyPolicy"><h3>值班中 · '+p.used+' / '+p.limit+' 项</h3><p>'+escape(p.message)+'</p>'+note('至 '+time(p.expires)+' · '+(p.deliver?'完成后提交提案':'只生成个人草稿'))+'</div><div class="bar">'+btn('check','立即同步')+btn('stop','停止值班','line red')+'</div>':
       (p.message?note(p.message):'')+config())+
       (p.history.length?'<div class="dutyHistory"><h3>最近接单</h3>'+p.history.map(j=>btn('job',(delivered[j.delivery]||'已记录')+' · '+j.title.slice(0,45)+(j.methods?' · '+j.methods+' 条经验':''),'listitem',j.id)).join('')+'</div>':'')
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
     if(a==='copy'){await navigator.clipboard.writeText(find('#grant').value);b.textContent='已复制';return}
     if(a==='revoke')await call('agent/revoke',{id:key})
     if(a==='job'){opening=true;el.close();return openJob(key)}
     await screen()
   })
 }
 el.onclose=()=>{el.remove();if(!opening)onChange().catch(()=>{})}
 document.body.append(el);el.showModal();run(()=>screen())
}
