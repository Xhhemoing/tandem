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
