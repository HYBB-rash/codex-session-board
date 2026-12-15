# Codex Enhancer 官方窗口验收包

这些归档供工程验证。三平台均未获得正式发行批准。日常使用请从官方图标打开原装 Codex。先核验归档来源和外部摘要，使用普通用户和专用测试账号。此阶段需要 Node.js 24。解包目录与当前用户的资料均须受保护。

已有历史安装时先保存未发送内容，核实所有用户、主机及旧写入端。另行取得项目 `recovery/` 构建的独立离线恢复包，从另一个可信渠道核实清单摘要和校验器后，按随附指南进行异目录恢复。随包摘要无法证明发布者。独立待办见 `scripts/session-retirement.zh.md`。不要把旧资料、凭证、官方应用或工作树复制到新安装。数据切换需单独验收。

## Windows 11 x64 准备

工程归档不含 Node。用可信来源的 Windows x64 Node.js 24，核实 `node -p "process.version + ' ' + process.platform + ' ' + process.arch"` 和 `node -e "require('node:sqlite')"`。下文的 `node` 可换成已核验的 `node.exe` 绝对路径。无需 npm、编译器或开发工作树。

1. 在普通交互用户下核对 `Get-FileHash -Algorithm SHA256 .\session-board-<版本>-windows-x64.tar.gz` 与交接摘要。将归档解到受保护的本地目录，例如 `%LOCALAPPDATA%\CodexEnhancer`，进入新解出的 `session-board-<版本>-windows-x64`。不覆盖旧目录。下列命令均在含 `release.json` 的包根执行。
2. 桌面与 `%USERPROFILE%\.codex-enhancer\official-window` 需位于同一受保护的本地卷，本机账本需私有 NTFS。保留 Windows PowerShell、CIM、Appx、网络连接查询和快捷方式创建能力。使用受支持的官方 Store 原件和默认资料。
3. `install` 创建桌面 `Codex 看板.lnk`，绑定本次 Node 和 CLI 的绝对路径。两者都须固定，重启沿用同一目录和用户。保留 `state\window-v2`、日志和自定义入口。遇到同名冲突，先核实旧入口，勿覆盖。

## 受控测试

先用官方图标登录，完全退出 Codex。`detect` 核对有资格参加验证的原件。macOS 仅在用户 Applications 创建自己的启动器，Windows 只创建独立桌面快捷方式，Fedora 从 OpenAI 签名 RPM 启动并保留官方入口。

```sh
node dist/bin/codex-enhancer.js detect
node dist/bin/codex-enhancer.js install
```

回环 CDP 不验证客户端身份。同机其他进程可能访问。仅在完全可信的个人设备上明确接受风险后执行以下步骤。记录原有确认状态，`trust-local` 只记录本机风险选择，不授予商业授权。未知构建、端口或身份无法核实、存在旧写端时停止，保留现场并使用官方图标。macOS 与 Windows 请保留解包路径。

```sh
node dist/bin/codex-enhancer.js official trust-local
node dist/bin/codex-enhancer.js start
node dist/bin/codex-enhancer.js status
node dist/bin/codex-enhancer.js official check
```

Windows 也可双击增强快捷方式代替 `start`。单窗口核对 `status` 的 `app.running`、`app.target`、`board.running` 和 `board.injected` 均为真，记录 `app.launch.pid` 和 `app.port`。`official check` 应返回相同端口及为真的 `signedIn`、`window.bridge`。实际核对登录、侧栏和看板后再验专用会话。

## 停止与恢复

先保存工作。`stop` 仅请求本次控制器退出，核实增强界面和桥已撤销。仅在本轮新增确认时执行第二条命令。

```sh
node dist/bin/codex-enhancer.js stop
node dist/bin/codex-enhancer.js official untrust-local
```

从官方菜单完全退出应用。Windows 用 `Get-Process` 和 `Get-NetTCPConnection -State Listen` 复核原进程及记录的端口监听均消失。查询失败时保留待核实状态。再次从官方图标冷启动，核实默认资料、无调试参数和增强界面。Fedora 可用 `official uninstall-launcher` 移除内容相符的增强入口。Mac 只移除核实过的自有启动器。Windows 从原解包目录运行 `official update-launcher` 更新或 `official uninstall-launcher` 撤下有回执且内容和文件身份相符的快捷方式。保留历史和自定义入口。保留所有数据。协议升级或官方应用更新后要重验宿主和连接。详见 `README.md` 和 `acceptance/release-gate.md`。

## Engineering verification

On Windows 11 x64, provide a trusted Node.js 24 x64 with built-in SQLite. The engineering archive omits Node. Extract to a new private local directory, run from the folder containing `release.json`, and keep both absolute paths fixed. The desktop and control directory must share a local volume. Local records require private NTFS storage. Check the same port, signed-in account, bridge and mounted sidebar. Revoke only consent added for the test. Check for both process exit and listener closure before reopening the stock client.

Use a trusted personal test device and the original Codex installation. Verify the package digest and host, then follow the command sequence above. Other local processes can reach the unauthenticated debugging port. Do not enable this on shared devices. Quit Codex fully to close the port. Use `official update-launcher` or `official uninstall-launcher` in the original Windows directory for registered, unchanged shortcuts. Preserve custom entries. Obtain the offline recovery kit separately and authenticate the verifier and manifest digest independently. No commercial release is approved.
