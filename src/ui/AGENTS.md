# 界面规则

- 改动账号切换、编辑、预览或焦点前，读[界面维护入口](README.zh.md)及对应的宿主契约。

- 业务页面用 Vue 模板，业务组件用 TSX。渲染入口和包装规则由 [TSX 检查器](../../scripts/check-tsx-render.mjs)执行。
- 原生侧栏与独立网页分别从 `entry/desktop/` 和 `entry/standalone/` 进入；改动共享组件时核对两个入口。看板状态归属见[会话看板契约](../../docs/subsystems/session-board.zh.md)。
- 编辑、预览、归档与近期结果按未筛选快照核对账号、来源、所属主机、会话和 `accessId`。换代时废弃旧回执。搜索、翻页和折叠只改变可见范围。
- [新建入口](connection/new/target.ts)只负责选择目标和请求打开官方输入页。保留原生输入、附件和发送行为。
