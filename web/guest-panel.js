import {tr as uiText} from './locale.js'
const statuses={closed:uiText("访问已撤回"),expired:uiText("已过期"),changed:uiText("任务已变更"),answered:uiText("已反馈"),opened:uiText("已打开"),sent:uiText("待打开")}
const decisions={ok:uiText("可以采用"),revise:uiText("建议修改"),unclear:uiText("还需确认")}
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const time=t=>new Date(t).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})
export function openGuest({task,local,call,refresh,reject}){
 const d=document.createElement('dialog')
 d.setAttribute('aria-label',uiText("访客评审"))
 d.className='guestPanel'
 const proposal=task.proposals.find(r=>r.status==='pending')
 const ref={task:task.id,base:task.rev,epoch:task.epoch,proposal:proposal?.id||''}
 const $=s=>d.querySelector(s)
 d.innerHTML=`<div class="modalhead"><b>${uiText("访客评审")}</b><button class="quiet" data-g="close">${uiText("关闭")}</button></div>
 <p class="red" role="alert"></p>
 <div class="stack">
 <p class="hint">${local?uiText("同机链接可以随时撤回。要请手机或其他电脑上的同伴看稿，请选跨设备副本。"):uiText("在线链接可以随时撤回。对方用浏览器打开即可，无需安装并肩。")}</p>
 <section id="guestReady" hidden><label class="field">${uiText("评审链接")}<input readonly autocomplete="off"></label>
 <div id="guestQR" hidden></div>
 <div class="bar"><button data-g="copy" class="main">${uiText("复制链接")}</button><button data-g="new" class="line">${uiText("再邀请一人")}</button></div>
 <small id="guestHow"></small></section>
 <details id="guestSetup"><summary>${uiText("邀请一位访客 ·")} ${proposal?uiText("当前提案"):(uiText("正式稿第")+' ')+task.rev+(' '+uiText("版"))}</summary>
 <form class="stack" autocomplete="off">
 <label class="field">${uiText("分享方式")}<select name="transport"><option value="live">${local?uiText("同机"):uiText("在线")}${uiText("链接 · 可撤回")}</option><option value="card">${uiText("跨设备副本 · 扫码或发链接")}</option></select></label>
 <p id="guestWarning" class="hint" hidden>${uiText("链接含完整节选，任何持有者都能复制。手机从 GitHub Pages 加载阅读页，正文在浏览器解压。仅分享可转发的内容。到期或停收只能阻止回执，无法收回副本。")}</p>
 <p class="hint">${uiText("访客只能看下方两项内容。请删掉不宜外发的文字。修改只影响此份评审稿。")}</p>
 <label class="field">${uiText("分享标题")}<input name="title" maxlength="160" required></label>
 <label class="field">${uiText("分享内容")}<textarea rows="5" name="excerpt" maxlength="60000" required></textarea></label>
 <div class="bar"><label class="field">${uiText("允许")} <select name="mode"><option value="comment">${uiText("阅读并反馈一次")}</option><option value="read">${uiText("只读")}</option></select></label>
 <label class="field">${uiText("期限")} <select name="hours"><option value="1">${uiText("1 小时")}</option><option value="24" selected>${uiText("24 小时")}</option><option value="168">${uiText("7 天")}</option></select></label></div>
 <label class="row"><input name="confirm" type="checkbox"><span id="guestConfirm">${uiText("已核对分享内容、权限和期限")}</span></label>
 <div><button class="main" disabled>${uiText("生成链接")}</button></div></form></details>
 <section id="guestInbox" hidden><label class="field">${uiText("导入手机回执")}<textarea rows="2" autocomplete="off" maxlength="18004" placeholder="${uiText("粘贴同伴发回的 TR1. 回执")}"></textarea></label>
 <div class="bar"><button class="line" data-g="import">${uiText("导入反馈")}</button><small>${uiText("每份副本仅接收一次，署名由访客自填。")}</small></div></section>
 <div><div class="bar"><h3>${uiText("访问与反馈")}</h3><span class="push"></span><button class="line" data-g="refresh">${uiText("刷新反馈")}</button></div>
 <div id="guestList">${uiText("正在读取…")}</div></div></div>`
 document.body.append(d)
 const form=$('form'),field=k=>form.elements.namedItem(k),ready=$('#guestReady'),setup=$('#guestSetup'),list=$('#guestList'),error=$('[role=alert]')
 let entries=[],locked=false,currentId='',handing=false
 field('title').value=task.title
 field('excerpt').value=proposal?.text??task.body
 const portable=()=>field('transport').value==='card'
 function setMode(){
   const card=portable()
   $('#guestWarning').hidden=!card
   field('mode').disabled=card
   if(card)field('mode').value='comment'
   $('#guestConfirm').textContent=card?uiText("已核对节选和期限，接受副本无法撤回"):uiText("已核对分享内容、权限和期限")
   field('confirm').checked=false
   enable()
 }
 field('transport').onchange=setMode
 function enable(){
   const long=field('excerpt').value.length>(portable()?4000:60000)
   $('form button').disabled=locked||!field('confirm').checked||long
   if(long)error.textContent=portable()?uiText("分享内容限四千字，建议只发一小段。"):uiText("分享内容限六万字，请节选。")
   else if(error.textContent.startsWith(uiText("分享内容限")))error.textContent=''
 }
 form.oninput=e=>{if(e.target!==field('confirm'))field('confirm').checked=false;enable()}
 const reset=()=>{currentId='';ready.hidden=true;$('#guestReady input').value='';$('#guestQR').replaceChildren();field('confirm').checked=false;enable()}
 async function update(initial=false){
   const {items}=await call('guestlist',{task:task.id})
   if(!d.open)return
   entries=items
   $('#guestInbox').hidden=!items.some(r=>r.mode==='card'&&r.status==='sent')
   if(currentId&&!items.some(r=>r.id===currentId&&r.status==='sent')){reset();setup.hidden=false}
   if(initial)setup.open=!items.length
   list.innerHTML=items.map((r,i)=>{
     const active=['answered','opened','sent'].includes(r.status)
     const card=r.mode==='card'
     const status=card?({sent:uiText("待回执"),closed:uiText("已停收")})[r.status]||statuses[r.status]:statuses[r.status]
     return '<section><div class="bar"><b>'+esc(r.display||r.title)+'</b><small>'+status+' · '+(card?uiText("跨设备副本"):r.mode==='comment'?uiText("可反馈"):uiText("只读"))+'</small></div>'+
       '<small>'+esc(r.title)+' · '+time(r.expires)+(' '+uiText("截止"))+(r.current?'':(' '+uiText("· 旧稿")))+'</small>'+
       (r.note?'<p><b>'+esc(decisions[r.decision])+'</b>　'+esc(r.note)+'</p>':'')+
       '<div class="bar">'+(proposal&&reject&&r.current&&r.note?'<button class="line" data-g="reject" data-index="'+i+('">'+uiText("带入退回意见")+'</button>'):'')+
       (active&&!(card&&r.note)?'<button class="quiet red" data-g="revoke" data-index="'+i+'">'+(card?uiText("停止接收回执"):uiText("撤回访问"))+'</button>':'')+'</div></section>'
   }).join('')||('<p class="hint">'+uiText("还没有邀请。反馈供任务管理者查看，不会自动采纳或退回。")+'</p>')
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
     const card=portable()
     const r=await call(card?'guestcard':'guestinvite',{...ref,portable:card,title:field('title').value,text:field('excerpt').value,
       hours:Number(field('hours').value),mode:field('mode').value,confirmed:field('confirm').checked})
     if(!d.open)return
     currentId=r.id;$('#guestReady input').value=r.url;ready.hidden=false;setup.open=false;setup.hidden=true
     $('#guestHow').textContent=card?uiText("请同伴扫码或打开链接。收到回执后在下方粘贴导入。链接含节选，无法收回。"):uiText("链接仅在此显示一次，访客填入署名并打开后即失效。请在关闭前复制。")
     const qr=$('#guestQR')
     qr.hidden=true
     if(card||!local){
      try{
       const {default:qrcode}=await import('./qrcode.js')
       if(!d.open)return
       const code=qrcode(0,'M')
       code.addData(r.url)
       code.make()
       const image=document.createElement('img')
       image.alt=uiText("用手机扫码打开评审稿")
       image.src=code.createDataURL(5)
       qr.replaceChildren(image)
       qr.hidden=false
      }catch{$('#guestHow').textContent+=(' '+uiText("二维码未生成，请复制完整链接。"))}
     }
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
       try{await navigator.clipboard.writeText($('#guestReady input').value);btn.textContent=uiText("已复制")}
       catch{$('#guestReady input').select();throw Error(uiText("请手动复制选中的链接。"))}
     }else if(action==='import'){
       const input=$('#guestInbox textarea')
       await call('guestimport',{task:task.id,receipt:input.value.trim()})
       input.value=''
       await update()
       list.scrollIntoView({block:'nearest'})
     }else if(action==='refresh')await update()
     else if(action==='new'){reset();setup.hidden=false;setup.open=true;$('[data-g=copy]').textContent=uiText("复制链接")}
     else if(action==='revoke'){
       await call('guestclose',{task:task.id,id:r.id})
       if(r.id===currentId){reset();setup.hidden=false}
       await update()
     }else if(action==='reject'){
       const next=await call('guestlist',{task:task.id})
       if(!next.items.some(v=>v.id===r.id&&v.current))throw Error(uiText("稿件已变化，请重新核对。"))
       if(d.open){handing=true;d.close();reject(r.note)}
     }
   })
 }
 d.oncancel=e=>{if(locked)e.preventDefault()}
 d.onclose=()=>{d.remove();if(!handing)void refresh()}
 d.showModal()
 void run(()=>update(true))
}
