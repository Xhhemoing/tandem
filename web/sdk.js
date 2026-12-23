// A small, closed language. Source is never compiled by the JS engine. Host
// controls carry a private brand and cannot be manufactured from app data.
export const sdkFormat='tandem-sdk-1'
const plain=x=>x!==null&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype
const own=(x,k)=>Object.hasOwn(x,k)
const check=(ok,msg='请检查 SDK 语法与参数。')=>{if(!ok)throw Error(msg)}
const safeName=x=>typeof x==='string'&&/^[a-zA-Z_][a-zA-Z_0-9]{0,47}$/.test(x)&&!(x in Object.prototype)&&!['prototype','this','new','window','globalThis','document','fetch','eval','Function','import','export','while','__proto__'].includes(x)
const id=x=>typeof x==='string'&&/^[a-z][a-z_0-9-]{0,47}$/.test(x)&&!(x in Object.prototype)
const str=(x,n)=>typeof x==='string'&&x.isWellFormed()&&x.length<=n&&!/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(x)
const label=(x,n=80)=>str(x,n)&&x.trim()&&!x.includes('\n')
const number=x=>Number.isFinite(x)&&Math.abs(x)<=1e12
const scalar=x=>number(x)||typeof x==='boolean'||str(x,5000)
const ops=new Map([['||',1],['&&',2],['===',3],['!==',3],['<',4],['>',4],['<=',4],['>=',4],['+',5],['-',5],['*',6],['/',6],['%',6]])
const parts=['stack','row','box','heading','text','badge','metric','meter','button','entry']
const builtin=new Set([...parts,'append','trim','contains','lower','round','decimal','split','clip'])
function compile(source){
 const tokens=[]
 const rx=/\s+|\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"|[a-zA-Z_][a-zA-Z_0-9]*|[0-9]+(?:\.[0-9]+)?|===|!==|<=|>=|&&|\|\||[{}()[\],.;:?!+*/%<>=-]/y
 for(let pos=0;pos<source.length;){
   const m=rx.exec(source)
   check(m,'SDK 第 '+source.slice(0,pos).split('\n').length+' 行含有不支持的写法。')
   if(!m[0].startsWith('//')&&m[0].trim())tokens.push(m[0])
   pos=rx.lastIndex
   check(tokens.length<=3200,'SDK 程序过长，请拆成更小的工具。')
 }
 let i=0
 const peek=()=>tokens[i]
 const eat=t=>peek()===t&&++i
 const must=t=>check(eat(t),'SDK 第 '+(i+1)+' 个词应为 '+t+'。')
 const name=()=>{const x=tokens[i++];check(safeName(x),'SDK 名称无效或保留给宿主。');return x}
 const fns=new Map(),calls=[]
 function list(end,parse){
   const items=[]
   if(!eat(end)){
     do{items.push(parse())}while(eat(',')&&peek()!==end)
     must(end)
   }
   return items
 }
 function expr(d=0,min=0){
   check(d<=36,'表达式嵌套过深。')
   const next=()=>expr(d+1)
   let a
   if(eat('(')){a=next();must(')')}
   else if(eat('['))a=['array',list(']',next)]
   else if(eat('{'))a=['object',list('}',()=>{const k=name();must(':');return [k,next()]})]
   else if(peek()==='!'||peek()==='-')a=['unary',tokens[i++],expr(d+1,7)]
   else if(/^["0-9]/.test(peek())||peek()==='true'||peek()==='false'){
     let v
     try{v=JSON.parse(tokens[i++])}catch{throw Error('请检查 SDK 字符串或数字。')}
     check(scalar(v));a=['value',v]
   }else{
     const k=name()
     if(eat('(')){a=['call',k,list(')',next)];calls.push(a)}
     else a=['get',k]
   }
   while(eat('.'))a=['property',a,name()]
   while(ops.get(peek())>min){
     const op=tokens[i++]
     a=['binary',op,a,expr(d+1,ops.get(op))]
   }
   if(!min&&eat('?')){const yes=next();must(':');a=['choose',a,yes,next()]}
   return a
 }
 function block(depth=0){
   check(depth<12,'SDK 代码块嵌套过深。')
   const lines=[]
   must('{')
   while(!eat('}')){
     if(eat('if')){
       must('(');const cond=expr();must(')')
       const yes=block(depth+1)
       lines.push(['if',cond,yes,eat('else')?block(depth+1):[]])
     }else if(eat('for')){
       must('(');must('const');const k=name();must('of')
       const source=expr();must(')')
       lines.push(['for',k,source,block(depth+1)])
     }else{
       if(eat('return'))lines.push(['return',expr()])
       else{
         const kind=eat('let')?'let':'assign'
         const k=name();must('=');lines.push([kind,k,expr()])
       }
       must(';')
     }
   }
   return lines
 }
 while(i<tokens.length){
   must('function');const k=name()
   check(!builtin.has(k)&&!fns.has(k)&&fns.size<24,'函数名冲突或超过 24 个函数。')
   must('(');const args=list(')',name)
   check(args.length<=8&&args.length===new Set(args).size)
   fns.set(k,{args,body:block()})
 }
 for(const [,k,args] of calls)check(builtin.has(k)||fns.get(k)?.args.length===args.length,'不支持的函数或参数数量。')
 for(const [k,n] of [['init',0],['view',1],['update',2],['report',1]])
   check(fns.get(k)?.args.length===n,'需要定义 SDK 函数 '+k+'，参数数量为 '+n+'。')
 return fns
}

function binary(op,a,b){
 if(op==='===')return a===b
 if(op==='!==')return a!==b
 if(op==='+'&&(typeof a==='string'||typeof b==='string')){
   check(scalar(a)&&scalar(b))
   return String(a)+String(b)
 }
 check(number(a)&&number(b),'请先检查数值类型。')
 switch(op){
  case '+':return a+b
  case '-':return a-b
  case '*':return a*b
  case '/':return a/b
  case '%':return a%b
  case '>':return a>b
  case '>=':return a>=b
  case '<':return a<b
  case '<=':return a<=b
 }
}
function execute(m){
 const fns=compile(m.code)
 const elements=new WeakSet(),weights=new WeakMap()
 let fuel=30000
 function charge(n=1){fuel-=n;check(fuel>=0,'超出小应用执行预算。请缩短列表或简化运算。')}
 function weight(v,d=0){
   check(d<=28,'数据嵌套过深。')
   if(scalar(v))return typeof v==='string'?v.length+2:8
   check(Array.isArray(v)||plain(v),'SDK 数值或组件无效。')
   if(weights.has(v))return weights.get(v)
   check(Object.keys(v).length<=200,'列表最多 200 项。')
   let n=2
   for(const [key,x] of Object.entries(v)){
     n+=weight(x,d+1)+key.length+2
     check(n<=64000,'小应用数据过大。')
   }
   weights.set(v,n)
   return n
 }
 function bounded(v){
   const cost=weight(v)
   charge(Math.ceil(cost/256))
   return v
 }
 function op(key,args){
   const [x,y]=args
   if(parts.includes(key)){
     const element={kind:key,args}
     elements.add(element)
     return element
   }
   if(key==='append'){check(Array.isArray(x)&&args.length===2);return [...x,y]}
   if(key==='round'){check(number(x)&&args.length===1);return Math.round(x)}
   check(typeof x==='string')
   if(key==='contains'){check(typeof y==='string'&&args.length===2);return x.includes(y)}
   if(key==='decimal'){
     check(args.length===1&&/^-?[0-9]+(?:\.[0-9]+)?$/.test(x)&&number(Number(x)),'请输入有效的十进制数值。')
     return Number(x)
   }
   if(key==='clip'){
     check(Number.isSafeInteger(y)&&y>=0&&y<=5000&&args.length===2)
     return x.slice(0,y).toWellFormed()
   }
   if(key==='split'){
     check(str(y,80)&&y.length&&args.length===2)
     const rows=x.split(y,201)
     check(rows.length<=200,'拆分后列表超过 200 项。')
     return rows
   }
   check(args.length===1)
   return key==='trim'?x.trim():x.toLowerCase()
 }
 function run(key,args,depth=0){
   check(depth<=12,'SDK 函数调用过深。')
   const fn=fns.get(key)
   const scope=new Map(fn.args.map((k,i)=>[k,args[i]]))
   function val(node,d=0){
     charge();check(d<56,'表达式过长。')
     const [kind,a,b,c]=node
     const at=n=>val(n,d+1)
     switch(kind){
      case 'value':return a
      case 'get':check(scope.has(a),'SDK 未定义的变量。');return scope.get(a)
      case 'array':return bounded(a.map(at))
      case 'object':return bounded(Object.fromEntries(a.map(([k,n])=>[k,at(n)])))
      case 'property':{
        const x=at(a)
        if(b==='length'&&(Array.isArray(x)||typeof x==='string'))return x.length
        check(plain(x)&&!elements.has(x)&&own(x,b),'SDK 数据中缺少字段。')
        return x[b]
      }
      case 'choose':return at(a)?at(b):at(c)
      case 'unary':{
        const x=at(b)
        if(a==='!')return !x
        check(number(x));return -x
      }
      case 'binary':{
        const x=at(b)
        if(a==='&&')return x&&at(c)
        if(a==='||')return x||at(c)
        return bounded(binary(a,x,at(c)))
      }
      case 'call':{
        const input=b.map(at)
        return bounded(builtin.has(a)?op(a,input):run(a,input,depth+1))
      }
     }
   }
   function block(lines){
     const locals=[]
     for(const [kind,a,b,c] of lines){
       charge()
       if(kind==='return')return val(a)
       if(kind==='if'){
         const r=block(val(a)?b:c)
         if(r!==undefined)return r
       }else if(kind==='for'){
         const rows=val(b)
         check(Array.isArray(rows)&&!scope.has(a))
         for(const x of rows){
           charge();scope.set(a,x)
           const r=block(c)
           scope.delete(a)
           if(r!==undefined)return r
         }
       }else{
         check(scope.has(a)===(kind==='assign'),'请先用 let 声明局部变量，且勿重名。')
         if(kind==='let')locals.push(a)
         scope.set(a,val(b))
       }
     }
     for(const key of locals)scope.delete(key)
   }
   const result=block(fn.body)
   check(result!==undefined,'SDK 函数缺少返回值。')
   return result
 }
 function state(v){
   check(plain(v),'小应用状态应为对象。')
   // Reject branded UI nodes, excessive nesting and oversized trees before serialization.
   function visit(value,d){
     charge();check(d<=12&&!elements.has(value),'状态仅可含数据。')
     if(!scalar(value))for(const x of Object.values(value))visit(x,d+1)
   }
   weight(v);visit(v,0)
   const source=JSON.stringify(v)
   check(source.length<=24000,'本机应用状态上限为 24000 字符。')
   // The preview, validation and next run all observe a persisted JSON tree.
   return JSON.parse(source)
 }
 function draw(s){
   const entries=[],buttons=[]
   let count=0
   function visit(x,depth){
     check(elements.has(x)&&depth<=10&&++count<=240,'界面需由 SDK 组件组成，最多 240 个，嵌套最多十层。')
     const {kind,args}=x,[a,b,c]=args
     if(['stack','row','box'].includes(kind)){
       return {kind,children:args.flat().map(node=>visit(node,depth+1))}
     }
     if(kind==='button'){
       check((args.length===2||args.length===3)&&id(a)&&a!=='receive'&&label(b,48)&&(c===undefined||number(c)||str(c,1000)))
       const slot=buttons.length
       buttons.push({id:a,value:c??''})
       return {kind,label:b,slot}
     }
     if(kind==='entry'){
       check(args.length===2&&safeName(a)&&label(b)&&!entries.includes(a)&&entries.length<12)
       entries.push(a)
     }else if(kind==='meter')check(args.length===3&&label(a)&&number(b)&&number(c)&&c>0)
     else if(kind==='metric')check(args.length===2&&label(a)&&scalar(b))
     else check(args.length===1&&(kind==='text'?str(a,5000):label(a,100)))
     return {kind,args}
   }
   const tree=visit(run('view',[s]),0)
   const report=run('report',[s])
   check(str(report,4800),'report 需返回 4800 字以内的文本。')
   return {tree,report,entries,buttons}
 }
 return {run,state,draw}
}

export function sdkView(m,values){
 const vm=execute(m)
 return vm.draw(vm.state(values))
}
export function sdkAction(m,values,slot,fields){
 const vm=execute(m),saved=vm.state(values),{entries,buttons}=vm.draw(saved)
 check(Number.isSafeInteger(slot)&&slot>=0&&slot<buttons.length,'操作已变化。')
 check(plain(fields)&&Object.keys(fields).length===entries.length&&entries.every(k=>own(fields,k)&&str(fields[k],1000)),'请核对小应用输入。')
 const next=vm.state(vm.run('update',[saved,{...buttons[slot],fields}]))
 check(JSON.stringify(next)!==JSON.stringify(saved),'状态未改变，请检查输入或可用容量。')
 sdkView(m,next)
 return next
}
export function sdkReceive(m,values,value){
 const vm=execute(m)
 check(str(value,5000))
 const next=vm.state(vm.run('update',[vm.state(values),{id:'receive',value,fields:{}}]))
 check(JSON.stringify(next)!==JSON.stringify(values),'接收应用状态未改变，未记录本次交接。')
 sdkView(m,next)
 return next
}
export function sdkSource(m){
 const {code,format,...meta}=m
 return '// '+sdkFormat+' '+JSON.stringify(meta)+'\n'+code
}
export function parseSDK(text){
 check(typeof text==='string'&&text.length<=180000)
 let body=text.trim(),m
 if(body.startsWith('{')){
   try{m=JSON.parse(body)}catch{throw Error('请检查小应用 JSON。')}
 }else{
   if(!body.startsWith('// '+sdkFormat+' ')){
     const blocks=[...text.matchAll(/^[ \t]*\x60{3}(?:tandem-sdk|js|javascript)[ \t]*\r?\n([\s\S]*?)^[ \t]*\x60{3}[ \t]*$/gm)]
     check(blocks.length===1,'请提供一个完整的 tandem-sdk 代码块。')
     body=blocks[0][1].trim()
   }
   const line=body.indexOf('\n')
   check(line>0&&body.startsWith('// '+sdkFormat+' '),'首行需为 // tandem-sdk-1 与一份 JSON 说明。')
   try{m=JSON.parse(body.slice(('// '+sdkFormat+' ').length,line))}catch{throw Error('请检查首行 JSON。')}
   check(plain(m)&&!own(m,'format')&&!own(m,'code'))
   m.format=sdkFormat;m.code=body.slice(line+1)
 }
 check(plain(m)&&Object.keys(m).every(k=>['format','id','title','description','version','permissions','code'].includes(k)))
 check(m.format===sdkFormat&&id(m.id)&&label(m.title,60)&&Number.isSafeInteger(m.version)&&m.version>0&&m.version<1e8)
 if(own(m,'description'))check(label(m.description,240))
 check(typeof m.code==='string'&&m.code.length<=24000&&m.code.isWellFormed()&&!/[\u202a-\u202e\u2066-\u2069]/u.test(m.code))
 if(!own(m,'permissions'))m.permissions=[]
 check(Array.isArray(m.permissions)&&m.permissions.length<=3&&new Set(m.permissions).size===m.permissions.length&&
  m.permissions.every(k=>['material','draft','transfer'].includes(k)),'SDK 权限仅支持 material、draft、transfer。')
 const vm=execute(m)
 const values=vm.state(vm.run('init',[]))
 sdkView(m,values)
 return {manifest:m,values,kept:[]}
}
