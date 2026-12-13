# 工作 4A 会话目录验证

2026 年 12 月 13 日从 `75c0d0f1` 开始独立验证，正式实现从已合入工作 3 和 4B 的 `45eb933e` 开始。目录发现、确认执行和管理资格分别验证。[产品原则](../docs/product-principles.zh.md#session-ownership)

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

`a47ff6b4` 扩展上述 `--directory` 命令。在相同隔离环境中再创建两条会话，各等待首轮被目录收录。用 `desktop.list` 读取真实 `thread/list` 游标，再用对应页长重建看板服务并刷新。每页 1、2、3 条分别读了 3、2、1 页。每次原生结果和看板活动身份集合都与三条首发 ID 一致，没有重复。这三轮没有人为移动分页边界。另在回环 SSH 重跑六组，旧目录迟到和单条读取失败的交叉场景通过，故障由夹具注入。

[服务回归](../src/extensions/discovery.test.ts)分三次刷新，每次两页，前两次在页边界重复一项。三次顺序不同，均读到相同的三个身份，各出现一次，全部由本次目录确认。另一例在第二页读取期间更换账号，旧批次两页均未发布。下一次刷新只返回新账号的同 ID 会话。两例使用模拟目录，不保证读到宿主在翻页期间从未返回的条目。

`5bbe1389` 增加两项模拟反例。第一页混入空记录、第二页有一条状态损坏时，仍能核对两条正常会话。能确认 ID 的损坏记录只显示恢复摘要，不能打开。补齐状态后恢复三个身份。另让跨页重复的同一会话使用不同 `updatedAt`，交换页序后都保留较新的标题。此处以所属连接和会话 ID 确认身份，时间只用于选择同一身份的摘要。

[本机与回环 SSH](live/cross-route.mjs)分别运行 App Server。先经 SSH 读到会话，再让本机连接加入并刷新，同一份已核实账本只返回一张本机卡片，恢复区为空。真实 Remote Control 和跨机器连接未验。独立账本同 ID 的隔离与远控同源判断沿用[工作 2 的证据](cross-route-authority.zh.md#模拟覆盖)。

```sh
node --test --test-name-pattern='page boundaries|late second Codex|discovery pages|local and SSH share|only live peers' dist/extensions/discovery.test.js
bash acceptance/live/run-cross-route.sh
```

[工作 4B](work-4b-recovery.zh.md)可按快照的 `accountScope` 和卡片 `id` 比对身份。已核实的本机和 SSH 同时列出同一会话时用本机 ID，仅 SSH 列出时用 SSH 的路由键。前后两个路由键不能作为两个会话计数。目录收录不授予写入资格。

## Chat 与 Work 的当前客户端

[窗口数据边界](../docs/subsystems/session-board.zh.md#client-data)和[登录窗口历史证据](cloud-client-probe-20261212.zh.md)仍适用。本次 `bash acceptance/live/cloud-probe.sh` 在同版本隔离桌面窗口中读到原生本机分页服务，合成账号没有挂接 Chat / Work 来源。注入客户端目录和查询缓存后，读取期间未见新增 `chatgpt-` 查询的 `fetch` 事件。没有访问日用账号，不能据此推断云端历史完整或线上分页必然重复。

[首轮六项模拟回归](session-directory.test.mjs)通过正式的窗口看板入口和客户端读取代码验证以下边界。

- 两条 Codex 会话分别与 Chat 和 Work 使用相同原始 ID。两次颠倒页序均得到四个不同身份。项目缓存重复列出一条，另含目录未收录的条目，均不增加卡片。
- 暂停账号 A 的第二页，换工作区、换用户、返回 A 并读完新目录，最后释放旧页。新目录保留当前标题和身份，旧访问没有写入。
- 空草稿和未获服务端 ID 的回调均不发布会话。模拟正式 ID 回执后只见一个身份。重复回执和目录摘要均未触发进行中。客户端详情确认执行后两次刷新仍是一张进行中卡片，内存账本只保存一次。真实首发失败时原生客户端是否会先分配正式 ID 尚未验证。

### 单独复现的漏项

[重叠页用例](verify-directory-overlap.mjs)在 `45eb933e` 再次复现。下表保留修复前的结果。

| 模拟输入 | 本次结果 |
| --- | --- |
| 两页不重复 | 收录三个身份 |
| 冷启动，页边界重复同一条 Work | 三个身份均未收录 |
| 已有两个身份，刷新时重排并跨页重复一条 Chat | 只保留原有两个身份，新增的一条没有出现 |
| 同一客户端 ID 出现两种来源标记 | 另外两条无冲突身份也未出现 |

[本机目录读取](../src/extensions/desktop/cloud-client-catalog.ts)当时遇到同一 `threadId` 再次出现即中止整批读取。[云端卡片键](../src/extensions/desktop/identity.ts)包含工作区范围和会话 ID，未按 Chat 与 Work 的来源标记另分键。看板刷新失败时沿用原目录，冷启动时没有旧目录。

### 重叠页与来源隔离

`b037a4de` 后对照和三个反例均通过，已纳入 `acceptance/*.test.mjs`。冲突项不建卡，其他两条保留。模拟每页 1、2、3、5 条，轮换起点共刷新 20 次，三个身份各出现一次，较新标题不受页序影响。另在同一批混入其他主机、其他来源、无效 ID 和错误字段，只有已核对详情的正常会话保存了执行事实。

```sh
node --test acceptance/session-directory.test.mjs
node --test acceptance/verify-directory-overlap.mjs
```

4B 可复用[目录夹具](session-directory.mjs)中的 `clientDirectory` 提供分页、延迟返回和账号切换。`activeIdentities(snapshot, scope)` 核对账号范围，合并未归档的普通卡片和恢复项，遇到重复或同时出现在归档历史的身份会报错。返回集合只适用于该快照，不能据此判断管理资格。读到本机末页不证明客户端已收录全部云端历史。

## 分页中断与版本变化

本机 RPM `26.1209.21633-1` 的 `app.asar` 中，`readStatus()` 为各个主机提供 `revision` 和 `isComplete`。`readPage()` 校验主机、筛选和排序，游标还记录时间与会话 ID，未见快照版本。本机表的主键为 `(host_id, thread_id)`，`conversation_origin` 是独立字段。`sourceHistory: false` 避开原生历史补查。这是安装包实现证据，不能推出翻页期间的云端一致性。

`75152293` 的[模拟目录](session-directory.test.mjs)和[窗口读取](../src/extensions/desktop/cloud-client-data.test.ts)复验如下。

- 重复游标时读取两页，第三页报错时保留前两页。旧会话缺页后保留上次进行中状态，编辑被拒。补齐后恢复，不重复写入。
- 改变一次版本后从首页重读。新批中可核对详情的会话归列，只有首批出现的会话保留在恢复区。连续变化只读两轮，终点版本不可读时也不采用缓存轮次。
- 持续前进且没有终点的游标在 200 页停止，显示上限提示。客户端仍在同步时单独提示，已核实的会话仍可逐条恢复。

## 跨批次来源冲突

`d177ef11` 的[看板回归](session-directory.test.mjs)先登记 Chat，再用同 ID、同一轮次和时间的 Work 替换。普通刷新、断线重连、工作区往返三种顺序下，原本会显示成 Work 的记录都已隔离。恢复原来源后版本未增加。另在首发正式 ID 回调后送达相反来源，未写入执行状态。

[账本回归](../src/runtime/board/authority/cloud-ledger.test.ts)在临时安装目录写入 Work 备注，重建服务后同 ID 的 Chat 不能继承备注。重新打开 Work 读到原值。只改来源也会使原详情凭据失效。使用模拟目录、实际存储与凭据检查，未证明真实账号存在此种冲突。

## 翻页、回执与断线

`e3283bf0` 在[窗口目录回归](session-directory.test.mjs)中保留第一页读取后收到的改名回执，第二页返回的另一条身份也可见。此前任何单条新回执都会导致整批刷新作废。

Chat 与 Work 各模拟一次第二页挂起时的窗口断线。离线快照隐藏全部会话。重新连接后，重复项只有一张卡片，另一条缺少详情的会话保留上次确认状态。旧访问的分页和首发回调均未生效，恢复详情后没有额外保存。这里直接调用窗口的断线处理函数，未模拟真实网络。Electron 夹具另验[宿主断线与重入](work-4b-recovery.zh.md#断线时的窗口与订阅)。

## 选中会话后的来源核对

`9677c6e2` 的[桌面入口回归](../src/extensions/desktop/cloud-client-data.test.ts)模拟选中 Chat 后目录只返回同 ID 的 Work。修复前单条读取能返回该 Work，修复后读取、打开、归档正文和改名均未通过来源核对。请求携带 `expectedOrigin`，显式 `null` 表示 Chat，旧请求可省略该字段。新看板在已选中目标时传递它。原生动作发出后的并发变化仍由原生客户端裁定。

## 隔离桌面入口

`0e6561b5` 扩展[断网窗口探针](live/cloud-probe.mjs)。在 Fedora 45 的桌面 RPM `26.1209.21633-1` 上执行 `bash acceptance/live/cloud-probe.sh`，真实 `readStatus` 和本机 `readPage` 返回主机数组、条目数组和游标字段。合成登录的 Chat 和 Work 来源仍为 `not-attached`。

随后在同一临时窗口替换目录返回值并注入查询缓存，通过打包后的桌面入口读取。重叠页有三个唯一身份，来源冲突只保留另外两条，重复游标保留三条并返回问题提示。使用 Chat 来源读取 Work 被拒。探查窗口未观察到新增 `chatgpt-` 查询 `fetch` 事件。这些输入由夹具控制，没有接触日用账号，不能证明线上实际分页分布或云端历史完整性。

## 常规回归与综合复验

`8b30e4b4` 将[目录回归](session-directory.test.mjs)加入 `npm test`，其中导入原始重叠页用例。兼容性复查发现首轮改动删除了 `entries` 且返回值含函数。`b9418a03` 恢复原始记录类型和数组，数组只包含无冲突且已核实的记录。[探针回归](../src/extensions/desktop/cloud-client-probe.test.ts)用 `structuredClone` 验证结果可复制，探针仍只返回汇总。

在已包含窗口交互更新 `0494172f` 的 `b9418a03` 上，`npm run typecheck`、`npm run lint`、`npm run build` 和文档同步通过，lint 与构建仍有警告。`npm test` 通过 775 项，跳过两项 macOS 和一项 Windows 专项。`node --test acceptance/*.test.mjs` 通过 103 项，单跑 `node --test acceptance/verify-directory-overlap.mjs` 通过 4 项。三组包含重复用例，不累加计数。

用该提交重新构建后，三种页长的真实本机目录、回环 SSH 六组和隔离桌面窗口探针均通过。另用两个空白资料目录运行 `electron acceptance/verify-preload-reentry.cjs`，加 `--disconnect` 通过 31 项，普通重入通过 131 项。Electron 使用模拟连接和输入框。真实配对远控、跨机器 SSH、登录后的 Chat 与 Work 首发和断线重连未在本轮验证。
