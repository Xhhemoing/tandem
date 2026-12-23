"""Pack source, Windows x64 and standalone worker archives. Arguments: Node runtime folder, AIN one-dir output, output folder."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
from tempfile import TemporaryDirectory
import sys

root = Path(__file__).resolve().parents[1]
node, ain, out = (Path(arg).resolve(strict=True) for arg in sys.argv[1:])
base = [root / p for p in ['Desktop.cmd','Start.cmd','package.json','README.md','DESIGN.md']]
base.extend(root.glob('*.mjs'))
for sub,patterns in [('web',['*.html','*.css','*.js']),('local-ain',['*.py','*.ps1','*.md','*.txt','LICENSE'])]:
    for pattern in patterns:
        base.extend((root/sub).glob(pattern))
base.extend(root / 'docs' / name for name in ['AGENT.md','T3.md','HUB.md','AIN.md','DUTY.md','LEARNING.md','EXTENSIONS.md','workshop.json','first-run.json','first-review.html'])
base.extend(root / 'docs' / name for name in ['CREW.md','WORKER.md','APPS.md','BETA.md','images/team.png','images/shared-app.png'])
base.append(root/'README.en.md')
base.append(root/'CONTRIBUTING.md')
base.extend(root/'docs'/name for name in ['QUICKSTART-EN.md','SDK-EN.md','EVALUATION.md','release-desk.tandem.json'])
base.extend(root/'site'/name for name in ['lab.html','lab.js','lab.css','model-run.json','arithmetic-run.json'])
base.extend(root/'docs'/name for name in ['BENCHMARK.md','RUNTIME.md','SDK.md','COMPARISON.md','QR-LICENSE.txt'])
tests = list((root/'test').glob('*.test.mjs')) + list((root/'qa').glob('*.py'))
tests.extend(root/'site'/name for name in ['index.html','site.css','site.js','mark.svg','team.png','tandem-demo.mp4','benchmark.json','.nojekyll'])
tests.extend(root/'site'/name for name in ['review.html','review.js','review.css','comparison.json'])
tests.extend([root/'site'/'release-desk.tandem.json',root/'.github'/'ISSUE_TEMPLATE'/'showcase.yml',root/'qa'/'community-check.mjs'])
tests.extend([root/'.gitignore',root/'.github'/'ISSUE_TEMPLATE'/'beta.yml',root/'.github'/'ISSUE_TEMPLATE'/'try.yml',root/'qa'/'roam_compare.mjs'])
assert (ain/'ain-host.exe').is_file() and (ain/'licenses').is_dir() and (ain/'_internal').is_dir()
assert (node/'node.exe').is_file() and (node/'LICENSE.txt').is_file()

def add(z, src, dst):
    if src.is_symlink() or src.suffix.lower() in ('.sqlite','.token','.db','.log','.env') or src.name in ('local.json','ain-account.json'):
        raise ValueError('Unexpected package file '+str(dst))
    z.write(src,dst.as_posix())

for portable in [False,True]:
    name='Tandem-Windows-x64.zip' if portable else 'tandem.zip'
    folder=Path('Tandem' if portable else 'tandem')
    with TemporaryDirectory(dir=out) as tmp:
        archive=Path(tmp)/name
        with ZipFile(archive,'w',ZIP_DEFLATED,compresslevel=6) as z:
            for src in sorted(base+([] if portable else tests)):
                add(z,src,folder/src.relative_to(root))
            if portable:
                for f in ['node.exe','LICENSE.txt']:
                    add(z,node/f,folder/'runtime'/f)
                for f in sorted(ain.rglob('*')):
                    if f.is_file():
                        add(z,f,folder/'runtime'/'ain-host'/f.relative_to(ain))
        with ZipFile(archive) as z:
            assert z.testzip() is None
            print(name,len(z.namelist()),archive.stat().st_size)
        archive.replace(out/name)

with TemporaryDirectory(dir=out) as tmp:
    archive=Path(tmp)/'Tandem-Worker.zip'
    with ZipFile(archive,'w',ZIP_DEFLATED,compresslevel=6) as z:
        for f in ['worker.mjs','engines.mjs','runtime.mjs','runtime-watch.mjs','runtime-journal.mjs','docs/WORKER.md','docs/RUNTIME.md']:
            add(z,root/f,Path('Tandem-Worker')/f)
    with ZipFile(archive) as z:
        assert z.testzip() is None
        print(archive.name,len(z.namelist()),archive.stat().st_size)
    archive.replace(out/archive.name)
