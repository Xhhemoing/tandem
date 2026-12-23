"""Local, disposable learning tests. Uses the real server, browser, hub and optional AIN host."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import expect, sync_playwright
from ain_ui import app, publish


def run():
    with TemporaryDirectory(prefix="learn-review-") as temp, app(Path(temp) / "learn") as url, sync_playwright() as pw:
        browser = pw.chromium.launch(channel=os.getenv("TANDEM_BROWSER") or None,
                                     executable_path=os.getenv("TANDEM_CHROME") or None)
        errors = []
        page = browser.new_page(viewport={"width": 1280, "height": 800})
        page.set_default_timeout(9000)
        page.on("pageerror", lambda err: errors.append(str(err)))
        page.goto(url)
        project = page.evaluate("""async () => {
          const post=async (action,body={})=>{
            const r=await fetch('/api/'+action,{method:'POST',headers:{'X-Tandem':document.querySelector('meta[name=tandem-key]').content},
              body:JSON.stringify(body)})
            const data=await r.json()
            if(!r.ok)throw Error(data.error)
            return data
          }
          const project=(await post('state')).p.id
          const target=await post('team/sample',{project})
          const task=(await post('team/state',target)).tasks.find(t=>t.id===target.task)
          await post('team/accept',{...target,proposal:task.proposals[0].id,base:task.rev,epoch:task.epoch})
          return target.project
        }""")
        page.goto('about:blank')
        page.goto(url+'/#project='+project)
        page.locator('#goal').wait_for()
        page.locator('[data-act=learn]').first.click()
        dialog=page.locator('dialog.learning')
        def button(name):
            return dialog.get_by_role('button',name=name,exact=True).first
        expect(dialog).to_contain_text('访谈排期')
        dialog.locator('.learn-item').first.click()
        expect(dialog).to_contain_text('120 分钟')
        expect(dialog).to_contain_text('180 分钟')
        field=dialog.get_by_label('问题',exact=True)
        field.fill('如何避免在汇总访谈排期时漏掉两位参与者？')
        dialog.get_by_label('方法',exact=True).fill('将每位参与者的时长汇总，逐行核对并列出对照。')
        button('审核并保留').click()
        expect(button('带入对话')).to_be_enabled()
        button('预填分享草稿').click()
        ain=page.locator('dialog.ain')
        ain.get_by_role('button',name='启用本机信息网').click()
        expect(ain.locator('textarea').first).to_have_value('如何避免在汇总访谈排期时漏掉两位参与者？')
        # Filling the form did not publish a method.
        before=page.evaluate("""async () => {
          const post=async (a,b)=>fetch('/api/ain/'+a,{method:'POST',headers:{'X-Tandem':document.querySelector('meta[name=tandem-key]').content},
            body:JSON.stringify(b)}).then(r=>r.json())
          const {connection}=await post('status',{})
          return (await post('snapshot',{connection})).catalog
        }""")
        assert before == []
        publish(page, '方法已发布。')
        ain.get_by_role('button',name='关闭').click()
        button('带入对话').click()
        expect(dialog).to_have_count(0)
        expect(page.locator('#chips')).not_to_be_empty()
        page.locator('#goal').fill('核对访谈排期是否漏人')
        expect(page.locator('#recall')).to_contain_text('相关经验')
        page.locator('#recall button').click()
        expect(dialog).to_contain_text('两位参与者')
        expect(dialog).to_contain_text('已保留')
        button('返回经验库').click()
        button('同步已签收').click()
        expect(dialog).to_contain_text('新增待审核 1 条')
        button('已保留').click()
        dialog.locator('.learn-item').first.click()
        button('复验两份文本').click()
        page.emulate_media(color_scheme="dark")
        page.set_viewport_size({"width":390,"height":844})
        dialog.get_by_label('使用前',exact=True).fill('首轮共 6 人，每场 30 分钟。\n访谈共 180 分钟，预留半小时整理。')
        dialog.get_by_label('使用后',exact=True).fill('首轮共 6 人，每场 30 分钟。\n访谈共 120 分钟，预留半小时整理。')
        button('对照检查').click()
        expect(dialog).to_contain_text('退步 1')
        assert dialog.evaluate('d=>d.scrollWidth<=d.clientWidth')
        button('保存复验').click()
        expect(dialog).to_contain_text('暂停召回')
        expect(button('带入对话')).to_have_count(0)
        if os.getenv('TANDEM_QA_SHOTS'):
            page.screenshot(path=str(Path(os.environ['TANDEM_QA_SHOTS'])/'learning.png'))
        button('关闭').click()
        expect(page.locator('#recall [data-act=learn]')).to_have_count(0)
        expect(page.locator('#recall')).not_to_contain_text('访谈排期')
        expect(page.locator('#recall button')).to_have_text('按目标找同伴方法')
        assert not errors,errors
        browser.close()
        print('PASS capture, explicit local review, preview-only public form, AIN consent, import, mobile regression pause')


if __name__ == "__main__":
    run()
