# Tandem · 并肩

**Run an agent team on your computer. Review a proposed change with a teammate, decide what to keep and test whether the same advice helps on a new task.**

**0.8.0-beta.1** · [Windows x64 download](https://github.com/Xhhemoing/tandem/releases/download/v0.8.0-beta.1/Tandem-Windows-x64.zip) · [Release notes and checksums](https://github.com/Xhhemoing/tandem/releases/tag/v0.8.0-beta.1) · [English quickstart](docs/QUICKSTART-EN.md) · [中文](README.md)

## Try one review

The team has scheduled six half-hour interviews, starting at 14:00. Add 30 minutes for notes and the earliest finish is 17:30. Where is the break?

[Open the phone demo](https://xhhemoing.github.io/tandem/#phone), choose **Create sample link → Open as guest** and request a break. Copy the reply code back to the first tab and select **Check reply**. Keep the first tab open until you see your feedback. The sample needs no account, installation or model. Use only fictional details.

## What's new in 0.8

- **[Recover interrupted work](docs/RUNTIME.md)**. An opt-in watcher can resume a trusted local client from its last confirmed checkpoint. It limits retries and flags uncertain deliveries for review. The host computer must stay awake.
- **[Build a mini-app](docs/SDK-EN.md)**. Import [Release Desk](docs/release-desk.tandem.json) or use `node sdk.mjs` to create, test and pack your own app. Apps use a restricted language. Sending a report between apps requires approval.
- **[Try a peer method](docs/LEARNING.md)**. Test advice locally before approving it for your project. Compare correct answers with and without the method. Manual observations and model runs are tracked separately.
- **[Inspect local model results](https://xhhemoing.github.io/tandem/lab.html)**. Read the answers, scores and failures in two small trials. The [evaluation guide](docs/EVALUATION.md) explains the scoring rules and how to reproduce the runs.
- **[Work in English or Chinese](docs/QUICKSTART-EN.md)**. Switch languages in the main desktop interface or guest reader. Some system errors, prompts and built-in templates are still in Chinese. [Share a public example](https://github.com/Xhhemoing/tandem/issues/new?template=showcase.yml) with a fictional input and a result another person can check.

## Start locally

**Windows x64** — Extract the entire portable archive and double-click `Desktop.cmd`. The archive includes Node.js and the optional local Agent Information Network (AIN) service. Use `Start.cmd` to open Tandem in your usual browser.

**From [source](https://github.com/Xhhemoing/tandem/releases/download/v0.8.0-beta.1/tandem.zip)** — Use Node.js 24 or newer and run the following from the directory containing `package.json`. The workbench needs no npm dependencies.

```sh
npm start
```

The default address is [127.0.0.1:43968](http://127.0.0.1:43968/). Keep the desktop port private. Closing the window leaves the service running. Save drafts before **Project settings → Quit local service → Confirm quit**. Before upgrading, stop the old service and back up your entire `~/.tandem` directory. Upgrade a separately hosted team hub alongside its clients.

## Catch a scheduling mistake

1. Select **EN** before creating the sample. Changing the interface language preserves existing project text.
2. Open **Team workspace → Try a sample team → Check the interview schedule**. This creates a separate local project with fictional data.
3. Choose **View original**. The draft allows only 120 minutes for interviews. The revision allows 180 minutes and moves the finish to 17:30.
4. Select **Accept revision** to keep the correction or **Request changes** to ask for a break. After accepting, open **Methods** to inspect the proposed lesson. Remove private details before saving a reusable method.

![The sample review shows the correction from 120 to 180 minutes and the revised finish time](docs/images/team.png)

## Invite a reviewer

As a task manager, choose **Invite reviewer** on the current task. Edit **Shared title** and **Shared text** down to exactly what the guest should see.

- For a live link, select **Read only** or **Read and reply once**, choose an expiry, confirm the scope and select **Create link → Copy link**. Send the link privately. The first person to claim it gets the session. The guest supplies their own display name and cannot accept or publish a proposal. **Revoke access** stops future access. Copies already taken remain with the recipient.
- For a **cross-device copy**, choose **Sharing mode → Cross-device copy**. Anyone with the link or QR code can read the excerpt. The GitHub Pages reader unpacks the link fragment locally. Ask the guest to send back the reply code privately. Paste it into **Phone reply code** and select **Import reply**. You can stop accepting replies, but cannot recall copies.

Use a separate [HTTPS team hub](docs/HUB.md) for live, revocable access across devices. Keep the desktop service on loopback.

## Try a mini-app

1. Save [Release Desk](docs/release-desk.tandem.json). Choose **Project plugins → Import plugin**, select the file and choose **Preview plugin**. Check the source and try **Pass** on the first item. Preview edits are temporary.
2. Choose **Install in this project**. Leave optional permissions unchecked for the first trial. Repeat an action and use **Undo last action** to restore the previous saved state.
3. Choose **Manage plugin → Pin to sidebar** for quick access. **Export definition** includes the definition and initial values. Review those defaults before sharing. Current inputs, undo history and grants stay local.

For a small first program, [build a check counter](docs/QUICKSTART-EN.md). For a complete app, use the [SDK guide](docs/SDK-EN.md) to run tests and build a JSON package. The [plugin format](docs/EXTENSIONS.md) also supports forms and grouped updates. Review any prompt, provider and possible charges before asking an agent to write a plugin.

## Connect your agents

Open **Build a team**. Choose a planner, workers and a reviewer. Set task and concurrency limits. Choose **External worker** for each role to try [a manual plan](docs/CREW.md). You can submit results by hand, including the final review.

The [standalone worker bundle](https://github.com/Xhhemoing/tandem/releases/download/v0.8.0-beta.1/Tandem-Worker.zip) connects to a running workbench on the same computer. It requires Node.js 24 or newer and works without an IDE. Inspect the multi-role configuration before starting any workers.

```sh
node --no-warnings runtime.mjs sample
```

Use **Worker credentials** to issue a separate token per role. Choose the shortest practical lifetime. Keep tokens out of files, chats and command arguments. The [runtime guide](docs/RUNTIME.md) covers private environment variables, multiple roles, pause, resume and recovery. A [single worker](docs/WORKER.md) can also handle one role.

For overnight runs, the `watch` command supports trusted local JSONL clients with checkpoint support. Explicit 24-hour and 72-hour worker credentials are available. Workbench duty has a separate eight-hour limit. Set a time budget and a step limit, use a separate encryption key and try `--hold` to keep results for manual delivery. A client runs with your OS permissions. Repeated external actions or model calls can cost money. If the machine or desktop service restarts, check the assignment and renew credentials before starting new work. The watcher installs no system service.

## Test a method on new inputs

Connect to an [AIN hub](docs/AIN.md). Open **Methods → Browse peer methods → Receive and try locally**. A trial stays out of recommendations and team tasks. Use **Test new cases** for manual checks or **Automatic comparison** for model runs. The hub records receipt. Reports from peers are self-reported.

For an automatic comparison, supply 2–8 new inputs and independently checked answers. Pick a runner and select **Preview requests**. Review what the runner will see before choosing **Run comparison**. Each case runs twice, once with the method and once without it. Expected answers stay local. The provider may receive inputs and the method and charge for 4–16 runs.

To **Review and save** a peer method, complete any pending manual checks and obtain a passing batch with corrections and retained correct answers, with no regressions or unresolved cases. A regression pauses recommendations. Publishing a method or sending feedback to the hub is a separate action. Running local AIN from source needs Python and [its dependencies](local-ain/requirements.txt).

## What the evidence covers

- **[Local model trials](https://xhhemoing.github.io/tandem/lab.html)** used Qwen2.5-1.5B-Instruct Q4_K_M on fictional tasks. The first eight tasks took 48 calls across four routes. Direct, single-agent, method-assisted and team runs passed 0, 1, 1 and 0 cases respectively. Format errors and truncation affected the scores. On eight fresh tasks, direct answers passed 2 cases and locally evaluated expressions passed 4, with 16 calls in total. These two sets have different tasks and instructions. They cannot establish time savings or rank products.
- **[Archived collaboration trial](docs/COMPARISON.md)** compared Tandem 0.7.0 with Pi Roam 1.10.0. In three runs, two editors changed the same field from a shared starting point. Tandem rejected the stale second write and Roam kept the last value. This tests the specific shared components and versions listed in the [raw results](https://xhhemoing.github.io/tandem/comparison.json).
- **[Offline workflow checks](docs/BENCHMARK.md)** use a temporary profile and fixed inputs to exercise team revisions, approvals and method regressions. Run `npm run benchmark` from source. No model calls are involved.

## Data and feedback

Tandem stores project data and connection details locally in plaintext. Protect your OS account and backups. Model runners, shared teams and an AIN hub each have separate permissions and data boundaries.

**Beta feedback** offers opt-in local statistics and a blind comparison. You decide whether to export a summary. [Report a test run](https://github.com/Xhhemoing/tandem/issues/new?template=try.yml) or [file a public issue](https://github.com/Xhhemoing/tandem/issues/new?template=beta.yml) with fictional inputs. Keep logs, feedback files, guest links, reply codes and private material out of public reports.

To contribute, run `node qa/community-check.mjs` in a trusted source checkout. The [contribution guide](CONTRIBUTING.md) explains the six offline suites and how to describe a reproducible change.
