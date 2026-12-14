# Fedora x86_64 官方窗口复验

2026 年 12 月 14 日 21:28–21:31（UTC+8）。**P1 阻塞，保留兼容性支持。** 主机和入口已只读核实，没有专用空闲用户、X11 测试会话或可用的 N+1。现有控制器、官方窗口和桌面文件均未操作。商业平台验收顺序不受本机可用性影响。

|身份|本次记录|
|---|---|
|[统一候选](official-window-convergence-20261214.zh.md)|1.1.15，`504d6b7b0d4b2e818e38e734b6e8d9efe18c648a`，运行文件 `e326b75d3c2e1990f50d93128db108f395b5f59747b3dcdec700605e1da71d5b`|
|归档 SHA-256|`302249a57b1905738955a5149bdde0148ed22730b6153abd2c8490fb1dd895d5`|
|环境|Fedora Linux 45 KDE，`7.3.8-300.fc45.x86_64`，x86_64，Node 24.23.0，普通用户，SELinux Enforcing，唯一活动图形会话是该用户本地 Wayland。|
|原件|`chatgpt-26.1209.21633-1.x86_64`，构建指纹 `14451dcf21b5b73c1e6d271fbda623a10e22098981f30dd14a0e9c65486cdf7c`。|
|社区版|`codex-desktop-2026.12.07.172132-1.fc45.x86_64` 同机存在。|

## 现场观察

[采集器](live/fedora-official-preflight.py)在受验提交核对归档、源码和运行文件。两次观察相隔约 125 秒。`rpm -V --noscripts chatgpt` 均返回 0。已安装包头的 RSA/SHA512 Key ID 为 `4a3b4a566c4660e4`。[官方包检查](../src/installer/official-rpm.ts)与[构建检查](../src/installer/official/linux-host.ts)通过。已装包的数据库签名字段和文件一致性不能补足原始 RPM 独立来源验证。

两次都观察到持有资料锁、有调试参数和回环监听的现有进程，其他同映像进程数有变化。该进程没有本次启动回执。`isolatedState=false`，`inPlace=not-installed`。未尝试接管、注入、停止写入端或替换旧状态。后者也不能推断所有用户的旧安装都已退出。

[两次快照](../docs/research/official-window-evidence-1.1.15-20261214.json)的 `fedora.entries` 与 `fedoraAfter.entries` 逐项相等。官方入口链接指向 RPM 启动器，用户级 `chatgpt.desktop` 与系统版摘要相同，`codex-desktop.desktop` 与系统版不同，用户级 `codex-enhancer.desktop` 已存在。没有覆盖任何一份。尚未验证两版同时运行、图标聚合以及 URL 和文件激活的真实路由。

另一份可读取的 RPM 为 `chatgpt-26.1021.22027-1.x86_64`，SHA-256 `d5069043701a12760cce0447f7688859e9988dfbb04daaa9be0be0b762ff895f`。`rpmkeys --checksig --verbose` 确认头签名、头摘要及负载摘要，指纹 `3bfa0e4ae8b8cc16a2d9ba684a3b4a566c4660e4`。它早于已装版本，未执行降级、重装或系统升级。

## 自动化与复验

[发布与卸载](../src/installer/official/linux-install.ts)只管理 Enhancer 自身入口，排他发布，撤下后重新核对内容、设备和 inode。检查后发生用户改写、链接、二次占用时不覆盖，冲突保留两端。图标和发行指针独立更新，发生冲突须核对当前指针，不能从图标判断激活版本。[回归](../src/installer/official/linux.test.ts)覆盖安装、更新、卸载和社区副本拒绝。`642f0e8d` 替换了只有测试引用的三个旧入口判断辅助函数，保留 RPM 身份依赖的旧只读检测。

在受验提交的干净工作树中，先按总表构建。以下 25 项通过，含测试临时目录、独立控制器进程竞争、真实 Linux 测试监听、双端内核 socket inode、残存端口记录和连接换主。官方冷启动未执行。

```sh
node --test dist/installer/official/{linux,linux-host,verified-port,connection-owner,socket,control}.test.js
python3 -B acceptance/live/fedora-official-preflight.py --candidate "$CANDIDATE"
rpm -V --noscripts chatgpt
rpmkeys --checksig --verbose "$RPM_FILE"
```

## 剩余验收

在专用普通图形用户的 Wayland 和 X11 会话分别执行，保持 SELinux enforcing。先验 N 原始签名和原图标冷启动，记录系统及用户入口摘要。再检查双入口竞争、社区版并存时的 PID 和锁隔离、默认资料、真实套接字、注入、侧栏、登录、原生交互、导航与退出撤权。通过官方包管理流程升级到可信 N+1，再查旧连接失效、重新识别、未知版本拒绝和已适配版本重挂。复核 RPM、桌面文件与卸载数据不变。旧原地退出由管理员另行处理，见[恢复矩阵](recovery-kit-1.0.4-20261214.zh.md)。
