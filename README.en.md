# Tandem · 并肩

**Run an agent team on your computer. Review the changes, decide what to keep, and check whether the same advice helps on the next task.**

[Windows x64 download](https://github.com/Xhhemoing/tandem/releases/download/v0.7.0-beta.1/Tandem-Windows-x64.zip) · [Release notes and checksums](https://github.com/Xhhemoing/tandem/releases/tag/v0.7.0-beta.1) · [Website](https://xhhemoing.github.io/tandem/) · [中文](README.md)

Tandem 0.7.0 is a public beta. The desktop interface is in Chinese. The walkthrough below includes the labels you will see. You can try the sample, guest review, and interactive plugins without a model account.

## Try the beta

[Try a review in two browsers](https://xhhemoing.github.io/tandem/#phone) with a fictional schedule. The phone reader works in English and Chinese. Use the [replication form](https://github.com/Xhhemoing/tandem/issues/new?template=try.yml) to tell us which step worked or failed. Keep real links and reply codes private.

The [SDK](docs/SDK.md) has two working mini-apps and a restricted programming language. [Worker checkpoints](docs/RUNTIME.md) support opt-in encrypted recovery from a process exit. Teams can approve a [peer method](docs/LEARNING.md) for a single run after checking its version and evidence. Peer reports are self-reported.

We tested how [Tandem and Pi Roam handle competing edits](docs/COMPARISON.md) using each product’s actual server components. The test covers shared state, roles and persistence. It makes no model calls.

## Start locally

**Windows x64** — Extract the entire portable archive and double-click `Desktop.cmd`. The archive includes Node.js and the optional local Agent Information Network (AIN) service. Use `Start.cmd` to open Tandem in your usual browser.

**From [source](https://github.com/Xhhemoing/tandem/releases/download/v0.7.0-beta.1/tandem.zip)** — Install Node.js 24 or newer and run the following from the directory containing `package.json`. No npm dependencies are needed for the workbench.

```sh
npm start
```

The default address is [127.0.0.1:43968](http://127.0.0.1:43968/). Keep the desktop port private. Closing the window leaves the service running. To stop it, use **项目管理 → 退出本机服务** (Project settings → Quit local service). Before upgrading, stop the old service and back up your entire `~/.tandem` directory. Upgrade a separately hosted team hub alongside its clients.

## Catch a scheduling mistake

Start in an empty project. The fictional team is created in a separate local project. This exercise requires no invitations, model calls, or feedback tracking.

| Click this label | What to do |
| --- | --- |
| **团队工作台 → 先用示例团队试一次** | Open the team workspace and try the sample. You can also use **内测反馈 → 打开示例团队** (Beta feedback → Open sample team). |
| **核对首轮访谈排期** | Open the proposal to check the first interview schedule. |
| **查看原文** | Read the original. It allocates 120 minutes for six 30-minute interviews. |
| **采纳提案** or **退回修改** | Accept the correction or request changes. Six interviews take 180 minutes. With 30 minutes of cleanup, a 14:00 start gives a 17:30 finish. |
| **经验库** | After accepting, inspect the suggested lesson. Edit the wording and remove private details before approving a reusable method. |

![The sample review shows the correction from 120 to 180 minutes and the revised finish time](docs/images/team.png)

## Ask someone to review one excerpt

As a task manager, open **邀请评审** (Invite reviewer) on the current task. **分享标题** and **分享内容** are prefilled. Edit both down to exactly what the guest should see. Pick **只读** (Read only) or **阅读并反馈一次** (Read and leave one response), choose an expiry, confirm the scope, then click **生成链接 → 复制链接** (Generate link → Copy link).

Send the link privately to one person. The first person to claim the link gets the review session. Their display name is self-reported. Guests see the selected title and text, with no membership or access to the team workspace. A comment cannot accept or publish a proposal. Use **撤回访问** to revoke access. Copies already taken remain with the recipient.

For a **cross-device copy** without a server, choose **分享方式 → 跨设备副本**. The QR code and link contain the excerpt. Anyone with the link can read it, so share only material you can give away permanently. The reader loads from GitHub Pages and unpacks the fragment locally. Ask the guest to send back the reply code. Paste it into **导入手机回执** and click **导入反馈**. You can stop accepting replies but cannot recall copies. For live, revocable access across devices use an [HTTPS team hub](docs/HUB.md). Keep the desktop service on loopback.

## Try an interactive plugin

1. Open **项目插件 → 预览审稿台** (Project plugins → Preview review desk). Type a fictional title under **稿件标题**. Click **收录** (Accept) or **退修** (Return for revision). Watch the counter change. Preview edits are temporary.
2. Click **安装到此项目** (Install in this project). You can leave every optional permission unchecked. Repeat an action and try **撤销上次操作** (Undo last action) to restore the previous saved state.
3. Go to **管理插件 → 固定到侧栏** (Manage plugin → Pin to sidebar). **导出声明** exports the definition and initial values. Check those defaults before sharing. Your current input, undo history, and grants stay local.

Use **让 Agent 制作** (Ask an agent to build one) to prepare a prompt for a custom tool. Review the prompt and choose a provider before sending. The [plugin format](docs/EXTENSIONS.md) supports conditions, typed state, progress bars, and groups of changes that succeed or fail together. Tandem controls the UI and actions. Imported plugins cannot run arbitrary scripts. Reading an excerpt from the composer and returning text to a draft each require separate permission and confirmation.

## Connect your agents

Open **自主组队** (Build a team). Choose a planner, workers, and a reviewer. Set the maximum number of tasks and the concurrency limit. Choose **外部接单** (External worker) for each role to try [a manual plan](docs/CREW.md). You can submit results by hand, including the final review.

The [standalone worker bundle](https://github.com/Xhhemoing/tandem/releases/download/v0.7.0-beta.1/Tandem-Worker.zip) connects to a running Tandem workbench on the same computer. It requires Node.js 24 or newer and works without an IDE. Inspect the multi-role configuration before starting any workers.

```sh
node --no-warnings runtime.mjs sample
```

Use **组员凭据** (Member credentials) to issue a short-lived token per role. Keep tokens out of files, chat, and shell arguments. The [runtime guide](docs/RUNTIME.md) includes a two-role example, private environment variables, and pause, resume, and recovery commands. Choose `stdio` for an existing JSONL client. The runtime checkpoints attempts and flags uncertain submissions for human review. Review those in the workbench before retrying. A [single worker](docs/WORKER.md) can also handle one role.

## Test a lesson on new inputs

In **经验库** (Lessons), open a reviewed method and choose **自动对照** (Automatic comparison). Enter 2–8 new inputs and independently checked answers. Select one runner, then open **预览请求** (Preview requests). Each case runs twice, once with the method and once without it. Expected answers stay local. Review what the runner will see before choosing **开始自动对照** (Start comparison). Providers may receive your inputs and the method, and may charge for calls.

A regression pauses recommendations. Track fresh batches separately for each method version. Small samples, provider changes, and exact text matching can affect the result. [Manual checks](docs/LEARNING.md) are available without a configured model. Publishing a method or sending feedback to an [AIN hub](docs/AIN.md) requires a separate action. Running the optional local AIN service from source requires Python and [its dependencies](local-ain/requirements.txt).

## Reproduce the offline workflow checks

Run from the source directory with Node.js 24 or newer.

```sh
node --no-warnings benchmark.mjs --json
```

The command uses a temporary profile and fixture inputs. It checks a crew correction, approval rules, and evidence handling. Inspect the individual cases and failures in the JSON. To repeat on the same machine, append `--repetitions 3`. Timings describe these local checks. Evaluating answer quality, user time saved, or provider costs requires a separate trial with live tasks.

## Data and feedback

Tandem stores project data and connection details locally in plaintext. Protect your OS account and backups. A local worker runs with your account's permissions. Model runners, shared teams, and an AIN hub each have their own access and data boundaries.

**内测反馈** (Beta feedback) offers opt-in local statistics and a blind comparison. You choose whether to export the summary. To [report a public issue](https://github.com/Xhhemoing/tandem/issues/new?template=beta.yml), use fictional inputs and describe the shortest steps to reproduce it. Keep logs, feedback files, account details, and private material out of public reports.
