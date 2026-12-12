# Command entry points

English | [中文](README.zh.md)

## Choose the owner of the operation

[`codex-enhancer`](codex-enhancer.ts) dispatches installation, launch and runtime version changes to the [installer](../installer/README.md). Its `task-migration` and `archive-migration` commands take a different path. They call the current desktop through the compatibility service; applying changes requires the confirmation returned by the current preview. [`codex-session-board migrate`](codex-session-board.ts) imports legacy SQLite data into a private snapshot. These commands have different recovery procedures. [Legacy import](../migration/README.md) · [User commands](../../README.md)

The Fedora CLI routes declare which commands require `--in-place` and how many arguments they accept. Official launcher routes supply the subcommand names shown in usage and load the board service only for commands that call it.

`official probe` summarizes the Chat and Work catalog and query cache in a registered window. Linux uses the invoking probe and the installed launcher’s receipt. The last local page leaves cloud coverage unknown. [Isolated checks](../../acceptance/cloud-client-probe-20261212.zh.md)

## Reuse or stop a service

For window, host and account boundaries, see the [desktop request contract](../../docs/subsystems/desktop-requests.md#instance-account).

`codex-session-board serve` discovers an already running service. If discovery times out while the receipted process is still alive, the CLI reports it unavailable and preserves the state directory to prevent two instances claiming it. See the [regression](../compat/entrypoints.test.ts) `an unreachable live host keeps its state directory and cannot be replaced`. `scan` reads a snapshot. `check-sections` also requires valid, unique section bindings in the local native catalog. An offline snapshot cannot confirm those bindings. [Dispatch](codex-session-board.ts) · [Service discovery](../compat/client.ts)

`connectBoard` verifies build and configuration before reuse. An outdated service can still be stopped after identity verification. `stopBoard` waits until the active receipt no longer identifies that instance. Codex Desktop keeps running. A receipt copied into a different data directory cannot authorize a stop. [Service identity tests](../compat/service/identity.test.ts) · [CLI tests](../compat/entrypoints.test.ts), including `a client bound to a stopped instance cannot close its replacement`.

`mcp` serves stdio requests through the same local client. The end-to-end CLI fixture negotiates stdio, reads the packaged page and reports a rejected save. The [acceptance inventory](../../acceptance/candidate-map.json) identifies outstanding checks on installed desktops.
