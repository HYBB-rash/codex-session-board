# 输入与人工落位

[English](board-edits.md) | 中文

## 输入何时算确认

旧输入和实时读回沿用[同一编码](../../src/extensions/activity.ts)，避免导入后把同一输入误判为新输入。旧库空列表已进入历史，实时空列表可能仅表示输入未加载。[迁移对照](../../src/migration/legacy.test.ts)

当前访问独立跟踪[输入版本和提醒](../../src/extensions/host-input.ts)。同一账本、会话、轮次与版本的缓存可延续提示，不能证明输入或授权写入。表单保存与扫描都核对最新轮次，无用户消息时仍须防止旧表单作用于新任务。[输入回归](../../src/extensions/title-sync.test.ts)

## 生命周期归属

两端共用[生命周期决策](../../src/extensions/lifecycle.ts)，分别保存管理决定。Codex 只为用户操作、已证实的搁置接管及主动停止等必要凭证提交版本。普通阶段、输入和预览直接取自本次访问。

修改备注或搁置原因时保留原决定的时间和轮次。否则，[稍后才读到的新执行](../../src/extensions/defer-reason.test.ts)可能被误判为早于决定，无法接管。清空原因仍保留搁置。保存原因前须复验原搁置仍然有效，避免旧编辑器恢复已失效的决定。[隔离桌面验证](../../acceptance/live/board-sticky.mjs)

编辑重发会替换有效分支。Codex 在同一次账号访问和连接中，重读分支、主状态、最新轮次与输入。两次读数一致才可跨轮接管。同轮终态禁止倒退。读取冲突时暂停受影响的动作。[分支回归](../../src/extensions/host-attention.test.ts)

Work 不按目录时间推断轮次结束。核不清轮次时保留管理决定，原生资格按[产品原则](../product-principles.zh.md#connectivity-and-recovery)独立判断。[客户端投影](../../src/runtime/board/authority/cloud-board.ts)

接管结果未确认时，按当前执行展示，所有已核实的共享路由暂停管理写入。仅原连接能在该次访问和原版本内重试，晚到回执不得覆盖新决定。重启后以宿主已提交的版本和当前事实为准。[写入交错回归](../../src/extensions/discovery.test.ts)

宿主账本和云端账本按[产品管理归属](../product-principles.zh.md#session-ownership)分别提交。宿主发布命令重新核对已绑定的账本，防止发布前的账本替换令客户端预检失效。首次创建看板目录时随目录发布宿主模式配置。已有目录继续用原配置，切换前须在各所属主机核对迁移。[宿主提交](../../src/extensions/session-authority/task-store.ts) · [安装内提交](../../src/extensions/records.ts) · [配置初始化](../../src/runtime/board/authority/storage.ts)

历史落位经[迁移解码](../../src/migration/session-placement.ts)读入。迁移根据原生分区和可核对的历史资料构造候选。宿主已确认的执行事实优先，兼容账本的旧执行和决定字段不作为宿主事实。同一安装内，Work 的不同视图按客户端确认的用户、工作区与会话共用[一份记录](../../src/runtime/board/authority/cloud-ledger.test.ts)。主进程只向窗口返回与工作区相符的会话键，保留无法归属的原始数据。提交在写锁内核对版本并派生阶段。旧决定缺少顺序依据时保留，主动恢复自动管理时重新核实。[云端提交](../../src/runtime/board/authority/storage.ts) · [访问校验](../../src/runtime/board/authority/cloud-host.ts)

Codex 以宿主活动目录核对编辑和归档资格，因为外部归档后普通详情仍可读。云端本地表单核对活动目录身份与版本。人工决定独立于执行摘要。无法证明执行发生在决定之后时保留决定。拒绝回执可触发恢复，账本保留未确认提交的读回依据。[原生并发契约](../product-principles.zh.md#archive) · [宿主校验](../../src/extensions/service.ts) · [云端回归](../../src/runtime/board/authority/cloud-board.test.ts)

## 标题归属

[首次命名](../../src/extensions/desktop/title-generation.ts)只调整已识别的原生提示，写入与同步仍归客户端。[卡片建议](../../src/ui/edit/title-edits.ts)停留在草稿，确认时复核原标题，避免覆盖其他窗口的新决定。

[Work 上下文](../../src/extensions/desktop/work-detail.ts)按当前分支共享。被动展示只读缓存，以免浏览看板就批量加载历史。主动请求才按需补读。

[解码](../../src/migration/session-placement.ts)略过旧标题任务，不批量改写。下次合法提交仍校验版本并只保存现行字段。疑似状态前缀来源不明，保留完整标题。[兼容证据](../../acceptance/session-architecture-20261210.zh.md#退役持久标题同步)
