# Agent Note: AI-assisted links between sessions for the same work

Status: proposed

English | [中文](2026-12-14-cross-session-work.zh.md)

## Problem

A user may explore requirements in Chat, switch to Work to inspect a local project, refine the plan and draft instructions, then use Codex to implement, test and deliver the change. They may return to Chat or Work for acceptance. The work can continue across sessions without establishing that they share an identity.

## Proposal

The long-term direction is to evolve from session management toward AI-assisted work management. AI could identify sessions that may continue the same work and suggest links. The user would confirm links to organize multiple agent sessions around that work. If a Work Item is introduced, the initial preference is local persistence within the current Enhancer installation.

The current release continues to manage sessions under the [product principles](../../../../docs/product-principles.md#session-ownership). Work Items, cross-session links, automatic linking and recommendations, work-level lifecycles and task management, and linking UI are deferred. This release introduces no supporting data models, services, or abstractions in anticipation of them.

## Alternatives considered

Managing sessions individually preserves their execution records and leaves handoffs to the user. Merging sessions would blur their identities. Automatic linking could group independent efforts that happen to discuss similar problems.

## Acceptance criteria

For future evaluation only. Users could decline suggestions, and links would require confirmation. Each linked session would retain its identity, execution facts, permission boundaries, and lifecycle.

## Risks

Shared projects or similar titles can cause false matches. Treating one session’s completion as completion of the entire effort could also hide outstanding acceptance work.
