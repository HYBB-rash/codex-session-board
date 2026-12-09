# 输入与人工落位

[English](board-edits.md) | 中文

## 输入何时算确认

历史和实时输入共用持久键。改动编码会把已导入的同一输入误判为新输入。旧库空列表已经进入持久历史，实时轮次的空列表可能只是输入尚未到达。[编码](../../src/extensions/activity.ts) · [迁移对照](../../src/migration/legacy.test.ts)

后台扫描与表单保存谁先观察到新输入，都只能推进一次版本。保存遇到新输入时先记下观察再拒绝旧表单，把确认留给成功的人工保存。丢弃这次观察会让快照继续对用户显示过期版本，直到后台扫描赶到。[首次输入与保存回归](../../src/extensions/title-sync.test.ts)

## 生命周期归属

宿主任务模式和云端试点共用[生命周期决策](../../src/extensions/lifecycle.ts)。适配层负责验证轮次身份、阶段与时间。账本保留已接纳的阶段和仍然有效的搁置决定，供各界面投影。宿主轮次与云端消息分支提供的时序证据各有不同，跨设备时钟偏差和工作区重连仍需现场核对。

Codex 的状态与 flags 只能描述一类阶段，无法标识同一轮中的第几次等待。观察通知触发读回，当前连接读取状态和原生倒序轮次，相邻确认值相同才去重。跨轮接管需要原生历史包含先前确认的轮次。两次状态读回冲突或轮次顺序无法核对时保留旧记录，进入恢复。

已识别的早期会话可以在没有可信终态时显示为待审阅。此归类属于展示，不产生完成记录。宿主当前状态与账本阶段矛盾时，需要重新核对轮次才能恢复归列。云端试点只对本轮目录确认的历史会话使用保守归类。[宿主阶段核对](../../src/extensions/service.ts) · [云端目录投影](../../src/runtime/board/cloud-board.ts)

Codex 宿主把无归因中断留在恢复区，直到查明同一轮次的中断原因。[停止归因验收](../../acceptance/session-architecture-20261210.zh.md#原生中断归因)

宿主账本和云端账本按[产品管理归属](../product-principles.zh.md#session-ownership)分别提交。旧兼容模式继续读取原生分区以保留历史会话的位置和备注。现场切换须先核对迁移清单及所属主机的账本。[宿主提交](../../src/extensions/task-store.ts) · [安装内提交](../../src/extensions/records.ts) · [来源与路由证据](../../acceptance/feasibility-20261210.zh.md)

历史落位经[迁移解码](../../src/migration/session-placement.ts)读入。迁移根据原生分区和可核对的历史资料构造候选。宿主已确认的执行事实优先，兼容账本的旧执行和决定字段不作为宿主事实。云端账本在提交时核对当前工作区、会话键与旧版本，避免跨窗口读回迟到时沿用过期对象。[云端提交](../../src/runtime/board/storage.ts) · [访问校验](../../src/runtime/board/cloud-host.ts)

原生归档前检查最近轮次证据和可取得的目录版本。[归档产品契约](../product-principles.zh.md#archive)规定原生并发责任。无法确认结果时，账本保留重试前所需的读回依据。[归档与改名回读](../../src/extensions/desktop/cloud-mutation.test.ts)

## 遗留标题任务

读取旧账本时略过标题任务，不发起批量改写。下一次合法提交沿用原版本校验，保存现行字段。旧标题即使带有形似状态的文本，也按完整标题显示，因为无法证明这些文字由 Enhancer 写入。[旧记录解码](../../src/migration/session-placement.ts) · [兼容验收](../../acceptance/session-architecture-20261210.zh.md#退役持久标题同步)
