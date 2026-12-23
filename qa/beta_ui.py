"""Disposable opt-in trial. Two profiles exchange a reviewed local file, with no external service."""
from contextlib import ExitStack
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import expect, sync_playwright
from ain_ui import app


def run():
    with TemporaryDirectory(prefix="tandem-feedback-") as temp, ExitStack() as stack:
        urls = [stack.enter_context(app(Path(temp) / name)) for name in ['sender', 'receiver']]
        pw = stack.enter_context(sync_playwright())
        browser = pw.chromium.launch(channel=os.getenv("TANDEM_BROWSER") or None,
                                     executable_path=os.getenv("TANDEM_CHROME") or None)
        errors = []

        def load(url):
            p = browser.new_page(viewport={"width": 1280, "height": 800}, accept_downloads=True)
            p.on("pageerror", lambda error: errors.append(str(error)))
            p.set_default_timeout(7500)
            p.goto(url)
            p.locator('#goal').wait_for()
            p.locator('[data-act=beta]').first.click()
            return p

        def view(p):
            return p.get_by_role('dialog', name='内测反馈', exact=True)

        def button(p, name):
            return view(p).get_by_role('button', name=name, exact=True).first

        def click(p, name):
            button(p, name).click()

        def shot(p, tag):
            assert view(p).evaluate('el => el.scrollWidth <= el.clientWidth + 1')
            if os.getenv('TANDEM_QA_SHOTS'):
                p.screenshot(path=str(Path(os.environ['TANDEM_QA_SHOTS'])/(tag+'.png')))

        a = load(urls[0])
        expect(button(a, '开始记录')).to_be_disabled()
        view(a).get_by_label('任务类型').select_option('research')
        view(a).get_by_role('checkbox').check()
        shot(a, 'beta-start')
        click(a, '开始记录')
        expect(view(a)).to_contain_text('本项目正在记录')
        click(a, '返回工作台')
        a.evaluate("""async () => {
          const project = document.querySelector('#project').value
          const post = async (a,b) => {
            const r = await fetch('/api/'+a, {method:'POST',headers:{'Content-Type':'application/json',
              'X-Tandem':document.querySelector('meta[name=tandem-key]').content},
              body:JSON.stringify({project,...b})})
            if(!r.ok)throw Error('Failed '+a)
            return r.json()
          }
          const {id:job}=await post('run',{mode:'desk',goal:'private-文稿 @private.invalid'})
          await post('review',{job,note:'private-决定',accepted:true})
          const {member}=await post('team/create',{name:'private-组',display:'private-林'})
          const {id:task}=await post('team/task',{title:'private-标题',body:'private-稿',assignee:member.id})
          const result=await post('team/state'),epoch=result.tasks[0].epoch
          await post('team/propose',{task,epoch,base:1,text:'private-提案'})
          const proposal=(await post('team/state')).tasks[0].proposals[0].id
          await post('team/reject',{task,epoch,base:1,proposal,reason:'private-退回'})
          for(const mode of ['solo','team']){
            await post('run',{mode,goal:'private-同一个问题',engine:'external',peer:'external',judge:'external'})
            for(const answer of mode==='solo'?['private-内容一']:['初稿','反例','private-内容二']){
              const [step]=(await post('inbox')).tasks
              await post('submit',{...step,text:answer})
            }
          }
        }""")
        a.reload()
        a.locator('#goal').wait_for()
        a.locator('[data-act=beta]').first.click()
        expect(view(a)).to_contain_text('本项目正在记录')
        click(a, '开始同题盲评')
        expect(view(a)).to_contain_text('private-内容一')
        expect(view(a)).to_contain_text('private-内容二')
        expect(view(a)).not_to_contain_text('双路复核')
        expect(view(a)).not_to_contain_text('直接执行')
        expect(button(a,'提交选择')).to_be_disabled()
        view(a).get_by_label('两份相当').check()
        shot(a,'beta-blind')
        assert view(a).locator('.betaAnswer').evaluate_all('(els)=>els[0].offsetTop===els[1].offsetTop')
        click(a,'提交选择')
        expect(view(a)).to_contain_text('本轮已完成盲评')
        view(a).get_by_label('试用体验').select_option('help')
        view(a).get_by_label('最不顺手的环节').select_option('routing')
        click(a, '预览反馈')
        expect(view(a)).to_contain_text('团队退回 1 次')
        click(a, '结束记录并保存')
        expect(button(a, '导出 JSON')).to_be_disabled()
        view(a).get_by_role('checkbox').check()
        with a.expect_download() as dl:
            click(a, '导出 JSON')
        dest = Path(temp) / 'feedback.json'
        dl.value.save_as(dest)
        data = dest.read_text(encoding='utf-8')
        assert 'private' not in data
        report = json.loads(data)
        assert report['modes']['desk']['adopted'] == 1
        assert report['activity'] == {'accept': 0, 'reject': 1, 'review': 1}
        assert report['pair'] == {'a':'solo','b':'team','pick':'tie'}

        b = load(urls[1])
        click(b, '汇总反馈')
        b.emulate_media(color_scheme='dark')
        b.set_viewport_size({'width': 390, 'height': 844})

        def choose(path):
            with b.expect_file_chooser() as picker:
                click(b, '导入反馈')
            picker.value.set_files(path)

        bad = Path(temp) / "bad.json"
        bad.write_text(json.dumps({**report,'title':'SHOULD_NOT_LEAK'}), encoding='utf-8')
        choose(bad)
        expect(view(b)).to_contain_text('统计值无效')
        expect(view(b)).not_to_contain_text('SHOULD_NOT_LEAK')
        choose(dest)
        click(b, '确认导入')
        expect(view(b)).to_contain_text('共 1 份')
        expect(view(b)).to_contain_text('执行与分工')
        expect(view(b)).to_contain_text('两份相当 1 票')
        view(b).locator('.betaDetails summary').first.click()
        expect(view(b)).to_contain_text('直接执行')
        expect(view(b)).to_contain_text('双路复核')
        shot(b, 'beta-mobile')
        choose(dest)
        expect(view(b)).to_contain_text('已导入过')
        expect(view(b)).to_contain_text('共 1 份')
        click(b, '试用记录')
        b.set_viewport_size({'width': 1280, 'height': 800})
        click(b, '打开示例团队')
        expect(b.locator('#teamDetail')).to_contain_text('核对首轮访谈排期')
        b.locator('[data-act=beta]').first.click()
        expect(view(b)).to_contain_text('仅供练习')
        expect(button(b, '开始记录')).to_have_count(0)
        assert not errors, errors
        browser.close()
        print('PASS opted-in trial, real local job, team rejection, blind vote, private export, two profiles, mobile dedup and demo exclusion')


if __name__ == '__main__':
    run()
