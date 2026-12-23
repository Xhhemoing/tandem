import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {createHash} from 'node:crypto'
import {spawn} from 'node:child_process'
import {EventEmitter,once} from 'node:events'
import {PassThrough} from 'node:stream'
import {createInterface} from 'node:readline'
import {tmpdir} from 'node:os'
import {mkdir,mkdtemp,rm,writeFile,readFile} from 'node:fs/promises'
import {join} from 'node:path'

const lesson={
  problem:'同一批样本的成功标志为何没有揭示错误结果？',
  method:'对每组输入分别验证预期值与实际结果，并保留对照。',
  evidence:'三项输入中修正了两项错误，原本正确的一项保持正确。',
  limit:'此方法仅用于可以独立核对预期结果的输入。'
}
const token='local-fixture-secret-token'
const id='2'.repeat(32)
const digest=s=>createHash('sha256').update(s).digest('hex')
const inOrder=({evidence,limit,method,problem})=>({evidence,limit,method,problem})
function fingerprint(author,source,item){
  const encoded=JSON.stringify([author,source,inOrder(item)])
    .replace(/[^\x00-\x7e]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'))
  return digest(encoded)
}
async function local(t){
  const dir=await mkdtemp(join(tmpdir(),'ain-tandem-'))
  // Windows releases the SQLite file handles shortly after child termination.
  t.after(()=>rm(dir,{force:true,recursive:true,maxRetries:8,retryDelay:100}))
  const {ainLink}=await import('../ain-link.mjs')
  return {dir,call:ainLink(dir,{}),ainLink}
}
async function hub(t,replies={}){
  const seen=[]
  const server=createServer(async(req,res)=>{
    let raw=''
    req.setEncoding('utf8')
    for await(const chunk of req)raw+=chunk
    const parsed=raw?JSON.parse(raw):null
    seen.push({path:req.url,auth:req.headers.authorization,method:req.method,body:parsed})
    const reply=(value,status=200)=>{res.writeHead(status);res.end(JSON.stringify(value))}
    if(replies[req.url])return replies[req.url](reply,parsed,res)
    if(req.url==='/health')return reply({protocol:'v2',status:'ready'})
    if(req.url==='/v2/me')return reply({name:'author'})
    if(['/v2/inbox','/v2/updates/mine','/v2/discover'].includes(req.url))return reply([])
    return reply({},404)
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  return {url:'http://127.0.0.1:'+server.address().port,seen}
}
test('AIN confirms v2 before authenticating and never follows a redirect or leaks the token',async t=>{
  const {call}=await local(t)
  for(const url of ['http://example.org','https://alice@hub.local/','http://127.0.0.1/#auth','https://hub.local/some/path','https://hub.local/?key=test']){
    await assert.rejects(call('connect',{url,token}),/地址/)
  }
  const {url,seen}=await hub(t,{'/health':reply=>reply({status:'ready',protocol:'v1'})})
  await assert.rejects(call('connect',{url,token}),/v2/)
  assert.deepEqual(seen,[{path:'/health',method:'GET',auth:undefined,body:null}])
  const bounced=await hub(t,{'/v2/me':(_,body,res)=>{res.writeHead(302,{Location:url+'/leak'});res.end()}})
  await assert.rejects(call('connect',{url:bounced.url,token}),/连接|跳转/)
  assert.equal(seen.length,1)
  assert.equal((await call('status')).connected,false)
})
test('AIN persists the selected account locally, protects against stale tabs, respects explicit env opt-in',async t=>{
  const {call,dir,ainLink}=await local(t)
  const {url,seen}=await hub(t)
  const a=await call('connect',{url,token})
  assert.equal(a.connected,true)
  assert.equal(a.name,'author')
  assert.equal(seen[1].auth,'Bearer '+token)
  assert.equal(JSON.stringify(a).includes(token),false)
  assert.deepEqual(await ainLink(dir,{})('status'),a)
  await call('disconnect',{connection:a.connection})
  const path=join(dir,'test.token')
  await writeFile(path,token+'\n')
  const envLink=ainLink(dir,{AIN_TOKEN_FILE:path,AIN_URL:url})
  assert.deepEqual(await envLink('status'),{connected:false,envAvailable:true})
  assert.equal(seen.length,2)
  const b=await envLink('connect',{environment:true,url:'https://wrong.test'})
  assert.equal(b.url,url)
  assert.equal(JSON.stringify(b).includes(path),false)
  assert.notEqual(a.connection,b.connection)
  await assert.rejects(envLink('snapshot',{connection:a.connection}),/连接/)
  await writeFile(path,'rotated-token')
  await envLink('snapshot',{connection:b.connection})
  assert.equal(seen.at(-1).auth,'Bearer rotated-token')
})
test('AIN will only send four reviewed anonymous fields and a digest, never a project or source text',async t=>{
  const {call}=await local(t)
  const {url,seen}=await hub(t,{'/v2/publish':(reply,b)=>reply({author:'author',id,fingerprint:fingerprint('author',b.source,b.lesson)})})
  const {connection}=await call('connect',{url,token})
  const source=digest('private source')
  const payload={lesson,source,connection,project:'private project',text:'private text'}
  await assert.rejects(call('publish',payload),/确认/)
  for(const method of ['联系用户 foo@test.org 并转告处理结果。','原始命令含有 Bearer local-fixture-secret-token','这是使用 /home/owner/private 的文件。','不足长度','需要打开 https://example.org/app 取出原始数据。']){
    await assert.rejects(call('publish',{...payload,confirmed:true,lesson:{...lesson,method}}),/脱敏|字/)
  }
  assert.equal(seen.filter(r=>r.method==='POST').length,0)
  const post=await call('publish',{...payload,confirmed:true})
  assert.equal(post.id,id)
  assert.deepEqual(seen.at(-1).body,{lesson,source})
  assert.equal(seen.at(-1).path,'/v2/publish')
  await assert.rejects(call('withdraw',{connection,id}),/确认/)
  await assert.rejects(call('receive',{connection,id:'../me'}),/编号/)
})
test('AIN blocks corrupted catalog entries and ignores untrusted hub error content',async t=>{
  const {call}=await local(t)
  const {url}=await hub(t,{
    '/v2/discover':reply=>reply([{id,author:'author',source:digest('source'),policy:'trial',lesson,fingerprint:digest('corrupt')}]),
    '/v2/publish':reply=>reply({message:token},422)
  })
  const {connection}=await call('connect',{url,token})
  await assert.rejects(call('snapshot',{connection}),/指纹|校验/)
  await assert.rejects(call('publish',{connection,lesson,confirmed:true}),err=>!err.message.includes(token)&&/脱敏/.test(err.message))
})
test('AIN browser search excludes outdated methods and keeps author identity out of imported material',async()=>{
  const {filterLessons,material}=await import('../web/ain-link.js')
  const row={id,author:'author',policy:'trial',lesson}
  const items=[{...row,replaced:'new'},{...row,policy:'withdrawn'},row]
  assert.deepEqual(filterLessons(items,' 成功 预期 '),[row])
  assert.deepEqual(filterLessons(items,'没有这个关键词'),[])
  const draft=material(row)
  assert.equal(draft.includes('author'),false)
  assert.equal(draft.includes(id),false)
  assert.ok(Object.values(lesson).every(v=>draft.includes(v)))
  assert.throws(()=>material(items[0]),/版本/)
})
const trials=[
  {sample:'已通过',expected:'完整',before:'完整',after:'完整'},
  {sample:'漏项',expected:'拒绝',before:'完整',after:'拒绝'},
  {sample:'逾期',expected:'拒绝',before:'完整',after:'拒绝'}
]
test('AIN checks paired controls and sends only counts and commitments',async t=>{
  const {call}=await local(t)
  const source=digest('fixture'),fp=fingerprint('reader',source,lesson)
  const card={id,author:'reader',policy:'trial',source,lesson,fingerprint:fp,delivery:'b'.repeat(32)}
  const {url,seen}=await hub(t,{
    '/v2/inbox':reply=>reply([card]),
    ['/v2/'+id+'/effect']:(reply,body)=>reply({id,evidence:body.evidence,reviewer:'author',fresh:true})
  })
  const {connection}=await call('connect',{url,token})
  const body={connection,id,confirmed:true}
  await assert.rejects(call('feedback',{...body,trials:trials.slice(1)}),/对照/)
  await assert.rejects(call('feedback',{...body,trials:[trials[0],trials[0]]}),/重复/)
  const stats=await call('feedback',{...body,trials})
  assert.equal(stats.fixed,2)
  assert.equal(stats.held,1)
  assert.deepEqual(seen.at(-1).body,{delivery:card.delivery,fingerprint:fp,mode:'replay',evidence:stats.evidence,fixed:2,broken:0,held:1,missed:0})
})
if(process.env.AIN_TEST_SOURCE)test('real Python AIN v2: two accounts, feedback, revision, withdrawal',async t=>{
  const proc=spawn('python',['-B','-X','utf8','-u','-c',[
    'import sys,json,tempfile,pathlib',
    'from agentnet.demo import loopback',
    'from agentnet.hub import provision,create_app',
    'with tempfile.TemporaryDirectory() as temp:',
    '    tokens=[provision(pathlib.Path(temp),u) for u in ("alice","bob")]',
    '    with loopback(create_app(temp)) as url:',
    '        print(json.dumps([url,*tokens]))',
    '        sys.stdin.readline()'
  ].join('\n')],{cwd:process.env.AIN_TEST_SOURCE,windowsHide:true,timeout:40000,env:{...process.env,AIN_PAUSE:'0'}})
  proc.stderr.resume()
  const lines=createInterface({input:proc.stdout})
  const exit=once(proc,'close')
  t.after(async()=>{proc.stdin.end();await exit})
  const first=await lines[Symbol.asyncIterator]().next()
  if(first.done)throw Error('Cannot start AIN test hub')
  const [url,alice,bob]=JSON.parse(first.value)
  async function account(token){
    const {call}=await local(t)
    const {connection}=await call('connect',{url,token})
    return (action,p={})=>call(action,{connection,...p})
  }
  const a=await account(alice),b=await account(bob)
  const old=await a('publish',{lesson,confirmed:true})
  const state=await b('snapshot')
  assert.equal(state.catalog[0].id,old.id)
  assert.equal(state.inbox.length,0)
  await b('receive',{id:old.id})
  assert.equal((await b('snapshot')).inbox[0].lesson.method,lesson.method)
  await b('feedback',{id:old.id,trials,confirmed:true})
  assert.equal((await a('snapshot')).updates[0].fixed,2)
  const v2={lesson:{...lesson,limit:lesson.limit+'需要逐项独立复验。'},supersedes:old.id,confirmed:true}
  await assert.rejects(b('publish',v2),/权限|作者/)
  const current=await a('publish',v2)
  assert.equal((await b('snapshot')).updates[0].current,current.id)
  await assert.rejects(b('receive',{id:old.id}),/版本|更新/)
  await b('receive',{id:current.id})
  await a('withdraw',{id:current.id,confirmed:true})
  assert.equal((await b('snapshot')).updates[0].kind,'withdraw')
  await assert.rejects(b('receive',{id:current.id}),/撤回/)
})
async function fixtureLocalNetwork(t){
  const {localNetwork}=await import('../ain-local.mjs')
  const {call,dir}=await local(t)
  const path=join(dir,'local-ain','localagent.token')
  await mkdir(join(dir,'local-ain'))
  await writeFile(path,'z'.repeat(43))
  const launches=[]
  const launch=(url,location=path)=>localNetwork(dir,call,(cmd,args,opts)=>{
    const proc=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stdin:new PassThrough(),stderr:new PassThrough(),killed:false})
    proc.kill=()=>{proc.killed=true;proc.emit('exit',0);proc.emit('close',0)}
    launches.push({cmd,args,opts,proc})
    setImmediate(()=>proc.stdout.write(url+'\n'+location+'\n'))
    return proc
  })
  return {launch,dir,launches}
}
test('local AIN only starts after opt-in, ignores supplied URLs and rebinds after restart without persisting port or credential',async t=>{
  const {launch,dir,launches}=await fixtureLocalNetwork(t)
  const replies={'/v2/me':reply=>reply({name:'localagent'})}
  const a=await hub(t,replies),b=await hub(t,replies)
  const first=launch(a.url)
  assert.equal((await first.call('status')).connected,false)
  assert.equal(launches.length,0)
  const c=await first.call('startLocal',{url:b.url})
  assert.equal(c.name,'localagent')
  assert.equal(c.url,a.url)
  assert.equal(b.seen.length,0)
  assert.equal(launches.length,1)
  assert.equal(launches[0].opts.windowsHide,true)
  assert.ok(launches[0].args.includes('--home'))
  assert.ok(launches[0].args.includes('--port'))
  first.close()
  assert.equal(launches[0].proc.killed,true)
  assert.equal(a.seen.length,2)
  const second=launch(b.url)
  const d=await second.call('status')
  assert.equal(d.url,b.url)
  assert.notEqual(c.connection,d.connection)
  await assert.rejects(second.call('snapshot',{connection:c.connection}),/连接/)
  assert.equal(a.seen.length,2)
  const persisted=await readFile(join(dir,'ain-account.json'),'utf8').catch(()=>null)
  if(persisted!=null)assert.equal(persisted.includes('z'.repeat(43))||persisted.includes(b.url),false)
  const state=await second.call('disconnect',{connection:d.connection})
  assert.equal(state.connected,false)
  assert.equal(launches[1].proc.killed,true)
  second.close()
  const third=launch(a.url)
  assert.equal((await third.call('status')).connected,false)
  assert.equal(launches.length,2)
  third.close()
})
test('local AIN refuses unknown hosts or credential paths and will not replace a remote profile',async t=>{
  const {launch,launches}=await fixtureLocalNetwork(t)
  const h=await hub(t)
  const invalid=launch('https://outside.invalid')
  await assert.rejects(invalid.call('startLocal'),/本机/)
  assert.equal(launches[0].proc.killed,true)
  invalid.close()
  const l=launch(h.url,'/wrong/file')
  await assert.rejects(l.call('startLocal'),/本机/)
  assert.equal(h.seen.length,0)
  const state=await l.call('connect',{url:h.url,token})
  await assert.rejects(l.call('startLocal'),/断开/)
  assert.equal((await l.call('status')).connection,state.connection)
  l.close()
})
if(process.env.TANDEM_TEST_AIN_LOCAL==='1')test('packaged AIN starts, reopens a saved method and stops after explicit disconnect',async t=>{
  const {localNetwork}=await import('../ain-local.mjs')
  const {dir,call}=await local(t)
  const first=localNetwork(dir,call)
  t.after(()=>first.close())
  const a=await first.call('startLocal')
  assert.equal(a.name,'localagent')
  const posted=await first.call('publish',{lesson,confirmed:true,connection:a.connection})
  first.close()
  const second=localNetwork(dir,call)
  t.after(()=>second.close())
  const b=await second.call('status')
  assert.notEqual(a.connection,b.connection)
  const snap=await second.call('snapshot',{connection:b.connection})
  assert.equal(snap.catalog[0].id,posted.id)
  const disconnected=await second.call('disconnect',{connection:b.connection})
  assert.equal(disconnected.connected,false)
})
