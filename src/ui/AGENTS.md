# 界面规则

- 改动账号切换、编辑、预览或焦点前，读[界面维护入口](README.zh.md)及对应的宿主契约。

- 业务页面用 Vue 模板，业务组件用 TSX。渲染入口和包装规则由 [TSX 检查器](../../scripts/check-tsx-render.mjs)执行。
- 原生侧栏与独立网页分别从 `entry/desktop/` 和 `entry/standalone/` 进入；改动共享组件时核对两个入口。看板状态归属见[会话看板契约](../../docs/subsystems/session-board.zh.md)。
