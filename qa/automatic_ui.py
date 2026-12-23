"""Disposable local project. Only the model adapter is a fixture. No real model calls."""
from contextlib import contextmanager
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright
from ain_ui import ROOT, NODE

@contextmanager
def instance():
    code = """
        import {createApp} from './server.mjs'
        import {setTimeout as sleep} from 'node:timers/promises'
        const worker=async({prompt,signal})=>{
            await sleep(prompt.includes('等待')?10000:180,undefined,{signal})
            const known=prompt.includes('六场')
            const used=prompt.includes('参考方法')
            if(prompt.includes('退步')&&known&&used)return '90'
            return known?'180':used?'240':'225'
        }
        const engineCatalog=async()=>[{id:'ollama',label:'Ollama',available:true,detail:'fictional:qa'}]
        let app
        const blocked=new Set([1011,1021,1022,1023,1040,1720,1723,2049,3659,4045,5060,5061,6000,6566,6665,6666,6667,6668,6669,6697,10080])
        do{
            app?.close()
            app=await createApp({port:0,engineCatalog,worker})
        }while(blocked.has(Number(new URL(app.address).port)))
        const initial=app.db.list()[0].id
        const target=await app.api('team/sample',{project:initial})
        const t=(await app.api('team/state',target)).tasks.find(t=>t.id===target.task)
        await app.api('team/accept',{...target,proposal:t.proposals[0].id,base:t.rev,epoch:t.epoch})
        console.log(app.address+'/#project='+target.project)
        process.stdin.on('data',()=>{app.close();process.exit(0)})
    """
    with TemporaryDirectory(prefix='tandem-auto-') as tmp:
        env={k:v for k,v in os.environ.items() if not k.startswith('AIN_')}
        env.update(TANDEM_HOME=tmp,PYTHONUTF8='1')
        proc=subprocess.Popen([os.getenv('NODE') or (str(NODE) if NODE.is_file() else 'node'),
                               '--no-warnings','--input-type=module','-e',code],
                              cwd=ROOT,env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE)
        try:
            yield proc.stdout.readline().decode().strip()
        finally:
            try:
                proc.communicate(input=b'stop',timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()

def run():
    with instance() as url, sync_playwright() as pw:
        browser=pw.chromium.launch(channel=os.getenv('TANDEM_BROWSER') or None,
                                   executable_path=os.getenv('TANDEM_CHROME') or None)
        errors=[]
        p=browser.new_page(viewport={'width':1280,'height':800},color_scheme='light')
        p.set_default_timeout(6000)
        p.on('pageerror',lambda e:errors.append(str(e)))
        p.goto(url)
        d=p.locator('dialog.learning')
        def enter():
            p.locator('#goal').wait_for()
            p.locator('[data-act=learn]').first.click()
            d.locator('.learn-item').first.click()
        def btn(label):
            return d.get_by_role('button',name=label,exact=True).first
        def snap(label):
            assert d.evaluate('el=>el.scrollWidth<=el.clientWidth+1')
            if os.getenv('TANDEM_QA_SHOTS'):
                p.screenshot(path=str(Path(os.environ['TANDEM_QA_SHOTS'])/(label+'.png')))
        def launch(name,paste=False):
            btn('自动对照').click(timeout=3500)
            d.get_by_label('执行者',exact=True).select_option('ollama')
            if paste:
                d.locator('summary').filter(has_text='从表格粘贴').click()
                d.get_by_label('两列样本',exact=True).fill(name+'六场各 30 分钟\t180\n'+name+'八场各 30 分钟\t240')
                btn('填入样本').click()
            else:
                for i,word in enumerate(['六场','八场']):
                    d.get_by_label('样本输入',exact=True).nth(i).fill(name+word+'各 30 分钟')
                    d.get_by_label('预期值',exact=True).nth(i).fill(['180','240'][i])
            snap('auto-form')
            btn('预览请求').click()
            expect(d).to_contain_text('4 次')
            expect(d).to_contain_text('fictional:qa')
            expect(d.locator('.learn-requests')).not_to_contain_text('240')
            expect(btn('开始自动对照')).to_be_disabled()
            snap('auto-preview')
            d.get_by_role('checkbox').check()
            btn('开始自动对照').click()
        enter()
        d.get_by_label('方法',exact=True).fill('先统计场次，再乘每场的分钟数。只回答总分钟数。')
        btn('审核并保留').click()
        launch('项目甲')
        expect(d).to_contain_text('自动采集 1 批')
        expect(d.locator('.learn-measured')).to_contain_text('225')
        expect(d.locator('.learn-measured')).to_contain_text('修正')
        snap('auto-result')
        launch('等待')
        expect(btn('停止对照')).to_be_visible()
        p.reload()
        enter()
        btn('停止对照').click()
        expect(d).to_contain_text('已停止')
        expect(d).to_contain_text('自动采集 1 批')
        p.set_viewport_size({'width':390,'height':844})
        p.emulate_media(color_scheme='dark')
        launch('项目乙',True)
        expect(d).to_contain_text('两批以上复现')
        expect(d).to_contain_text('自动采集 2 批')
        snap('auto-mobile')
        launch('退步')
        expect(d).to_contain_text('暂停召回')
        expect(d.locator('.learn-measured')).to_contain_text('退步')
        expect(btn('带入对话')).to_have_count(0)
        snap('auto-mobile-paused')
        assert not errors,errors
        browser.close()
        print('PASS paired capture, consent, redacted prompts, local stats, reload, stop, bulk paste, mobile regression')
if __name__=='__main__':
    run()
