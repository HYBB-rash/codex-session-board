# Codex Enhancer legacy recovery kit 1.0.0

English | [中文](README.zh.md)

The [offline kit](__main__.py) handles legacy installations only. It has no product dependencies. It never launches or takes over Codex, switches ledgers, participates in licensing or selects updates. All backups have `cutover=false`. A complete backup, successful restore or declaration that writers have stopped cannot authorize old writers to access a new ledger.

## Obtain the standalone kit

Take `recovery/` from a trusted, verified Git revision. Use the [builder](build.py) to produce the portable `kit.pyz` and a checksum file. Run this example from the repository root with a fresh private directory. `python3 -I -B recovery --help` also works. Operators need local Python 3.10 or later with SQLite 3.37 or later. Windows output requires Python 3.13 or later. The kit uses the standard library and needs no Node, npm, network, administrator access or running board.

```sh
umask 077
WORK="$HOME/enhancer-preservation-01"
mkdir -m 700 "$WORK"
KIT="$WORK/kit.pyz"
python3 -B recovery/build.py "$KIT"
python3 -I -B "$KIT" --version
```

Confirm the kit SHA-256 through an independent trusted channel first. The accompanying checksum only detects transfer damage. No trusted signed package has been published externally. This version accepts format, manifest and installation receipt version 1. Maintain the separate kit through the first unified release and at least two more stable releases. Extend support while installations need review or recoverable failures remain unresolved. Keep each old kit with its checksum.

## Inventory each user and installation

Run as each original user. Save unsent drafts and attachments on every device first. Stop legacy launchers, windows, services, CLI, MCP, scheduled jobs and remote writers. Check for automatic restarts. Limit operations to isolated preservation if shutdown is uncertain. Use canonical absolute local paths. Set `STATE` to this installation's state directory and `OTHER` to an installation for comparison. Repeat `--state` for custom, extracted or development roots. Account for each `reviewRoots` item. Handle each remote on its own host. Never merge installations by matching account or thread IDs.

```sh
python3 -I -B "$KIT" discover --state "$STATE" --state "$OTHER"
python3 -I -B "$KIT" inspect "$STATE"
python3 -I -B "$KIT" inventory "$STATE"
```

The [detector](receipts.py) checks registered paths, receipt structure and available digests without running legacy scripts. `sourceId` binds the local user, state path and filesystem identity for distinguishing samples only. Digests of copies, runtime stores and system backups cannot prove publisher identity or compatibility. Preserve originals and pause retirement if evidence is missing, damaged or ambiguous. Readable management data can still be rescued separately.

|Source|Checks and handling|
|---|---|
|Fedora in-place|System records reside in `/var/lib/codex-enhancer`. Each user's data is under `$XDG_STATE_HOME/codex-enhancer/in-place`, defaulting to a base of `~/.local/state`. Use `inspect` only for system records.|
|Previews, trials and older official launchers|Check `$XDG_DATA_HOME/codex-enhancer/{preview,preview-rpm,cloud-board-trial,official,official-mac}/state`, defaulting to `~/.local/share`. Treat `pre-official-rpm.*` and matching suffixes as hints. Keep `test-app`, links, hidden transactions and backups.|
|Mac and Windows|Check the extracted root's `state/install.json`, `state/official/launch.json`, `launch.ps1`, `~/Applications/Codex 看板.app` and desktop shortcuts separately. Specify custom or redirected desktop entries explicitly.|
|Older databases and custom installs|Inventory `$XDG_DATA_HOME/codex-session-board` and each `state/` or `session-board/` separately. Retain custom configuration and review its actual `data_dir` separately. The kit never follows paths found in a configuration file.|

## Preservation scope and differences

The [inventory](inventory.py) preserves the original bytes of every supported management file. `members` lists relative paths, categories, bytes, checksums and applicable business-key digests. `retained` identifies material left in place. Review unknown items, historical state and sensitive fields manually. Output, manifests and paths can contain private data. Keep them on protected local storage outside any installation. The backup itself is unencrypted.

|Material|Handling|
|---|---|
|Management ledgers and workspaces|Preserve settings, notes, project bindings and operations, archive state, Chat / Work records, catalogues, selections, sync checkpoints, migration bindings and historical snapshots. Retain `board-offline.json` and caches for archival use only.|
|Host revisions and priorities|After confirming storage identity, optionally append `--host "$CODEX_HOME"` consistently to `inventory`, `backup` and both Mac commands. This includes only scoped task revisions, archive claims and settlements, Session priorities, identities and migration restrictions. For `diff`, `--host` refers to the target.|
|Unresolved writes|`pendingByType` separates cloud, project and archive operations. Check native readback, versions, operation IDs and identities individually. Keep unresolved items frozen. Never resend or silently reconcile them. Revision gaps and identity changes are reported separately.|
|SQLite|Preserve the main and remote databases, WAL, rollback journals and supported sidecars. SQLite quick checks and per-table counts run against private copies only. No cross-database snapshot instant is guaranteed. Live cutover is unsupported.|
|Standalone tasks, attachments and worktrees|Use only the [existing preservation tool](../src/migration/retirement.ts) and `scripts/session-retirement.md` for retired tasks, tombstones and attachments. Separately preserve drafts, native attachments, checkouts, uncommitted changes and Git metadata. Confirm each is retrievable.|
|Official profiles and programs|Keep `user-data`, `codex-home`, `xdg-config`, `auth.json`, Keychain and native preferences in place. Never import them into the official profile or copy credentials. Runtime stores, locks, service tokens, installation receipts, logs and launcher scripts stay outside the restored payload.|

## Back up, verify and restore

Use a fresh `WORK` or different output names for each source. Save the `sha256` returned by `backup` separately as `PIN` and the value from `restore` as `RESTORED_PIN`. Never substitute a freshly calculated digest from the directory under review for the original receipt.

```sh
python3 -I -B "$KIT" backup "$STATE" "$WORK/vault"
python3 -I -B "$KIT" verify "$WORK/vault" --sha256 "$PIN"
python3 -I -B "$KIT" diff "$WORK/vault" "$OTHER" --sha256 "$PIN"
python3 -I -B "$KIT" restore "$WORK/vault" "$WORK/detached" --sha256 "$PIN"
python3 -I -B "$KIT" verify "$WORK/detached" --kind restore --sha256 "$RESTORED_PIN"
```

Run one step at a time. `diff` returns 2 for an occupied or unverifiable target and reports differences or conflicts. Never use that target for restore. Operational errors return 1. A zero exit confirms only the command succeeded. Review `issues`, `pending` and `retained` individually. Preserve both sides when required files or permissions are missing. Use `detached/isolated/` only to check contents, counts, business keys, versions, notes, priorities and databases. Never attach it to a live workflow.

[Publication](snapshots.py) writes and verifies a private adjacent `.enhancer-recovery-*` directory, rechecks the source and renames exclusively. Keep all staging material after interruptions. Repeat with the same arguments to rebuild from the verified source. An existing result is reused only after full verification of content, source and operation. Overlapping paths, occupied conflicts, links, hard links, Windows reparse points and UNC paths are rejected. Choose a fresh target when the source changes. There is no merge, overwrite, recursive cleanup or automatic ledger rollback command.

## Platform retirement steps

### Fedora

First restore independently for every user. In an exclusive maintenance window, the system administrator checks `installation.json`, transaction phase, package name and ownership, `original.asar`, previous and next patch digests, times, permissions, extended attributes, current program and archive. `preparing` requires evidence the original is unchanged. For `prepared`, `installed` and `removing`, account for patches and interrupted steps. Stop and retain all evidence on community packages, missing data, unexpected changes or active locks. The kit never elevates privileges, patches packages or uninstalls software.

Keep verified stock or newer versions. For confirmed old patches, have the administrator restore via a trusted OpenAI-signed RPM and package manager while holding no legacy installer lock. Verify `rpm -V --noscripts chatgpt`, the native icon and absence of the loader. Compare `/etc/systemd/user/codex-enhancer-upgrade-check.{path,service}`, ownership, full contents and `default.target.wants` and `graphical-session.target.wants` links with the [old unit definitions](../src/installer/in-place/watcher.ts). Disable only proven registrations. Check reload and next login for every user. List `control`, `state/releases`, staging, backups and custom desktop files separately. Preserve unknown items and retire verified receipts last. For previews isolate confirmed launchers and programs separately and keep user state in place.

### macOS

On Apple Silicon check the stock client, legacy copy and both types of historical signature material. Restore independently first and confirm all writers have stopped. Review the targets with `mac-plan` and use its `confirm` as `CONFIRM`. The second command moves registered historical materials and requires separate approval.

```sh
python3 -I -B "$KIT" mac-plan "$STATE" "$WORK/vault" --sha256 "$PIN"
python3 -I -B "$KIT" mac-isolate "$STATE" "$WORK/vault" --sha256 "$PIN" --confirm "$CONFIRM" --writers-stopped
```

[Isolation](isolation.py) checks `codesign`, the official resource seal, registered hashes and open files. It moves the historical `Codex Enhancer.app` and original material exclusively on the same volume into `state/.retired-<receipt-digest>/{copy,original}`. It preserves either the full signed backup or the old ASAR with its signature metadata. Revalidate the same plan after interruption. Return to the verified official installation for stock operation. The kit never constructs runnable copies, re-signs or writes into `/Applications`. Stop on signature problems, missing stock originals, `.mac-copy` transactions, mixed backups or uncertain locks. Preserve evidence and obtain a fresh stock installation through official channels.

### Windows

Use `python3 -I -B "$KIT" shortcut "$STATE" "$LINK"` separately for each `.lnk`. The [reader](shortcut.py) compares the recorded local target and arguments and reports the script digest. Matching fields cannot prove ownership or script safety. Keep all unrecognized, customized and default links. Manually confirm shutdown of old controllers, scheduled jobs and script launchers. Preserve app execution aliases, WindowsApps and official profiles. Private output depends on [native SID and access control checks](ownership.py). Stop if these fail.

## Validation and outstanding work

```sh
python3 -B -m unittest discover -s recovery/fixtures -v
python3 -B -m unittest discover -s recovery -v
python3 -B recovery/drill.py "$WORK/new-drill"
```

On 2026-12-14 the [drill](drill.py) at `59fc017b` wrote to Linux Btrfs using Python 3.15.2 and SQLite 3.54.1. Four baseline tests, 31 kit tests and 186 standalone CLI invocations passed. `kit.pyz` was 50,593 bytes with SHA-256 `b6fa9f1e02b07c769eba7cf944492f6f6a5c88176643ca428cb1f22305dab60e`. Inspect `result.json`, manifests, original fixtures, abandoned staging directories and restored data in the new directory. Paths, filesystem identifiers and raw SQLite bytes may vary between runs.

|Exercise|Result and scope|
|---|---|
|Two in-place users, RPM preview, extracted build, Windows, both Mac types, previous preview, trial, official launcher and pre-RPM archive|Eleven synthetic installations held 168 files totaling 34,255 bytes. Checked original contents, business keys and one pending operation per source. Independently read a row committed only in the WAL. Names and contents of 454 source entries remained unchanged.|
|Backup and restore for each source|Interrupted before writing the second file with 22 total `SIGKILL` terminations. Existing staging survived and no target was published. Retry, repeat readback, occupied targets, different installations, missing files, tampering and incorrect pins behaved as expected.|
|Registration failures|System and copy fixtures covered missing files, corruption, mismatched digests, foreign identity and interruptions. Separate synthetic tests covered interruption between Mac moves and shortcut parsing. Invalid registration could never authorize changes.|
|Blocked|No real user profiles, native Mac signatures or Windows SIDs, actual shortcuts, live RPM uninstall or physical power loss were exercised. Both user directories used the same test UID. Ownership rejection was tested separately. Native verification, signed distribution and proof of writer shutdown per scope remain outstanding. New ledger import remains disabled.|
