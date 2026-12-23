import {tr as uiText} from './locale.js'
const esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const btn=(key,name,style='line',val='')=>'<button type="button" class="'+style+'" data-crew="'+key+'" data-k="'+esc(val)+'">'+esc(name)+'</button>'
const note=text=>'<p class="hint">'+esc(text)+'</p>'
const choice=(name,label,rows,pick)=>'<label class="field">'+label+'<select aria-label="'+label+'" name="'+name+'">'+
 rows.map(([id,text])=>'<option value="'+esc(id)+'" '+(String(id)===String(pick)?'selected':'')+'>'+esc(text)+'</option>').join('')+'</select></label>'
const check=(key,name,on=false)=>'<label class="crewCheck"><input type="checkbox" name="'+key+'" '+(on?'checked':'')+'>'+esc(name)+'</label>'
const options={general:uiText("综合"),research:uiText("调研"),writing:uiText("写作"),audit:uiText("复核"),code:uiText("代码")}
const first=()=>({planner:'external',reviewer:'external',width:2,limit:3,revise:false,verified:false,
 pool:[{name:uiText("资料员"),engine:'external',skills:['general','research']},
 {name:uiText("写作者"),engine:'external',skills:['writing','code']},
 {name:uiText("核验员"),engine:'external',skills:['audit','research']}]})
const list=(n,unit)=>Array.from({length:n},(_,i)=>[i+1,(i+1)+' '+unit])
const member=(j,key)=>key==='planner'?uiText("协调者"):key==='reviewer'?uiText("复核者"):j.crew.pool.find(p=>p.key===key)?.name||uiText("执行者")
export function crewLine(j,s){
 if(!j.crew)return ''
 const row=member(j,s.member)
 return (s.number?'第 '+s.number+' 项 · ':'')+row+
   (s.from?'（从'+member(j,s.from)+'改派）':'')+(s.needs?.length?' · 读取第 '+s.needs.join('、')+(' '+uiText("项")):'')
}
export function canSwitch(j,s){
 return j.crew&&!j.duty&&s.skill&&['error','waiting'].includes(s.status)&&j.crew.pool.some(p=>p.key!==s.member&&p.skills.includes(s.skill))
}
export function openCrew({call,engines,input,labels,launch,job,action,step,reload,keep}){
 const el=document.createElement('dialog')
 el.className='crew'
 const title={grants:uiText("组员凭据"),resume:uiText("恢复组队"),switch:uiText("改派工作")}[action]||uiText("自主组队")
 el.setAttribute('aria-label',title)
 el.innerHTML='<div class="modalhead"><b>'+title+'</b>'+btn('close',uiText("关闭"),'quiet')+'</div><div role="alert" class="red"></div><div class="crewBody stack"></div>'
 document.body.append(el)
 const find=s=>el.querySelector(s),get=k=>find('[name="'+k+'"]'),val=k=>get(k)?.value,flag=k=>get(k)?.checked
 const content=find('.crewBody'),alert=find('[role=alert]')
 const workers=engines.map(e=>[e.id,e.label])
 const select=(key,label,pick)=>choice(key,label,workers,pick)
 const approve=()=>check('approved',uiText("我已确认执行范围和次数"))
 const pair=(a,b)=>'<div class="crewPair">'+a+b+'</div>'
 let busy=false,tab=action||'settings',draft={...input},cfg=structuredClone(input?.crew||first())
 // A network selection is scoped to this open dialog and goal. Never store it in cfg or keep().
 let offers=null,chosen=null
 const initial=()=>{if(el.open)el.scrollTop=0}
 function network(){
   const slot=find('[data-network]')
   if(!slot)return
   const list=chosen?[chosen]:offers?.items||[]
   slot.innerHTML=('<div class="bar"><strong>'+uiText("信息网方法")+'</strong><span class="push"></span>')+
     (chosen?btn('clearNet',uiText("取消选用"),'link'):btn('findNet',uiText("查找信息网方法"),'link'))+'</div>'+
     (chosen?note(uiText("仅本次使用，查找后 10 分钟内启动。全体组员可读原文，最多另带一条本机方法。已发送的内容无法撤回。")):
       !offers?note(uiText("从项目中已保留的同伴方法里选一条。查找时会向中心核对版本和反馈，目标仅在本机匹配。")):
       !list.length?note(uiText("尚未找到相关方法。请在项目经验库中发现同伴方法、签收并审核。")):
       note(uiText("本机同来源两批通过，或至少两个其他账号报告通过。账号反馈未经独立核实。")+
         (offers.total>4?uiText("本次只核对了最相关的 4 条。"):'')))+
     list.map((item,i)=>{
       const {lesson:l}=item
       const basis=item.basis==='local'?uiText("本机两批通过"):item.others+' 个其他账号报告通过'
       return '<section class="crewInfo"><b>'+esc(l.problem)+'</b>'+
          note([item.author,item.fingerprint,item.eligible?basis:item.reason].filter(Boolean).join(' · '))+
          (item.eligible?note(l.method)+note('证据 · '+l.evidence)+note('适用范围 · '+l.limit)+
           (chosen?'<strong class="crewProgress">已选用 · 仅本次</strong>':btn('useNet',uiText("选用这条方法"),'line',i)):'')+'</section>'
     }).join('')
 }
 function setup(){
   tab='settings'
   content.innerHTML=('<label class="field">'+uiText("本次目标")+'<textarea aria-label="'+uiText("本次目标")+'" rows="3" maxlength="5000" name="goal" placeholder="'+uiText("例如，核实访谈记录，比较两种方案，再写一份建议。")+'">')+esc(draft.goal)+'</textarea></label>'+
    (labels.length?'<div>'+check('include',uiText("带入原对话选中的内容"),!!draft.include)+note(labels.join(' · '))+'</div>':'')+
    ('<div class="crewFlow"><b>'+uiText("拆分目标")+'</b><span>→</span><b>'+uiText("按能力分派")+'</b><span>→</span><b>'+uiText("复核交付")+'</b></div>')+
    pair(select('planner',uiText("协调者"),cfg.planner),select('reviewer',uiText("复核者"),cfg.reviewer))+
    ('<div><div class="bar"><strong>'+uiText("执行成员")+'</strong><span class="push"></span>')+(cfg.pool.length<6?btn('add',uiText("添加组员"),'link'):'')+'</div>'+
    note(uiText("只会派给具备对应能力的成员。可给每位外部组员签发单独的凭据。"))+
    cfg.pool.map((m,i)=>('<div class="crewPerson"><div class="crewGrid"><input aria-label="'+uiText("成员")+' ')+(i+1)+(' '+uiText("名称")+'" name="name')+i+'" maxlength="32" value="'+esc(m.name)+'">'+
     ('<select aria-label="'+uiText("成员")+' ')+(i+1)+(' '+uiText("执行者")+'" name="worker')+i+'">'+workers.map(([id,label])=>'<option value="'+esc(id)+'" '+(id===m.engine?'selected':'')+'>'+esc(label)+'</option>').join('')+'</select>'+
     (cfg.pool.length>1?btn('remove',uiText("移除"),'quiet red',i):'')+'</div><div class="crewSkills">'+Object.entries(options).map(([key,label])=>check(i+key,label,m.skills.includes(key))).join('')+'</div></div>').join('')+'</div>'+
    pair(choice('limit',uiText("最多拆分"),list(5,uiText("项")),cfg.limit),choice('width',uiText("同时执行"),list(3,uiText("项")),cfg.width))+
    '<div>'+check('revise',uiText("允许复核者退回一次"),cfg.revise)+check('verified',uiText("最多带入两条已复现的本机方法"),cfg.verified)+'</div>'+
    '<div class="stack" data-network aria-live="polite"></div>'+
    '<div class="crewInfo"><b id="crewLimit"></b>'+note(uiText("每一步都能读取目标和你勾选的背景。下游步骤只读指定的前序产物，复核方读取所有分工。模型可能计费。外部接单也可手动填入结果。"))+approve()+'</div>'+
    '<div class="bar">'+btn('preview',uiText("核对输入"))+'<span class="push"></span>'+btn('start',uiText("启动组队"),'main')+'</div>'
   network();reset();initial()
 }
 function reset(){
   const n=Number(val('limit'))+2+(flag('revise')?2:0)
   find('#crewLimit').textContent='本轮自动执行最多 '+n+' 步，含协调和复核'
   find('[data-crew=start]').disabled=!flag('approved')
 }
 function read(){
   draft.goal=val('goal')
   draft.include=!!flag('include')
   cfg={planner:val('planner'),reviewer:val('reviewer'),width:Number(val('width')),limit:Number(val('limit')),
    revise:flag('revise'),verified:flag('verified'),
    pool:cfg.pool.map((_,i)=>({name:val('name'+i),engine:val('worker'+i),skills:Object.keys(options).filter(k=>flag(i+k))}))}
 }
 function request(){
   const crew=chosen?{...cfg,network:{...chosen.selection,confirmed:true}}:cfg
   return {...(draft.include?draft:{}),goal:draft.goal,mode:'crew',crew,approved:flag('approved'),
     web:false,memory:draft.include&&draft.memory===true,history:false}
 }
 async function credentials(token){
   const c=job.crew
   const roster=[['planner',uiText("协调者"),c.planner],...c.pool.map(m=>[m.key,m.name,m.engine]),['reviewer',uiText("复核者"),c.reviewer]].filter(m=>m[2]==='external')
   const list=(await call('agent/list')).grants.filter(g=>g.job===job.id)
   content.innerHTML=note(uiText("只允许接收本次组队里指定成员的工作。凭据限同机可信客户端，过期、撤销或服务重启后失效。"))+
    (token?('<div class="crewInfo"><label class="field">'+uiText("本次接单凭据")+'<input type="password" aria-label="'+uiText("本次接单凭据")+'" name="token" spellcheck="false" autocomplete="off" readonly value="')+esc(token)+'"></label>'+
     '<div class="bar">'+btn('copy',uiText("复制凭据"))+note(uiText("只在此时可见，勿发到聊天。"))+'</div>'+note('本机地址 '+location.origin+'，通过 TANDEM_WORKER_ADDRESS 和 TANDEM_WORKER_TOKEN 接入。详见接单说明。')+'</div>':'')+
    (roster.length&&!['done','stopped'].includes(job.state)?pair(choice('who',uiText("外部组员"),roster,roster[0][0]),choice('minutes',uiText("有效时间"),[[15,uiText("15 分钟")],[60,uiText("1 小时")],[240,uiText("4 小时")],[480,uiText("8 小时")],[1440,uiText("24 小时")],[4320,uiText("72 小时")]],15))+
      ('<p class="red" role="status" data-long hidden>'+uiText("长时凭据泄露后，持有者可在有效期内代该组员领取和提交任务。请尽量缩短时限，用完立即撤销。")+'</p>')+btn('grant',uiText("生成凭据"),'main'):'')+
    list.map(g=>'<div class="bar"><span>'+esc(member(job,g.member))+' · '+new Date(g.expires).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})+(' '+uiText("到期")+'</span><span class="push"></span>')+btn('revoke',uiText("撤销"),'line red',g.id)+'</div>').join('')
   initial()
 }
 const current=job?.stages.find(s=>s.id===step)
 function control(){
   const switching=action==='switch'
   const pending=job.stages.filter(s=>s.attempt>0&&['error','stopped'].includes(s.status)).length
   content.innerHTML=(switching?'<b>'+esc(current.name)+'</b>'+choice('to',uiText("接手成员"),job.crew.pool.filter(p=>p.key!==current.member&&p.skills.includes(current.skill)).map(p=>[p.key,p.name+' · '+p.engine])):'')+
    note(switching?uiText("此前的回执将无法提交，已送达的内容不能收回。"):uiText("将保留已完成的结果，继续原授权范围内尚未完成的工作。"))+
    note('本次另计 '+(switching?1:pending)+' 个执行步骤，可能产生费用。剩余补充额度 '+(job.crew.width+1-job.crew.extra)+' 步。')+approve()+btn('apply',switching?uiText("确认改派"):uiText("确认恢复"),'main')
   find('[data-crew=apply]').disabled=true
 }
 function error(e){alert.textContent=e.message||uiText("操作失败");initial()}
 el.onchange=e=>{
   if(e.target.name==='minutes')find('[data-long]').hidden=Number(val('minutes'))<480
   if(tab==='settings'){
     if(e.target.name!=='approved')get('approved').checked=false
     reset()
   }else if(tab==='switch'||tab==='resume'){
     if(e.target.name!=='approved')get('approved').checked=false
     find('[data-crew=apply]').disabled=!flag('approved')
   }
 }
 el.oninput=e=>{
   if(tab==='settings'&&e.target.name==='goal'&&offers){offers=null;chosen=null;network()}
   if(tab==='settings'&&['text','textarea'].includes(e.target.type)){get('approved').checked=false;reset()}
 }
 el.onclick=async e=>{
   const button=e.target.closest('button[data-crew]')
   if(!button||busy)return
   const {crew:a,k}=button.dataset
   if(a==='close'){el.close();return}
   busy=true;alert.textContent='';content.inert=true
   try{
     if(tab==='settings')read()
     if(['findNet','useNet','clearNet'].includes(a)){
       get('approved').checked=false;reset()
       if(a==='findNet'){
         offers=null;chosen=null
         find('[data-network]').innerHTML=note(uiText("正在核对信息网来源与反馈…"))
         try{offers=await call('learning/networkCandidates',{query:draft.goal})}
         finally{network()}
       }else{
         chosen=a==='useNet'?offers.items[Number(k)]:null
         if(!chosen)offers=null
         network()
       }
     }else if(a==='add'||a==='remove'){
       if(a==='add')cfg.pool.push({name:'组员 '+(cfg.pool.length+1),engine:'external',skills:['general']})
       else cfg.pool.splice(Number(k),1)
       setup()
     }else if(a==='preview'){
       const r=await call('preview',request())
       tab='preview'
       content.innerHTML=note(uiText("所有组员可读的目标和背景如下。每一步另有分工说明和依赖产物。"))+'<pre>'+esc(r.text)+'</pre>'+btn('settings',uiText("返回设置"))
       initial()
     }else if(a==='settings')setup()
     else if(a==='start'){await launch(request());tab='started';el.close()}
     else if(a==='grant'){
       const who=val('who')
       const r=await call('agent/issue',{role:'crew',job:job.id,member:who,name:member(job,who),minutes:Number(val('minutes'))})
       await credentials(r.token)
     }else if(a==='copy'){await navigator.clipboard.writeText(val('token'));button.textContent=uiText("已复制")}
     else if(a==='revoke'){await call('agent/revoke',{id:k});await credentials()}
     else if(a==='apply'){
       await call(action==='switch'?'crew/reassign':'crew/resume',{job:job.id,step,attempt:current?.attempt,member:val('to'),approved:flag('approved')})
       el.close();await reload()
     }
   }catch(e){error(e)}finally{busy=false;content.inert=false}
 }
 el.oncancel=e=>{if(busy)e.preventDefault()}
 el.onclose=()=>{
   if(tab==='settings')read()
   if(tab==='settings'||tab==='preview')keep?.({...draft,crew:cfg})
   el.remove()
 }
 el.showModal()
 if(action==='grants')credentials().catch(error)
 else if(action)control()
 else setup()
}
