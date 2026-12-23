"""Start a private, persistent loopback AIN v2 server for the local desktop."""
import argparse
from contextlib import closing
import os
from pathlib import Path
import re
import sqlite3
import sys
from threading import Thread

try:
    import uvicorn
    from hub import connect, create_app, digest, provision
except ImportError:
    sys.exit("Missing local AIN dependencies. Run python -m pip install -r local-ain/requirements.txt")


ACCOUNT = "localagent"


def create_key(root, name):
    if not re.fullmatch(r"[a-z][a-z0-9_-]{0,31}", name) or re.fullmatch(
        r"con|prn|aux|nul|com[0-9]|lpt[0-9]", name
    ):
        raise ValueError("invalid name")
    path = root / (name + ".token")
    fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    with os.fdopen(fd, "w", encoding="ascii") as output:
        output.write(provision(root, name))
        output.flush()
        os.fsync(output.fileno())
    return path


def prepare(root, add=None):
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    token_file = root / (ACCOUNT + ".token")
    registry = root / "accounts.db"
    if token_file.is_symlink() or registry.is_symlink():
        raise ValueError("unexpected symlink")
    if add or token_file.exists() or registry.exists():
        # Never rotate an existing account or adopt an unrelated registry silently.
        if not registry.is_file() or not token_file.is_file() or token_file.stat().st_size > 100:
            raise ValueError("missing credentials or registry")
        if os.name != "nt" and token_file.stat().st_mode & 0o077:
            raise ValueError("insecure permissions")
        key = token_file.read_text(encoding="ascii").strip()
        with closing(connect(registry)) as db:
            if not re.fullmatch(r"[A-Za-z0-9_-]{43}", key) or not db.execute(
                "SELECT 1 FROM accounts WHERE name=? AND token=?", (ACCOUNT, digest(key))
            ).fetchone():
                raise ValueError("identity mismatch")
    else:
        return create_key(root, ACCOUNT)
    return create_key(root, add) if add else token_file


def wait_for_parent(server):
    # Raw I/O avoids retaining a buffered stream lock during interpreter shutdown.
    try:
        while os.read(0, 1024):
            pass
    except OSError:
        pass
    server.should_exit = True


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    base = Path(os.environ.get("TANDEM_HOME") or Path.home() / ".tandem")
    parser.add_argument("--home", type=Path, default=base / "local-ain")
    parser.add_argument("--port", type=int, default=43970)
    parser.add_argument("--add-account", help="Provision a second local identity and exit.")
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error("use port 0 through 65535")
    root = args.home.expanduser().resolve()
    try:
        if args.add_account == "":
            raise ValueError("empty name")
        token_file = prepare(root, args.add_account)
        if args.add_account:
            print(token_file, flush=True)
            return
        app = create_app(root)
    except FileExistsError:
        sys.exit("The token file already exists. No credential was replaced.")
    except (ValueError, OSError, sqlite3.Error):
        sys.exit("Local AIN cannot open its private data. Check permissions and the matching token and database.")

    class Server(uvicorn.Server):
        async def startup(self, sockets=None):
            await super().startup(sockets=sockets)
            if self.started:
                actual_port = self.servers[0].sockets[0].getsockname()[1]
                print(f"http://127.0.0.1:{actual_port}", flush=True)
                print(token_file, flush=True)

    config = uvicorn.Config(app, host="127.0.0.1", port=args.port, proxy_headers=False,
                            log_level="error", access_log=False)
    server = Server(config)
    if os.environ.get("TANDEM_AIN_PARENT_STDIN") == "1":
        Thread(target=wait_for_parent, args=(server,), daemon=True).start()
    server.run()


if __name__ == "__main__":
    main()
