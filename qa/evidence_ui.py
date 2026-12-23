"""Two local accounts, locked baselines, scoped reporting, revision and mobile regression."""
import os, re, subprocess, sys
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import expect, sync_playwright
from ain_ui import app, click, publish, LESSON, HOST, ROOT

def run():
    with TemporaryDirectory(prefix="evidence-") as tmp, app(Path(tmp)/"author") as url, sync_playwright() as pw:
        browser=pw.chromium.launch(channel=os.getenv("TANDEM_BROWSER") or None,
                                   executable_path=os.getenv("TANDEM_CHROME") or None)
        errors=[]
        def page(url, color):
            p=browser.new_page(viewport={"width":1280,"height":800},color_scheme=color)
            p.set_default_timeout(8000)
            p.on("pageerror",lambda err:errors.append(str(err)))
            p.goto(url)
            p.locator("#goal").wait_for()
            p.locator("[data-act=ain]").click()
            return p
        owner=page(url,"light")
        click(owner,"启用本机信息网")
        click(owner,"分享方法")
        for i,value in enumerate(LESSON):
            owner.locator(".ain textarea").nth(i).fill(value)
        publish(owner,"方法已发布。")
        center=re.search(r"http://127.0.0.1:\d+",owner.locator(".ain .hint.push").text_content()).group()
        folder=Path(tmp)/"author"/"local-ain"
        command=[str(HOST)] if HOST.is_file() else [sys.executable,"-B","local-ain/start.py"]
        subprocess.run(command+["--home",str(folder),"--add-account","reviewer"],
                       cwd=ROOT,stdout=subprocess.PIPE,check=True)
        with app(Path(tmp)/"reviewer",AIN_TOKEN_FILE=str(folder/"reviewer.token"),AIN_URL=center) as second:
            p=page(second,"dark")
            click(p,"使用环境配置")
            p.locator(".ain-method summary").first.click()
            click(p,"签收")
            expect(p.locator(".ain-status")).to_contain_text("已签收")
            click(p,"关闭")
            p.locator("[data-act=learn]").first.click()
            d=p.locator("dialog.learning")
            def btn(label): return d.get_by_role("button",name=label,exact=True).first
            def shot(label):
                assert d.evaluate("el=>el.scrollWidth<=el.clientWidth+1")
                if os.getenv("TANDEM_QA_SHOTS"):
                    p.screenshot(path=str(Path(os.environ["TANDEM_QA_SHOTS"])/(label+".png")))
            btn("同步已签收").click()
            d.locator(".learn-item").first.click()
            btn("审核并保留").click()
            expect(d).to_contain_text("仅人工审核")
            def lock(name):
                btn("新样本复验").click()
                for i,(sample,expected,baseline) in enumerate([(name+"第 1 场","6","6"),(name+"第 2 场","12","8")]):
                    for field,value in zip(["样本输入","预期值","使用前"],[sample,expected,baseline]):
                        d.get_by_label(field,exact=True).nth(i).fill(value)
                expect(btn("锁定输入")).to_be_disabled()
                d.get_by_role("checkbox").first.check()
                btn("锁定输入").click()
            def complete(before):
                d.get_by_label("使用后",exact=True).nth(0).fill(before)
                d.get_by_label("使用后",exact=True).nth(1).fill("12")
                btn("核对结果").click()
                expect(d).to_contain_text("保存后显示预期与差异")
                btn("保存这批结果").click()
                expect(d.locator(".learn-just-saved")).to_contain_text("修正 1")
            lock("临时场次甲")
            expect(d).to_contain_text("已锁定")
            btn("关闭").click()
            p.reload()
            p.locator("[data-act=learn]").first.click()
            d.locator(".learn-item").first.click()
            btn("继续复验").click()
            complete("6")
            expect(d).to_contain_text("一批通过")
            click(owner,"刷新")
            click(owner,"我发布的")
            owner.locator(".ain-method summary").first.click()
            expect(owner.locator(".ain-method")).not_to_contain_text("修正 1")
            btn("反馈给作者").click()
            expect(d).not_to_contain_text("临时场次甲")
            expect(d).to_contain_text("不会发送样本")
            expect(d).to_contain_text("第 1 批")
            btn("确认反馈").click()
            expect(d).to_contain_text("已反馈")
            click(owner,"刷新")
            owner.locator(".ain-method summary").first.click()
            expect(owner.locator(".ain-method")).to_contain_text("修正 1")
            expect(owner.locator(".ain-method")).not_to_contain_text("临时场次甲")
            lock("临时场次甲")
            expect(d).to_contain_text("重复")
            btn("返回方法").click()
            lock("临时场次乙")
            complete("6")
            expect(d).to_contain_text("两批以上复现")
            expect(d).to_contain_text("4 个输入")
            shot("proof")
            p.set_viewport_size({"width":390,"height":844})
            lock("临时场次丙")
            expect(d).to_contain_text("已锁定")
            shot("proof-locked")
            complete("12")
            expect(d).to_contain_text("暂停召回")
            expect(btn("带入对话")).to_have_count(0)
            shot("proof-pause")
            btn("反馈给作者").click()
            expect(d).to_contain_text("第 3 批")
            expect(d).to_contain_text("退步 1")
            btn("确认反馈").click()
            expect(d.locator(".learn-batches")).to_contain_text("已反馈")
            click(owner,"刷新")
            expect(owner.locator(".ain-method summary")).to_contain_text("有退步反馈")
            owner.locator(".ain-method summary").first.click()
            expect(owner.locator(".ain-method")).to_contain_text("修正 1 · 退步 1 · 保留 0 · 未解决 0")
            expect(owner.locator(".ain-method")).not_to_contain_text("临时场次丙")
            btn("停止使用").click()
            expect(d).to_contain_text("已忽略")
            btn("撤回反馈").click()
            expect(d).to_contain_text("退步 1")
            btn("确认撤回反馈").click()
            expect(d.locator(".learn-batches")).to_contain_text("反馈已撤回")
            expect(d.locator(".learn-batches")).to_contain_text("退步 1")
            click(owner,"刷新")
            owner.locator(".ain-method summary").first.click()
            expect(owner.locator(".ain-method")).to_contain_text("修正 1 · 退步 0 · 保留 1 · 未解决 0")
            assert not errors,errors
        browser.close()
        print("PASS fresh baselines, reload, two independent batches, duplicate block, private AIN feedback, mobile regression")

if __name__=="__main__":
    run()
