# Codex Enhancer 会话看板

先用随包提供的 `.sha256` 核对压缩归档。在解压目录使用 Node.js 22 或更新版本。

## 从带独立待办的版本升级

先保存或导出所有窗口里尚未保存的输入和附件，再退出旧版窗口与辅助进程。逐个账号和主机核对数据，离线范围保留待核实。把封存副本放在安装目录和看板状态目录之外。按 `src/migration/README.zh.md` 准备清单，用 `node dist/migration/retirement.js --help` 查看只读盘点、封存、核验、恢复及优先级交接命令。未确认的首发保持未决，保留现有会话和工作树。

首次升级要用新版安装器。旧渲染补丁会从经核实的原件重新构建为普通启动入口。缺少原件、构建不匹配或签名失败时保留现场。不要叠加补丁或将旧版重新指向当前数据。后续程序回退只接受支持当前会话管理协议的版本，用户数据单独保留。

## Linux 与 macOS 双入口

```bash
node dist/bin/codex-enhancer.js install
```

Fedora x86_64 使用 OpenAI 官方 `chatgpt` RPM。用 `node dist/bin/codex-enhancer.js detect` 核对 `/usr/lib/chatgpt` 和 RPM 版本。旧社区版原地安装须先用原安装器执行 `uninstall --in-place`。更换双入口时重新执行 `install`，已有的自定义 ChatGPT 入口会保留。登录后可在支持的窗口选择 Enhancer。输入、附件、发送、批准和工作树均由原生客户端处理。

原入口打开原版，增强入口加载看板。切换前请完全退出当前 Codex。macOS 启动器会从当前解压目录读取运行时，请保留该目录。使用过 Fedora 原地安装时，请按下文的卸载步骤清理旧登记，再运行上述安装命令。

## 独立副本

```bash
node dist/bin/codex-enhancer.js detect
node dist/bin/codex-enhancer.js install --copy
node dist/bin/codex-enhancer.js launch
```

登录后从增强侧栏打开看板。网页入口是 `http://127.0.0.1:18767/`。通过 Codex 自己的远程连接设置选择主机。会话的进行中、已阻塞、待审阅、待处理四态独立于原生侧栏分区。

安装器只修改解压目录下的客户端副本。macOS arm64 的早期副本验收覆盖过 `26.1111.21308`，该路径使用本机 ad hoc 签名并保留 ASAR 完整性校验。新版仍需在目标宿主验签与启动。安装使用普通用户权限。首次启动确认原生窗口和看板服务。启动失败时恢复副本的官方应用包并保留 `logs/` 下的诊断。

首次升级已有副本时，完全退出客户端，保留原部署目录和 `state/`。先将旧 `dist/` 和 `release.json` 备份到独立目录，在原位置放入同一份新版包的这两个条目，运行 `node dist/bin/codex-enhancer.js install --copy` 并核对 `status`。若校验失败，先核实原件和部署记录，保持旧端退出。

之后的兼容更新可在解压后把 `dist/` 和 `release.json` 放进初次安装目录的 `state/update-candidate/`，在看板点击「更新」，再完全退出并启动客户端副本。

```bash
node dist/bin/codex-enhancer.js status
node dist/bin/codex-enhancer.js rollback
node dist/bin/codex-enhancer.js uninstall
```

退出副本后再卸载。看板配置和运行数据在 `state/session-board/`。

macOS 副本卸载会恢复官方签名与完整应用包。签名备份缺失或校验失败时，卸载停止并保留副本。`--in-place` 仅适用于已核对的 Fedora x86_64 RPM。macOS 发布签名及公证仍待验。

每个 macOS 副本使用专用应用标识保存系统偏好。保留原签名备份，以便恢复。

## Fedora 原地安装

原地模式支持通过预检的 Fedora x86_64 官方 `chatgpt` RPM。确认系统提供 `/usr/bin/node` 22 或更新版本，完全退出原 Codex，再从解压目录执行安装。

```bash
sudo /usr/bin/node dist/bin/codex-enhancer.js install --in-place
/usr/bin/node dist/bin/codex-enhancer.js status --in-place
```

从原 Codex 图标启动，打开增强侧栏的看板。回环网页为 `http://127.0.0.1:18768/`。看板沿用该窗口已有的项目、登录和远程连接。

更新、回退和卸载前先退出原 Codex。更新前核对新版压缩归档的 `.sha256`，再把解压目录传给 `update`。

```bash
sudo /usr/bin/node dist/bin/codex-enhancer.js update --in-place /path/to/extracted-candidate
sudo /usr/bin/node dist/bin/codex-enhancer.js rollback --in-place
sudo /usr/bin/node dist/bin/codex-enhancer.js uninstall --in-place
```

RPM 更新覆盖 Loader 时，已登记的用户服务会提示复查。卸载默认保留个人数据。系统卸载后，可用普通用户身份运行 `/usr/bin/node dist/bin/codex-enhancer.js purge-in-place-data` 清理当前用户的看板设置、备注和缓存。发现旧关联、封存材料或工作树时会停止，请先核对并保全。

默认私有路径为 `~/.local/state/codex-enhancer/in-place/`。已设置 `XDG_STATE_HOME` 时，使用 `$XDG_STATE_HOME/codex-enhancer/in-place/`。手动启动公共 CLI 或 MCP 时可用 `--state-dir` 选择该目录。

## 随包复验

在解压目录复跑随包测试、候选清单和门槛单测时，无需安装构建依赖。

```bash
npm test
node acceptance/check-candidate.mjs --open
python3 -B -m unittest discover -s acceptance -p test_release_gate.py
```

候选清单列出仍需真实宿主取证的验收。
