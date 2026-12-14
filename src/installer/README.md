# Installer recovery

English | [中文](README.zh.md)

## Recovering an application copy

The [CLI](../bin/codex-enhancer.ts) uses `install` for the official launcher, `install --copy` for a separate copy, and `--in-place` for Fedora system installation. See [deployment](../../README.md).

The [startup patch](startup-archive.ts) adds only the loader. A stale loader or retired renderer requires a rebuild from the verified original, even when a loader already exists. Refuse an unknown build, changed archive, missing backup or invalid signature. The installer restores the previous archive, loader link and receipt after a failed replacement. Uninstall checks both target and backup. [Install](install.ts) · [Restore](restore.ts) · [Failure and retry](install.test.ts)

For the [Linux managed copy](../../scripts/install-copy.sh), the [release store](release/store.ts) stages the installer before running it. If the directory exchange is interrupted, rerunning the script can finish the pending manifest only when the files match the selected release. A mismatch with both releases stops the upgrade.

macOS checks the original signature before creating or reusing an official bundle backup. The [bundle transaction](mac/copy.ts) verifies both the signature and ASAR during recovery. Legacy signature backup and restore use the same relative paths and fingerprint order. [Plist operations](mac/plist.ts) · [Signature test](mac/copy-signature.test.ts)

## Recovering a Fedora system installation

The RPM and installer can replace the same archive. `withRpmLock` coordinates them. A crash can occur on either side of the rename. The receipt keeps both valid patch proofs until commit. Rebuild interrupted staging from the original after checking RPM ownership, executable and renderer fingerprints. Uninstall restores the verified original or keeps a verified replacement RPM. Unknown contents stop replacement and retain recovery materials. [Installation](in-place/index.ts) · [Archive transaction](in-place/archive.ts) · [Interruption tests](in-place/archive.test.ts)

[Paths](paths.ts) separate system releases from user state under absolute `XDG_STATE_HOME`, defaulting to `~/.local/state`. Keep retirement archives outside both trees. [Cleanup](protected-data.ts) refuses recognized archival receipts, old links and user worktrees. [Checks](protected-data.test.ts)

## Switching the board runtime

The SHA-256 of `release.json` identifies each release. Activation and rollback recheck the manifest and files under the release lock. The current installer refuses packages predating session-only management. Preserve those files for recovery and isolate old writers. `active.json` selects the next runtime. `runningVersion` identifies the loaded version. [Selection](release/store.ts) · [Verifier](release/manifest.ts) · [Tests](release/store.test.ts)

<a id="package-origin"></a>

[Packaging](release/package.ts) rejects retired components. Other stale files could still match a newly generated manifest. Compare against a clean build of the same commit for attribution. [Cleanup](../../scripts/emit-node.mjs) · [File comparison](../../acceptance/architecture-receipt-20261202.zh.md#干净构建补验)

## Attaching to the official window

The [launcher](official/launch.ts) checks process identity before reusing a window. Windows additionally requires exclusive loopback port ownership. Handshake failures release pending calls and undelivered sockets. [Handshake](official/attach.ts) · [Tests](official/launch.test.ts) · [Windows checks](official/windows.test.ts)

[Mac writer conflict notices](official/session-notices.ts) keep native retry and branch actions. [Installation](official/notice-loader.ts) selects the boot entry and exact factory sources by renderer digest and checks that digest in the reload receipt. It skips reload when it detects draft content or selected files. The native client retains control of input, attachments and submission.

## Limits of the evidence

Temporary archives exercise interruption and retry. macOS signatures and Windows port ownership require their respective hosts. [Host acceptance](../../acceptance/README.md) · [Release evidence](../../acceptance/release-gate.md)
