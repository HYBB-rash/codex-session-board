# Codex Enhancer 历史安装恢复工具 1.0.0

[English](README.md) | 中文

[离线工具](__main__.py)只处理旧安装。它不依赖产品代码，不启动或接管 Codex，不切换账本，也不参与授权或更新。所有备份均为 `cutover=false`。获得完整备份、成功恢复或已停写的声明，都不能授权旧写端接触新账本。

## 取得独立工具

从可信、已核验的 Git 版本单独获取 `recovery/`，用[构建脚本](build.py)生成可单独携带的 `kit.pyz` 及校验文件。示例从仓库根目录运行，使用新建的私有目录。也可直接运行 `python3 -I -B recovery --help`。维护人员使用本地 Python 3.10 以上和 SQLite 3.37 以上，Windows 输出要求 Python 3.13 以上。只用标准库，无需 Node、npm、网络、管理员权限或正在运行的看板。

```sh
umask 077
WORK="$HOME/enhancer-preservation-01"
mkdir -m 700 "$WORK"
KIT="$WORK/kit.pyz"
python3 -B recovery/build.py "$KIT"
python3 -I -B "$KIT" --version
```

先用独立可信渠道核对工具 SHA-256，随包校验文件只能检测传输损坏。当前没有对外发布的受信任签名包。工具格式、清单和安装回执均限版本 1。后续独立维护至少覆盖首次统一发行及其后两个稳定版本。有待核安装或未解决的可恢复故障时延长支持期，保留旧工具及对应摘要。

## 按用户和安装盘点

以原用户分别运行。先在各设备保存未提交草稿和附件，停止旧启动器、窗口、服务、CLI、MCP、计划任务和远端写端，核实没有自动重启。无法确认时只做隔离保全。使用本机规范绝对路径。`STATE` 指向本次安装的状态目录，`OTHER` 指向要比较的另一安装。用重复的 `--state` 补充自选、解包或开发目录，逐个处理 `reviewRoots`。每个远端在原机单独操作。不要按相同账号或线程 ID 合并。

```sh
python3 -I -B "$KIT" discover --state "$STATE" --state "$OTHER"
python3 -I -B "$KIT" inspect "$STATE"
python3 -I -B "$KIT" inventory "$STATE"
```

[识别器](receipts.py)校验登记路径、回执结构与可用文件摘要，不执行旧脚本。`sourceId` 绑定本机用户、状态路径与文件系统标识，只用于区分样本。历史副本、运行库和系统备份摘要均不能证明发布者或运行兼容性。缺件、损坏或未知身份时留存原件，停止退役。可读管理数据仍可单独救援。

|来源|核查与处置|
|---|---|
|Fedora 原地版|系统记录在 `/var/lib/codex-enhancer`，每个用户的数据在 `$XDG_STATE_HOME/codex-enhancer/in-place`，缺省根为 `~/.local/state`。系统回执只用于 `inspect`。|
|预览、试用、旧官方入口|核对 `$XDG_DATA_HOME/codex-enhancer/{preview,preview-rpm,cloud-board-trial,official,official-mac}/state`，缺省根为 `~/.local/share`。`pre-official-rpm.*` 及同名后缀仅为线索。保留 `test-app`、链接、隐藏事务和备份。|
|Mac 和 Windows|解包根的 `state/install.json`、`state/official/launch.json`、`launch.ps1`、`~/Applications/Codex 看板.app` 与桌面链接各自核对。自定义或重定向桌面须另行指定路径。|
|旧数据库与自选安装|单独盘点 `$XDG_DATA_HOME/codex-session-board` 和每个 `state/` 或 `session-board/`。另存自选配置，按配置的实际 `data_dir` 核查，工具不会自动跟随配置中的路径。|

## 保全范围与差异

[清单](inventory.py)保存受支持的全部管理文件原始字节。`members` 给出相对路径、类型、字节、摘要及适用的业务键摘要。`retained` 标明原地保留项。未识别项、旧状态和敏感字段必须人工核查。输出、清单和路径也含隐私，只能保存在安装树外受保护的本地存储。备份本身未加密。

|对象|处理|
|---|---|
|管理账本和工作区|保全配置、备注、项目绑定和操作、归档、Chat / Work 记录、目录、选择、同步断点、迁移绑定及历史快照。`board-offline.json` 和缓存只作存档。|
|主机修订与优先级|确认存储身份后可在 `inventory`、`backup` 和 Mac 两个命令中一致追加 `--host "$CODEX_HOME"`。仅收录范围化的任务修订、归档意图和确认、Session 优先级、身份及迁移限制。`diff` 的 `--host` 指目标端。|
|未决写入|`pendingByType` 分列云端、项目和归档。核实每项原生读回、版本、操作号和身份。缺少证据时持续冻结，不重发、不自动消解。修订断档和身份变化另列。|
|SQLite|保全主库、远端分库、WAL、回滚日志与已支持的附属文件。只对私有副本做 SQLite 快检和按表计数。没有跨库一致时刻保证，不支持在线热切换。|
|独立待办、附件和工作树|仅交[原保全工具](../src/migration/retirement.ts)及 `scripts/session-retirement.zh.md`单独处理旧待办、墓碑和附件。另行保全草稿、原生附件、检出内容、未提交改动和 Git 元数据，逐项确认可取回。|
|官方资料和程序|保留 `user-data`、`codex-home`、`xdg-config`、`auth.json`、钥匙串和原生偏好。禁止迁入官方目录或复制凭据。运行库、锁、服务令牌、安装凭证、日志和启动脚本留在原地，不进入恢复负载。|

## 备份、读回和恢复

为每个来源选用全新的 `WORK` 或不同的输出名。另存 `backup` 返回的 `sha256` 为 `PIN`，另存 `restore` 返回的值为 `RESTORED_PIN`。不得用待验证目录现算的值替代原始凭证。

```sh
python3 -I -B "$KIT" backup "$STATE" "$WORK/vault"
python3 -I -B "$KIT" verify "$WORK/vault" --sha256 "$PIN"
python3 -I -B "$KIT" diff "$WORK/vault" "$OTHER" --sha256 "$PIN"
python3 -I -B "$KIT" restore "$WORK/vault" "$WORK/detached" --sha256 "$PIN"
python3 -I -B "$KIT" verify "$WORK/detached" --kind restore --sha256 "$RESTORED_PIN"
```

逐步执行。`diff` 对已占用或无法核实的目标返回 2，列出处置差异或冲突。不得把该目标交给恢复命令。其他操作报错返回 1。零退出只确认命令成功，需逐项审阅 `issues`、`pending`、`retained`。缺少必要文件或权限时保留双方。恢复结果仅供在 `detached/isolated/` 核对内容、数量、业务键、版本、备注、优先级和数据库，不得接入在线流程。

[发布过程](snapshots.py)在目标旁的私有 `.enhancer-recovery-*` 目录写入、校验、复核来源并排他重命名。中断后保留所有暂存件，用同一参数重跑，从已验证来源重新生成。仅在完整核验且内容、来源与操作一致时复用已有结果。拒绝重叠、非空冲突、链接、硬链接、Windows 重解析点和 UNC。原件变动时另选新目标。工具没有合并、覆盖、递归清理或自动回滚到账本的入口。

## 平台退出步骤

### Fedora

先逐用户完成独立恢复。系统管理员在独占维护窗口核实 `installation.json`、事务阶段、包名和归属、`original.asar`、新旧补丁摘要、时间、权限、扩展属性以及当前程序与归档。`preparing` 须证明原件未变。`prepared`、`installed`、`removing` 必须核清补丁及中断阶段。遇到社区包、缺失、内容变化或占锁时保留全部证据并停止。工具不执行提权、改包或卸载。

原件或更新版已通过核验时保留。确认仍为旧补丁时由管理员通过可信 OpenAI 签名 RPM 和包管理器恢复，避免持有旧安装器锁。复验 `rpm -V --noscripts chatgpt`、原生图标、无 Loader。依[旧单元定义](../src/installer/in-place/watcher.ts)逐项核对 `/etc/systemd/user/codex-enhancer-upgrade-check.{path,service}`、所有者、完整内容和 `default.target.wants`、`graphical-session.target.wants` 链接。仅停用确认归属的登记，复核每位用户重载与下次登录。单列 `control`、`state/releases`、暂存、备份和自定义 desktop 文件，保留未知项，最后注销已核实的回执。预览版另行隔离已确认的入口和程序，原用户状态保持原位。

### macOS

在 Apple Silicon 上核对原件、旧副本和备份两套历史签名材料。先完成独立恢复并核实所有写端已停。运行 `mac-plan` 审阅目标，`CONFIRM` 取自该计划的 `confirm`。第二条命令会移动已登记的旧材料，须单独批准。

```sh
python3 -I -B "$KIT" mac-plan "$STATE" "$WORK/vault" --sha256 "$PIN"
python3 -I -B "$KIT" mac-isolate "$STATE" "$WORK/vault" --sha256 "$PIN" --confirm "$CONFIRM" --writers-stopped
```

[隔离流程](isolation.py)核对 `codesign`、官方资源封印、登记摘要及打开文件。旧 `Codex Enhancer.app` 和原件材料在同一卷排他移动至 `state/.retired-<回执摘要>/{copy,original}`。保留完整签名备份，或旧 ASAR 与签名元数据。中断后重验同一计划再继续。原件恢复以已验证的官方安装为准。工具不会重建可运行副本、重签或写入 `/Applications`。签名异常、原件缺失、`.mac-copy` 事务、混合备份或锁不明时停止。保留现场，通过官方渠道重新安装原版。

### Windows

用 `python3 -I -B "$KIT" shortcut "$STATE" "$LINK"` 单独核查每个 `.lnk`。[读取器](shortcut.py)只比对本地文件中记录的目标及参数，并给出脚本摘要。匹配不代表产权或脚本安全。无法解析、用户改写及默认链接一律保留。人工核对退出旧控制器、计划任务和脚本入口，保留应用执行别名、WindowsApps 和官方资料。私有输出依赖[本机 SID 和访问控制检查](ownership.py)，核验不通过时停止。

## 复验记录与缺口

```sh
python3 -B -m unittest discover -s recovery/fixtures -v
python3 -B -m unittest discover -s recovery -v
python3 -B recovery/drill.py "$WORK/new-drill"
```

2026-12-14，以 `59fc017b` 的[演练脚本](drill.py)在 Linux Btrfs、Python 3.15.2、SQLite 3.54.1 上实际写盘。4 项基线、31 项工具测试及 186 次独立 CLI 调用通过。`kit.pyz` 共 50,593 字节，SHA-256 为 `b6fa9f1e02b07c769eba7cf944492f6f6a5c88176643ca428cb1f22305dab60e`。新目录下的 `result.json`、各份清单、原始夹具、被中断暂存和恢复件可独立复查。每次运行的路径、文件系统标识和 SQLite 原始字节可能不同。

|演练|结果与范围|
|---|---|
|两个原地用户、RPM 预览、解包、Windows、两类 Mac、旧预览、试用、官方入口、RPM 前存档|11 套合成安装共 168 文件、34,255 字节。逐套复核原始内容、业务键和一项未决操作。独立读取了仅 WAL 中提交的记录。源树 454 个条目名称与内容未变。|
|每套备份和恢复|在第二个文件写入前强制终止，共 22 次 `SIGKILL`，旧暂存保留，目标未发布。重试、重复读回、占用、跨实例、缺件、篡改和错误摘要均按预期处理。|
|登记故障|系统与副本夹具覆盖缺件、损坏、摘要不符、异主及中断。Mac 双移动中断和快捷方式解析另有合成测试。未把异常登记作为写入依据。|
|仍受阻|未接触真实用户资料、原生 Mac 签名或 Windows SID、实际快捷方式、真实 RPM 卸载及物理掉电。两个用户目录在同一测试 UID 下，所有权拒绝另作单测。尚需原机验证、签名交付和逐范围停写证明。未开放新账本导入。|
