# 原生 Composer 契约

[English](composer.md) | 中文

## 会话归属

[Composer 契约 v1](../../src/composer/contract.ts)覆盖 Desktop 窗口中原生新对话的主编辑器。宿主准备新的草稿路由和一次性会话 ID。功能先取得提交权，再请求宿主打开编辑器。`open()` 等待编辑器和设置就绪。`registration` 表示 SSH 需要先完成登记。其他打开失败会带上原因。同一编辑器的第二次申请报告提交权冲突。

功能通过 `ComposerSession` 读取状态和草稿、按预期快照恢复并释放提交权。可以将 `status` 或 `readDraft` 传给其他只读观察者。原生绑定核对账号、用户、主机、项目、工作目录、逻辑草稿和实际挂载的编辑器。同一编辑器重新渲染时可以更新读写函数。替换编辑器或变更归属会使会话失效。重开同一条 TODO 使用新的会话 ID，卡片仍使用原有持久 ID。已验的 Linux 适配器在导航前用会话 ID 分配原生草稿槽位，使两个窗口各自编辑，普通首页草稿沿用原生归属。

## 草稿和提交

`ComposerDraft` 包含纯文本、持久化文本、编辑器 JSON 文档、图片和文件附件，以及 TODO 使用的模型、推理力度、协作模式、权限和工作树设置。文档由原生 schema 解释。新快照会记录契约版本和渲染归档 SHA-256。已有无来源字段的草稿仍可打开。原地恢复时，将未经修改的快照作为 `expected`，并保持执行目标和工作树类型。目标支持时可以应用显式模型选择。服务速度档位由卡片运行流程选择。光标位置、选区、历史、临时菜单和原生上传进度在往返保证之外。Composer 附件共用 24 MiB 上限。仅有路径的文件保留为绑定主机上的路径引用。不可读取的附件会报错。

首次恢复要求原生草稿为空。原地恢复在读取附件后比对预期快照，再写入原生文档、附件和支持的设置。先前已有写入且后续原生设置失败时，会话会报告可能只恢复了一部分。释放会话后，已经启动的原生设置或已发出的保存仍可能完成，结果会被忽略。

渲染适配器把原生入口关联到已接管的编辑器。回车与主按钮共用提交分派。接管期间会阻止自动提交及已覆盖的标注直发。功能收到语义草稿和请求 ID。`submit` 拒绝时保留输入并显示错误。绑定的编辑器确认成功后才调用 `saved`。释放后丢弃该会话的回执。手动重试相同内容会复用请求 ID，供持久化去重。普通会话沿用宿主的提交处理。

## 功能接入

[TODO 接入](../../src/runtime/board/todo-composer.ts)提供持久化和保存确认逻辑。[审阅扩展示例](../../src/runtime/board/composer-example.ts)演示如何在保存前校验语义草稿。接入方取得 `ComposerAccess`、宿主分配的会话 ID 和路由启动函数。保留句柄直至浮层关闭。把 `open()` 或 `status()` 的失败原因展示给编辑者。提交权冲突时可释放当前接管，或改用另一个窗口。草稿已变更时，先重新读取再恢复。

```typescript
const session = claimReviewDraft(composer, sessionId, start, save);
try {
    if ((await session.open()) === "ready") show(await session.readDraft());
} catch (error) {
    session.release();
    throw error;
}
```

运行时在关闭浮层时调用 `session.release()`。`npm run lint` 通过 [Composer 边界检查](../../scripts/check-composer-boundary.mjs)约束两个功能模块的依赖与宿主访问。渲染绑定、factory 编号和 DOM 锚点由[安装适配器](../../src/installer/todo-native-composer.ts)管理。
