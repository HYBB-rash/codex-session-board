import copy
from datetime import datetime, timedelta, timezone
import io
import json
from pathlib import Path
import runpy
from subprocess import CompletedProcess, TimeoutExpired
import tarfile
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import release_gate

from delivery_checks import CONTENTS, EXCLUSIONS, INTEGRITY, OFFICIAL_RUNTIME, REQUIRED_FILES, delivery_checks
from release_gate import INSTALLATION_ASSERTIONS, PLATFORMS, archive_arguments, delivery_results, evaluate, tap_results
from release_identity import (
    PLUGIN_MANIFEST, SOURCE_DIRECTORIES, SOURCE_FILES,
    archive_identity, plugin_identity, sha256, source_files, stream_sha256,
)


class ReleaseGateTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        artifact = self.root / "native.log"
        artifact.write_text("pointer drop, original sidebar read back matching partition\n")
        self.now = datetime(2026, 11, 22, 12, tzinfo=timezone.utc)
        self.checks = ("desktop-runtime", "cross-platform")
        self.tests = {"refresh": "pass", "move": "pass"}
        self.identity = {
            "candidate": {"sourceSha256": "1" * 64, "testRuntimeSha256": "2" * 64},
            "archives": {
                platform: {"version": "0.3.8", "archiveSha256": str(index) * 64, "runtimeSha256": "7" * 64}
                for index, platform in enumerate(PLATFORMS, start=3)
            },
            "archiveErrors": {},
        }
        self.evidence = {
            "schemaVersion": 1,
            "sourceSha256": self.identity["candidate"]["sourceSha256"],
            "runs": [
                {
                    "check": check, "platform": platform,
                    **self.identity["archives"][platform],
                    "operator": "桌面验收员", "observedAt": self.now.isoformat(),
                    "host": {"os": scope[0], "arch": scope[1], "machine": "测试机", "codexBuild": "26.1111.71704"},
                    "assertions": [{"index": 1, "status": "pass", "observation": "原生读回一致",
                                    "artifacts": [{"path": artifact.name, "sha256": sha256(artifact)}]}],
                }
                for check in self.checks
                for platform, scope in PLATFORMS.items()
            ],
        }
        self.evidence["installationRuns"] = [
            {
                **{key: value for key, value in next(
                    run for run in self.evidence["runs"]
                    if run["check"] == self.checks[0] and run["platform"] == platform
                ).items() if key not in {"requirement", "assertions"}},
                "mode": mode,
                "assertions": [
                    {"index": index, "status": "pass", "observation": "安装方式实测结果",
                     "artifacts": [{"path": artifact.name, "sha256": sha256(artifact)}]}
                    for index in range(1, len(clauses) + 1)
                ],
            }
            for (mode, platform), clauses in INSTALLATION_ASSERTIONS.items()
        ]

    def evaluate(self, evidence):
        return evaluate(
            self.checks, self.tests, self.identity, evidence, self.root, self.now,
        )

    def live_result(self, result, platform="linux-x86_64", index=0):
        return result["checks"][0]["live"][platform]

    def test_complete_evidence_releases_a_candidate(self):
        result = self.evaluate(self.evidence)
        self.assertTrue(result["releaseReady"], result)
        self.assertEqual([row["status"] for row in result["checks"]], ["pass", "pass"])
        self.assertEqual([row["status"] for row in result["installations"]], ["pass"] * 3)

    def test_release_requires_every_platform_including_native_windows(self):
        runs = self.evidence["installationRuns"]
        windows = next(run for run in runs if (run["mode"], run["platform"]) == ("official-window", "windows-x64"))
        runs.remove(windows)
        result = self.evaluate(self.evidence)
        self.assertFalse(result["releaseReady"])
        self.assertTrue(all(row["status"] == "pass" for row in result["checks"]))
        self.assertEqual(result["installations"][-1]["status"], "pending")
        del self.evidence["installationRuns"]
        result = self.evaluate(self.evidence)
        self.assertFalse(result["releaseReady"])
        self.assertTrue(all(row["status"] == "pending" for row in result["installations"]))

    def test_installation_evidence_checks_scope_and_attachment(self):
        run = self.evidence["installationRuns"][-1]
        run["assertions"][0]["artifacts"][0]["sha256"] = "0" * 64
        result = self.evaluate(self.evidence)
        self.assertFalse(result["releaseReady"])
        self.assertIn("SHA256", result["installations"][-1]["assertions"][0]["detail"])
        run["assertions"][0]["status"] = "fail"
        self.assertEqual(self.evaluate(self.evidence)["installations"][-1]["status"], "fail")
        for mode in ("copy", "in-place"):
            run["mode"] = mode
            result = self.evaluate(self.evidence)
            self.assertFalse(result["releaseReady"])
            self.assertIn("范围错误", result["errors"][0])

    def test_delivery_goals_and_shared_checks_have_distinct_platform_scopes(self):
        self.checks = ("windows-delivery", "cross-platform")
        self.evidence["runs"] = [run for run in self.evidence["runs"]
                                 if run["check"] == "cross-platform" or run["platform"] == "windows-x64"]
        self.evidence["runs"][0]["check"] = "windows-delivery"
        result = self.evaluate(self.evidence)
        self.assertTrue(result["releaseReady"], result)
        self.assertEqual(set(result["checks"][0]["live"]), {"windows-x64"})
        self.assertEqual(set(result["checks"][1]["live"]), set(PLATFORMS))
        self.evidence["runs"][0]["platform"] = "linux-x86_64"
        self.assertFalse(self.evaluate(self.evidence)["releaseReady"])

    def test_automated_success_without_live_evidence_is_pending(self):
        result = self.evaluate(None)
        self.assertFalse(result["releaseReady"])
        self.assertEqual(result["checks"][0]["status"], "pending")
        self.assertIn("缺少", self.live_result(result)["detail"])

    def test_any_failed_or_skipped_automated_assertion_blocks_release(self):
        for status in ("fail", "error", "skip"):
            with self.subTest(status=status):
                self.tests["refresh"] = status
                result = self.evaluate(self.evidence)
                self.assertFalse(result["releaseReady"])

    def test_expired_future_and_timezone_free_observations_are_pending(self):
        for observed_at in (
            self.now - timedelta(days=31), self.now + timedelta(seconds=1),
            self.now.replace(tzinfo=None),
        ):
            with self.subTest(observed_at=observed_at):
                self.evidence["runs"][0]["observedAt"] = observed_at.isoformat()
                result = self.evaluate(self.evidence)
                self.assertFalse(result["releaseReady"])
                self.assertIn("过期", self.live_result(result)["detail"])

    def test_source_drift_invalidates_existing_evidence(self):
        self.evidence["sourceSha256"] = "a" * 64
        result = self.evaluate(self.evidence)
        self.assertFalse(result["releaseReady"])
        self.assertIn("改变", result["errors"][0])

    def test_platform_build_runtime_and_archive_scopes_cannot_be_swapped(self):
        original = copy.deepcopy(self.evidence)
        for field, value in (("version", "0.3.0"), ("archiveSha256", "f" * 64), ("runtimeSha256", "f" * 64)):
            with self.subTest(field=field):
                self.evidence = copy.deepcopy(original)
                self.evidence["runs"][0][field] = value
                result = self.evaluate(self.evidence)
                self.assertFalse(result["releaseReady"])
                self.assertIn("指纹不符", self.live_result(result)["detail"])
        self.evidence = original
        self.evidence["runs"][0]["host"]["arch"] = "arm64"
        result = self.evaluate(self.evidence)
        self.assertFalse(result["releaseReady"])
        self.assertIn("宿主平台", self.live_result(result)["detail"])

    def test_missing_or_failed_live_assertions_remain_visible(self):
        self.evidence["runs"][0]["assertions"].pop()
        result = self.evaluate(self.evidence)
        self.assertFalse(result["releaseReady"])
        self.assertEqual(self.live_result(result, index=1)["status"], "pending")
        self.evidence["runs"][0]["assertions"].append(
            {"index": 1, "status": "fail", "observation": "现场失败", "artifacts": []}
        )
        self.evidence["runs"][0]["assertions"][0]["status"] = "fail"
        result = self.evaluate(self.evidence)
        self.assertEqual(self.live_result(result)["status"], "fail")

    def test_attachment_tamper_absence_traversal_and_symlinks_are_rejected(self):
        artifact = self.root / "native.log"
        artifact.write_text("changed")
        self.assertIn("SHA256", self.live_result(self.evaluate(self.evidence))["detail"])
        artifact.unlink()
        self.assertIn("不存在", self.live_result(self.evaluate(self.evidence))["detail"])
        artifact.symlink_to(__file__)
        self.assertIn("符号链接", self.live_result(self.evaluate(self.evidence))["detail"])
        self.evidence["runs"][0]["assertions"][0]["artifacts"][0]["path"] = "../outside.log"
        self.assertIn("越界", self.live_result(self.evaluate(self.evidence))["detail"])

    def test_duplicate_scope_and_wrong_check_are_invalid(self):
        self.evidence["runs"].append(copy.deepcopy(self.evidence["runs"][0]))
        result = self.evaluate(self.evidence)
        self.assertFalse(result["releaseReady"])
        self.assertIn("重复", result["errors"][0])
        self.evidence["runs"][-1]["check"] = "unknown"
        self.assertIn("范围错误", self.evaluate(self.evidence)["errors"][0])

    def test_skip_and_todo_in_tap_never_appear_as_pass(self):
        tap = "\n".join(("ok 1 - passing", "not ok 2 - failing", "ok 3 - skipped # SKIP pending",
                         "ok 4 - todo # TODO unimplemented", "    ok 1 - nested", "1..4"))
        self.assertEqual(
            list(tap_results(tap)),
            [("passing", "pass"), ("failing", "fail"), ("skipped", "skip"), ("todo", "skip")],
        )

    @patch("release_gate.execute")
    def test_duplicate_tap_names_block_automated_aggregation(self, run):
        run.return_value.stdout = "ok 1 - duplicate\nok 2 - duplicate\n1..2"
        run.return_value.returncode = 0
        with self.assertRaisesRegex(ValueError, "重复的 Node 断言结果"):
            release_gate.node_results(self.root, "node", {"entry"}, {
                "entry": {"file": "src/extensions/discovery.test.ts", "test": "duplicate"},
            })

    @patch("release_gate.execute")
    def test_board_browser_diagnostic_cannot_replace_a_failed_gate(self, run):
        tests = {"entry": {"file": "acceptance/board-interaction.test.mjs", "test": "preview"}}
        event = '{"phase":"board-browser","test":"preview","reason":"timeout","exitCode":0}'
        for stream in ("tap", "stderr"):
            output = f"# {event}\n" if stream == "tap" else ""
            log = f"{event}\n" if stream == "stderr" else ""
            run.return_value = CompletedProcess([], 1, output + "not ok 1 - preview\n", log + "unrelated\n")
            records, errors = release_gate.node_results(self.root, "node", {"entry"}, tests)
            self.assertEqual(records, {"entry": "fail"})
            self.assertIn("Node 测试失败", errors[0])
            self.assertEqual(errors[1:], [event])
        run.return_value = CompletedProcess([], 1, 'ok 1 - preview\n# {"phase":"board-browser",\n', None)
        records, errors = release_gate.node_results(self.root, "node", {"entry"}, tests)
        self.assertEqual(records, {"entry": "pass"})
        self.assertEqual(errors, ["Node 测试失败 acceptance/board-interaction.test.mjs"])

    @patch("release_gate.execute")
    def test_board_runner_deadline_keeps_the_first_complete_browser_failure(self, run):
        tests = {"entry": {"file": "acceptance/board-interaction.test.mjs", "test": "preview"}}
        event = '{"phase":"board-browser","test":"preview","reason":"missing-output"}'
        run.side_effect = TimeoutExpired("node", 180, output=f"# {event}\n# truncated".encode())
        with self.assertRaisesRegex(ValueError, "timed out.*missing-output"):
            release_gate.node_results(self.root, "node", {"entry"}, tests)

    def test_clean_build_requires_all_automated_checks_and_keeps_field_work_pending(self):
        verify = runpy.run_path(str(release_gate.ROOT / "scripts/board-candidate.py"))["automated_report"]
        for release in self.identity["archives"].values():
            release["deliveryChecks"] = {INTEGRITY: ""}
        pending = self.evaluate(None)
        self.assertEqual(verify(CompletedProcess([], 2, json.dumps(pending))), pending)
        for code, report in (
            (1, {"error": "重复的 Node 断言结果"}),
            (0, self.evaluate(self.evidence)),
            (2, {**pending, "installations": pending["installations"][1:]}),
            (2, {**pending, "automated": {"refresh": "skip"}}),
            (2, {**pending, "automated": {"refresh": "fail"}}),
            (2, {**pending, "automated": {}}),
        ):
            with self.assertRaises(ValueError):
                verify(CompletedProcess([], code, json.dumps(report)))

    @patch("release_gate.execute")
    def test_missing_mandatory_tap_result_cannot_vanish_from_gate(self, run):
        run.return_value.stdout = "ok 1 - unrelated\n1..1"
        run.return_value.returncode = 0
        records, errors = release_gate.node_results(self.root, "node", {"entry"}, {
            "entry": {"file": "src/extensions/discovery.test.ts", "test": "required"},
        })
        self.assertEqual(records, {"entry": "fail"})
        self.assertIn("required", errors[0])

    @patch("release_gate.execute")
    def test_every_current_assertion_resolves_to_an_approved_test_entry(self, run):
        _, tests = release_gate.acceptance_scope_at(release_gate.ROOT)
        run.return_value.stdout = ""
        run.return_value.returncode = 0
        results, _ = release_gate.node_results(self.root, "node", set(tests), tests)
        self.assertEqual(set(results), set(tests))
        self.assertIn("cloud-blocker-read", results)
        undo_tests = release_gate.ACCEPTANCE_TEST_FILES["acceptance/archive-undo-receipt.test.mjs"]
        self.assertEqual(set(undo_tests), {
            "cloud-undo-work-board-delivered", "cloud-undo-work-board-lost",
            "cloud-undo-work-sidebar-delivered", "cloud-undo-work-sidebar-lost",
        })
        for identifier in ("cloud-legacy-restore", "cloud-legacy-archive", "cloud-undo-ui", "cloud-undo-late",
                           "cloud-undo-peer", "cloud-undo-receipt", "cloud-archive-stale-page"):
            self.assertIn(identifier, results)
        self.assertTrue(any(Path(call.args[1][-1]) == self.root / "acceptance/cloud-blocker-race.test.mjs"
                            for call in run.call_args_list))
        for name in ("acceptance/live/other.mjs", "../untrusted.test.mjs", "src/../untrusted.test.ts"):
            with self.assertRaisesRegex(ValueError, "Node 测试源码路径无效"):
                release_gate.node_results(self.root, "node", {"entry"}, {"entry": {"file": name, "test": "test"}})

    def test_current_gate_uses_execution_withdrawal_and_retirement_regressions(self):
        goals, tests = release_gate.acceptance_scope_at(release_gate.ROOT)
        self.assertTrue({"session-lifecycle", "execution-observation", "client-withdrawal",
                         "retired-data", "native-composer", "work"} <= set(goals))
        self.assertTrue({"weak-observer", "terminal-failure", "session-publication", "event-lifetime",
                         "detached-preview", "legacy-restore", "legacy-cache", "legacy-work-record",
                         "withdraw-preview", "session-only-assets", "session-only-api",
                         "historical-v2", "historical-v7", "historical-v8", "published-0", "published-3"} <= tests.keys())

    def test_archive_platform_options_cannot_repeat(self):
        with self.assertRaisesRegex(ValueError, "唯一"):
            archive_arguments(["macos-arm64=first", "macos-arm64=second"])


class SourceFingerprintTests(unittest.TestCase):
    def test_guidance_alias_is_skipped_and_other_source_symlinks_are_rejected(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            for name in SOURCE_DIRECTORIES:
                (root / name).mkdir()
            for name in SOURCE_FILES:
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text('{"version":"0.0.0"}', encoding="utf-8")
            guidance = root / "src/AGENTS.md"
            guidance.write_text("source guidance", encoding="utf-8")
            expected = source_files(root)
            self.assertEqual(expected["src/AGENTS.md"], sha256(guidance))

            alias = guidance.with_name("CLAUDE.md")
            alias.symlink_to("AGENTS.md")
            self.assertEqual(source_files(root), expected)
            other = guidance.with_name("another.md")
            other.symlink_to("AGENTS.md")
            with self.assertRaisesRegex(ValueError, "src/another.md"):
                source_files(root)
            other.unlink()

            alias.unlink()
            alias.symlink_to("../README.md")
            with self.assertRaisesRegex(ValueError, "src/CLAUDE.md"):
                source_files(root)
            alias.unlink()
            alias.write_text("standalone guidance", encoding="utf-8")
            self.assertEqual(source_files(root)["src/CLAUDE.md"], sha256(alias))


class ArchiveVerificationTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.path = Path(temporary.name, "package.tar.gz")
        self.source = {"src/board.ts": b"source"}
        self.runtime = {**dict.fromkeys(OFFICIAL_RUNTIME, b"candidate"), "board-assets/version.txt": b"0.3.8\n"}

    def digests(self, entries):
        return {
            name: plugin_identity(data)[0] if name == PLUGIN_MANIFEST else stream_sha256(io.BytesIO(data))
            for name, data in entries.items()
        }

    def archive(self, files=None, extra=None, protocol=2):
        manifest = {
            "schema": 1, "version": "0.3.8", "platform": "linux-x86_64",
            "sessionProtocol": 1, "windowProtocol": protocol,
            "files": [{"path": name, "sha256": digest} for name, digest in self.digests(self.runtime).items()],
        }
        contents = {
            "candidate/release.json": json.dumps(manifest).encode(),
            **{f"candidate/{name}": data for name, data in self.source.items()},
            **{f"candidate/dist/{name}": data for name, data in (files or self.runtime).items()},
            **(extra or {}),
        }
        with tarfile.open(self.path, "w:gz") as package:
            for name, data in contents.items():
                info = tarfile.TarInfo(name)
                info.size = len(data)
                package.addfile(info, io.BytesIO(data))

    def identify(self, platform="linux-x86_64", source=None, runtime=None):
        return archive_identity(self.path, platform, self.digests(source or self.source), self.digests(runtime or self.runtime))

    def test_archive_is_bound_to_bytes_and_current_runtime(self):
        self.archive()
        identified = self.identify()
        self.assertEqual(identified["archiveSha256"], sha256(self.path))
        with self.assertRaisesRegex(ValueError, "自动测试产物不同"):
            self.identify(runtime={**self.runtime, "official/inject.js": b"other"})
        with self.assertRaisesRegex(ValueError, "归档源码"):
            self.identify(source={"src/board.ts": b"new source"})
        with self.assertRaisesRegex(ValueError, "平台范围"):
            self.identify("macos-arm64")

    def test_window_protocol_and_injection_payload_must_be_present_even_with_matching_hashes(self):
        self.archive(protocol=1)
        with self.assertRaisesRegex(ValueError, "官方窗口协议"):
            self.identify()
        del self.runtime["official/inject.js"]
        self.archive()
        with self.assertRaisesRegex(ValueError, "归档缺少官方窗口运行入口"):
            self.identify()

    def test_modified_archived_payload_and_traversal_fails(self):
        self.archive(files={**self.runtime, "official/inject.js": b"tampered"})
        with self.assertRaisesRegex(ValueError, "SHA256 清单"):
            self.identify()
        self.archive(extra={"candidate/../outside": b"invalid"})
        with self.assertRaisesRegex(ValueError, "越界"):
            self.identify()

    def test_workspace_only_live_tool_fails_delivery_exclusions(self):
        tool = "acceptance/live/board-accept.py"
        self.archive(extra={f"candidate/{tool}": b"live tool"})
        self.assertIn(tool, self.identify()["deliveryChecks"][EXCLUSIONS])

    def test_packaged_plugin_version_and_mcp_entry_are_bound(self):
        self.source[PLUGIN_MANIFEST] = b'{"version":"0.3.7","name":"fixture"}'
        self.source[".mcp.json"] = b'{"mcpServers":{}}'
        plugin = f"candidate/{PLUGIN_MANIFEST}"
        self.archive(extra={plugin: b'{"version":"0.3.8","name":"fixture"}'})
        self.assertEqual(self.identify()["version"], "0.3.8")
        self.archive(extra={plugin: b'{"version":"0.3.7","name":"fixture"}'})
        with self.assertRaisesRegex(ValueError, "插件版本"):
            self.identify()
        self.archive(extra={plugin: b'{"version":"0.3.8","name":"other"}'})
        with self.assertRaisesRegex(ValueError, "归档源码"):
            self.identify()
        self.archive(extra={plugin: b'{"version":"0.3.8","name":"fixture"}',
                            "candidate/.mcp.json": b'{"mcpServers":{"other":{}}}'})
        with self.assertRaisesRegex(ValueError, "归档源码"):
            self.identify()


class DeliveryChecksTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.archive = Path(temporary.name, "candidate.tar.gz")
        self.inventory = dict.fromkeys(REQUIRED_FILES, "same-content")
        self.checksum = "a" * 64
        self.receipt = self.archive.with_suffix(".gz.sha256")
        self.receipt.write_text(f"{self.checksum}  {self.archive.name}\n")

    def test_complete_inventory_includes_migration_and_public_checksum(self):
        result = delivery_checks(self.archive, self.checksum, self.inventory, self.inventory.keys(), True)
        self.assertEqual(result, {CONTENTS: "", EXCLUSIONS: "", INTEGRITY: ""})
        del self.inventory["dist/board-assets/mcp.html"]
        result = delivery_checks(self.archive, self.checksum, self.inventory, self.inventory.keys(), False)
        self.assertIn("mcp.html", result[CONTENTS])
        self.assertIn("迁移和回退", result[CONTENTS])

    def test_injected_data_paths_and_missing_or_corrupt_checksum_are_rejected(self):
        added = {
            "dist/extensions/session-authority/todo-store.js", "src/runtime/board/todo-composer.ts",
            "src/installer/todo-native-bridge.ts", "dist/extensions/todo/recovery.js",
            "src/composer/contract.ts", "dist/extensions/todo-store.js", "dist/ui/TodoCard.vue",
            "dist/runtime/board/composer-access.js", "src/runtime/board/composer-example.ts",
            "node_modules/dependency", "dist/board-assets/config.json", "dist/db/status.sqlite3-wal",
            "state/session-board/records.json", "src/ui/previous.png", "docs/fixture.jsonl",
            "dist/cache", "acceptance/__pycache__", "acceptance/.untracked/snapshot", "unexpected.txt",
        }
        self.receipt.write_text(f"{'b' * 64}  {self.archive.name}\n")
        result = delivery_checks(self.archive, self.checksum, self.inventory, self.inventory.keys() | added, True)
        for name in added:
            with self.subTest(name=name):
                self.assertIn(name, result[EXCLUSIONS])
        self.assertIn("匹配", result[INTEGRITY])
        self.receipt.unlink()
        result = delivery_checks(self.archive, self.checksum, self.inventory, self.inventory.keys(), True)
        self.assertIn("匹配", result[INTEGRITY])

    def test_shipped_migration_guide_and_source_image_are_allowed_at_exact_paths(self):
        added = {
            "docs/session-board-host-tasks.md", "src/ui/assets/move-dragon.webp",
            "src/ui/assets/preview.webp", "src/ui/move-dragon.webp",
        }
        result = delivery_checks(self.archive, self.checksum, self.inventory, self.inventory.keys() | added, True)
        self.assertEqual(
            result[EXCLUSIONS],
            "归档含有意外或禁止的路径 src/ui/assets/preview.webp, src/ui/move-dragon.webp",
        )

    def test_delivery_needs_three_candidate_archives_and_keeps_failed_clause(self):
        valid = {CONTENTS: "", EXCLUSIONS: "", INTEGRITY: ""}
        identity = {"archives": {"linux-x86_64": {"deliveryChecks": valid}}, "archiveErrors": {}}
        self.assertEqual(delivery_results(identity), {})
        identity["archives"]["windows-x64"] = {"deliveryChecks": valid}
        self.assertEqual(delivery_results(identity), {})
        identity["archives"]["macos-arm64"] = {"deliveryChecks": {**valid, EXCLUSIONS: "leaked data"}}
        self.assertEqual(delivery_results(identity), {
            CONTENTS: "pass", EXCLUSIONS: "fail", INTEGRITY: "pass",
        })
        identity["archives"]["macos-arm64"]["deliveryChecks"] = valid
        self.assertEqual(delivery_results(identity), dict.fromkeys(valid, "pass"))


if __name__ == "__main__":
    unittest.main()
