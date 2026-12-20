"""Bootstrap host rolling CD state, initial release containers, router config, and systemd user daemon."""

import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess

from backend import Deployment, atomic_json, fingerprints, router_config


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--revision", required=True)
    args = parser.parse_args()
    if not re.fullmatch(r"[0-9a-f]{40}", args.revision):
        parser.error("A full 40-char commit SHA is required for --revision")

    os.umask(0o077)
    config = json.loads(args.config.read_text(encoding="utf-8"))
    controller = Deployment(config)
    directory = controller.directory
    if controller.state_path.exists():
        parser.error("Already initialized. Use rolling CD or update scripts instead of re-installing.")

    controller.docker("pull", "nginx:1.28-alpine")
    subprocess.run(
        ["docker", "network", "create", config["network"]],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    gateway_image = controller.build_gateway(args.source, args.revision)
    lab_image = controller.build_lab(args.source, args.revision)

    gateway_container = f'{config["gateway_container_prefix"]}-{args.revision[:12]}'
    lab_container = f'{config["lab_container_prefix"]}-{args.revision[:12]}'

    controller.start_gateway(gateway_container, gateway_image)
    try:
        controller.direct_gateway_health(gateway_container, args.revision)
        controller.start_lab(lab_container, lab_image)
        try:
            controller.direct_lab_health(lab_container, args.revision)
        except BaseException:
            controller.stop_and_remove(lab_container, stop_timeout=15)
            raise
    except BaseException:
        controller.stop_and_remove(gateway_container, stop_timeout=15)
        raise

    router_directory = directory / "router"
    router_directory.mkdir(mode=0o755, exist_ok=True)
    router_directory.chmod(0o755)
    router_file = router_directory / "nginx.conf"
    router_file.write_text(
        router_config(gateway_container, lab_container), encoding="utf-8"
    )
    router_file.chmod(0o644)

    code = directory / "code"
    code.mkdir(mode=0o700, exist_ok=True)
    for filename in ("backend.py", "backend_agent.py"):
        dst = code / filename
        shutil.copyfile(Path(__file__).with_name(filename), dst)
        dst.chmod(0o600)

    installed_config = directory / "config.json"
    atomic_json(installed_config, config)

    inputs = fingerprints(args.source, args.revision)
    atomic_json(
        controller.state_path,
        {
            **inputs,
            "revision": args.revision,
            "gateway_revision": args.revision,
            "gateway_image": gateway_image,
            "gateway_container": gateway_container,
            "lab_revision": args.revision,
            "lab_image": lab_image,
            "lab_container": lab_container,
            "daemon_revision": args.revision,
        },
    )

    unit_directory = Path.home() / ".config/systemd/user"
    unit_directory.mkdir(parents=True, exist_ok=True)
    unit = f"""[Unit]
Description=Portfolio v2 CI-gated rolling backend deployment agent

[Service]
ExecStart=/usr/bin/python3 {code}/backend_agent.py --config {installed_config}
WorkingDirectory={directory}
Environment=PATH={Path.home()}/.local/bin:/usr/local/bin:/usr/bin:/bin
Environment=PYTHONDONTWRITEBYTECODE=1
UMask=0077
Restart=always
RestartSec=5
KillMode=mixed
TimeoutStopSec=1800

[Install]
WantedBy=default.target
"""
    (unit_directory / "portfoliov2-backend-cd.service").write_text(unit, encoding="utf-8")
    subprocess.run(["systemctl", "--user", "daemon-reload"], check=True)
    print(
        "Prepared healthy gateway + collision-lab release containers, router config, and portfoliov2-backend-cd.service."
    )
    print(
        "Switch server-stack to compose.stack.yaml (portfolio-router), verify port 8081 health, then enable --now portfoliov2-backend-cd.service."
    )


if __name__ == "__main__":
    main()
