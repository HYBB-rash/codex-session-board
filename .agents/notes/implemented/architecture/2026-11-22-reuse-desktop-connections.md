# Agent Note: Reuse the desktop window's connections

Status: implemented

English | [中文](2026-11-22-reuse-desktop-connections.zh.md)

## Problem

The board needs to manage sessions on the hosts already connected to the desktop. Backend discovery and separate SSH connections would have to reproduce the desktop's account, connection, and native section mapping.

## Decision

The board uses the window's desktop connection for live session operations. See the [desktop request contract](../../../../docs/subsystems/desktop-requests.md) for current window, host and connection ownership.

## Alternatives considered

The previous plugin discovered backends and kept its own SSH and probe lifecycle. Reusing that approach would duplicate connection management and section resolution. A page probe in the Fedora test copy read back both local and MacBook Pro sessions through the window's existing connections. See the [native move checkpoint](../../../../acceptance/session-board-native-checkpoint.md) for subsequent write evidence.

## Consequences

When a host disconnects, live operations depend on the desktop reconnecting. Legacy cache display is an implementation gap against the [product recovery contract](../../../../docs/product-principles.md#connectivity-and-recovery). Changes to the desktop bridge need acceptance on an actual window with both local and remote hosts.
