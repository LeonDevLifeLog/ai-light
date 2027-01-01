"""仅供临时草稿 PR。准备阶段下载公开材料，收件阶段在无外网容器内运行。"""
import base64
import hashlib
import http.client
import json
import os
import re
import shlex
import shutil
import socket
import subprocess
import sys
import tarfile
import tempfile
import time
import traceback
from pathlib import Path

PACKAGE = "@ai-light/adapter"
REGISTRY = "https://registry.npmjs.org/"
ARCHIVE = REGISTRY + PACKAGE + "/-/adapter-{}.tgz"
OLD = "sha512-Ypn1qfvrKQC0eFRCn43TuKpd8aROjg3te/NAB2E7Yutb2Ixv3KCyRpwCD4XOXr/FRGG1hrWr+VXSIsYesuXh5A=="
NEW = "sha512-GQUbIDf++UWJZUg1EZ4F2yKBxfuyLo/nJnvtBhh0BTYqgDt3T8nG8H4Bs4MlXXLavJsfHoEtynj7GxnJGOIv0Q=="
NPM = "sha512-SDd/hHg3KqHE5Ht2NHWxNYNtqCQ2pXAPLl6OtQhPyED5PHsRfrOtO199MZTIG2cQoQ1ZRI9t28shrD+2cr3AAw=="
DEB = "157ef702d73f5dc51498f7a70ec9f111b17a833256a89ffb2a36159b084756c0"
ELF = "802ab93dbdc655278034b4732aedacfa99f040c6f9209a0c5cff624113a2f2a4"
CLI = "0941b06534d4d1b438a84ae63bbbca95ebd055d5f698b56e0c1bfe0abf731e28"
BUNDLE = "f9f1338ce1a8b56a62bb4993b3fd761510bae6bef74eed16ee7cb460ea09a57a"
BINARY = Path("/opt/desktop/usr/bin/ai-light")
NODE = Path("/usr/local/bin/node")
NPM_BIN = Path("/opt/npm/bin/npm-cli.js")
HERE = Path(__file__).resolve().parent
SUFFIX = ["hook", "antigravity", "--managed-by", "ai-light", "--schema", "1"]


def evidence(step, **values):
    # 不打印子进程原始输出、环境、运行描述文件、命令文本或异常内容。
    print("EVIDENCE " + json.dumps(dict(step=step, **values), ensure_ascii=False), flush=True)


def check(ok, reason):
    if not ok:
        raise AssertionError(reason)


def run(args, *, data=None, env=None, cwd=None, timeout=45, expected=0, quiet=False):
    p = subprocess.run(args, input=data, env=env, cwd=cwd, capture_output=True, timeout=timeout)
    check(p.returncode == expected, f"{Path(args[0]).name} exit={p.returncode}, expected={expected}")
    check(not quiet or not p.stderr, "unexpected stderr")
    return p.stdout


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def verify(path, expected):
    value = sha(path)
    if expected.startswith("sha512-"):
        value = "sha512-" + base64.b64encode(hashlib.sha512(path.read_bytes()).digest()).decode()
    check(value == expected, path.name + " digest mismatch")


def download(url, dest, expected=None):
    run(["curl", "-qfsSL", "--proto", "=https", "--proto-redir", "=https",
         "--max-time", "35", "--retry", "2", "-o", dest, url], timeout=115)
    if expected:
        verify(dest, expected)


def prepare(root, candidate, head):
    """绝不把仓库、Git 凭据或任务环境作为 Docker 上下文。"""
    check(all(re.fullmatch("[0-9a-f]{40}", s) for s in (candidate, head)), "invalid revision")
    evidence("revisions", candidate=candidate, probe=head)
    os.environ["HOME"] = str(root)
    payload = root / "context"
    payload.mkdir()
    for name in ("run.py", "Dockerfile"):
        shutil.copyfile(HERE / name, payload / name)
    download(REGISTRY + "npm/-/npm-11.19.0.tgz", payload / "npm.tgz", NPM)
    run(["tar", "-xzf", payload / "npm.tgz", "-C", root])
    npm = ["node", root / "package/bin/npm-cli.js"]
    check(run([*npm, "-v"]).strip() == b"11.19.0", "npm version")
    info = json.loads(run([*npm, "pack", "--ignore-scripts", "--offline", "--json",
                           "--pack-destination", root], cwd=HERE.parents[1]))[0]
    packed = root / "ai-light-adapter-0.1.8.tgz"
    verify(packed, NEW)
    check(info["entryCount"] == 15 and info["integrity"] == NEW, "package file count or SRI")
    check(not any("test" in item["path"] or "receiver" in item["path"]
                  for item in info["files"]), "test file in npm tarball")
    evidence("npm pack", npm="11.19.0", files=15, size=packed.stat().st_size,
             sha256=sha(packed), sri=NEW)
    download(ARCHIVE.format("0.1.7"), payload / "old.tgz", OLD)
    download(REGISTRY + "@ai-light%2fadapter", root / "metadata")
    metadata = json.loads((root / "metadata").read_bytes())
    # 正式发布后同一测试自动切换到公共 registry 的完整原包，字节不符即停止。
    if "0.1.8" in metadata["versions"]:
        dist = metadata["versions"]["0.1.8"]["dist"]
        check(metadata["dist-tags"]["latest"] == "0.1.8" and dist["integrity"] == NEW
              and dist["tarball"] == ARCHIVE.format("0.1.8"), "unexpected public metadata")
        download(dist["tarball"], payload / "candidate.tgz", NEW)
        check(packed.read_bytes() == (payload / "candidate.tgz").read_bytes(), "public tarball differs")
        evidence("public npm tarball", latest="0.1.8", byteIdentical=True)
    else:
        check(metadata["dist-tags"]["latest"] == "0.1.7", "unexpected baseline")
        shutil.copyfile(packed, payload / "candidate.tgz")
        evidence("candidate tarball", publicLatest="0.1.7")
    download("https://github.com/LeonDevLifeLog/ai-light/releases/download/v0.7.0/"
             "AI-Light_0.7.0_amd64.deb", payload / "ai-light.deb", DEB)
    for item in payload.iterdir():
        item.chmod(0o644)
    name = f"ai-light-check-{head[:12]}-{os.getpid()}"
    evidence("image build", image=name, deb=DEB)
    run(["docker", "build", "--quiet", "-t", name, payload], timeout=295)
    try:
        cmd = ["docker", "run", "--rm", "--name", name, "--init", "--network=none",
               "--read-only", "--tmpfs=/tmp:rw,exec,nosuid,nodev,mode=1777,size=512m",
               "--user=1000:1000", "--cap-drop=ALL", "--security-opt=no-new-privileges",
               "--shm-size=384m", "--pids-limit=384", name]
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=110)
        lines = [s for s in result.stdout.splitlines() if s.startswith("EVIDENCE ")]
        for line in lines:
            print(line, flush=True)
        check(result.returncode == 0, f"container exit={result.returncode}")
        check(lines and json.loads(lines[-1][9:])["step"] == "passed", "missing final assertion")
    finally:
        # 仅处理本次创建的临时容器和镜像，不清理其他资源。
        subprocess.run(["docker", "rm", "-f", name], capture_output=True, timeout=15)
        run(["docker", "image", "rm", name], timeout=25)
        evidence("container and image removed")


class Desktop:
    def __init__(self, root):
        self.root = root
        self.home = root / "service"
        self.home.mkdir(mode=0o700)
        self.runtime = self.home / "runtime.json"
        self.bundle = self.home / "antigravity-adapter/cli.mjs"
        self.log = root / "desktop.log"
        self.count = 0

    def __enter__(self):
        env = dict(os.environ, HOME=str(self.root), AILIGHT_HOME=str(self.home),
                   XDG_RUNTIME_DIR=str(self.root), XDG_CONFIG_HOME=str(self.root / "config"),
                   XDG_CACHE_HOME=str(self.root / "cache"), XDG_DATA_HOME=str(self.root / "data"))
        with self.log.open("wb") as log:
            self.proc = subprocess.Popen([BINARY], cwd=self.root, env=env, stdin=subprocess.DEVNULL,
                                         stdout=subprocess.DEVNULL, stderr=log)
        try:
            end = time.monotonic() + 35
            while not self.runtime.is_file() and time.monotonic() < end:
                self.alive()
                time.sleep(0.1)
            check(self.runtime.is_file(), "runtime not ready")
            info = json.loads(self.runtime.read_bytes())
            check(info["pid"] == self.proc.pid and info["desktopVersion"] == "0.7.0"
                  and info["authToken"] and info["protocol"]["min"] == 1, "runtime identity")
            transport = info["transport"]
            check(transport["host"] == "127.0.0.1" and transport["type"] == "http", "transport")
            self.port = transport["port"]
            self.verify_listener()
            check(self.get("health") == {"ok": True, "version": "0.7.0"}, "health")
            before = self.status()
            time.sleep(0.8)
            check(before == self.status() and before["state"] == "IDLE" and not before["source"]
                  and not before["session"] and not self.signals(), "unstable initial state")
            evidence("ready", pid=self.proc.pid, listener=f"127.0.0.1:{self.port}", elf=ELF,
                     desktop="0.7.0", state=before["state"], singleInstance=True)
            return self
        except BaseException:
            self.close()
            raise

    def alive(self):
        result = self.proc.poll()
        if result is not None:
            data = self.log.read_text(errors="replace").lower()
            markers = [s for s in ("bwrap", "gtk-warning", "sandbox", "permission denied",
                       "operation not permitted", "libappindicator", "panic", "webkit", "dbus",
                       "tray_initialized", "cannot open display", "hook_server_start_failed") if s in data]
            evidence("desktop exited", exit=result, diagnostics=markers)
            raise AssertionError("desktop stopped")

    def verify_listener(self):
        self.alive()
        proc = Path("/proc") / str(self.proc.pid)
        check((proc / "exe").samefile(BINARY) and sha(proc / "exe") == ELF, "running executable")
        same = []
        for link in Path("/proc").glob("[0-9]*/exe"):
            try:
                if link.samefile(BINARY):
                    same.append(int(link.parent.name))
            except (FileNotFoundError, PermissionError):
                pass
        check(same == [self.proc.pid], "not an exclusive instance")
        tcp = [s.split() for s in Path("/proc/net/tcp").read_text().splitlines()[1:]]
        sockets = [s[9] for s in tcp if s[1] == f"0100007F:{self.port:04X}" and s[3] == "0A"]
        descriptors = set()
        for fd in (proc / "fd").iterdir():
            try:
                descriptors.add(os.readlink(fd))
            except FileNotFoundError:
                pass  # 其他线程可能刚刚关闭无关文件。
        check(len(sockets) == 1 and f"socket:[{sockets[0]}]" in descriptors, "listener PID mismatch")

    def get(self, resource):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=3)
        try:
            conn.request("GET", "/api/" + resource)
            result = conn.getresponse()
            check(result.status == 200, "desktop API status")
            return json.loads(result.read())
        finally:
            conn.close()

    def status(self):
        self.alive()
        data = self.get("status")
        service = data["service"]
        check(service["version"] == "0.7.0" and service["port"] == self.port
              and service["tokenEnabled"] and not data["device"]["connected"], "desktop identity")
        return data["business"]

    def signals(self):
        # Rust tracing 的默认文本格式可能带有 ANSI 样式。只读取必要的白名单字段。
        plain = re.sub(r"\x1b\[[0-9;]*m", "", self.log.read_text(errors="replace"))
        rows = []
        for line in plain.splitlines():
            fields = dict(re.findall(r'\b([a-z_]+)="?([\w.-]+)', line))
            if fields.get("event", "").startswith("hook_signal_") or (
                    fields.get("event") == "business_state_transition" and fields.get("reason") == "signal"):
                rows.append(fields)
        return rows

    def check_delivery(self, before, marker, expected, hook):
        expected_hash = hashlib.sha256(marker.encode()).hexdigest()
        after = self.status()
        # 同一请求须恰好一次收到、切换和通过，三条记录的 signal_id 必须一致。
        batch = self.signals()[self.count * 3:]
        evidence("observation", marker=marker, hook=hook, expected=expected,
                 expectedSession=expected_hash, before=before, after=after, records=len(batch))
        check(len(batch) == 3, "missing or repeated signal")
        received, transition, accepted = batch
        signal = received.get("signal_id", "")
        check(re.fullmatch("sig-[0-9a-f]+-[0-9a-f]+", signal)
              and all(row["signal_id"] == signal for row in batch), "signal identity")
        check(received["event"] == "hook_signal_received" and received["source"] == "antigravity"
              and received["state"] == expected and received["has_session"] == "true", "received")
        check(transition["event"] == "business_state_transition"
              and transition["from_state"] == before["state"] and transition["to_state"] == expected,
              "business state transition")
        check(accepted["event"] == "hook_signal_accepted" and accepted["applied"] == "true",
              "accepted and applied")
        check(after["source"] == "antigravity" and after["session"] == expected_hash
              and after["state"] == expected and after["sinceTs"] > before["sinceTs"], "snapshot")
        self.count += 1
        evidence("accepted", sequence=self.count, signal=signal, applied=True, exactlyOnce=True,
                 hookExit=0, stderrEmpty=True)

    def stable(self):
        before = self.status()
        start = time.monotonic()
        for _ in range(10):
            time.sleep(0.1)
            check(self.status() == before and len(self.signals()) == 3 * self.count, "unstable window")
        evidence("stable", durationMs=int(1000 * (time.monotonic() - start)),
                 before=before, after=self.status(), accepted=self.count)

    def close(self):
        if self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=6)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait(timeout=3)
        evidence("desktop stopped", pid=self.proc.pid, exit=self.proc.returncode)

    def __exit__(self, *exc):
        self.close()


class Installation:
    def __init__(self, desktop, name):
        self.desktop = desktop
        self.name = name
        self.home = desktop.root / (name + " user")
        self.home.mkdir()
        self.prefix = self.home / "npm prefix"
        self.script = self.prefix / "lib/node_modules/@ai-light/adapter/dist/cli.js"
        self.config = self.home / ".gemini/config/hooks.json"
        self.env = dict(HOME=str(self.home), AILIGHT_HOME=str(desktop.home),
                        PATH=f"{self.prefix}/bin:/usr/local/bin:/usr/bin:/bin",
                        npm_config_prefix=str(self.prefix), npm_config_cache=str(self.home / "cache"),
                        npm_config_update_notifier="false", npm_config_offline="true")
        check(not self.config.exists() and not self.prefix.exists(), "nonempty installation")

    def install(self, old=False):
        package = HERE / ("old.tgz" if old else "candidate.tgz")
        version = "0.1.7" if old else "0.1.8"
        verify(package, OLD if old else NEW)
        run([NODE, NPM_BIN, "install", "--global", "--offline", "--ignore-scripts",
             "--no-fund", "--no-audit", package], cwd=self.home, env=self.env)
        actual = Path(shutil.which("ailight-adapter", path=self.env["PATH"]))
        check(actual == self.prefix / "bin/ailight-adapter" and actual.resolve() == self.script,
              "npm executable realpath")
        with tarfile.open(package) as tar:
            check(tar.extractfile("package/dist/cli.js").read() == self.script.read_bytes(),
                  "script differs from tarball")
        check(self.cli("version") == {"name": PACKAGE, "version": version}, "installed version")
        check(not self.config.exists() and not self.desktop.bundle.exists(), "implicit registration")
        evidence("npm install", scenario=self.name, version=version, bin=str(actual),
                 realpath=str(actual.resolve()), sha256=sha(self.script), exit=0)

    def cli(self, action, expected=0, bundled=False):
        cmd = [NODE, self.desktop.bundle] if bundled else ["ailight-adapter"]
        response = json.loads(run([*cmd, action, "antigravity", "--json"], env=self.env,
                                  cwd=self.home, expected=expected, quiet=True))
        check(response["ok"] == (expected == 0), "CLI result")
        return response["data"] if expected == 0 else response["error"]

    def negative(self):
        before = self.desktop.status()
        for attempt in range(2):
            check(self.cli("install", 1)["code"] == "TOOL_NOT_SUPPORTED", "0.1.7 negative")
            check(not self.config.exists(), "0.1.7 unexpectedly produced hooks")
            evidence("0.1.7 registration", attempt=attempt + 1, exit=1,
                     code="TOOL_NOT_SUPPORTED", config=False, generatedCommands=0)
        self.desktop.stable()
        check(self.desktop.status() == before, "0.1.7 changed desktop")

    def register(self, bundled=False):
        check(self.cli("install", bundled=bundled)["changed"], "registration")
        snapshot = self.config.read_bytes()
        check(not self.cli("install", bundled=bundled)["changed"], "idempotence")
        current = self.cli("detect", bundled=bundled)
        check(current["managedCount"] == 4 and current["connected"] and
              Path(current["path"]) == self.config and snapshot == self.config.read_bytes(), "detection")
        script = self.desktop.bundle if bundled else self.script
        verify(script, BUNDLE if bundled else CLI)
        group = json.loads(snapshot)["ai-light"]
        check(set(group) == {"PreInvocation", "PreToolUse", "PostToolUse", "Stop"}, "event set")
        self.commands = {}
        for key, items in group.items():
            check(len(items) == 1, "duplicate event")
            if key.endswith("ToolUse"):
                check(items[0]["matcher"] == "ask_question", "matcher")
                items = items[0]["hooks"]
            check(len(items) == 1 and items[0]["timeout"] == 2, "handler count")
            cmd = items[0]["command"]
            check(shlex.split(cmd) == [str(NODE), str(script), *SUFFIX], "unexpected command")
            self.commands[key] = cmd
        evidence("registration", scenario=self.name, count=4, entry=str(script), sha256=sha(script),
                 commandSha256={k: hashlib.sha256(v.encode()).hexdigest()
                                for k, v in self.commands.items()})

    def send(self, key, marker, expected, **fields):
        data = dict(hookEventName=key, conversationId=marker, rootConversationId=marker, **fields)
        before = self.desktop.status()
        check(len(self.desktop.signals()) == self.desktop.count * 3, "unexpected earlier event")
        response = run(["/bin/sh", "-c", self.commands[key]], env=self.env, cwd=self.home,
                       data=json.dumps(data).encode(), quiet=True, timeout=3)
        check(json.loads(response) == ({"decision": "stop"} if key == "Stop" else {}), "neutral response")
        self.desktop.check_delivery(before, marker, expected, key)

    def replay(self, label):
        self.desktop.verify_listener()
        for reason, expected in [("NO_TOOL_CALL", "SUCCESS"), ("USER_CANCELED", "IDLE"), ("ERROR", "ERROR")]:
            marker = f"ai_light_{label}_{reason}"
            self.send("PreInvocation", marker, "WORKING", invocationNum=0)
            if reason == "NO_TOOL_CALL":
                self.send("PreToolUse", marker, "WAITING", toolCall={"name": "ask_question"})
                self.send("PostToolUse", marker, "WORKING", toolCall={"name": "ask_question"})
            self.send("Stop", marker, expected, terminationReason=reason, fullyIdle=True)
        self.desktop.stable()


def exercise(root):
    check(os.getuid() == 1000 and os.getgid() == 1000, "unexpected user")
    check([name for _, name in socket.if_nameindex()] == ["lo"], "unexpected network interface")
    status = Path("/proc/self/status").read_text()
    check(re.search(r"CapEff:\s+0+\b", status) and re.search(r"NoNewPrivs:\s+1\b", status), "privileges")
    check(not any(Path("/dev").glob("hidraw*")) and not Path("/dev/bus/usb").exists(), "device access")
    for name, digest in [("ai-light.deb", DEB), ("npm.tgz", NPM), ("old.tgz", OLD), ("candidate.tgz", NEW)]:
        verify(HERE / name, digest)
    verify(BINARY, ELF)
    check(run(["dpkg-deb", "-f", HERE / "ai-light.deb", "Version"]).strip() == b"0.7.0", "deb version")
    check(run([NODE, "-v"]).strip() == b"v24.24.0", "node version")
    check(run([NODE, NPM_BIN, "-v"]).strip() == b"11.19.0", "npm version")
    evidence("isolated", uid=os.getuid(), network="lo", capabilities=0, noNewPrivileges=True,
             node="24.24.0", npm="11.19.0", deb=DEB, elf=ELF)
    with Desktop(root) as desktop:
        fresh = Installation(desktop, "fresh")
        fresh.install()
        fresh.register()
        fresh.replay("fresh")
        upgrade = Installation(desktop, "upgrade")
        upgrade.install(old=True)
        upgrade.negative()
        upgrade.install()
        upgrade.register()
        upgrade.replay("upgrade")
        # 两次独立包验证完毕才提供内置脚本，直接取自同一已验 ELF。
        desktop.bundle.parent.mkdir()
        desktop.bundle.write_bytes(BINARY.read_bytes()[2913031:2913031 + 27433])
        verify(desktop.bundle, BUNDLE)
        upgrade.register(bundled=True)
        check(not upgrade.cli("detect")["connected"], "desktop takeover")
        upgrade.replay("bundled")
        upgrade.register()
        check(not upgrade.cli("detect", bundled=True)["connected"], "npm takeover")
        upgrade.replay("switched_back")
        for app in (fresh, upgrade):
            check(app.cli("uninstall")["changed"] and app.cli("detect")["managedCount"] == 0,
                  "disconnect")
        desktop.verify_listener()
        check(desktop.count == 32 and len(desktop.signals()) == 96, "final signal count")


if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["--inside"]:
            with tempfile.TemporaryDirectory(prefix="receiver-") as directory:
                exercise(Path(directory))
            evidence("passed", applied=32, oldApplied=0, homesRemoved=True)
        else:
            check(len(sys.argv) == 3, "expected candidate and test revisions")
            with tempfile.TemporaryDirectory(prefix="receiver-ci-") as directory:
                prepare(Path(directory), *sys.argv[1:])
    except Exception as exc:
        evidence("failure", kind=type(exc).__name__, line=traceback.extract_tb(exc.__traceback__)[-1].lineno,
                 reason=str(exc) if isinstance(exc, AssertionError) else "see assertion location")
        sys.exit(1)
