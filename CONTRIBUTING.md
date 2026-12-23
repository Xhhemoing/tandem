# Contributing to Tandem · 参与并肩

Start with a fictional task that another person can repeat. You can help without writing code or connecting a model. [中文入口](#中文入口)

## Pick a first contribution

- **Try the guest review.** Open the [phone demo](https://xhhemoing.github.io/tandem/#phone), follow the [English quickstart](docs/QUICKSTART-EN.md) and [tell us how far you got](https://github.com/Xhhemoing/tandem/issues/new?template=try.yml).
- **Share something you made.** [Show a mini-app, method or team workflow](https://github.com/Xhhemoing/tandem/issues/new?template=showcase.yml). Give readers a fictional input, the shortest steps to repeat it and one visible result. A link to a public example is optional.
- **Report a bug.** [Open a beta report](https://github.com/Xhhemoing/tandem/issues/new?template=beta.yml) with the version, platform and smallest example that reproduces the problem in an empty project.
- **Improve a translation.** Quote the interface label, where it appears and the wording you suggest. Reproduce it with the built-in sample. Keep user-authored project text intact.

GitHub issues and pull requests are public. Leave out real project data, names, keys, invitation links, reply codes, logs, screenshots and feedback exports. Only link to original examples you are allowed to publish. Keep vulnerability details out of public reports.

## Make a small change

1. Work from a trusted copy of the [source repository](https://github.com/Xhhemoing/tandem) with Node.js 24 or newer. No package installation is needed.
2. Create a branch for one change. For a bug fix, reproduce it first with a failing test and fictional data. For documentation, run the instructions from the beginning.
3. Check the affected behavior. For a mini-app, follow the [SDK author guide](docs/SDK-EN.md). For an interface change, try both languages in the same sample.
4. In the pull request, describe the user-visible change, how to reproduce it, what you tested and any remaining limits. Review the diff for private files and generated data before publishing.

## Run a local check

From the source repository root, run either command. The second prints machine-readable counts.

```sh
node qa/community-check.mjs
node qa/community-check.mjs --json
```

This runs six selected offline suites with Node's test runner. They cover cards, review, shared apps, extensions, the SDK and learning. The runner copies a fixed set of source files into a temporary directory, gives the tests a fresh profile and removes it afterwards. It passes no provider credentials to the tests, makes no model calls and uploads no results. Run only code you trust. The check does not isolate malicious changes.

A successful run reports `PASS` or `"ok":true` and exits with status zero. For a failure, check your Node version and that you have the full source tree. To troubleshoot a specific suite locally, run a command such as `node --test test/sdk.test.mjs` in a clean development environment. That direct command bypasses the temporary copy. Keep raw output private. The six suites cover only part of the product, so include a targeted test for your change.

## 中文入口

- 从[手机评审示例](https://xhhemoing.github.io/tandem/#phone)开始，填写[复测反馈](https://github.com/Xhhemoing/tandem/issues/new?template=try.yml)或[问题报告](https://github.com/Xhhemoing/tandem/issues/new?template=beta.yml)。想做小应用可看[中文 SDK 指南](docs/SDK.md)。
- 用[作品展示模板](https://github.com/Xhhemoing/tandem/issues/new?template=showcase.yml)介绍小应用、方法或协作流程。写清虚构输入、操作和可核对的结果。公开链接可留空。
- 在可信源码根目录用 Node.js 24 或以上运行 `node qa/community-check.mjs`。它只做六组本地检查，改动的功能还要单独验证。
- GitHub 内容公开。请勿提交真实项目、姓名、密钥、邀请链接、回执、日志、截图、反馈文件或漏洞细节。
