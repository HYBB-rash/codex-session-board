# Codex Enhancer 历史安装恢复工具 1.0.4

[English](README.md) | 中文

[离线工具](__main__.py)只处理旧安装。它不依赖产品代码，不启动或接管 Codex，不切换账本，也不参与授权或更新。所有备份均为 `cutover=false`。获得完整备份、成功恢复或已停写的声明，都不能授权旧写端接触新账本。

## 取得独立工具

**1.0.4 当前仅供受控交付验证，未正式签名或发布。** 工具是独立的 [Python zipapp](https://docs.python.org/3/library/zipapp.html)，使用 CPython 标准库和本机 SQLite 3.37 以上，无需 Node、npm、网络、第三方 Python 包、管理员权限或运行中的 Enhancer。恢复工具和产品单独取用，互不加载。Windows 需 Python 3.13 以上，Linux 和 macOS 声明下限为 3.10。使用已经安装并受信的解释器。

### 从已核验源码离线构建

维护者只需独立取出经核验的 `recovery/` 目录，在它的上级目录执行。选择全新私有工作目录，放在所有应用、数据和备份目录之外。Windows 使用普通用户的本地私有目录，按下方 Windows 示例替换 Python 启动命令。

```sh
umask 077
WORK="$HOME/enhancer-preservation-01"
mkdir -m 700 "$WORK"
DELIVERY="$WORK/recovery-1.0.4"
VERIFIER="$PWD/recovery/distribution.py"
python3 -I -B -S "$VERIFIER" build "$DELIVERY"
```

[构建与验证程序](distribution.py)在同卷全新目录写入并校验六个文件，成功后排他发布。`manifest.json` 绑定工具版本、格式、兼容要求、八个运行模块及 `kit.pyz`、`kit.pyz.sha256`、`distribution.py` 和两份指南的大小与 SHA-256。构建命令输出清单的 SHA-256，须在可信构建现场另存。仅构建 `.pyz` 可用[原构建脚本](build.py)。遇到中断保留暂存，使用不存在的目标重试，不覆盖旧包。

### 运行前核验

从独立可信渠道取得本版 `manifest.json` 摘要 `MANIFEST_PIN` 和可信校验器路径 `VERIFIER`。例如由组织管理的另一个受审渠道分发校验器和批准清单。源码自建时可使用已核验源码中的校验器和构建现场留存的清单摘要。`DELIVERY` 为仅含六项文件的本地目录，`WORK` 为本机新建私有工作区。下载件中的校验器只有在通过外部信任根单独核实后才能执行，禁止先运行待验脚本、随包二进制或自带更新器。

```sh
python3 -I -B -S "$VERIFIER" verify "$DELIVERY" --sha256 "$MANIFEST_PIN" &&
  KIT="$DELIVERY/kit.pyz" &&
  python3 -I -B -S "$KIT" --version
```

```powershell
py -3.13 -I -B -S "$VERIFIER" verify "$DELIVERY" --sha256 "$MANIFEST_PIN"
if ($LASTEXITCODE -ne 0) { throw "Unverified recovery package" }
$KIT = Join-Path $DELIVERY 'kit.pyz'
py -3.13 -I -B -S "$KIT" --version
```

必须得到零退出码和预期版本 `1.0.4`，否则停止。其余示例在 Windows 将 `python3` 换为本机 `py -3.13` 或已核验的更高版本。校验器只核实字节和结构，始终返回 `publisherAuthenticated=false`。随包 `.sha256` 可检测传输错误。若对方能替换整个目录，它也能替换清单和 `.sha256`。仅有这些文件或自行重算的摘要时不能建立信任。工作区须防止其他进程在核验后替换文件。

### 发布身份与安全更新

建议将每个不可变版本、源码提交、清单摘要、撤销状态和支持期限列在单独的恢复工具发布页。优先使用专用离线或硬件保护的签名密钥对清单做[分离签名](https://docs.openssl.org/3.0/man1/openssl-dgst/)，在独立受信渠道预置公钥指纹并分发受审校验器。签名文件另存于六文件目录外。先核对签名、公钥、产品名、准许版本及撤销信息，再用经认证的清单摘要校验交付物。自动构建身份也可用 [Sigstore](https://docs.sigstore.dev/cosign/verifying/verify/) 绑定确切签发者与工作流身份，需维护可信根与验证工具。当前未配置这些发布凭证，`publisherSignature=null`。开发提交签名不能代替发布者签名。

本版接受格式、清单和安装回执版本 1。建议独立维护至少覆盖首次统一发行及其后两个稳定版本，有待核安装或可恢复故障时延长支持。安全修复递增独立版本，发布已修复与受影响版本、摘要和撤销信息，密钥轮换需另行认证。离线使用前通过可信设备刷新批准清单，发现过期、撤销、旧版重放或密钥不明时停止，保留数据与旧版证据。在新目录验证新版本，用隔离数据复验后单独采用。工具不联网拉取更新，不触发商业授权，也不把安全升级当作切换授权。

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

仅支持已核验的本地固定 NTFS。工具先查[驱动器类型](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-getdrivetypew)及[卷文件系统](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-getvolumeinformationw)，逐级拒绝重解析点。私有目录依赖 [Python 3.13 的 Windows 权限处理](https://docs.python.org/3/library/os.html#os.mkdir)，复核当前 SID 和访问控制列表。UNC、映射网络盘、重解析点、混合权限和身份不明均应拒绝。须在已授权的 Windows 11 x64 主机实跑 `test_native_windows_user_disk_and_junction`，用普通用户核验真实桌面快捷方式及跨 SID 拒绝。原生未签收前仅限受控隔离测试。

## 复验记录与缺口

```sh
python3 -B -m unittest discover -s recovery/fixtures -v
python3 -B -m unittest discover -s recovery -v
python3 -B recovery/drill.py "$WORK/new-drill"
```

2026-12-14，运行代码 `fadc1c35`。1.0.4 的 `kit.pyz` 共 53,657 字节，SHA-256 为 `27bfefd893994a95926019ecbb89652ac40647daa6820a4ca0e2029c7226308c`。这是复验记录，不能作为信任根。工具测试共 47 项。Fedora 45 x86_64 的 Python 3.15.2 通过 46 项，跳过 1 项 Windows 专项。macOS 27.2.1 arm64 的 Python 3.13.5 和 Windows 11 x64 离线来宾的 Python 3.13.17 各通过 45 项，按平台跳过 2 项。Xcode 自带的 Python 3.9.6 低于声明下限。最低版本声明不代表已实测所有解释器。

1.0.1 增加 `window-v2`、混合签名材料及最低版本保护。1.0.2 修复 Mac 在 SQLite 检查中误拒绝系统临时路径的问题，仅将 `/var/folders` 临时区映射到 `/private/var/folders` 并复核私有目录。用户数据和输出路径逐级拒绝链接。Mac 请使用用户家目录中的私有工作区，以 `pwd -P` 核对物理路径。

1.0.3 解决 Windows 的路径和文件句柄对变更时间定义不同造成的误拒绝，两组时间分别前后核验。1.0.4 在 Windows 使用私有 DACL 检查，缩短暂存目录名，提前检查目标和暂存成员的 UTF-16 路径长度。出现 `shorter-private-output-required` 时换用更短的私有工作路径重试，禁止截短成员名或更改系统策略。构建时先将可信源码放在本地 NTFS 上。演练中已检查原生 SID、目录联接拒绝和临时 `.lnk` 内容保留。

[交付测试](test_distribution.py)在阻断网络及子进程后复验离线构建、校验、备份和恢复，拒绝替换归档、清单及侧车文件。[演练](drill.py)每轮调用 186 次独立 CLI，新目录中的 `result.json`、清单、暂存和恢复件可复查。

|演练|结果与范围|
|---|---|
|两个原地用户、RPM 预览、解包、Windows、两类 Mac、旧预览、试用、官方入口、RPM 前存档|11 套合成安装共 168 文件、34,255 字节。逐套复核原始内容、业务键和一项未决操作。独立读取了仅 WAL 中提交的记录。源树 454 个条目名称与内容未变。|
|每套备份和恢复|在第二个文件写入前强制终止，共 22 次，POSIX 使用 `SIGKILL`，Windows 使用进程立即退出，旧暂存保留，目标未发布。重试、重复读回、占用、跨实例、缺件、篡改和错误摘要均按预期处理。|
|登记故障|系统与副本夹具覆盖缺件、损坏、摘要不符、异主及中断。Mac 双移动中断和快捷方式解析另有合成测试。未把异常登记作为写入依据。|
|仍受阻|未演练真实用户退役、Mac 原件恢复、不同 SID 交接、真实用户桌面、RPM 系统卸载或物理掉电。用户布局在同一测试身份下生成。尚需原机验证、签名交付和逐范围停写证明。未开放新账本导入。|
