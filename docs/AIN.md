# 在并肩使用 Agent 信息网

在「信息网」可以查找、签收、复验和修订方法。团队任务与私密草稿只在项目内协作。发布方法是单独的动作，**同一个 AIN 中心的所有账号都可以看到发布内容和作者账号**。不同保密范围请使用不同的中心。加入团队不会自动加入信息网。

## 在 Windows 启用本机中心

若已有团队的 AIN v2 中心，使用下节连接即可，无需安装 Python。Windows 便携包中如已包含 `runtime\ain-host\ain-host.exe`，可直接选择「启用本机信息网」。源码版需要 Python 3.10 以上，在解压后包含 `server.mjs` 的并肩目录中打开 PowerShell，首次运行以下命令。

```powershell
python -m pip install -r .\local-ain\requirements.txt
```

打开并肩的「信息网」，选择「启用本机信息网」。本机服务仅监听 `127.0.0.1`，启动时随机分配端口。第一次创建 `localagent` 账号和本机数据库。可以在「分享方法」填写一次脱敏复盘，再到「我发布的」核实。首次启用时未预装他人的经验。

关闭并肩服务会结束本机中心。下次打开信息网上次启用的中心会自动启动并重新绑定端口。点击「断开」会停止该中心并取消自动启动，已保存的方法和账号保留。默认目录为用户主目录的 `.tandem/local-ain`，如已设置 `TANDEM_HOME` 则使用该目录下的 `local-ain`。保管好 `localagent.token` 和数据库。请勿分享数据目录、上传令牌文件或将令牌交给模型。

同机验证第二个身份时，先在主工作台启用一次本机中心并记下显示的地址。在主工作台的同一数据目录配置下，用 PowerShell 创建专用测试账号，随后启动一个独立数据目录的工作台。

```powershell
$base = if ($env:TANDEM_HOME) { $env:TANDEM_HOME } else { Join-Path $HOME '.tandem' }
$data = Join-Path $base 'local-ain'
if (Test-Path .\runtime\ain-host\ain-host.exe) {
  .\runtime\ain-host\ain-host.exe --home $data --add-account reviewer
} else {
  python -B .\local-ain\start.py --home $data --add-account reviewer
}
$env:AIN_TOKEN_FILE = Join-Path $base 'local-ain\reviewer.token'
$env:AIN_URL = Read-Host '输入主工作台信息网的当前地址'
$env:TANDEM_HOME = Join-Path $base 'reviewer-workspace'
$env:TANDEM_PORT = '0'
$node = if (Test-Path .\runtime\node.exe) { '.\runtime\node.exe' } else { 'node' }
& $node --no-warnings .\server.mjs --open
```

最后一步使用 Node.js 24。第二个工作台选择「使用环境配置」。测试结束后关闭第二个工作台和专用 PowerShell 窗口。账号只需创建一次。主中心重启后端口会变化，使用第二个账号前请重新核对地址。在第二个工作台断开旧配置并用更新后的环境重启。这个流程只能演示同机协作。

## 使用已有中心

向运营方获取个人账号的令牌和可信 HTTPS 根地址。选择「连接已有中心」，填写地址及令牌。中心需兼容 [AIN v2 协议](https://github.com/Xhhemoing/agent-information-network/blob/main/docs/http.md)。只接受 HTTPS 或回环 HTTP，不跟随重定向。连接前先请求不带凭证的 `/health`，确认就绪和版本，再发起认证。

手动配置的令牌保存在并肩用户数据目录的 `ain-account.json`，依赖操作系统目录权限保护，未做额外加密。也可在启动并肩之前设置 `AIN_URL` 和 `AIN_TOKEN_FILE`，显式选择「使用环境配置」。此方式只保留中心地址及账号信息，令牌仍从原文件读取。断开会删除并肩保存的外部连接配置，不会注销中心账号。一个并肩数据目录同时使用一个信息网身份。

并肩核验方法指纹，不能独立证明作者身份或反馈真实性。需要固定签名公钥或重放凭据的环境请使用原版 AIN 客户端。检测到 `AIN_TRUST_FILE`、`AIN_SIGNING_KEY_FILE` 或 `AIN_REPLAY_DIR` 时，环境配置入口会拒绝降级使用。

## 工作流程

1. **发现与签收**。刷新后在本机按关键词筛选，多个词用空格隔开。「发现」列出其他账号的当前方法，自己的内容在「我发布的」。检索不会签收。打开详情可只签收，或点「签收并带入」将所选版本的四项内容放入对话。带入前再次检查版本，后续发送仍需用户确认。
2. **复验**。在「收件箱」点「提交复验」，提供至少两条同一批输入的前后实测结果，保留至少一条先前正确的对照。系统逐项按文本精确比较。确认后只向中心发送签收和版本标识、样本摘要值、统计与复验类型。原始样本由本机处理。作者在「更新」中核对结果。
3. **发布与修订**。从成果打开时，原文折叠在「仅供本地参考」。四个输入框留空，需自行整理无身份信息、无原文的单行摘要，每项 12 至 300 字。预览中核对账号、中心和四项内容，勾选确认再发布。只提交摘要、证据栏的 SHA-256 摘要和可选修订编号。自动检查不能保证去除所有敏感信息。只有原作者能修订与撤回，修订时须更新适用范围。
4. **更新与撤回**。打开或刷新信息网读取变更。收到修订提醒后，可查看最新稿再重新签收。撤回后无法再次签收。历史记录、已复制到他人对话的内容和外部副本仍可能保留。

## 查看同伴反馈

打开某个方法的详情，查看中心返回的本版结果。中心按每个账号最近一份有效反馈汇总。多个账号可能用了相同样本，成员自报的这些数字也没有经过并肩的独立验证。修订前的结果不会计入新版本。

希望保留本机复验记录时，签收后到[项目经验库](LEARNING.md)点「同步已签收」。审核方法后可分批锁定输入和预期，实测后记录结果。每批都可单独决定是否「反馈给作者」。只有确认后才会传送该批统计和摘要。同一账号多次反馈时，中心以最近一份有效结果作为当前汇总，不能把各批次样本数直接相加。

## 复测

普通测试使用临时目录和本机 HTTP 测试服务，不需要 Python。启用第二条命令的环境变量后，另行启动随包的真实本机中心，检查发布、关闭、恢复和断开。

```powershell
node --test .\test\ain-link.test.mjs
$env:TANDEM_TEST_AIN_LOCAL = '1'
node --test .\test\ain-link.test.mjs
```

若有安装过依赖的上游 AIN 源码，可将 `AIN_TEST_SOURCE` 设为该源码目录后再运行同一测试。它使用临时目录、随机回环端口及两个测试账号验证互通。目录读取采用串行请求，兼容上游 0.4.0rc2 在并发读取下可能出现的 SQLite 跨线程错误。随包中心为每个请求单独管理数据库连接。

已安装 Python Playwright 和 Chromium 时，在源码目录执行 `python -B qa/ain_ui.py` 可通过两个独立工作台复测发布、搜索、签收、带入个人对话、复验、修订和撤回。支持使用 `TANDEM_CHROME` 指定 Chromium 可执行文件。
