# Codex Enhancer 会话看板

从增强入口启动后，在左上角的原生模式菜单选择 Enhancer，再从任务侧栏展开会话看板。看板复用当前窗口的本机与远程连接。旧兼容模式沿用 Codex 原生侧栏分区。Fedora、macOS 和 Windows 可从独立的增强入口接入现有 Codex 窗口。目标行为见[产品原则](docs/product-principles.zh.md)。

## 安装和打开

### Linux 与 macOS 双入口

从源码安装时，用 Node.js 22 或更新版本运行 `npm ci --include=dev`，再运行 `npm run install`。原入口打开原版，增强入口加载看板。两者共用 Codex 的登录、项目、会话和远程连接。切换前请完全退出当前 Codex。

Fedora x86_64 使用 OpenAI 官方仓库 `openai-chatgpt` 的 `chatgpt` RPM。增强入口支持 `26.1209.21633-1`、`26.1209.22210-1` 和 `26.1209.32027-1`。用 `rpm -q chatgpt` 查看安装版本，用 `npm run enhancer -- detect` 核对程序目录 `/usr/lib/chatgpt` 和包名。这三个构建都已接入[原生 TODO 编辑器](acceptance/README.md#原生-composer)。

在会话看板点「新建 TODO」，选择主机和项目。主按钮和回车保存草稿。保存失败时，在 TODO 栏点「恢复草稿」取回输入。卡片上的模型和速度选择在点「运行」时生效。运行状态为「待核对」时，看板按首条消息的标识核对结果，避免重复发送。

从社区版双入口迁移时，重新运行 `npm run install`，让安装器更新启动器并移除旧的受管桌面入口。自定义 `chatgpt.desktop` 和旧看板数据会保留。若旧版修改过社区包的启动归档，须先用旧安装器执行 `uninstall --in-place`。回退目标也须支持官方 RPM。

安装入口不需要管理员权限，运行时放在 `${XDG_DATA_HOME:-~/.local/share}/codex-enhancer/official`。如果以前使用了原地安装，请退出 Codex，按[原地卸载说明](#fedora-原地安装)恢复原版并清理旧登记，再安装增强入口。首次安装会在新目录为空时接续旧原地看板数据。独立副本继续使用它自己的数据目录。

解压已校验的候选包后，也可以直接运行 `node dist/bin/codex-enhancer.js install`。Linux 增强版更新、回退和卸载通过候选包或安装目录里的 CLI 执行。

```bash
node dist/bin/codex-enhancer.js official update /path/to/extracted-candidate
node dist/bin/codex-enhancer.js official rollback
node dist/bin/codex-enhancer.js official uninstall-launcher
```

更新和回退在下一次从增强入口启动时生效。RPM 仍由系统更新。不兼容的新构建可继续从原入口打开。卸载入口保留看板数据。网页默认使用 `http://127.0.0.1:18767/`，CLI 和 MCP 的 `--state-dir` 使用安装目录下的 `state/`。

### 独立副本

在 Linux x86_64 上试用当前工作区时，先用 Node.js 22 或更新版本运行 `npm ci` 安装依赖，再执行 `npm run install -- --copy`。命令打包、校验并启动独立副本，默认安装在 `~/.local/share/codex-enhancer/preview-rpm/`，也会遵循 `XDG_DATA_HOME`。更新前请完全退出测试副本，再执行同一条命令。旧 `preview/` 目录保留，官方副本的桌面配置和看板数据独立保存，日用 Codex 继续通过原图标打开。

如果日用 Codex 将登录缓存写在 `CODEX_HOME/auth.json`，且副本还没有自己的缓存，该命令会让副本引用同一份登录缓存。日用 `CODEX_HOME` 默认为 `~/.codex`。两个窗口使用同一份登录凭据，账号退出或切换可能影响另一个窗口。

以下为 `0.3.33` 的历史候选包示例。Fedora 44 x86_64 的 Codex `26.1111.71704` 已通过副本和原地模式的安装、启动、更新、回退和卸载验收。macOS arm64 另有对照用副本候选，剩余验收暂缓。 [下载与校验文件](acceptance/session-board-typescript-acceptance.md#0333-候选) · [macOS 暂缓项](acceptance/session-board-typescript-acceptance.md#本轮交付范围)

在 Linux 候选包所在目录校验归档，再进入解压目录运行 Node.js 22 或更新版本。

```bash
sha256sum -c session-board-0.3.33-linux-x86_64.tar.gz.sha256
tar -xzf session-board-0.3.33-linux-x86_64.tar.gz
cd session-board-0.3.33-linux-x86_64
node dist/bin/codex-enhancer.js detect
node dist/bin/codex-enhancer.js install --copy
node dist/bin/codex-enhancer.js launch
```

macOS 副本候选在官方签名的 Codex `26.1111.21308` 上验证，采用本机 ad hoc 签名并保留 Electron ASAR 完整性校验。独立副本写入当前用户可写的解压目录，安装无需管理员权限或 Developer ID。首次启动确认原生窗口和看板服务。若启动失败，安装器恢复副本的官方原包，诊断保存在 `logs/`。

```zsh
shasum -a 256 -c session-board-0.3.33-macos-arm64.tar.gz.sha256
tar -xzf session-board-0.3.33-macos-arm64.tar.gz
cd session-board-0.3.33-macos-arm64
node dist/bin/codex-enhancer.js detect
node dist/bin/codex-enhancer.js install --copy
node dist/bin/codex-enhancer.js launch
```

安装器把客户端复制到本目录的 `state/`，只给副本的启动入口加 Loader。登录后，在左上角选择 Enhancer。通过 Codex 的远程连接设置连接主机。旧兼容模式的状态列使用同名的原生侧栏分区，缺少时可在原生侧栏登记。远程项目尚未在该桌面登记目录时，「新建会话」和「新建 TODO」会打开 Codex 的项目登记对话框。确认登记后，回到看板选同一主机和项目即可打开 TODO 输入页。

独立验收时可用 `CODEX_ENHANCER_SOURCE` 指定已校验的官方客户端解包目录，启动时可用 `CODEX_CLI_PATH` 指定客户端使用的 Codex 命令路径。Linux 副本默认使用客户端随包命令，在 `XDG_RUNTIME_DIR` 下使用独立的桌面 socket。用 `CODEX_ENHANCER_BRIDGE_SOCKET` 可指定该副本的 socket 路径。相对命令和 socket 路径以调用启动器的目录为准。

### macOS 已知限制

本地重签后的应用使用新的签名身份。首次从官方 Codex 切换时，用户同意安装后，仍可能需要按 macOS 提示重新授权。

同一张本机证书签署的两个 Enhancer 测试版本已验证可沿用授予旧版的麦克风权限。摄像头、录屏和辅助功能还没有逐项验证。当前 macOS 发行包仍采用 ad hoc 副本安装，固定证书原地安装尚未提供。

### macOS 官方窗口接入（实验）

从源码运行上面的安装命令会构建当前工作区并安装 `~/Applications/Codex 看板.app`，无需管理员权限。启动器使用该工作区的构建产物。再次执行同一命令可更新启动器和构建产物。

这条路线直接启动 `/Applications/ChatGPT.app`，不复制、不修改、不重签应用包，只追加本机回环调试端口，再把现有看板运行时注入官方窗口。实验副本与官方包的 `app.asar` 摘要一致，深度严格验签通过。

```zsh
node dist/bin/codex-enhancer.js official start
node dist/bin/codex-enhancer.js official status
node dist/bin/codex-enhancer.js official check
node dist/bin/codex-enhancer.js official stop
node dist/bin/codex-enhancer.js official install-launcher
```

`start` 启动并显示官方窗口，等原生侧栏出现后接入模式菜单，并保持看板服务运行。原生侧栏入口、看板页面、打开会话和拖拽移卡都走官方窗口自己的登录和连接，看板服务退出不会带走 Codex 窗口。调试端口只绑定 `127.0.0.1`，端口文件位于 Electron 用户目录，启动记录写在 `state/official/launch.json`，权限为 `0600`。

`install-launcher` 生成 `~/Applications/Codex 看板.app`。把日常 Dock 图标换成它，启动时会自动执行 `official start`。第一次切换需要完全退出当前 Codex，再从新图标启动。`official check` 只读回账号、原生侧栏分区和已连接主机。

官方自动更新会重启应用并丢掉调试参数。更新后先完全退出 Codex，再从启动器打开。若 Codex 已经在没有调试端口的情况下运行，`start` 会拒绝并提示先退出，不会静默改掉当前窗口。

`--profile 目录` 可把 Electron 用户目录指向别处，但不隔离 `~/.codex` 登录和连接，仅用于并行试用；`--app 路径` 用于指定另一份官方签名副本。

### Windows 11 x64 官方窗口接入

需要 Node.js 22.12 或更新版本，以及已安装的官方 Codex。请在 Windows 设置的「应用执行别名」中启用 `chatgpt-desktop.exe`。从源码目录创建快捷方式时，先执行 `npm ci` 和 `npm run build`。

```powershell
node dist/bin/codex-enhancer.js official install-launcher
```

完全退出 Codex 后，从桌面的「Codex 看板」快捷方式启动。启动器确认当前 Windows 会话只有一个 Codex 主进程，并核对调试端口的进程归属。首次运行时，可按 Codex 的提示完成沙盒设置或使用无需管理员权限的模式。

看板复用官方窗口的本机和 SSH Linux 连接。远端 Codex 登录和连接由官方窗口管理。退出看板服务后，Codex 窗口可继续使用。

[Windows 验收步骤](acceptance/README.md#windows-官方窗口)包含启动和连接检查。WSL 和 TODO 暂缓支持。

## 更新和回退

先核对候选归档的 `.sha256`，将解压后的 `release.json` 和 `dist/` 放入安装目录的 `state/update-candidate/`。在已安装看板里点击「更新」，完全退出并重新启动 Enhancer 副本，再打开看板核对版本。也可以从安装目录执行这些命令。

```bash
node dist/bin/codex-enhancer.js update /path/to/extracted-candidate
node dist/bin/codex-enhancer.js rollback
node dist/bin/codex-enhancer.js status
```

更新和回退切换已校验的运行时目录，配置和记录保存在安装目录的 `state/session-board/`。退出副本后，执行 `node dist/bin/codex-enhancer.js uninstall` 恢复副本的原始启动归档。

macOS 副本卸载会恢复官方签名与完整的应用包。安装器保存并验证原始签名备份。备份缺失或校验失败时，卸载停止并保留现有副本。

新版 macOS 安装器会为每个独立副本分配专用应用标识，用于隔离系统偏好。已有副本在停止运行后，在同一部署目录运行新版安装器的 `install`，原有看板数据和独立配置会保留。

## Fedora 原地安装

以下用于旧原地安装的维护与恢复。当前产品的官方入口和增强入口边界见[产品原则](docs/product-principles.zh.md#1-产品边界)。

从本地源码部署时，在项目根目录用普通用户执行 `npm ci --include=dev` 安装依赖，再执行 `npm run install -- --in-place`。命令会打包当前工作区、校验归档，并在首次安装或更新系统文件时调用 `sudo`。首次安装或更新原生补丁前请完全退出 Codex，部署成功后从原图标启动。

原地模式要求 Fedora x86_64、官方 `chatgpt` RPM 管理的 `/usr/lib/chatgpt` 和 `/usr/bin/node` 22 或更新版本。构建清单见[官方 RPM 校验](src/installer/official-rpm.ts)。安装器还使用 Fedora 的 `rpm`、`flock`、`getfattr` 及桌面用户服务。选择与客户端构建兼容且带原地安装协议的 Linux 候选，校验 `.sha256` 后解压。退出原 Codex 的所有进程，再在解压目录执行。

适配新的 Codex RPM 时，先运行 [Fedora RPM 本机会话验收](acceptance/README.md#fedora-rpm-兼容性)。

```bash
sudo /usr/bin/node dist/bin/codex-enhancer.js install --in-place
/usr/bin/node dist/bin/codex-enhancer.js status --in-place
```

从原 Codex 图标启动，沿用该窗口已有的登录、项目和远程连接。系统归档备份、看板运行时和当前版本指针保存在 `/var/lib/codex-enhancer/`，归系统管理员所有。每个用户的看板数据保存在 `$XDG_STATE_HOME/codex-enhancer/in-place/`，缺省为 `~/.local/state/codex-enhancer/in-place/`。原地网页使用 `http://127.0.0.1:18768/`，公共 CLI 和 MCP 可用 `--state-dir` 指向原地数据目录。Fedora 44 已在隔离 RPM 环境验证沿用专用测试登录、项目和双端连接，完成原生移卡、原生 MCP App 和卸载复验。现场覆盖见[验收记录](acceptance/session-board-typescript-acceptance.md)。

校验新版归档后，用新版解压目录里的 CLI 执行 `update`。更新中断后，完全退出 Codex，再运行同一条更新命令。`rollback` 切换看板运行时版本，重新启动 Codex 后生效。完全退出 Codex 后执行 `uninstall` 可恢复原始归档。

Codex RPM 升级后，如果 `status --in-place` 返回 `loader-replaced`，请完全退出 Codex，再用兼容新构建的 CLI 依次执行 `sudo node dist/bin/codex-enhancer.js uninstall --in-place` 和 `sudo node dist/bin/codex-enhancer.js install --in-place`。卸载会保留新版 RPM 的原始归档和用户的看板数据。

```bash
sudo /usr/bin/node dist/bin/codex-enhancer.js update --in-place /path/to/extracted-candidate
sudo /usr/bin/node dist/bin/codex-enhancer.js rollback --in-place
sudo /usr/bin/node dist/bin/codex-enhancer.js uninstall --in-place
```

客户端构建不兼容时，原地 Loader 会停用看板。RPM 覆盖 Loader 后，独立用户服务在登录或检测到应用目录变化时复查，并提示安装兼容版或清理旧登记。卸载时校验备份与当前归档，按实际 RPM 状态恢复原件或保留升级后的文件。遇到未知改动时保留恢复材料并报告冲突。

卸载默认保留每个用户的看板私有数据。要删除当前用户的备注、设置和本地缓存，先完成系统卸载，再以该普通用户运行 `/usr/bin/node dist/bin/codex-enhancer.js purge-in-place-data`。此前在 Codex 原生会话上完成的操作保留。

## 网页、PWA 和 CLI

Enhancer 副本和 macOS 官方窗口启动器默认在 `http://127.0.0.1:18767/` 提供网页看板。可以从浏览器的应用安装入口安装。网页、MCP 和 CLI 的会话操作由运行中的 Codex 窗口执行。兼容入口仍可能返回断线前的只读快照。这是待收敛的兼容行为，目标离线与恢复规则见[产品原则](docs/product-principles.zh.md#connectivity-and-recovery)。

```bash
node dist/bin/codex-session-board.js serve
node dist/bin/codex-session-board.js scan
node dist/bin/codex-session-board.js check-sections
node dist/bin/codex-session-board.js mcp
```

MCP 配置见 [.mcp.json](.mcp.json)。从另一目录调用时可以指定 `--state-dir`，或把 `CODEX_ENHANCER_STATE_DIR` 指向 Enhancer 的 `state/`。`stop` 核对实例后关闭网页服务。重新启动 Enhancer 可恢复网页服务。

从增强入口启动，左上角保留官方的 ChatGPT 和 Codex，另有 Enhancer。部分账号的 ChatGPT 显示为 ChatGPT Work。选择 Enhancer 后，在侧栏右边缘中间点拉手展开看板。点看板左边的拉手或按 Escape 收起。重新进入 Enhancer 时看板收起，展开可回到上次的位置。原版入口不加载增强层。已测版本见[三模式验收](acceptance/native-modes.zh.md)。

## 管理 Chat 和 Work

在增强版会话看板中点「详情」，勾选「在此工作区的看板管理 Chat 和 Work」。点顶部「同步历史会话」读取活动、归档和项目目录。进度显示已取得的去重数量，可停止、继续或从头同步。读到末页仍可能有漏项。平时直接搜索、排序和移卡即可。手动「刷新」只核对客户端已有的 Chat 和 Work 数据。

没有执行详情的新导入活动会话默认放在待审阅。可改到任一列，修改备注和优先级。移卡不会停止 Agent，也不能解锁归档。标题修改和归档等操作会调用官方客户端。离线时隐藏会话并暂停编辑。管理决定仅保存在当前安装中。详见[验收范围](acceptance/cloud-management.zh.md)。

### 升级与回退

同一安装升级沿用 `state/session-board/` 下的 `cloud-records.json`、`cloud-catalogues/` 和原生回执。更新前等未决原生操作核对完毕，完全退出增强版，把 `session-board/` 私密备份到安装目录外。旧版无法表达全部人工状态。若需回退，先另存新版数据，再按上方安装说明切换版本。程序回退不会撤销账本写入。要还原旧视图，退出时仅恢复升级前的 Chat 和 Work 数据，保留新版快照及其他来源后续改动。请勿在两个版本间交替编辑同一账本。重新升级后按新版快照核对两段期间的变更。

## 设置与迁移

增强入口首次创建 `state/session-board/` 时启用宿主账本。已有目录沿用原配置，即使其中没有 `config.json`。兼容模式仍可在 `config.json` 中设置 `mode`（`four`、`five` 或 `legacy`）。卡片标题右侧的「归档会话」执行单条 Codex 归档，顶部「已归档会话」用于查找、查看和恢复已确认的归档会话。

任务侧栏的项目范围与模式独立，旧的 `taskSidebar` 配置不决定模式。macOS 官方窗口默认显示「近期结果」，可用 `recentResults: false` 关闭。已有状态和备注沿用原有存储，切换到主机共享任务状态时按[主机任务迁移流程](scripts/host-task-migration.md)核对后启用。

升级时先保留原生「待归档」分区，再从当前 Enhancer 的 CLI 生成只读迁移清单。

```bash
codex-enhancer archive-migration preview
codex-enhancer archive-migration apply <预览返回的token>
```

`apply` 确认迁移已启用。再次运行 `preview` 可查看剩余卡片和逐卡回执。迁移按宿主把仍在旧分区的活动会话移到「待审阅」，离线宿主接入后继续。分区重名、缺失或会话已经移动时，在清单或连接详情中报告冲突。历史批次只参与读回。有明确移动回执和位置版本的会话才能自动回退。需要回退时先关闭旧版两个定时归档设置，再重新生成预览，用新 token 执行 `codex-enhancer archive-migration rollback <token>`。回退会停止后续自动迁移。位置已变化或回执丢失后仅由读回确认的会话，请依据清单人工核对。

旧原生分区模式下，使用「待处理」前要在 Codex 原生侧栏创建同名分区。看板通过当前 Codex 连接移卡，由 Codex 在首次需要时补建目标主机的分区。旧分区中的人工落位与备注属于兼容数据。当前搁置资格及原因规则见[生命周期](docs/product-principles.zh.md#3-单一生命周期状态)。

`pageSize` 和 `maxPages` 默认均为 100，达到分页上限时会报告扫描未完成。`historyPerPoll` 默认为 20，控制每轮每台主机的历史补读数量。

```bash
node dist/bin/codex-session-board.js migrate --source-config /path/to/legacy-config.json
node dist/bin/codex-session-board.js migrate --rollback MIGRATION_ID
```

迁移对旧主库及主机分库建立私有 SQLite 快照。以迁移回执中的 `id` 回退，回退前会验证快照完整性。要把旧记录映射到新看板，在 `state/session-board/legacy-binding.json` 写入同一 Codex 身份对应的 `accountId`、`userId`，以及 `hosts` 对象，将旧主机 ID 映射到新窗口确认的主机 ID。重启后读入。未绑定分库留在快照中，已有新记录和显式设置优先。

## 构建和复验

开发时运行一次 `bash scripts/install-git-hooks.sh` 安装 Git hooks。产品改动通过提交检查后，hook 会把 `package.json` 和 `package-lock.json` 的新版本号一起写入该提交。补丁号递增，达到 100 时归零并增加次版本号，次版本号达到 10 时归零并增加主版本号。已有补丁号超过 99 时，下次产品提交直接进位，例如 `0.3.251` 升为 `0.4.0`。项目上下文的计数、校验和提交规则见[上下文提交](AGENTS.md#上下文提交)。

从源码运行 CLI 时，用 `npm run enhancer -- status` 先构建再查询状态。`detect`、`launch` 和 `uninstall` 等子命令也使用这个入口。Fedora 原地卸载仍按[原地安装说明](#fedora-原地安装)使用管理员权限。

```bash
npm ci
npm run typecheck
npm test
npm run lint
node acceptance/check-candidate.mjs --open
python3 -B -m unittest discover -s acceptance -p test_release_gate.py
bash scripts/package.sh 0.3.23 state/acceptance/packages linux-x86_64
bash scripts/package.sh 0.3.23 state/acceptance/packages macos-arm64
```

查看 [Fedora 原生移卡检查点](acceptance/session-board-native-checkpoint.md)、[逐项验收清单](acceptance/candidate-map.json)和[统一发布门槛](acceptance/release-gate.md)。
