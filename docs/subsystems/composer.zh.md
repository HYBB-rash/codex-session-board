# 原生 Composer 契约

[English](composer.md) | 中文

## 操作归属

[新建会话](../../src/extensions/desktop/world.ts)在当前窗口打开原生输入页。选择项目、登记项目或打开草稿都不能证明首发。编辑器负责输入、附件、回车、快捷键、工作树和发送。官方客户端处理审批、输入请求和停止。重挂侧栏或切换模式时不得替换编辑器或取走未发输入。[边界检查](../../scripts/check-composer-boundary.mjs)

编辑时长由用户决定。窗口内观察本地项目草稿，绑定会话后才发起[有超时限制的核对请求](../../src/runtime/preload.ts)。Git 准备工作树时，客户端可能先更换草稿槽位，再公布正式会话 ID。仅在原路由继续观察[本次已提交的草稿](../../src/extensions/desktop/conversation-route.ts)。关联工作树与所选项目之间的归属需要[双向核对 Git 登记](../../src/extensions/desktop/main.ts)。

## 回执与恢复

[发送观察](../../src/runtime/board/native-send.ts)按账号访问、连接、会话和原生请求核对。回执丢失时继续读回原会话，禁止自动重发。原生操作获准与执行终止分别取证。旧草稿和附件只经[独立工具](../../scripts/session-retirement.md)取回。[窗口验收](../../acceptance/README.md#原生-composer)
