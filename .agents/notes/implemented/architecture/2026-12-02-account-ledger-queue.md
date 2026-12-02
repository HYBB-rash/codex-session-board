# Agent Note: One queue per board ledger writer

Status: implemented

English | [中文](2026-12-02-account-ledger-queue.zh.md)

## Problem

A draft can remain in progress while the user changes a column sort. Both operations publish a whole account ledger. Each can meet its own revision preconditions while replacing data written by the other.

## Decision

Keep one queue in each board service and give its ledger to the consumers. The [recovery contract](../../../../docs/subsystems/recovery.md#ledger-writes) links the implementation and checks.

## Alternatives considered

Separate queues for drafts, sorting and archives admit simultaneous transformations of the same ledger. Pausing the first draft write in the [interleaving regression](../../../../src/extensions/project-assignment.test.ts) exposes this loss. Routing every change through archive also serializes the writes, but couples unrelated operations to the archive workflow.

## Consequences

A new operation uses the existing writer. This queue orders one service only. Cooperating processes also arbitrate at the [ledger file](../../../../docs/subsystems/recovery.md#ledger-writes). Cross-device host journals retain their own publication and conflict rules.
