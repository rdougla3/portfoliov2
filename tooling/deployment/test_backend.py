import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import backend
import backend_agent


class BackendControllerTests(unittest.TestCase):
    def test_input_classification(self):
        self.assertTrue(backend.gateway_input("gan-model.json"))
        self.assertTrue(backend.gateway_input("services/gateway/Dockerfile"))
        self.assertFalse(backend.gateway_input("src/pages/index.astro"))
        self.assertFalse(backend.gateway_input("services/collision-lab/src/server.ts"))

        self.assertTrue(backend.lab_input("services/collision-lab/src/server.ts"))
        self.assertTrue(backend.lab_input("services/collision-lab/training/train.py"))
        self.assertFalse(backend.lab_input("services/collision-lab/test/cli.test.js"))
        self.assertFalse(backend.lab_input("services/collision-lab/README.md"))

        self.assertTrue(backend.daemon_input("tooling/deployment/backend.py"))
        self.assertTrue(backend.daemon_input("tooling/deployment/backend_agent.py"))
        self.assertTrue(backend.daemon_input("services/daemon/worker.py"))
        self.assertFalse(backend.daemon_input("tooling/deployment/test_backend.py"))

    def test_router_config_rejects_invalid_names_and_renders_upstreams(self):
        with self.assertRaises(ValueError):
            backend.router_config("bad;name", "lab-1")
        cfg = backend.router_config("portfolio-gateway-abc123", "portfolio-collision-lab-def456")
        self.assertIn("server portfolio-gateway-abc123:8080 resolve;", cfg)
        self.assertIn("server portfolio-collision-lab-def456:5173 resolve;", cfg)
        self.assertIn("portfoliov2.observalabs.link", cfg)

    def _make_controller(self, tmp: Path):
        router_dir = tmp / "router"
        router_dir.mkdir(parents=True)
        (router_dir / "nginx.conf").write_text(
            backend.router_config("gw-old", "lab-old"), encoding="utf-8"
        )
        cfg = {
            "repository": "rdougla3/portfoliov2",
            "source_url": "https://github.com/rdougla3/portfoliov2.git",
            "branch": "main",
            "directory": str(tmp),
            "gateway_image_repository": "local/portfolio-gateway",
            "gateway_container_prefix": "portfolio-gateway",
            "lab_image_repository": "local/portfolio-collision-lab",
            "lab_container_prefix": "portfolio-collision-lab",
            "router": "portfolio-router",
            "network": "portfolio_net",
            "runtime_volume": "portfolio_collision-runtime",
            "daemons": ["portfolio-helper-daemon"],
            "router_url": "http://127.0.0.1:8081",
            "drain_seconds": 0,
            "job_drain_timeout": 0,
        }
        ctrl = backend.Deployment(cfg)
        backend.atomic_json(
            ctrl.state_path,
            {
                "gateway_fingerprint": "gw-fp-1",
                "lab_fingerprint": "lab-fp-1",
                "daemon_fingerprint": "dm-fp-1",
                "revision": "1" * 40,
                "gateway_revision": "1" * 40,
                "gateway_image": "local/portfolio-gateway:" + "1" * 40,
                "gateway_container": "gw-old",
                "lab_revision": "1" * 40,
                "lab_image": "local/portfolio-collision-lab:" + "1" * 40,
                "lab_container": "lab-old",
            },
        )
        return ctrl

    def test_frontend_only_change_skips_deploy(self):
        with tempfile.TemporaryDirectory() as raw:
            tmp = Path(raw)
            ctrl = self._make_controller(tmp)
            with patch.object(ctrl, "routed_health") as mock_health:
                res = ctrl.deploy(
                    tmp,
                    "2" * 40,
                    {
                        "gateway_fingerprint": "gw-fp-1",
                        "lab_fingerprint": "lab-fp-1",
                        "daemon_fingerprint": "dm-fp-1",
                    },
                )
            self.assertIn("Skipped:", res)
            mock_health.assert_called_once_with("1" * 40, "1" * 40)

    def test_rolling_lab_only_update_starts_checks_switches_and_removes_old(self):
        with tempfile.TemporaryDirectory() as raw:
            tmp = Path(raw)
            ctrl = self._make_controller(tmp)
            events = []
            rev = "a" * 40
            cand = f"portfolio-collision-lab-{rev[:12]}"

            ctrl.verify_head = lambda r: events.append(("verify_head", r))
            ctrl.routed_health = lambda gw, lb: events.append(("routed_health", gw, lb))
            ctrl.build_lab = lambda s, r: (
                events.append(("build_lab", r)) or f"local/portfolio-collision-lab:{r}"
            )
            ctrl.container_exists = lambda name: name in ("gw-old", "lab-old")
            ctrl.start_lab = lambda n, img: events.append(("start_lab", n, img))
            ctrl.direct_lab_health = lambda n, r: events.append(("direct_lab_health", n, r))
            ctrl.route = lambda gw, lb: events.append(("route", gw, lb))
            ctrl.stop_and_remove = lambda n, stop_timeout=30: events.append(("remove", n))

            outcome = ctrl.deploy(
                tmp,
                rev,
                {
                    "gateway_fingerprint": "gw-fp-1",
                    "lab_fingerprint": "lab-fp-2",
                    "daemon_fingerprint": "dm-fp-1",
                },
            )
            self.assertEqual(outcome, "Deployed rolling backend update (collision-lab)")
            self.assertIn(("start_lab", cand, f"local/portfolio-collision-lab:{rev}"), events)
            self.assertIn(("direct_lab_health", cand, rev), events)
            self.assertIn(("route", "gw-old", cand), events)
            self.assertIn(("remove", "lab-old"), events)
            # Gateway was never touched or removed
            self.assertNotIn(("remove", "gw-old"), events)
            self.assertEqual(ctrl.state()["lab_container"], cand)
            self.assertEqual(ctrl.state()["gateway_container"], "gw-old")

    def test_failed_candidate_health_rolls_back_and_removes_candidate(self):
        with tempfile.TemporaryDirectory() as raw:
            tmp = Path(raw)
            ctrl = self._make_controller(tmp)
            removed = []
            rev = "b" * 40
            cand = f"portfolio-gateway-{rev[:12]}"

            started = {"gw-old", "lab-old"}
            ctrl.verify_head = lambda r: None
            ctrl.routed_health = lambda gw, lb: None
            ctrl.build_gateway = lambda s, r: f"local/portfolio-gateway:{r}"
            ctrl.container_exists = lambda name: name in started
            ctrl.running = lambda name: name in started
            ctrl.start_gateway = lambda n, img: started.add(n)
            ctrl.direct_gateway_health = lambda n, r: (_ for _ in ()).throw(
                RuntimeError("candidate unhealthy")
            )
            ctrl.route = lambda gw, lb: None
            ctrl.stop_and_remove = lambda n, stop_timeout=30: removed.append(n)

            with self.assertRaises(RuntimeError):
                ctrl.deploy(
                    tmp,
                    rev,
                    {
                        "gateway_fingerprint": "gw-fp-2",
                        "lab_fingerprint": "lab-fp-1",
                        "daemon_fingerprint": "dm-fp-1",
                    },
                )
            self.assertEqual(removed, [cand])
            self.assertEqual(ctrl.state()["gateway_container"], "gw-old")
            self.assertFalse(ctrl.journal_path.exists())

    def test_daemon_only_update_syncs_and_restarts_daemons(self):
        with tempfile.TemporaryDirectory() as raw:
            tmp = Path(raw)
            src = tmp / "src_repo"
            (src / "tooling" / "deployment").mkdir(parents=True)
            (src / "tooling" / "deployment" / "backend.py").write_text("# v2\n", encoding="utf-8")
            (src / "tooling" / "deployment" / "backend_agent.py").write_text("# agent v2\n", encoding="utf-8")

            ctrl = self._make_controller(tmp)
            restarted = []
            ctrl.verify_head = lambda r: None
            ctrl.routed_health = lambda gw, lb: None
            ctrl.container_exists = lambda n: n == "portfolio-helper-daemon"
            ctrl.running = lambda n: n == "portfolio-helper-daemon"
            ctrl.docker = lambda *args: restarted.append(args) or b""

            res = ctrl.deploy(
                src,
                "c" * 40,
                {
                    "gateway_fingerprint": "gw-fp-1",
                    "lab_fingerprint": "lab-fp-1",
                    "daemon_fingerprint": "dm-fp-2",
                },
            )
            self.assertIn("restarted daemons", res)
            self.assertIn(("restart", "--time", "30", "portfolio-helper-daemon"), restarted)
            self.assertTrue((tmp / "restart-agent.flag").exists())
            self.assertEqual(
                (tmp / "code" / "backend_agent.py").read_text(encoding="utf-8"),
                "# agent v2\n",
            )

    def test_agent_validate_supports_push_and_squash_merged_pr_ci(self):
        repo = "rdougla3/portfoliov2"
        main_sha = "d" * 40
        pr_sha = "e" * 40
        dep = {
            "task": "backend-cd",
            "environment": "backend-production",
            "creator": {"login": "github-actions[bot]"},
            "sha": main_sha,
        }
        push_run = {
            "path": ".github/workflows/ci.yml",
            "conclusion": "success",
            "status": "completed",
            "event": "push",
            "head_branch": "main",
            "head_repository": {"full_name": repo},
            "head_sha": main_sha,
        }
        self.assertTrue(backend_agent.validate(dep, push_run, repo, "main", main_sha))

        pr_run = {
            "path": ".github/workflows/ci.yml",
            "conclusion": "success",
            "status": "completed",
            "event": "pull_request",
            "head_sha": pr_sha,
        }
        with patch.object(
            backend_agent,
            "api",
            return_value=[
                {
                    "merge_commit_sha": main_sha,
                    "base": {"ref": "main"},
                    "head": {"sha": pr_sha},
                }
            ],
        ):
            self.assertTrue(backend_agent.validate(dep, pr_run, repo, "main", main_sha))


if __name__ == "__main__":
    unittest.main()
