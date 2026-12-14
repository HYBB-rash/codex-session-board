# Codex Desktop 事件覆盖、执行权威与看板轮询复验

2026 年 12 月 15 日，上海时间。决策输入，受验版本 `0055bf40` / 1.1.21。对照 `1e7983ad` / 0.9.26。[产品原则](../docs/product-principles.zh.md)规定目标行为。本报告记录调查证据和建议，不改变产品约定或发布门槛。

## 先做什么

**建议保留每个窗口的原生连接和宿主唯一管理账本，让官方事件负责唤醒，按变化范围核实，以低频且有预算的检查补漏。下一步先修复同秒换轮导致的过期写入，再拆分目录和历史检查、压缩重复读。暂不接入额外守护进程，也不批量 `resume`。**

**本轮优先级最高的新发现**是两个 `thread/read` 的状态、更新时间和已读 revision 完全相同，期间却已有下一轮开始并中断。1.1.21 把上轮完成短暂写成最新事实，恰好由自己的账本文件通知纠正。只按相同账本版本和内容去重会延长错误窗口。见[当前服务回执](../docs/research/codex-events-20261215/receipts/race.jsonl)及下文四组竞争对照。

|决策问题|证据能支持的答案|
|---|---|
|事件能做主通道吗|在已连执行实例内可以。正式 RPM 两窗都收到了状态变化、轮次开始与结束、等待标志、改名和归档相关消息。完整服务对四个本端阶段的响应为 95.69–106.40 ms。独立 CLI 的实时事件没进入桌面。|
|哪些轮询可以取消|稳定已确认且无新线索的会话无需每 4 秒读详情。已连续接收快照的窗口不需要另一套独立全量扫描。对完全由本窗口持有、带换代和缺口检测的投影，可只在首次、换代、漏版和显式请求时取快照。现协议未给整个宿主提供这种连续性，不能取消全部补偿。|
|最少还要读什么|正常通知只核对本次访问、该账本的相关版本和目标 Thread 的最新输入、轮次与阶段。陌生 ID、改名、项目或归档变化先核对相应目录。断线、重启、跨进程写入、回退与不完整证据还需补读。业务操作独立复验。|
|谁掌握执行事实|每轮当前持有运行时的 App Server 掌握活跃和等待。可靠结束可由当前分支、同轮的正向终止证据核实。共享文件、管理版本、窗口身份和执行引擎分别证明不同事情。|
|怎样防止误写|拒绝单独以 `notLoaded / interrupted`、缺失、超时或时间戳判停。弱观察不能终结已确认的活跃轮次。无合格执行视角时，对该会话显示恢复信息，不对全主机回退。|
|要换账本吗|保留 v2 管理归属、条件提交和精确读回。补强执行证据的来源、分支有效性与观察失效语义。事件队列、重试和观察心跳留在运行时。未证明需要另建共享库或立即升版。|
|哪些能在项目内解决|旧版闪动与误写在当前受测路径已有修复。同秒换轮、写后核对、分类触发、轮转预算、读回合并和重连对账仍有空间。跨实例执行者发现、可靠全局变化游标和无副作用的细粒度历史订阅受官方能力限制。|
|是否接受只靠事件|不建议。纯事件原型本端最快，但曾把旧轮重新标为执行中，且漏掉缺口后的新轮和外部执行的两个阶段。单纯放慢定时器也没消除活动期重复读取。|

## 口径和证据索引

- **[协议]** 来自[官方指南](https://developers.openai.com/codex/app-server/)和受验版生成类型。类型只能证明形状和可请求的方法。**[源码]** 来自[匹配标签](https://github.com/openai/codex/tree/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/app-server)或本仓库受验提交。**[窗口]** 是在一次性隔离用户运行签名 RPM 与正式增强入口。**[隔离]** 是真实 App Server、CLI、回环 SSH 或模型进程的测量。**[夹具]** 含模拟身份、目录、时钟、网络响应或服务端口。**[推断 / 建议]** 是从这些证据得出的取舍。未测事项标为 **[未知]**。
- 开工时 `main` 跟踪 `origin/codex-enhance-demo`，工作树与暂存区干净。`0055bf4076a0044090f550f7fa897f66cb15a062` 是 `1e7983ad11c1997ae015daef3436557dc3f6c71e` 后代，范围内 433 个提交，549 个文件变化。两次 `git archive` 独立构建。调查期间另有归档、Chat / Work 和现场资料提交，冻结样本不随工作区漂移。至 `5b888cdc`，下述 Codex 调度、连接、生命周期、账本和通知分派文件未变，`preload.ts` 变化在云端归档回执。未以新提交替换受验构建。
- Fedora 45 x86_64，Node 24.23.0，Python 3.15.2。日用安装只查包、类型和静态资源。`chatgpt-26.1209.21633-1.x86_64`、附带 `codex-cli 0.177.0-alpha.2.1` 与线索一致。独立 CLI 为 `0.177.4`。实测 RPM 下载件 SHA-256 以 `eab69576` 开头，OpenPGP 签名指纹 `3bfa0e4ae8b8cc16a2d9ba684a3b4a566c4660e4`，头、载荷和安装文件校验通过。窗口在无外网的 rootless Podman、Xvfb 和 D-Bus 内以普通测试用户运行，使用隔离启动器、完整原版应用沙箱、离线账号原子和回环 Responses 适配器。容器允许嵌套进程，未验宿主的 Wayland、SELinux 发布策略或日用登录。
- [环境与源码摘要](../docs/research/codex-events-20261215/receipts/environment.json)和[协议、ASAR 检查](../docs/research/codex-events-20261215/receipts/inventory.json)固定证据。随包默认 TS 817 个文件与标签 `39d015fb` 的 schema 逐个相同。两只二进制生成的默认 817、实验 998 个文件分别完全相同。实验方法集合有客户端请求 197、服务端请求 10、通知 90。对照 CLI 标签 [`50c90d2e`](https://github.com/openai/codex/tree/50c90d2e9294930c2a5ee77eb106498f1e2a096e/codex-rs)，初始化、状态、Thread 处理、生命周期和代理五个 Rust 文件相同。不能推及所有构建参数或全部实现。
- 核查了[上游 main 入口](https://github.com/openai/codex/tree/main/codex-rs/app-server)及[本次固定快照](https://github.com/openai/codex/blob/75771c9c8f73f83b354f6df60b4fbf64b8e16227/codex-rs/app-server/README.md)。后者描述重入后尽力补发未结束 Item 的开始信息，受验标签说明和本次样本不足以把它当作普通重连保证。本文不依赖后续版本行为。

|代号|可复核文件和边界|
|---|---|
|W / W0|[本版](../docs/research/codex-events-20261215/receipts/0055bf40-wire.jsonl) / [旧版](../docs/research/codex-events-20261215/receipts/1e7983ad-wire.jsonl)。相同[协议实验](../docs/research/codex-events-20261214/wire.mjs)分两次运行，分别接入真实生产服务和临时宿主账本。A、O、W 客户端在同一 WS 实例，O 初始未订阅，W 禁用实验能力且排除 `thread/started`。B 是本机另一 stdio 进程，S 是同机 SSH 独立 stdio。|
|D / P|[双窗、CLI 和换代](../docs/research/codex-events-20261215/receipts/desktop.jsonl) / [无额外 RPC 订阅的双窗对照](../docs/research/codex-events-20261215/receipts/passive.jsonl)。均走 `official install-launcher`、隔离 `trust-local`、`official start`，不是旧版副本。用原生 RPC 发起专用测试操作，页面操作不等同于真人点击整个 Composer 流程。|
|M / F|[离线推理](../docs/research/codex-events-20261215/receipts/decode.jsonl) / [历史文件和独立数据目录](../docs/research/codex-events-20261215/receipts/watch.jsonl)。由模型子进程、回答闸门和落盘事件验证时间窗口。|
|U / R|[Unix 和 SSH 代理](../docs/research/codex-events-20261215/receipts/daemon.jsonl) / [同秒变化与主机归并](../docs/research/codex-events-20261215/receipts/coverage.jsonl)。真实回环 SSH，独立网络、进程、挂载、临时 HOME 和测试密钥。|
|S0 / S1 / S2|[原条件旧版](../docs/research/codex-events-20261215/receipts/1e7983ad-scale.jsonl)、[逐条确认旧版](../docs/research/codex-events-20261215/receipts/1e7983ad-primed.jsonl)、[逐条确认本版](../docs/research/codex-events-20261215/receipts/0055bf40-scale.jsonl)。合成目录、轮次与时钟，实际服务、文件 RPC 和 SSH。|
|C / E|[本机](../docs/research/codex-events-20261215/receipts/compare.jsonl)、[SSH](../docs/research/codex-events-20261215/receipts/compare-ssh.jsonl)的同负载对照及[文件通知消融](../docs/research/codex-events-20261215/receipts/echo.jsonl)。实时时钟，混合真实服务和最小原型。|

竞争实验另见[原版分派](../docs/research/codex-events-20261215/receipts/race.jsonl)和[头部检查原型](../docs/research/codex-events-20261215/ledger-echo.mjs)。

各 JSONL 的 `ms` 是本次进程相对时间，`clock.utc` 在有记录的流中给出 UTC，`emittedAtMs` 是服务端时间，D 的 `elapsed` 是窗口采集相对时间。`dump` 批量拉取窗口缓存，不能按 JSONL 行号判断两窗先后。`t`、`r`、`u`、`v` 是文件内关联代号。`v` 只代指已读 revision，数字 `version` 才是管理版本。不同运行的代号不构成同一身份。

## P0　执行者、持久历史和管理账本

### 冲突从哪里来

**[源码]** 一条产品会话按用户、账号、经验证的所属主机或共享账本、Thread UUID 寻址。[Thread](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/app-server-protocol/schema/typescript/v2/Thread.ts) 的 `sessionId` 可由同树线程共享。父子、附加和分叉关系不自动合并卡片。Turn 是线程内的一轮。`rootTurnId` 表示工作链起点，`clientTurnId` 可缺失。标题、工作目录、`source`、`originator`、窗口模式和这些关联 ID 都不定位当前执行进程。

|证据|能证明|还缺什么|
|---|---|---|
|同一 v2 宿主账本|同一账号管理记录、版本、人工意图和操作回执。SSH 与本机标识相同时还要跨端读回随机内容。|没有证明两端共享官方历史的当前分支，更没有证明两端持有同一运行时。|
|同一持久历史|可见已写入的轮次、输入、顺序和边界，可能包含上轮完成和本轮未闭合头部。|不显示其他进程的内存、未刷盘内容或仍待处理的审批。回退、复制、索引滞后都会破坏简单等价。|
|同一运行实例|同代合格连接可以看到它的加载表、运行态、同轮活跃事实与等待标志。|每条连接的明细订阅、账号访问与管理权限仍需分别确认。共享进程号不跨主机、重启或 PID 复用成立。|

[状态管理](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/app-server/src/thread_status.rs#L379)查询本实例内存，缺失时返回 `notLoaded`。运行或有未决请求时返回 `active`，待批准和待输入分别计数。[轮次读取](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/app-server/src/request_processors/thread_processor.rs#L3512)会把该实例的活动轮快照合到历史。旧模式每次分页仍可能重建整份历史。分页模式也调用[状态归一化](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/app-server/src/request_processors/thread_processor.rs#L6654)。当本实例解析的状态不是 `active` 时，尚为 `inProgress` 的持久投影会转成 `interrupted`。所以 B 可以如实返回自己的视图，同时对 A 是否已停给出误导性结果。

### 反例复验，含真实模型输出

**[隔离]** W 第 14–97 行，两种历史模式都复现。以分页轮 `t4/r5/u6` 为例，提供方尚未放行，磁盘只有开始、设置、用户项，时间线末项是位置 8 的用户输入。

|相对 ms|读取方|已加载|Thread / Turn|独立依据|
|---:|---|---|---|---|
|1654.05|A|是|`active / inProgress`|提供方仍持有响应|
|1659.57|B|否|`notLoaded / interrupted`|同一输入，无 `turnCompleted`|
|1665.19|S|否|`notLoaded / interrupted`|相同历史经 SSH 读取|
|1668.41|A|是|`active / inProgress`|尚未解除等待|
|1671.11|O|是|`active / inProgress`|与 A 同进程，未订阅轮次明细|
|放行并落盘后|A / B / S|是 / 否 / 否|`idle` 或 `notLoaded`，三端均 `completed`|磁盘出现 `task_complete`，同轮时间线证实完成|

**[隔离 + 夹具]** W0 的旧版账本在两个案例都走过 `A 进行中 v1 → B 或 S 已阻塞 v2（可搁置、可归档）→ A 恢复`，真实完成后也仍在恢复。旧端把被归一化的中断当成正向终态，同轮不可逆规则随后拦住 A。W 的本版是 `A 进行中 v1 → B 或 S 仅该条恢复，未写 v2 → A 进行中 v1 → 完成待审阅 v2`。此处两次是真实验各自产生的回执，不是拿报告中的旧 JSON 代替本版实测。旧版对应 [原判断](https://github.com/HYBB-rash/codex-session-board/blob/1e7983ad11c1997ae015daef3436557dc3f6c71e/src/extensions/service.ts#L1773)，本版见[读回](../src/extensions/service.ts) `2685–2845`、[阶段](../src/extensions/activity.ts) `55–133` 和[顺序](../src/extensions/lifecycle.ts) `75–121`。

**[隔离]** M 额外使用[公开小模型权重](https://huggingface.co/HuggingFaceTB/SmolLM2-135M-Instruct/tree/12fd25f77366fa6b3b4b768ec3050bf629380bac)和[本地 CPU 推理](../docs/research/codex-events-20261215/infer.py)，只提取预定英文测试问题，用固定模板逐词元贪心生成。外层 Responses 和用量字段由[回环夹具](../acceptance/live/composer/native-composer-cdp.mjs)组装，不代表 OpenAI 云端或原模型推理。以下是实际取样的关键回执。

```text
M 14–43    298.43 ms 运行模型，892.59 ms 产生首 token 后暂停
           903.70 A active/inProgress → 909.48 B notLoaded/interrupted
           916.25 S notLoaded/interrupted → 919.60 A active/inProgress
           1126.63 放行，1324.18 EOS，三端读回 The capital of France is Paris.
M 51–81    1932.42 ms 模型子进程启动，不设闸门
           1937.19–1947.89 A/B/S/A 仍矛盾，读到 r4/u5
           2564.26 首 token，2776.59 EOS，三端读回 The capital of Italy is Rome.
```

第二轮取样在首 token 前，第一轮在第一枚已经生成之后。两轮各 7 个生成 token，六次读回比对正文和轮次均通过。第二轮时间线已有位置 13 的上轮完成，随后是位置 14 的本轮开始和 17 的本轮输入。**向前搜到任意完成标记会错判。**

### 新反例，账本完全一致仍能提交过期轮次

**[隔离 + 人为安排并发] 这一组改变了优化顺序。** 旧反例是同一轮被非持有端误判为中断。这里两个轮次的结束结果都正确，错误出在把旧轮当成最新轮。本版的 `inspectLifecycle` 用同一个 `latest` 分别结合前、后 Thread 状态做判断，`sameHistoryBranch` 比较分支字段及 `updatedAt`。期间新轮若开始又终止，Thread 可能回到相同摘要。即使加入已读 revision 也挡不住下述样本。

[竞争驱动](../docs/research/codex-events-20261215/race.mjs)使用两个真实的 RPM stdio 进程和临时 v2 账本。A 正常完成第一轮。B 的生产服务取完这轮后，在发第二个 `thread/read` 之前，测试驱动让 A 启动第二轮，确认提供方持有响应，再显式停止新轮并核对落盘。没有改设备时钟，没有伪造两个轮次的返回值。放大了竞争窗口，不能推断现场发生频率。B 只接收自己的实际通知，没有从 A 转发事件。

|[现行路径](../docs/research/codex-events-20261215/receipts/race.jsonl)行号|相对 ms|发生了什么|
|---|---:|---|
|22–24|1009.85–1012.56|B 两次轮次页为 `r2/completed`，第一次 Thread 读为 `notLoaded, updatedAt=1797275917, revision=v4`。|
|25–34|1014.27–1162.30|A 启动并停止 `r5`。独立磁盘样本已有 `turn_aborted`，A 时间线末端是位置 19 的 `r5/interrupted`。|
|35–39|1162.92–1258.40|B 第二次 Thread 读仍是同一组值。1199.07 ms 已发布 **v1 旧 r2 待审阅**，立刻向 B 独立读最新轮已经是 `r5`。|
|40–45|1367.04–1460.96|B 收到自己的账本文件通知后重新查轮次，发布 v2 新 r5 已阻塞。两次首次发布相隔 261.89 ms。|

|对照|实测结果|解释|
|---|---|---|
|[只核对账本](../docs/research/codex-events-20261215/receipts/race-ledger.jsonl) 35–52|`sameHead=true, equal=true` 后省略轮次核对。约 2.17 秒的普通全刷仍为 v1，额外等待 31 秒后再刷才观察到 v2。|因为本次提交本身就过期，读回相同内容无法证明这个内容反映最新执行。31 秒是人为选取的等待，不是自然恢复上界。|
|[通知后比较头部](../docs/research/codex-events-20261215/receipts/race-tail.jsonl) 35–50|账本相同，`summary=true, latest=false`。升级完整核对，1476.83 ms 纠正为 v2。|保留了纠错机会，仍短暂发布旧轮。|
|[提交前追加最新轮检查](../docs/research/codex-events-20261215/receipts/race-head.jsonl) 35–48|额外 `turns/list(limit:1)` 得到 `r5`，预期 `r2`。实验适配器主动以读取错误拒绝该批，账本为空。下次核对首次写入即为 `r5/interrupted` v1。|这里的 `errors:[thread/read]` 是验证器主动拒绝，不是官方读取失败。该闸门仅比较 ID 和结果，没有改动生产代码。|

**[建议] 先保证执行读取的新鲜度，再谈压缩读数。** 在有写入影响的确认结束处，再核对最新轮 ID、输入键、结果、分支、同轮等待阶段和在途变化。不同则废弃、重排，别先发布成当前。优先实验把现有两次轮次读取分置于核实区间两侧，避免四次 RPC 全落在新轮之前。跨页、回退和纠正仍要额外读。账本条件写只串行化管理记录，不能与官方原生执行构成原子事务。最后一读后仍可能变化，必须保留通知纠正与独立抽检。没有观察到用户实际执行了过期操作，也未验证所有操作入口在该竞争下的结果。

### 状态可以证明到哪一步

|读回|可信含义|允许的结论和反例|
|---|---|---|
|`active` + 同一输入的 `inProgress`|该运行时观察到执行或待处理请求|对齐当前分支和头部后可报进行中。带 `waitingOnApproval` 或 `waitingOnUserInput` 报已阻塞，不能搁置。无 flags 且请求确已解决才恢复进行中。|
|`idle`|此实例已加载、当前无运行或等待信号|不证明某一轮完成或写锁释放。W 464 中空闲时另一端仍遇到 `active writer`。|
|`notLoaded`、加载表缺席、`closed`|本实例没有相应加载证据或发生卸载|不证明停止、归档、删除。W 345–354 同一持有进程被强杀前后及新进程重读，S 和重启端的 Thread、Turn、输入、时间线和缺失结束时间均相同。反复询问同一弱来源无法区分。|
|`interrupted`|可能是真实中断，也可能由读取方合成|需同分支、同轮、同结果的持久终止边界。真实 `turn/interrupt` 出现 `turn_aborted` 和时间线 `turnCompleted(interrupted)`。缺原因归已阻塞。认定本机本人停止还要可信操作和同代原生停止回执。|
|`completed`|当前所读那轮有正常结束结果|核对排序、输入、分支和前后状态，排除后继执行后可待审阅。不能仅凭某条助手消息、`item/completed`、`task_complete` 名字、`completedAt` 或单独 `turn/completed` 方法名。后者也承载失败与中断。|
|`systemError`、`failed`、`error`|运行异常、轮次结果和错误流是三个信号|W 249–271 的 HTTP 500 导致 A 为 `systemError/failed`、B 为 `notLoaded/failed`，磁盘也有 `task_complete`，时间线明确 `failed`。可重试错误和单个工具失败均不足以证明整轮终止。|

**[源码]** 本版 `readBoundary` 只对 `interrupted` 和 `systemError + failed` 强制读取边界。`idle/notLoaded + completed` 及 `idle/notLoaded + failed` 走已排序的头部回读，未统一强制时间线。时间线[验证器](../src/extensions/desktop/connection.ts) `107–161,923–940` 每页 16，最多向前查 8 页，容许同轮非用户工具尾项，核对位置和终态后重读头。跨轮按倒序页找回上次已确认轮。缺少 `completedAt` 并不自动否决正向证据。普通端 W 客户端调用 `thread/timeline/list` 返回 `-32600`，实验端读 legacy 返回 `-32601`，因此真实老会话中断也可能暂时无法确认。不能用文件尾猜测填平缺口。

**[建议]** 对已有合格活动证据、来源换代或同轮冲突，任何较弱的终态都先核实最新输入和顺序，有支持时加查同轮持久边界，优先从仍有效的执行视角复读。已有强终态不得被弱活动降级。旧版假中断纠正仅限 `verifyCorrection` 和 `compatiblePhase` 的同输入、同轮、原版本、当前分支完成证明及人工决定保护。官方回退若移除了已确认轮，必须单独核实回退因果与新分支，不能冒充下一轮。现无充分证据时维持单条恢复。

### 连接方式和写入资格矩阵

|连接与实测|可得到的事实|账本使用和限制|
|---|---|---|
|同一实例不同 WS 连接 [隔离 W]|A 与 O 读到同一实时轮，O 只收到部分广播。O 在加载线程启动下一轮成功但仍未订阅。|可以核对已加载线程。客户端、发起窗口、订阅者与执行持有者四者不同。|
|同一 Desktop 两窗 [窗口 D 2–161]|同 PID 447，首轮两窗同 `r2`，窗口 2 发 `r5`，窗口 1 读回。看板 v1 进行中、v2 待审阅、v3 新轮待审阅。回退成功后头部回到 `r2`，看板该条恢复。|复用各自连接，不跨窗复用写入资格。换代后两窗都变为新 PID 1873。未证明所有窗口配置都共用同一实例。|
|相同用户、不同进程 [隔离 W/M]|可读同轮和输入，但无对端的加载态、等待和 Turn 明细。|各自可作为已核实历史的读者。非执行端没有凭中断投影覆盖活动证据的资格。|
|Desktop 与独立 CLI [窗口 D 183–209]|交互 TUI 正在等响应，桌面两次读 `t8/r9` 为 `notLoaded/interrupted`，CLI 自身代理 PID 1023 报 `active/inProgress`。约 5.2 秒桌面卡片缺席，约 18.8 秒在恢复，结束后约 1.2 秒仍恢复，后续样本待审阅。CLI 代理能查已归档再恢复的桌面历史。`exec` 独立来源只在含 `exec` 的查询中命中，本版晚采样待审阅。|真实可达的进程拓扑。这里通过代理验证了 CLI 端视角，未证明 UI 自动共享。当前目录包含 `exec` 并复验持久路径与输入，不要用入口或 `source` 猜执行者。以上是离散取样，不能当作精确发现延迟。|
|本机和 SSH 指向同一数据 [隔离 R 84–124]|两方向分别执行，经共享账本探针后都只有本机身份一张卡，v1 进行中、v2 待审阅。另一端仍可能报告中断。|可合并身份，仍保留每条路由执行证据。`sharedTaskExecution` 在本机非活跃时会选已配对的 SSH 活动或合格同轮读数。选到的路由须绑定访问、账本和轮次，不能推广为多个并发活动冲突均可自动仲裁。|
|同机 SSH、不同 `CODEX_HOME` [隔离 F]|两边互查对方 ID 都 `-32600`。两张本机卡和一张 SSH 卡分别待审阅，恢复为零。|分别管理。同 ID 的复制账本还需要随机内容跨端读回，见[现有跨路由回归](../src/extensions/discovery.test.ts)。|
|Unix 控制套接字经本机或 SSH 代理 [隔离 U]|`app-server proxy` 可接已知运行中的套接字。持有方与 SSH 代理同 PID 28，独立 stdio 是 391。代理收到 5 次状态变化，Turn/Item 明细及请求各 0。独立进程状态变化 0。|代理可以在不恢复会话的情况下核对活动与等待，但不解决任意执行端的定位、认证或无副作用接入。|
|不同设备访问同一主机 [推断]|若已证明连到同一执行实例，可参考 U。若各自起 stdio，更接近 W。共享账号、文件或主机名不能区分。|跨物理设备、真实公网中断、独立权限与时钟漂移未验。不能承诺全设备实时。|
|Remote Control [源码 / 未知]|只读到 `disabled`、未配对和状态通知。协议有设备与连接管理，未验证线程事件及主机写入。|仅保留已核实的读取与发现。当前 [service](../src/extensions/service.ts) `1048–1090,1395–1415` 以已有标识和读探针找同源候选。不得独立获得管理、重放或发送权限。|

**能否找到执行者。** [协议 / 源码] `thread/loaded/list` 只给当前实例已加载的 ID。实验 `server/diagnostics` 有进程 ID、内存和指标，没有 Thread 到连接地址的映射。全量类型未见宿主级执行者注册表。只有已经授权且能寻址的原生连接可逐个询问。`[连接代次、主机、运行时线索、Thread、Turn、输入、当前分支]` 的正向匹配只能用于这次观察。同轮 `t28/r29` 由 A 所在进程执行，卸载后 `r31` 由 B 执行，A 反过来报假中断。不能永久给 Thread 固定一个执行进程。

**为什么不主动抢锁或附连。** [写锁](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/rollout/src/writer_lock.rs#L45)协调本地写入者，`active writer` 可出现在活跃和空闲时，另一实例归档在 W 中也被拒。试 `resume`、归档或探锁都会触及业务或资源生命周期，不能用作只读定位。U 18–63 的代理版本查询对照不改变测试标识，普通观察连接完成 `initialize`、读加载表并退出后，原客户端下一轮以及新 Thread 的请求仍带观察方 User-Agent 后缀，重建原客户端连接后才复原。与[初始化全局元数据](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/app-server/src/request_processors/initialize_processor.rs#L122)一致。即使只发读请求也存在可观察副作用，不借用官方保留名称，不向日用套接字加探针。

## P1　事件从服务端到窗口

### 可见范围

[协议 / 源码] 下表的广播限于**同一运行实例、初始化且已打开广播、能力匹配、未排除该方法的连接**。Thread 订阅按该实例内的连接维护。窗口收到的是 Desktop 经过滤和再分发后的消息。参见[方法定义](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/app-server-protocol/src/protocol/common.rs#L2122)、[投递筛选](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/app-server/src/transport.rs#L113)、[按线程选连接](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/app-server/src/request_processors/thread_lifecycle.rs#L588)和[定向发送与广播](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/app-server/src/outgoing_message.rs#L274)。

[窗口] 两窗计数相同，表中是**每个窗口**。P 是无额外原生订阅的同源 `window.message` 观察，D 是额外 `rpc.subscribe` 的通知回调，统计到主动释放之前。两个实验时长和外部操作有别。D 同时记录的同源消息与 P 在主要生命周期事件上吻合。两列不能相加。零只表示该样本中未见。`—` 表示未订该方法或未专测。

|方法|服务端范围与含义|P / D|本版用途和缺口|
|---|---|---|---|
|`thread/started`|广播。创建、分叉可发。O 可见，选择排除的 W 客户端未见。|4 / 4|从 `params.thread.id` 找 ID，目录失效。仅建容器不证明有首条输入。|
|`thread/status/changed`|广播。已加载实例的运行状态或 flags 变化，含卸载到 `notLoaded`。|16 / 16|定向核对及侧边活动。通知只含线程和状态，可能早于 `turn/started`。|
|`thread/name/updated`|广播|1 / 1|当前触发目录刷新。可只读目标标题，永不解析标题为管理标记。|
|`thread/archived`、`thread/unarchived`|广播。归档可涉及后代。|每种 1 / 1|触发目录、回复和目标核对。原生确认、导航、撤销与账本结算仍须独立核实。|
|`thread/closed`|卸载广播，W 中 A、O、普通端均可见|0 / 0|本版有处理分支。受验 RPM 上游按方法排除。不能借此断言线程消失。|
|`thread/reverted`|广播，W 有明确成功回执和消息|0 / 0|受验 RPM 排除。D 146–161 和 P 真实回退后都进入单条恢复。不能仅靠该通知刷新分支。|
|`turn/started`、`turn/completed`|按 Thread 订阅。结束通知检查 `turn.status` 与错误。|每种 5 / 5|标记执行、侧边活动，完成使回复时间失效。不要直接落账。|
|`item/started`、`item/completed`|通常按 Thread 订阅，含工具、用户输入与输出|8 / 8、0 / 8|输入观察可匹配 Item，完成还可触发执行核对。同源通道漏了完成。不能用单项完成代替整轮。|
|`item/commandExecution/requestApproval`、`item/tool/requestUserInput`|带请求 ID 的**服务端请求**，按订阅、能力、策略路由。不是普通通知。|同源 `mcp-request` 未见 / —|W 中 A 收到，O 热恢复后收到同一未决请求。仅旁听 `activeFlags` 并读当前轮，保留原生回答权。|
|文件、权限、MCP 等审批|另有 `item/fileChange/requestApproval`、`item/permissions/requestApproval`、`mcpServer/elicitation/request` 等请求。部分检查需要额外能力。|— / —|见类型。未逐个制造这些审批，不能声称一律进入相同窗口通道。|
|`serverRequest/resolved`、恢复执行|本轮请求处理经 Thread 定向，状态广播可清除等待标志|2 / 2|窗口样本源于停止等待。W 另有实际作答后继续。无通用 `turn/resumed`，处理一项不证明剩余等待为零。|
|`error`、`systemError`、`turn/completed(failed)`|执行错误走明细，系统异常也可改变广播状态。注意 `willRetry`。|`error` 1 / 1|当前归列主要靠状态和完成触发。请求错误、链路断开和执行终止分开判断。|
|`thread/readState/changed`|实验端广播，默认 TS 里也有名称，`common.rs:2124` 标为实验。普通端 W 未见。|3 / 3|唤醒定向复核。revision 保护已读编辑，不能当执行版本。|
|`thread/settings/updated`、`thread/queue/changed`|本次源码中设置及队列变化有按 Thread 定向路径|设置 2 / —，队列未测|本版设置触发目录刷新。队列或配置不能证明已执行。|
|`project/changed`|同实例广播，见 `request_processors/projects.rs:268`|— / —|标记目录。应只使相应项目索引及关联失效。|
|`fs/changed`|按连接与 `watchId` 投递。断开移除。|17 / 21，其中显式 `lab-watch` 各 1|原生上游同一个监听可能转到两个窗口。本版只认本连接账本的监听 ID，尚未监听官方历史文件。|
|`codex-app-server-connection-changed`|Desktop 连接消息，不是 v2 Thread 通知|P 未断开 / D 同源可见|D 440–462 出现 `error → connecting → connected → connected`，另一路由断开。旧对象 `replaced`，订阅收到 broken，之后才 `ready`。|
|`remoteControl/status/changed`、`thread/environment/connected` 与 `disconnected`|控制链路状态与线程环境是不同维度|只测到控制未启用|不能推出配对主机可写或某轮仍在执行。|

[源码定位] 广播调用见 `app-server/src/request_processors/thread_processor.rs:775,795,836,936,1858,6209`、`thread_status.rs:225–246`、`thread_lifecycle.rs:981`、`thread_read_state.rs:76`。设置、队列见 `bespoke_event_handling.rs:1301` 和 `thread_lifecycle.rs:1044–1058`。文件监听见 [fs_watch.rs](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/app-server/src/fs_watch.rs#L78)。

### 订阅、资源和恢复

|动作|实测或实现|适合后台观察吗|
|---|---|---|
|初始化、`thread/list`、`thread/loaded/list`、`thread/read`、`thread/turns/list`、`thread/timeline/list`|初始化后有广播。O 做完读取和列举后两次退订均为 `notSubscribed`。`thread/read` 不主动加载，`loaded/list` 只列本运行时，历史读取可能有较高磁盘成本。|复用已有连接，按页、按 ID 读取。无需主动发退订来检查。|
|`thread/start`、`thread/fork`|创建者订阅，分叉后退订为 `unsubscribed`。|只用于明确业务。|
|已加载 Thread 上 `turn/start`|未订阅 O 发起成功，收到该轮 Turn 明细 0，退订仍 `notSubscribed`。|不借发起操作建立监听。|
|`thread/resume`|热路径加入运行时，冷路径加载并持锁，订阅明细。`excludeTurns:true` 只减返回体。首次输入前的尝试曾被拒。|拒绝用作全量订阅。|
|`thread/unsubscribe` 或连接退出|解除该连接明细订阅，最后订阅离开且持续非活跃才可能卸载。默认空闲宽限 60 秒，本实验设 2 秒。|不能替共用上游退订。只释放 Enhancer 自己创建的窗口监听。|
|窗口 `rpc.subscribe`、`scope.watch`|订阅 Desktop 已分发的通知、缓存字段或者原生连接对象。P 不依赖这些附加监听也能收主要事件。|可在受验构建内按需补盲。没有证据证明它为未加载历史建立了服务端明细订阅。|

[协议 / 源码 / 隔离] 未找到稳定或实验的通用 `thread/subscribe`、整个宿主的增量变更流、跨 App Server 的执行者定位或可供新连接续取所有事件的全局序号。**同实例可看到从未在本窗口打开的线程广播，不能据此发现别的进程刚写进同一 HOME 的所有变化。** `thread/resume` 可带模型、审批、工作目录、权限等覆盖，热重入还会发送目标状态、重放未决请求并给排队输入启动机会。参见[参数](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/app-server-protocol/schema/typescript/v2/ThreadResumeParams.ts)、[热恢复](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/app-server/src/request_processors/thread_lifecycle.rs#L1337)和[卸载条件](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/app-server/src/request_processors/thread_lifecycle.rs#L67)。未断言每次 `resume` 都会启动执行。

- **正常、等待、恢复、终止。** W 99–225，提供方发起真实 `request_user_input` 与受控 `echo` 审批。O 加入后补到相同请求号 0、1，A 独自作答或批准。提供方收到下一次请求后再放行。两次看板均为非终止已阻塞 v1 → 进行中 v2 → 待审阅 v3。W 230–271 单独发停止和异常。D 通过测试 RPC 停止两种等待，无本人点击证明，所以最终为已阻塞。`canArchive:true` 仅表示可进入原生检查，不能把它解释为允许无确认直接归档。
- **断开观察方、创建方和执行进程。** W 410–496，Y 退出，X 也退出，3 秒后虽无订阅者，O 仍读到运行。新连接 Z 没有开始事件，通过读取取得当前轮，加入后又过 62 秒仍活跃，放行后完成。另一次真正退出执行进程没有补写终态。U 的 4 个后来连接分别在执行、等待、结束、卸载阶段监听 200 ms，旧目标消息均为零，前三次加载表仍含 ID。不能把正常关窗等同于进程强退，亦不能把已知加载恢复等同事件回放。
- **顺序和可靠性。** [源码 / 隔离] 有单线程监听顺序和部分局部约束，如读回执通知可先于 `turn/completed`。多个连接、窗口、请求、落盘及投影之间没有已验证的共同全序。重复连接通知已见，`emittedAtMs` 可相同。传输有队列和过载处理，普通新连接未得到历史事件。`turn/completed`、排队输入或待答请求的专门补偿不等于完整事件日志。Remote Control 的[传输实现](https://github.com/openai/codex/blob/39d015fba8c5c9c732be87450a28062a3d51ca1f/codex-rs/app-server-transport/src/transport/remote_control/websocket.rs#L95)另有按流序号、ACK、有界缓冲及重发，未验证该层覆盖 Enhancer 消费、进程重启或断开的业务订阅。

### 实际进入 Enhancer 的路径

```mermaid
flowchart LR
    A[执行实例] --> B[Desktop 主进程过滤与转发]
    B --> W[同源窗口消息]
    B --> C[原生 RPC 通知和 threadStatuses]
    W --> R[preload 收包和连接换代]
    R --> O[60 ms 合并与定向核对]
    O --> Q[窗口既有客户端发只读请求]
    Q --> A
    C -. 可选的附加提示 .-> O
    X[另一个 CLI 或 SSH 实例] --> H[共享历史与索引]
    H --> Q
    L[管理账本变更] --> F[按 watchId 的文件通知]
    F --> W
```

[窗口 / 源码] `app.asar` 中 `app-server-host.js` 模块 `40994` 的配置经 `optOutNotificationMethods` 传给服务端，`thread/closed`、`thread/reverted` 处于排除集合。`item/completed` 没有被这层排除，D 额外回调可见。不能把缺失全部归因于同一过滤器。[静态定位脚本](../docs/research/codex-events-20261214/inventory.py)提供文件、模块与偏移。

[preload](../src/runtime/preload.ts) `117–184` 检查同源且 `source===window`，经 [connection.receive](../src/extensions/desktop/connection.ts) 处理连接和回执，再交给[原生发送观察](../src/runtime/board/native-send.ts)与[看板变化分派](../src/runtime/board/observation.ts)。它也注册了旧 IPC 名，但[正式注入器](../src/ui/entry/official/inject.ts)的通道表只含增强转发和云端通道，D 两窗调用旧 IPC 探针均为 `false`。正式入口的关键证据是同源消息和看板读回。没有逐次跟踪每个消息在生产分派器中的内部调用。

[窗口 / 推断] [窗口 RPC](../src/runtime/window-rpc.ts) 已读取 `iDH4` 的 scope、`PhR6.D` 目录、`l00C.VN` 连接对象、`Dgwo.V(...).sendRequest`。D 两窗确认该 RPC 对象就是 ready client 的 `rpc`。`type:host / threadStatuses` 在每窗有 41 次缓存回调，可提供 `conversationId`、`threadRuntimeStatus`、`resumeState`、`lastTurnId`、`lastTurnStatus` 等。`scope.watch` 可提示更换。释放窗口 2 的额外句柄后，后续改名仍有同源消息。以上是构建私有接口，需版本探测、断开清理与回退。未加载、淘汰、其他窗口缓存或到达较晚的摘要均不能授权。

## P2　从触发到发布，逐项取舍

### 为什么过去会闪，当前还可能在哪里闪

[源码 / 夹具] 旧版 `service.ts:590,1555–1625,1669–1806` 在服务创建时固定 `observationSince`。前 12 个有资格的候选中，只要 `updatedAt >= observationSince - 3` 就持续优先。服务跑一小时不会让条件自然过期。其他历史按上次检查顺序轮转，`historyPerPoll=20` 和 3 秒限制只管历史部分。活动或脏目标不受这 20 条约束。已有执行记录时，先读最新摘要，再读 Thread、重新取轮次和顺序，再读 Thread。一次核实常为 4 个 RPC。只按历史展示的记录可能只用一次。重复请求不是重试的同义词。

```mermaid
sequenceDiagram
    participant T as 刷新任务
    participant L as 本机与侧边扫描
    participant S as SSH 目录和账本
    participant V as 快照订阅者
    T->>L: 并发刷新主机
    T->>S: 活动目录后等待归档目录
    L-->>V: 本机扫描先完成，发布可见快照
    Note over S,V: 旧版可把未完成的 SSH 路由检查暴露成恢复
    S->>S: 核实共享路径、版本和归档意图
    par 后台复核
        S->>S: 四个工作者检查轮次
    and 侧边扫描
        S-->>V: 扫描先完成可再次发布
    end
    Note over S,V: 本版同代可信旧归列可暂存，只读且不能执行旧操作
    S-->>T: 逐条完成或明确失败
    T-->>V: 提交后发布，真正失败单条隔离
```

[本版服务](../src/extensions/service.ts) `936–1055,1334–1450,1934–2004,2349–2398` 先换入活动目录，同 epoch、分支身份和访问才可暂存已核实位置。SSH 路由等待本机阶段后才核对，归档收尾后的侧边扫描与轮次核对并行。`checkingCard` 对仍满足访问、账本、身份和读取条件的暂存卡保留旧列，在需要该投影时去掉状态凭据、优先级及项目修订，禁搁置和归档。已有真实错误、换代、分支冲突或读回失败不能走该路径。[操作等待](../src/extensions/service.ts)还要检查 `rechecking` 和当前目标。

|恢复数，按采样点次序|开始|SSH 归档读取暂停|SSH 轮次核对暂停|结束|
|---|---:|---:|---:|---:|
|S0 旧版，33 健康|0|31|4|0|
|S0 旧版，另加 3 条独立读取故障|3|34|7|3|
|S2 本版，33 健康|0|0|0|0|
|S2 本版，另加 3 条故障|3|3|3|3|

S0 第二行在第一次暂停区间还捕获一次恢复数 **35** 的订阅发布。这里是 2 本机健康、31 SSH 健康，故障另加在本机，冻结点是远端归档、详情和两侧加载表。旧线索的 `3 → 33 → 32 → 3` 未逐数重现，数据与并发节奏不同，已复现同一会话没有变化却离开原列的机制。S2 对计数变化发布和主动快照均无多余恢复。[浏览器回归](../docs/research/codex-events-20261215/receipts/dom.txt)验证 0/3 故障时看板和任务侧栏节点。[214 项相关测试](../docs/research/codex-events-20261215/receipts/tests.txt)覆盖弱观察、重连、事件重入、同秒换轮、旧键纠正等。不能由此断言日用问题消失。D 的回退、独立 CLI 和断线可造成真实证据缺口，须按 ID 和原因区分。

### 当前读链清单

[源码] [窗口定时器](../src/runtime/preload.ts)每 4 秒 `observation.tick()`，调用 `reconcile(true)`，通知合并 60 ms 后为 `reconcile(false)`。`collectDue` 从活动、缺检查和到期失败的候选中按序每主机最多挑 `historyPerPoll` 条。目录未建、时钟回退、超过 12 秒、目录通知、路由失效或新 ID 等会升级为 `refresh()`。到期以成功完成目录后的时间判断，定时器抖动会改变实际间隔。其余路径也要 `freshContext()`，无目标才返回。当前依然保留创建时的 `observationSince`，但[优先级](../src/extensions/service.ts) `1756–1843` 先检查通知、版本和稳定结果，旧条件只作用于未跳过的候选。

下表的「全刷」均指服务的主机扫描，不等于每次定时唤醒。默认值见[设置](../src/extensions/settings.ts)和 `service.ts:299–303`。成本按一次请求或页说明，多窗口会分别产生负载。时间为当前调度阈值，不是完成保证。

|对象和入口|当前触发、成本与不可直接复用的原因|删除后的反例|建议和最小范围|
|---|---|---|---|
|宿主发现 `discoverHosts`|全刷时重新读原生 ready 客户端目录。窗口 RPC 2.5 秒超时。旧渠道缺启动资料才可能做 `loaded/list(limit:1)`。|新 SSH 路由或同名新客户端漏掉。|启动、连接与路由变化时读目录，低频查漏。正常节拍不必探测所有端点。|
|连接和身份 `freshContext`、`verifyConnection`|有无工作都可能读账号，目录各阶段和写前再验。原生 RPC 还在发出及返回时对照客户端对象。|离线、换账号再切回或旧窗口迟到回执被采信。|复用窗口身份订阅作撤权触发，只合并同一代在途读取，保留操作前和提交时复验。|
|活动目录 `readActive`|全刷逐主机 `thread/list`，100 条/页，默认上限 100 页，`useStateDbOnly:true`，不扫描历史修索引。`cli/vscode/appServer/exec`，不限提供方。|从未打开的 CLI 新会话、首条输入迟到、旧会话消失或迁移未发现。|首次分页，已知 ID 用 `includedThreadIds` 按最多 100 条过滤。陌生写入靠重叠首页、分桶或轮转全目录。缺页不判删除。|
|归档目录 `refreshArchives`|每次全刷在项目和账本前读归档，完成后核对意图。普通 `thread/read` 对归档历史也可成功。|外部归档、撤销、恢复或后代变化后仍按活跃卡片操作。|首次、打开归档、原生结果、未决意图和目录差异时核对目标两侧，后台低频补全。保留写前原生资格。|
|宿主账本 `refreshTasks`、`checkNotices`|全刷和定向批都读 `heads`，列目录、读身份与认领。全刷可跳过已确认同版本，定向路径会重读相关版本内容。|另一窗口人工决定、同版本内容异常、账本替换或未决归档被覆盖。|监听正确 `watchId`，批读头、版本和认领。对相同写入可先比对执行头部，存在差异必须升级完整核实。监听失败、换代、异常时主动补验。|
|共享账本与优先级|相同标识的本机/SSH 全刷要临时随机文件跨端读回并清理。Remote Control 只查既有身份和共享探针。[优先级](../src/extensions/session-authority/priority.ts)独立列目录、看守卫并按版本复用值。|同 ID 的不同副本误归并。只监听任务库漏掉另一端优先级。|显示可按双端代次和同一身份暂存证明，失效即撤。写前保留实证。优先级单独失效和巡检。|
|轮次、输入与排序 `readObservedTurn`|先倒序 `turns/list(summary,1)`，普通历史结束可只给展示。完整核实时再次取页，已有前轮时每页 16 直至见前轮，默认最多 100 页。|同秒新轮、分叉或回退误继承上轮结果，旧表单仍可覆盖。|先读目标头。无变化的抽检可止于可信头部比较，有变化再补前轮顺序、输入和两端读回。不要直接拿第一次摘要替换核实区间内的读数。|
|执行确认 `inspectLifecycle`|目标 Thread 前后各读一次，之间取有序轮次和必要时间线。活动或账本非终态距上次约 4 秒可入队。全刷遇活动也会复查，非稳定项与通知绕过 30 秒缓存。|开始事件漏失、等待解除或运行时退出后永远显示旧状态。弱来源投影误写中断。|同端状态和轮次通知为主，长时间无消息时只核实仍在执行、等待或有冲突的目标。终止边界与更正保留。|
|稳定结果和历史预算 `stableRead`、`readHistory`|稳定结果寿命 30 秒，到期后等全刷选中。实时队列 4 并发。历史按序、默认每主机 20 次预算、3 秒内取得剩余超时。每个候选可能派生多 RPC。|纯事件遗漏和无时间差的外部新轮可能永不纠正。|取消固定近期名单反复做完整检查，改成按覆盖风险和最久未核实时间轮转轻量头部，分散到期，显式记录最老未核实年龄。|
|项目 `refreshProjects`|全刷 `project/list` 每页 100，开项目管理另核对路由别名、项目日志。|同名项目、根目录切换或远端项目变化导致误分配。|初次、`project/changed`、项目操作及打开面板读相关项目，低频查漏。项目变动不重扫执行。|
|侧边会话 [observer](../src/extensions/side-chat.ts) 和 [scan](../src/extensions/side-chat-scan.ts)|归档收尾后取原生关系及 `loaded/list` 每页 100。跳过已知主根，其他读详情追溯父链，共用父查询。并发 4，单读至多 3 秒、总窗口 6 秒，12 秒后会过期发布。非主根通知合并 150 ms。|只看主会话会漏掉独立运行或等待的附加会话，错误沿用已卸载分支。|加载、关系、状态通知驱动关联局部刷新。无 `closed` 时保留加载表差分。过期只影响侧边信息。|
|回复时间 [reply-sort](../src/extensions/reply-sort.ts)|仅开启最近回复排序且有 45 秒需求租约时进入历史预算。单条一次最多 3 请求，已完成条目的维护合计最多 3 请求。10 秒再查，失败 3.5 秒后可试。有历史候选时留约四分之一预算。|迟到回复、回退或新分支后排序长久错误。|按可见需求、轮次完成和分支失效取主会话回复，复用到新事实或低频抽检。关闭需求停读。|
|快照与 UI [controller](../src/ui/controller.ts) `741–768`|可见看板 4 秒检查，健康已订阅且 12 秒内有观察就跳过。收起暂停该轮询，窗口后台仍工作。任务侧栏订阅并可显式刷新。桌面普通读取 `desktopSnapshot` 验访问并取投影，公开 `/api/sessions` 还可 `reconcile()`。|缺初始值、漏发布、重挂或离线时永久残留。|可靠版本订阅下取消独立视图轮询，首次、跳版、重开、错误、重连再取。无订阅客户端保留按需补拉。不能把两个 4 秒计时器算成两次全量扫描。|
|失败重试与手动刷新|轮次失败或不确定第一次 `after=0`，下次合格唤醒可试，连续失败约 30 秒退避。版本读取异常也有 30 秒退避。状态、版本和新通知可提前核对。`/api/refresh` 还删除所有稳定标记。|一次失败变永久恢复，或反向让坏记录挤占健康历史。|分主机、会话、失败原因和观察代次退避。默认只重试失败项，明确全量刷新另行保留。成功后的抽检单独计量。|

**共享机制。** 窗口观察还唤醒 Chat / Work 本地被动检查。合并定时器前要分开它的访问撤销、未决回执和缓存生命周期，不得增加云端详情拉取，也不把 Codex 的归列或 SSH 权威移植给它们。官方窗口心跳承担控制器失联退役，与业务轮询分开保留。

## 实验 C　怎样少读而不失真

### 规模、历史预算与无依据回退

[夹具] S0 预热后把 `Date.now()` 前移一小时，快速连续调用 6 次 `service.refresh()`。S1/S2 额外逐条发 notice 并核实，模拟 18 次每次前进 4 秒的后台调度。S1 走旧版 `refresh()`，S2 走本版 `reconcile(true)`。S2 还分别测了一次手动全刷和一次定向唤醒。模拟时钟不改变真实 RPC 计时或 3 秒 `performance.now()` 预算。样本使用 `idle/completed` 固定合成轮次，真实账本文件。旧版 S0 与 S1 的区别在首批确认程度，后两者的人工版本值不要求相同。

|样本|S0 六刷详情|S1 / S2 后台 18 次详情|S1 / S2 后台 RPC 总计|S2 手动一次详情|S2 定向一次，总响应字节|
|---|---:|---:|---:|---:|---:|
|本机 1 近期|24|72 / 8|216 / 56|4|2,598|
|SSH 31 全近期|402|2,232 / 248|2,376 / 296|124|7,175|
|SSH 31 全较早|264|1,440 / 204|1,584 / 252|80|7,175|
|SSH 31，1 近期加 30 较早|276|1,512 / 208|1,656 / 256|84|7,175|
|SSH 100 近期|408|2,304 / 512|2,448 / 560|128|17,405|
|本机 300 近期|408|2,304 / 512|2,484 / 572|128|47,145|

- 这里「详情」只加 `thread/read` 与 `thread/turns/list`。S0 的 276 可分解为六次 `57+54+27+57+54+27`。31 条全近期时，12 条走完整核实，余 19 条各一次，单次 `12×4+19=67`。默认 20 条预算从来不是所有请求上限。S2 初次 31 条均显示 v1，逐条确认后 12 条仍 v1、19 条变 v2。已有展示与已有强终态不能混用。
- S2 单条前 6 次后台节拍详情 0，第 9 和 18 次各 4。全近期 31 条在这两个节拍各 124。混合 31 条分成 84、40、84。100 或 300 条每次最多看到 32 个不同目标，预算饱和不表示全体确认，更不能把 30 秒解释为最大陈旧时间。触发时未进入预算、重复活跃、目录失败和慢主机都会拉长间隔。
- 一小时后连续六刷，S1/S2 单条为 24/4，混合 31 条为 504/124。S2 300 条仍有 768 次。**不要用跳时后的六次同步调用推算持续每分钟流量。**
- S2 任一规模的单目标唤醒均为 7 个 RPC，1 次 `fs/readDirectory`、2 次 `fs/readFile`、2 次 `thread/read`、2 次 `thread/turns/list`。调用数保持，版本文件目录的响应体仍随规模增长。字节数按结果 JSON 编码计算，未测 SSH 加密、网络帧、服务端 CPU、历史页磁盘放大或真实远程延迟。

### 同一批执行上的候选对照

[隔离 + 夹具] C 每条路由各跑一次，另有[本机重跑](../docs/research/codex-events-20261215/receipts/repeat/compare.jsonl)。同一次内各策略并发观察同一主连接、同一初始完成轮，写入服务用独立测试账号目录，避免互改决定。空闲约 40.5 秒。活动约 18 秒，分发送、进入待答、回答后继续、完成。缺口约 2.3 秒，屏蔽全部推送直到一轮已经结束，再给补偿策略显式重取机会。独立进程另起一条线程，运行和完成后各留 16.7 秒。缺口只模拟消费端漏报，真正重连见 W/U/D。控制端发起时间、提供方闸门、回答、输出和落盘分别提供对照，延迟从控制动作至首次同 ID、同轮、同状态的新发布，含执行端处理时间。未测界面绘制延迟。

|策略|实际运行的代码与用途|
|---|---|
|`poll`|旧版生产服务每 4 秒全刷，刻意不送通知，隔离旧扫描本身。|
|`tick`|本版生产服务只留 4 秒 `reconcile(true)`，切断事件。|
|`board`|本版实际 [observeBoardChanges](../src/runtime/board/observation.ts) 加 4 秒节拍，向它送原始 App Server 通知。没有模拟 RPM 的每个过滤器，也未计 UI、原生上下文桥或 Chat / Work 成本。|
|`slow`|同 `board`，只把节拍改为 30 秒，服务内部 12 秒目录到期逻辑不改。|
|`events`|纯事件投影。按 Turn 和 active flags 更新，只有上轮 ID 时也套用状态。仅用来展示朴素方案的风险。|
|`hybrid`|定向只读原型。65 ms 合并，Thread 前后读、最新摘要，终态加读一项时间线。12 秒查活动和归档目录，比较更新时间、状态和已读 revision，对未决目标再读。只覆盖该单页样本，无账本写、授权、分支纠正或完整工具尾项处理。|
|`linked`|只给外部阶段增加已知执行端的 WS 观察连接，按状态广播触发相同定点读。两组均为本机回环连接，只计额外开销。无自动端点发现。|

以下每格是 **总 RPC / 详情 RPC**。该表把 `thread/timeline/list` 也算入详情。两组的请求数恰好相同。计观察者请求，排除测试控制操作、预热、建立连接和服务端推送，未完成 RPC 数均为 0。生产服务含账本 I/O 和写入，最小读原型只度量执行视角，不能把差额全部算成可删除成本。

|策略|空闲|本端活动|缺口补偿|外部进程|全程详情结果 B|单次详情中位 ms 本机 / SSH|
|---|---:|---:|---:|---:|---:|---:|
|`poll`|120 / 40|76 / 16|31 / 8|126 / 56|136,078|0.875 / 1.000|
|`tick`|16 / 0|27 / 8|20 / 4|39 / 14|26,066|1.055 / 1.110|
|`board`|16 / 0|98 / 32|27 / 8|46 / 18|63,330|1.010 / 1.055|
|`slow`|12 / 4|98 / 32|27 / 8|30 / 12|65,366|0.960 / 0.975|
|`events`|0 / 0|0 / 0|0 / 0|0 / 0|0|无读取|
|`hybrid`|6 / 0|15 / 13|8 / 4|12 / 8|23,297|0.900 / 0.930|
|`linked`|—|—|—|7 / 7|6,460|1.260 / 1.180|

`board` 空闲 40.5 秒恰落在两次目录扫描后、下次轮转前。S2 的更长窗口出现过期后的重读。不能推断零空闲成本。`slow` 这次减了目录请求，却没减少活跃期请求。单条链路中位值来自同机回环、并发竞争和短历史，不能外推 SSH 性能优势。

下表为 **本机 / SSH 毫秒**，四阶段按「发送、等待、继续、完成」排列。空缺表示该阶段内没有正确新发布。`tick` 继续阶段仍留着旧的进行中，未发出新的匹配发布。因此同时报告阶段末是否吻合，避免混淆未变化和新确认。

|策略|本端四阶段 ms|缺口后新轮 ms|外部开始 / 结束，按两组分别计 ms|7 阶段末不匹配或未知，两个样本各计|
|---|---|---|---|---:|
|`poll`|3549/3547，3117/3126，2641/2644，2214/2222|39.53 / 39.23|开始、结束都未正确归列|2|
|`tick`|3548/3547，—，—，—|41.50 / 42.02|开始缺失，结束 10548 / 10544|3|
|`board`|104/106，99/102，96/103，96/101|41.70 / 44.27|开始缺失，结束 10549 / 10544|1|
|`slow`|103/106，100/102，96/103，97/100|39.92 / 45.20|开始缺失，结束 12516 / 12516|1|
|`events`|6.83/6.43，5.26/4.18，2.44/1.04，7.36/8.74|—|开始、结束均缺失|3|
|`hybrid`|73/74，72/72，69/68，76/77|71.22 / 71.92|开始缺失，结束 6560 / 6555|1|
|`linked`|—|—|开始 76.59 / 76.10，结束 78.82 / 77.94|仅测 2 阶段，0|

[隔离] 错误的具体含义比平均数重要。`poll` 两组都把外部活跃轮错归已阻塞，完成后进恢复。`board` 与 `hybrid` 无法证明外部正在执行，均只显示恢复，`slow` 直到完成后才捕获。纯事件两组各把已结束的旧轮短暂拉回执行一次，本机 `41719.27 ms` 仍指向 `r2`，`41719.43 ms` 才改为 `r3`。这是记录级错投，不断言人眼能察觉。维护正确 Turn 绑定可避免这一种误报，补不回跨实例缺失。

已预热主会话在本端发送至整个实验结束期间进入恢复的次数，旧扫描本机 2、SSH 3，其他策略均 0。这一口径包含真实阶段变化期间的临时发布，不能全部称为无依据回退。**严格无输入变化的反例用前述 SSH 暂停实验判断**，旧版每个有无故障场景都发生一次整批离列并返回，本版均为零。`events` 的旧轮复活另计。

### 额外发现，账本写入唤醒了相同轮次

[隔离 + 原型 E] 本端四个阶段共写四版。提交后，账本 `fs/changed` 又把同一 ID 送入 `taskChanged → notice → checkNotices → observeBatch`，即使该版本刚已读回。E 不启动周期节拍，模拟受验 RPM 未转发 `item/completed` 的路径，每阶段等 920 ms，三套独立管理范围观察同一执行过程。最后刻意屏蔽原生执行通知，由另一个服务实例向各自同一账本写入 v6。下表不含模拟另一写端的成本。

|处理方式|四阶段总 RPC / 详情|四次发布版本|外部写入后|
|---|---:|---|---|
|现有分派|93 / 32|2、3、4、5|读到 v6，7 / 4|
|完全丢弃文件通知|65 / 16|2、3、4、5|仍为 v5，漏掉同列新轮|
|[只核实相同提交](../docs/research/codex-events-20261215/echo.mjs)|77 / 16|2、3、4、5|读到 v6，7 / 4。同秒竞争场景不安全。|
|[账本相同时再比对执行头部](../docs/research/codex-events-20261215/receipts/echo-tail.jsonl)|85 / 24|2、3、4、5|读到 v6，7 / 4。另跑同脚本，现行对照仍为 93 / 32。|

`verify` 只在绑定监听、唯一有关版本文件和本次已读版本吻合时，读目录头、身份及文件内容与本次读回值对照。四次 `proof` 均符合，省去第二轮执行核实，外来版本照常唤醒。[复跑](../docs/research/codex-events-20261215/receipts/repeat/echo.jsonl)也命中四次。但它没通过上面的同秒竞争。`echo-tail` 在每次相同回执后再查 Thread 身份与状态、最新轮摘要和用户输入 ID，与本次保存的读数比对。四次都吻合，省掉 8 个详情请求，`race-tail` 在不一致时确实升级核实。尚未联合验证提交前检查与写后抽检的总成本，也未验证乱序覆盖、同版本替换、并发认领和断线跨代。正式方案须绑定操作回执、完整版本、身份、代次、分支和脏标记，绝不把文件名相同或短时间内的所有事件当作自身回响。

### 其他变化依据的上限

- **R 47、61–72。** 两个同秒完成轮的目录对象深比较完全相同，观察实例没有对应通知，已读 revision 恰好不同。另一组仅标已读就从 `v11` 变 `v12`，随后新轮开始并停止仍为 `v12`。revision 能补一些漏报，单独使用同时存在假阳性和假阴性。`updatedAt`、最新已读位置、加载表和账本头均无「不变即执行不变」保证。
- **F 和 M。** 在已知同一测试 HOME 上，S 监听目标文件和所在日期目录，在执行、等待、回答、完成四个 720 ms 窗口都收到变更。`sessions` 根目录在这些窗口为 0。改名窗口三者均为 0，同日另建线程只命中日期目录。M 的普通模型第二轮开始和结束也各触发了 B、S 的目标文件变化。即使每次都收到，F 中观察端在执行、等待、回答仍是同样的 `notLoaded/interrupted`。这是失效提示，不能推断阶段。只建议在有现成授权和必要性时评估少量已知文件监听，路径可变、归档移动、跨日、非本地存储、事件合并和监听资源上限均要有回退。不递归监听整个 HOME，不把解析私有 JSONL 立为生产契约。

## 推荐架构与失效条件

**[建议] 继续沿用窗口服务、官方连接和 v2 账本。区分目录、执行、管理记录和展示四种变化。** 执行事实的来源可以随轮次迁移。宿主仍只提交一个有版本的生命周期决定。观察器不接管 Composer、原生项目、工作树、定时任务或归档流程。

```mermaid
flowchart TD
    W[窗口原生消息与连接变化] --> G[验证账号、文档、客户端和代次]
    F[账本文件提示] --> G
    T[首次、重连、超期、失败或显式刷新] --> G
    G -->|失效| X[立即撤销对应访问和在途资格]
    G -->|有效| Q[按主机与 Thread 合并原因和批次]
    Q --> D[目录增量与缺页补偿]
    Q --> L[账本身份、版本、操作和认领]
    Q --> A[已授权路由上的最新轮次与证据]
    D --> V[核实身份、分支、顺序和阶段]
    L --> V
    A --> V
    V -->|无变化| K[保留已确认投影]
    V -->|可信新事实| C[宿主按前版条件提交并读回]
    V -->|实际冲突或证据不足| R[单条恢复和受限重试]
    C --> P[向侧栏和看板发布同一版本]
    K --> P
    R --> P
    P --> U[用户操作独立复验目标、访问、版本和原生资格]
```

### 运行时最小读取集

1. **冷启动与换代。** 先装本窗口被动监听，再取主机目录、账号、账本头、未决操作、活动和归档页、加载 ID。订阅期间的变化保留到下一批。先核对当前可见、活跃、等待、未决和从未核实的会话，再按预算扩大到其余会话。对离线来源隐藏所有卡片，重连读取权威记录和最新事实后逐条恢复。缓存不能直接跨轮访问授权。
2. **正常变化。** 合并同一访问和身份证据下的事件，保存原因集合。已知目标在同一分支只查该头部。新 Thread 或归档变化用目标 ID 检查目录归属，缺输入前等待首发确认。标题、项目、侧边关系、回复时间各自失效。账本文件变化先核实版本、内容、身份与并发认领。同一写入且无其他脏原因时，仍需核对足以揭示并发新轮的头部。合并流式 token 与 Item 提示。
3. **活动事实。** 先用当前合法原生客户端核对，已配对的现有路由有矛盾再询问其他可用视角。活动证明要求同一最新轮和输入、稳定分支、无换代及 `active + inProgress`。确认状态跃迁时保留有序读回和前后校验。只有旧观察者的负证据时，无法确定仍在执行还是崩溃，停止自动写入。两个强观察冲突时再取双方当前头部，不能靠多数、谁最后返回或账本版本较大裁决。
4. **漏报。** 分别调度目录覆盖、活动无消息、未知重试、已确认历史抽检。对稳定历史按最久未检查、范围和实际成本轮转，在高频事件期间也保留公平份额。仅当一个界面投影的版本连续、有缺口检测且来源已覆盖时，才能完全去掉它自己的周期读。对于整个宿主，今天没有这样的证明。先保留现行兜底作为比较基线，再通过故障注入决定能否放宽。无证据支持设定统一的更长秒数。
5. **原生操作。** 编辑、搁置、恢复自动、发送、归档和撤销各自按目标、访问、版本、未决写入及原生条件重验。原生归档要查真实定时任务、确认窗口、子会话、工作树和导航，丢回执只查结果。仅执行未知时遵守[产品原则的归档条款](../docs/product-principles.zh.md#archive)，不能依据列、历史位置或等待状态一刀切。已有触发和提交不构成跨客户端原子事务。

### 确认复用、失效与恢复

|情况|展示处理|管理写入及恢复条件|
|---|---|---|
|同账号访问、客户端及双端代次、同账本、Thread、分支、输入、轮次与已确认版本，无脏原因|复用已确认位置、标题和最后确认时间。年龄用于排队。|历史确认不发放操作凭据。用户动作重新核实当前目标。|
|仅到巡检时间，或后台核对正在进行|无反证时保留上次完成投影。真正的阶段变化在提交期间允许原列只读。|受影响的旧操作等待或失效。后台成功且相同则不得加版，不把暂存态广播为恢复。|
|新输入、状态变化、未决请求、回退、新分支、版本差异|仅该 ID 或相关目录标脏。已有反证不能无限展示旧结论。|核实先前轮在当前分支的位置。证据不完整或两个强来源冲突时进入该条恢复，保留人工决定与历史标识。|
|身份、权限、客户端、连接或账本代次变化|立即撤回旧访问。来源离线时隐藏。在线但身份不明只按安全条件提供恢复线索。|废弃迟到结果，重新证明归属、内容和资格。切回相同账号也不能复活旧操作。|
|单条读取失败、空页与已知输入矛盾、持久化落后、进程异常退出|保留可发现性、上次确认与原因，不显示虚构中断。|分项退避和手动重试。出现新信号提前检查，读到可信当前轮和权威记录才恢复。不要用超时制造终态。|
|请求期间又有变化，或 CAS 失败|旧结果不覆盖新投影或更新人工决定。|取批次时移出当批 ID，后续事件进入新批次。写前再次核对身份与前版。冲突读回并按产品规则重新确认，业务操作不自动重发。|

```mermaid
sequenceDiagram
    participant N as 原生连接
    participant B as 窗口服务
    participant A as 可核实的执行端
    participant H as 宿主账本
    participant UI as 侧栏与看板
    N-->>B: 状态变化或新轮提示
    B->>B: 取当前批，保留下批入口
    B->>H: 核实身份、头和操作
    B->>A: 查目标 Thread、轮次、输入与必要边界
    N-->>B: 在途同 ID 又变化，进入下一批
    alt 弱端只见中断，执行端仍有同轮活动
        B->>B: 不提交弱终态，以执行端核对结果为准
    else 证明发生新阶段
        B-->>UI: 若需过渡，保留同代原列只读
        B->>A: 再查最新轮和输入，不符即废弃重排
        B->>H: 按前版条件提交
        H-->>B: 同一目标及结果读回
        B-->>UI: 发布确认快照
        H-->>B: 文件通知
        B->>H: 比对版本与内容
        B->>A: 检查最新头部，变化则升级完整核实
    else 无法取得执行证据
        B-->>UI: 单条进入恢复，保留上次确认和原因
    end
    B->>B: 仍有新批次则重核，不以旧成功清空
```

### 下一阶段的决策与验收

- **先验证并发正确性。** 先给调度记录触发原因、覆盖范围、每类请求数和响应字节、确认年龄、恢复原因和同轮假回退。将 `race-head` 扩成写前和发布前的双端竞争回归，再按 `echo-tail` 验证重复读取能否削减，保留新版本、认领和执行线索。对照正式入口，不按实验直连的事件全集开发。保留 0/3 故障、同秒新轮、断线重连及两个写端的反例作为回归。
- **保留账本并补强证据。** 现有 `observedOn` 已记录范围、账本、线程、访问、路由和 epoch。建议在运行时区分持有端活动、同实例广播提示、持久终止证明、弱历史和矛盾。保留分支/输入指纹、前轮关系、最后可信阶段与失效原因。确需跨重启解释冲突时，再为可持久证明设计字段和兼容迁移。不要把进程号、短租约、观察时间或未核实的客户端选择持久化成唯一执行者。
- **优先决定外部执行的发现时限。** 建议承诺本端近实时、独立进程最终核实。对没有合法执行视角的活跃阶段明确提示待核实。若要求其他设备和 CLI 的活跃、等待也接近实时，关键前提变为能可靠发现且无副作用地连到持有端，或官方提供宿主级持久事件流与回补游标。没有该能力时再加轮询也无法满足。需产品负责人确定多长的漏报发现窗口可接受、是否把跨设备近实时列为硬门槛。
- **回退是独立问题。** 建议沿用「缺有序证明先恢复」，单独验证原生回退成功凭据、被截断分支、人工搁置及新轮接管。没有因果证明前，不自动让旧轮改写人工决定。如果希望经核实的回退自动重建归列，需要明确截断后人工决定保留到哪一步。
- **接入依赖。** `scope.watch` 和 `threadStatuses` 可作为经构建验证的补充，暂不依赖它们保证完整性。若要把私有接口变成必需能力，还需要逐构建兼容性验证。独立后台进程、全量恢复、读取用户原始历史正文均不在建议内。

**[未知]** 未用真实云端付费模型或登录账号。长轮是 65 秒以上受控等待，不是同等时长的模型计算。未验真实独立 SSH 主机、跨物理设备、已配对 Remote Control、Mac/Windows 事件路径、生产网络延迟、普通关闭最后一个 Desktop 窗口的完整生命周期、大规模文件监听丢失率、超长历史及全部审批变体。临时客户端断开、受控进程退出和窗口强制换代各自有单独证据，不能互相替代。没有读取日用会话和账本，也没有把现场周期闪动判定为已经修复。

## 独立复核方法

### 只读复算

[材料目录](../docs/research/codex-events-20261215/)保留本轮独立采集的回执。`61409658` 记录实验和夹具，`c3240ee4` 记录真实构建与混合对照回执、摘要和[复算程序](../docs/research/codex-events-20261215/verify.py)。`ffc323de` 和 `b607baef` 分别补充同秒竞争实验与回执。[上一轮报告](codex-events-20261214.zh.md)仅用于对照。`verify.py` 按阶段重新匹配 ID、Turn、状态与时间，检查双进程、等待、强退、归并、两窗及文件提示反例，输出计数和中位数。它核对已保存的数据，不能代替重新跑客户端。

```bash
set -euo pipefail
lab="$PWD/docs/research/codex-events-20261215"
(cd "$lab" && sha256sum -c SHA256SUMS)
python3 -B "$lab/verify.py"
git diff --stat 1e7983ad..0055bf40 -- src/extensions src/runtime src/ui
git diff 0055bf40..HEAD -- src/extensions/{service,activity,lifecycle}.ts \
  src/extensions/desktop/connection.ts src/runtime/{board/observation,preload}.ts
```

### 从固定源码重新运行

在满足条件的专用 Linux 测试机，从仓库根目录执行。需要 Git、Node 24、可用的项目依赖或 npm 离线缓存、GNU patch、非 root 用户命名空间、OpenSSH 和相同 RPM 路径。先检查 [run.sh](../docs/research/codex-events-20261215/run.sh)，它只在临时目录复制上一轮有摘要的实验驱动并应用[本轮变化](../docs/research/codex-events-20261215/fixtures.patch)及[被动窗口对照](../docs/research/codex-events-20261215/passive.patch)。不对工作树应用这些补丁。`wire` 含超过一分钟的等待，`compare` 每次约 96 秒。不要在隔离器外直接运行暂存的 `.mjs`、`existing-daemon` 或强退场景。

```bash
set -euo pipefail
lab="$PWD/docs/research/codex-events-20261215"
mkdir -p state
work=$(mktemp -d "$PWD/state/codex-event-audit.XXXXXXXX")
mkdir "$work/out"
for rev in 1e7983ad 0055bf40; do
  mkdir "$work/$rev"
  git archive "$rev" | tar -C "$work/$rev" -xf -
  (cd "$work/$rev" && npm ci --offline --ignore-scripts --no-audit --no-fund && npm run build)
  BUILD_ROOT="$work/$rev" bash "$lab/run.sh" board >"$work/out/$rev-scale.jsonl"
  BUILD_ROOT="$work/$rev" bash "$lab/run.sh" wire >"$work/out/$rev-wire.jsonl"
done
export BUILD_ROOT="$work/0055bf40" LAB_PREVIOUS="$work/1e7983ad"
BUILD_ROOT="$LAB_PREVIOUS" bash "$lab/run.sh" primed >"$work/out/1e7983ad-primed.jsonl"
for mode in coverage daemon watch echo echo-tail race race-ledger race-tail race-head compare compare-ssh; do
  bash "$lab/run.sh" "$mode" >"$work/out/$mode.jsonl"
done
(cd "$BUILD_ROOT" && node --test dist/extensions/{activity,discovery,reply-sort}.test.js \
  dist/extensions/desktop/connection.test.js dist/runtime/board/{observation,window-stop}.test.js)
(cd "$BUILD_ROOT" && node --test --test-name-pattern 'the subscribed board and sidebar keep 33|the subscribed desktop board rechecks' acceptance/board-interaction.test.mjs)
```

本次新构建使用与锁文件相符的工作区依赖，旧版独立 `npm ci --offline --ignore-scripts`。浏览器用临时资料的 Chrome。复跑时间与事件合并受调度影响，按语义和实际计数比较，不要求逐行重合。`primed` 只用于旧版。`race-ledger` 另等 31 秒，这四组竞争实验先对齐秒边界，若主机较慢导致两次 `guard` 跨秒，校验会明确拒绝该次记录，应在隔离机重新取样。[账本通知](../docs/research/codex-events-20261215/echo.mjs)和[文件覆盖范围](../docs/research/codex-events-20261215/watch.mjs)可单独复核。

```bash
rpm -q chatgpt && rpm -V --noscripts chatgpt
/usr/lib/chatgpt/resources/codex --version
codex --version
git clone --depth 1 --branch rust-v0.177.0-alpha.2.1 --filter=blob:none --sparse \
  https://github.com/openai/codex.git "$work/upstream"
git -C "$work/upstream" sparse-checkout set codex-rs/{app-server,app-server-protocol,app-server-transport,cli,rollout,thread-store}
python3 -B "$lab/../codex-events-20261214/inventory.py" "$work/upstream" >"$work/out/inventory.json"
for bin in /usr/lib/chatgpt/resources/codex "$(command -v codex)"; do
  v=$("$bin" --version | cut -d' ' -f2)
  "$bin" app-server generate-ts --out "$work/$v/stable"
  "$bin" app-server generate-ts --experimental --out "$work/$v/exp"
done
diff -qr "$work/0.177.0-alpha.2.1" "$work/0.177.4"
```

[离线解码驱动](../docs/research/codex-events-20261215/decode.mjs)需要系统 Python 的 NumPy 和两个公开模型文件，先在隔离测试开始前取得并核对[固定摘要](../docs/research/codex-events-20261215/model.sha256)。只使用权重和词表，无远程模型代码。

```bash
export LAB_WEIGHTS="$work/weights"
mkdir "$LAB_WEIGHTS"
url=https://huggingface.co/HuggingFaceTB/SmolLM2-135M-Instruct/resolve/12fd25f77366fa6b3b4b768ec3050bf629380bac
for file in tokenizer.json model.safetensors; do
  curl -fLsS --retry 3 "$url/$file?download=true" -o "$LAB_WEIGHTS/$file"
done
bash "$lab/run.sh" decode >"$work/out/decode.jsonl"
```

D 和 P 另需 rootless Podman、本机已信任的 RPM 公钥、[这五个已签名包](../docs/research/codex-events-20261215/rpm.sha256)及预备好的 Fedora 45 图形验收镜像。包源分别为 OpenAI 官方 RPM 仓库和 Fedora 45 的 Everything / updates。`LAB_IMAGE` 可指定已核实的同等镜像，必须有空白普通用户 `tester`、原生应用依赖、Xvfb、D-Bus、Python、`getfattr` 和可用沙箱。镜像未随仓库分发，镜像 ID 见环境回执。容器只挂载实验文件、安装包和公钥，临时启动器及风险确认仅存在于容器。缺少条件时仍可运行其他组和只读复算。

```bash
export LAB_IMAGE=localhost/enhancer-smoke-fedora45:41126
export LAB_RPM="$work/chatgpt-26.1209.21633-1.x86_64.rpm"
curl -fLsS --retry 3 "https://persistent.oaistatic.com/codex-app-prod/linux/rpm/x86_64/${LAB_RPM##*/}" -o "$LAB_RPM"
mkdir "$work/deps"
repo=https://mirror.math.princeton.edu/pub/fedora/linux
while read -r digest path; do
  [[ $path = deps/* ]] || continue
  file=${path##*/}
  bucket=releases/45/Everything/x86_64/os
  if [[ $file = python3-libdnf5-* ]]; then bucket=updates/45/Everything/x86_64; fi
  curl -fLsS --retry 3 "$repo/$bucket/Packages/${file:0:1}/$file" -o "$work/$path"
done
for mode in passive desktop; do
  bash "$lab/run.sh" "$mode" >"$work/out/$mode.jsonl"
done
python3 -B "$lab/verify.py" "$work/out"
```

包仓库和镜像可能变化，应以固定摘要和签名核对。`state/` 下的本轮工作目录仅供本机复核便利，结论及统计可从提交的脱敏材料独立还原。未提交模型、RPM、账号资料、私钥、原生会话正文或账本副本。
