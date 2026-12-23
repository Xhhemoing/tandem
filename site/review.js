'use strict'
const $=s=>document.querySelector(s)
const fragment=location.hash.slice(1)
if(location.hash)history.replaceState(null,'',location.pathname)
let en=!navigator.language.toLowerCase().startsWith('zh'),card
const words=(zh,english)=>en?english:zh
function language(){
 document.documentElement.lang=en?'en':'zh-CN'
 $('#locale').textContent=words('English','中文')
 for(const node of document.querySelectorAll('[data-en]')){
  node.dataset.zh??=node.textContent
  node.textContent=words(node.dataset.zh,node.dataset.en)
 }
 if(card)$('#expires').textContent=words('回执截止时间为 ','Return by ')+new Date(card.expires).toLocaleString(document.documentElement.lang)
 else $('#error').textContent=words('链接不完整、已过期或浏览器版本过低，请重新打开完整链接。','Open the full link in a recent browser. This copy is incomplete or expired.')
 $('#status').textContent=''
}
$('#locale').onclick=()=>{en=!en;language()}
async function read(){
 if(!/^[A-Za-z0-9_-]{20,1800}$/.test(fragment)||window.top!==window)return
 const raw=atob(fragment.replaceAll('-','+').replaceAll('_','/'))
 const stream=new Blob([Uint8Array.from(raw,c=>c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip'))
 const buffer=new Uint8Array(30000)
 let length=0
 const reader=stream.getReader()
 try{
  for(;;){
   const {done,value}=await reader.read()
   if(done)break
   if(length+value.length>buffer.length)return
   buffer.set(value,length)
   length+=value.length
  }
 }finally{await reader.cancel().catch(()=>{})}
 const item=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,length)))
 if(item?.v!==1||!Number.isSafeInteger(item.expires)||item.expires<=Date.now()||item.expires>Date.now()+8*86400000||
   typeof item.code!=='string'||!/^[a-f0-9]{48}$/.test(item.code)||typeof item.title!=='string'||item.title.length>160||
   typeof item.text!=='string'||item.text.length>4000)return
 card=item
 $('#title').textContent=card.title
 $('#content').textContent=card.text
 $('article').hidden=false
}
$('form').onsubmit=e=>{
 e.preventDefault()
 if(!card||card.expires<=Date.now()){
  $('#error').textContent=words('回执已过期，请联系发起人。','The reply deadline has passed.')
  $('#error').scrollIntoView()
  return
 }
 const display=$('#display').value.trim(),note=$('#note').value.trim()
 if(!display||!note)return (!display?$('#display'):$('#note')).focus()
 const bytes=new TextEncoder().encode(JSON.stringify({code:card.code,display,note,decision:$('#decision').value}))
 $('#receipt').value='TR1.'+btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
 $('form').hidden=true
 $('#result').hidden=false
 $('#copy').focus()
}
$('#copy').onclick=async()=>{
 try{
  await navigator.clipboard.writeText($('#receipt').value)
  $('#status').textContent=words('已复制，请粘贴给发起人。','Copied. Send it back to the person who asked for the review.')
 }catch{
  $('#receipt').select()
  $('#status').textContent=words('请手动复制已选中的回执。','Copy the selected code manually.')
 }
}
$('#edit').onclick=()=>{
 $('#result').hidden=true
 $('#status').textContent=$('#receipt').value=''
 $('form').hidden=false
 $('#note').focus()
}
read().catch(()=>{}).finally(language)
