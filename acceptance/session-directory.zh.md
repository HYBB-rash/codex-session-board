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
