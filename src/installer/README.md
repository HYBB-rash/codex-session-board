# Installer recovery

English | [中文](README.zh.md)

## Recovering an application copy

[CLI](../bin/codex-enhancer.ts) uses `--in-place` for Fedora. Copy receipt creation and parsing share metadata fields. [Deployment guide](../../README.md)

First-install failure restores the original archive. Changed archives under the same version use digest-named backups. Failed upgrades restore the previous patch, loader link and receipt. Patch upgrades and uninstall share the backup digest check. Uninstall verifies the target before replacement. macOS verifies the source signature before creating or reusing stock backups. Copy setup and integrity updates share [plist operations](mac/plist.ts). Recovery verifies the bundle signature and ASAR. [Install and recover](install.ts) · [Uninstall](restore.ts) · [Bundle recovery](mac/copy.ts) · [Failure and retry tests](install.test.ts) · [macOS signature test](mac/copy-signature.test.ts)

## Recovering a Fedora system installation

[Installation paths](paths.ts) resolves the system release root and absolute `XDG_STATE_HOME` before recovery, defaulting user state to `~/.local/state`. [Path tests](paths.test.ts)

The RPM and the installer can both replace the startup archive. `withRpmLock` coordinates them. The receipt records the transaction phase, and `archivePosition` compares the observed file with the recorded proofs, including file metadata. A crash can occur on either side of a rename. When replacing a native patch, retain both acceptable patched proofs until the new archive is committed. Uninstall restores the verified original when the registered patch is present, keeps a verified stock RPM replacement, and stops on an unknown archive so the recovery material survives. [Installation and removal](in-place/index.ts) · [Archive transaction](in-place/archive.ts) · [Interruption and RPM replacement tests](in-place/archive.test.ts)

Receipt lookup, release locks and first-boot cleanup share [error handling](system-files.ts) with caller-selected codes. ASAR copying and hashing share buffered reads.

## Switching the board runtime

The SHA-256 digest of `release.json` identifies a release in the store. The verifier checks the `dist/` files against that manifest, including on reuse. Fedora in-place releases must also support the loader protocol. Activation stages or verifies the supplied release, and rollback verifies the previous stored release. Both publish `current` and `previous` through the same path under the release lock. `active.json` selects the runtime for the next start. `runningVersion` reports the version already loaded in the desktop. The regression `release identity is rechecked before reusing an already staged release` covers a changed manifest at an existing destination. [Release selection](release/store.ts) · [Verifier](release/manifest.ts) · [Store tests](release/store.test.ts)

<a id="package-origin"></a>

`verifyRelease` checks the shipped manifest. [Packaging](release/package.ts) an existing `dist` can include stale files in both archive and manifest. For source attribution compare paths and contents against the same commit built into an empty output directory. `emit-node.mjs` skips `ui` during cleanup. One historical package contained five extra files. [Cleanup](../../scripts/emit-node.mjs) · [File comparison](../../acceptance/architecture-receipt-20261202.zh.md#干净构建补验)

## Attaching to the official window

`official start` attaches the board to a new or registered Codex process. macOS copy and launch guards share process-list parsing and check bundle prefixes and executable paths, respectively. Launch and service receipts share JSON, PID and start-time validation. CDP releases handshake listeners and closes undelivered sockets on failure. Delivered connections cancel pending calls on close. Windows checks process identity and exclusive IPv4 loopback listener ownership. [Launch and receipts](official/launch.ts) · [Handshake](official/attach.ts) · [Handshake tests](official/launch.test.ts) · [Windows ownership tests](official/windows.test.ts)

`official check` and the board portion of `official status` close the connection even if inspection fails.

## Limits of the evidence

Archive fixtures exercise interruption and retry on temporary files. The Fedora RPM smoke test additionally starts an isolated installed window and checks a local session scan. A release claim for macOS copy recovery requires a real Mac and signature readback. The real listener test requires Windows. Candidate and platform evidence are tracked by the [host acceptance instructions](../../acceptance/README.md) and the [release evidence gate](../../acceptance/release-gate.md).
