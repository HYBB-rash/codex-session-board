# 候选验收记录

兼容性维护的当前上下文、P0 持续保护项和 P1/P2/P3 待办见[维护上下文与待办](p1-compatibility-maintenance-backlog-20261219.zh.md)。该页只索引现有证据，不替代运行报告或发布门槛。

## Codex 注意力管理验收

### 语言与交互连续性

[产品原则](../docs/product-principles.zh.md)规定语言只影响呈现。先跑[语言、格式与异常回退](../src/i18n/core.test.ts)和[资源与边界检查](../scripts/check-locales.test.mjs)。[浏览器回归](board-interaction.test.mjs)以会话、项目和操作标识、读写次数及原节点验证连续性，再分别断言中英文显示。保留浏览器异常退出记录，即使页面已经显示通过。

在完成 `npm run build:core` 的 Fedora 隔离环境执行 `node acceptance/live/run-languages.mjs [RPM]`。交叉组合系统与官方界面语言，分别读回宿主文档、浏览器与增强界面，验证运行中任务、未发输入和手动覆盖。正常退出重启另用 `node acceptance/live/run-languages.mjs --restart [RPM]`，需要 `xdotool` 与 `gnome-keyring-daemon`。每组用同一隔离资料连续启动三次，分别核对手选与恢复跟随。立即强制终止曾同时丢失手选值与独立存储对照值，正常退出证据不覆盖该场景。

[窗口夹具](live/compatibility/language-fixture.mjs)使用官方资源、隔离身份与回环模型。真实登录、其他平台和新构建另验。原生控件的识别与增强语言分开验收，遇到新旧文字并存时核对操作是否仍可安全执行。

### 会话与执行

[远程会话共享执行服务首轮验证](remote-admission-20261224.zh.md)对照同机独立进程、无头终端和 Fedora 官方窗口，记录已复现的漏提醒及整机管理的未验条件。

[执行覆盖复核](execution-coverage-20261224.zh.md)记录跨进程找回等待请求的条件、丢失通知后的交接延迟和无法证明整机覆盖的反例。

以[当前归列与搁置规则](../docs/product-principles.zh.md#3-会话管理与执行事实)为准。[候选清单](candidate-map.json)关联自动回归，正式安装与账号现场证据按[发布门槛](release-gate.md)分别记录。

在同一官方窗口对照主会话、侧栏和看板。记录构建、所属范围、当前轮次、原生阶段及人工决定版本。外部观察进程可能看不到在途工作。测试使用独立资料，禁止连接日常窗口做写入演练。

1. 从未打开的历史和替换过历史文件的会话开始。检查筛选内每条会话只出现一次、能回到正确会话，缺少旧轮次时仍有入口。
2. 分别在两处尝试拖动执行中、待批准、待回答、失败和正常结束的会话。检查可投放目标、即时反馈及写入失败回滚。对照官方批准、回答、主动停止与旁聊失败后的主会话。
3. 搁置后分别保存原因和备注。阅读、改名、刷新、重启后复核。分别验证主动取消和新执行接管，再用原生编辑、回退、重发与重启排除旧决定复活。
4. 单独核验回复预览、新输入提示、归档及撤销、旧记录保留和重连后的迟到回执。合成账号、回环 SSH 和正式登录分别留证，平台间不沿用结论。

## 2026 年 12 月 16 日 Windows 核心流程验收

**GO，仅限下述 Windows 来宾、已登录的专用账号、本机 Codex 会话和单窗口试用。** 主工作区 `state/acceptance/windows-trial-20261216/` 提供双包、`README.zh.md`、`REPORT.zh.md` 和逐步证据。北京时间 03:38:24 开始，11:38:24 硬截止。原时钟和第一阶段材料保留在 `state/acceptance/windows-closeout-20261216/`。

固定 `1.1.80 / fecbb289ca14909652bb1d4f1c43df4b7efa0c77`，由本地 main 已合入的 Git 快照构建。主工作区 `state/acceptance/candidates/1.1.80/` 保留 `candidate.json`、`build.log` 和 `release-gate.json`。Windows 归档 `session-board-1.1.80-windows-x64.tar.gz` 的 SHA-256 为 `62bbde8987827255f2916e9487ce8f1c37ada3f0001f6e702e6624c43d6d21b7`。解包根目录的 `release.json` 含 355 个运行文件的逐项摘要。后续验收记录单独提交，不改变受测快照。

**调度反例与离线验证**。在 `e04a387e` 上仅换入[最终回归](../src/installer/official/launch.test.ts)。生产监督循环首轮发现一页，异步挂载读取 1100 ms，下一轮归属检查在第 1000 ms 进入。另两例分别在挂载读前、读后保留另一笔读取。三例均失败，原对端测试通过。`25f23560` 和 `cf30e8a5` 让[控制器](../src/installer/official/board.ts)与[挂载探测](../src/installer/official/launch.ts)等待读取结束后复验。候选检查在第 1100 ms、读取完成后进入，换主或换回执均拒接。读取 1.2 秒、首挂 90 秒、重连 30 秒及心跳期限未改。未复现真实 PowerShell 超时，两次旧停止仍未归因。

本地类型、lint 和文档校验通过，lint 与构建有警告。全套 1547 通过、14 跳过，公开测试 96 通过，Python 门槛 29 通过。三平台归档通过交付检查，187 项自动断言通过。[完整门槛](release-gate.md)退出 2，33 个现场组合和 24 个安装断言待验，`releaseReady=false`。主工作区 `state/acceptance/windows-closeout-20261216/` 的 `baseline-counterexamples.log`、`integrated-cf30e8a5.log`、`identify.json`、`unpacked.json` 和 `dist.sha256` 分别保留反例、合入复跑、交付物识别、独立解包与文件核对。Linux 隔离目录去掉测试、夹具和隐藏配置后已验证 CLI 帮助及运行模块加载。

### Windows 11 x64 来宾准备与夹具范围

KVM 普通用户桌面 10.0.26100，官方 Store 26.1212.2500.0。原归档不含 Node。另备 `windows/node-v24.23.0-win-x64.zip`，其中 `node.exe` 与[上轮运行时](../docs/research/official-window-login-recheck-20261215.json)摘要一致，来宾 Authenticode 有效。首次预检没有把整个 LocalAppData 认作私有目录，解包前停止。随后只新建并核验了用户私有的 `%LOCALAPPDATA%\CodexEnhancer`，未更改现有目录权限。

第一阶段在该目录固定运行时和候选，复核 355 个文件、SQLite、`detect`、默认资料及无本次启动回执的 `status`。调度夹具 7/7，模拟读取 1112 ms，下一次核验在第 1113 ms 进入。控制、快捷方式和连接组通过 24 项，跳过 2 项 Mac 测试，含真实回环监听和连接两端。路径及账本组 10/10，写入限临时夹具。该阶段结束时原装进程仍在，信任未变，测试介质已弹出。回执在上述收尾目录 `windows/stage01.jsonl` 和 `windows/stage02.jsonl`，后者 SHA-256 为 `82b7a2b30fb419259328c47eec08f2d19d209be855bb1a31d0c0528a93c51b68`。在收尾目录执行 `python3 -B verify-phase1.py` 可离线复核。

### 同一 Windows 归档的真实单窗口证据

运行及恢复见[随包说明](../scripts/package-install.md)。在上述试用目录运行 `python3 -B verify.py` 可离线交叉核对。`evidence/field-index.json` 的 SHA-256 为 `c4945778fbb7932f96947ddf47e03ceb9b2f6e7f392f32e280fce8c7aaafa6ee`。以下编号对应 `evidence/field/` 下按时间保存的 JSONL。原始记录和观察脚本在主工作区 `state/acceptance/windows-core-20261216/`。

| 环节 | 来宾现场结果 | 编号 |
| --- | --- | --- |
| 安装与接入 | 普通用户在私有 NTFS 目录安装。两次从同一桌面「Codex 看板」启动，官方 PID 9832、10776 分别独占回环端口 58019、52598。`status`、`official check`、连接两端、侧栏和实际看板均相符。 | 01–04、10 |
| 本轮唯一写入 | [原专用会话](official-window-login-20261215.zh.md#业务结果)的账号、来源、本机、身份和已完成轮次一致。通过「调整」选择「待处理」，保留 23 字原备注，追加一个空格和 `[CE-1216-80]`，仅一次提交。操作 `6532877f-5b2d-82b2-8b62-d687abceb4d2` 与预期一致，版本 2 → 3，输入版本 1。 | 05–07 |
| 冷启动与导航 | 先退役增强且完整退出，核实旧进程、控制器与监听消失。冷启动前后均从空白原生首页打开看板，读回同一条决定和备注，点标题返回同一会话，复核浮层和原生主界面。 | 08–10、13–14 |
| 有界观察 | 两次实例累计挂载约 20 分钟。冷启动后的只读核验遇到 `GetOwnerSid` 对另一 PID 返回 `not-found`，旧挂载退役，同一控制器复验后 19.167 秒内重挂同一文档。未再次写入。保留该次中断，不推定此前两次停止的原因。 | 09、11–15 |
| 恢复 | `stop` 后旧桥拒接且增强界面消失。仅撤销本轮新增确认，文件菜单完全退出后从注册原图标打开默认资料。原进程与监听均消失。PID 复用经创建时间和会话区分。保留双包和快捷方式，重新解包的 931 个文件与实装副本一致。 | 15–18 |

保留未通过的中间检查。02 账号菜单未立即收起，03 复核已关闭再继续。11 的读取落在重挂间隙，12 观察器误选初始条件后停止，13 重新确认当前归属。16 原版界面尚在加载，旧 PID 数字被复用，17 和 18 均复验了同一原版实例与进程身份。现场结论只覆盖这个窗口与观察期，实体机、多账号、多窗、其他平台和商业发行仍未签收。

## 既有验收索引

[macOS 与 Windows 登录和 Session 闭环验收](official-window-login-20261215.zh.md)中的 Windows 1.1.77 只读往返与 Mac 1.1.78 挂载和恢复只适用于原候选。[三平台复验与独立恢复交付](official-window-convergence-20261214.zh.md)保留上轮现场结果，按[发布门槛](release-gate.md)逐平台签收。[第一阶段交接](official-window-phase1-20261214.zh.md)保留上轮结论。[冻结基线](official-window-baseline-20261214.zh.md)固定旧实现和已知缺口。副本、原地安装、禁用沙箱的历史报告不能用作当前签收。

目标行为统一按[产品原则](../docs/product-principles.zh.md)验收。当前门槛直接运行生产代码测试、交付物检查和真实环境证据，不加载独立参考模型。
[发布收尾](product-release-final-20261214.zh.md)记录后续实际交接、旧写端核查、条件回执和放行缺口。
[全产品收敛验收](product-convergence-final-20261214.zh.md)记录 0.9.80 的执行资格、同轮纠正、性能、数据保全、双平台实测与未放行项。
[会话生命周期架构验收](session-architecture-20261210.zh.md)和其他版本记录保留当时的实现、结果与缺口，只用于历史追溯。
[工作 1 会话生命周期验收](work-1-session-lifecycle.zh.md)记录转换表、正式写入边界、回归索引和本机隔离实测。
[工作 2 本机权威提交](local-host-commits.zh.md)记录双进程竞争、丢回执重放和原生标题读回。
[工作 2 跨路径权威核验](cross-route-authority.zh.md)区分本机与 SSH 的隔离实测、路由模拟及未验路径。
[历史会话兼容与恢复验收](history-20261215.zh.md)记录 27 条 Mac 隔离副本、Fedora 原生窗口、首次扫描与 320 秒请求对照。[English](history-20261215.md)
[Codex 事件、执行权威与轮询复验](codex-events-20261215.zh.md)对照 0.9.26 和 1.1.21，核对同轮冲突、签名 RPM 双窗口、独立 CLI、SSH、离线模型和账本写入后的重复读取。[上一轮调查](codex-events-20261214.zh.md)保留早期行为和实验依据。
[工作 3 运行时隔离](runtime-isolation.zh.md)记录服务所有权、重载清理、无界面观察和退出重启。
[工作 4A 会话目录验证](session-directory.zh.md)记录各来源的身份和首条发送边界。
[工作 4B 断线与逐条恢复复验](work-4b-recovery.zh.md)记录旧回执的到达顺序、归列读回与空轮次反例。
[原生三模式联合验收](native-integration.zh.md)汇总三版 Desktop、双入口、操作回执、各会话来源和未验条件。
[官方模式菜单与会话连续性](native-modes.zh.md)记录隔离窗口的菜单、原生分区及执行中轮次读回。
[侧栏与看板开合](native-drawer.zh.md)记录不同窗口尺寸下的还焦、服务实例与原生执行轮次。
[浮窗与三模式验收矩阵](native-interactions.zh.md)按界面模式和会话来源区分真实窗口、模拟回归与未验组合。
[窗口交互与执行连续性](interaction-boundary.zh.md)记录三份官方 RPM 的 Escape 中断对照、编辑保护和三模式联合复验。

[12 月 2 日架构审查回执索引](architecture-receipt-20261202.zh.md)列出受验提交、原始回执路径、命令对应日志和干净打包补验。维护规则的独立查找场景见[走查记录](maintenance-review-20261202.zh.md)。

[源码职责与概念审查](source-organization-20261202.zh.md)记录七个目录的依赖、试点选择和实际修改场景。[维护规则历史回执](maintenance-receipt-20261202.zh.md)核对了上一阶段七批文档的提交、原始日志和最终提交的干净构建补验。

[共享账本和窗口重入回执](board-ownership-20261202.zh.md)关联多进程写入、同文档替换 preload 和官方窗口重连的反例、合入提交及隔离验收。

[架构概念续审与验收](concept-boundaries-20261202.zh.md)记录本轮逐项保留的理由、TODO 选择和读取状态的简化，以及最终受验提交。

2026 年 12 月 2 日，Linux 候选 `caef4751` 从原生编辑器保存 TODO，再从卡片运行。本机与 Linux SSH 的普通模式均从默认快速切到标准，保留 `low`；计划模式分别在本机和远端原生工作树采用快速，保留 `high` 和 `medium`。四次均在目标主机查到一轮、一条匹配客户端消息 ID 的用户消息。原始回执文件为 `candidate-caef4751-four-modes.json`，按次保存项目、最终目录、建会话设置及宿主首轮记录。本机使用回环模型服务，SSH 连接同机另一 Unix 账号。自动回归见 TODO 启动与恢复测试（`90495545:src/extensions/todo/service.test.ts`）和[卡片浏览器验收](board-interaction.test.mjs)。

`candidate-map.json` 登记共享操作、CLI 入口、交付目标和现场证据。`fixture` 表示已有覆盖该项的隔离夹具，`partial` 表示已有证据但仍有待核验断言，`pending` 表示尚无绑定的候选证据。共享操作执行 HTTP 与 MCP 的合成回执对照，各操作仍需核对表中记录的业务断言。

[原生试装包](../README.md#从源码生成内部试装包)单独检验菜单、首次授权、停用和卸载。下方命令检查工程归档所用的运行文件。正式签收还需要与同一候选及安装实例绑定的现场证据。

```sh
npm run build:core
node acceptance/check-candidate.mjs --open
node --test dist/compat/entrypoints.test.js dist/migration/legacy.test.js \
  dist/installer/paths.test.js dist/installer/release/store.test.js dist/runtime/registry.test.js
```

清单检查核对操作登记哈希、清单完整性、证据路径和测试名，并打印待核验项。真实宿主证据要从受测候选安装件复验并记录。Fedora 的原生移卡证据适用于记录中的检查点。

[原生归档](../docs/product-principles.zh.md#archive)按来源复验。`bash acceptance/live/cloud-probe.sh --native-archive` 使用断网 RPM、临时资料、回环模型和专用本机会话，核对取消、停止、定时任务移除、归档、撤销、导航、草稿及恢复。`--obligations` 在原装渲染器内模拟 Work 会话和网络回执，点击官方撤销。`--completion` 与 `--continuous` 核实 Work 回复的归属及完成时序。隔离回放不能证明真实登录权限。历史报告中等待、移交或缺少终态一律禁归档的结论不再用作门槛。

[Work 本地管理验收](cloud-management.zh.md)分别统计管理、执行和原生操作覆盖。历史记录中的「旧来源」指当时来源字段为 `null` 的会话。双来源测量只用于追溯对应版本，不计入现行 Work 验收。
[终态修复与验收](https://github.com/HYBB-rash/codex-session-board/blob/116d2232a26a258b3871b9a401cb94f906d2b273/acceptance/chat-work-completion-fix-20261214.zh.md)记录请求绑定、后台核对和 34 轮断网回放。12 月 14 日四次复验涵盖连续候选与登录限制、重启与跨窗口纠正、缺省字段的原生成功判定、首次核对前的瞬时信号、回执恢复与双入口模拟派发。
[回复终态识别调查](https://github.com/HYBB-rash/codex-session-board/blob/116d2232a26a258b3871b9a401cb94f906d2b273/acceptance/chat-work-completion-detection-20261214.zh.md)对照真实分支、官方日志与账本，复现回复时间缺失、后台漏读和同轮失效，并列出最小修复的验证条件。
[被动管理覆盖调查](https://github.com/HYBB-rash/codex-session-board/blob/116d2232a26a258b3871b9a401cb94f906d2b273/acceptance/chat-work-coverage-20261213.zh.md)记录登录窗口的分层覆盖、原生后台分支、操作资格反例、隔离重启及方案取舍。
[客户端缓存探查](cloud-client-probe-20261212.zh.md)记录两份隔离构建的验证范围，以及真实登录窗口的本地目录、缓存覆盖和内存看板分列结果。

## 旧模型断言的处理

| 旧断言范围 | 处理结果 |
| --- | --- |
| 状态名称、运行阶段、终态时间和无归因中断 | 迁移到 `src/extensions/activity.test.ts`、`cloud-activity.test.ts` 和 `discovery.test.ts`。现行规则要求终态证据完整，无归因中断保留待核对。 |
| 用户输入 ID 的排序、助手输出变化和未加载输入 | 迁移到 `src/extensions/activity.test.ts`，由 `turnInput` 的生产实现直接验证。 |
| 人工选择、后续阶段、版本冲突和重启恢复 | 已由 `public-operations.test.mjs`、`shared-ledger.test.mjs`、`discovery.test.ts` 和 `title-sync.test.ts` 覆盖。 |
| 查看、重启和恢复不产生额外写入 | 由公开入口、账本并发和服务重开回归直接检查持久文件及写入次数。 |
| 持久标题前缀、标题重试队列和直接原生移列 | 与现行产品原则冲突，随旧模型删除。现行标题保留完整正文，生命周期写入使用受保护意图和真实读回。 |
| 40 个抽象状态、13 个事件、520 条边及其锁 | 仅服务旧参考模型，连同独立适配器、夹具、证据和契约锁删除，不建立新的影子模型。 |


[桌面侧栏未归列会话](task-sidebar.zh.md)记录了隔离窗口的复现步骤和检查结果。

## 原生 Composer

在独立受控机器上从官方入口和增强入口分别验回原生输入、编辑、附件、首发、审批、停止和工作树。必须保留原装宿主及完整沙箱。历史 Composer 和侧栏脚本只用于追溯，不能执行其中复制宿主或关闭沙箱的步骤。

在装有已登记官方 RPM 的 Fedora 上执行 `npm run build:core`，再用普通用户运行[项目归属回归](live/run-project-draft.mjs)。`node acceptance/live/run-project-draft.mjs 63480` 从看板选项目并等待 63.48 秒再发送。`node acceptance/live/run-project-draft.mjs --native` 直接从原生输入页发送，核对宿主项目为空时的标签和筛选。两种方式使用隔离资料、模拟账号和本地模型，日志和截图保存在命令输出的临时目录。

[原生窗口验收回执](composer-native-20261208.zh.md)记录两套官方构建的行为复验、独立接入实验和提交索引。

[构建静态分析回执](composer-build-analysis-20261208.zh.md)记录两套官方 DEB 和对应 Fedora RPM 的索引、差异和原文定位。

## 原生侧栏与会话布局

[能力盘点](sidebar-layout-inventory-20261208.zh.md)记录原生入口、分区、导航、布局和生命周期的现有边界。[官方构建差异](sidebar-layout-builds-20261208.zh.md)关联两份索引及原文。[真实窗口与试点结论](sidebar-layout-native-20261208.zh.md)记录任务侧栏迁移、独立开发实验和收敛范围。

## 原生 Navigation / Layout

[现场回执](navigation-layout-native-20261208.zh.md)记录同一候选在两份官方构建上的导航、浮层和资源释放。
[构建回执](navigation-layout-builds-20261208.zh.md)关联原文索引与定位依据，[架构审查](navigation-layout-architecture-20261208.zh.md)记录共同机制和独立 Agent 实验。

## Fedora RPM 兼容性

核对官方仓库签名、发行身份、文件指纹和升级前后差异。[Fedora 现场记录](official-window-fedora-20261214.zh.md)包含只读命令、受控机器前提和待验项。

[41732 与 51550 的适配验收](fedora-rpm-20261223.zh.md)记录同名导出含义变化、项目草稿与定时任务的反例，以及隔离窗口、启动检测和打包检查各自覆盖的范围。

### P1 原生模式与抽屉

从干净的本地 main 运行[维护入口](../scripts/compatibility-maintenance.mjs)。保留已准入的升级前签名 RPM；`--baseline a455f0cb` 仅用于重演下述历史故障。

```sh
node scripts/compatibility-maintenance.mjs run --reference-rpm "$REFERENCE_RPM" --discover \
  --published-archive "$DISTRIBUTED_LINUX_ARCHIVE" --published-sha256 "$PUBLISHED_SHA256"
```

后两个参数由维护者证明该稳定包已实际发行，摘要须来自独立发布记录，不能现场从待验文件计算。无此凭据时同时省略；仍可做工程验证，不能用源码、安装清单、Git 标签或工程候选推定发行。内部文件摘要只能验证内容，不能证明发布者身份。

由普通用户按需触发。需 Fedora x86_64、Node 24、可用的包缓存或网络、RPM、Python SQLite、Bubblewrap、Xvfb、Openbox。候选交互回归需要 Google Chrome 或 `BOARD_TEST_BROWSER` 指定的兼容浏览器；仅委托维修时需要已登录的 Codex CLI。默认检查本机官方安装。`$REFERENCE_RPM` 指向已验收的参考包。升级前加 `--discover` 验签仓库并下载，或用 `--target-rpm FILE` 指定新包，均可用 `--target-sha256 HEX` 固定预期值。目标不同于参考包时，验证发行包或本机选中的增强层也需要签名目标包。同版本须同包，拒绝回退；签名不承诺仓库新鲜度。

`--force-agent` 仅供 P1.5 实证使用：即使故障也可由确定性 profile 解决，仍要求生成真实 Agent 任务。控制器可以登记已核验的 RPM，但 Agent 不能修改 profile、准入清单、发布门禁或测试标准；调用、回执和补丁仍须经过外部审计。

[实验准入](../scripts/compatibility/rpm-lab.mjs)不同于正式启动。只在私有命名空间的 RPM 数据库副本安装、核验，不运行包脚本。历史参考与目标各用自己的安装归属。窗口按普通用户运行，资源和对应数据库只读，使用空白资料、模拟身份和回环模型。隔离通过或生成 `admission.json` 不授权访问正式资料。原安装未准入时继续从官方图标打开。

[维护结论](../scripts/compatibility/decision.mts)分别记录源码、发行版、本机运行时。桌面转交在无授权、无官方可执行文件的隔离目录验证，不能替代运行时窗口。退出 0 时仍要区分无需更新与候选待审；退出 3 按范围补证、升级到已有发行版或查看回放；退出 2、无终态、输入变动或校验失败均不可采用。发行版通过时不重复维修；只有发行版失效而源码通过时，直接验证未改动源码的归档。

保留同一私有状态及其签名输入。[组合](../scripts/compatibility/catalog.mjs)从未拒绝的在审意图重算，不叠加历史 Git 补丁。可重复加 `--include-rpm FILE` 补充较早的签名构建，或 `--from-proposal SHA256:RUN_DIRECTORY` 关联其他实验。现行候选中的目标和显式补验版本是后续维护的回归范围，即使该次交付不改源码。

关联传递回归义务和拒绝，不传递资格；拒绝整包也会否决其中新增的登记。拒绝映射后仍须回归该版本，但不得经其他组合重新提出已拒编辑。封存与复审时同时保护关联来源；遇写入冲突先阻塞，避免交叉等待。未显式关联的状态不共享账本，不得换目录规避拒绝。补验旧包不是把物理客户端降级。目标和补充版本均影响是否需发布；本机动作针对目标。中间已装版也须出现在交付回归中。

每个完整交互有英文原生窗口和另开的中文窗口。后者使用官方翻译与[受控的离线语言输入](live/compatibility/language-fixture.mjs)，不能代表登录用户的语言下发，不能触发维修。模式与快捷键症状需由原适配器和已加载工厂交叉复现；维修 Agent 不得改验收。探针变化须重放失败与正常对照；[回执负控](../scripts/compatibility/receipt-controls.mjs)必须继续拒绝缺失或错误的证据。不能解释时保留人工复核。

单独保管终端输出的目录和报告 SHA-256。先读 `summary.md`，使用原提交、同一 Node 和完整状态（含 `observations/`）复核。只有 `engineeringReview=current` 可审查现行候选，不是发布授权。旧版回执只在原控制器复核。排除阻塞原因后原命令加 `--retry-blocked`，不要清理任务归属或挪用旧输出。

```sh
# 中断或异常时只读诊断，不授予审批资格
node scripts/compatibility-maintenance.mjs inspect --run-dir "$R"
node scripts/compatibility-maintenance.mjs audit --run-dir "$R" --report-sha256 "$H"
# 仅在拒绝候选时
node scripts/compatibility-maintenance.mjs decline --run-dir "$R" --report-sha256 "$H"
```

[隔离回退演练](live/compatibility/recovery.mjs)须在拒绝之前用 `node acceptance/live/compatibility/recovery.mjs "$R" "$H" "$NEW_PRIVATE_DIR"` 运行。它要求本机有可用的旧增强层，物理客户端仍为已核实的参考版（历史回放则为签名目标版）。在临时安装内验证损坏识别、切回和停用；不能据此在已升级的客户端强行启用旧版。

[首轮](p1-compatibility-20261216.zh.md)的静态歧义不等于运行故障。第二轮在 `1fc9704f` 固定控制器、桌面入口和选中安装，使用 21633 → 21740 的真实隔离窗口、临时身份与回环模型。原始回执在本机 `~/.local/state/codex-enhancer/compatibility/runs/`：

- `1797582023929-cpo8F3`：双版通过，无需更新。桌面入口 1.2.14-local 转交给 1.2.23-local，目标窗口须另验实际选中版本，不能用源码结果替代。
- `1797582023409-7jTKdT`：在生产基线 1.1.80 复现菜单只剩两项。一次 Codex 维修后，独立源码和隔离安装的 Linux 归档均通过双版回归。在上述干净提交用 `audit --run-dir <目录> --report-sha256 103081c07e3a3ae930640d14cbcbc92b3e994c3425b7f3e032ee2914e56a23fe` 核对，仅供历史工程审阅。该回执早于 Ctrl+K 实机断言，不能代替新版控制器复验。
- `1797582024432-JUkBQa`：42035 验签通过，启动器拒绝，未启动，行为未知。

本机 `~/.local/state/codex-enhancer-p1-20261218/` 下，`selected-at-risk/` 保留漏报旧安装的反例，`negative-matrix/` 保存越界与故障模拟，`recovery-1fc9704f/` 记录隔离安装损坏后恢复原版本、撤下失效入口并打开官方原版。早期回执索引见 `e79e49fe`。

**范围反例**：`~/.local/state/codex-enhancer-p1-finish-20261218/initial/red-state/` 以旧控制器和未发布的 22330 适配树重新运行真实隔离窗口，本机选中版本明确拒绝，审计仍误判无需审核。相同补丁的复验见 `s1/green-unpublished/`：发行未知、本机需升级。该目录下的发行基线均为独立测试夹具；`bound/fedora-guest/` 另以原始工程归档、旧安装载荷、离线来宾核实两种升级顺序。

**复验边界**：同一收尾证据目录的 `s2/ab-then-c/`、`s2/ac-fill-b/` 与 `bound/after-upgrade/` 从三种顺序得到同一归档。保留 `reliability/` 中未定位到具体任务的 Chrome SIGILL 及两次外层 143；`s4/install-b4eee11d/` 在语言夹具写入前失去文档确认，`probe/startup/` 二十次只读观察均未复现。不得据此宣告完全稳定。

**早期静态反例**：12 月 18 日按需验得 `26.1215.22330`。仓库主索引由 gzip 变为 zstd，RPM 6 的 `OPENPGP` 有签名但 `RSAHEADER` 为空，直接解包也不再可靠。维护端可独立验签并静态读取；模式与命令工厂未变，入口换名，受测源码在夹具中未查询菜单。当时未启动该构建。不能据此直接登记摘要或沿用窗口权限。

**连接反例**：旧回放 28 次中 3 次失去归属证据，抽屉超时可被收尾异常覆盖。短命的 `rg` 可能在采样后关闭继承的描述符，不是重新解包有效的证据。三次 Ctrl+K 前后均须取得新心跳。首次错误、后续异常和清理分开记录；[同一套接字复核](../src/installer/README.zh.md)不按进程名豁免。未取样的旧故障无法逐例归因。

本机 `~/.local/state/codex-enhancer-p1-field-20261218/` 下，`observations/duplicate-compare.log` 用真实套接字延迟返回同一采样，修复前误拒，修复后重证两端。`phase1/stats.json` 记录 `7455193d` 的 21633、21740 源码与隔离安装归档，2 组串行、8 组双并发，40 个窗口首次通过，未重试。`phase1/history-compare.json` 记录历史维修两轮调用 1、0 次，复用提案而非验证，12 个窗口均为新实例。

**私有安装反例**：只挂载应用目录时，窗口内 RPM 查询仍会报告日常安装。自 `664177e7` 同时核实对应数据库。上述 `codex-enhancer-p1-field-20261218/phase2/` 的 `runtime-rpm.log` 留存反例，`owned-candidate/` 是 42035 真实窗口：归属正确、命令已注册，但菜单缺少 Enhancer；日常入口仍不准入。`negative/` 区分损坏签名、旧摘要冲突和缺失非入口资源。

**适配边界**：控制器从签名清单与唯一入口生成候选[构建登记](../scripts/compatibility/enrollment.mjs)，不能由 Agent 编辑。只在观测到模式或命令缺失且证据足够时授予对应的[映射表达式](../scripts/compatibility/adapter.mjs)。上述目录中 `phase3/upgrade-third.log` 为 42035 确定性适配，`phase3/agent-modern.log` 为同一官方包与人为损坏的生产映射。两者均复验安装包；前两次确定性试验被独立门禁拦下，见 `phase3/upgrade-{first,second}.log`。

**首次盲测未通过**：`blind/freeze.json` 固定 `2c46ef24`。21740 → 22330 的 RPM 6 验签及私有安装通过，真实菜单缺项。自动登记使菜单恢复，但 `blind/state/runs/1797595152815-wUK5LP` 在重挂复验阻塞，无候选。原断言把滚动节点更换当作宿主更换。配对取样见 `debug/lifecycle.json`：旧版销毁滚动节点，新版将其停放在不可交互的隐藏区；延长隐藏时间不改变该事实。

**已知构建复验**：`7412d34c` 要求旧宿主消失、增强节点实际脱离、唯一新宿主接管同一节点，并分别核对滚动节点销毁或移交。两次产品补丁相同，无 Agent 编辑。`postblind/state/runs/1797595951621-dVX0KX` 通过双版源码与归档回归，仅待审。两处 RPC 工厂变化另以[原生轮次读回](live/compatibility/native-turn.mjs)核对，不实际停止任务。拒绝、旧版退化及安装损坏见 `phase3/faults/all.json`；临时安装恢复与官方原版启动见 `phase3/recovery-after/`。

**门槛变化**：自 `e92750ac` 还须核实原生停止观察器属于当前连接。`final/historical-boundary.log` 与 `final/prior-repair-recheck/` 记录同一历史包的双版差异：1.1.80 在 21740 的本机专用 RPC 路径明确不绑定观察器，菜单恢复仍须阻塞。历史成功不能继承为新资格，禁止为重演而给 Agent 开放停止策略。`final/discover.log` 记录 1.3.1 从签名仓库重新取得 22330 并通过这一门槛，不计入首次盲测。

**升级顺序**：同一证据目录下 `handoff/fedora-guest/trial-03/serial.log` 与 `handoff/after-upgrade/trial-04/serial.log` 记录离线 Fedora 45 试验。官方先升级时旧启动器也拒绝更新，须从[新版解包目录](../README.md)更新。两台构建机对同一任务生成相同载荷，归档却带各自的用户名，见 `handoff/after-upgrade/archive-difference.json`。维修包固定归档属主；比对仍以实际整包摘要为准，不替代安装归属检查。

**首轮身份反例**：`replicated/series/statistics.json` 的 40 个窗口中有 1 个首次读到空轮次，原记录缺请求身份。`readback/cause.json` 在 22330 复现：标题生成可比当前会话早 100 ms 携带同一段输入。提示词命中不能证明当前任务已开始；只认主会话被挂起的模型请求，首次及后续 RPC 必须是它的唯一轮次。改后 6 个诊断窗口中 4 个辅助请求先到，均通过。

**待解决**：P1 已签名但未登记的版本仍须人工审核并交付产品，独立更新准入数据需要签名、反回退及撤销机制。未识别的行为、模块或适配位置仍阻塞。P2 其他能力与平台另验。真实登录、正式安装及[发布门槛](release-gate.md)不由本实验替代。

## Fedora 双入口

原生图标必须保持不变，增强图标只能从当前已验证的发行目录启动。先完全退出再切换入口。分别复验 SELinux enforcing、Wayland 和 X11。社区版和真实默认用户资料要单独核对。

## macOS 官方窗口

[Apple Silicon 现场记录](official-window-macos-20261214.zh.md)包含真实签名、回环监听与连接检查。不得借用其他应用或降低沙箱条件。

## Windows 官方窗口

[Windows 11 原生现场清单](official-window-windows-20261214.zh.md)覆盖激活、双栈、账户、快捷方式和双控制器账本。[CI](../.github/workflows/windows-launch.yml)不替代交互桌面。

## 候选与现场证据

```sh
python3 -B scripts/board-candidate.py build --ref HEAD --version "$(node -p 'require("./package.json").version')"
```

`board-candidate build` 从指定 Git 提交的干净源码构建并测试，将三份工程归档、摘要、构建日志和 `candidate.json` 写入 `state/acceptance/candidates/<version>/`。同一版本目录已存在时拒绝覆盖。按[发布验收](release-gate.md)核对原始附件和同一版本的三份归档。汇总只接受显式指定的证据来源，不再自动导入历史副本回执。独立恢复工具另按[保全指南](../recovery/README.zh.md)验收。
