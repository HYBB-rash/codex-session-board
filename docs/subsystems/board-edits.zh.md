# 输入、人工落位与标题

[English](board-edits.md) | 中文

## 看见输入与确认输入

旧库和实时轮次共用[持久化键编码](../../src/extensions/activity.ts)。键内的用户项 ID 排序并保留重复项，原始列表的顺序保持不变。旧库保存的空列表仍有历史键，实时轮次至少要观察到一个用户项才有键。改变编码可能使同一输入在导入后被误判为新输入。[SQLite 与实时轮次对照](../../src/migration/legacy.test.ts)

后台扫描与表单保存可能先后读到同一输入。两个入口必须得到相同的输入版本，首次观察只能推进一次。保存若先读到新输入，应先记下观察再拒绝旧表单，此时不能保存备注、移动卡片或确认输入。成功的人工保存才确认当时的输入。`inputKey` 和 `confirmedInputKey` 因而可以不同。只改备注或原生栏目也能使表单过期。核对 `newInputRevision`、`resolveEdit`、`manualRecord` 和 `sameCardRevision` 的三项比较。[服务](../../src/extensions/service.ts) · [修订比较](../../src/extensions/placement.ts) · [对照测试](../../src/extensions/title-sync.test.ts) `first native input advances the same revision before a save or a history scan`

## 人工选择何时让位

宿主任务模式根据执行阶段更新看板台账。重复观察、助手输出和重开保留人工落位，真实的新阶段可更新状态并保留备注。保存人工选择时记录当时的阶段，写入新阶段前重新读宿主。`followsHostSelection` 对同轮终态要求已知完成时间晚于选择且不晚于观察。该比较依赖可比的宿主时间，跨设备时钟偏差和重连交错待实地验证。旧原生分区模式的后台扫描只观察输入和回复，原生分区由明确的人工操作调整。[阶段实现](../../src/extensions/service.ts) · [宿主与旧模式回归](../../acceptance/candidate-map.json)

宿主终态按 `reopening a manual host task distinguishes older completions from a new completion` 复核。

## 状态已保存，标题仍可能待核对

状态和备注先落盘。改名失败不能撤销已保存的编辑，旧标题回执也不能清掉新意图。`syncTitle` 从当前原生标题推导前缀，已经符合时跳过改名，实际发出改名后读回完整标题。`resolveTitle` 仅结清当前账号、记录和版本对应的任务，失败保留待办供重试。即使改名已经成功，回执丢失也不能导致重开后重复写。核对[服务](../../src/extensions/service.ts)、[记录更新](../../src/extensions/records.ts)和[标题回归](../../src/extensions/title-sync.test.ts)的 `restart reconciles a lost rename receipt without repeating an applied write`。原生位置不再匹配时，现实现可跳过写入；仅凭待办消失不能证明实际改名。

标题回归覆盖改名已生效但响应丢失，也覆盖 RPC 返回成功却仍读到旧标题。后一种情况下保留待办，直到原生读回确认新标题。

Chat 和 Work 的标题编辑可以先显示输入的标题。收到 App 的确认，或从快照读回相同的已确认标题后，编辑器才显示已保存。等待读回时，打开的编辑器保留标题和备注草稿。确认较早提交的标题时保留后来输入的标题。
