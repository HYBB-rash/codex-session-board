# Command entry points

English | [中文](README.zh.md)

## Choose the owner of the operation

The [trial](installed.ts) shares the [window handoff](window-controller.ts). Consent belongs to each user.

Commands and launch prompts can precede official windows, so [language](../i18n/command/locale.ts) follows the system. `CODEX_ENHANCER_LANGUAGE` (`zh-CN` or `en-US`) affects commands only, leaving board preferences and the [official process](../installer/official/host-integrity.ts) unchanged.

[`codex-enhancer`](codex-enhancer.ts) delegates installation, launch and runtime selection to the [installer](../installer/README.md). `task-migration` and `archive-migration` reach the desktop through the compatibility service. Applying changes requires the current preview token. [`codex-session-board migrate`](codex-session-board.ts) imports legacy SQLite into a private snapshot. Recovery differs per command. [Legacy import](../migration/README.md) · [User commands](../../README.md)

`install`, `start`, `status` and `stop` use the official launcher. `official trust-local` records risk acceptance. A controller requires a matching IPC handoff. Stop requests target one controller and leave Codex running.

`official probe` summarizes the Work catalog and query cache in a registered window. Linux uses the invoking probe and the installed launcher’s receipt. The last local page leaves cloud coverage unknown. [Isolated checks](../../acceptance/cloud-client-probe-20261212.zh.md)

## Reuse or stop a service

For window, host and account boundaries, see the [desktop request contract](../../docs/subsystems/desktop-requests.md#instance-account).

`codex-session-board serve` discovers running services. On timeout with a live receipted process, it reports unavailability and preserves the directory against concurrent ownership. See [regression](../compat/entrypoints.test.ts) `an unreachable live host keeps its state directory and cannot be replaced`. `scan` reads a snapshot. `check-sections` also requires valid, unique section bindings in the local native catalog. An offline snapshot cannot confirm those bindings. [Dispatch](codex-session-board.ts) · [Service discovery](../compat/client.ts)

`connectBoard` verifies build and configuration before reuse. An outdated service can still be stopped after identity verification. `stopBoard` waits until the active receipt no longer identifies that instance. Codex Desktop keeps running. A receipt copied into a different data directory cannot authorize a stop. [Service identity tests](../compat/service/identity.test.ts) · [CLI tests](../compat/entrypoints.test.ts), including `a client bound to a stopped instance cannot close its replacement`.

`mcp` serves stdio requests through the same local client. CLI tests cover negotiation, packaged pages and rejected saves. [Pending desktop checks](../../acceptance/candidate-map.json)
