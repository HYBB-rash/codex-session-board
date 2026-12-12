# 原生 Composer 契约

[English](composer.md) | 中文

## 编辑器、功能会话与卡片

持久卡片 ID 跨重开复用。每次打开都分配新的功能会话，避免同一张 TODO 在两个窗口共用原生草稿槽，也让旧编辑器的回执无法结清新会话。功能持有提交权期间，宿主的主按钮、回车和已覆盖的直发入口须遵守同一接管边界，否则保存 TODO 可能变成发送 Codex 消息。[契约](../../src/composer/contract.ts) · [真机验收](../../acceptance/README.md#原生-composer)

## 草稿的往返边界

原生 schema 解释文档 JSON。正文、引用、附件和执行设置构成可往返的草稿，光标、选区、编辑历史与原生上传状态属于编辑器实例。附件路径绑定原主机。恢复要在异步读取后复核原草稿，避免覆盖用户在等待时输入的内容。释放提交权只使迟到结果失效，已经开始的原生设置或写入仍可完成。[原生绑定](../../src/installer/todo-native-composer.ts) · [TODO 接入](../../src/runtime/board/todo-composer.ts)

保存时看板先接收草稿，再异步写入目标主机。关窗和看到卡片都早于持久化确认。验收要读回同一条记录的具体修订。卡片上的速度选择属于[运行认领](../../src/extensions/todo/run-claim.ts)，再次编辑保留已提交的速度。

原生细粒度审批由多项独立开关共同决定。只记录模式名会丢失这些开关，执行时无法复原授权范围。[原生桥接](../../src/installer/todo-native-bridge.ts)在恢复时核对原值，[首轮请求](../../src/extensions/todo/execution.ts)沿用同一策略。无法核对时保留原修订。
