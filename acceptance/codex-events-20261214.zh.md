# Codex Desktop 事件覆盖、执行权威与看板同步调查

2026 年 12 月 14 日，上海时间。受验代码 `1e7983ad`，Linux 官方 RPM `26.1209.21633-1`。本文供下一阶段决策，未改产品、日用安装或原账本。实验材料提交 `369c8deb`，授权后补验 `8dd38dc0`。日用 daemon 握手对进程元数据的影响见[接入复验](#daemon-observation)。目标行为以[产品原则](../docs/product-principles.zh.md)为准。

## 决策摘要

**建议让官方事件负责唤醒同步，把核对范围缩到发生变化的会话。先修复错误终态准入和快照发布，再撤掉成功后的固定重读。** 受验版本支持这条路径，但不能保证单一窗口看见整台主机的全部执行。

| 问题 | 当前证据支持的判断 |
|---|---|
| 事件能否成为主机制 | 能。在已连接执行实例内，未打开的会话也有状态广播。正常阶段用通知触发单条核对。丢事件、跨实例、历史回退需要补偿。 |
| 哪里能取消周期性读取 | 同一有效访问内，已核实且没有新线索的会话可以退出 4 秒轮次扫描。纯视图在有快照推送、可重取的窗口内可取消拉取。仅在变化入口闭合且能发现所有缺口时才可承诺永久零巡检，目前不能对整台宿主作此承诺。 |
| 最少保留什么 | 首次和换代时重建范围，事件指向的 ID、账本变更及未决意图，操作前的即时资格核验，未覆盖来源的轻量目录与有预算的历史尾部复核。 |
| 谁掌握执行事实 | 当前持有该轮的运行时掌握实时阶段。可信的同轮持久终止边界可以确认历史终止。主机账本负责串行化管理决定，不产生执行事实。 |
| 如何防止误覆盖 | 先验证观察者、轮次、顺序和证据强度，再允许条件提交。非执行端的 `notLoaded + interrupted` 不能独自终结一轮。来自同一路径的多次相同读数不能提升证明力。 |
| 账本如何改 | 保留每个权威范围内的一份账本和版本竞争。增加证据来源与终止依据，区分人工决定、已确认事实、临时核对和操作资格。另设受约束的错误记录纠正流程。 |
| 可以自行修复什么 | 成功后重复读取、核对中间值外泄、通知遗漏与合并、跨路由错误提交。全宿主执行者定位、通用事件回放、稳定的跨版本私有 Desktop 接口仍受上游能力约束。 |
| 方案选择 | 复用窗口消息和原生客户端，按连接代次收集事件、按会话合并、核对后一次发布。暂不让 Enhancer 以新客户端自动接入已有 daemon。禁止靠批量 `resume`、标题或常驻新服务补齐。 |

**最影响决策的反例来自真实 Desktop 和独立 CLI。** CLI 请求尚在测试提供方等待，Desktop 两次把同轮读成中断，正式增强入口返回「已阻塞、可归档」。同一时间，连接 CLI 已有守护进程读到进行中。放行后同轮正常完成，Desktop 读到完成，看板仍在恢复区。单纯降低扫描频率会减少触发机会，保留同一错误提交条件。只做界面防抖也会保留错误的管理资格。

**补验改变了对额外连接的建议。** 同一版本、同一 SSH 目标，转接到现有执行进程能看见等待输入，另起进程会报中断。新增普通观察连接即使只读列表，`initialize` 也会改写服务进程共享的 User-Agent 后缀。隔离提供方在探针断开后仍收到了该后缀。首版应优先复用已初始化的官方连接，对尚未覆盖的执行端允许延迟发现并保留补查。

## 证据、版本与方法

下文用 **[协议]** 表示官方公开指南或明确声明的契约，**[源码]** 表示固定标签、构建静态内容或受验项目实现，**[桌面]** 表示真实 RPM、正式增强桥和隔离窗口，**[隔离]** 表示真实二进制与测试输入，**[夹具]** 表示受控替身或原型，**[推断]** 表示设计判断，**[未知]** 表示缺少验证。一个构建的成功路径不构成协议保证。

| 核对项 | 实际结果 |
|---|---|
| 仓库 | 起点 `1e7983ad11c1997ae015daef3436557dc3f6c71e`，`main` 工作树及暂存区干净，相对上游已领先一笔。Enhancer `0.9.26`，用该提交的 `git archive` 干净构建。调查中另有文档提交 `151c5dee`，已核对产品原则、架构和编辑契约的变化，未改变受验代码、脚本或夹具。 |
| 系统与程序 | Fedora 45 x86_64，Node `24.23.0`，`rpm -V chatgpt` 成功且无差异。RPM `/usr/lib/chatgpt/resources/codex` 为 `0.177.0-alpha.2.1`，PATH 上独立 CLI 为 `0.177.3`。未替换二者。 |
| 用户级安装 | 指针指向 `0.9.26-local.20261213180111389941947`，`release.json` 摘要 `423476a699179a4ac740ed27c6865b608db787b056543fda1274b5548c74102f` 与指针一致。两份 `dist` 各 301 个文件，299 个逐字节相同，包括 service、connection、preload、inject。差异为 `board-assets/version.txt` 及 `extensions/preview.js` 的打包路径，后者将 `../../../node_modules/` 归一到 `node_modules/` 后相同。 |
| 上游 | [官方指南](https://developers.openai.com/codex/app-server/)、[上游目录](https://github.com/openai/codex/tree/main/codex-rs/app-server)、[同版标签对应提交](https://github.com/openai/codex/tree/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs)。`generate-ts` 默认输出 817 份 `.ts` 与该提交的 `app-server-protocol/schema/typescript` 逐文件一致。含实验能力输出 998 份。这能核对协议形状，不能证明二进制全部构建选项。 |
| 版本分界 | 另取 [main 快照 `31cc1e26`](https://github.com/openai/codex/blob/31cc1e26364623a7c47959bfba8cd4a03337f9f5/codex-rs/app-server/README.md#rejoining-a-running-thread)。它已说明运行中恢复会尽力补发未完成 Item，仍有状态归一化代码。没有把新版补发行为下推到 RPM。补取 [CLI 0.177.3 标签 `58a34cde`](https://github.com/openai/codex/tree/58a34cdec07973026e933ce8ee6d436df11d22b9/codex-rs)。两标签的 App Server、协议、传输和 daemon 的 `src`，以及 `app_server_proxy.rs`、`login/src/auth/default_client.rs` 零差异。其他目录及编译选项不能据此等同。 |
| 隔离 | [启动器](../docs/research/codex-events-20261214/run.sh)复用仓库的[跨路由隔离方法](live/run-cross-route.sh)和[原生 Composer 夹具](live/composer/native-composer-cdp.mjs)。App Server 在独立网络、挂载、PID 和用户命名空间运行，临时 HOME 覆盖原目录，仅回环，SSH 使用一次性密钥。Desktop 在断网 rootless Podman、空白 tester、Xvfb、D-Bus 内使用原 RPM 文件副本、RPM 数据库副本及正式 `official install-launcher` / `official start`。 |
| 判断依据 | 提供方收到请求后由脚本控制放行，正常 SSE 响应、实际工具请求与回答、HTTP 500、主动 `turn/interrupt`、专用进程退出均有外部刺激。对照各端读回、事件、测试 rollout 记录种类和生产服务投影。模型名称仅为夹具参数，未向在线模型发请求，未使用日用登录。 |

### 证据索引

| 代号 | 回执与复核范围 |
|---|---|
| I | [版本、摘要、方法和原生资产定位](../docs/research/codex-events-20261214/receipts/inventory.json) · [生成器](../docs/research/codex-events-20261214/inventory.py)。`default-ts` 指默认生成文件出现该名称，不保证免协商。 |
| W | [协议和生命周期逐事件记录](../docs/research/codex-events-20261214/receipts/wire.jsonl) · [场景](../docs/research/codex-events-20261214/wire.mjs) · [连接与历史取样](../docs/research/codex-events-20261214/client.mjs)。A、O、W 是同一 WebSocket Server 的不同客户端，W 禁用实验能力并排除 `thread/started`。B 为另一本机 stdio 进程，S 为回环 SSH 上的独立 stdio 进程。 |
| D | [正式窗口和 CLI](../docs/research/codex-events-20261214/receipts/desktop.jsonl) · [双窗口探针](../docs/research/codex-events-20261214/desktop.mjs)。D 中 1、2 表示两个真实窗口。使用合成账号上下文，业务刺激通过原生 RPC 送入。看板样本由已连服务的公开 `/api/sessions` 取得，会引发核对。 |
| H | [本机已有 daemon 的一次成功探测](../docs/research/codex-events-20261214/receipts/existing-daemon.json) · [加入隔离限制后的探针](../docs/research/codex-events-20261214/existing-daemon.mjs)。不保存任何真实 ID、路径或进程号。只核对本机端点能力。 |
| U | [隔离 Unix 连接、请求头、同版 SSH 对照与重新接入](../docs/research/codex-events-20261214/receipts/daemon.jsonl) · [脚本](../docs/research/codex-events-20261214/daemon.mjs)。在私有 HOME、`/tmp` 和回环网络，用独立 CLI `app-server --listen unix://` 建立专用运行时，不注册托管服务。 |
| R | [同秒、读状态、同一看板双路由](../docs/research/codex-events-20261214/receipts/coverage.jsonl) · [脚本](../docs/research/codex-events-20261214/coverage.mjs)。本机和 SSH 访问同一临时 HOME。 |
| P | [稳定负载与延迟屏障](../docs/research/codex-events-20261214/receipts/board.jsonl) · [脚本](../docs/research/codex-events-20261214/board.mjs)。目录与轮次合成，宿主文件走真实请求。 |
| C | [本机](../docs/research/codex-events-20261214/receipts/compare.jsonl) · [回环 SSH](../docs/research/codex-events-20261214/receipts/compare-ssh.jsonl) · [同负载对照原型](../docs/research/codex-events-20261214/compare.mjs)。W、R、P、C 的生产看板由[测试端口](../docs/research/codex-events-20261214/service.mjs)连接，复用真实 `createDesktopConnection`、`createBoardService` 和宿主存储，替身提供账号、原生侧栏、设置和空安装账本。 |

每份 JSONL 独立编号，`t`、`r`、`u`、`v` 分别代指线程、轮次、输入和不透明 revision，不跨文件对齐。`ms` 是脚本单调时钟相对毫秒，D 的 `window-event` 要看渲染器收到时的 `elapsed`，外层 `ms` 是分批取回时刻。W 的 `emittedAtMs` 是服务发出时刻，`startedAt` 等是秒。`read` 是连续 RPC 的组合样本，时间记在取样结束。`disk` 是测试文件时点采样，保留事件种类，未保留正文、账号、路径或密钥。数字行号仅适用于提交中的这次记录。

## P0　执行事实的边界

### 一份管理记录，多个可能的执行进程

[协议 / 源码] 产品的 Session 对应已核实范围内的真实会话。协议 `Thread.id` 是寻址键，`Thread.sessionId` 可为同一会话树共享，另有 `parentThreadId`、`attachedToThreadId`、`forkedFromId`。同一 Session 树不能直接折叠为一张卡。`Turn.id` 标识一轮，`clientTurnId` 可空，`rootTurnId` 关联工作链。`source`、`originator`、模型、项目和标题均不提供当前执行者地址。见[同版 Thread 类型](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/app-server-protocol/schema/typescript/v2/Thread.ts)和[项目身份代码](../src/extensions/desktop/identity.ts)。

| 共享对象 | 可以证明 | 尚需单独验证 |
|---|---|---|
| 同一宿主账本 | 当前账号范围、账本身份、同源探针、版本与条件提交结果 | 是否同一历史，哪个运行时正在执行，观察是否有资格推进阶段 |
| 同一历史 | 可以读到同一 Thread、Turn、输入和已落盘结果 | 实时运行、待审批、是否还会追加、索引是否追上写入 |
| 同一执行运行时 | 同代连接可读其活跃轮次和等待标志 | 具体连接是否订阅明细，观察方是否有管理写权限，观察后是否已经换代 |

[源码] `thread_status.rs` 的 `ThreadWatchManager` 维护进程内状态表，按线程记录加载、运行、等待计数和系统错误。未跟踪默认是 `notLoaded`。历史读取会结合本实例的 `ThreadManager`、有效运行和活动轮次快照。[旧历史与分页读取](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/app-server/src/request_processors/thread_processor.rs#L3512)分别经过 3562–3598、3687–3735 行。两者都能走到[归一化 6654–6668](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/app-server/src/request_processors/thread_processor.rs#L6654)。当本实例解析出的状态非 active，它把历史中的 `InProgress` 改成 `Interrupted` 返回。`thread_lifecycle.rs:1600–1614` 也有相同方向的处理。上游 Rust 路径以 `codex-rs/` 为根，未另注明的请求处理文件位于 `app-server/src/request_processors/`。**这是读回投影，不能据此声称磁盘已有中断记录。**

### 同轮冲突的复验

[隔离] W 1–55 和 56–98。A/O 诊断 PID 23，B 为 93，S 为 172。下表取分页会话 `t4/r5`。同一测试输入 `u6`，提供方从 1560.41 ms 一直等到 2170.89 ms 才放行。另一次显式 `legacy` 的 `t1/r2` 也复现。

| 相对时间 ms | 证据 | 结果 |
|---:|---|---|
| 1823.72 | 测试 rollout | 已开始、设置生效、输入已落盘，未见终止记录 |
| 1827.70 | A | `active [] / inProgress`，已加载 |
| 1832.85 | B | `notLoaded / interrupted`，未加载，`completedAt=null`，无 error |
| 1837.49 | S | 与 B 相同，时间线仍只有开始和用户输入 |
| 1839.69、1842.07 | A、O | 同轮仍在执行。O 此时没有 Turn 订阅 |
| 1976.16 → 2077.92 → 2166.20 | 两个生产看板轮流核对 | A 写 v1 进行中，S 写 v2 已阻塞，`canArchive=true`、`canDefer=true`，A 再读进入恢复，最后确认摘要仍为进行中 |
| 2425.69–2432.84 | 放行后 A、B、S | 同一轮均为 `completed`，时间线增加同轮 `turnCompleted`，历史出现 `task_complete` |
| 2520.78 | A 看板 | 仍在恢复。旧终态与真实完成的阶段键不同 |

[桌面] D 177–196 给出了日常拓扑可达的反例。完整独立 CLI 以交互 TUI 跑在伪终端，桌面两窗口共享 PID 423，CLI 官方 `app-server proxy` 经隔离回环字节转接访问已运行的守护进程 969。没有给观察者发 `resume`。以下节选只保留关联字段。

```text
16460.71  测试提供方持有 CLI 响应
17080.46  Desktop   t8/r9  notLoaded / interrupted  时间线尾为 item
17100.99  daemon    t8/r9  active / inProgress      已加载
21624.13  Desktop   t8/r9  notLoaded / interrupted
22034.22  Board     t8     blocked v1              canArchive=true
23249.40  Desktop   t8/r9  notLoaded / completed    时间线尾为 turnCompleted
23623.61  Board     t8     recovery                lastState=blocked
```

该 TUI 在这里登记的 `source` 为 `vscode`，能进入当前互动目录。D 197–200 的独立 `codex exec` 登记为 `exec`，指定 ID 后互动来源过滤命中 0，显式查 `exec` 命中 1。不能用入口推断来源或将 `exec` 的缺席全算作事件丢失。CLI 守护进程也能读到桌面已结束的会话，状态为 `notLoaded / completed`。没有实测其界面何时主动显示。D 的 CLI 测试段没收到对应 Thread 的执行事件，有账本相关时段的文件通知。CPU、网络和真实账号时延不由这一样本代表。

[隔离] **只启动一个看板也会发生**。R 75–126 同一生产服务同时管理本机、SSH。由本机执行时，临时账本先有 v1 进行中，再有 v2 终止型阻塞，合并卡显示已阻塞，因另有 active 证据而 `canArchive=false`。由 SSH 执行时，本机先写 v1 终止型阻塞，卡在恢复区。两者放行后均未自动纠正。说明单窗口选举、减少进程或优先本机都不能代替写前证据检查。

### 持有者、写锁和可接入性

| 连接方式 | 实时权威与发现途径 | 允许的动作及证据边界 |
|---|---|---|
| 同一 App Server，同一或多个连接 | [隔离] W A 与 O 读到一致的 active。同一进程的普通状态广播可唤醒未订阅方。 | 用当前连接定点读。收到广播不等于持有 Turn 订阅或获得管理授权。 |
| 同一 Desktop 的两个窗口 | [桌面] D 2–82 两窗口可读同轮，窗口 2 发下一轮，窗口 1 读到新轮。D 410–432 重启测试服务后两端换成 PID 1582，原生 client 均换代。 | 复用窗口持有的 ready client。按文档、账号、host 和 client 实例隔离权限。共进程是此次结果，不能假设其他窗口必定共享。 |
| 独立本机进程、CLI、Desktop | [桌面 / 隔离] 共享 HOME 仍可矛盾。W 462–493 证明 A 卸载后 B 可接新一轮，此时 A 又成为误报方。 | 可查询当前已连端。H 验证了另一个可达的 Unix 端点，U 验证了新增连接的副作用。嵌入式 CLI、私有 stdio 未必有可复用端点。 |
| SSH 访问同源历史 | [隔离] W 及 U。到同一 Unix 用户，另起 App Server 不共享 A 的执行。用官方 `proxy` 转到同一服务则可见活动与等待标志。 | 同源探针只授权共享管理路径。SSH 自身的正向执行证据可以使用，弱负向结论不能覆盖本机，反向同理。 |
| SSH 独立 HOME 或复制品 | [源码] 身份相同也须检查当前两端共享和账号。见[跨路由旧验收](cross-route-authority.zh.md)和 `discovery.test.ts`。 | 独立身份独立管理，复制品证据冲突暂停受影响写入。本轮未复跑异机复制场景。 |
| 不同设备 | [推断] 连同一运行时有机会看到同一执行，分别启动进程则存在 W 的风险。 | 不按设备数投票。不在设备间转交权限。[未知] 真实异机、跨版、跨时钟和高延迟链路。 |
| Remote Control | [源码 / 未知] 这是连接到某运行时的传输。W 12 只读到 disabled、无已配对环境。状态变化不证明目标会话由该端执行。 | 现有 `supportsTaskWrites` 只允许本机和 SSH。RC 只沿用已核实的发现和读取，未证明共享、写入和重放时不升权。 |

[协议 / 源码] [指南的传输说明](https://developers.openai.com/codex/app-server/)列出 stdio、WS 和 Unix。可用 `thread/loaded/list` 找本端候选，用 `thread/read`、倒序 `thread/turns/list` 验证具体轮次。`server/diagnostics` 是实验性本端 PID 诊断，`initialize` 的 home、平台和用户代理也只描述本连接。未发现按 Thread/Turn 返回全宿主执行实例、自动附着任意 stdio 或枚举全部运行时的官方方法。PID 可重用、跨命名空间会重号。CLI [proxy](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/cli/src/app_server_proxy.rs)转接指定 Unix socket 的字节，仍需 WebSocket 握手与初始化。它不能把正在执行的任务迁到另一个实例。不要为观察启动、重启、配对或切换 daemon。

[源码 / 隔离] 本地历史有[跨进程写锁](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/rollout/src/writer_lock.rs#L45)。[原生归档](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/thread-store/src/local/archive_thread.rs#L24)也获取该锁。W 35、79、462 中另一端对运行中及已完成但仍加载的线程恢复都得到 `-32600` 和 `active writer`，W 397–399 在**空闲测试线程**从 B 归档也被拒绝。锁能拒绝业务操作，但持锁可持续到空闲，锁文件存在不能识别在途轮次。未对执行中的会话发起归档，未证明原生系统会实际归档在途任务。错误的 `canArchive` 已经违反资格边界。不能用试归档、试恢复或竞争锁当作只读探测。

<a id="daemon-observation"></a>

### 授权后复验　现有 daemon 可接入，普通握手有跨客户端副作用

**H，日用端点。** 12 月 14 日 03:37（上海时间），本机默认控制路径指向同一 Unix 用户的私有套接字。先检查目录与套接字权限，用 `SO_PEERCRED` 核对实际对端用户、PID 和 `/proc/<pid>/exe` 的摘要。它匹配 I 中独立 CLI 的 `09896056…`。官方 `codex app-server daemon version` 返回 `running`，CLI、受管程序和服务版本均为 `0.177.3`。成功探针核对 `initialize` 的 home 与版本、`server/diagnostics` 的进程号，再调用一次 `thread/loaded/list(limit=1)`，只验证返回结构，不记录 ID 和数量。没有查询账号、会话详情、轮次或账本，没有启动、重启、恢复线程或发送业务操作。PID、程序和 home 一致仍不能证明其持有某条会话，也不证明账号或写权限。

**探测影响与限制。** 早期探针有本地进程退出、握手超时和一次完成初始化后因版本解析而停止的情况。H 只保存成功样本。按官方[版本解析实现](https://github.com/openai/codex/blob/58a34cdec07973026e933ce8ee6d436df11d22b9/codex-rs/app-server-daemon/src/client.rs#L174)改为取首个斜杠后的版本。H 与 U 中客户端主动关闭后均报告 WebSocket `1006`，没有完整双向关闭确认。关闭码不能推翻关闭前的成功读回，也不能据以判断执行中断。

[源码] 进一步检查[初始化处理](https://github.com/openai/codex/blob/58a34cdec07973026e933ce8ee6d436df11d22b9/codex-rs/app-server/src/request_processors/initialize_processor.rs#L121)第 17、121–193 行及[请求头构造](https://github.com/openai/codex/blob/58a34cdec07973026e933ce8ee6d436df11d22b9/codex-rs/login/src/auth/default_client.rs#L152)发现，普通 `clientInfo.name` 会进入设置全局 originator 的逻辑，已有 originator 时该设置可被忽略，**共享 `USER_AGENT_SUFFIX` 仍会写入客户端名称和版本**。握手还涉及初始化统计和首次网关登录策略。内置的两种非发起方名称是实现细节，不能当作第三方只读角色或借用。探针发现此问题后停止接入日用端，交付的脚本增加了隔离环境限制。

[隔离] U 3–63。回环提供方直接检查收到的 HTTP User-Agent，仅记录后缀中是否包含两个测试客户端的标识。探针使用普通名称 `event-lab`，只做 H 所列握手和读取，进程退出后才发送下一轮。以下请求都由最初的执行客户端发出。

| 请求时点 | 原客户端后缀 | 探针后缀 |
|---|---|---|
| 主客户端首次请求 | 有 | 无 |
| 运行官方 `daemon version` 后 | 有 | 无 |
| 额外探针断开，同会话再发 | 无 | 有 |
| 原客户端另建会话再发 | 无 | 有 |
| 原客户端用自身身份再初始化一条连接后 | 有 | 无 |

**对日用环境的判断。** H 使用同一普通客户端身份，按源码进入上述写入分支。该进程的后续请求可能携带 `event-lab; 1`，直到其他普通客户端再次初始化或进程自然结束。没有截取真实用户的请求头，无法证明是否有真实请求受影响或后缀何时被覆盖。没有冒用原客户端身份或重启日用服务来改回。U 证明了共享元数据变化，未证明改变了模型输出、账号或任何真实任务的执行。官方版本命令在 U 上也返回 `running`，即使实验是直接启动的 Unix 服务，单个 `running` 不能证明托管方式或线程归属。

**U，同版同主机 SSH 对照。** 两种 SSH 方式都连接临时用户，都运行同一个 `0.177.3` 文件。`via-ssh` 使用 `app-server proxy` 到已有 Unix 进程 28，`independent` 用 `app-server --stdio` 另起进程 391。这些 PID 仅在隔离命名空间内有效。两次独立运行均通过复核，表中是留档的 `t8/r9`。

| 相对时点与外部证据 | 连接执行进程 | 同宿主独立进程 |
|---|---|---|
| U 86–98，提供方在 1064.60 ms 持有响应 | 有 active 广播，读回 `active/inProgress` | 无该轮广播，`notLoaded/interrupted` |
| U 99–109，提供方下发输入请求，原客户端尚未回答 | 1474.70 ms 收到 `waitingOnUserInput`，后加入者主动读也有该标志 | `notLoaded/interrupted` |
| U 110–121，原客户端回答，提供方收到下一请求并继续等待 | 标志清空，同轮仍 `inProgress` | `notLoaded/interrupted` |
| U 122–138，放行最终结果，历史出现 `task_complete` | 2075.31 ms 收到 idle，读回 `completed` | 同轮也读到 `completed` |
| U 139–164，原客户端断开，两观察者仍连接 | 配置 2 秒卸载，约 2003 ms 后收到 `notLoaded`，历史仍 `completed` | 未为此路径单独补读卸载时刻 |

U 的代理观察者收到了 5 次状态变化，未收到该轮 Turn、Item 明细或待答请求，独立进程收到 0 次状态变化。原客户端独自回答。四次新连接分别在执行、等待、已完成且仍加载、已卸载时接入，先观察 200 ms，均无目标线程旧事件。`loaded/list` 前三次有该 ID，第四次没有，凭已知 ID 仍可查到完成边界。读取未阻止本次卸载，符合[按订阅与活跃状态决定卸载](https://github.com/openai/codex/blob/58a34cdec07973026e933ce8ee6d436df11d22b9/codex-rs/app-server/src/request_processors/thread_lifecycle.rs#L67)的实现。这里测了主动连接和遗失事件后的读取，没有验证托管 daemon 自动续跑或异机链路。

**接入条件 [推断]。** 优先复用原客户端已有连接。只读方法白名单能约束观察者发出的业务调用，无法消除初始化副作用。额外接入先留在隔离实验，需有明确的非干扰握手或已初始化的授权转发能力，再核实账号、宿主、实例代次和具体轮次。重新接入先监听并缓冲，再取本端已加载候选、上次未决及断线前活跃 ID，结合缺口期目录和有预算的历史复核。只查已加载集会漏掉缺口内已完成并卸载的任务。

### 什么证据足以更新账本

| 观察 | 能证明 | 建议的准入规则 [推断] |
|---|---|---|
| `active` 与同端最新 `inProgress` 一致 | 本端有当前活动。`activeFlags` 可指等待批准、等待用户输入。状态通知本身不带 Turn ID。 | 在身份、顺序、输入和当前访问均核对后接受进行中或非终止阻塞。仅有标志先阻止危险操作，不把旧轮重新激活。 |
| `notLoaded` 或未出现在 `loaded/list` | 本端未跟踪或未加载，另一个实例可能执行，也可能已死。 | 不能证明停止、离线、归档或删除。`itemsView: notLoaded` 只表示未取条目，另属一个维度。 |
| `idle` | 本端当前无运行与等待状态。可能是空会话、完成、停止、交接或通知先后差。 | 缺少轮次或终止依据时不产生终态。已确认的空历史只适用既有历史展示规则。 |
| `interrupted` | 可能是真实中断，也可能是未完历史被重标。`completedAt` 及 error 可空，不能单字段分类。 | 对齐当前 Turn、有效历史顺序，要求执行端正向终止证据或持久边界。确认中断但缺少归因按已阻塞，确认用户停止需要额外因果链。 |
| `completed`、`failed` | 当前读到某轮的结果。所查归一化分支不会把执行中改成这两种。旧结果不排除更新一轮或历史回退。 | 确认最新轮、同一输入、稳定相邻读回、无更新相反证据。完成进待审阅，终止失败进已阻塞。对缺乏覆盖、竞争或异常读回优先验证持久边界。 |
| `systemError`、`error`、Item 结束 | 运行时错误、请求错误或局部步骤结束，存在可重试分支。 | 查 `willRetry`、当前轮和终止边界。不能从一次错误、部分输出、最终文本或单个 Item 直接授权归档。 |
| 真执行实例 `turn/completed`，或持久时间线同轮 `turnCompleted` | 强于非持有者推导的 `interrupted`。要结合 `status` 分辨完成、失败和中断。 | 正向证据仍须限定历史分支、顺序与观察代次。新旧读冲突、无法排序、相互矛盾的正向证据先隔离，禁止后到覆盖。 |

[隔离] W 342–351 是判别极限。在提供方挂起时对专用执行进程 C 发 `SIGKILL` 并等待退出。前后 S 读取的 `t20/r21` 线程、轮次、`completedAt`、时间线均相同，都是 `notLoaded / interrupted`，历史只见开始和输入。全新进程 R 启动也未重放那次开始或给出终止边界。**同一组读数兼容“仍在执行”和“进程已死”两个事实。** 进程消失只能使旧凭证失效，不能证明一次用户停止。时间阈值、票数和重试次数都不解决可区分性。托管 daemon 重启还可能走 `daemon_thread_recovery.rs` 与 `request_processors/daemon_continuation.rs`，此次强杀普通 WS 进程不涵盖该路径。

[隔离] W 99–223 让回环提供方发出真实 `request_user_input`、`exec_command` 调用。A 收到服务端请求，O 在等待中加入后收到相同请求号，A 作答或一次性批准受控 `echo`。提供方再次收到请求并暂停，A 的标志清空，之后正常放行。生产服务在两个案例中依次提交 `blocked` 非终止 v1、`in_progress` v2、`review` v3，前两步均不许搁置或归档。S、B 在等待阶段仍报中断。D 201–350 则在原生窗口分别进入两种等待并停止，未以脚本替真实用户点击批准。

[隔离 / 源码] W 224–269 还暴露两处独立差异。主动 `turn/interrupt` 后有 `turn_aborted`，A 为 `idle/interrupted`，服务投影已阻塞、可归档。测试操作者知道停止原因，当前 Codex 观察路径没有把该因果关系交给 `runtimePhase`。因此不能说已验证“用户停止归待审阅”。HTTP 500 终止后有 `error(willRetry=false)`、`systemError/failed` 和时间线失败边界，A 看板已阻塞、不可搁置或归档，B 为 `notLoaded/failed`。当前[阶段映射](../src/extensions/activity.ts)只把 idle / notLoaded 设为 terminal。[产品定义](../docs/product-principles.zh.md#3-单一生命周期状态)要求区分已证实的终止型失败与运行时异常。以上应另批补验和修复，不依赖此次降频。

### 两个能减少盲读的官方信号

1. **实验性 `thread/timeline/list` 提供持久历史的正向边界。** [源码] [分页投影](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/app-server-protocol/src/protocol/thread_history_projection.rs#L21)把 TurnStarted、TurnComplete 和有轮次 ID 的 TurnAborted 分开映射。`thread-store/src/local/thread_history.rs:398–460` 只给终态写入结束序号。[时间线查询](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/thread-store/src/local/thread_history/realtime.rs#L42)按当前谱系取 `rollout_end_ordinal`，没有走上述运行状态归一化。它与轮次列表共享底层历史，独立的是判定路径。W 68–73、95–97、243–244、266–267 与 D 9–40、179–194 证明本构建的分页模式可用，停止、失败和完成可分辨。W 中稳定能力客户端报 `-32600`，legacy 即使开启实验能力仍报 `-32601`。本地查询排除已归档历史。

   [推断] 有冲突时先查最新一条。尾部为匹配 `turnId` 和 `status` 的 `turnCompleted` 才构成该轮持久终止的正证。若尾部是 Item、实时语音、其他轮或投影在追赶，必要时限页反查、核对新头和分支。空页、无边界、读取失败都不证明仍活着或已经死亡。接口可能带正文，只在必要时读取，内存中立即裁剪。不要让 `completedAt` 成为唯一门槛。旧历史在没有可接入的执行者、没有显式终止证据时，保留可发现性并暂停依赖该事实的管理。

2. **实验性读状态 revision 是变化线索。** [源码] [同版说明](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/app-server/README.md#thread-read-state-experimental)和 `request_processors/thread_read_state.rs:14–150` 说明 `thread/list.readStates[id]` 与 `thread/read.readState` 只覆盖符合条件的持久会话，变更与可见结果、已读操作相关。当前[目录解码及单条读取](../src/extensions/desktop/connection.ts)只保留 `data/nextCursor` 和 `thread`，会丢掉这两个同包字段。

   [隔离 / 桌面] R 32–47 同秒两次完成，另一进程的完整 `data` 行深比较相同，无本地事件，首个未读轮相同，revision 从别名 `v5` 变为 `v8`。R 61–74 单独标已读也会变，随后新轮运行和无输出停止却都保持 `v12`。D 82、141–156 从 `r5` 回退到 `r2` 后 revision 仍为 `v6`。D 178–196 真实跨 CLI 结果能改变这个字段。只能在同一身份下做相等比较，不能大小排序、当作执行版本或用未变化证明无新轮。观察方不应写已读标志。`thread/realtime/list` 的位置和快照针对 Realtime 历史，不提供普通 App Server 通知游标。

## P1　通知、订阅与正式入口

### 传播矩阵

[协议] [App Server 指南](https://developers.openai.com/codex/app-server/)描述初始化、精确名称排除、开始、读历史、退订和事件。[源码 / 隔离] 下表的「广播」专指**同一运行实例内已初始化、符合能力和过滤条件的连接**。Desktop 的不同窗口收到二次转发，不代表每个窗口有独立协议订阅。D 列为双窗探针就绪后、显式释放监听及重启前，每个窗口观察到的次数。左为和现有 preload 匹配的同源同窗口消息，右为额外注册的原生 `rpc.subscribe` 通知回调。两列会重叠，不能相加。0 是这组操作下未见。

| 消息或观察入口 | 受验 App Server 的范围 | D 每窗口 消息 / 回调 | 当前增强代码与用途 |
|---|---|---|---|
| `thread/started` | 广播，O 收到，排除该方法的 W 客户端没收到 | 4 / 4 | ID 在 `params.thread.id`，现有平面 `threadId` 检查会跳过。首轮前只是容器，应定向确认目录及首条输入。 |
| `thread/status/changed` | 广播，未订阅 O 也有 active、flags、idle、notLoaded | 16 / 16 | `notice` 标脏并提示侧边扫描。可作主触发，不能给旧 Turn 直接套新状态。 |
| `thread/name/updated` | 广播 | 1 / 1 | 当前状态分派未处理。只刷新标题正文。 |
| `thread/archived`、`thread/unarchived` | 广播，归档可能涉及后代 | 各 1 / 1 | 标脏和回复失效。双目录核对意图和实际归属，另处理新发现后代。 |
| `thread/closed` | 卸载广播，W 328–331 证实 | 0 / 0，RPM 排除 | 撤销运行时加载依据，不能推断终止、删除或归档。 |
| `thread/reverted` | 广播，W 298–303 证实 | 0 / 0，D 回退成功，RPM 排除 | 现有回复失效分支在此构建不能靠它。需监听操作结果、加载变化及抽检新头，废弃被截断顺序。 |
| `turn/started`、`turn/completed` | 按 Thread 订阅。完成可为 completed、failed、interrupted | 各 5 / 5 | 都标脏，开始额外触发全刷新。应按轮次合并，完成也及时唤醒。 |
| `item/started`、`item/completed` | 通常随 Thread 明细订阅 | 8 / 8、0 / 8 | 原生发送观察可关联输入，完成还在 `boardNotification` 中。不要把每个条目或流式 delta 放大为全量读取。 |
| `item/commandExecution/requestApproval`、`item/tool/requestUserInput` | **服务端请求**，按订阅、能力和审批策略路由，非普通广播 | 两种等待均读到标志，窗口 `mcp-request` 未见。未注册原生请求处理器 | 通过 activeFlags 和当前轮确认等待。由官方 UI 作答，观察不接管、不伪造响应。 |
| 文件变更和权限审批、MCP elicitation | `item/fileChange/requestApproval`、`item/permissions/requestApproval`、`mcpServer/elicitation/request` 是请求，受客户能力约束 | 未逐种触发 | 类型和请求路由可见，不能把所有交互等同于某种 flag。 |
| `serverRequest/resolved`、恢复 | W 中 A 和恢复加入的 O 收到 resolved。标志清空时有状态广播 | 2 / 2，来自停止等待 | 解决一项请求还可能有其他等待，核对当前 flags、同轮和后继事件。未发现通用的独立 `turn/resumed`。 |
| `error`、异常和重试 | 本次执行错误随订阅发送，`systemError` 状态广播，终止另有 Turn 通知 | 1 / 1 | 单独记录可重试和最终失败。请求级拒绝、传输断开、线程失败分别处理。 |
| `thread/readState/changed` | 显式实验能力下同实例广播，包含未打开的符合条件的线程 | 3 / 3 | 当前未用。只提示该 ID 可能有新结果。默认生成的通知联合类型含该名字，但 `common.rs:2124` 标为实验性，W 普通客户端未收到。 |
| `fs/changed` | 仅注册该 watch 的连接。W 394–396 子目录内部写 0、直接子文件写 1 | 16 / 16，含其他监听。特定 `lab-watch` 两窗各 1 / 1 | 官方上游连接可在多个窗口分发。必须校验 watchId、路径、代次与归属。变更只触发账本头部核对。 |
| 项目、分区、删除、设置 | 该标签有 `project/changed`、`thread/project/updated`、`thread/section/changed`、`thread/deleted`、`thread/settings/updated` 等，按方法和能力核对 | 设置消息 2 次，未纳入回调过滤。其他未逐项触发 | 项目当前触发刷新，设置用于 TODO。可把项目、分区、删除作为各自目录失效信号。 |
| 原生连接变化 | `codex-app-server-connection-changed` 属于 Desktop 适配层，另有 `remoteControl/status/changed` 及线程环境通知 | 换代段两窗均有本机 error、connecting、connected。原生状态和断开回调另见下文 | 触发 client 身份复查和换代，不以单个 connected 放行。线程环境的连接不代表整个宿主就绪。 |

[源码] 广播发送参见 `app-server/src/request_processors/thread_processor.rs:775–937,1858,6209`、[状态管理](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/app-server/src/thread_status.rs#L225)及 `thread_lifecycle.rs:977–981`。明细使用[订阅连接集合](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/app-server/src/request_processors/thread_lifecycle.rs#L588)、`thread_state.rs:696,855,938–985` 和 `outgoing_message.rs:274–289,535–611,999–1068`。普通线程的结论不外推到所有派生线程、产品内服务、实验流或托管审批。

### 什么操作建立订阅

| 操作 | 结果与副作用 |
|---|---|
| 初始化或新连接 | 能收到本实例的部分广播。没有普通 Thread 全量明细订阅。W 437 与 U 的新连接未收到已经发生的开始事件。普通 `initialize` 会写进程共享的[客户端元数据](#daemon-observation)。 |
| `thread/start`、`thread/fork` | 创建并附着创建连接。W 393 fork 后退订结果为 `unsubscribed`。新建尚无输入时，另一连接立即恢复在本次报 `-32600`，不能把创建回执当成首轮已持久化。 |
| `thread/list`、`thread/loaded/list`、`thread/read`、`thread/turns/list` | 只列举或读取。O 连续进行这些读取并查分页时间线，`thread/unsubscribe` 返回 `notSubscribed`，未收到该轮明细。`includeTurns:true` 是重历史读取，不能用来附着。 |
| `turn/start` | W 388 未订阅的 O 在同实例已加载线程发起下一轮，A 收到明细，O 未见该轮 Turn 通知，退订仍为 `notSubscribed`。能发起不表示一定订阅。 |
| `thread/resume` | 热恢复加入同实例运行线程，冷恢复加载历史、取得运行资源并建立订阅。`excludeTurns:true` 只减小返回体。W 315–332 从未加载到已加载 idle，再退订和卸载。W 126、189 补发未决请求，`requestId` 仍为 0、1。 |
| `thread/unsubscribe`、连接离开 | 移除当前连接的订阅，可能影响同一上游连接的其他界面。最后订阅离开且持续不活动才卸载。指南默认 60 秒，本实验专门设为 2 秒。严禁代原生窗口退订。 |

[源码 / 推断] 未发现公开的 `thread/subscribe` 或全宿主通配流。对已有会话，最轻的途径是在原生已连端**旁听已分发的消息和缓存变化**，需要时读取目标，不保证补齐未被上游订阅的 Turn/Item。`thread/resume` 还能带模型、审批、环境与权限覆盖，热恢复会回放部分请求、发目标快照并给排队输入启动机会，见[同版热恢复尾部](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/app-server/src/request_processors/thread_lifecycle.rs#L1337)。额外订阅会改变无订阅计时和持锁周期。无证据表明每次恢复都会发起推理，但已有足够反例排除批量旁观恢复。

### 到达 Enhancer 的实际路径

[桌面 / 源码] [官方窗口监督与注入](../src/installer/official/board.ts)通过 CDP 给每个目标安装 [IPC 适配](../src/ui/entry/official/inject.ts)和[窗口运行时](../src/runtime/preload.ts)。CDP 只在这里承担接入与桥接。正式窗口的请求经 [windowRpc](../src/runtime/window-rpc.ts) 获取 `iDH4.lv().scope`、`PhR6.D`、`l00C.VN` 与 `Dgwo.V(scope,host).sendRequest`，发送前后核对 client。RPC 回执、通知、窗口快照是三条独立路径。

```mermaid
flowchart LR
    A[执行实例] -->|经能力和方法过滤| B[Desktop 原生连接与 manager]
    B -->|同源窗口 message| C[现有 preload.receive]
    B -->|rpc.subscribe 通知| D[隔离实测的附加观察]
    B -->|host.threadStatuses| D
    B -->|scope.watch / onRpcBroken| D
    C --> E[notice 与少量即时 refresh]
    E --> F[BoardService 快照]
    F --> G[侧栏与看板]
    H[另一独立实例] -->|持久写入| I[宿主历史与目录]
    I -. 定向读回 .-> B
```

- **正式入口已有的能力。** `preload.ts:97–181` 监听同窗口同源 `message`，兼容实际 Electron IPC。正式注入 shim 只登记 relay 和两条云端通道，`codex_desktop:message-for-view` 测试分发为 false。D 的 `post:mcp-notification` 是符合现有接收条件的独立旁听，不等于每条都被看板消费。`notifyBoard` 对 Thread ID 形状和方法还有第二层选择。`turn/started` 立即刷新，`turn/completed`、状态变更等主要只标脏。`fs/changed` 只有匹配当前账本 watchId 和文件条件才刷新。原生发送另经 [native-send.ts](../src/runtime/board/native-send.ts) 关联请求、输入、回执或超时。
- **可复用的附加入口。** D 在两个窗口都确认 `Dgwo.V(...) === ready.client.rpc`。`rpc.subscribe({type:"notification", key:{hostId}, methods, listener})` 能看到本次窗口消息未见的 Item 完成。`type:"host", field:"threadStatuses"` 提供 `conversationId`、`lastTurnId`、`lastTurnStatus`、`threadRuntimeStatus`、`resumeState` 等。`scope.watch` 能观察客户端更换。窗口 2 释放订阅句柄和 pending 句柄后，后续改名只在其窗口消息出现。无需对存量线程发 `resume`。这是锁定构建的内部接口，下一构建必须重新核对。没有证明该缓存枚举全部历史或其他进程。
- **不能把缓存直接当作一致状态。** D 40–81，两窗在 `elapsed=11393` 看到 `idle / inProgress`，11395 才为 `idle / completed`。D 141–156 回退时，缓存一度保留旧 `r5`，实际读回已回到 `r2`。不能因一次缓存字段错位就写终态或发布恢复区。
- **静态过滤能解释一部分缺失。** I 中 `app.asar` 的 `.vite/build/app-server-host.js` 模块 40994 位于字符偏移 760711，765573 附近 `thread/closed` 与 `thread/reverted` 均为 false，766311 构造排除表，1251015 处引用，1373100 处交给初始化并另排除 `turn/diff/updated`。`item/completed` 为 true，说明还须检查下游分发。仅凭这张表不能承诺抵达窗口。`webview.asar` 的 897228、448563 分块位置和摘要见 I。
- **断线与换代。** D 410–432 在测试线程均不活跃后终止隔离桌面子进程。窗口 1 的旧对象出现 replaced 和两次订阅断开回调，local 消息经历 error、connecting、connected 和重复 connected，内部状态其间还有 loading、disconnected，最后才 ready。另一路由也发了 disconnected。应按 host 和 client 分开，立即取消旧资格，等本端重建后再采信。未验证杀进程等于普通关窗。

[协议 / 源码] 普通传输有连接内的帧先后、请求关联号和部分同线程请求串行化。`ServerNotificationEnvelope` 的 `emittedAtMs` 是分发前时间，兼容旧版可缺失，同一毫秒可以有多条。[发送代码](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/app-server/src/outgoing_message.rs#L1197)没有为每个 Thread 提供通用的持久递增通知版本。未发现跨连接全序、恰好一次或任意断线历史重放保证。W 413–461 中观察客户端 Y、发起客户端 X 先后离开，服务仍在。超过实验卸载等待后 O 仍读到运行，Z 新连未见旧开始，热恢复后该时点仅额外见目标快照。提供方总计等待约 65.7 秒，SSH 仍报中断，Z 放行后收到完成。不能把 WebSocket 客户端断开等同于进程退出。

[源码] Remote Control 有不同的传输补偿。[websocket.rs:95–229,998–1019,1074–1125](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/app-server-transport/src/transport/remote_control/websocket.rs#L95)按 client、stream 分配序号，有 ACK、有界未确认缓冲与重连重发，分块还有重复处理。`client_tracker.rs:141–255` 区分初始化和连接替换。不能把这层机制外推到新的普通连接、进程重启、未订阅明细，或断言 Enhancer 消费了对应序号。`fs_watch.rs:27,76–143` 是连接级、非递归、200 ms 合并，初始化还有降级为空观察器的分支。监视 `sessions/` 无法保证捕捉日期子目录内的写入。文件事件适合缩小变化范围，不能证明一次终止。

## P2　为什么会重读和闪动

### 两个扫描队列都没有成功退出条件

[源码] [服务](../src/extensions/service.ts)的 `observationSince` 在 590 行初始化，受验文件没有滚动更新。`observeHost` 只考虑本轮活动目录中允许写入的项。当前连接标脏、已到期的重试、active 可以越过前 12 条限制，未到期的同证据失败先跳过。旧模式离开搁置还有独立条件。前 12 条按本次进入实时及历史队列的累计位置计算，满足 `updatedAt >= observationSince - 3`，或宿主模式 idle 尚无本代历史读，就进实时队列。它比较的是服务启动时间，运行一小时不会自动变冷。

已确认记录也走 `readObservedTurn` 先取 1 条 summary。`current.execution` 已存在时再走 `inspectLifecycle` 的 **read → turns/list → read**，比较两次线程状态导出的证据，按需向后翻到旧轮。有旧执行时每页 16 轮，无旧执行时 1 轮。正常一页共 4 次，多页更多。`initialTurnCheck` 对历史队列中尚无 execution 的正常完成可只读一次，用于输入和历史展示。记录 `version` 已生成并不表示已有 `execution`。本轮内容未变会跳过提交，读取成本已产生。

其余条目按旧 `sequence` 优先轮转，成功同样回到候选。[默认设置](../src/extensions/settings.ts)为每宿主每轮 20 个历史预算单位，共享 3000 ms 截止时间。实时和版本核对最多 4 个并发工作者，历史串行。历史一个单位可以引发多次 RPC，超时参数传给子读，截止时间不强行终止已发请求。实时队列没有 20 条上限。打开回复排序后，存在历史候选时预留四分之一给历史，本轮排序读逐请求消耗共用额度。**只改三秒判断还会留下一轮轮的成功历史复读。**

[夹具] P 1–6。先预热到全部归列，再把服务所见 `Date.now()` 前移一小时，真实 `performance.now()` 不变，串行调用 6 次 `refresh()`，未等待 6 个自然周期。对每次最终卡片版本做相等断言。目录按相同顺序返回，无侧边子线程、无失败、不开回复排序。SSH 的目录和轮次是合成数据，不能用本表推断网络时延。

| 会话与初始条件 | 6 次 `thread/read + thread/turns/list` | 原因 |
|---|---:|---|
| 本机 1 条近期完成 | 24 | 每次 4 次，同一输入同一版本 |
| SSH 31 条都近期 | 402 | 每次 12 × 4 + 19 × 1 |
| SSH 31 条都早一小时 | 264 | 初次 idle 前 12 条曾深入核对，之后按序轮转 20 个名额，每次 56、41、35，重复两组 |
| SSH 1 条近期、30 条早一小时 | **276** | 每次 57、54、27，再重复一组。100 次 read、176 次 turns/list。复现数值，无法据此唯一还原前期夹具。 |
| SSH 100、本机 300 条都近期 | 各 408 | 每次 12 × 4 + 20。300 条活动目录从每轮 1 页升至 3 页，扫描轮次封顶不表示候选等待时间不增长。 |

### 临时结果在哪一步泄露

[夹具] P 7–11，2 条本机、31 条 SSH，先完整刷新三次。仅延迟返回，连接、账号、输入、轮次和版本均未改变。`service.subscribe` 收到和 `desktopSnapshot()` 读到相同变化，没有请求报错。证实可见快照发生回退，未逐帧测量真实 GUI 绘制，也没有复刻最初的 3 个既有异常。

```mermaid
sequenceDiagram
    participant L as 本机扫描
    participant S as SSH 扫描
    participant R as 当前服务状态
    participant V as 订阅者和窗口快照
    R->>V: 33 正常、0 恢复
    S->>R: 活动目录已换入，写入 SSH 宿主账本待核对
    Note over S: 暂缓归档目录返回
    L->>R: 本机侧边扫描完成，发布全局快照
    R->>V: 2 正常、31 恢复
    S->>R: 核对账本后清除主机错误，4 个工作者写入未验证阶段
    Note over S: 暂缓 inspectLifecycle 的 read
    S->>R: SSH 侧边扫描先完成，发布全局快照
    R->>V: 29 正常、4 恢复
    S->>R: 同轮复核通过，刷新结束
    R->>V: 33 正常、0 恢复
```

[源码] `refreshBoardHosts:992–1005` 先并行刷新各宿主，全部返回后才 `finishSshTasks`。`refreshHost:1324–1368` 在核对完细节前把 next 放入共享 Map，SSH 设置 `taskError`。`refreshTasks:1247–1274` 把版本检查中的 `unverified` 暴露给当前宿主。`finishHostTasks:1370–1385` 让 `sideChats.refresh` 和 `observeHost` 并行。`readObservedTurn:1807–1852` 在二次核对前把原成功值替换为 `phaseUncertain`。`rechecking` 只让部分操作等待，没有隔离 `snapshot`。此时[侧边扫描完成、失效定时器和通知](../src/extensions/side-chat.ts)、其他宿主首次确认、账本提交都可以发布，另有 UI 自己的定时读取。`activeRecoveryReason:2355` 和 `snapshot:2147` 按当时共享值立即移卡。减少发布次数可以缩短暴露机会，仍须把读者和核对中的工作区分离。

### 后台读取逐项处置

下表基于 [preload](../src/runtime/preload.ts)、[连接层](../src/extensions/desktop/connection.ts)、[服务](../src/extensions/service.ts)、[宿主存储](../src/extensions/session-authority/task-store.ts)。每刷新指完整 `board.refresh()` 调用，默认每个活动窗口运行时 4 秒一次，重叠调用复用 `runtime.refreshing`，事件与操作可额外触发。频率按触发路径描述，不把所有窗口简单相乘。

| 读取和定位 | 现状、成本及复用缺口 | 全删的反例 | 建议 [推断] |
|---|---|---|---|
| 账号、设置、宿主发现，`service:949–1005` | 每刷新读 context、settings，发现 ready 原生 client。账号换代才加载本地记录、安装账本等。多处异步返回重验访问。 | 同 ID 切账号或新 SSH 路由永远不出现。 | 初始、账号和设置变化、连接事件、文档恢复时发现。无可靠变化源时低频比对。写前访问复验保留。 |
| 连接核对，`connection:430–515,758–807` | 原生发现超时 2.5 秒，按对象和 epoch 处理。旧通道无目录且无本机时才 `loaded/list limit=1` 探活。默认原生请求超时 15 秒。 | 同 hostId 换 client，旧回执污染新访问。 | 用 ready 状态、`scope.watch`、断开回调触发，保留发送前后核验及缺口探活。官方窗口监督 `board.ts:334–369` 每秒找 CDP 目标，职责独立。 |
| 活动目录，`service:1276–1344` | 每宿主每刷新全页 `thread/list`，按更新时间倒序、默认 100 条、最多 100 页，`useStateDbOnly`、三类互动来源、全 provider。 | 未打开的 CLI 历史、跨实例新建或重排被漏掉。 | 保留初始全范围和换代补偿。平时合并变化 ID，支持时每批至多 100 个 `includedThreadIds`。加近期重叠页和低频完整覆盖，空页、上限、游标重排不可代替删除证明。 |
| 归档目录，`1404–1426,3451` | 每刷新另扫 archived，核对未决归档与恢复，保留已读过但本次失败的区别。 | 别端归档、后代一起归档、丢回执或别端恢复后仍显示旧位置。 | 变更、打开归档、未决、重连时查活动及归档两端，未覆盖来源低频巡检。归档正文按需。 |
| 宿主账本头、身份、版本，`1160–1274` | 每刷新 `heads` 列目录和读 identity，未变且已确认的同版本记录可复用。变化、未验证或换目标才读具体文件。目标和 watch 按代次、scope 缓存。 | 另一窗口的决定、坏版本、认领与结清丢失。 | `fs/changed` 按文件合并、检查版本和认领，监听失败或溢出补列头。保留周期性轻量身份核对、写前版本和 CAS。 |
| SSH 与 RC 配对，`1020–1058,1228–1239` | 同标识 SSH 在刷新中 `sharesLedger`，会写、读、删除随机探针并核对两端身份。RC 从已验证端读同源证明。 | 复制的 HOME 误合并或换代后沿用旧权。 | 证明绑定双方代次、权限、scope、store，变更重验。不能证明目录持续同源时保留抽检与写前挑战。不要把探针改为执行归属凭据。 |
| 轮次摘要，`1555–1719,1807` | 实时、历史和脏项都先取 summary。成功后没有退出队列，旧历史每页可能重建完整 rollout。 | 输入更改、未读历史以及错过的新轮无法发现。 | 删除已证实条目的无条件重复首读。初始化与变化读取共享一个核对事务。只对覆盖缺口轮转查头，不能只比 `updatedAt`。 |
| 执行确认、跨轮顺序，`1776–1805,2440–2485` | 双读包围轮次分页，已有 execution 即复查。重复只能减少同实例竞态，无法识别错实例。 | 只信通知会把迟到结束覆盖到新轮，或把旧输入当当前输入。 | 事件合并后在可信端读当前轮和输入，必要时翻至已知锚点、验证终止边界。复用核对事务内已满足顺序的读。危险操作仍即时重验。 |
| 项目与日志，`1428–1507` | 每刷新另取 `project/list`，每页 100。启用管理时核对项目日志、别名和注册表。 | 远端迁移、改根目录导致错误绑定。 | 用项目与线程归属变化、面板打开和操作回执刷新，未覆盖时低频对账。保留写入时的根和归属验证。 |
| 侧边会话，[观察器](../src/extensions/side-chat.ts)、[扫描器](../src/extensions/side-chat-scan.ts) | 每刷新查原生关系和 `loaded/list`，读取非根 ID 和必要父链，扫描内去重，并发 4，扫描 6 秒、单读最多 3 秒，身份预算 100 ms。通知合并 150 ms，12 秒新鲜度。 | 看不到只加载的子会话或错误沿用已结束的等待。 | 用已加载集和关系变化增量核对，失效只更新该侧边事实。若改频率需同步调整 12 秒过期与补查，不能无限沿用。 |
| 回复时间，[排序](../src/extensions/reply-sort.ts)、[读取](../src/extensions/reply-time.ts) | 仅开关开启且有 45 秒范围租约时读。成功 10 秒维护，失败 3.5 秒后可重试，每项每轮至多 3 次、维护合计至多 3 次。跨页再核对头部。 | 回退或新最终回复后排序不更新。 | 在可见范围按完成、回退、归档和头变更失效，复用合格 summary。保留跨页一致性与未覆盖时低频校验。 |
| TODO、优先级、目录缓存，`982–990` | `todos.refresh(...,true)` 即使原生 TODO 不可用也为优先级读记录。优先级按版本复用值。结束时维护恢复缓存。 | 跨窗口优先级、首发认领与丢回执无法收敛。 | 单列变化和未决工作，避免每个执行事件都扫三类账本。任务 watch 不证明覆盖其他目录。 |
| 快照与视图，[控制器](../src/ui/controller.ts) `391–428,676–716` | 可见看板另有 4 秒 load 及 nativeRevision 触发。内嵌 `/api/sessions` 经 [withCloudBoard](../src/runtime/board/authority/cloud-board.ts) 走 `desktopSnapshot`，已初始化时核对访问并读投影。公开 relay 直达 `board.request` 则会刷新。 | 无推送客户端、错过原生变化或重新展开仍停在旧画面。 | 窗口使用提交后的快照版本订阅，首次、重连、重开或版本跳跃重取。独立客户端按能力保留补拉。不能把两个 4 秒计时器算成必然双倍全扫描。 |
| 失败、主动刷新与未决请求，`1203–1226,1542–1553,1747–1757,4428–4444` | 任务文件同坏版本延后 30 秒。轮次首次失败可在下一刷新重试，再次失败延后 30 秒，绑定账号访问、本代状态、更新时间与版本。新事件、新版本、换代或主动刷新可越过相应等待。 | 失败后永久卡住，或丢回执后盲目重复业务写入。 | 以失败项和未决操作为单位调度到期重试，成功撤销定时器。重核丢失的回执，禁止自动重放业务动作。 |

[源码] 收起抽屉只暂停对应视图轮询。`preload.ts:175–181` 同一个定时器还驱动 Chat / Work 的 `observeInBackground("timer")`，`cloud-board.ts:136,1353` 有 30 秒、离线、未决等独立条件。拆分调度时保留这些职责，不额外枚举云端历史。原生侧栏、浮窗、草稿、焦点与 Agent 生命周期均不因同步层更新而重挂。

## 实验 C　同一负载的同步策略对照

[隔离 / 夹具] 在两个互相隔离的命名空间中各跑一遍相同脚本。主连接分别为本机 stdio 和回环 SSH stdio。一次运行内各策略使用同一个官方执行过程和同一批输入，并发取样，互有排队影响。只有生产服务提交临时账本。每次预置一条已确认会话，测 24.5 秒空闲、约 18 秒在途含真实等待、约 2.3 秒事件缺口与补偿、约 25.5 秒独立进程任务。具体阶段界限在 C `phase` 和 `cost` 中。

| 方案 | 实现及比较限制 |
|---|---|
| `board` 当前服务 | 生产 `refresh` 每 4 秒，复现 preload 相关的标脏、Turn 开始和命中 watch 刷新。接收测试 App Server 原始通知，未模拟 RPM 对某些 Item 的过滤。实际包含目录、项目、侧边、读写宿主账本。无浏览器绘制。 |
| `events` 纯事件 | 从相同已确认种子开始，按收到的 Turn 和 active flags 投影，不读、不写。只按上次轮次解释状态广播的朴素实现，用于检验丢失及乱序风险。 |
| `hybrid` 主连接混合 | 65 ms 合并窗口，目标 `read → 最新 summary → 必要时 timeline 尾 → read`。每 12 秒各查一页活动、归档目录，比较活动 ID、时间、状态、读状态 revision 并重查未决项。恢复时强制重扫。脚本断言只有一页，未实现归档合并、多页、提交或交互。参数只用于试验。 |
| `linked` 额外观察已知执行端 | 只对外部任务增加一条已知 B 的本机 WS 连接，不 `resume`。用状态广播触发同一套目标核对。两组中的附加连接都是本机回环。未处理生产端点发现、授权、路由合并。下表只记这条连接的增量，不能当成完整第四套服务。 |

### 延迟、漏报与错误归列

单位毫秒，每格为本机 / 回环 SSH。起点为合成用户动作、允许提供方发出工具调用、回答请求、放行最终响应或恢复信号的时刻。终点为该策略第一次产生**相同会话、轮次和预期状态**的记录。下一刺激前未命中记为「缺」。比较包含处理、排队和轮询相位，非网络单程、模型生成耗时或屏幕延迟。每类每路一次，不能作为分位数或服务承诺。

| 刺激与预期 | 当前服务 | 纯事件 | 主连接混合 | 额外执行端 |
|---|---:|---:|---:|---:|
| 发送 → 进行中 | 38.51 / 41.18 | 9.91 / 10.22 | 81.22 / 77.80 | — |
| 要求输入 → 已阻塞 | 3110.90 / 3112.99 | 6.39 / 5.22 | 78.08 / 72.87 | — |
| 回答 → 进行中 | 2639.37 / 2635.56 | 0.90 / 0.55 | 72.91 / 68.66 | — |
| 放行 → 待审阅 | 2209.57 / 2210.48 | 12.93 / 8.94 | 86.88 / 80.04 | — |
| 缺失整轮后重核 → 新轮待审阅 | 33.63 / 35.56 | 缺 / 缺 | 75.29 / 72.28 | — |
| B 发起 → 进行中 | 缺 / 缺 | 缺 / 缺 | 缺 / 缺 | 77.03 / 75.80 |
| B 放行 → 待审阅 | 缺 / 缺 | 缺 / 缺 | 2766.10 / 2775.59 | 82.07 / 79.30 |

每路当前服务命中 5/7，纯事件 4/7，主连接混合 6/7，附加观察端命中外部 2/2。**混合方案没有替未知实例推断进行中。** 只看到 B 的未完历史时它显示恢复，后来发现明确结束才归列。当前服务每路有 1 次把 B 的运行归成终止阻塞且可归档，放行后仍在恢复。纯事件每路在新轮开始时先误把已完成旧轮标为进行中 1 次，随后同批 Turn 事件纠正，原因为状态先到且没有轮次 ID。可合并等待轮次或保持未知，不能以此声称所有纯事件实现都必然错绑。其无法发现丢失整轮和别的进程是更强的反例。

C 空闲期各策略记录的无依据回退均为 0。生产服务在有真实变化的发送和结束阶段每路各发布一次短暂恢复，不能计作静止回退。P 在固定事实和人为屏障下，31 个原已归列 ID 一次被移出，随后 4 个仍在恢复，最终全部回归。P 没有把候选机制接入真实 UI，不能声称闪动已修复。C 的缺口通过屏蔽同一连接一整轮事件、恢复时显式唤醒实现，保留定时器，未包含真实重建连接的耗时。真实退出、重新附着与换代证据在 W、D。

### 请求与体量

每格为 **全部 App Server RPC 数（其中执行证据读取数）**。执行证据只计 `thread/read`、`thread/turns/list`、`thread/timeline/list`。排除初始化、种子、实验业务命令和独立真值采样。包括当前服务的文件及发布请求，不计模拟的 sidebar 方法、客户端渲染或 IPC。纯事件在各阶段均为 0，仍有消费通知的成本。

| 阶段 | 当前本机 | 当前 SSH | 混合本机 | 混合 SSH | 附加 WS 本机 / SSH 组 |
|---|---:|---:|---:|---:|---:|
| 空闲 | 72（24） | 72（24） | 4（0） | 4（0） | — |
| 发送至完成 | 155（40） | 136（36） | 15（13） | 15（13） | — |
| 缺口与恢复 | 43（12） | 43（12） | 6（4） | 6（4） | — |
| 另一进程 | 114（52） | 114（52） | 12（8） | 12（8） | 7（7） / 7（7） |

[实测口径] 单条稳定空闲的生产服务每轮各一次活动、归档、项目、已加载目录，另有 3 次 `fs/readDirectory`、1 次 `fs/readFile`、2 次 Thread 读、2 次轮次页读。C 每路 24 次执行读取的响应 `result` 重编码共 24,360 字节，按每次耗时中位值约 1.12 / 0.95 ms。活跃期当前为 45,268 / 41,210 字节，混合均为 13,060 字节，分别对应中位值约 1.21 / 0.72 ms 和 2.37 / 1.02 ms。这里没有统计协议包头、加密、通知、完整 RPC 请求量的字节或服务端计算。回环 SSH 数字不支持外推真实 WAN，轮次少也不等于单次更快。当前活跃期有 10 / 9 轮目录调用，含 5 / 4 次发布命令，未把次数差异归因于 SSH。

[判断] 真实收益最有把握的是消除空闲轮次读取和缩短等待、恢复、完成阶段的响应。当前发送本来就有即时触发，额外合并会使这一项变慢。总 RPC 数不能当作等功能节省比例。P 证明了现行实现的规模曲线，混合原型只实测了主会话加外部会话。大规模混合方案、真实多窗口总 CPU、内存、异机吞吐和 UI 帧率均未测。

## 推荐架构与时序 [推断]

### 先验证观察资格，再作条件提交

```mermaid
flowchart TD
    W[官方窗口、已验证原生连接] --> E[状态广播、已订阅明细、缓存和连接变化]
    H[初始化、重连、未决操作、低频覆盖检查] --> Q
    E --> Q[按访问、连接代次、线程合并变化]
    F[账本 watch 与版本头] --> Q
    Q --> R[按需读取目录、最新轮、顺序与持久终止边界]
    R --> V{本代、同源、证据足够且无更新冲突}
    V -->|是| A[在宿主最新版本上合并人工意图和执行事实]
    V -->|否| X[丢弃旧回执或隔离受影响会话，调度补验]
    A -->|成功或相同| P[按会话提交不可变展示快照]
    A -->|版本变化| R
    X --> P
    P --> U[侧栏、看板、公开读取]
    U -->|用户发起操作| G[另取当前访问、版本、输入和操作所需证据]
    G -->|合格| N[原生操作或宿主条件写入，再按回执核对]
    N --> Q
```

1. **建立覆盖范围。** 按文档和账号访问注册一次观察，优先用已有窗口接收链。能可靠绑定时使用原生消息回调、`threadStatuses` 和 `scope.watch` 补充，避免重复注册。先接收事件并缓冲，再读取身份、版本、活动及所需归档目录、未决操作与每个需恢复会话的当前事实。读完重放期间的脏 ID，未完成一页不证明缺失。按会话发布，不让单个坏记录阻塞整台主机。
2. **把变化当作核对线索。** 同一账号访问、权威身份、Thread 下每条连接保留独立观察。登记来源、host、连接对象与代次、局部递增的失效序号、Turn 锚点、输入键、账本版本。相同通知可合并，`waiting → running → waiting` 必须能再次出现，不能永久按阶段键去重。异步读开始时捕获序号，若期间又有变化，旧结果不得清空新脏位或恢复写资格，结束后再核对一次。不要把窗口接收时间或 `emittedAtMs` 当成全局因果序号。
3. **解决来源竞争。** 同一受管记录先收拢各条当前有效路由的观察，再统一裁定。已加载且同轮 active 的正证优先于未知端的伪中断。匹配同轮持久终止、已验证最新头和无冲突的执行端读回可接受。若活跃正证和终止正证仍同时存在，立即冻结相关资格并重读两端，不让某一读者先写一个不可逆终态。新轮需能沿当前历史找到原锚点。回退截断锚点、同 ID 复制品、同版本异内容均走单独恢复。
4. **保留现有主机账本，改变写入契约。** [当前阶段规则](../src/extensions/lifecycle.ts) `canUseHostPhase` 允许非终态晋升终态，又拒绝同轮终态变回非终态或不同键终态。[提交](../src/extensions/service.ts) `2699–2739` 会把已合并 SSH 的观察同步到本机记录。[存储](../src/extensions/session-authority/task-store.ts) 核对身份、前版与候选记录，无法自己识别读数是归一化结果。建议把“观察事实、准入裁定、管理决定”分开表达，在存储边界也校验来源类型、同轮证据、前版和顺序。长期只保留最小的脱敏证据种类、轮次和历史定位，以及人工决定所依据的边界。运行时 client、freshness、当前写授权只在本次访问有效。
5. **纠正错误终态要有独立入口。** 对旧记录缺少来源的中断，标记待补验，不批量回写。只有可证同一身份、同一轮且旧结论来自弱读，新增强证据否定旧值，最新版本与人工决定基线仍一致，才可通过专门的条件提交追加更正，保留原版本和理由。旧数据无法证明误判来源、已有人为决定、原生归档未决或历史截断时，隔离并要求明确处理。禁止放开通用的同轮终态回退，禁止自动反归档。混用旧写端可再次污染记录，需先完成所有可写入口的兼容或隔离。

### 刷新与写入分离

```mermaid
sequenceDiagram
    participant E as 原生事件或定时补验
    participant Q as 当前会话核对任务
    participant L as 宿主账本及官方执行端
    participant U as 已提交视图
    E->>Q: 捕获访问、连接代次、版本和变化序号
    Q->>L: 请求必要的证据
    U->>U: 无新反证时沿用上次确认，内部检查不发布
    alt 此时收到更新的开始、等待或身份变化
        E->>Q: 递增序号，撤销受影响操作资格
        L-->>Q: 旧请求返回
        Q->>Q: 丢弃过期结果，合并后再查
    else 同代有效且证据充分
        L-->>Q: 当前事实与版本
        Q->>L: 仅发生可采信变化时条件提交
        Q->>U: 一次发布新结果或保持版本不变
    else 真实冲突、失败或确认离线
        Q->>U: 单条恢复或隐藏离线客户端
    end
    U->>Q: 用户请求归档、编辑或发送
    Q->>L: 重新核实该操作的当前资格与未决结果
    L-->>Q: 匹配才提交，冲突或不明确时禁止盲重发
```

| 条件 | 展示策略 | 操作与恢复 |
|---|---|---|
| 同访问、同账本、同代、已核实输入和顺序，无反证，后台例行检查未结束 | 沿用上次确认投影，待核对字段留在任务内。不能因其他宿主发布而移卡。 | 例行检查不授予新资格。点击操作时按需等待或合并本次有效核对，仍要即时检查。 |
| 可信的新执行、等待或新输入 | 先撤销过时的归档、搁置等资格。能确认新阶段便直接切换，不能确认时只让该条恢复。 | 取最新 summary 和 flags，必要时查历史顺序和所有有效候选端。人工搁置只被可证明的新阶段接管。 |
| 已经证实某轮结束，后续无失效线索 | 历史事实可复用。最新性仅在已核实的覆盖范围内有效。 | 收到变更、版本跳跃、分支回退、连接缺口、访问变化或到达未覆盖巡检期限时重查。期限是调度信号，不是终止证据。 |
| 通知缺失、索引未追上、端间冲突、单条读取失败或未知结果 | 确实无法核实时移入恢复，保留最后确认状态及时间。不能用固定宽限期掩盖真实失效。 | 只停相关操作，短期重试后退避，允许主动重试。恢复前核对原生事实、权威记录和未决操作。 |
| 客户端离线、账号或文档退役 | 离线只示客户端，隐藏其全部会话。退役解绑、取消旧等待，不展示旧缓存或跨身份草稿。 | 重连先重建监听及当前范围，逐条通过后归列。跨启动不沿用执行资格。 |

归档要维持 `service.ts:3313–3417` 的认领、连接、账号、条件版本、新输入、轮次 ID、状态双查及目录在场校验，并增加终止证据准入。实时检查与原生归档仍非原子事务。发送、编辑、恢复自动管理分别遵守 `nativeSendTarget`、`resolveEdit`、`applySessionIntent` 的约束。发现回执丢失先核对，不把成功的展示缓存变成操作通行证。

## 上线前的取舍与验收次序

**可以直接按现有产品约束推进的部分**，建议分开提交和验证。

1. 先堵住误写。给模拟 `notLoaded/interrupted`、真实终止、明确停止、`systemError/failed`、同轮阶段往返和同秒变更建立生产回归。W、D、R 的执行中不得出现终态写入、可搁置或可归档。已证实的无时间戳终止仍按产品状态处理。建议先让新判定只记录分歧，再开启写入。任何旧写端仍可提交弱证据时不得宣告闭环。
2. 隔离核对任务与已发布快照。按 P 重放两道屏障，要求 33 条稳定会话中无一无故退回，单条人为故障只隔离该条。另测离线立即隐藏、错误账号回执失效、编辑中重核、丢回执、抽屉收起、浮窗还焦与窗口替换。不得以延长旧数据展示来掩盖真实冲突。
3. 接入已有消息，开启合并和按需补读。受验构建可试用内部订阅及时间线，缺能力时降级到安全读取。撤销已经确认条目的固定 4 秒轮次复读。为补偿设置独立队列和最老未核实时间，记录目录覆盖、目标读取、未决、误归列和不一致原因。先观察真实负载再选择周期。回滚调度可以恢复巡检，不能恢复弱证据写入。

**授权后的方案取舍**

2026 年 12 月 14 日获准试验已有 daemon，并按安全优先的方向处理未覆盖来源与旧误判。下表给出补验后的建议。本轮限于调查，不设发现时限、生产迁移版本或回写范围。

| 决策 | 当前处理 | 会改变设计的条件 |
|---|---|---|
| 外部执行与已有 daemon | 允许核实已存在且有授权的端点。H、U 表明可接入，新增普通连接会改变共享请求头。首版复用已有的原生连接，额外观察暂不默认接入。不得为观察启动、重启、恢复会话或接管请求。 | 官方提供不改变其他客户端行为的观察方式，或可复用已初始化且能证明执行归属的原生通道时，再评估扩大实时覆盖。 |
| 未覆盖来源的延迟与旧弱终态 | 接受延迟发现，保留低频目录、未决补查与轮转尾部复核。按最老未核实时间、连续失败和扫描预算衡量覆盖，不把 C 的 12 秒当承诺。证据不足只隔离该条并暂停相关操作。旧误判须能追溯弱读来源，有同轮强反证，按最新版本留痕更正。缺来源、有人为决定或未决操作时不自动回写。本轮未迁移任何记录。 | 取消巡检需要能覆盖跨进程写入和历史回退的版本或可续读日志。未来迁移须先确认哪些旧写端仍能污染记录、哪些记录有足够证据，不能按时间或版本号批量翻转。 |

**尚未覆盖。** 无线上账号或真实在线模型、真实人类点击审批、托管审批全部类型、物理跨设备、异机 SSH/WAN、已配对 Remote Control、CLI 全部启动模式、桌面关最后一窗、系统休眠、托管 daemon 自动续跑、其他 RPM、macOS 和 Windows 结论。可在两台专用设备上用同一接入端与各自独立进程交叉试验，记录目标端身份、事件、时间线、只读与写操作授权，断网后再换代重连。若官方提供可发现的每轮执行端、跨实例变更序列或带明确终止来源的稳定字段，应重评额外观察连接和历史抽检。线上实测以前，不给出真实设备发现时限或资源节省比例。

## 独立复核

先在仓库根运行下列只读检查。[复核器](../docs/research/codex-events-20261214/verify.py)检查关键反例、阶段计数、请求数和延迟，从 `stimulus`、`identity` 与 `projection` 重新匹配 `outcome`。它断言的是本次反例可复现，不能充当修复后的通过标准。已归档的回执可离线检查。

```bash
lab=docs/research/codex-events-20261214
python3 -B "$lab/verify.py"
jq -c 'select(.op=="board" or .op=="other-writer")' "$lab/receipts/wire.jsonl"
jq -c 'select(.op=="desktop-board" or .phase=="proxy")' "$lab/receipts/desktop.jsonl"
jq -c 'select(.op=="cost" or .op=="outcome")' "$lab/receipts/compare-ssh.jsonl"
jq . "$lab/receipts/existing-daemon.json"
jq -c 'select(.op=="provider" or .op=="bootstrap" or .op=="audit")' "$lab/receipts/daemon.jsonl"
```

H 只供离线核对。U 的 `daemon` 模式在临时命名空间重跑同样的套接字探测和业务场景，需要 I 中与摘要一致的完整 CLI、Linux `SO_PEERCRED` 和仓库 `node_modules/undici`（本次 `7.30.2`），不依赖日用 daemon。`verify.py` 检查 U 的实验回执，不对 H 的历史现场独立背书。禁止在日用进程直接重放实验握手。

复跑需要受验 Fedora 程序、可用的非特权用户命名空间、OpenSSH、`ip`、`setpriv`、Python 3.11+、Node 24 和构建依赖。Desktop 还需完整 standalone CLI 包、Podman 与带 `tester`、Xvfb、D-Bus、Python、Fedora RPM 运行依赖的本地镜像。本次镜像 `localhost/enhancer-smoke-fedora45:41126`，ID `fe7e6381d7055d12d791705d2a08a27036b77bd5ed7e97062326c82102103154`。可用 `LAB_IMAGE` 指定预备好的同等测试镜像。只有 `desktop` 用到它，入口在客体内建立，容器退出销毁。**仅通过 `run.sh` 在独立环境运行这些业务实验**，脚本含在实验进程内停止、回退、归档、模拟批准和强制退出。`run.sh` 只挂载临时副本、只读程序和软件包登记资料，不挂载日用 HOME。未提供受信的同版构建或镜像时，仍可离线查证回执。

```bash
set -euo pipefail
lab="$PWD/docs/research/codex-events-20261214"
mkdir -p state
work=$(mktemp -d "$PWD/state/event-review.XXXXXXXX")
export BUILD_ROOT="$work/build"
mkdir -p "$BUILD_ROOT" "$work/receipts"
git archive 1e7983ad11c1997ae015daef3436557dc3f6c71e | tar -xf - -C "$BUILD_ROOT"
ln -s "$PWD/node_modules" "$BUILD_ROOT/node_modules"
(
    cd "$BUILD_ROOT"
    npm run build
    node --test dist/extensions/{activity,lifecycle,discovery,desktop/connection,side-chat-scan}.test.js
)
for mode in wire coverage board desktop compare compare-ssh daemon; do
    bash "$lab/run.sh" "$mode" > "$work/receipts/$mode.jsonl"
done
python3 -B "$lab/verify.py" "$work/receipts"
```

上面复用了本次已有的 `node_modules`，全新环境可在解包目录用 `npm ci --ignore-scripts` 取得锁定依赖，若本机构建工具需要安装步骤须另行准备。仅汇总现象时可以分开运行各场景。此处 161 项定向测试全部通过，表明基线回归与新反例能同时成立。两轮比较的触发时机有波动，报告以仓库内这组记录为准。同秒碰撞和屏障要求命中时间窗口，若机器负载使其未命中，查看时间戳与原始行再判定。没有以旧回执替代新环境验证。

核对官方实现与安装文件可用以下命令。`inventory.py` 只输出版本摘要、方法名称和原生代码定位，读文件时不会加载安装件的登录资料。日用 Desktop 增强安装仅核对发行指针与程序字节，未探查当前窗口实际加载版本。H 另核实了本机独立 daemon 的程序。

```bash
lab="$PWD/docs/research/codex-events-20261214"
src=$(mktemp -d)
git clone --depth 1 --filter=blob:none --sparse --branch rust-v0.177.0-alpha.2.1 \
    https://github.com/openai/codex.git "$src/upstream"
git -C "$src/upstream" sparse-checkout set codex-rs/{app-server,app-server-protocol,app-server-transport,app-server-daemon,thread-store,rollout,cli/src}
git -C "$src/upstream" fetch --depth=1 --filter=blob:none origin refs/tags/rust-v0.177.3:refs/tags/rust-v0.177.3
git -C "$src/upstream" diff --exit-code 39d015fba8c5c9c732be87450a28062a3d51ca1f \
    58a34cdec07973026e933ce8ee6d436df11d22b9 -- \
    codex-rs/{app-server/src,app-server-protocol/src,app-server-transport/src,app-server-daemon/src,login/src/auth/default_client.rs,cli/src/app_server_proxy.rs}
python3 -B "$lab/inventory.py" "$src/upstream" > "$src/inventory.json"
diff -u "$lab/receipts/inventory.json" "$src/inventory.json"
/usr/lib/chatgpt/resources/codex app-server generate-ts --experimental --out "$src/types"
rg -n 'normalize_thread_turns_status|TurnStatus::Interrupted' "$src/upstream/codex-rs/app-server/src/request_processors/thread_processor.rs"
store="${XDG_DATA_HOME:-$HOME/.local/share}/codex-enhancer/official/state/releases"
release="$store/$(jq -r .current "$store/active.json")"
jq -r .version "$release/release.json"
sha256sum "$release/release.json"
diff -qr "$release/dist" "$BUILD_ROOT/dist" || test "$?" = 1
```
