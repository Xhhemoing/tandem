// Opt-in, local only. Point TANDEM_ROAM_ROOT at the extracted @earendil-works/pi-roam package.
import assert from 'node:assert/strict'
import {readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {openHub} from '../team-hub.mjs'
const root=process.env.TANDEM_ROAM_ROOT
if(!root)throw Error('Set TANDEM_ROAM_ROOT to an extracted Pi Roam package. See docs/COMPARISON.md.')
const {version,name}=JSON.parse(readFileSync(join(root,'package.json'),'utf8'))
assert.equal(name,'@earendil-works/pi-roam')
const imp=p=>import(pathToFileURL(join(root,'dist',p+'.js')).href)
const {kindServer,pluginFacet}=await imp('src/api/v1/testing')
const {BACKGROUND_CONTEXT:ctx}=await imp('src/api/v1/index')
const {WidgetKind}=await imp('plugins/html-widgets/contract')
const plugin=join(root,'plugins/html-widgets')
const {facet}=await pluginFacet(plugin,'server',ctx)
const seed={interviews:{title:'Interviews',minutes:120},notes:{title:'Notes',minutes:30}}
async function roam(){
 const server=await kindServer({root:plugin,name:'pi.html-widgets',server:facet},WidgetKind,ctx)
 try{
  const id=await server.thingIn(server.pi,'Schedule',{html:'<p>Schedule</p>'})
  const people=await Promise.all(['Ann','Ben','Cal'].map(name=>server.person(name)))
  await server.role(server.pi,id,{kind:'person',person:people[2].person},'viewer')
  const hold=(who,fn)=>server.holding(people[who],server.pi,id,fn)
  await hold(0,(ref,c)=>ref.changeState({ops:Object.entries(seed).map(([k,v])=>['s',[k],v])},c))
  return {
   read:who=>hold(who,async ref=>structuredClone(ref.widgetState.value.value)),
   edit:(who,base,row,key,value)=>hold(who,(ref,c)=>ref.changeState({ops:[['s',[row,key],value]]},c)).then(()=>true),
   reload:()=>server.reload(),close:()=>server.close()
  }
 }catch(e){await server.close();throw e}
}
function tandem(){
 const dir=mkdtempSync(join(tmpdir(),'tandem-schedule-'))
 let hub=openHub(dir)
 const close=()=>{hub.close();rmSync(dir,{recursive:true,force:true,maxRetries:3})}
 try{
  const user=({token})=>(action,b)=>hub.dispatch(action,b,token)
  const owner=user(hub.dispatch('create',{display:'Ann',name:'Schedule'}))
  const invite=(display,role)=>user(hub.dispatch('join',{display,code:owner('invite',{role}).code}))
  const actors=[owner,invite('Ben','editor'),invite('Cal','viewer')]
  const ref={task:owner('task',{title:'Schedule',body:'Review'}).id,base:1,epoch:1}
  const model={format:'tandem-app-1',id:'schedule',title:'Schedule',version:1,fields:[
   {id:'title',type:'text',label:'Title'},{id:'minutes',type:'number',label:'Minutes',min:0,max:1440}]}
  owner('appinstall',{...ref,seq:0,text:JSON.stringify(model),confirmed:true})
  const keys=new Map(),versions=new WeakMap()
  for(const [key,values] of Object.entries(seed)){
   const row=randomUUID()
   keys.set(row,key)
   owner('appsave',{...ref,version:1,row,rev:0,values})
  }
  return {
   read(who){
    const rows=actors[who]('app',ref).rows
    const snapshot=Object.fromEntries(rows.map(r=>[keys.get(r.id),r.values]))
    versions.set(snapshot,rows)
    return snapshot
   },
   edit(who,base,row,key,value){
    const {id,rev}=versions.get(base).find(r=>keys.get(r.id)===row)
    try{
     actors[who]('appsave',{...ref,version:1,row:id,rev,values:{...base[row],[key]:value},changes:[key]})
     return true
    }catch(e){
     if(e.status===403||e.status===409)return false
     throw e
    }
   },
   reload(){hub.close();hub=openHub(dir)},close
  }
 }catch(e){close();throw e}
}
// Freeze the same two reads before applying A then B. This fixes delivery order without racing a timer.
async function exercise(adapter){
 const live=await adapter()
 try{
  assert.deepEqual(await live.read(0),seed)
  async function pair(row,key,value,aMinutes){
   const [a,b]=await Promise.all([live.read(0),live.read(1)])
   assert.deepEqual(a,b)
   assert.equal(await live.edit(0,a,'interviews','minutes',aMinutes),true)
   const accepted=await live.edit(1,b,row,key,value)
   const state=await live.read(0)
   assert.deepEqual(await live.read(1),state)
   return {accepted,minutes:state.interviews.minutes,secondValue:state[row][key]}
  }
  const distinctRows=await pair('notes','minutes',40,150)
  const sameRowDistinctFields=await pair('interviews','title','Six interviews',180)
  const sameField=await pair('interviews','minutes',210,195)
  const view=await live.read(2)
  const viewerEditedState=await live.edit(2,view,'notes','minutes',45)
  const saved=await live.read(0)
  assert.equal(saved.notes.minutes,viewerEditedState?45:40)
  await live.reload()
  const persisted=await live.read(1)
  assert.deepEqual(persisted,saved)
  return {distinctRows,sameRowDistinctFields,sameField,viewerEditedState,persisted}
 }finally{await live.close()}
}
const repetitions=3
const results=[]
for(let n=0;n<repetitions;n++)results.push({tandem:await exercise(tandem),roam:await exercise(roam)})
for(const result of results)assert.deepEqual(result,results[0])
console.log(JSON.stringify({fixture:'schedule-v1',repetitions,providerCalls:0,node:process.version,
 tandem:JSON.parse(readFileSync(new URL('../package.json',import.meta.url))).version,
 roam:version,results},null,2))
