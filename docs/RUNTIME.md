# 多角色独立运行时

一个进程为多位组员排队，按角色分开授权，同时运行多个独立 Worker。它只连接已有工作台的本机接单接口。可以用自己的 JSONL 客户端，也可以为某些角色选择已有的本机模型入口。运行时不安装服务、不修改 IDE、不开放端口。

使用 Node.js 24 或更高版本。独立包需同目录的 `runtime.mjs`、`runtime-journal.mjs`、`runtime-watch.mjs`、`worker.mjs`、`engines.mjs`。Windows 便携版也可将下文的 `node` 换为 `.\runtime\node.exe`。

需要夜间执行、客户端卡住后自动恢复或定时启动时，直接看[跨日值守](#跨日值守)。普通 `start` 仍按旧配置运行，未确认的提交不会重发。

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

## 保存进度和完整成果

0.7 可以在独立 Worker 崩溃或主管进程突然退出后，接着最近一次已确认的进度继续。已有 0.6 配置与派发记录仍然有效。**默认不保存结果正文**。要保存，请先准备独立密钥，再按需开启以下模式。

| 启动选项 | 结果如何处理 |
| --- | --- |
| 默认 | 直接提交，状态库仅记录元数据。 |
| `--durable` | 允许客户端保存进度。收到完整结果后先加密写入，再尝试一次提交。 |
| `--durable --hold` | 加密暂存，不自动提交。适合需要人工复核、暂停后再交付或不想重跑昂贵步骤的任务。 |

用密码管理器生成 32 个随机字节，表示为 64 位小写十六进制，保存在安全位置。请勿复用接单凭据。状态目录和密钥需分开保管。密钥遗失后无法取回快照。下例延续前面的环境变量设置，在 PowerShell 中执行。

```powershell
$env:TANDEM_RUNTIME_KEY = Read-Host '运行时专用密钥' -MaskInput
node --no-warnings runtime.mjs start team.json --durable --hold --once
node --no-warnings runtime.mjs status
node --no-warnings runtime.mjs history
```

如果选择了模型，启动时仍须明确添加 `--approve-model`。模型内部尚未完成的推理无法恢复。模型返回完整答案后，主管进程先确认写入，Worker 才有权提交。保持 `--hold` 时只产生 `ready` 事件。提交某一步可能启动工作台之前已批准的后续任务，请在交付前核对。

### 让已有客户端保存中间成果

在收到 `task` 后，`stdio` 客户端可以多次回复 `checkpoint`，最后仍用 `result`。示例里的 `id`、`step` 和 `attempt` 应复制当前任务的真实值。每次提交完整的可恢复摘要，后一次会取代前一次。请避免填写口令、令牌和不需要的原始资料。

```jsonl
{"type":"checkpoint","id":"0123456789abcdef0123456789abcdef","step":"example","attempt":1,"seq":1,"text":"前四项已核对，累计 120 分钟。下一项从第五场开始。"}
```

序号从 1 开始逐次加 1，每步最多 1000 份，每份 1 到 32000 字符。请等到 `checkpointed` 返回对应序号再继续。未确认的进度可能丢失。重复或越序的输入会停止该次运行，保留上次有效进度。程序不会自动判断外部系统是否完成某个动作。涉及外部副作用时，请核查实际记录再继续。

### 在另一个进程接续

先退出原主管进程，必要时使用 `stop`。重新设置相同的 `TANDEM_RUNTIME_HOME`、密钥、工作台地址和相应角色的有效凭据。用 `status` 找到对应的 32 位记录 ID。下列命令按需要分别使用。

```sh
node --no-warnings runtime.mjs history ID
node --no-warnings runtime.mjs inspect ID --show
node --no-warnings runtime.mjs recover ID --confirm
node --no-warnings runtime.mjs deliver ID --confirm
```

- `history` 返回最近 50 条事件，按发生顺序显示。可以指定 ID。整体保留最近 2000 条事件，不包含输入和答案。防重记录独立保留。
- `inspect` 向本机标准输出显示解密后的最新进度或结果。请先关闭日志和屏幕录制。这个命令不会联系工作台。
- `recoverable` 表示可从已确认的客户端进度接续。执行 `recover` 后，工作台核对凭据、轮次、原提示与占用证明，轮换本轮接单锁，旧 Worker 的回填随之失效。新 `task` 附带 `resume.seq`、`resume.text` 和新的 `session`。**恢复期间每次回填必须原样附上这个顶层 `session`**，并从 `resume.seq + 1` 继续编号。恢复只启动一个标准输入输出客户端，最长 30 分钟，不会自动重启模型。最终答案一律先暂存。
- `ready` 表示完整答案尚未尝试提交。核对后用 `deliver` 单独交付一次。授权、提示或轮次失效时不提交，原结果保留。更新后的工作台可在原授权与本机恢复证明同时有效时接管旧锁。授权撤销后需重新签发。桌面服务重启或组队改派可能生成新轮次，此时只能手工核对旧结果，不会自动覆盖新工作。
- `review` 表示没有可安全接续的进度或已经尝试发送且回执未确认。**不会自动重发**。写入 `sending` 之后即使在发出请求前崩溃，也会保守地进入核对。已提交的结果会清理加密快照，只保留状态元数据。删除不能保证清除文件系统和备份中的旧副本。
- `resolve ID` 用于已人工核对的 `review`。放弃尚可恢复或交付的快照需另行执行 `discard ID --confirm`。两种操作都会删除该快照，保留防重标记。结束后在 PowerShell 执行 `Remove-Item Env:TANDEM_RUNTIME_KEY`，同时清除本次使用的接单凭据。

## 跨日值守

从 0.8 起，`watch` 可以守护主管进程、Worker 和你明确选中的本机 JSONL 客户端。适合能从检查点重算、没有外部副作用的任务。值守依赖一台持续开机、保持唤醒的电脑和同一工作台服务。没有安装后台服务、开机任务或定时器到系统中。

### 先做一次不收费的演练

在本机工作台新建一个使用外部接单的单人任务，输入几行带 `TODO` 和「待确认」的文字。给这个角色签发短期专用凭据。把下面的内容保存到独立的 `night.json`。

```json
{
  "seconds": 900, "parallel": 1, "limit": 1,
  "recoveries": 3, "idleSeconds": 120, "pollSeconds": 5, "inboxRetries": 2,
  "roles": [{"id":"writer","engine":"stdio","allow":["stdio"],"limit":1}]
}
```

在 PowerShell 7.1 或更新版本中运行。先核对地址，另用密码管理器生成并保管 64 位小写十六进制的运行时专用密钥。示例客户端只统计完整提示中有待办标记的行，结果包括提示中的任务说明。先将结果保留在本机，不自动交给工作台。

```powershell
node --no-warnings runtime.mjs sample-client | Out-File -Encoding utf8NoBOM -NoClobber inspect-lines.mjs
Get-Content -Encoding utf8 inspect-lines.mjs
$env:TANDEM_WORKER_ADDRESS = 'http://127.0.0.1:43968'
$env:TANDEM_WORKER_WRITER_TOKEN = Read-Host '接单凭据' -MaskInput
$env:TANDEM_RUNTIME_KEY = Read-Host '运行时专用密钥' -MaskInput
node --no-warnings runtime.mjs watch night.json --client inspect-lines.mjs --durable --once --hold
node --no-warnings runtime.mjs status
```

首次演练请用新目录，确保同名文件事先不存在。收到 `assigned`、`checkpointed`、`ready` 后，用前文的 `inspect ID --show` 在私密终端查看结果。按需要 `deliver ID --confirm` 或 `discard ID --confirm`。完成后清理环境变量。

```powershell
Remove-Item Env:TANDEM_WORKER_WRITER_TOKEN, Env:TANDEM_RUNTIME_KEY, Env:TANDEM_WORKER_ADDRESS -ErrorAction SilentlyContinue
```

### 设置时间与上限

- 值守总时长 `seconds` 为 1 至 259200 秒，包含等待、重试和执行。跨日可选 86400 或 259200。工作台另行签发 24 或 72 小时的组员凭据，凭据可提前撤销，两者均不会自动续期。工作台「自动接单」仍有自己独立的 8 小时上限。
- 需要晚些时候启动，可在配置顶层加 `"startAt":"2030-01-02T01:00:00Z"`，替换成本次时限内的未来 UTC 时间。可在 PowerShell 用 `[DateTime]::UtcNow.AddMinutes(10).ToString('yyyy-MM-ddTHH:mm:ssZ')` 生成。收到 `scheduled` 后，值守只等待和读取本机停止指令，到点才创建主管进程并查询工作台。错过时限会停止。
- 去掉 `--once` 可持续等新任务。每个新任务扣一次额度，接续沿用原任务额度。每个角色与总步骤各限 1 至 20，最多 4 个并发。每隔 `pollSeconds` 查询一次空闲角色，默认 5 秒，可设为 1 至 120 秒。有效任务完成后可立即查询下一步。
- 每步最多自动接续 `recoveries` 次，主管进程也有相同、独立的重启次数上限。默认 3，允许 1 至 5，等待依次为 0.5、1、2、4、8 秒。每次恢复会核对原步骤、轮次、客户端入口文件、凭据和提示，再用新的占用锁和 `session` 交接。不会因为更新了一次检查点而重置预算。
- 客户端每次收到任务或进度回执后须在 `idleSeconds` 内继续报告进度或返回结果，默认 900 秒，范围 1 至 28800。超时或异常退出时，只从已经写入的 `progress` 接续。没有检查点、输入顺序错误、提示改变、授权拒绝或达到上限时转人工核对。接单被拒不会自动改用其他角色。
- 保留 `--hold` 就只暂存结果。去掉它表示允许自动提交各自的最终答案，可能触发工作台中已批准的后续模型调用。完整结果在尝试提交前中断时留在 `ready`。已经进入 `sending` 却看不到回执时留在 `review`，值守不会重发。

### 接自己的客户端

`--client` 必须在命令行明确指定一个已检查的本机 `.mjs` 文件，最多 1 MiB。每项任务各有一个独立的 Node.js 进程。通过标准输入接收 `task` 和 `checkpointed`，通过标准输出每行发送一个 `checkpoint` 或 `result`，其他日志不能混入。接续时按前文的 `resume` 与 `session` 协议处理。不要依赖写出最终结果后的清理代码，值守收到结果后会结束客户端。

客户端收到完整提示和已保存进度。值守的标准输出仅显示事件与元数据。客户端只继承启动必需的系统、路径、临时目录和语言变量，不继承工作台凭据、运行时密钥、模型令牌等账号环境变量。运行时只允许 `stdio` 角色并拒绝 `--approve-model`。客户端本身是以本机用户权限运行的正常程序，**没有操作系统沙箱**。它可以访问你的文件、网络和本地账号。请仅运行可信脚本，同时检查它的依赖。值守只核对入口文件摘要，无法识别依赖变动。外部写入和收费调用可能在接续中重复，应由客户端实现幂等处理或使用人工确认。

### 暂停、停止和异常重启

- 在另一终端用 `status` 查看 `watch.state`、下一次重试时间、主管进程号 `supervisor`、已重启次数 `restarts`、累计接续次数 `recoveries` 以及 `pending` 中的步骤。时间均为 Unix 毫秒。等待自动接续的记录也会出现在 `recoverable` 中，此时无需手工接管。
- `pause writer` 阻止该角色领取新任务或启动下一次接续，当前任务继续。用 `resume writer` 恢复。用 `stop` 结束整个值守，发出的请求无法撤回。即使定时等待或重试期间也可停止。
- 主管进程被意外终止时，只要外层值守还活着就会在上限内自动重启。**外层值守本身退出**后，`status` 会显示 `interrupted`。工作台和凭据仍有效时，在相同目录、相同配置、相同入口文件、原密钥与各角色原凭据下，原命令追加 `--resume` 即可继续。总时限、已用额度、暂停和重试次数都沿用原值。举例为 `node runtime.mjs watch night.json --client inspect-lines.mjs --durable --once --hold --resume`。
- 整机或桌面服务重启会让原凭据失效。请先在工作台检查已交付内容和当前轮次。无法按原授权接续时执行 `stop` 终结中断的值守，按前文的单项核对流程处理快照。已停止、已结束或已超过时限的值守不能通过 `--resume` 恢复。

## 停止、重试与运行边界

- 运行时在用户目录的 `.tandem-runtime` 创建本机 SQLite 状态库。可用 `TANDEM_RUNTIME_HOME` 指定同一台机器上的私有目录，控制命令也需使用相同目录。禁止把多个状态目录当作同一组任务的热备。
- 同目录只允许一个运行时。启动子进程前先写入派发标记，按项目、任务、步骤、轮次去重。数据库明文记录编号、角色、执行入口、状态、时间与配额等元数据。开启持久模式时，将最新客户端进度或完整结果、目标标识和提示摘要使用 AES-256-GCM 加密保存。程序不把接单凭据、占用证明、原始提示或专用密钥写入状态库。保护好该目录。
- 默认网络故障会停止相应角色。可在 `team.json` 的顶层增加 `"inboxRetries": 2`，取值 0 至 3。仅运行时读取待办清单失败时，按 0.5、1、2 秒逐次等待重试。授权被拒、领取、模型调用和提交不适用此重试。查询等待也占用本次时限。
- 重启时重新查询工作台，尚未启动的可用工作能继续。切换角色、凭据或端口不会绕过已有记录。确需重做时，请在工作台创建新轮次或手动处理。不要通过删除状态库重复启动旧轮次。
- 重启工作台会使原凭据失效。接单锁可能持续到本次运行时限或凭据到期。需要人工接管时应先停止进程、核对交付并撤销旧凭据。其他账户、其他状态目录或独立客户端仍需依靠工作台的步骤占用保护。
- 只在可信本机使用。模型进程依然以当前系统账号运行，可能继承其他环境变量。配置中的执行者白名单和本机接单授权均不提供操作系统隔离。

## 源码实测

`node --no-warnings --test test/runtime.test.mjs test/worker.test.mjs` 运行临时工作台并发接单、提交复核、进程中断和回执丢失等测试。命令行模型测试只使用隔离的本机替身，不连接真实模型。
