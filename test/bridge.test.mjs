import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';

const bridge = fileURLToPath(new URL('../bridge.mjs',import.meta.url));
const task = {project:'proj',job:'job',step:'step-a',attempt:2,name:'课题',role:'复核',goal:'检查证据'};

async function mockGateway(t) {
  const home = await mkdtemp(join(tmpdir(),'tandem-bridge-'));
  const log = [];
  const server = createServer(async (req,res)=>{
    req.setEncoding('utf8');
    let text = '';
    for await (const part of req) text+=part;
    const body = JSON.parse(text);
    const reply = (data,status=200)=>{res.writeHead(status);res.end(JSON.stringify(data));};
    if (req.headers['x-tandem']!=='pickup-only') return reply({error:'token rejected'},403);
    log.push([req.url,body]);
    if (req.url==='/api/inbox') return reply({tasks:[task]});
    if (req.url==='/api/take') return reply({prompt:'接手 🧭\n核实结论。'});
    if (req.url==='/api/submit') return body.text==='expired' ? reply({error:'已提交'},400) : reply({ok:true});
    return reply({},403);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async ()=>{
    server.close();
    server.closeAllConnections();
    await rm(home,{force:true,recursive:true});
  });
  async function config(address) {
    await writeFile(join(home,'local.json'),JSON.stringify({address,pickup:'pickup-only'}));
  }
  const address='http://127.0.0.1:'+server.address().port;
  await config(address);
  async function call(args,input='',env={}) {
    const c = spawn(process.execPath,[bridge,...args],{
      env:{...process.env,TANDEM_HOME:home,...env},windowsHide:true,timeout:5000,
    });
    let out='',err='';
    c.stdout.setEncoding('utf8').on('data',data=>out+=data);
    c.stderr.setEncoding('utf8').on('data',data=>err+=data);
    c.stdin.end(input);
    const code = await new Promise((resolve,reject)=>c.on('close',resolve).on('error',reject));
    assert.ok(!(out+err).includes('pickup-only'));
    return {code,out:out.trim()?out.trim().split('\n').map(x=>JSON.parse(x)):[],err};
  }
  return {log,call,config,address,home};
}

test('an explicit local worker address only accepts a dedicated key and needs no access to the host profile',async t=>{
  const {address,call,home,log}=await mockGateway(t);
  assert.equal((await call(['list'],'',{TANDEM_WORKER_ADDRESS:address})).code,1);
  const env={TANDEM_WORKER_ADDRESS:address,TANDEM_WORKER_TOKEN:'pickup-only',TANDEM_HOME:join(home,'absent')};
  assert.equal((await call(['list'],'',env)).code,0);
  assert.equal((await call(['list'],'',{...env,TANDEM_WORKER_ADDRESS:'https://example.invalid'})).code,1);
  assert.equal(log.length,1);
});

test('CLI lists external tasks, reads one prompt and returns only its matching attempt',async t=>{
  const {call,log}=await mockGateway(t);
  const {project,job,...ref}=task;
  const request={project,job,step:task.step,attempt:2};
  assert.deepEqual((await call(['list'])).out,[{tasks:[ref]}]);
  assert.deepEqual((await call(['take',task.step])).out,[{step:task.step,attempt:2,prompt:'接手 🧭\n核实结论。'}]);
  assert.deepEqual(log.at(-1),['/api/take',request]);
  const input='## 结果 🪴\n- [ ] 继续验证\n';
  const result=await call(['submit',task.step,'2','分析师'],'\uFEFF'+input);
  assert.equal(result.code,0);
  assert.deepEqual(result.out,[{ok:true}]);
  assert.deepEqual(log.at(-1),['/api/submit',{...request,text:input,actor:'分析师'}]);
});

test('CLI rejects stale/wrong step and non-loopback discovery without writing',async t=>{
  const {call,log,config}=await mockGateway(t);
  assert.match((await call(['take','step'])).err,/唯一/);
  assert.match((await call(['submit',task.step,'1'],'old')).err,/重试/);
  assert.match((await call(['submit',task.step,'2'],'  ')).err,/结果/);
  await config('http://127.0.0.1:1@invalid.test');
  assert.match((await call(['list'])).err,/配置/);
  assert.deepEqual(log.map(x=>x[0]),['/api/inbox','/api/inbox']);
});

test('MCP negotiates, ignores notifications, limits calls to external tasks and survives errors',async t=>{
  const {call,log}=await mockGateway(t);
  const rpc=(id,method,params)=>JSON.stringify({id,jsonrpc:'2.0',method,params});
  const tool=(id,name,args)=>rpc(id,'tools/call',{name,arguments:args});
  const input=[
    rpc(1,'initialize',{protocolVersion:'2025-06-18'}),
    rpc(undefined,'notifications/initialized'),rpc(2,'tools/list'),
    tool(3,'tandem_list',{}),tool(4,'tandem_take',{step:task.step}),
    tool(5,'tandem_submit',{step:task.step,attempt:2,text:'expired'}),
    tool(6,'tandem_submit',{step:task.step,attempt:2,text:'交付',actor:'专家'}),
    tool(7,'backup',{}),tool(8,'tandem_list',{path:'/api/state'}),
    'invalid-json',rpc(9,'ping'),
  ].join('\r\n');
  const {code,out,err}=await call(['--stdio'],input);
  assert.equal(code,0,err);
  assert.deepEqual(out.map(x=>x.id),[1,2,3,4,5,6,7,8,null,9]);
  assert.equal(out[0].result.protocolVersion,'2025-06-18');
  assert.deepEqual(out[1].result.tools.map(x=>x.name),['tandem_list','tandem_take','tandem_submit']);
  assert.equal(JSON.parse(out[2].result.content[0].text).tasks[0].step,task.step);
  assert.equal(JSON.parse(out[3].result.content[0].text).attempt,2);
  assert.equal(out[4].result.isError,true);
  assert.equal(out[4].result.content[0].text,'已提交');
  assert.deepEqual(JSON.parse(out[5].result.content[0].text),{ok:true});
  assert.equal(out[6].error.code,-32602);
  assert.equal(out[7].result.isError,true);
  assert.equal(out[8].error.code,-32700);
  assert.deepEqual(out[9].result,{});
  assert.deepEqual(log.map(x=>x[0]),['/api/inbox','/api/inbox','/api/take','/api/inbox','/api/submit','/api/inbox','/api/submit']);
});
