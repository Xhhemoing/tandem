const get=id=>document.getElementById(id)
const controls=document.querySelector('.choice')
function choose(accept){
 controls.hidden=true
 get('result').hidden=false
 get('outcome').textContent=accept?'Version 2 accepted. Six interviews take 180 minutes. Notes end at 17:30.':'Returned for revision. The 180 minutes add up. Ask the author to confirm whether breaks are included.'
 get('reset').focus({preventScroll:true})
}
get('accept').onclick=()=>choose(true)
get('return').onclick=()=>choose(false)
get('reset').onclick=()=>{
 controls.hidden=false
 get('result').hidden=true
 get('accept').focus({preventScroll:true})
}
// The public sample is isolated from desktop invitations and accepts only its own random code.
let sample
const tell=message=>{get('demoStatus').textContent=message}
get('prepare').onclick=async()=>{
 get('prepare').disabled=true
 try{
  const code=Array.from(crypto.getRandomValues(new Uint8Array(24)),n=>n.toString(16).padStart(2,'0')).join('')
  const card={v:1,code,title:'Interview schedule',text:'Six interviews, 30 minutes each. Start at 14:00 and allow 30 minutes for notes. The new finish time is 17:30. Does this leave enough time for breaks?',expires:Date.now()+86400000}
  const stream=new Blob([JSON.stringify(card)]).stream().pipeThrough(new CompressionStream('gzip'))
  const compressed=new Uint8Array(await new Response(stream).arrayBuffer())
  const link=new URL('review.html',location.href)
  link.hash=btoa(String.fromCharCode(...compressed)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
  sample=card
  get('reader').href=link.href
  get('prepare').hidden=true
  get('invite').hidden=false
  get('reader').focus()
  tell('')
 }catch{tell('Use a recent browser to try the sample.')}
 finally{get('prepare').disabled=false}
}
get('copyDemo').onclick=async()=>{
 try{await navigator.clipboard.writeText(get('reader').href);tell('Copied. Send the link to your second reader.')}
 catch{tell('Use Copy link address on Open as guest.')}
}
get('importDemo').onclick=()=>{
 try{
  const receipt=get('reply').value.trim()
  if(!sample||sample.expires<Date.now()||!/^TR1\.[\w-]{20,18000}$/.test(receipt))throw Error()
  const binary=atob(receipt.slice(4).replaceAll('-','+').replaceAll('_','/'))
  const r=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(binary,c=>c.charCodeAt(0))))
  const labels={ok:'Looks good',revise:'Request changes',unclear:'Needs clarification'}
  if(r.code!==sample.code||typeof r.decision!=='string'||!Object.hasOwn(labels,r.decision)||
    typeof r.display!=='string'||r.display.length>40||typeof r.note!=='string'||r.note.length>2000)throw Error()
  tell(labels[r.decision]+' · '+r.display+'\n'+r.note+'\n\nThis sample stays in this tab.')
  sample=undefined
  get('reply').value=''
  get('invite').hidden=true
  get('reader').removeAttribute('href')
  get('prepare').hidden=false
  get('prepare').textContent='Try another review'
 }catch{tell('Use the reply code for this sample. Keep real guest codes private.')}
}
