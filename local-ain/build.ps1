# Run with Windows x64 Python 3.13. The Node parent uses windowsHide:true
# together with console pipes for startup and graceful shutdown.
[CmdletBinding()]
param(
    [string]$BuildDir = (Join-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) 'ain-build'),
    [string]$Python = 'python'
)
$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot 'start.py'
$license = Join-Path $PSScriptRoot 'LICENSE'
$output = [IO.Path]::GetFullPath($BuildDir)
$venv = Join-Path $output 'venv'
$interpreter = Join-Path $venv 'Scripts/python.exe'
$dist = Join-Path $output 'dist'
$work = Join-Path $output 'work'
$target = Join-Path $dist 'ain-host'
$spec = Join-Path $output 'spec'
if (Test-Path -LiteralPath $target) {
    throw 'The output folder already exists. Choose a new -BuildDir to avoid overwriting a build.'
}
New-Item -ItemType Directory -Force -Path $output,$dist,$work,$spec | Out-Null
if (!(Test-Path -LiteralPath $interpreter)) {
    & $Python -I -B -m venv $venv
    if ($LASTEXITCODE) {throw 'Cannot create a clean build environment.'}
}
& $interpreter -I -B -c "import sys, platform; assert sys.version_info[:2]==(3,13) and platform.machine()=='AMD64' and sys.platform=='win32'"
if ($LASTEXITCODE) {throw 'Use Python 3.13 on Windows x64.'}
$packages = @(
    'altgraph==0.17.5','annotated-doc==0.0.7','annotated-types==0.8.0','anyio==4.16.0',
    'click==8.5.1','fastapi==0.168.4','h11==0.16.0','idna==3.22','opentelemetry-api==1.46.2',
    'packaging==26.4','pefile==2024.8.26','pydantic==2.14.4','pydantic-core==2.50.5',
    'pyinstaller==6.22.3','pyinstaller-hooks-contrib==2026.11','pywin32-ctypes==0.2.3',
    'setuptools==84.2.1','starlette==1.11.2','typing-extensions==4.16.0',
    'typing-inspection==0.4.5','uvicorn==0.58.0'
)
& $interpreter -I -B -m pip install --disable-pip-version-check --no-input --only-binary=:all: @packages
if ($LASTEXITCODE) {throw 'Cannot install the pinned dependencies.'}
$check = @'
from importlib.metadata import distributions
import sys
expected = {s.lower().replace("_", "-") for s in sys.argv[1:]}
actual = {d.metadata["Name"].lower().replace("_", "-")+"=="+d.version
          for d in distributions() if d.metadata["Name"].lower() != "pip"}
assert expected == actual, "Unexpected packages in the environment. Start in a new build directory."
'@
$check | & $interpreter -I -B - @packages
if ($LASTEXITCODE) {throw 'Unexpected package set.'}
$arguments = @(
    '--onedir','--console','--noupx','--name','ain-host','--distpath',$dist,
    '--workpath',$work,'--specpath',$spec,'--exclude-module','tkinter',
    '--exclude-module','setuptools','--exclude-module','pip','--exclude-module','pytest',
    '--collect-submodules','uvicorn','--hidden-import','anyio._backends._asyncio',
    '--copy-metadata','opentelemetry-api',$source
)
Push-Location -LiteralPath $output
try {
    & $interpreter -I -B -m PyInstaller @arguments
    if ($LASTEXITCODE) {throw 'PyInstaller did not finish.'}
} finally {
    Pop-Location
}
$notices = @'
from importlib.metadata import distributions
from pathlib import Path
import shutil
import sys
output = Path(sys.argv[1]) / "licenses"
output.mkdir()
shutil.copyfile(sys.argv[2], output / "agent-information-network-0.4.0rc2-MIT.txt")
shutil.copyfile(Path(sys.base_prefix) / "LICENSE.txt", output / f"Python-{sys.version.split()[0]}.txt")
for d in distributions():
    name = d.metadata["Name"]
    if name.lower() in {"pip", "setuptools", "pefile", "pywin32-ctypes", "altgraph", "pyinstaller-hooks-contrib"}:
        continue
    files = [f for f in d.files if ".dist-info/" in str(f)
             and f.name.upper().startswith(("LICENSE", "COPYING", "NOTICE"))]
    assert files, "No license for "+name
    for f in files:
        shutil.copyfile(d.locate_file(f), output / f"{name}-{d.version}-{f.name}.txt")
'@
$notices | & $interpreter -I -B - $target $license
if ($LASTEXITCODE) {throw 'Missing license notice.'}
Write-Output (Join-Path $target 'ain-host.exe')
