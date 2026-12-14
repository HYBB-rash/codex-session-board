# 候选验收记录

目标行为统一按[产品原则](../docs/product-principles.zh.md)验收。当前门槛直接运行生产代码测试、交付物检查和真实环境证据，不加载独立参考模型。
[发布收尾](product-release-final-20261214.zh.md)记录后续实际交接、旧写端核查、条件回执和放行缺口。
[全产品收敛验收](product-convergence-final-20261214.zh.md)记录 0.9.80 的执行资格、同轮纠正、性能、数据保全、双平台实测与未放行项。
[会话生命周期架构验收](session-architecture-20261210.zh.md)和其他版本记录保留当时的实现、结果与缺口，只用于历史追溯。
[工作 1 会话生命周期验收](work-1-session-lifecycle.zh.md)记录转换表、正式写入边界、回归索引和本机隔离实测。
[工作 2 本机权威提交](local-host-commits.zh.md)记录双进程竞争、丢回执重放和原生标题读回。
[工作 2 跨路径权威核验](cross-route-authority.zh.md)区分本机与 SSH 的隔离实测、路由模拟及未验路径。
[Codex 事件与执行权威调查](codex-events-20261214.zh.md)记录同轮多进程冲突、正式 RPM 双窗口和 CLI、稳定期重读与恢复区闪动，以及事件驱动对照实验。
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

```sh
npm run build
node acceptance/check-candidate.mjs --open
node --test dist/compat/entrypoints.test.js dist/migration/legacy.test.js \
  dist/installer/paths.test.js dist/installer/release/store.test.js dist/runtime/registry.test.js
```

清单检查核对操作登记哈希、清单完整性、证据路径和测试名，并打印待核验项。真实宿主证据要从受测候选安装件复验并记录。Fedora 的原生移卡证据适用于记录中的检查点。

[Chat 和 Work 本地管理验收](cloud-management.zh.md)分别统计管理、执行和原生操作覆盖。
[Chat 和 Work 终态修复与验收](chat-work-completion-fix-20261214.zh.md)记录请求绑定、后台核对和 34 轮断网回放。12 月 14 日两次复验分别记录连续候选的漏判与登录限制，以及重启、跨窗口、迟到纠正和看板与侧栏的模拟原生派发。
[Chat 和 Work 回复终态识别调查](chat-work-completion-detection-20261214.zh.md)对照真实分支、官方日志与账本，复现回复时间缺失、后台漏读和同轮失效，并列出最小修复的验证条件。
[Chat 和 Work 被动管理覆盖调查](chat-work-coverage-20261213.zh.md)记录登录窗口的分层覆盖、原生后台分支、操作资格反例、隔离重启及方案取舍。
[Chat 和 Work 的客户端缓存探查](cloud-client-probe-20261212.zh.md)记录两份隔离构建的验证范围，以及真实登录窗口的本地目录、缓存覆盖和内存看板分列结果。

## 旧模型断言的处理

| 旧断言范围 | 处理结果 |
| --- | --- |
| 状态名称、运行阶段、终态时间和无归因中断 | 迁移到 `src/extensions/activity.test.ts`、`cloud-activity.test.ts` 和 `discovery.test.ts`。现行规则要求终态证据完整，无归因中断保留待核对。 |
| 用户输入 ID 的排序、助手输出变化和未加载输入 | 迁移到 `src/extensions/activity.test.ts`，由 `turnInput` 的生产实现直接验证。 |
| 人工选择、后续阶段、版本冲突和重启恢复 | 已由 `public-operations.test.mjs`、`shared-ledger.test.mjs`、`discovery.test.ts` 和 `title-sync.test.ts` 覆盖。 |
| 查看、重启和恢复不产生额外写入 | 由公开入口、账本并发和服务重开回归直接检查持久文件及写入次数。 |
| 持久标题前缀、标题重试队列和直接原生移列 | 与现行产品原则冲突，随旧模型删除。现行标题保留完整正文，生命周期写入使用受保护意图和真实读回。 |
| 40 个抽象状态、13 个事件、520 条边及其锁 | 仅服务旧参考模型，连同独立适配器、夹具、证据和契约锁删除，不建立新的影子模型。 |

`live/` 存放工作区的真机验收工具。用 `python3 -B acceptance/live/board-accept.py --help` 查看 Mac 副本验收入口，运行记录和日志写入 `state/acceptance/cli-runs/`。

[桌面侧栏未归列会话](task-sidebar.zh.md)记录了隔离窗口的复现步骤和检查结果。

## 原生 Composer

使用[安装入口](live/composer/run-installed-composer.sh)和[隔离副本](live/composer/run-native-composer.sh)验证普通原生输入、编辑、附件、首发恰好一次、审批、停止和工作树。只在专用账号与目录操作。区分客户端已接受请求、持久轮次和看板状态。历史 [Fedora 编辑器回执](composer-native-20261213.zh.md)用于追溯旧行为。

[原生窗口验收回执](composer-native-20261208.zh.md)记录两套官方构建的行为复验、独立接入实验和提交索引。

[构建静态分析回执](composer-build-analysis-20261208.zh.md)记录两套官方 DEB 和对应 Fedora RPM 的索引、差异和原文定位。

## 原生侧栏与会话布局

[能力盘点](sidebar-layout-inventory-20261208.zh.md)记录原生入口、分区、导航、布局和生命周期的现有边界。[官方构建差异](sidebar-layout-builds-20261208.zh.md)关联两份索引及原文。[真实窗口与试点结论](sidebar-layout-native-20261208.zh.md)记录任务侧栏迁移、独立开发实验和收敛范围。

## 原生 Navigation / Layout

[现场回执](navigation-layout-native-20261208.zh.md)记录同一候选在两份官方构建上的导航、浮层和资源释放。
[构建回执](navigation-layout-builds-20261208.zh.md)关联原文索引与定位依据，[架构审查](navigation-layout-architecture-20261208.zh.md)记录共同机制和独立 Agent 实验。

## Fedora RPM 兼容性

以 OpenAI 官方仓库 `openai-chatgpt` 的 `chatgpt` x86_64 RPM 为构建来源。用 `rpm -Kv` 核对签名和载荷，用 `rpm -qp --dump` 与解包文件逐项比对[登记指纹](../src/installer/official-rpm.ts)。社区重打包及 DEB 缓存不能作为 RPM 验收依据。适配后先用打包的看板运行本机会话验收，再安装到日用客户端。测试镜像须信任经核对的 OpenAI RPM 公钥。准备一个与目标宿主同版本的 Fedora Podman 测试镜像，镜像需要有非 root 用户 `tester`、Codex RPM 的运行依赖、Xvfb、D-Bus、Node.js 22、`curl`、`jq` 和原地安装所用的系统工具。

将目标 RPM、看板归档及同名 `.sha256` 放在同一目录。以下命令使用当前工作区的验收脚本，在断网容器及全新的临时用户目录中安装并启动指定版本。

```bash
podman run --rm --pull=never --network=none --user 0:0 \
  --security-opt label=disable --security-opt seccomp=unconfined \
  --volume "$PWD/acceptance/live:/suite:ro" \
  --volume "$ARTIFACTS:/artifacts:ro" \
  --entrypoint /usr/bin/bash "$FEDORA_TEST_IMAGE" \
  /suite/fedora-rpm-smoke.sh "/artifacts/$RPM_FILE" "$CODEX_BUILD" \
  "/artifacts/$BOARD_ARCHIVE" "$BOARD_VERSION"
```

脚本给隔离窗口提供合成账号上下文和本机连接通知。会话列表由候选包的 preload 向实际 RPM 的 App Server 请求，通过看板的 `/api/sessions` 核对结果。脚本核对运行中的两个版本，并要求本机会话扫描完成、有当次启动后的成功时间且无读取错误。空白配置返回零条会话可以通过。窗口虽能打开但请求超时、只读到离线快照或一直未能读取都会以非零状态退出。真实登录、远程会话和写入操作仍由相应现场用例验证。

## Fedora 双入口

2026 年 12 月 12 日，使用本机 `rpm -V chatgpt` 核验的 `26.1209.21633-1` 和官方签名与载荷校验通过的 `26.1209.22210-1`。两版未修改的程序在独立用户、进程和回环网络命名空间中启动，使用临时身份与 Xvfb。验收脚本提供启动回执，正式窗口桥接均读回 `connected` 和 `scanComplete`。未覆盖日用账号、KDE 图标点击或管理员原地安装。

[隔离副本](live/sidebar/run-native-sidebar.sh) 使用回环模型和参数 `<Desktop 版本> 1 1`，两版均有完整通过记录，覆盖侧栏、会话读写、新建、归档与恢复、多窗口重载及卸载还原。曾在恢复后打开会话或归档时超时，补充恢复后读回，仍有一次打开浮窗超时，重跑通过。当时的两个构建尚未适配原生 TODO 编辑器。

用相同候选在隔离用户下分别启动官方和增强入口，检查重复启动、协议回调、KDE Wayland 窗口归属以及普通 Composer 的发送、编辑和停止。

用受控会话核对主机独立性、四态与原生归档，从网页、CLI 和 MCP 读回同一记录。复验新装、旧补丁升级、兼容回退、未知 RPM 拒绝和卸载，逐项记录原件与恢复哈希。

## Windows 官方窗口

[Windows CI](../.github/workflows/windows-launch.yml)在推送和拉取请求上检查构建、启动约束和快捷方式创建。受信任的候选版本在独立 Windows 11 x64 虚拟机上复验，使用已登录的官方 Codex 和专用 SSH Linux 测试主机。

1. 通过官方图标登录，准备一个本机会话和一个 SSH 会话。按[安装说明](../README.md#windows-11-x64-官方窗口接入)创建看板快捷方式。普通窗口仍运行时，快捷方式应提示先完全退出。
2. 退出 Codex 后打开看板快捷方式。从侧栏打开看板，用主机下拉菜单切换本机与 SSH 主机，核对两个测试会话。用受控测试会话核对打开，并按已验证的会话归属与操作资格核对管理写入和归档。旧候选的原生分区与改名用例保留在对应历史记录里。
3. 再次使用快捷方式，核对 `official status` 中的应用进程保持一致。运行 `official stop` 后核对官方窗口仍可使用。

## 候选与现场证据

```sh
python3 -B scripts/board-candidate.py build --ref HEAD --version 0.3.32
python3 -B acceptance/live/board-accept.py doctor --host macbook --scenario native-turns
python3 -B acceptance/live/board-accept.py collect --candidate 0.3.31 --gate
```

`board-candidate build` 从指定 Git 提交构建并测试，把两份归档、SHA-256、测试日志和 `candidate.json` 写入 `state/acceptance/candidates/<version>/`。同一版本目录只能发布一次。`collect` 默认查找该清单，也可用 `--manifest` 指定。已有 `run` 支持同一候选清单，在当前 Mac 原生轮次夹具支持的候选版本上运行。

`doctor` 读取已有隔离 Mac 副本。要检查原生远程移卡，使用 `--scenario native-move --target-host-id <原生主机 ID> --thread-id <专用卡 ID>`。完整检查需要该副本已经运行并开放回环调试端口。可用 `--profile` 指定隔离副本，`--remote-python` 指定远端解释器，`--ssh-control` 复用已有 SSH 控制连接。

`run` 和 `doctor` 支持 `--temporary-key`。它为 Fedora 发起的验收连接签发一次性文件密钥，可配合 `--ssh-control` 复用一次初始授权。 [批量验收示例](../scripts/gui-test.md#临时-ssh-文件密钥)

`collect` 从 Mac `native-turns` 回执生成逐项凭证，并默认导入现场目录中的 `live-<version>.json` 历史凭证。可用 `--import-evidence` 改为导入一份或多份指定凭证，附件路径相对于现场记录目录。输出 `collected-<version>.json`，列出已通过、失败、缺证和冲突。`--gate` 从已核对的 Linux 候选归档解包运行正式发布门槛，并另存 `collected-gate-<version>.json`。退出 `2` 表示仍有待验项，退出 `1` 表示证据或测试失败。
