// A small numeric grammar shared by the workspace and the evaluation runner.
// No variables, property access, ambient values or dynamic code execution.
export const arithmeticHint='请把目标写成一个算式，由本机负责运算。仅输出一行 CALC 然后一个空格接算式，不要写等号或答案。使用半角整数、括号、+ - * / 和 ceil(x)、min(x,y)、max(x,y)。先把量换算成目标单位，使用题目中的数字，不要心算中间值。示例格式为 CALC (3+4)*9 。缺少必要条件时说出缺少的信息，不要猜。'
function bad(){throw Error('Invalid or unsupported expression')}
export function calculate(raw){
 if(typeof raw!=='string'||raw.length>220||!raw.trim())bad()
 let at=0,depth=0
 function take(token){
  while(raw[at]===' '||raw[at]==='\t')at++
  if(!raw.startsWith(token,at))return false
  at+=token.length
  return true
 }
 function checked(n){
  if(!Number.isFinite(n)||Math.abs(n)>1e12)bad()
  return n
 }
 function atom(){
  if(++depth>16)bad()
  try{
   if(take('-'))return -atom()
   if(take('(')){const inner=sum();if(!take(')'))bad();return inner}
   for(const name of ['ceil','min','max'])if(take(name)){
    if(!take('('))bad()
    const first=sum()
    let n
    if(name==='ceil')n=Math.ceil(first)
    else{
     if(!take(','))bad()
     const other=sum()
     n=name==='min'?Math.min(first,other):Math.max(first,other)
    }
    if(!take(')'))bad()
    return n
   }
   const match=/^(0|[1-9]\d{0,11})/.exec(raw.slice(at))
   if(!match)bad()
   at+=match[0].length
   return Number(match[0])
  }finally{depth--}
 }
 function product(){
  let n=atom()
  for(;;){
   if(take('*'))n=checked(n*atom())
   else if(take('/'))n=checked(n/atom())
   else return n
  }
 }
 function sum(){
  let n=product()
  for(;;){
   if(take('+'))n=checked(n+product())
   else if(take('-'))n=checked(n-product())
   else return n
  }
 }
 const result=sum()
 if(at!==raw.length)bad()
 return result
}
export function readFormula(text){
 if(typeof text!=='string'||text.length>180000||/\bRESULT\b/i.test(text))return null
 const lines=text.split(/\r?\n/).filter(line=>/\bCALC\b/i.test(line))
 if(lines.length!==1)return null
 const expression=/^CALC[ \t]+(.+)$/.exec(lines[0].trim())?.[1]
 if(!expression)return null
 try{return {expression,value:calculate(expression)}}catch{return null}
}
