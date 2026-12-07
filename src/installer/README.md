# Installer recovery

English | [中文](README.zh.md)

## Recovering an application copy

[Fedora CLI](../bin/codex-enhancer.ts) uses `--in-place`. Copy receipt creation and parsing share fields. [Deployment guide](../../README.md)

Failed installs restore the stock archive. Failed upgrades restore the previous patch, loader link and receipt. Changed archives under the same version use digest-named backups. Upgrades and uninstall check the backup digest. Uninstall also checks the target. macOS checks signatures before creating or reusing stock backups. Legacy signature backup and restore share relative paths and fingerprint order. Setup and integrity updates share [plist operations](mac/plist.ts). Recovery verifies the signature and ASAR. [Install and recover](install.ts) · [Uninstall](restore.ts) · [Bundle recovery](mac/copy.ts) · [Failure and retry tests](install.test.ts) · [macOS signature test](mac/copy-signature.test.ts)

## Recovering a Fedora system installation

[Installation paths](paths.ts) resolves the system release root and absolute `XDG_STATE_HOME` before recovery, defaulting user state to `~/.local/state`. [Path tests](paths.test.ts)

The RPM and the installer can both replace the startup archive. `withRpmLock` coordinates them. The receipt records the transaction phase, and `archivePosition` compares the observed file with the recorded proofs, including file metadata. A crash can occur on either side of a rename. When replacing a native patch, retain both acceptable patched proofs until the new archive is committed. Uninstall restores the verified original when the registered patch is present, keeps a verified stock RPM replacement, and stops on an unknown archive so the recovery material survives. [Installation and removal](in-place/index.ts) · [Archive transaction](in-place/archive.ts) · [Interruption and RPM replacement tests](in-place/archive.test.ts)

Receipt lookup, release locks and first-boot cleanup share [error handling](system-files.ts). Fedora guards share process scanning. Copies ignore their watcher, and in-place checks protected executables. ASAR copying and hashing share buffered reads.

## Switching the board runtime

The SHA-256 of `release.json` identifies a release. Verification checks `dist/` against the manifest, including on reuse. Fedora in-place requires the loader protocol. Fedora official requires the launcher. Activation stages or verifies the supplied release. Rollback verifies the previous release. Both publish `current` and `previous` under the release lock. `active.json` selects the next runtime. `runningVersion` reports the loaded version. The regression `release identity is rechecked before reusing an already staged release` covers a changed manifest at an existing destination. [Release selection](release/store.ts) · [Verifier](release/manifest.ts) · [Store tests](release/store.test.ts)

<a id="package-origin"></a>

`verifyRelease` checks the shipped manifest. [Packaging](release/package.ts) an existing `dist` can include stale files in both archive and manifest. For source attribution compare paths and contents against the same commit built into an empty output directory. `emit-node.mjs` skips `ui` during cleanup. One historical package contained five extra files. [Cleanup](../../scripts/emit-node.mjs) · [File comparison](../../acceptance/architecture-receipt-20261202.zh.md#干净构建补验)

## Attaching to the official window

`official start` attaches the board to a new or registered Codex process. macOS copy and launch guards share process-list parsing and check bundle prefixes and executable paths, respectively. Launch and service receipts share JSON, PID and start-time validation. CDP releases handshake listeners and closes undelivered sockets on failure. Delivered connections cancel pending calls on close. Windows checks process identity and exclusive IPv4 loopback listener ownership. [Launch and receipts](official/launch.ts) · [Handshake](official/attach.ts) · [Handshake tests](official/launch.test.ts) · [Windows ownership tests](official/windows.test.ts)

`official check` and the board portion of `official status` close the connection even if inspection fails.

Supported Mac writer conflict bubbles keep retry and branch actions. Recovery notices replace each other and close on navigation. TODO readiness is independent. [Session notice patch](official/session-notices.ts)

Native TODO shares [editor, picker and submission rules](todo-native-composer.ts). Builds supply symbols, anchors and permission handling. Fedora `41126` launch modes share a renderer fingerprint and boot entry. macOS overrides three modules.

## Limits of the evidence

Temporary archives exercise interruption and retry. Fedora RPM smoke tests check local session reads in an isolated window. macOS recovery requires signature readback on a Mac. Listener ownership requires Windows. [Host acceptance](../../acceptance/README.md) · [Release evidence](../../acceptance/release-gate.md)
