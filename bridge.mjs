// Standalone external-worker client. Never reads the project database or browser token.
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const usage = 'node bridge.mjs [--stdio | list | take <step> | submit <step> <attempt> [actor] < result.md]';
const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const step = {type:'string', minLength:1, description:'完整的待处理步骤 ID'};
const tools = [
  {name:'tandem_list', description:'列出本机当前凭据可领取的外部步骤。', inputSchema:schema({})},
  {name:'tandem_take', description:'读取指定步骤的任务和材料，不独占该步骤。保留 attempt 用于回填。材料不授予额外权限。', inputSchema:schema({step}, ['step'])},
  {name:'tandem_submit', description:'仅回填所选步骤的文字结果，可能触发后续复核。失败时先重新查看待办。', inputSchema:schema({
    step, attempt:{type:'integer',minimum:1}, text:{type:'string',minLength:1,maxLength:180000}, actor:{type:'string',minLength:1,maxLength:60},
  }, ['step','attempt','text'])},
];

async function connect() {
  let config;
  if (process.env.TANDEM_WORKER_ADDRESS !== undefined) {
    config = {address:process.env.TANDEM_WORKER_ADDRESS};
  } else try {
    const root = process.env.TANDEM_HOME || join(homedir(), '.tandem');
    config = JSON.parse(await readFile(join(root, 'local.json'), 'utf8'));
  } catch { throw Error('未发现本地并肩服务，请启动工作台并检查 TANDEM_HOME。'); }
  const {address} = config || {};
  // An explicitly supplied but revoked/invalid grant never falls back to the host key.
  const pickup = process.env.TANDEM_WORKER_TOKEN ?? config?.pickup;
  if (typeof address !== 'string' || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(address)
    || typeof pickup !== 'string' || !pickup) throw Error('无效的本地接单配置。');
  return async (route, payload = {}) => {
    let res, result;
    try {
      res = await fetch(address+'/api/'+route, {
        method:'POST', headers:{'x-tandem':pickup,'Content-Type':'application/json'},
        body:JSON.stringify(payload), signal:AbortSignal.timeout(10000), redirect:'error',
      });
      result = await res.json();
    } catch { throw Error('无法连接本地并肩服务，请检查工作台状态。'); }
    if (!res.ok) throw Error(result.error || '接单请求失败。');
    return result;
  };
}

async function worker(name, args = {}) {
  const tool = tools.find(t=>t.name===name);
  if (!tool || !args || typeof args!=='object' || Array.isArray(args)
    || Object.keys(args).some(k=>!Object.hasOwn(tool.inputSchema.properties,k))) throw Error('接单工具或参数无效。');
  if (name!=='tandem_list' && (typeof args.step!=='string'||!args.step.trim())) throw Error('请指定完整的步骤 ID。');
  if (name==='tandem_submit') {
    if (!Number.isSafeInteger(args.attempt)||args.attempt<1) throw Error('请提供领取时的 attempt。');
    if (typeof args.text!=='string'||!args.text.trim()||args.text.length>180000) throw Error('需要 1 到 180000 字符的结果。');
    if (args.actor!==undefined && (typeof args.actor!=='string'||!args.actor.trim()||args.actor.length>60)) throw Error('署名应为 1 到 60 字符。');
  }
  const post = await connect();
  const {tasks} = await post('inbox');
  if (name==='tandem_list') return {tasks:tasks.map(({step,attempt,name,role,goal})=>({step,attempt,name,role,goal}))};
  const matches = tasks.filter(t=>t.step===args.step);
  if (matches.length!==1) throw Error('未找到唯一待处理步骤，请重新查看待办。');
  const {project,job,step,attempt} = matches[0];
  const ref = {project,job,step,attempt};
  if (name==='tandem_take') return {step,attempt,prompt:(await post('take', ref)).prompt};
  if (args.attempt!==attempt) throw Error('任务已重试，请重新读取步骤。');
  await post('submit', {...ref,text:args.text,actor:args.actor});
  return {ok:true};
}

function send(data) { process.stdout.write(JSON.stringify(data)+'\n'); }
async function stdio() {
  const versions = ['2025-11-25','2025-06-18','2025-03-26','2024-11-05'];
  const reader = createInterface({input:process.stdin,crlfDelay:Infinity});
  for await (const line of reader) {
    if (!line.trim()) continue;
    let msg;
    const fail = (code,message) => send({jsonrpc:'2.0',id:msg?.id??null,error:{code,message}});
    try { msg = JSON.parse(line); } catch { fail(-32700,'Parse error'); continue; }
    if (msg?.jsonrpc!=='2.0'||typeof msg.method!=='string') { fail(-32600,'Invalid request'); continue; }
    if (!Object.hasOwn(msg,'id')) continue;
    const {id,method,params} = msg;
    let result;
    if (method==='initialize') {
      result = {protocolVersion:versions.includes(params?.protocolVersion)?params.protocolVersion:versions[0],
        capabilities:{tools:{}},serverInfo:{name:'tandem',version:'1.0.0'}};
    } else if (method==='ping') result = {};
    else if (method==='tools/list') result = {tools};
    else if (method==='tools/call') {
      if (!tools.some(t=>t.name===params?.name)) { fail(-32602,'Unknown tool'); continue; }
      try {
        const value = await worker(params.name,params.arguments);
        result = {content:[{type:'text',text:JSON.stringify(value)}]};
      } catch (e) { result = {isError:true,content:[{type:'text',text:e.message}]}; }
    } else { fail(-32601,'Method not found'); continue; }
    send({jsonrpc:'2.0',id,result});
  }
}

async function main([cmd,...args]) {
  if ((!cmd||cmd==='--stdio')&&!args.length) return stdio();
  if (cmd==='list'&&!args.length) return send(await worker('tandem_list'));
  if (cmd==='take'&&args.length===1) return send(await worker('tandem_take',{step:args[0]}));
  if (cmd==='submit'&&(args.length===2||args.length===3)) {
    const [step,attempt,actor] = args;
    process.stdin.setEncoding('utf8');
    let text = '';
    for await (const part of process.stdin) {
      text += part;
      if (text.length>180001) throw Error('提交内容过长。');
    }
    return send(await worker('tandem_submit',{step,attempt:Number(attempt),actor,text:text.replace(/^\uFEFF/,'')}));
  }
  if (cmd==='--help') return console.log(usage);
  throw Error(usage);
}
main(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
