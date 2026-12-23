"""Run with Python Playwright and Chromium. No real account or public endpoint is used."""
from contextlib import contextmanager
import os
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
NODE = ROOT / "runtime" / "node.exe"
HOST = ROOT / "runtime" / "ain-host" / "ain-host.exe"
LESSON = [
    "同一批样本的成功标志为何没有揭示错误结果？",
    "对每组输入分别验证预期值与实际结果，并保留对照。",
    "三项输入中修正了两项错误，原本正确的一项保持正确。",
    "此方法仅用于可以独立核对预期结果的输入。",
]


@contextmanager
def app(home, **settings):
    entry = """
        import {createApp} from './server.mjs'
        let app
        // Windows may allocate a test port that Chromium blocks for navigation.
        const blocked=new Set([1011,1021,1022,1023,1040,1720,1723,2049,3659,4045,5060,5061,6000,6566,6665,6666,6667,6668,6669,6697,10080])
        do {
            app?.close()
            app=await createApp({port:0})
        } while(blocked.has(Number(new URL(app.address).port)))
        console.log(app.address)
        process.stdin.on('data',()=>{app.close();process.exit(0)})
    """
    env = {k: v for k, v in os.environ.items() if not k.startswith("AIN_")}
    env.update(TANDEM_HOME=str(home), PYTHONUTF8="1", **settings)
    proc = subprocess.Popen(
        [os.getenv("NODE") or (str(NODE) if NODE.is_file() else "node"),
         "--no-warnings", "--input-type=module", "-e", entry],
        cwd=ROOT, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
    )
    try:
        url = proc.stdout.readline().decode().strip()
        assert re.fullmatch(r"http://127\.0\.0\.1:\d+", url)
        yield url
    finally:
        try:
            proc.communicate(input=b"stop", timeout=8)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()


def click(page, label):
    page.locator("dialog.ain").get_by_role("button", name=label, exact=True).first.click()


def publish(page, expected):
    click(page, "预览发布")
    expect(page.get_by_role("button", name="发布到整个中心")).to_be_disabled()
    page.locator("dialog.ain input[type=checkbox]").check()
    click(page, "发布到整个中心")
    expect(page.locator(".ain-status")).to_have_text(expected)


def screen(page, name):
    assert page.locator("dialog.ain").evaluate("el=>el.scrollWidth<=el.clientWidth")
    if os.getenv("TANDEM_QA_SHOTS"):
        page.screenshot(path=str(Path(os.environ["TANDEM_QA_SHOTS"]) / (name + ".png")))


def main():
    with TemporaryDirectory(prefix="ain-ui-") as tmp, sync_playwright() as pw, app(Path(tmp) / "a") as host:
        browser = pw.chromium.launch(channel=os.getenv("TANDEM_BROWSER") or None,
                                     executable_path=os.getenv("TANDEM_CHROME") or None)
        errors = []

        def workspace(url, mode):
            page = browser.new_page(viewport={"width": 1280, "height": 800}, color_scheme=mode)
            page.set_default_timeout(12000)
            page.on("pageerror", lambda err: errors.append(str(err)))
            page.goto(url)
            page.locator("#goal").wait_for()
            page.locator("[data-act=ain]").click()
            return page

        owner = workspace(host, "light")
        click(owner, "启用本机信息网")
        click(owner, "分享方法")
        for i, value in enumerate(LESSON):
            owner.locator(".ain textarea").nth(i).fill(value)
        publish(owner, "方法已发布。")
        url = re.search(r"http://127.0.0.1:\d+", owner.locator(".ain .hint.push").text_content()).group()
        folder = Path(tmp) / "a" / "local-ain"
        command = [str(HOST)] if HOST.is_file() else [sys.executable, "-B", "local-ain/start.py"]
        subprocess.run(command + ["--home", str(folder), "--add-account", "reviewer"],
                       cwd=ROOT, stdout=subprocess.PIPE, check=True)

        with app(Path(tmp) / "b", AIN_TOKEN_FILE=str(folder / "reviewer.token"), AIN_URL=url) as target:
            reader = workspace(target, "dark")
            click(reader, "使用环境配置")
            reader.locator(".ain input[type=search]").fill("标志 结果")
            reader.locator(".ain-method summary").first.click()
            screen(reader, "ain-search")
            click(reader, "签收并带入")
            expect(reader.locator("#chips")).to_contain_text("信息网")
            assert not reader.locator("#goal").input_value()
            state = reader.evaluate("""async ()=>(await fetch('/api/state',{method:'POST',headers:{
                'X-Tandem':document.querySelector('meta[name=tandem-key]').content
              },body:'{}'})).json()""")
            assert state["p"]["jobs"] == []
            assert all(field in state["p"]["entries"][0]["text"] for field in LESSON)

            reader.locator("[data-act=ain]").click()
            click(reader, "收件箱")
            reader.locator(".ain-method summary").first.click()
            click(reader, "提交复验")
            reader.set_viewport_size({"width": 390, "height": 844})
            for i, value in enumerate(["a", "a", "a", "a", "b", "b", "c", "b"]):
                reader.locator(".ain-trial input").nth(i).fill(value)
            screen(reader, "ain-feedback")
            click(reader, "核对统计")
            click(reader, "确认提交")
            expect(reader.locator(".ain-status")).to_have_text("复验结果已提交。")
            click(owner, "刷新")
            click(owner, "更新")
            expect(owner.locator(".ain-update")).to_contain_text("修正 1 · 退步 0 · 保留 1")

            click(owner, "我发布的")
            owner.locator(".ain-method summary").first.click()
            click(owner, "修订")
            owner.locator(".ain textarea").nth(3).fill(LESSON[3] + "必须有独立采样。")
            publish(owner, "修订已发布。")
            click(reader, "刷新")
            click(reader, "更新")
            expect(reader.locator(".ain-update")).to_contain_text("发布了修订")
            reader.locator(".ain-method summary").first.click()
            expect(reader.locator(".ain-method")).to_contain_text("必须有独立采样。")
            screen(reader, "ain-revision")
            click(reader, "签收")
            expect(reader.locator(".ain-status")).to_contain_text("已签收")
            owner.locator(".ain-method summary").first.click()
            click(owner, "撤回")
            click(owner, "确认撤回")
            expect(owner.locator(".ain-status")).to_have_text("方法已撤回。")
            click(reader, "刷新")
            click(reader, "更新")
            expect(reader.locator(".ain-update").first).to_contain_text("已撤回方法")
        click(owner, "断开")
        expect(owner.get_by_role("button", name="启用本机信息网")).to_be_visible()
        browser.close()
        assert not errors, errors
        print("PASS two workspaces, explicit publication, local draft, replay, revision, withdrawal")


if __name__ == "__main__":
    main()
