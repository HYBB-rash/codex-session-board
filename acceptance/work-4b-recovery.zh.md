# 工作 4B 断线与逐条恢复复验

2026 年 12 月 13 日从本地 `main` 的 `75c0d0f1` 创建独立工作树，使用临时家目录、测试账本和独立构建。目标见[能力、在线与恢复](../docs/product-principles.zh.md#connectivity-and-recovery)。先做独立复验，待[工作 3 运行时验收](runtime-isolation.zh.md) `823c6d29` 合入后开始修复。

## 合入后的复验

2026 年 12 月 13 日在本地 `main` 的 `529a946b` 复验，已包含 [4A 目录夹具](session-directory.zh.md)和[工作 3 的访问换代](runtime-isolation.zh.md)。`npm run typecheck`、`npm run lint` 和 `npm --prefix .agents/doc-sync run doc-sync` 通过。lint 仍有警告。`npm test` 通过 735 项，跳过两项 macOS 和一项 Windows 测试。`node --test acceptance/*.test.mjs` 通过 83 项。

| 验证环境 | 执行入口与结果 |
| --- | --- |
| 隔离 Linux 桌面副本，模拟账号和模型 | `bash acceptance/live/sidebar/run-native-runtime.sh` 五代各收到一个监听 ID，四次旧连接请求均被拒。加 `--restart` 后首次看板请求前已读回版本 3，未变记录仍为版本 2，已归档会话未回到活动列表。 |
| 回环 OpenSSH 和桌面附带的 App Server | `bash acceptance/live/run-cross-route.sh` 六组通过，三次重放没有额外发布。两会话故障由夹具延迟目录、截留一次读取。 |
| Electron 模拟桌面连接与输入框 | `electron acceptance/verify-preload-reentry.cjs <空白目录> --disconnect` 通过 31 项。另用空白目录去掉 `--disconnect` 通过 91 项。`node acceptance/verify-host-mount.mjs` 的 Chrome 宿主夹具通过。 |
| 受控回执与模拟目录 | 4V 原始探针 12 项通过，3 项提前取样。按[健康会话自己的回执](#单条慢读与降频)取样后 15 项通过。4A 夹具副本的 Chat 和 Work 翻页断线与旧首发回调共 4 项通过。 |

单独运行 `node --test acceptance/verify-directory-overlap.mjs`，无重叠的对照通过，冷启动重叠、刷新重排后重叠和来源冲突三项失败。后续工作可以依赖当前目录中身份已核实的会话逐条恢复，不能据此推断[重叠页的身份完整性](session-directory.zh.md#单独复现的漏项)。真实配对远控、跨机器 SSH、登录后的 Chat 和 Work、远端原生输入与附件保留均未验。

## 隔离实测

执行 `npm run build` 和 `bash acceptance/live/run-cross-route.sh`。同一 Linux 用户的本机与回环 OpenSSH 分别启动桌面版附带的 App Server。旧连接失效，新连接读回版本 3，版本 4 丢回执后读回成功。SSH 已发布的版本 6 在断线后按原请求核对，最新版本 7 保留，三次重放未增加发布尝试。[实测脚本和适用范围](cross-route-authority.zh.md#发布后断线与重放)

账号和桌面连接通知由脚本提供。未使用真实配对的 Remote Control，未验证跨机器断线、原生浮窗关闭、专注模式返回及未发送输入保留。不能据此开放原生只读或远控管理。

### 两条真实会话与受控回执

[回环测试](live/cross-route.mjs) `56b100a0` 扩展上述命令。保留看板服务，暂停一次活动目录回执，关闭 SSH 进程并核对离线快照。重新启动 SSH 后，夹具截留第一条记录版本 7 的成功读取并报告失败。该会话只保留上次确认信息，打开被拒。第二条会话正常保存备注。放行旧目录回执时第一条仍未恢复，主动刷新后两条备注都可读，第一条仍为版本 7。整个故障期间仅第二条发起一次发布。两次使用新目录执行，结果相同。

实际运行的是两个 App Server、回环 SSH、会话和宿主账本。目录回执延迟与单条读取失败来自夹具，没有损坏账本。断开进程后由测试刷新连接目录，未经过桌面断线通知或原生浮窗。

## 模拟回归

[服务测试](../src/extensions/discovery.test.ts)用临时宿主账本和模拟原生连接。`5c63e300` 覆盖 SSH 与 Remote Control 读到同一账本的两种顺序。原生取消归档已生效，旧连接在回执到达前断开。让旧回执在新目录读回之前或确认归列之后到达，均无重复原生写入。离线快照无活动、恢复或归档卡片。新目录待核对时不能打开。经当前连接核对原操作后，只返回一张原状态、原备注的 SSH 卡片。

`be9587f6` 的旧用例要求独立 Remote Control 可写。在本次基线上重放时，第一处可写断言即被拒绝，未到达归列断言。`5a86bac5` 后独立远控只验证发现与受限读取。可写路径上的归列回执由上面的 SSH 用例单独验证。[路由证据](cross-route-authority.zh.md#模拟覆盖)

```sh
npm run build
node --test --test-name-pattern='Remote Control|an unreadable host task|a saved deferral waits|restore resumes' dist/extensions/discovery.test.js
node --test --test-name-pattern='Remote Control|SSH host|recovery|session placement updates|offline snapshot' acceptance/board-interaction.test.mjs
```

## 目录刷新期间断线

合入 [4A 的 Codex 目录验证](session-directory.zh.md#codex-分页与多入口) `5798a2ff` 后，在 Remote Control 第一页返回、第二页未返回时断线。`379e70b0` 用 `accountScope` 和卡片 `id` 比对快照。断线后立即读取，只剩本机同 ID 的活动会话，远控显示离线，其活动、归档和恢复项均隐藏。旧第二页分别在新目录之前和之后到达，新快照均只保留当前远控标题和受限恢复入口，远控未写入。此处直接读取服务快照，订阅刷新和浮窗行为需另验。

## Chat 和 Work 的恢复边界

[客户端回归](../src/runtime/board/authority/cloud-client-board.test.ts) `3a6927a0` 从两条已确认会话开始。模拟离线后，客户端只报告离线，活动、恢复和归档列表为空，旧卡不能核对编辑资格。重连后 Chat 有客户端详情，Work 只有摘要。Chat 恢复正常，Work 留在恢复区并保留上次确认的状态和时间。详情恢复后两条回到正常列表，账本内容保持不变。

另以 [4A 分页夹具](session-directory.mjs)的隔离副本替换在线信号，分别在 Chat、Work 第二页返回前断线。上述隔离结果可复现。在 `5c8f34f7` 的模拟中，旧访问的首发回调在重连后仍能登记一条恢复项。未使用真实账号或在线数据，分页重叠的缺口见[目录记录](session-directory.zh.md#单独复现的漏项)。

[工作 3 的访问换代](runtime-isolation.zh.md) `e3eb9e6a` 合入后，4A 夹具副本的两项分页断线和两项旧首发回调均通过。`2197438f` 在版本、账号和会话都未改变时分别复验 Chat 与 Work。断线前的备注请求被拒，优先级编辑凭据已换代，新表单可以保存。另在隔离的 [preload](../src/runtime/preload.ts) 中代入模拟的云端访问和布局，SSH 断线不关闭云端浮窗，云端访问退役时调用关窗，原看板保留。该项只检查窗口调用，未验证登录后的原生输入框。

## 断线时的窗口与订阅

`4bf9e306` 在没有侧聊观察的远控主机断线时也发布快照。[Electron 断线夹具](preload-disconnect-fixture.cjs)通过正式打包的窗口入口施加模拟 SSH 通知。运行 `electron acceptance/verify-preload-reentry.cjs <空白用户目录> --disconnect`，修复前 23 项中失败 4 项，普通与专注浮窗未释放，原看板均不可交互。修复后 23 项全过，同一输入框仍挂载且保留内容，原看板恢复焦点，本机同 ID 浮窗不受影响。另用新目录去掉 `--disconnect` 重跑，89 项重入检查通过。合成文本框不能证明真实远端 Composer 保留所有附件或输入状态。

## 空历史与当前连接的核对

在 `75c0d0f1` 复跑 `885b34dd` 留存的 4V 探针。SSH 会话在空轮次下只保存备注，断线后目录仍为 `idle`，当前轮次读取失败。独立 SSH 和与 Remote Control 配对的 SSH 均错误回到待审阅，可以打开并将高优先级写入临时账本。改备注、搁置与归档均未成功。已保存执行阶段的对照组仍留在恢复区，同机另一条能完成编辑、归档与恢复。恢复读取后，故障会话按新失败轮次归入已阻塞，原备注保留。

该反例发生在[宿主状态核对](../src/extensions/service.ts)将无已保存阶段的空闲会话按历史处理时。成功读到空列表与未能读到当前轮次需要分别验证。目录在线、旧回执或已有备注均不足以证明当前执行事实。

`cde3d92c` 在当前连接尚未读回轮次或读取失败时保留恢复项。[独立 SSH 与远控配对](../src/extensions/discovery.test.ts)均验证等待与失败期间不能归列，发送目标和打开权限均不可用，核对成功后保留原备注并进入已阻塞。复跑 4V 的 15 项服务探针全部通过，包括旧目录、恢复回执的两种顺序、损坏版本和单条失败。原空历史反例不再打开浮窗或写出优先级。浏览器用 15 份服务快照复核分列与可用控件，未连真实远控。

## 单条慢读与降频

`f5c1688a` 的[两项回归](../src/extensions/discovery.test.ts)先复现两个偏差。首条轮次不返回时，订阅者看不到后一条已就绪会话。故障会话连续刷新八次就重复读取八次。改动后首条仍挂起时已收到第二条的可用快照。同一事实连续核对失败时延后自动读取，手动刷新可立即取回当前轮次。

4V 的三项时序探针在新并发顺序下先于健康会话的核对结果取样。原始运行 12 项通过、3 项提前失败。复验改成等健康会话自己的版本回执，故障会话的当前轮次仍在等待，再按原顺序送达旧回执，15 项均通过。自动回归另外交换了两条会话的顺序。历史补读仍受每次扫描的读取预算限制。

## 恢复区交互

`8aa5c91d` 在[浏览器回归](board-interaction.test.mjs)中验证手动核对。暂停请求时保留上次状态、会话 ID 和所属客户端，显示进度，重复点击不再发请求，健康卡仍可编辑。拒绝后显示失败提示并保留恢复项，重试成功后自动归列。被延后的宿主读取显示下次重试时间。当前没有证据证明原生浮窗能限制所有写入，恢复项只显示身份及历史摘要，不提供打开、发送、改状态或归档操作。

```sh
node --test --test-name-pattern='manual recovery shows|session recovery shows|unverified Remote Control' acceptance/board-interaction.test.mjs
```

[单台主机断线](board-interaction.test.mjs)用例 `one offline host closes only its editor and retains the unsent note` 在同账号、本机与 SSH 使用相同会话 UUID 时复现卡片消失后备注框仍能输入。`66f7f6f4` 后远端编辑器关闭，本机会话仍可见，重新核实远端后再次打开得到断线前输入的备注。此处使用桌面看板与模拟快照，原生 Composer 单独验收。

## 目录、轮次与账本不一致

`150e1745` 在[三项模拟回归](../src/extensions/discovery.test.ts)中检查只有备注的 SSH 会话。重连后目录空闲但轮次仍在执行、轮次在两次读回之间消失，或已读到首个失败轮次但宿主账本尚未确认时，改动前都曾返回正常列。现在三种情况都保留恢复项。后续核对一致时按当前事实归列，原备注仍在。

## 归档回执与当前目录

`e371c14c` 在[旧归列回执的两种顺序](../src/extensions/discovery.test.ts)中增加了归档列表断言。修复前，新连接尚未读回目录，旧归档记录就能重现。现在宿主账本模式下只保留恢复项，当前目录核实后再展示。另模拟归档丢回执并重连，当前活动目录中的待核对操作不能打开或作为原生发送的观察目标。归档目录随后确认，原生归档调用共一次。发送目标是 Enhancer 的观察入口，不能据此认定原生 Composer 已限制写入。

## 账本读取与同机编辑

`82299d19` 在[同机两条会话的模拟用例](../src/extensions/discovery.test.ts)中分别暂停第一条的轮次和权威版本读取。修复前，暂停轮次时第二条能编辑，暂停权威版本时订阅者在两秒内看不到第二条。修复后两项都在放行第一条之前确认第二条的新备注。放行后备注仍在。并发只适用于账本身份及版本目录已核实后的逐条检查，历史轮次仍按预算补读。该测试没有替代跨机器或大目录网络时延的验证。

## 客户端单条核对的重试

`197ee6b7` 的[客户端回归](../src/runtime/board/authority/cloud-client-board.test.ts)使用模拟时钟和内存账本。故障 Work 会话在八次后台检查中尝试保存八次，修复后尝试两次，显示下次重试时间。旁边的 Chat 会话始终可用。主动刷新、重连、新回合以及等待期后再检查均能恢复。客户端目录继续按原契约读取，没有发起独立云端历史扫描。未使用登录账号。
