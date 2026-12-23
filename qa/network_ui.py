"""Temporary four-account v2 host, real desktop and browser, offline fixtures only."""
import json, os, re, subprocess, sys
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import expect, sync_playwright
from ain_ui import app, click, publish, LESSON, HOST, ROOT

def api(p, route, **params):
    return p.evaluate("""async ([r,body])=>(await fetch('/api/'+r,{method:'POST',
      headers:{'X-Tandem':document.querySelector('meta[name=tandem-key]').content,
        'Content-Type':'application/json'},body:JSON.stringify(body)})).json()""",[route,params])

def run():
    with TemporaryDirectory(prefix="network-") as tmp, app(Path(tmp)/"author") as url, sync_playwright() as pw:
        browser=pw.chromium.launch(channel=os.getenv("TANDEM_BROWSER") or None,
                                   executable_path=os.getenv("TANDEM_CHROME") or None)
        errors=[]
        def page(address):
            p=browser.new_page(viewport={"width":1280,"height":800},color_scheme="dark")
            p.set_default_timeout(7500)
            p.on("pageerror",lambda err:errors.append(str(err)))
            p.goto(address)
            p.locator("#goal").wait_for()
            p.locator("[data-act=ain]").click()
            return p
        owner=page(url)
        click(owner,"启用本机信息网")
        click(owner,"分享方法")
        for i,value in enumerate(LESSON):
            owner.locator(".ain textarea").nth(i).fill(value)
        publish(owner,"方法已发布。")
        center=re.search(r"http://127.0.0.1:\d+",owner.locator(".ain .hint.push").text_content()).group()
        folder=Path(tmp)/"author"/"local-ain"
        command=[str(HOST)] if HOST.is_file() else [sys.executable,"-B","local-ain/start.py"]
        def account(name):
            subprocess.run(command+["--home",str(folder),"--add-account",name],
                           cwd=ROOT,stdout=subprocess.PIPE,check=True)
            return app(Path(tmp)/name,AIN_TOKEN_FILE=str(folder/(name+".token")),AIN_URL=center)
        for name in ("reviewone","reviewtwo"):
            with account(name) as reviewer:
                peer=page(reviewer)
                click(peer,"使用环境配置")
                peer.locator(".ain-method summary").first.click()
                click(peer,"签收")
                expect(peer.locator(".ain-status")).to_contain_text("已签收")
                connection=api(peer,"ain/status")["connection"]
                publication=api(peer,"ain/snapshot",connection=connection)["catalog"][0]["id"]
                trials=[dict(sample=name+"A",expected="a",before="a",after="a"),
                        dict(sample=name+"B",expected="b",before="c",after="b")]
                assert api(peer,"ain/feedback",connection=connection,id=publication,
                           confirmed=True,trials=trials)["fresh"]
                peer.close()
        with account("reader") as address:
            p=page(address)
            click(p,"使用环境配置")
            p.locator(".ain-method summary").first.wait_for()
            click(p,"关闭")
            goal="请核对同一批样本的预期值与错误结果"
            p.locator("#goal").fill(goal)
            p.get_by_role("button",name="按目标找同伴方法",exact=True).first.click()
            d=p.locator("dialog.learning")
            def press(label):
                d.get_by_role("button",name=label,exact=True).first.click()
            def shot(name):
                assert d.evaluate("el=>el.scrollWidth<=el.clientWidth+1")
                if os.getenv("TANDEM_QA_SHOTS"):
                    p.screenshot(path=str(Path(os.environ["TANDEM_QA_SHOTS"])/(name+".png")))
            expect(d).to_contain_text(LESSON[0])
            shot("network-discover")
            press("签收并本机试用")
            expect(d).to_contain_text("仅本机试用")
            expect(d.get_by_role("button",name="带入对话")).to_have_count(0)
            expect(d.get_by_role("button",name="审核并保留")).to_have_count(0)
            press("新样本复验")
            for i,values in enumerate([("试用对照","6","6"),("试用挑战","12","8")]):
                for key,value in zip(["样本输入","预期值","使用前"],values):
                    d.get_by_label(key,exact=True).nth(i).fill(value)
            d.get_by_role("checkbox").first.check()
            press("锁定输入")
            for i,answer in enumerate(["6","12"]):
                d.get_by_label("使用后",exact=True).nth(i).fill(answer)
            press("核对结果")
            press("保存这批结果")
            expect(d.locator(".learn-impact")).to_contain_text("1 / 2")
            expect(d.locator(".learn-impact")).to_contain_text("2 / 2")
            expect(d.locator(".learn-impact")).to_contain_text("+1")
            shot("trial-performance")
            press("反馈给作者")
            expect(d).not_to_contain_text("试用挑战")
            press("确认反馈")
            expect(d).to_contain_text("已反馈给作者")
            press("撤回反馈")
            expect(d).to_contain_text("上一份")
            press("确认撤回反馈")
            expect(d.locator(".learn-batches")).to_contain_text("反馈已撤回")
            connection=api(p,"ain/status")["connection"]
            catalog=api(p,"ain/snapshot",connection=connection)["catalog"]
            assert catalog[0]["community"]["receivers"]==2
            press("审核并保留")
            press("核对信息网来源")
            expect(d).to_contain_text("2 个其他账号")
            assert "reviewone" not in d.text_content() and "reviewtwo" not in d.text_content()
            p.set_viewport_size({"width":390,"height":844})
            shot("network-reports")
            press("关闭")
            p.locator("[data-act=crewQuick]").click()
            d=p.locator("dialog.crew")
            press("查找信息网方法")
            press("选用这条方法")
            d.get_by_label("本次目标").fill(goal+"。")
            expect(d).not_to_contain_text(LESSON[1])
            press("查找信息网方法")
            press("选用这条方法")
            press("关闭")
            p.locator("[data-act=crewQuick]").click()
            expect(d).not_to_contain_text(LESSON[1])
            press("查找信息网方法")
            press("选用这条方法")
            expect(d).to_contain_text(LESSON[1])
            shot("network-select")
            press("核对输入")
            expect(d).to_contain_text(LESSON[1])
            press("返回设置")
            d.get_by_label("我已确认执行范围和次数").check()
            press("启动组队")
            expect(p.locator(".trace")).to_contain_text("拆分任务")
            planner=api(p,"inbox")["tasks"][0]
            assert LESSON[1] in api(p,"take",**planner)["prompt"]
            text=json.dumps({"steps":[dict(name="核对结果",task="逐组检查",skill="research",needs=[])]},ensure_ascii=False)
            assert api(p,"submit",**planner,text=text)["ok"]
            worker=api(p,"inbox")["tasks"][0]
            assert LESSON[1] in api(p,"take",**worker)["prompt"]
            click(owner,"我发布的")
            owner.locator(".ain-method summary").first.click()
            click(owner,"撤回")
            click(owner,"确认撤回")
            expect(owner.locator(".ain-status")).to_have_text("方法已撤回。")
            assert not api(p,"inbox")["tasks"]
            assert "error" in api(p,"take",**worker)
            assert "error" in api(p,"submit",**worker,text="迟到的提交")
        click(owner,"断开")
        browser.close()
        assert not errors,errors
        print("PASS v2 host, 4 accounts, goal discovery, isolated trial and local delta, report retraction, adoption, downstream prompt, withdrawal")
if __name__=="__main__":
    run()
