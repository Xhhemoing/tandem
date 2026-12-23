# 多角色独立运行时

一个进程为多位组员排队，按角色分开授权，同时运行多个独立 Worker。它只连接已有工作台的本机接单接口。可以用自己的 JSONL 客户端，也可以为某些角色选择已有的本机模型入口。运行时不安装服务、不修改 IDE、不开放端口。

使用 Node.js 24 或更高版本。独立包只需同目录的 `runtime.mjs`、`worker.mjs`、`engines.mjs`。Windows 便携版也可将下文的 `node` 换为 `.\runtime\node.exe`。

## 从两人并行开始

1. 在工作台选择「自主组队」，把协调者、执行者、复核者先都设为「外部接单」。例如设两名执行者，一位只有写作能力，另一位只有复核能力。将并行上限设为 2，目标填写「为六场访谈排期，核对总时长」。启动组队。
2. 在工作台给协调者手工填入下列计划，让两个步骤同时就绪。
3. 在这次会话的「组员凭据」中，分别为两名执行者签发独立的限时凭据。角色名只用于本机选配，真正可读范围由凭据控制。请勿把凭据写入配置文件、命令参数、项目或聊天。
4. 新建 `team.json`。运行 `node runtime.mjs sample` 查看完整示例，也可以直接使用下方配置。首次运行用 `--once`，清单处理完即退出。持续等待新工作时删去这个参数。

协调者手动结果

```json
{"steps":[{"name":"写作","skill":"writing","task":"起草六场访谈的日程说明。","needs":[]},{"name":"核算","skill":"audit","task":"按每场半小时核算时长。","needs":[]}]}
```

team.json

```json
{
  "seconds": 900, "parallel": 2, "limit": 4,
  "roles": [
    {"id":"writer","engine":"stdio","allow":["stdio"],"limit":2},
    {"id":"audit","engine":"stdio","allow":["stdio"],"limit":2}
  ]
}
```

在可信的 PowerShell 7.1 或更新版本中，地址换成签发凭据时显示的地址。每个角色的私密环境变量名是 `TANDEM_WORKER_` 加上大写角色标识，再加 `_TOKEN`。下面的命令只在本次运行中保留这些变量。执行时不要开启控制台录制或日志。

```powershell
$env:TANDEM_WORKER_ADDRESS = 'http://127.0.0.1:43968'
try {
  $env:TANDEM_WORKER_WRITER_TOKEN = Read-Host '写作组员凭据' -MaskInput
  $env:TANDEM_WORKER_AUDIT_TOKEN = Read-Host '核算组员凭据' -MaskInput
  node --no-warnings runtime.mjs start team.json --once
} finally {
  Remove-Item Env:TANDEM_WORKER_WRITER_TOKEN, Env:TANDEM_WORKER_AUDIT_TOKEN, Env:TANDEM_WORKER_ADDRESS -ErrorAction SilentlyContinue
}
```

## 回填和复核

`stdio` 为受信任的本机客户端提供 UTF-8 JSONL，每个事件占一行。先收到 `started`。两个角色都会收到 `task`，到达顺序可能变化。根据各自的 `prompt` 生成结果，把三项标识 `id`、`step`、`attempt` 原样抄回所属步骤。注意回填需要的是运行时输出的完整标识，以下仅为示意。

```jsonl
{"type":"task","id":"0123456789abcdef0123456789abcdef","role":"audit","step":"example","attempt":1,"prompt":"六场访谈，每场半小时。"}
{"type":"result","id":"0123456789abcdef0123456789abcdef","step":"example","attempt":1,"text":"六场共 180 分钟，未含整理和休息。"}
```

收到 `submitted` 才表示工作台已确认提交。写作和核算都交齐后，回工作台手工完成复核。也可以给复核者签发独立凭据并配置第三个角色，让它在分工完成后领取复核步骤。只想处理单个角色时可直接使用[单进程 Worker](WORKER.md)。

`task` 包含完整提示，勿将标准输出重定向到公共日志。优先通过可信客户端的管道回传长文。一个结果最多 180000 字符，换行写成 JSON 转义格式。未知标识、格式错误或重复回填会停止本次运行，避免错发。

## 在第二个终端控制

同一系统账户、同一状态目录下执行，控制命令不需要工作台凭据。

```sh
node --no-warnings runtime.mjs status
node --no-warnings runtime.mjs pause writer
node --no-warnings runtime.mjs resume writer
node --no-warnings runtime.mjs stop
```

- `status` 显示运行状态、已启动步骤数、各角色剩余工作情况、当前工作、已提交数与需要核实的记录。队列长度是最近一次轮询看到的候选数，工作台仍是待办的唯一来源。
- `pause` 只阻止后续领取，已启动工作继续。停止运行时也可按 Ctrl+C 或从标准输入发送一行 `{"type":"stop"}`。停止会通知活跃子进程退出，已经送达的请求无法撤回。进程退出不会结束工作台的值班，也不会撤销其他客户端的凭据。
- 启动时限为 1 至 28800 秒，整个运行与各角色上限均为 1 至 20 步，每次启动任务进程就扣一次。每个角色一次只处理一项。1 至 8 个角色，总并发 1 至 4。角色标识以小写英文字母开头，只用小写字母、数字和下划线，最多 24 字符。多角色以轮转方式排队。
- `--once` 清空当前可用待办后退出。默认前台持续运行，约每 1.3 秒检查待办。未授权、断线或执行失败时，该角色停止接单，其余角色可继续。重大错误、未知提交或错误输入的退出码为 1。需要时重新检查凭据再启动。

## 热切换执行者

将写作角色配置为 `{"id":"writer","engine":"stdio","allow":["stdio","ollama"],"limit":2}`，且此次启动追加 `--approve-model`，才可在控制终端执行以下命令。

```sh
node --no-warnings runtime.mjs engine writer ollama
node --no-warnings runtime.mjs engine writer stdio
```

更改只影响之后新领取的工作。重新启动读取原始配置，不继承上次切换或模型授权。可选入口只有 `stdio`、`ollama`、`pi`、`claude` 和 `codex`。不接受自定义命令行。模型模式会自动把结果交回当前步骤，可能将提示发送到服务商并产生费用。步骤限额不能限制模型内部请求次数与金额。回填也可能触发工作台之前批准的其他模型步骤。

## 断点、停止与恢复

- 运行时在用户目录的 `.tandem-runtime` 创建本机 SQLite 状态库。可用 `TANDEM_RUNTIME_HOME` 指定同一台机器上的私有目录，控制命令也需使用相同目录。禁止把多个状态目录当作同一组任务的热备。
- 同目录只允许一个运行时。启动子进程前先写入检查点，按项目、任务、步骤、轮次去重。数据库记录步骤编号、轮次、角色、执行者、状态、时间与配额等元数据，不写入凭据、项目名、提示或答案。保护好该目录。
- 重启时重新查询工作台，尚未启动的可用工作能继续。发生崩溃、停止时仍在执行或提交回执不明确的步骤进入 `review`，不会自动重发。同目录切换角色、凭据或端口也不会绕过此记录。状态库不恢复模型进程内部上下文。
- 先用 `status` 核对 `review`，再去工作台按步骤和轮次检查结果。确认后运行 `node runtime.mjs resolve 记录ID`，只将该条标为已核对，仍保留防重标记。确需重做时，请在工作台创建新轮次或手动处理。不要通过删除状态库重复启动旧轮次。
- 重启工作台会使原凭据失效。接单锁可能持续到本次运行时限或凭据到期。需要人工接管时应先停止进程、核对交付并撤销旧凭据。其他账户、其他状态目录或独立客户端仍需依靠工作台的步骤占用保护。
- 只在可信本机使用。模型进程依然以当前系统账号运行，可能继承其他环境变量。配置中的执行者白名单和本机接单授权均不提供操作系统隔离。

## 源码实测

`node --no-warnings --test test/runtime.test.mjs test/worker.test.mjs` 运行临时工作台并发接单、提交复核、进程中断和回执丢失等测试。命令行模型测试只使用隔离的本机替身，不连接真实模型。
