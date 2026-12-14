# Codex Enhancer 官方窗口验收包

这些归档供工程验证。三平台均未获得正式发行批准。日常使用请从官方图标打开原装 Codex。先核验归档来源和外部摘要，使用普通用户和专用测试账号。此阶段需要 Node.js 24。解包目录与当前用户的资料均须受保护。

已有历史安装时先保存未发送内容，核实所有用户、主机及旧写入端。另行取得项目 `recovery/` 构建的独立离线恢复包，从另一个可信渠道核实清单摘要和校验器后，按随附指南进行异目录恢复。随包摘要无法证明发布者。独立待办见 `scripts/session-retirement.zh.md`。不要把旧资料、凭证、官方应用或工作树复制到新安装。数据切换需单独验收。

## 受控测试

先用官方图标登录，完全退出 Codex。`detect` 核对有资格参加验证的原件。macOS 仅在用户 Applications 创建自己的启动器，Windows 只创建独立桌面快捷方式，Fedora 从 OpenAI 签名 RPM 启动并保留官方入口。

```sh
node dist/bin/codex-enhancer.js detect
node dist/bin/codex-enhancer.js install
```

回环 CDP 不验证客户端身份。同机其他进程可能访问。仅在完全可信的个人设备上明确接受风险后执行以下步骤。未知构建、端口或身份无法核实、存在旧写端时停止，保留现场并使用官方图标。macOS 与 Windows 请保留解包路径。

```sh
node dist/bin/codex-enhancer.js official trust-local
node dist/bin/codex-enhancer.js start
node dist/bin/codex-enhancer.js status
node dist/bin/codex-enhancer.js official check
node dist/bin/codex-enhancer.js stop
node dist/bin/codex-enhancer.js official untrust-local
```

完全退出官方应用才能确认端口关闭。再次从官方图标启动，核实没有增强。Fedora 可用 `official uninstall-launcher` 移除内容相符的增强入口。Mac 只移除核实过的自有启动器。Windows 从原解包目录运行 `official update-launcher` 更新或 `official uninstall-launcher` 撤下有回执且内容和文件身份相符的快捷方式。保留历史和自定义入口。保留所有数据。协议升级或官方应用更新后要重验宿主和连接。详见 `README.md` 和 `acceptance/release-gate.md`。

## Engineering verification

Use a trusted personal test device and the original Codex installation. Verify the package digest and host, then follow the command sequence above. Other local processes can reach the unauthenticated debugging port. Do not enable this on shared devices. Quit Codex fully to close the port. Use `official update-launcher` or `official uninstall-launcher` in the original Windows directory for registered, unchanged shortcuts. Preserve custom entries. Obtain the offline recovery kit separately and authenticate the verifier and manifest digest independently. No commercial release is approved.
