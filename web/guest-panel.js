const statuses={closed:'访问已撤回',expired:'已过期',changed:'任务已变更',answered:'已反馈',opened:'已打开',sent:'待打开'}
const decisions={ok:'可以采用',revise:'建议修改',unclear:'还需确认'}
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const time=t=>new Date(t).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})
export function openGuest({task,local,call,refresh,reject}){
 const d=document.createElement('dialog')
 d.setAttribute('aria-label','访客评审')
 d.className='guestPanel'
 const proposal=task.proposals.find(r=>r.status==='pending')
 const ref={task:task.id,base:task.rev,epoch:task.epoch,proposal:proposal?.id||''}
 const $=s=>d.querySelector(s)
 d.innerHTML=`<div class="modalhead"><b>访客评审</b><button class="quiet" data-g="close">关闭</button></div>
 <p class="red" role="alert"></p>
 <div class="stack">
 <p class="hint">${local?'本机团队的链接只能在本机其他浏览器使用，服务退出后失效。跨设备请在独立 HTTPS 团队中心建组。':'请将链接私下发给一人。对方用浏览器打开即可，无需安装并肩。'}</p>
 <section id="guestReady" hidden><label class="field">评审链接<input readonly autocomplete="off"></label>
 <div class="bar"><button data-g="copy" class="main">复制链接</button><button data-g="new" class="line">再邀请一人</button></div>
 <small>链接仅在此显示一次，访客填入署名并打开后即失效。请在关闭前复制。</small></section>
 <details id="guestSetup"><summary>邀请一位访客 · ${proposal?'当前提案':'正式稿第 '+task.rev+' 版'}</summary>
 <form class="stack" autocomplete="off">
 <p class="hint">访客只能看下方两项内容。请删掉不宜外发的文字。修改只影响此份评审稿。</p>
 <label class="field">分享标题<input name="title" maxlength="160" required></label>
 <label class="field">分享内容<textarea rows="5" name="excerpt" maxlength="60000" required></textarea></label>
 <div class="bar"><label class="field">允许 <select name="mode"><option value="comment">阅读并反馈一次</option><option value="read">只读</option></select></label>
 <label class="field">期限 <select name="hours"><option value="1">1 小时</option><option value="24" selected>24 小时</option><option value="168">7 天</option></select></label></div>
 <label class="row"><input name="confirm" type="checkbox">已核对分享内容、权限和期限</label>
 <div><button class="main" disabled>生成链接</button></div></form></details>
 <div><div class="bar"><h3>访问与反馈</h3><span class="push"></span><button class="line" data-g="refresh">刷新反馈</button></div>
 <div id="guestList">正在读取…</div></div></div>`
 document.body.append(d)
 const form=$('form'),field=k=>form.elements.namedItem(k),ready=$('#guestReady'),setup=$('#guestSetup'),list=$('#guestList'),error=$('[role=alert]')
 let entries=[],locked=false,currentId='',handing=false
 field('title').value=task.title
 field('excerpt').value=proposal?.text??task.body
 function enable(){
   const long=field('excerpt').value.length>60000
   $('form button').disabled=locked||!field('confirm').checked||long
   if(long)error.textContent='分享内容限六万字，请节选。'
   else if(error.textContent.startsWith('分享内容限'))error.textContent=''
 }
 form.oninput=e=>{if(e.target!==field('confirm'))field('confirm').checked=false;enable()}
 const reset=()=>{currentId='';ready.hidden=true;$('#guestReady input').value='';field('confirm').checked=false;enable()}
 async function update(initial=false){
   const {items}=await call('guestlist',{task:task.id})
   if(!d.open)return
   entries=items
   if(currentId&&!items.some(r=>r.id===currentId&&r.status==='sent')){reset();setup.hidden=false}
   if(initial)setup.open=!items.length
   list.innerHTML=items.map((r,i)=>{
     const active=['answered','opened','sent'].includes(r.status)
     return '<section><div class="bar"><b>'+esc(r.display||r.title)+'</b><small>'+statuses[r.status]+' · '+(r.mode==='comment'?'可反馈':'只读')+'</small></div>'+
       '<small>'+esc(r.title)+' · '+time(r.expires)+' 截止'+(r.current?'':' · 旧稿')+'</small>'+
       (r.note?'<p><b>'+esc(decisions[r.decision])+'</b>　'+esc(r.note)+'</p>':'')+
       '<div class="bar">'+(proposal&&reject&&r.current&&r.note?'<button class="line" data-g="reject" data-index="'+i+'">带入退回意见</button>':'')+
       (active?'<button class="quiet red" data-g="revoke" data-index="'+i+'">撤回访问</button>':'')+'</div></section>'
   }).join('')||'<p class="hint">还没有邀请。反馈供任务管理者查看，不会自动采纳或退回。</p>'
 }
 async function run(fn){
   if(locked)return
   locked=true;enable();error.textContent=''
   try{await fn()}catch(e){error.textContent=e.message;error.scrollIntoView({block:'nearest'})}
   finally{locked=false;enable()}
 }
 form.onsubmit=e=>{
   e.preventDefault()
   void run(async()=>{
     const r=await call('guestinvite',{...ref,title:field('title').value,text:field('excerpt').value,
       hours:Number(field('hours').value),mode:field('mode').value,confirmed:field('confirm').checked})
     if(!d.open)return
     currentId=r.id;$('#guestReady input').value=r.url;ready.hidden=false;setup.open=false;setup.hidden=true
     $('#guestReady input').select();d.scrollTop=0
     await update()
   })
 }
 d.onclick=e=>{
   const btn=e.target.closest('[data-g]')
   if(!btn)return
   const action=btn.dataset.g,r=entries[Number(btn.dataset.index)]
   if(action==='close'){if(!locked)d.close();return}
   void run(async()=>{
     if(action==='copy'){
       try{await navigator.clipboard.writeText($('#guestReady input').value);btn.textContent='已复制'}
       catch{$('#guestReady input').select();throw Error('请手动复制选中的链接。')}
     }else if(action==='refresh')await update()
     else if(action==='new'){reset();setup.hidden=false;setup.open=true;$('[data-g=copy]').textContent='复制链接'}
     else if(action==='revoke'){
       await call('guestclose',{task:task.id,id:r.id})
       if(r.id===currentId){reset();setup.hidden=false}
       await update()
     }else if(action==='reject'){
       const next=await call('guestlist',{task:task.id})
       if(!next.items.some(v=>v.id===r.id&&v.current))throw Error('稿件已变化，请重新核对。')
       if(d.open){handing=true;d.close();reject(r.note)}
     }
   })
 }
 d.oncancel=e=>{if(locked)e.preventDefault()}
 d.onclose=()=>{d.remove();if(!handing)void refresh()}
 d.showModal()
 void run(()=>update(true))
}
