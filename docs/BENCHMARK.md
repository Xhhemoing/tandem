# Tandem workflow benchmark v1

Run from the source root with Node.js 24 or newer. No dependency install, provider account, IDE or internet connection is required. On Windows the portable runtime can replace `node` with `.\runtime\node.exe`.

```sh
node --no-warnings benchmark.mjs
node --no-warnings benchmark.mjs --json --repetitions 3
node --no-warnings --test test/benchmark.test.mjs
```

The first command runs each scenario once. The second produces one JSON object for 3 complete runs, or 9 case executions. The last command checks the harness and submits deliberately wrong observations to each grader. Use the source archive for the tests.

## What runs

Each repetition starts a private desktop service on a temporary loopback port with a fresh SQLite directory. The harness sets temporary home and work directories before loading the connectors. It uses the same desktop API dispatch as the UI and exercises scoped worker requests over local HTTP. Model and framework execution are disabled. Each participant supplies scripted input. There is no external service, human grader or model involved.

| Scenario | What the harness does | What must hold |
| --- | --- | --- |
| `crew-repair` | Give two independent roles a six-interview schedule. One worker forgets 30 minutes of wrap-up. Return that draft once, then assemble the final answer from the reviewer’s actual inputs. | Final schedule gives 180 interview minutes and a 17:30 finish. The job is done with one completed repair. The two scoped inboxes differ. A cross-role pickup and a stale resubmission are both denied. |
| `approval` | Two project identities maintain a purchase list in the built-in shared app. The editor sends a row for approval. The manager approves, then the editor changes quantity from 8 to 6. | Total changes from 320 to 250. The approved row reverts to draft. An editor cannot approve the row and a stale manager save cannot overwrite the edit. |
| `evidence` | Accept a correction in the fictional sample team. Approve a local lesson, lock and complete three batches of paired samples. The last batch deliberately breaks a previously correct answer. | One batch earns paired status. Two distinct successful batches yield reproduced status with two fixed and two preserved results. Duplicate inputs are rejected. The regression counts once and pauses the method. |

## How to read the numbers

- `passed` counts **whole case executions** in which every named check passes. An unexpected operation failure fails that execution. `total` is 3 times the number of repetitions. `passRate` is `passed / total` on a 0–1 scale. Each case has equal weight. A repetition uses 20 checks across the three cases.
- `cases[].timingsMs` reports wall-clock milliseconds from immediately before the scenario through grading. `elapsedMs` includes service startup, profile initialization, all scenarios and service shutdown. It excludes Node startup and final removal of the temporary directory. The harness uses a monotonic clock. Startup, file caches, disk speed and concurrent workloads affect results. Individual timings need not sum to the total.
- `providerCalls` counts attempts to invoke the disabled provider or local framework runners. A valid run must report zero. A failed check, an attempted provider call, invalid arguments or setup failure produces a nonzero exit status. An operation error appears as `operation` in the failed case without a private stack trace.
- Keep the unedited JSON alongside the source commit, operating system, Node version, machine details, exact command and date. Use 1–25 repetitions. All repetitions include the first run. Repeating these fixed fixtures checks reproducibility on one machine. It does not increase the number of independent problem types.

The harness measures workflow correctness on specific fixtures. It cannot estimate the quality of model answers, cost, time saved by users, internet reliability, real team adoption, or relative performance against another product.

## A separate human comparison

Before testing, freeze previously unseen tasks, reference answers, acceptance criteria and material-sharing limits. Keep model, context, permissions and token budgets comparable. Randomize product order for each participant. Time installation separately from work. Record manual interventions, retries, elapsed effort, provider usage and failures, with participant consent. Strip identifying details from outputs and randomize their labels. Ask independent reviewers to check factual accuracy, preserved constraints and usability. Allow ties and rejection of both answers. Report the task and participant counts, missing observations and uncertainty together with the raw rubric. Do not merge those results into the offline pass rate.

## 中文速读

运行 `node --no-warnings benchmark.mjs --json --repetitions 3` 会新建临时工作台，分别验证分工与返修、采购审批和经验复验，共九次案例执行。每个案例的全部检查都通过才计一次成功。计时覆盖本机工作流，输入由脚本固定，未调用真实模型。通过率无法说明模型表现、真实团队效率或竞品排名。
