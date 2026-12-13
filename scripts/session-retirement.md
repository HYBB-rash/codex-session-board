# Preserving legacy drafts and transferring session priorities

English | [中文](session-retirement.zh.md)

## Read-only inventory

Run the [standalone tool](../src/migration/retirement.ts) from the candidate root. Build a source checkout with `npm run build` first. Run separately for each OS user, installation and host. Use a verified local or SSH data home. Process remote sources on their owning host by default. Host labels, projects, paths and titles cannot establish ownership. List known disconnected routes in `disconnected`. If only the initiating installation has a `session-board` directory, capture it there and omit `board` from the remote plan.

Save the plan in an owner-only directory. Replace the sample values with the actual host and canonical absolute paths. Put `archive` outside install, update and uninstall paths and ensure its parent exists. Use regular files and directories owned by the current user. The tool rejects symbolic links in paths, hard-linked files and overlapping sources and outputs.

```json
{
  "hostId": "local",
  "home": "/ABSOLUTE/CODEX_HOME",
  "board": "/ABSOLUTE/session-board",
  "archive": "/ABSOLUTE/private-export",
  "disconnected": ["remote-ssh-lab"],
  "writersStopped": false,
  "draftsExported": false
}
```

```sh
umask 077
node dist/migration/retirement.js inspect plan.json
```

`inspect` reads the three scoped host journals, settings, ledger and both caches. Output contains counts, digests and masked IDs. `verified-empty` covers only the local paths checked. `pending-connection` needs separate verification on the owner. `needs-review` identifies data or attachment damage or uncertain ownership. Exit `1` indicates failure and `2` reports disconnected, pending or conflicting items. Success applies only to the requested step.

## Sealing and retrieval

Save or export all unsaved, failed and recovering edits in each old window. Verify retrieval of both text and attachments. Pause all affected windows, old writers on other devices, claims and auxiliary calls. Set the two boolean fields to `true` only after confirming that drafts are safe and writes have stopped. The tool depends on operator confirmation. It cannot read other processes’ memory or prove that other devices are idle. With live writers, use `node dist/migration/retirement.js backup plan.json` to make a recovery copy. It checks all files before and after the copy and performs a restore drill. A changing source fails the check. A copy with `cutover=false` permits separate restore and verification only. Repeat the inventory and seal after stopping the writers.

```sh
node dist/migration/retirement.js seal plan.json
node dist/migration/retirement.js verify "$ARCHIVE"
node dist/migration/retirement.js restore "$ARCHIVE" "$NEW_DIRECTORY"
```

`ARCHIVE` is the directory named by the `digest` from `seal` under the plan’s `archive`. `contents/manifest.json` records the version, source paths, bytes and file hashes. `contents/index.json` includes private draft text, revision states, attachment paths, native threads, checkout details and pending mappings. Originals are under `contents/snapshot`. Restore to a separate new directory and inspect `NEW_DIRECTORY/snapshot`. Worktrees, Git branches, native sessions and user files stay in place and require separate backups. Preserve damaged originals, copies and failure reports. Never restore over a live ledger or launch an old writer that could retry a send.

## Verification and conditional publication

Prepare a private `evidence.json` for each scope. Use read-only official client receipts from the same host, scope and connection epoch. Check identity, working directory, project and persistence via `thread/read`. Follow `thread/turns/list` with `itemsView=full` from the null cursor through the final page. Retain every turn ID and item type and include `clientId` for user messages. Omit message text, credentials and native logs. In the example below, `stores` must match the IDs in the index. Omit absent stores. Recheck any change in authorization, epoch or origin. The tool checks the supplied evidence for consistency. It cannot authenticate how an external operator obtained those receipts. Leave uncertain sends pending and never resend.

```json
{
  "digest": "ARCHIVE_DIGEST",
  "hostId": "local",
  "scope": "FULL_SCOPE_HASH",
  "stores": {"todos": "STORE_ID", "priorities": "PRIORITY_STORE_ID", "tasks": "TASK_STORE_ID"},
  "epoch": "OBSERVED_CONNECTION_EPOCH",
  "writersStopped": true,
  "draftsExported": true,
  "threads": [{
    "id": "THREAD_UUID", "cwd": "/ABSOLUTE/CHECKOUT", "projectId": null, "ephemeral": false,
    "pages": [{"cursor": null, "nextCursor": null, "itemsView": "full",
      "data": [{"id": "TURN_ID", "items": [{"type": "userMessage", "clientId": "MESSAGE_UUID"}]}]}]
  }]
}
```

```sh
node dist/migration/retirement.js preview "$ARCHIVE" evidence.json new-private-preview.json
node dist/migration/retirement.js apply "$ARCHIVE" evidence.json "$TOKEN"
node dist/migration/retirement.js retire-columns "$ARCHIVE" "$DIGEST"
```

Use `TOKEN` from that preview. `apply` checks each row, appends to the destination journal against its own version and reads it back. Source and target versions are independent. After a lost reply, retry with the same input and token to check the original operation. `priority-*.json` in the archive retains results and prior and resulting versions. The priority journal’s `migration-v1.json` only records the digest, scope, store identity and restricted threads. Drafts in preparation leave unrelated sessions available. To decide a conflict, add a `resolutions` array to the evidence. Each entry contains `thread`, the source and target `sha256` values under `legacy` and `target`, and `take` set to `session` or `retired`. Review a fresh preview before applying. If source or destination changes, preserve newer values, seal again and recheck.

`retire-columns` checks the original board ledger separately against `DIGEST` and removes only the two retired column preference entries. To reverse a priority change, use the receipt and latest version for a conditional edit through ordinary session management. Clearing an originally absent value preserves the new revision. If lossless rollback is unavailable, keep both versions and the restriction. Track pending live checks independently from archive verification.
