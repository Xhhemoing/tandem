import {required} from './store.mjs'
import {traceKey} from './ain-link.mjs'
import {randomUUID} from 'node:crypto'

const windowMs=30*86400000
const fresh=(at,time)=>Number.isFinite(at)&&at<=time+300000&&time<at+windowMs
const pass=c=>c.fixed>0&&c.held>0&&!c.broken&&!c.missed
const blocked='方法或复验记录已变化、过期或暂停，请重新核对。'
function localExpiry(row,time){
 const groups=new Map()
 let until=0
 for(const batch of row.batches){
   const at=Date.parse(batch.at)
   if(!fresh(at,time)||!pass(batch.counts))continue
   const k=batch.source==='automatic'?JSON.stringify([batch.engine,batch.model]):'manual'
   const times=groups.get(k)||[]
   times.push(at+windowMs)
   groups.set(k,times)
   times.sort((a,b)=>b-a)
   if(times.length>=2)until=Math.max(until,times[1])
 }
 return until
}
export function networkLearning({ain,all,lookup,present,sync,hubKey,match,digest,proofOf,contextual,put}){
 // Expiring offers never reach the job snapshot. Active crews keep only an
 // evidence digest so later guards survive a restart without a reusable offer.
 const offers=new Map()
 function offer(project,row,stamp,query){
   const time=Date.now()
   for(const [key,o] of offers)if(o.until<=time)offers.delete(key)
   if(offers.size>=256)offers.delete(offers.keys().next().value)
   const ticket=randomUUID(),goal=digest(query)
   offers.set(ticket,{project,id:row.id,stamp,goal,until:time+600000})
   return {id:row.id,version:row.version,ticket,goal}
 }
 async function connection(){
   const c=await ain.call('status')
   if(!c.connected)throw Error('请先连接信息网。')
   return c
 }
 function choose(project,c,card){
   return {publication:card.id,stamp:digest([project,hubKey(c),c.connection,card.id,card.author,card[traceKey]?.fingerprint,card.lesson])}
 }
 async function catalog(){
   const c=await connection()
   const snapshot=await ain.call('snapshot',{connection:c.connection})
   const items=snapshot.catalog.filter(card=>card.author!==c.name&&card.policy==='trial'&&!card.replaced)
   return {c,items}
 }
 async function discover(project,b){
   const {c,items}=await catalog()
   const query=String(b.query||'').trim()
   const rows=all(project).filter(r=>r.origin==='ain'&&r.source.scope===hubKey(c))
   const list=items.map(card=>{
     const {score,hits}=match(card,query),{fingerprint,created}=card[traceKey]||{}
     const imported=rows.find(r=>r.source.id===card.id)
     const proof=imported&&proofOf(imported)
     return {author:card.author,lesson:card.lesson,received:!!card.received,
       ...(proof?.groups.length?{local:proof.groups[0],level:proof.level}:{}),
       ...(imported?{method:imported.id,status:imported.status}:{}),community:card.community,selection:choose(project,c,card),
       fingerprint:fingerprint?.slice(0,12),published:created,score,hits}
   }).filter(v=>!query||v.score>0&&!['dismissed','paused'].includes(v.status))
   // Local results break relevance ties. Peer totals are a hint, never proof.
   const risk=item=>Number(!!(item.community?.regressions||item.community?.counts.missed||
     ['mixed','warning'].includes(item.level)||['paused','dismissed'].includes(item.status)))
   const benefit=item=>item.level==='reproduced'?2:['paired','split'].includes(item.level)?1:0
   list.sort((a,b)=>risk(a)-risk(b)||b.score-a.score||benefit(b)-benefit(a)||
     (b.community?.receivers||0)-(a.community?.receivers||0))
   return {items:list.slice(0,30),total:list.length,hub:c.url,account:c.name}
 }
 async function receive(project,b){
   if(b.confirmed!==true)throw Error('请确认签收并引入本机项目。')
   const {c,items}=await catalog(),selection=b.selection
   const item=items.find(x=>x.id===selection?.publication)
   if(!item||choose(project,c,item).stamp!==selection.stamp)throw Error('项目、信息网方法或账号已变化，请重新核对。')
   if(!item.received)await ain.call('receive',{connection:c.connection,id:item.id})
   await sync(project,true,item.id,c.connection)
   const row=all(project).find(x=>x.origin==='ain'&&x.source.scope===hubKey(c)&&x.source.id===item.id)
   if(!row||row.status==='stale')throw Error('无法引入，请同步并检查版本和容量。')
   if(b.trial===true){
     if(row.status!=='pending'||!row.descriptor)throw Error('请打开项目中的现有记录，或重新核对签收。')
     return {row:present(project,put(project,{...row,status:'trial',trial:true}))}
   }
   return {row:present(project,row)}
 }
 async function inspect(project,row){
   const c=await connection()
   if(row.origin!=='ain'||row.source.author===c.name||!row.descriptor||row.source.scope!==hubKey(c))
     throw Error('请在原账号下签收他人的方法并同步，再核对来源。')
   const trace=await ain.call('verifySource',{connection:c.connection,id:row.source.id,[traceKey]:row.descriptor})
   if(lookup(project,row.id).rev!==row.rev)throw Error(blocked)
   const time=Date.now(),proof=proofOf(row)
   const latest=new Set(),peers=[]
   let risk=false
   const reports=trace.reports.map(({actor,at,counts,mark,mode})=>{
     const own=actor===c.name,recent=fresh(at,time)
     const good=recent&&pass(counts)
     if(counts.broken||counts.missed)risk=true
     if(!own&&good&&!latest.has(mark)){peers.push(at+windowMs);latest.add(mark)}
     return {at,counts,mode,own,recent,passed:good,evidence:mark.slice(0,12)}
   })
   peers.sort((a,b)=>b-a)
   const until=localExpiry(row,time)
   const basis=until?'local':peers.length>=2?'peers':''
   const reason=row.status!=='approved'?'请先在本机审核并保留。':
     ['warning','mixed'].includes(proof.level)?'本版本机有退步或未解决的样本。':
     risk?'本版仍有退步或未解决的账号反馈。':
     !basis?'近 30 天需本机同来源两批通过，或两个其他账号各自最近一批通过。':''
   const expires=until||peers[1]
   const stamp=digest([project,row.id,row.version,row.source.scope,row.descriptor,row.approvedAt,row.batches,
     trace.fingerprint,trace.reports,basis,expires])
   return {author:row.source.author,hub:c.url,lesson:row.lesson,version:row.version,basis,others:peers.length,
     reports,fingerprint:trace.fingerprint.slice(0,12),published:trace.published,updated:!!trace.prior,
     expires,eligible:!reason,reason,stamp}
 }
 async function checked(project,row){
   try{return await inspect(project,row)}
   catch(e){return {author:row.source.author,lesson:row.lesson,version:row.version,eligible:false,reason:e.message||blocked,reports:[]}}
 }
 async function candidates(project,b){
   const query=required(b.query,5000)
   const list=all(project).filter(r=>r.origin==='ain'&&r.descriptor&&r.status==='approved')
     .map(row=>({row,...match(row,query)})).filter(x=>x.score>0).sort((a,b)=>b.score-a.score)
   const items=[]
   for(const {row,hits} of list.slice(0,4)){
     const {stamp,...info}=await checked(project,row)
     if(info.eligible)info.selection=offer(project,row,stamp,query)
     items.push({...info,hits})
   }
   return {items:items.sort((a,b)=>Number(b.eligible)-Number(a.eligible)),total:list.length}
 }
 async function networkMethod(project,selection,goal,start=false){
   if(selection?.confirmed!==true)throw Error('请确认将选择的信息网方法交给本次全体组员。')
   if(selection.goal!==digest(goal))throw Error('目标已变化，请重新核对信息网方法。')
   const ticket=offers.get(selection.ticket)
   const expired='这次选择已失效，请重新查找并选用信息网方法。'
   if(!ticket||ticket.project!==project||ticket.id!==selection.id||ticket.goal!==selection.goal||ticket.until<=Date.now())
     throw Error(expired)
   const row=lookup(project,selection.id)
   if(row.version!==selection.version||!match(row,goal).score)throw Error(blocked)
   const info=await inspect(project,row)
   if(!info.eligible||info.stamp!==ticket.stamp)throw Error(info.reason||blocked)
   if(ticket.until<=Date.now()||offers.get(selection.ticket)!==ticket)throw Error(expired)
   if(start)offers.delete(selection.ticket)
   const item=contextual(row)
   item.network={stamp:info.stamp}
   item.text+='\n信息网来源已核对。'+(info.basis==='local'?'本机近 30 天同来源两批通过。':
     '近 30 天有至少两个其他账号报告通过，未经独立审计。')+'仅作参考，不能替代本次核实。'
   return item
 }
 async function guardMethods(project,methods){
   // A slow remote lookup can overlap a local pause. Re-read local references last.
   for(const method of [...methods].sort((a,b)=>Number(!!b.network)-Number(!!a.network))){
     const row=lookup(project,method.id)
     if(row.status!=='approved'||row.version!==method.version)throw Error(blocked)
     if(method.network){
       const info=await inspect(project,row)
       if(!info.eligible||info.stamp!==method.network.stamp)throw Error(blocked)
     }else if(row.origin!=='local'||proofOf(row).level!=='reproduced')throw Error('组队引用的方法已变更或暂停，请重新组队。')
   }
 }
 return {discover,receive,candidates,checked,networkMethod,guardMethods}
}
