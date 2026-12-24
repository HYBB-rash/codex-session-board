# Codex Enhancer 会话看板

中文 | [English](#english)

Enhancer 管理真实的 Agent 会话。从左上角模式菜单中的 Enhancer 或当前构建的独立看板入口打开。每条会话保留自己的身份、执行事实、管理状态和归档记录。Codex 由所属主机管理，ChatGPT Work 的决定保存在当前安装。来源、模式、执行位置和权限分别核实。见[产品原则](docs/product-principles.zh.md)。

**当前为官方窗口工程验收版。三个目标平台均未签收。** 使用日常资料的用户请继续从官方图标启动。原装 Codex 管理登录、执行、项目、工作树、远程连接与原生交互。Enhancer 只通过独立入口在已核实的官方窗口中提供会话管理。现场限制与复现步骤见[验收索引](acceptance/README.md)。

## 从源码生成内部试装包

在仓库根目录用 Node.js 24 执行 `npm ci --include=dev`，然后执行 `npm run build`。每次成功构建都会在 `state/installers/` 新建一个目录，放入本机安装包、`trial.json` 和 `SHA256SUMS`。安装包携带专用 Node，官方客户端须另行安装。仅编译和跑工程验收时用 `npm run build:core`，`npm test` 也只编译工程。

Fedora x86_64 可以一次收回三包。先在 SSH 中配置可直连且主机密钥已核实的 Apple Silicon 主机，以下示例的 `macbook` 是本地别名。

```sh
CODEX_ENHANCER_MAC_BUILDER=macbook npm run build:all
```

[构建程序](scripts/distribution/build.mjs)在 Fedora 生成 RPM、用 NSIS 交叉打包 Windows 安装器，只发 Mac 构建脚本、原生助手源码和运行文件到指定主机的临时目录。它在 Mac 上验证助手、解包自检并核对回传摘要。三包齐全后才生成交付目录。安装、发布和现场验收独立进行。

Mac 暂时离线时，已取得[核验助手](scripts/build-mac-listener.sh)的 Fedora 构建机可用 `npm run build -- --stage`。若编译目录中没有助手，先让 `CODEX_ENHANCER_MAC_LISTENER` 指向 Mac 编译的 `mac-listener-arm64`。本次输出包含 RPM、EXE 和单独的 `macos-arm64-build-input.tar.gz`。该压缩包仅供制包。把文件传到可信的 Apple Silicon Mac，独立比对摘要后解压，在解压目录运行 `Build.command`。它会重新编译核验助手并比对，生成 PKG 和摘要，不执行安装。

- Fedora 需要 `rpm-build`、`rpm-sign`、GnuPG、`desktop-file-utils` 和 `bsdtar`。Mac 需要 Apple 命令行开发工具。Windows 打包需要支持 amd64 Unicode 的 NSIS，已测 3.12，`MAKENSIS` 可指定编译器。Fedora 也可使用[锁定的工具 RPM](scripts/distribution/fedora/tools.mjs)放入 `state/installer-cache/`，每次核验签名和摘要后临时解包。
- 找不到匹配的官方 Node 时，构建用 curl 下载[指定运行环境](scripts/distribution/runtime.mjs)。离线构建可将三个完整压缩包放在同一目录，用 `CODEX_ENHANCER_NODE_CACHE` 指向该目录。macOS、Linux 需要 tar 支持 xz，Windows 需要 tar 支持 ZIP。
- Fedora 的[签名程序](scripts/distribution/fedora/sign.mjs)使用专用 GnuPG 目录 `~/.local/share/codex-enhancer/rpm-signing`（权限 `0700`），其中 `fingerprint` 文件只写签名主密钥的完整 40 位指纹。私钥用口令保护，另行安全备份私钥和吊销证书。目录存在时签名或验签失败会停止构建。目录不存在时只生成一次性测试签名，`.test-only.asc` 仅供隔离环境核验。
- 项目签名公钥随 RPM 以 `.rpm.asc` 提供，构建只用临时 RPM 密钥库验签。新设备应通过独立可信渠道核对指纹。系统安装许可、发布者信任和首次增强授权各自独立。Mac 未用 Developer ID 签名和公证，Windows 未做发行签名。系统拒绝时停止试装，保留安全检查。

### 试装、授权和移除

先从官方图标登录，确认会话侧栏可用，保存工作并完全退出。仅在可信的独立测试环境试装。打开「Codex 增强版」后核对版本和本机调试权限。其他本机程序也可能读取或操作窗口。选择取消会保留原版入口。卸载前先停用增强并完全退出客户端，确认端口关闭。用户数据独立保留。

|平台|试装后的入口|停用与移除|
|---|---|---|
|Fedora x86_64|系统应用菜单，右键可查看版本与授权|右键「停用增强」，再移除 `codex-enhancer-trial`|
|macOS Apple Silicon|用户「应用程序」目录下的「Codex 增强版」|按住 Option 打开以停用，仅移走本包安装的应用。安装前如有同名应用会停止|
|Windows 11 x64|当前用户的开始菜单|选择「停用 Codex 增强版」，再从已安装的应用中卸载|

只在核实了版本、来源和完整性后连接官方窗口。未适配时使用原版，等待兼容版本。已核验的 Fedora 更新信号只能提示更新状态，系统软件中心可能更早换包。增强版不阻止官方升级。不可假设降级能恢复用户资料。Windows 的部分构建仍提供独立会话看板入口。

## 工程验收的安装与打开

以下命令供受控验收人员使用，源代码构建采用 Node.js 24 和 npm。先保存草稿、附件和工作树。旧版恢复工具与主程序分开发放，须从独立可信来源确认清单摘要和校验器。已有历史安装时先按[独立恢复指南](recovery/README.zh.md)逐用户、逐安装保全。历史独立待办、附件和工作树另走[保全流程](scripts/session-retirement.zh.md)。不要将旧资料、令牌或安装目录放入官方目录。

```sh
npm ci --include=dev
npm run build:core
node dist/bin/codex-enhancer.js detect
```

Apple Silicon 验收包可携带[监听核验程序](src/installer/official/mac-listener.c)。从源码验证双持有者场景时，在 Mac 用 `sh scripts/build-mac-listener.sh "$PWD/logs/mac-build"` 构建到空目录，在构建命令前加 `CODEX_ENHANCER_MAC_LISTENER="$PWD/logs/mac-build/mac-listener-arm64"`。只接受已固定的二进制摘要。缺少该程序时，多持有者仍会被拒接。启动时不会调用编译器。

先在官方图标冷启动、登录并完全退出。确认发布者、构建、原生入口和默认资料后，再在没有旧写入端的独立测试环境安装。遇到未知构建、旧安装目录、账号不明或端口不可核实时，保留现场，从官方图标继续使用。启动器不会强制关闭 Codex。

**调试端口不验证客户端身份。** 同机的其他应用或其他用户可能连接它。只在完全可信的个人设备、受控测试账号且明确理解风险时执行下面的 `trust-local`。共用、不可信或要求强制隔离的设备不启用增强。本机确认仅记录风险选择，不能提供强制隔离或商业授权。

```sh
npm run install
node dist/bin/codex-enhancer.js official trust-local
node dist/bin/codex-enhancer.js start
node dist/bin/codex-enhancer.js status
node dist/bin/codex-enhancer.js official check
```

在已经核对的解包目录中可直接用 `node dist/bin/codex-enhancer.js install` 代替 `npm run install`。重复启动仅复用可重新核实的实例。多窗口时不猜测诊断请求的目标，检查前只保留要核验的官方窗口。启动器报告成功以当前账号、主文档、桥接、侧栏和读回为准。

|平台|增强入口与边界|
|---|---|
|macOS Apple Silicon|`~/Applications/Codex 看板.app`，仅为本地验收签署自己的启动器。保留解包目录和 Node。通过双栈预检后，独立核对默认资料锁、监听范围及两端归属。|
|Windows 11 x64|桌面 `Codex 看板.lnk` 指向本机 Node 和当前目录中的 CLI。保留该目录。只允许已核实的 Store 包身份。UNC 路径识别不授权网络盘账本。|
|Fedora x86_64|普通用户安装独立的 `codex-enhancer.desktop`，运行时在 `${XDG_DATA_HOME:-~/.local/share}/codex-enhancer/official/state/releases/`。仅使用原装、已登记的 `chatgpt` RPM。保留原有图标和自定义入口。|

### 停止、卸载和更新

```sh
node dist/bin/codex-enhancer.js stop
node dist/bin/codex-enhancer.js official untrust-local
```

`stop` 请求本次控制器自行退出。**完全退出官方应用后再确认调试端口消失**，再从官方图标打开原版。若系统把图标点击转发给已增强的现有实例，该窗口仍可能保留增强。`untrust-local` 撤销当前用户在本机的确认。macOS 只移除核实属于自己的启动器。保留自定义文件、运行时和所有状态，直到完成保全。

Windows 11 在原解包目录执行 `node dist/bin/codex-enhancer.js official update-launcher` 重建快捷方式，或执行 `node dist/bin/codex-enhancer.js official uninstall-launcher` 撤下入口。只处理有回执且文件身份、内容和安装路径一致的链接。缺回执的旧入口和用户改写的链接保留。退役件留在当前用户的 `.codex-enhancer/official-window/windows-shortcuts/`。桌面和控制目录须在同一受保护的本地卷。

Fedora 在安装来源目录中执行 `node dist/bin/codex-enhancer.js official uninstall-launcher`，仅撤下内容匹配的增强入口。`official update <已核验解包目录>` 和 `official rollback` 只接纳同一窗口协议，完全退出后切换，下次启动再验官方构建。若官方 RPM 已先升级，旧 CLI 也可能拒绝更新。请在已获准且核验过的新版解包目录执行 `node dist/bin/codex-enhancer.js official update .`。回退后若旧版不接纳当前 RPM，请用官方原版入口。其他平台当前使用原解包路径，保留旧目录并在测试环境重新核验。官方应用通过官方渠道独立升级。任何程序回退都不会撤销业务写入。

Fedora 上若退出官方窗口会中断当前工作，先保存增强层的编辑，确认没有在途写入，只保留一个已登记的增强窗口。在核验过的新版解包目录执行 `node dist/bin/codex-enhancer.js stop`，再执行 `node dist/bin/codex-enhancer.js official update . --keep-window`。仅在旧控制器与桥接都已退役时切换同协议运行时。桌面入口和原安装目录须保留。用 `node dist/bin/codex-enhancer.js start` 重新接入，再用 `official check` 核对。无法确认窗口归属时，保留现场，完全退出后走常规更新。

## 网页、PWA 和 CLI

在看板的「视图 → 语言」中选「跟随客户端」「简体中文」或「English」。切换即时生效。桌面跟随官方窗口，网页和 PWA 跟随浏览器，MCP 页面优先使用宿主提供的语言。偏好保存在当前来源的本地存储中。存储不可用时，当前页面仍可切换。命令与启动提示跟随系统，也可在[命令环境](src/bin/README.zh.md)指定语言。

已启用兼容转发的本机窗口默认在 `http://127.0.0.1:18767/` 提供网页看板，可从浏览器安装 PWA。网页、MCP 和 CLI 通过已授权的当前实例访问同一账本。断线撤销对应会话和正文，重连后重新确认。安装离线资源不代表取得会话离线访问权。

```bash
node dist/bin/codex-session-board.js serve
node dist/bin/codex-session-board.js scan
node dist/bin/codex-session-board.js check-sections
node dist/bin/codex-session-board.js mcp
```

MCP 配置见 [.mcp.json](.mcp.json)。从另一目录调用时可以指定 `--state-dir`，或把 `CODEX_ENHANCER_STATE_DIR` 指向 Enhancer 的 `state/window-v2/`。`stop` 核对实例后关闭网页服务。Windows 不启用这项转发。重新启动 Enhancer 可恢复允许的网页服务。

支持三模式的构建从增强入口启动后，左上角保留官方的 ChatGPT 和 Codex，另有 Enhancer。部分账号的 ChatGPT 显示为 ChatGPT Work。选择 Enhancer 后，在侧栏右边缘中间点拉手展开看板。点看板左边的拉手或按 Escape 收起。重新进入 Enhancer 时看板收起，展开可回到上次的位置。完全退出后从官方入口冷启动不加载增强层。已测版本见[三模式验收](acceptance/native-modes.zh.md)。

## 管理 Work

在会话看板中打开「连接与同步」，勾选「在此工作区的看板管理 Work」。在同一窗口点「同步历史会话」读取活动、归档和项目目录。进度显示已取得的去重数量，可停止、继续或从头同步。读到末页仍可能有漏项。平时直接搜索、排序和移卡即可。看板顶部的「刷新会话」按钮只核对客户端已有的 Work 数据。

没有执行详情的新导入活动会话默认放在待审阅。可改到任一列，也可修改备注。移卡不影响执行或归档权限。按来源使用官方归档和确认，执行未知时仍可发起。标题修改和归档等操作会调用官方客户端。离线时隐藏会话并暂停编辑。管理决定仅保存在当前安装中。详见[验收范围](acceptance/cloud-management.zh.md)。

### 升级与回退

`state/window-v2/session-board/` 保存本次安装的账本、项目关联和 Work 管理记录。宿主按账号使用 `enhancer-tasks-v2-<scope>`。缺少目录时由客户端初始化，按官方会话事实归列。旧安装材料单独保全。恢复工具的 `cutover=false` 表示只恢复到独立目录。

## 设置与迁移

新安装按当前窗口及其所属主机核对真实会话。活动管理使用进行中、已阻塞、待审阅和待处理四态。原生分区由用户管理。项目筛选独立于界面模式。macOS 默认显示近期结果。账号、主机或文档变化后重新核实资格。[会话生命周期](docs/product-principles.zh.md#3-单一生命周期状态)

旧 SQLite 的 `codex-session-board migrate --source-config` 和 `migrate --rollback` 属于[旧库快照维护](src/migration/README.zh.md)，仅对独立的旧资料工作目录使用。它们不负责新版本交接。需要迁移的用户先核实旧写端、备份摘要、冲突与保留清单。P1 不会自动把历史记录切到新账本。

## 构建和复验

```sh
npm test
node acceptance/check-candidate.mjs --open
python3 -B -m unittest discover -s acceptance -p test_release_gate.py
```

[三平台验收入口](acceptance/README.md) · [发行门槛](acceptance/release-gate.md) · [离线恢复包构建与演练](recovery/README.zh.md)

## English

**Engineering validation only. No platform has release approval.** Use the standalone launcher with the verified stock Codex Desktop and its default profile. Codex owns authentication, execution, native interactions, projects, worktrees and remote connections. Enhancer owns its UI and session management. No application copy, patch, re-signing or sandbox override is required.

### Before upgrading

Save drafts, attachments and worktrees. Check the manifest digest and verifier independently before using the separately distributed recovery kit. Preserve each legacy installation separately with the [offline recovery kit](recovery/README.md). Use the [retirement guide](scripts/session-retirement.md) for old independent tasks. Never move a private Codex home, sign-in tokens or keychain into a new installation. Historical records remain separate until their identity, pending operations and writers are reconciled.

### Native trial packages

After `npm ci --include=dev` on Node.js 24, run `npm run build` for the local platform. Each successful run writes a new folder under `state/installers/` with the installer, checksums and trial manifest. The installer includes a private Node runtime. Install and sign in to stock Codex separately, save your work and quit it fully before opening the trial.

On Fedora x86_64, set `CODEX_ENHANCER_MAC_BUILDER` to a verified Apple Silicon SSH alias and run `npm run build:all`. Fedora needs RPM build and signing tools, GnuPG, desktop-file-utils and bsdtar. Use NSIS 3.12 with amd64 Unicode support to cross-build Windows and Apple command line tools on the Mac. The build transfers only the Mac scripts, helper sources and runtime payload. Set `CODEX_ENHANCER_NODE_CACHE` to a directory of complete [pinned Node archives](scripts/distribution/runtime.mjs) for offline builds.

When the Mac is offline, point `CODEX_ENHANCER_MAC_LISTENER` at the pinned helper built on Apple Silicon and run `npm run build -- --stage` on Fedora. This creates an RPM, a Windows installer and a separate Mac build kit. Verify the kit independently before extracting it on a trusted Mac. Run `Build.command` in the extracted directory to generate the PKG and checksum.

The [Fedora signer](scripts/distribution/fedora/sign.mjs) uses a dedicated GnuPG home at `~/.local/share/codex-enhancer/rpm-signing` (mode `0700`). Store only the full 40-digit primary signing key fingerprint in its `fingerprint` file. Protect the private key with a passphrase and keep a separate secure backup of the key and revocation certificate. Signing or verification errors stop the build. An absent directory selects a disposable test key. Keep `.test-only.asc` confined to disposable test environments.

Use disposable, trusted test environments only. The project public key ships as `.rpm.asc`. Builds verify signatures in a temporary RPM keyring. Verify the fingerprint independently on each new device. Publisher trust, OS installation approval and permission to connect to Codex are separate decisions. The macOS package lacks Developer ID signing and notarization. The Windows installer lacks publisher signing. If system policy blocks installation, stop. The trial checks the official build before asking to connect. Local programs can access the debugging port. Revoke consent from the Fedora launcher actions, by holding Option while opening the Mac app, or from the Windows Start menu. Fully quit the client to close the port before uninstalling. Preserve user data. Official updates remain under user and OS control.

### Engineering installation, verification and removal

On a controlled personal test machine, use Node.js 24. Run `npm ci --include=dev`, `npm run build:core`, then `node dist/bin/codex-enhancer.js detect`. Sign in through stock Codex and quit it fully. Run `npm run install` from source or `node dist/bin/codex-enhancer.js install` from an inspected archive. Keep the source or extracted files on macOS and Windows.

An Apple Silicon engineering package can include the [listener verifier](src/installer/official/mac-listener.c). For shared-listener tests from source, run `sh scripts/build-mac-listener.sh "$PWD/logs/mac-build"` on a Mac with an empty output directory. Prefix the build command with `CODEX_ENHANCER_MAC_LISTENER="$PWD/logs/mac-build/mac-listener-arm64"`. Only the pinned digest is accepted. Without the tool, multiple holders block attachment. Launch never invokes a compiler.

Loopback CDP has no client authentication. Other local processes can connect. On shared or untrusted machines use stock Codex only. After accepting that risk on a trusted device, run `node dist/bin/codex-enhancer.js official trust-local`, then `node dist/bin/codex-enhancer.js start`. Run `status` and `official check` through the same CLI. A detected page alone cannot establish readiness. Unknown builds, legacy writers and missing socket evidence block enhancement.

`stop` asks the controller to retire. Fully quit Codex to close the port and cold-start from the original icon. `official untrust-local` revokes the acknowledgement. Remove only your verified launcher in `~/Applications` on Apple Silicon. Windows 11 x64 supports `official update-launcher` and `official uninstall-launcher` from the original directory. Both require the registered, unmodified shortcut on the same local volume as the control directory. Keep unregistered and customized shortcuts. Retired files stay under `.codex-enhancer/official-window/windows-shortcuts/`. On Fedora x86_64 use `official uninstall-launcher`. Fedora supports offline `official update <directory>` and `official rollback` within the current protocol. After an RPM upgrade the old CLI can refuse even an update. Run `node dist/bin/codex-enhancer.js official update .` from the approved, verified new package after fully quitting. If the rolled-back launcher rejects the current RPM, use the stock entry. No code rollback reverts business records.

If quitting Fedora’s official window would interrupt work, save pending Enhancer edits and wait for writes to finish. Keep one registered enhanced window. From the verified new package run `node dist/bin/codex-enhancer.js stop`, followed by `node dist/bin/codex-enhancer.js official update . --keep-window`. Only a retired controller and bridge allow a same-protocol runtime change. Keep the original installation and shortcut. Run `node dist/bin/codex-enhancer.js start` and verify with `official check`. If ownership cannot be verified, preserve the installation and use an offline update after quitting. Read the [per-platform checks](acceptance/official-window-phase1-20261214.zh.md) before any deployment.

### Manage sessions

In **View → Language**, choose **Follow client**, **简体中文** or **English**. The change takes effect immediately. Desktop follows the official window, Web and PWA follow the browser, and the MCP page uses the host locale when available. Each origin remembers its choice in local storage. If storage is blocked, the current page can still switch. Commands and launch prompts use the system language or a [command override](src/bin/README.md).

The owning host holds Codex records. Enable ChatGPT Work per workspace. Start, pause or resume history sync explicitly. Daily browsing reuses the current client directory. Work management stays with this installation. The source label establishes neither execution location nor file or command permissions. Project moves, attachments, editing, approvals, stops, sending and worktrees stay with the official client.

Running sessions are in progress. Approval and input requests block deferral. Verified failure or an unattributed terminal interruption permits deferral while the session remains blocked. Completion or a confirmed user stop enters review. Resume automatic management to recheck deferred sessions. Archive follows the source client independently of placement or missing execution details. Use Desktop for required confirmations. Recovery retains verified archive targets. Legacy section mappings never establish active session identity.

Where the local relay is enabled, web, PWA, CLI and MCP share the authorized running instance. Disconnection withdraws the affected content and actions. Reconnect to verify them again. Use `npm test`, `npm run lint` and the [candidate checks](acceptance/candidate-map.json) for a source build. Release requires `releaseReady: true` for the same candidate on all three platforms.
