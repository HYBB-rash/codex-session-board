# Native task sidebar contract

English | [中文](sidebar.zh.md)

## Surface and ownership

The [public contract](../../src/sidebar/contract.ts) gives a renderer feature an Enhancer-owned container and a method for setting whether native task sections are hidden. The caller can use the container for its own content and listeners. Its mount callback returns a disposer. The window host owns placement, the container and the style that affects native sections. The current main conversation remains a separate semantic input. The task sidebar uses it for selection and project scope.

The first usable native sidebar mounts the feature once per host generation. Resizing, document visibility changes and DOM mutations trigger reconciliation. Temporary absence or ambiguity detaches the same view and lets native content show. The view's visibility preference and state apply when its container returns. The wide board suspends sidebar placement until it closes. The host releases the feature, removes the container and style, and stops its listeners and observers when the generation ends. Repeated stops and calls to a retired surface have no effect.

The feature decides which view to present. The adapter determines which native sections participate. Leaving enhanced mode restores the native layout through CSS scoped to the attached container. Ordinary conversation state is owned by Codex.

## Binding and diagnostics

The [adapter](../../src/runtime/sidebar-tasks.ts) uses a reviewed renderer entry and the observed sidebar structure. It emits `task-sidebar-surface` with the build and candidate count. `waiting` means no visible mount. `ambiguous` means the renderer or a verified mount has multiple candidates. `ready` means the adapter attached the view. `mount-failed` retires the surface and records the error until the host is replaced. The legacy path retains existing placement for unreviewed builds. A `ready` event with that binding confirms an attachment only.

The [build evidence](../../acceptance/sidebar-layout-builds-20261208.zh.md) links the build index, original source ranges, and runtime structure. Static candidates require review and live validation before changing the verified bindings.

## Feature integration

Implement `MountSidebarTaskView` with the [section toggle example](../../src/sidebar/examples/section-toggle.ts). It registers listeners on its own control and returns an idempotent disposer. The production [task sidebar](../../src/ui/entry/desktop/tasks.ts) uses the same contract and passes the user's view preference through `setNativeSectionsHidden`.
