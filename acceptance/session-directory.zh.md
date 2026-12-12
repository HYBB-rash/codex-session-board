# 工作 4A 会话目录独立验证

2026 年 12 月 13 日从 `75c0d0f1` 开始验证。此处只记录目录身份和刷新结果。工作 3 尚缺整体验收，未据此调整运行时、恢复资格或写入权限。[产品原则](../docs/product-principles.zh.md#session-ownership)

## Codex 本机首条消息

在 Fedora 45 用桌面 RPM `26.1209.21633-1` 附带的 App Server `0.177.0-alpha.2.1` 运行[首发用例](live/local-host-commits.mjs)。[启动器](live/run-local-host-commits.sh)隔离网络和家目录，账号和窗口消息转发由夹具提供。原生会话、目录、轮次、看板服务和宿主账本均实际运行。

```sh
npm run build
bash acceptance/live/run-local-host-commits.sh --directory
```

- `thread/start` 已分配 ID，活动列表、恢复区和归档历史仍为空。首次 `turn/start` 因文本缺少 `text` 被宿主明确拒绝，刷新后仍为空。
- 同一 ID 重试成功后，等 `thread/list` 收录，再用 `thread/read` 核对相同的首轮 ID、一条用户消息和 `inProgress`。刷新两次只见一张进行中卡片，记录版本均为 1。
- 断网环境未接入模型。以上只验证原生请求明确拒绝及随后受理，不涵盖丢回执、真实输入框交互或模型成功答复。`turn/start` 返回与目录收录有时间差，不能以请求返回时刻推断目录已经更新。

## Codex 分页与多入口

[服务回归](../src/extensions/discovery.test.ts)分三次刷新，每次两页，前两次在页边界重复一项。三次顺序不同，均读到相同的三个身份，各出现一次，全部由本次目录确认。另一例在第二页读取期间更换账号，旧批次两页均未发布。下一次刷新只返回新账号的同 ID 会话。两例使用模拟目录，不保证读到宿主在翻页期间从未返回的条目。

[本机与回环 SSH](live/cross-route.mjs)分别运行 App Server。先经 SSH 读到会话，再让本机连接加入并刷新，同一份已核实账本只返回一张本机卡片，恢复区为空。真实 Remote Control 和跨机器连接未验。独立账本同 ID 的隔离与远控同源判断沿用[工作 2 的证据](cross-route-authority.zh.md#模拟覆盖)。

```sh
node --test --test-name-pattern='page boundaries|late second Codex|discovery pages|local and SSH share|only live peers' dist/extensions/discovery.test.js
bash acceptance/live/run-cross-route.sh
```

[工作 4B](work-4b-recovery.zh.md)可按快照的 `accountScope` 和卡片 `id` 比对身份。已核实的本机和 SSH 同时列出同一会话时用本机 ID，仅 SSH 列出时用 SSH 的路由键。前后两个路由键不能作为两个会话计数。目录收录不授予写入资格。
