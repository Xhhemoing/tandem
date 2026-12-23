# 本机模型实测 · Local model trials

[逐题查看 · Inspect all responses](https://xhhemoing.github.io/tandem/lab.html) · [首轮原始记录](../site/model-run.json) · [新题原始记录](../site/arithmetic-run.json) · [评测程序](../evaluate.mjs)

用同一台电脑和一个本地小模型，跑了两组中文模拟任务。问题覆盖排期、用量和库存等能客观判分的场景。没有拿用户项目、生产数据或 Pi Roam 参与推理。每组每题每种方法只跑一次，样本很小。两组的题目和提示都不同，只在组内比较。

## 第一组 · Drafts and review

| Method | Passed | Format errors | Tasks with truncation | Calls | Wall time |
| --- | ---: | ---: | ---: | ---: | ---: |
| Direct | 0/8 | 5 | 0 | 8 | 18.77 s |
| Tandem solo | 1/8 | 4 | 2 | 8 | 16.39 s |
| Solo + written method | 1/8 | 6 | 1 | 8 | 21.62 s |
| Two drafts + review | 0/8 | 7 | 3 | 24 | 56.45 s |

直接作答把题目和要求交给模型。其余三种方式使用真实项目数据库、任务准备和调度器，每次在隔离项目中执行，关闭记忆。方法组额外附带一段预写的核对方法。双路复核由同一个模型生成两份初稿和一份终稿。方法组只测固定说明的作用，不能证明线上 AIN 经验迁移有效。双路复核增加了推理次数，在这组题上没有提升严格通过率。

Each task needs one line matching `RESULT <integer>` with a nonnegative integer of at most nine digits, no leading zeroes except zero itself. Case and spacing matter. Other lines are allowed if they do not repeat the marker. A missing or malformed answer fails even when the explanation contains a correct calculation. Any truncated call fails the task. Error categories can overlap. We stopped an initial setup run at 256 output tokens after seeing truncation, then ran the entire scored suite with a 512-token limit.

## 第二组 · A formula and a local calculation

| Method | Passed | Format errors | Tasks with truncation | Calls | Wall time |
| --- | ---: | ---: | ---: | ---: | ---: |
| Direct, short answer | 2/8 | 0 | 0 | 8 | 25.95 s |
| Tandem with Check a calculation | 4/8 | 0 | 0 | 8 | 11.83 s |

第二组在看到首轮错误后设计，换了八道题。对照组要求只回答数字和 RESULT 标记。实验组使用并肩的「核对算式」内置技能，模型给出 CALC 表达式，本机使用与界面相同的有限语法计算，结果必须与参考值完全相等。比如模型把 94 份样品除以每盒 8 份，漏掉向上取整，得到 11.75 而不是 12。界面保留原答并要求人工核对。要试用，请在单路执行时选择此技能。

The second trial changes both the prompt and the calculation procedure. It tests a complete workflow. It cannot isolate the effect of arithmetic alone. Both approaches made mistakes. Do not infer speedups from a single run. The first calls include warm-up effects and the computer was also running other work. Each row sums per-task elapsed time including orchestration. The two drafts may overlap. Call counts exclude the model-list check. The JSON includes raw answers, prompt hashes, timing, token counts, instructions and expected values. There were no metered provider calls. Device and electricity costs were not measured. A null price means unpriced.

## Reproduce on a local machine

Tandem 0.8.0, Node.js 24.18.0 on Windows x64, RTX 5060 Laptop GPU with Vulkan. The model and inference server are separate downloads. The release contains the results and evaluation code.

- [Qwen2.5-1.5B-Instruct GGUF, pinned revision](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/tree/91cad51170dc346986eccefdc2dd33a9da36ead9), file `qwen2.5-1.5b-instruct-q4_k_m.gguf`, SHA-256 `6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e`.
- [llama.cpp b13642](https://github.com/ggml-org/llama.cpp/releases/tag/b13642), file `llama-b13642-bin-win-vulkan-x64.zip`, SHA-256 `bc28e0f0d391e16449a807cea6ff3ab49b036aaab85c621f5e629d81a30db3b8`.

Start a dedicated server on loopback. If authentication is enabled, set the server's LLAMA_API_KEY and the runner's TANDEM_EVAL_KEY to the same temporary secret in their respective environments. Only use a server you trust. A local proxy could still forward requests or incur fees.

```sh
llama-server.exe --model qwen2.5-1.5b-instruct-q4_k_m.gguf --alias qwen2.5-1.5b-instruct-q4_k_m --parallel 2 --ctx-size 8192 --host 127.0.0.1 --port 8080 --no-webui --no-slots --no-cache-prompt --cache-ram 0 --gpu-layers 99 --threads 4
```

From the Tandem directory run the first two commands to inspect the inputs without sending a request. The last two commands opt in to 48 and 16 inferences. Use UTF-8 for the output files, for example with PowerShell 7. In the portable bundle use `./runtime/node.exe` in place of `node`.

```sh
node --no-warnings evaluate.mjs
node --no-warnings evaluate.mjs --arithmetic
node --no-warnings evaluate.mjs --model qwen2.5-1.5b-instruct-q4_k_m --run > drafts.json
node --no-warnings evaluate.mjs --arithmetic --model qwen2.5-1.5b-instruct-q4_k_m --run > formulas.json
```

The client accepts a loopback endpoint such as `--endpoint http://127.0.0.1:8080`. Temperature 0, seed 23, 512 output tokens. The order rotates by question. Different hardware, drivers and model servers can change the outputs. Use `--rates 1,2` only if those are your actual USD prices per million input and output tokens. Inspect the JSON before sharing it. Open it in the trial viewer to read it locally. In a source checkout, `node --no-warnings --test test/trials.test.mjs` recalculates the archived scores and totals without running a model.
