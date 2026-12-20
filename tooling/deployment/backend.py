"""Local Docker rolling rollout controller for shared portfolio backend containers and daemons."""

import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import time
import urllib.error
import urllib.request


class Superseded(RuntimeError):
    pass


def atomic_json(path: Path, value):
    temporary = path.with_suffix(".tmp")
    with temporary.open("w", encoding="utf-8") as stream:
        stream.write(json.dumps(value, indent=2) + "\n")
        stream.flush()
        os.fsync(stream.fileno())
    temporary.replace(path)


def gateway_input(path: str) -> bool:
    return path == "gan-model.json" or path.startswith("services/gateway/")


def lab_input(path: str) -> bool:
    if not path.startswith("services/collision-lab/"):
        return False
    if path.startswith(
        (
            "services/collision-lab/test/",
            "services/collision-lab/training/tests/",
        )
    ):
        return False
    if path.endswith((".md", ".pyc")):
        return False
    return True


def daemon_input(path: str) -> bool:
    if path in ("tooling/deployment/backend.py", "tooling/deployment/backend_agent.py"):
        return True
    if (
        path.startswith("services/daemon/")
        and not path.startswith("services/daemon/tests/")
        and not path.endswith((".md", ".pyc"))
    ):
        return True
    return False


def fingerprints(repository: Path, revision: str) -> dict:
    tree = subprocess.check_output(
        ["git", "ls-tree", "-r", "-z", revision], cwd=repository
    )
    gateway, lab, daemon = hashlib.sha256(), hashlib.sha256(), hashlib.sha256()
    for entry in tree.split(b"\0"):
        if not entry:
            continue
        path = entry.split(b"\t", 1)[1].decode("utf-8")
        if gateway_input(path):
            gateway.update(entry + b"\0")
        if lab_input(path):
            lab.update(entry + b"\0")
        if daemon_input(path):
            daemon.update(entry + b"\0")
    return {
        "gateway_fingerprint": gateway.hexdigest(),
        "lab_fingerprint": lab.hexdigest(),
        "daemon_fingerprint": daemon.hexdigest(),
    }


def router_config(gateway_container: str | None, lab_container: str | None) -> str:
    for name in (gateway_container, lab_container):
        if name is not None and not re.fullmatch(r"[a-zA-Z0-9_.-]+", name):
            raise ValueError(f"Invalid backend container name: {name}")

    if gateway_container is None or lab_container is None:
        return """worker_processes 1;
pid /tmp/nginx.pid;
error_log /dev/stderr warn;
worker_shutdown_timeout 30s;
events { worker_connections 1024; }
http {
    access_log off;
    server {
        listen 8080;
        location = /healthz { default_type text/plain; return 503 "maintenance\\n"; }
        location / { add_header Retry-After "15" always; return 503; }
    }
}
"""

    return f"""worker_processes 1;
pid /tmp/nginx.pid;
error_log /dev/stderr warn;
worker_shutdown_timeout 60s;

events {{
    worker_connections 1024;
}}

http {{
    access_log off;
    client_body_temp_path /tmp/client_temp;
    proxy_temp_path /tmp/proxy_temp;
    fastcgi_temp_path /tmp/fastcgi_temp;
    uwsgi_temp_path /tmp/uwsgi_temp;
    scgi_temp_path /tmp/scgi_temp;

    resolver 127.0.0.11 valid=10s ipv6=off;

    upstream gateway_backend {{
        zone gateway_backend 64k;
        server {gateway_container}:8080 resolve;
    }}

    upstream lab_backend {{
        zone lab_backend 64k;
        server {lab_container}:5173 resolve;
    }}

    limit_req_zone $binary_remote_addr zone=jobs:10m rate=6r/m;

    server {{
        listen 8080;
        server_name portfolio.observalabs.link portfoliov2.observalabs.link localhost;
        client_max_body_size 256m;

        add_header X-Content-Type-Options nosniff always;
        add_header Referrer-Policy strict-origin-when-cross-origin always;

        location / {{
            return 404;
        }}

        location = /healthz {{
            default_type text/plain;
            return 200 "ok\\n";
        }}

        location = /api/gateway-health {{
            proxy_pass http://gateway_backend/api/gateway-health;
            proxy_http_version 1.1;
            proxy_set_header Host $http_host;
            proxy_buffering off;
        }}

        location = /assets/models/gan-generator-weights.json {{
            proxy_pass http://gateway_backend;
            proxy_http_version 1.1;
            proxy_set_header Host $http_host;
            proxy_buffering off;
        }}

        location ~ "^/assets/models/gan-generator-weights-[a-f0-9]{{16}}[.]json$" {{
            proxy_pass http://gateway_backend;
            proxy_http_version 1.1;
            proxy_set_header Host $http_host;
            proxy_buffering off;
        }}

        location = /lab {{
            return 301 /lab/;
        }}

        location = /lab/ {{
            proxy_pass http://lab_backend/;
            proxy_http_version 1.1;
            proxy_set_header Host $http_host;
            proxy_set_header Accept-Encoding "";
            sub_filter '<body>' '<body><a href="/projects/collision-lab/" style="position:fixed;bottom:4px;left:8px;z-index:10;color:#bbec9a;font:11px system-ui;background:#101715;padding:4px 8px;border-radius:4px">← Portfolio</a>';
            sub_filter_once on;
        }}

        location ~ ^/(modules/|style\\.css$) {{
            proxy_pass http://lab_backend;
            proxy_http_version 1.1;
            proxy_set_header Host $http_host;
        }}

        location ~ ^/api/(collect|train|balance|prepare)$ {{
            limit_req zone=jobs burst=3 nodelay;
            proxy_pass http://lab_backend;
            proxy_http_version 1.1;
            proxy_set_header Host $http_host;
            proxy_buffering off;
            proxy_request_buffering off;
            proxy_read_timeout 300s;
            proxy_send_timeout 300s;
        }}

        location /api/ {{
            proxy_pass http://lab_backend;
            proxy_http_version 1.1;
            proxy_set_header Host $http_host;
            proxy_buffering off;
            proxy_request_buffering off;
            proxy_read_timeout 300s;
            proxy_send_timeout 300s;
        }}
    }}
}}
"""


class Deployment:
    def __init__(self, config: dict):
        self.config = config
        self.directory = Path(config["directory"])
        self.directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.state_path = self.directory / "state.json"
        self.journal_path = self.directory / "transaction.json"

    def docker(self, *arguments: str, **kwargs) -> bytes:
        result = subprocess.run(["docker", *arguments], capture_output=True, **kwargs)
        if result.returncode:
            with (self.directory / "last-error.log").open("wb") as log:
                log.write(result.stdout or b"")
                log.write(result.stderr or b"")
            raise RuntimeError(f"Docker {arguments[0]} failed; diagnostics saved privately")
        return result.stdout

    def container_exists(self, name: str) -> bool:
        return (
            subprocess.run(
                ["docker", "inspect", name],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            ).returncode
            == 0
        )

    def state(self) -> dict:
        return json.loads(self.state_path.read_text(encoding="utf-8"))

    def journal(self, transaction: dict):
        atomic_json(self.journal_path, transaction)

    def inspect(self, name: str) -> dict:
        return json.loads(self.docker("inspect", name).decode("utf-8"))[0]

    def running(self, name: str) -> bool:
        return bool(self.inspect(name)["State"]["Running"])

    def host_port(self, name: str, container_port: str) -> str:
        ports = self.inspect(name)["NetworkSettings"]["Ports"][container_port]
        return ports[0]["HostPort"]

    def check_json_health(
        self,
        url: str,
        expected_service: str,
        expected_revision: str | None = None,
        timeout: int | None = None,
    ) -> dict:
        deadline = time.monotonic() + (timeout or self.config.get("health_timeout", 180))
        consecutive = 0
        while time.monotonic() < deadline:
            try:
                req = urllib.request.Request(
                    url,
                    headers={
                        "User-Agent": "Mozilla/5.0 Portfolio-Backend-CD",
                        "Cache-Control": "no-cache",
                    },
                )
                with urllib.request.urlopen(req, timeout=5) as response:
                    body = json.load(response)
                    valid = (
                        response.status == 200
                        and body.get("status") == "healthy"
                        and body.get("service") == expected_service
                        and (
                            expected_revision is None
                            or body.get("revision") == expected_revision
                        )
                    )
                consecutive = consecutive + 1 if valid else 0
                if consecutive >= 3:
                    return body
            except (OSError, ValueError, urllib.error.HTTPError):
                consecutive = 0
            time.sleep(1)
        raise RuntimeError(f"Health checks failed for {expected_service} at {url}")

    def check_http_ok(self, url: str, method: str = "GET", timeout: int = 30):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            try:
                req = urllib.request.Request(
                    url,
                    method=method,
                    headers={
                        "User-Agent": "Mozilla/5.0 Portfolio-Backend-CD",
                        "Cache-Control": "no-cache",
                    },
                )
                with urllib.request.urlopen(req, timeout=5) as response:
                    if response.status == 200:
                        return
            except (OSError, urllib.error.HTTPError):
                pass
            time.sleep(1)
        raise RuntimeError(f"HTTP check failed for {method} {url}")

    def direct_gateway_health(self, name: str, revision: str | None = None):
        port = self.host_port(name, "8080/tcp")
        base = f"http://127.0.0.1:{port}"
        body = self.check_json_health(f"{base}/api/gateway-health", "gateway", revision)
        weights_url = body.get("weights_url") or "/assets/models/gan-generator-weights.json"
        self.check_http_ok(f"{base}{weights_url}", method="HEAD")

    def direct_lab_health(self, name: str, revision: str | None = None) -> dict:
        port = self.host_port(name, "5173/tcp")
        base = f"http://127.0.0.1:{port}"
        body = self.check_json_health(f"{base}/api/health", "collision-lab", revision)
        self.check_http_ok(f"{base}/", method="GET")
        return body

    def routed_health(
        self,
        gateway_revision: str | None = None,
        lab_revision: str | None = None,
    ):
        base = self.config["router_url"].rstrip("/")
        self.check_http_ok(f"{base}/healthz", method="GET")
        gw = self.check_json_health(
            f"{base}/api/gateway-health", "gateway", gateway_revision
        )
        self.check_http_ok(
            f'{base}{gw.get("weights_url", "/assets/models/gan-generator-weights.json")}',
            method="HEAD",
        )
        self.check_json_health(f"{base}/api/health", "collision-lab", lab_revision)
        self.check_http_ok(f"{base}/lab/", method="GET")

    def wait_for_idle_lab(self, lab_container: str):
        timeout = self.config.get("job_drain_timeout", 120)
        if timeout <= 0 or not self.container_exists(lab_container) or not self.running(lab_container):
            return
        port = self.host_port(lab_container, "5173/tcp")
        url = f"http://127.0.0.1:{port}/api/health"
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            try:
                with urllib.request.urlopen(url, timeout=5) as response:
                    body = json.load(response)
                    if not body.get("busy"):
                        return
            except (OSError, ValueError, urllib.error.HTTPError):
                return
            time.sleep(2)

    def start_gateway(self, name: str, image: str):
        self.docker(
            "run",
            "-d",
            "--name",
            name,
            "--restart",
            "unless-stopped",
            "--network",
            self.config["network"],
            "--user",
            "101:101",
            "-p",
            "127.0.0.1::8080",
            "--read-only",
            "--tmpfs",
            "/tmp:rw,noexec,nosuid,size=16m",
            "--cap-drop",
            "ALL",
            "--security-opt",
            "no-new-privileges:true",
            "--memory",
            "64m",
            "--pids-limit",
            "32",
            "--log-driver",
            "local",
            "--log-opt",
            "max-size=2m",
            "--log-opt",
            "max-file=3",
            "--label",
            "portfoliov2.backend-cd=true",
            "--label",
            "portfoliov2.role=gateway",
            image,
        )

    def start_lab(self, name: str, image: str):
        self.docker(
            "run",
            "-d",
            "--name",
            name,
            "--restart",
            "unless-stopped",
            "--init",
            "--network",
            self.config["network"],
            "--user",
            "1000:1000",
            "-p",
            "127.0.0.1::5173",
            "--mount",
            f'type=volume,src={self.config["runtime_volume"]},dst=/app/.runtime',
            "--tmpfs",
            "/tmp:rw,noexec,nosuid,size=64m",
            "--cap-drop",
            "ALL",
            "--security-opt",
            "no-new-privileges:true",
            "--cpus",
            "4",
            "--memory",
            "3g",
            "--pids-limit",
            "128",
            "--log-driver",
            "local",
            "--log-opt",
            "max-size=5m",
            "--log-opt",
            "max-file=3",
            "--label",
            "portfoliov2.backend-cd=true",
            "--label",
            "portfoliov2.role=collision-lab",
            image,
        )

    def route(self, gateway_container: str | None, lab_container: str | None):
        path = self.directory / "router" / "nginx.conf"
        previous = path.read_text(encoding="utf-8") if path.exists() else None
        temporary = path.with_suffix(".tmp")
        temporary.write_text(
            router_config(gateway_container, lab_container), encoding="utf-8"
        )
        temporary.chmod(0o644)
        temporary.replace(path)
        try:
            self.docker("exec", self.config["router"], "nginx", "-t")
            self.docker("exec", self.config["router"], "nginx", "-s", "reload")
        except BaseException:
            if previous is not None:
                path.write_text(previous, encoding="utf-8")
                self.docker("exec", self.config["router"], "nginx", "-s", "reload")
            raise

    def stop_and_remove(self, name: str, stop_timeout: int = 30):
        if not self.container_exists(name):
            return
        with (self.directory / f"removed-{name}.log").open("wb") as log:
            subprocess.run(
                ["docker", "logs", "--tail", "200", name],
                stdout=log,
                stderr=subprocess.STDOUT,
            )
        if self.running(name):
            self.docker("stop", "--time", str(stop_timeout), name)
        self.docker("rm", "-f", name)

    def build_gateway(self, source: Path, revision: str) -> str:
        image = f'{self.config["gateway_image_repository"]}:{revision}'
        build_log = self.directory / "build-gateway.log"
        with build_log.open("wb") as log:
            result = subprocess.run(
                [
                    "docker",
                    "build",
                    "-f",
                    str(source / "services" / "gateway" / "Dockerfile"),
                    "--build-arg",
                    f"APP_REVISION={revision}",
                    "--tag",
                    image,
                    str(source),
                ],
                stdout=log,
                stderr=subprocess.STDOUT,
            )
        if result.returncode:
            raise RuntimeError("Gateway image build failed; current backend left running")
        return image

    def build_lab(self, source: Path, revision: str) -> str:
        image = f'{self.config["lab_image_repository"]}:{revision}'
        build_log = self.directory / "build-lab.log"
        with build_log.open("wb") as log:
            result = subprocess.run(
                [
                    "docker",
                    "build",
                    "-f",
                    str(source / "services" / "collision-lab" / "Dockerfile"),
                    "--build-arg",
                    f"APP_REVISION={revision}",
                    "--tag",
                    image,
                    str(source / "services" / "collision-lab"),
                ],
                stdout=log,
                stderr=subprocess.STDOUT,
            )
        if result.returncode:
            raise RuntimeError("Collision Lab image build failed; current backend left running")
        return image

    def sync_daemons(self, source: Path):
        code_dir = self.directory / "code"
        code_dir.mkdir(mode=0o700, exist_ok=True)
        src_deploy = source / "tooling" / "deployment"
        agent_updated = False
        for filename in ("backend.py", "backend_agent.py"):
            src_file = src_deploy / filename
            if not src_file.is_file():
                continue
            dst_file = code_dir / filename
            new_bytes = src_file.read_bytes()
            if not dst_file.exists() or dst_file.read_bytes() != new_bytes:
                tmp = dst_file.with_suffix(".py.tmp")
                with tmp.open("wb") as stream:
                    stream.write(new_bytes)
                    stream.flush()
                    os.fsync(stream.fileno())
                tmp.chmod(0o600)
                tmp.replace(dst_file)
                if filename == "backend_agent.py":
                    agent_updated = True

        for daemon_entry in self.config.get("daemons") or []:
            if isinstance(daemon_entry, str):
                container_name = daemon_entry
                src_subpath = None
                dst_dir = None
            else:
                container_name = daemon_entry["container"]
                src_subpath = daemon_entry.get("source_subpath")
                dst_dir = (
                    Path(daemon_entry["host_dir"])
                    if daemon_entry.get("host_dir")
                    else None
                )
            if src_subpath and dst_dir and (source / src_subpath).is_dir() and dst_dir.is_dir():
                for entry in sorted((source / src_subpath).iterdir()):
                    if entry.is_file() and entry.suffix in (".py", ".sh"):
                        target = dst_dir / entry.name
                        tmp = target.with_suffix(target.suffix + ".tmp")
                        with tmp.open("wb") as stream:
                            stream.write(entry.read_bytes())
                            stream.flush()
                            os.fsync(stream.fileno())
                        tmp.chmod(0o755 if entry.suffix == ".sh" else 0o644)
                        tmp.replace(target)
            if self.container_exists(container_name) and self.running(container_name):
                self.docker("restart", "--time", "30", container_name)

        if agent_updated:
            (self.directory / "restart-agent.flag").write_text("1\n", encoding="utf-8")

    def verify_head(self, revision: str):
        current = subprocess.check_output(
            [
                "git",
                "ls-remote",
                self.config["source_url"],
                f'refs/heads/{self.config.get("branch", "main")}',
            ],
            text=True,
        )
        if current.split()[0] != revision:
            raise Superseded("Main advanced; refusing to deploy a superseded commit")

    def cleanup(self, transaction: dict):
        current = self.state()
        self.route(current["gateway_container"], current["lab_container"])
        time.sleep(self.config.get("drain_seconds", 5))
        prev = transaction["previous"]
        if (
            transaction.get("gateway_changed")
            and prev["gateway_container"] != current["gateway_container"]
        ):
            self.stop_and_remove(prev["gateway_container"], stop_timeout=30)
        if (
            transaction.get("lab_changed")
            and prev["lab_container"] != current["lab_container"]
        ):
            self.stop_and_remove(prev["lab_container"], stop_timeout=60)
        if self.journal_path.exists():
            self.journal_path.unlink()

    def rollback(self, transaction: dict):
        prev = transaction["previous"]
        if not self.running(prev["gateway_container"]):
            self.docker("start", prev["gateway_container"])
        if not self.running(prev["lab_container"]):
            self.docker("start", prev["lab_container"])
        self.route(prev["gateway_container"], prev["lab_container"])
        for key in ("gateway_candidate", "lab_candidate"):
            cand = transaction.get(key)
            if cand and cand not in (prev["gateway_container"], prev["lab_container"]):
                self.stop_and_remove(cand, stop_timeout=15)
        self.routed_health(prev["gateway_revision"], prev["lab_revision"])
        atomic_json(self.state_path, prev)
        if self.journal_path.exists():
            self.journal_path.unlink()

    def recover(self):
        if self.journal_path.exists():
            transaction = json.loads(self.journal_path.read_text(encoding="utf-8"))
            if transaction.get("committed"):
                self.cleanup(transaction)
            else:
                self.rollback(transaction)

    def recover_health(self):
        if self.journal_path.exists() or not self.state_path.exists():
            return
        st = self.state()
        path = self.directory / "health-recovery.json"
        history = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
        now = time.time()
        changed = False
        for role_key in ("gateway_container", "lab_container"):
            name = st.get(role_key)
            if not name or not self.container_exists(name):
                continue
            info = self.inspect(name)
            cstate = info["State"]
            entry = history.get(role_key, {})
            attempts = [t for t in entry.get("attempts", []) if now - t < 3600]
            identity = info["Id"] + cstate["StartedAt"]
            unhealthy = (
                cstate.get("Running")
                and not cstate.get("Restarting")
                and not cstate.get("Paused")
                and cstate.get("Health", {}).get("Status") == "unhealthy"
            )
            since = entry.get("since") if entry.get("identity") == identity else None
            since = (since or now) if unhealthy else None
            record = {"identity": identity, "since": since, "attempts": attempts}
            if (
                unhealthy
                and now - since >= 120
                and len(attempts) < 3
                and (not attempts or now - attempts[-1] >= 600)
            ):
                record["attempts"].append(now)
                history[role_key] = record
                atomic_json(path, history)
                self.docker("restart", "--time", "60", name)
            else:
                history[role_key] = record
                changed = True
        if changed:
            atomic_json(path, history)

    def deploy(self, source: Path, revision: str, inputs: dict) -> str:
        self.recover()
        old = self.state()
        gateway_changed = inputs["gateway_fingerprint"] != old.get("gateway_fingerprint")
        lab_changed = inputs["lab_fingerprint"] != old.get("lab_fingerprint")
        daemon_changed = inputs["daemon_fingerprint"] != old.get("daemon_fingerprint")

        if not gateway_changed and not lab_changed and not daemon_changed:
            self.routed_health(old["gateway_revision"], old["lab_revision"])
            return "Skipped: gateway, collision-lab, and daemon inputs unchanged; existing backend healthy"

        if not gateway_changed and not lab_changed and daemon_changed:
            self.verify_head(revision)
            self.routed_health(old["gateway_revision"], old["lab_revision"])
            self.sync_daemons(source)
            atomic_json(
                self.state_path,
                {
                    **old,
                    "daemon_fingerprint": inputs["daemon_fingerprint"],
                    "daemon_revision": revision,
                    "deployed_at": time.time(),
                },
            )
            return "Deployed daemon update and restarted daemons"

        gateway_image = (
            self.build_gateway(source, revision)
            if gateway_changed
            else old["gateway_image"]
        )
        lab_image = (
            self.build_lab(source, revision) if lab_changed else old["lab_image"]
        )

        self.verify_head(revision)
        self.routed_health(old["gateway_revision"], old["lab_revision"])

        gateway_candidate = old["gateway_container"]
        if gateway_changed:
            gateway_candidate = f'{self.config["gateway_container_prefix"]}-{revision[:12]}'
            if gateway_candidate == old["gateway_container"] or self.container_exists(gateway_candidate):
                gateway_candidate += f"-{time.time_ns()}"

        lab_candidate = old["lab_container"]
        if lab_changed:
            lab_candidate = f'{self.config["lab_container_prefix"]}-{revision[:12]}'
            if lab_candidate == old["lab_container"] or self.container_exists(lab_candidate):
                lab_candidate += f"-{time.time_ns()}"

        transaction = {
            "previous": old,
            "gateway_changed": gateway_changed,
            "lab_changed": lab_changed,
            "gateway_candidate": gateway_candidate if gateway_changed else None,
            "lab_candidate": lab_candidate if lab_changed else None,
        }
        self.journal(transaction)

        try:
            if gateway_changed:
                self.start_gateway(gateway_candidate, gateway_image)
                self.direct_gateway_health(gateway_candidate, revision)

            if lab_changed:
                self.wait_for_idle_lab(old["lab_container"])
                self.start_lab(lab_candidate, lab_image)
                self.direct_lab_health(lab_candidate, revision)

            self.verify_head(revision)

            new_gw_rev = revision if gateway_changed else old["gateway_revision"]
            new_lab_rev = revision if lab_changed else old["lab_revision"]

            self.route(gateway_candidate, lab_candidate)
            self.routed_health(new_gw_rev, new_lab_rev)

            new_state = {
                **old,
                "gateway_fingerprint": inputs["gateway_fingerprint"],
                "lab_fingerprint": inputs["lab_fingerprint"],
                "revision": revision,
                "gateway_revision": new_gw_rev,
                "gateway_image": gateway_image,
                "gateway_container": gateway_candidate,
                "lab_revision": new_lab_rev,
                "lab_image": lab_image,
                "lab_container": lab_candidate,
                "deployed_at": time.time(),
            }
            atomic_json(self.state_path, new_state)
            transaction["committed"] = True
            self.journal(transaction)
        except BaseException:
            if not transaction.get("committed"):
                self.rollback(transaction)
            raise

        self.cleanup(transaction)

        updated_parts = []
        if gateway_changed:
            updated_parts.append("gateway")
        if lab_changed:
            updated_parts.append("collision-lab")
        if daemon_changed:
            self.sync_daemons(source)
            new_state["daemon_fingerprint"] = inputs["daemon_fingerprint"]
            new_state["daemon_revision"] = revision
            atomic_json(self.state_path, new_state)
            updated_parts.append("daemons")

        return f'Deployed rolling backend update ({", ".join(updated_parts)})'


def interrupt(signum, frame):
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    raise InterruptedError("Deployment interrupted")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--revision", required=True)
    args = parser.parse_args()
    if not re.fullmatch(r"[0-9a-f]{40}", args.revision):
        parser.error("A full commit SHA is required")
    os.umask(0o077)
    deployment = Deployment(json.loads(args.config.read_text(encoding="utf-8")))
    with (deployment.directory / "deploy.lock").open("a", encoding="utf-8") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        for sig in (signal.SIGTERM, signal.SIGINT):
            signal.signal(sig, interrupt)
        try:
            outcome = deployment.deploy(
                args.source, args.revision, fingerprints(args.source, args.revision)
            )
        except Superseded:
            outcome = "Superseded: newer main commit awaits successful CI"
        print(outcome, flush=True)


if __name__ == "__main__":
    main()
