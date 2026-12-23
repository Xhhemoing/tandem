# Two editors, one schedule

Archived test · [Tandem v0.7.0-beta.1](https://github.com/Xhhemoing/tandem/tree/v0.7.0-beta.1). Check out that tag to reproduce the published comparison. Later releases have separate workflow and [model trials](EVALUATION.md).

We ran the same sequence of schedule edits against Tandem 0.7.0 shared applications and the Pi Roam 1.10.0 HTML Widgets plugin. Both kept edits to separate rows and separate fields. When two people changed the same number from the same starting point, Tandem declined the stale second update and Roam took the last change.

[Raw results from all three runs](../site/comparison.json) · [Runnable comparison](../qa/roam_compare.mjs) · [Tandem application rules](APPS.md) · [Roam widget rules at the tested commit](https://github.com/earendil-works/pi/blob/dadd95045c6902b9c05c4f19a0e35bd7c788c553/apps/roam/plugins/html-widgets/README.md#L64-L96)

## What ran

The `schedule-v1` fixture starts with Interviews at 120 minutes and Notes at 30 minutes. Two participants read the same snapshot. Ann's update always arrives first, then Ben's update based on the earlier read. We compare what both participants can read after those two writes. The following steps run in order, carrying state forward within each repetition.

| Step | Tandem shared application | Pi Roam HTML Widget |
| --- | --- | --- |
| Different rows. Ann sets Interviews to 150. Ben sets Notes to 40. | Both changes remain | Both changes remain |
| Different fields on Interviews. Ann sets 180 minutes. Ben renames the row to “Six interviews”. | Both changes remain | Both changes remain |
| Same field on Interviews. Ann sets 195 minutes. Ben sets 210. | Second update rejected, 195 remains | Second update accepted, 210 remains |
| Cal, a Viewer, tries to change Notes to 45 minutes. | Write declined, 40 remains | Write accepted, 45 remains |
| Reload and read back | Six interviews 195, Notes 40 | Six interviews 210, Notes 45 |

All three repetitions produced identical observations. Each started from a new fixture. A deliberately ordered pair of writes makes a stale update repeatable. It does not measure network races or simultaneous typing.

**The Viewer difference follows each product's intended behavior.** In Roam, users with read access can interact with a widget's shared state. That can be useful for a poll or a shared checklist. In Tandem, a task Viewer can read the records while editing requires a separate permission. For a reviewed schedule, declining an old edit gives the team a chance to reconcile conflicting changes. For an interactive widget, immediately showing the latest choice can be preferable.

### Boundaries

- Tandem uses the local project hub, two distinct member identities plus a Viewer, and a shared application with text and number fields. The adapter uses the row revision from the snapshot and identifies the field being changed. It closes and reopens the same SQLite-backed hub for the reload check.
- Roam uses the distributed plugin's server facet and the package's own `kindServer` test harness. The adapter sends a change to one nested state key. It calls the harness's `reload()` for the readback. A machine restart is outside the scope of this check.
- The harness verifies equal initial states, first-write acceptance, readback agreement, Viewer-change consistency, preservation across reload and repeatability. The JSON records each second write's outcome. There is no pass-rate comparison, weighting or overall winner. The different permission models and conflict policies are part of the result.
- The fixture has no model or external provider calls. The script sets `providerCalls: 0` explicitly. No network monitor was used. The experiment does not open desktop clients, exercise public sharing, measure user effort, simulate payment approval, or evaluate agent quality, cost, uptime or security. A custom Roam plugin can implement a different policy. The [Tandem workflow benchmark](BENCHMARK.md) is a separate experiment.

## Reproduce on Windows x64

Use a clean checkout of the matching Tandem source release. The comparison depends on an **external** Pi Roam distribution. No Roam binary or source is bundled. These are the three archives used for this Windows-only fixture, following the [official Windows installer layout](https://pi.dev/roam/install.ps1) and [stable manifest](https://dl.earendil.com/pi-roam/stable/manifest.json). The full installer also provisions daemons for other platforms. They are unnecessary here.

Build `202612211633` · [Roam source revision](https://github.com/earendil-works/pi/tree/dadd95045c6902b9c05c4f19a0e35bd7c788c553/apps/roam) · Node.js `v26.15.1`

| Archive | Bytes | SHA-256 |
| --- | ---: | --- |
| `pi-roam-202612211633.tar.gz` | 43,407,471 | `2cdf2cf46eb96694ec51419f9534ada349438ea649ede76ee091a9e57dd31c22` |
| `node-v26.15.1-esbuild-0.28.2-windows-x64.tar.gz` | 44,781,601 | `9df2de7a41c2657dce1874d4a574e2349ce6ab2057276194ce8eb8a77259ae96` |
| `pi-env-1.10.0-build.202612211633-windows-x64.tar.gz` | 3,644,790 | `1e5808d73a6bf99775b715bd643c275f6e71eaab9713eb28573d29728b14e3fd` |

Open a fresh PowerShell 7 session without provider credentials, in the Tandem source root. The following creates an isolated directory and verifies the files before extraction. If the stable channel advances, use the matching archived manifest and files with the exact digests above. A run with another build is a new observation.

```powershell
$ErrorActionPreference = 'Stop'
$source = (Get-Location).Path
$work = Join-Path $env:TEMP ('schedule-' + [guid]::NewGuid().ToString('N'))
$channel = 'https://dl.earendil.com/pi-roam/stable'
$manifest = Invoke-RestMethod -Uri "$channel/manifest.json"
if ($manifest.build -ne '202612211633' -or
    $manifest.sha -ne 'dadd95045c6902b9c05c4f19a0e35bd7c788c553' -or
    $manifest.node -ne 'v26.15.1') { throw 'The stable build has changed.' }
$pieces = @(
    $manifest.pieces.'pi-roam'
    $manifest.pieces.node.'windows-x64'
    $manifest.pieces.piEnv.'windows-x64'
)
$digests = @(
    '2cdf2cf46eb96694ec51419f9534ada349438ea649ede76ee091a9e57dd31c22'
    '9df2de7a41c2657dce1874d4a574e2349ce6ab2057276194ce8eb8a77259ae96'
    '1e5808d73a6bf99775b715bd643c275f6e71eaab9713eb28573d29728b14e3fd'
)
New-Item -ItemType Directory -Path $work | Out-Null
for ($i = 0; $i -lt 3; $i++) {
    $piece = $pieces[$i]
    if ($piece.file -notmatch '^[a-z0-9][a-z0-9.-]+\.tar\.gz$' -or
        $piece.sha256 -ne $digests[$i]) { throw 'Unexpected archive.' }
    $archive = Join-Path $work "$i.tar.gz"
    Invoke-WebRequest -Uri "$channel/files/$($piece.file)" -OutFile $archive
    if ((Get-Item -LiteralPath $archive).Length -ne $piece.size -or
        (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $digests[$i]) {
        throw 'Size or digest mismatch.'
    }
}
```

Continue in the same terminal. These steps prepare local files without registering a launcher, modifying the system PATH, or starting a public service.

```powershell
$build = Join-Path $work 'build'
$modules = Join-Path $build 'node_modules'
$nodeDir = Join-Path $build 'node'
$envBin = Join-Path $modules '@earendil-works/pi-env/bin'
$esbuildDir = Join-Path $modules '@esbuild/win32-x64'
New-Item -ItemType Directory -Path $build | Out-Null
$exclude = @('--exclude=bin/pi-roam', '--exclude=node_modules/@esbuild',
             '--exclude=node_modules/@earendil-works/pi-env/bin')
tar.exe -xzf "$work/0.tar.gz" -C $build @exclude
if ($LASTEXITCODE) { throw 'Roam extraction failed.' }
New-Item -ItemType Directory -Path $nodeDir,$envBin,$esbuildDir -Force | Out-Null
tar.exe -xzf "$work/1.tar.gz" -C $nodeDir
if ($LASTEXITCODE) { throw 'Node extraction failed.' }
tar.exe -xzf "$work/2.tar.gz" -C $envBin
if ($LASTEXITCODE) { throw 'Pi Env extraction failed.' }
Copy-Item -LiteralPath "$nodeDir/bin/esbuild.exe" -Destination "$esbuildDir/esbuild.exe"
$nodeExe = Join-Path $nodeDir 'bin/node.exe'
if ((& $nodeExe --version) -ne 'v26.15.1') { throw 'Unexpected Node version.' }
$env:TANDEM_ROAM_ROOT = Join-Path $modules '@earendil-works/pi-roam'
$env:HOME = Join-Path $work 'profile'
$env:USERPROFILE = $env:HOME
$env:TEMP = Join-Path $work 'temp'
$env:TMP = $env:TEMP
$empty = Join-Path $work 'empty'
New-Item -ItemType Directory -Path $env:HOME,$env:TEMP,$empty | Out-Null
Set-Location -LiteralPath $empty
& $nodeExe --no-warnings "$source/qa/roam_compare.mjs" > "$work/observed.json"
if ($LASTEXITCODE) { throw 'Comparison failed.' }
Get-Content -Raw -LiteralPath "$work/observed.json"
```

Compare the generated JSON with [the archived run](../site/comparison.json). Check the build versions first, then compare both application snapshots and the complete series of outcomes. The script checks repeatability within a run and does not force a match to our archived observations. Close the temporary terminal when finished to restore the original profile environment.

## 中文摘要

使用 Windows x64 上的并肩 0.7.0 团队中心和 Pi Roam 1.10.0 官方 HTML Widget 服务端插件，按固定顺序重复三轮排期修改。两边都保留了不同记录和同一记录不同字段上的修改。两人从相同旧值修改同一字段时，并肩拒绝较晚提交的旧版写入，保留 195 分钟。Roam 接受后一次操作，保留 210 分钟。并肩的只读成员没有写入权限，Roam 的 Viewer 可以按设计更改共享组件状态。双方各自重载后都保留了结果。

这里只比较指定接口和这一个样例。没有使用真实模型，也没有检验完整桌面体验、真实用户效率或整机崩溃恢复。三轮一致说明样例可复现，不能据此给两款产品做综合排名。
