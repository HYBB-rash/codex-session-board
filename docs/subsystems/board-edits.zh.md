# 输入与人工落位

[English](board-edits.md) | 中文

## 输入何时算确认

历史和实时输入共用持久键。改动编码会把已导入的同一输入误判为新输入。旧库空列表已经进入持久历史，实时轮次的空列表可能只是输入尚未到达。[编码](../../src/extensions/activity.ts) · [迁移对照](../../src/migration/legacy.test.ts)

后台扫描与表单保存谁先观察到新输入，都只能推进一次版本。保存遇到新输入时先记下观察再拒绝旧表单，把确认留给成功的人工保存。丢弃这次观察会让快照继续对用户显示过期版本，直到后台扫描赶到。[首次输入与保存回归](../../src/extensions/title-sync.test.ts)

## 生命周期归属

账本共用[生命周期决策](../../src/extensions/lifecycle.ts)。运行时适配器使用服务契约，[权威模块](../../src/runtime/board/authority)负责运行时决策和存储。提交按当前版本推导生命周期。人工搁置保留当时已确认的阶段，直至查证更新的执行阶段。人工操作时间用于记录操作，观察时间用于调度。

Codex flags 描述阶段类型。通知触发当前连接读回状态与原生倒序轮次，相邻确认值相同才去重。跨轮接管需要原生历史包含先前确认的轮次。读回冲突或顺序无法核对时保留旧记录，进入恢复。

Codex 的早期会话可沿用历史展示规则，展示不产生完成记录。Chat 和 Work 不凭目录时间推断轮次结束。核不清轮次时保留管理决定，原生资格按[恢复规则](../product-principles.zh.md#connectivity-and-recovery)处理。[宿主阶段核对](../../src/extensions/service.ts) · [客户端数据投影](../../src/runtime/board/authority/cloud-board.ts)

Codex 宿主依据当前轮次身份、原生顺序和当前读回确认终止事实。缺少 `completedAt` 不改变已确认的终态及其搁置和归档资格。只有无法可靠核实当前执行事实时才进入恢复区。重复或迟到的同一终态观察不能撤销人工搁置，新轮次确认后重新接管。[阶段核对](../../src/extensions/activity.ts) · [无时间戳回归](../../src/extensions/activity.test.ts) · [生命周期验收](../../acceptance/work-1-session-lifecycle.zh.md#原生等待期间的进程重启)

宿主账本和云端账本按[产品管理归属](../product-principles.zh.md#session-ownership)分别提交。宿主发布命令重新核对已绑定的账本，防止发布前的账本替换令客户端预检失效。首次创建看板目录时随目录发布宿主模式配置。已有目录继续用原配置，切换前须在各所属主机核对迁移。[宿主提交](../../src/extensions/session-authority/task-store.ts) · [安装内提交](../../src/extensions/records.ts) · [配置初始化](../../src/runtime/board/authority/storage.ts)

历史落位经[迁移解码](../../src/migration/session-placement.ts)读入。迁移根据原生分区和可核对的历史资料构造候选。宿主已确认的执行事实优先，兼容账本的旧执行和决定字段不作为宿主事实。同一安装内，Chat 和 Work 的不同视图按客户端确认的用户、工作区与会话共用[一份记录](../../src/runtime/board/authority/cloud-ledger.test.ts)。主进程只向窗口返回与工作区相符的会话键，保留无法归属的原始数据。提交在写锁内核对版本并派生阶段。旧决定缺少顺序依据时保留，主动恢复自动管理时重新核实。[云端提交](../../src/runtime/board/authority/storage.ts) · [访问校验](../../src/runtime/board/authority/cloud-host.ts)

Codex 以宿主活动目录核对编辑和归档资格，因为外部归档后普通详情仍可读。云端本地表单核对活动目录身份与版本。人工决定独立于执行摘要。无法证明执行发生在决定之后时保留决定。拒绝回执可触发恢复，账本保留未确认提交的读回依据。[原生并发契约](../product-principles.zh.md#archive) · [宿主校验](../../src/extensions/service.ts) · [云端回归](../../src/runtime/board/authority/cloud-board.test.ts)

## 遗留标题任务

读取旧账本时略过标题任务，不发起批量改写。下一次合法提交沿用原版本校验，保存现行字段。旧标题即使带有形似状态的文本，也按完整标题显示，因为无法证明这些文字由 Enhancer 写入。[旧记录解码](../../src/migration/session-placement.ts) · [兼容验收](../../acceptance/session-architecture-20261210.zh.md#退役持久标题同步)
