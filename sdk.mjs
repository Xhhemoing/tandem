import {lstatSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {starter,examples} from './sdk-example.mjs'
import {parseSDK,sdkSource,sdkView,sdkAction,sdkReceive} from './web/sdk.js'

const help=`Tandem SDK · Node.js 24+
  node sdk.mjs init <new-directory> [app-id]
  node sdk.mjs check <directory-or-package> [expected-sha256]
  node sdk.mjs test <directory-or-package> [tests.json]
  node sdk.mjs pack <directory> [new-file.json]
  node sdk.mjs publish <directory> <new-distribution-directory>
  node sdk.mjs unpack <package.json> <new-directory>

Publication builds a local directory only. No command uploads data or executes
project scripts. Each output must be new. See docs/SDK-EN.md for the format.`
const insist=(ok,reason)=>{if(!ok)throw Error(reason)}
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const only=(x,names)=>obj(x)&&Object.keys(x).every(k=>names.includes(k))
const write=(file,data)=>writeFileSync(file,data,{flag:'wx'})
const json=data=>JSON.stringify(data,null,2)+'\n'
function read(path){
 const info=lstatSync(path)
 insist(info.isFile()&&info.size<=720000,'Choose a regular UTF-8 file of at most 720000 bytes.')
 const bytes=readFileSync(path)
 return {bytes,text:new TextDecoder('utf-8',{fatal:true}).decode(bytes).replace(/\r\n?/g,'\n')}
}
function create(path,source,tests){
 parseSDK(source)
 mkdirSync(path)
 write(join(path,'app.tandem'),source.trim()+'\n')
 write(join(path,'tests.json'),json(tests))
 console.log('Created app.tandem and tests.json in '+path)
}
function suite(app,path){
 const cases=JSON.parse(read(path).text)
 insist(Array.isArray(cases)&&cases.length>0&&cases.length<=50,'Provide 1 to 50 cases in tests.json.')
 for(const [i,c] of cases.entries()){
   try{
     insist(only(c,['name','steps','report'])&&typeof c.name==='string'&&c.name.trim()&&
       Array.isArray(c.steps)&&c.steps.length<=40&&typeof c.report==='string','Expected name, up to 40 steps and the expected report.')
     const m=app.manifest
     let state=app.values
     for(const [j,s] of c.steps.entries()){
       if(only(s,['receive'])&&typeof s.receive==='string'){
         insist(m.permissions.includes('transfer'),'Receiving a report requires transfer permission.')
         state=sdkReceive(m,state,s.receive)
       }else{
         insist(only(s,['action','value','fields'])&&typeof s.action==='string'&&obj(s.fields),'Invalid action step '+(j+1))
         const {buttons}=sdkView(m,state)
         const slots=buttons.map((b,n)=>b.id===s.action&&(!Object.hasOwn(s,'value')||s.value===b.value)?n:-1).filter(n=>n>=0)
         insist(slots.length===1,'Step '+(j+1)+' must match one visible button. Check action and value.')
         state=sdkAction(m,state,slots[0],s.fields)
       }
     }
     const actual=sdkView(m,state).report
     if(actual!==c.report){
       let at=0
       while(actual[at]===c.report[at])at++
       throw Error('Report differs at character '+(at+1)+'.')
     }
     console.log('PASS case '+(i+1))
   }catch(error){throw Error('Case '+(i+1)+' failed. '+error.message)}
 }
}
function main([command,path,extra,...rest]){
 if(!command||command==='--help'){console.log(help);return}
 insist(path&&!rest.length&&['init','unpack','test','check','publish','pack'].includes(command),help)
 if(command==='init'){
   insist(!extra||/^[a-z][a-z0-9_-]{0,47}$/.test(extra),'Invalid app ID.')
   return create(path,extra?starter.replace('"release-desk"',JSON.stringify(extra)):starter,examples)
 }
 const project=lstatSync(path).isDirectory()
 const input=read(project?join(path,'app.tandem'):path)
 if(command==='check'&&extra)insist(hash(input.bytes)===extra.toLowerCase(),'SHA-256 mismatch.')
 const app=parseSDK(input.text)
 const {manifest:m}=app
 if(command==='check'){
   console.log(JSON.stringify({id:m.id,version:m.version,title:m.title,permissions:m.permissions,sha256:hash(input.bytes)}))
   return
 }
 if(command==='unpack'){
   insist(!project&&extra,help)
   create(extra,sdkSource(m),[{name:'Review initial output',steps:[],report:sdkView(m,app.values).report}])
   console.log('Initial report recorded as a snapshot. Add independent action tests before distributing changes.')
   return
 }
 if(command==='test'){
   insist(project||extra,'Pass a tests.json path when testing a downloaded file.')
   return suite(app,extra||join(path,'tests.json'))
 }
 insist(project,'Packaging requires a source directory.')
 suite(app,join(path,'tests.json'))
 const file=m.id+'.tandem.json',content=json(m)
 insist(content.length<=180000,'Package exceeds desktop limits.')
 parseSDK(content)
 let output
 if(command==='publish'){
   insist(extra,'Specify a new local release directory.')
   mkdirSync(extra)
   output=join(extra,file)
   write(output,content)
   write(join(extra,'SHA256SUMS.txt'),hash(content)+'  '+file+'\n')
 }else{
   if(!extra)mkdirSync(join(path,'dist'),{recursive:true})
   output=extra||join(path,'dist',file)
   write(output,content)
 }
 console.log('Built '+resolve(output)+'\nSHA256 '+hash(content))
}
try{main(process.argv.slice(2))}
catch(error){console.error('SDK: '+error.message);process.exitCode=1}
