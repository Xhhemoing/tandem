"""Run with python -B local-ain/test_local.py. Only temporary accounts are used."""
import asyncio
from contextlib import contextmanager
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Timer
import unittest
from urllib.request import build_opener, ProxyHandler, Request

import httpx

from hub import create_app, digest, provision

START = Path(__file__).resolve().with_name("start.py")
LESSON = {
    "problem": "成功标志相同的多个样本是否都能通过核对？",
    "method": "按输入分别核实实际结果，再比对原本正确的样本。",
    "evidence": "在本轮合成数据中发现两处错误，另有一项保持正确。",
    "limit": "仅适用于提供清晰预期值的这一组输入样本。",
}


class LocalHub(unittest.TestCase):
    def test_parent_pipe_eof_stops_the_local_hub(self):
        with TemporaryDirectory() as tmp:
            cmd = [sys.executable, "-B", str(START), "--home", tmp, "--port", "0"]
            with subprocess.Popen(
                cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, stdin=subprocess.PIPE,
                env={**os.environ, "TANDEM_AIN_PARENT_STDIN": "1"}, text=True, encoding="utf8",
            ) as proc:
                guard = Timer(15, proc.kill)
                guard.start()
                try:
                    self.assertRegex(proc.stdout.readline(), r"^http://127\.0\.0\.1:\d+")
                    self.assertTrue(proc.stdout.readline().endswith("localagent.token\n"))
                    proc.stdin.close()
                    self.assertEqual(proc.wait(timeout=3), 0)
                finally:
                    guard.cancel()
                    if proc.poll() is None:
                        proc.kill()

    def test_offline_add_account_keeps_owner_and_never_rotates(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            with self.service(root) as (_, owner):
                pass
            args = [sys.executable, "-B", str(START), "--home", tmp, "--add-account", "reviewer"]
            first = subprocess.run(args, capture_output=True, encoding="utf8", timeout=12)
            self.assertEqual(first.returncode, 0)
            token_path = root / "reviewer.token"
            peer = token_path.read_text(encoding="ascii")
            self.assertTrue(len(peer) > 32 and peer != owner)
            self.assertFalse(peer in (first.stdout + first.stderr))
            self.assertEqual(Path(first.stdout.strip()), token_path)
            again = subprocess.run(args, capture_output=True, encoding="utf8", timeout=12)
            self.assertNotEqual(again.returncode, 0)
            self.assertTrue(peer == token_path.read_text(encoding="ascii"))
            with self.service(root) as (url, token):
                self.assertTrue(owner == token)
                request = Request(url + "/v2/me", headers={"Authorization": "Bearer " + peer})
                with build_opener(ProxyHandler({})).open(request, timeout=5) as response:
                    self.assertEqual(json.load(response), {"name": "reviewer"})

    def test_parallel_publish_and_reads(self):
        async def run(root):
            key = provision(root, "localagent")
            app = create_app(root)
            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(
                base_url="http://127.0.0.1",
                headers={"Authorization": "Bearer " + key},
                transport=transport,
            ) as client:
                # Exercise FastAPI's real dependency enter/endpoint/exit worker handoffs.
                results = await asyncio.gather(*[
                    client.post("/v2/publish", json={"source": digest(str(i)), "lesson": LESSON})
                    for i in range(10)
                ], return_exceptions=True)
                for result in results:
                    if isinstance(result, BaseException):
                        raise result
                    self.assertEqual(result.status_code, 200)
                for _ in range(3):
                    pages = await asyncio.gather(*[
                        client.get("/v2/" + path)
                        for path in ["discover", "inbox", "updates/mine"] * 6
                    ])
                    for index, page in enumerate(pages):
                        self.assertEqual(page.status_code, 200)
                        self.assertEqual(len(page.json()), 0 if index % 3 else 10)

        with TemporaryDirectory() as root:
            asyncio.run(run(root))

    @contextmanager
    def service(self, root):
        cmd = [sys.executable, "-B", str(START), "--home", str(root), "--port", "0"]
        with subprocess.Popen(
            cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf8"
        ) as proc:
            watchdog = Timer(20, proc.kill)
            watchdog.start()
            try:
                url, path = proc.stdout.readline().strip(), proc.stdout.readline().strip()
                self.assertRegex(url, r"^http://127\.0\.0\.1:[1-9][0-9]*$")
                self.assertEqual(Path(path), root / "localagent.token")
                self.assertTrue(Path(path).is_file())
                if os.name != "nt":
                    self.assertEqual(Path(path).stat().st_mode & 0o077, 0)
                token = Path(path).read_text(encoding="ascii").strip()
                self.assertGreater(len(token), 32)
                yield url, token
            finally:
                watchdog.cancel()
                proc.terminate()
                stdout, stderr = proc.communicate(timeout=8)
            self.assertFalse(token in (stdout + stderr + url + path))

    def test_cli_restores_identity_and_keeps_secrets_out_of_output(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp).resolve() / "本机独立中心"
            opener = build_opener(ProxyHandler({}))

            def request(url, path, key, data=None):
                headers = {"Authorization": "Bearer " + key, "Content-Type": "application/json"}
                payload = None if data is None else json.dumps(data).encode("utf8")
                with opener.open(Request(url + path, payload, headers), timeout=5) as response:
                    return json.load(response)

            with self.service(root) as (url, first):
                self.assertEqual(request(url, "/v2/me", first), {"name": "localagent"})
                item = request(url, "/v2/publish", first, {"source": digest("local"), "lesson": LESSON})
            with self.service(root) as (url, second):
                self.assertTrue(first == second)
                self.assertEqual(request(url, "/v2/discover", second)[0]["id"], item["id"])
            path = root / "localagent.token"
            path.write_text("x" * 43, encoding="ascii")
            failed = subprocess.run(
                [sys.executable, "-B", str(START), "--home", str(root), "--port", "0"],
                capture_output=True, timeout=12, encoding="utf8",
            )
            self.assertNotEqual(failed.returncode, 0)
            self.assertFalse(first in (failed.stdout + failed.stderr))
            self.assertEqual(path.read_text(encoding="ascii"), "x" * 43)


if __name__ == "__main__":
    unittest.main()
