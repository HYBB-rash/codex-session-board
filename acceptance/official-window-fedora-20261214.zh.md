# Fedora x86_64 官方窗口现场验收

2026-12-14，产品代码 `f49644b0`，1.0.74。**阻塞。原装安装和现有监听已核实，未证明本次候选能在空闲的默认资料中完成官方窗口挂载和升级。**

## 原机只读检查

- Fedora 45 x86_64、Wayland、SELinux `Enforcing`，普通用户。`chatgpt-26.1209.21633-1.x86_64` 与 `codex-desktop-2026.12.07.172132-1.fc45.x86_64` 并存。`/usr/lib/chatgpt/ChatGPT` 与 `/usr/share/applications/chatgpt.desktop` 由 `chatgpt` 管理。RPM 签名记录 Key ID `4a3b4a566c4660e4`。`rpm -V --noscripts chatgpt` 返回 0，无文件差异。[RPM 元数据读取](../src/installer/in-place/target.ts)和[固定构建摘要](../src/installer/official-rpm.ts)复用现有信任材料。现场只读安装数据库，签名记录不能替代对新下载 RPM 的验签。
- `detect` 返回上述构建、正确主程序、默认 `.config/Codex`。末次读取只有一个匹配主进程。`instanceLock`、`defaultDebugArguments`、`linuxOwnsPort` 均为真。检查期间也曾观察到其他测试资料进程。此处只核对既有桌面，未连接其 CDP 或读取业务内容。旧控制器与当前协议不兼容，不复用、不停止。用户已有同名桌面文件保留原状。
- 没有可安全使用的独立登录用户、已装测试来宾或完整官方升级对。未覆盖 X11、真实 Wayland 图标点击、原装冷启动和重复入口、真实账号和权限、跨窗口写入、真实 N→N+1、官方客户端退出后资源回收。保留既有桌面，不覆盖默认配置或用户入口。旧三版 KVM [记录](native-modes.zh.md)只说明历史版本表现。

```sh
rpm -q chatgpt codex-desktop
rpm -qf /usr/lib/chatgpt/ChatGPT /usr/share/applications/chatgpt.desktop
rpm -V --noscripts chatgpt
getenforce
node dist/bin/codex-enhancer.js detect
node --test dist/installer/official/{linux,linux-host,verified-port,connection-owner,socket,control}.test.js
xvfb-run -a node acceptance/live/official-window-cdp.mjs
```

## 额外实测与限制

真实回环 TCP 和 WebSocket 握手中，本地端口与系统已建立连接匹配。第二条连接无法借用第一条的端口。`ss` 与 `/proc` 的文件描述符指向同一内核 socket。此检查不排除其他客户端独立连接。

[独立 Electron 窗口](live/official-window-cdp.mjs)在 Xvfb 和临时 HOME 中实际运行 Electron 45.5.0，启用沙箱、上下文隔离、禁用 Node 集成，使用合成 `app://-/index.html`。桥接只交付主框架，子框架拿不到绑定。断开后等待 15.8 秒重连，读到测试宿主已自行停止。刷新后旧连接拒绝调用。只加载真实桥接脚本和合成宿主，未模拟官方登录成功。这些结果不代表原装 Codex、完整 preload 或 X11 桌面签收。

## 解阻条件

1. 在两个受控桌面会话分别核对 Wayland 与 X11，保持 SELinux enforcing。现场使用官方仓库的签名 RPM 和普通测试用户。先清点旧写入端和桌面覆盖。不要借用日常账号、复制应用、关闭沙箱或系统保护。
2. 执行[共同现场序列](official-window-phase1-20261214.zh.md#共同现场序列)，验证原图标冷启动无调试参数，增强图标选择已校验发行目录，社区版并存仍核对正确可执行文件、启动时钟和资料锁。既有自定义图标、非空旧目录、旧原地登记必须保留并报告。
3. 对已登记的下一版先验 RPM 签名和归档，再经官方包管理流程升级。升级中旧连接必须失效。复验文件、签名、图标、默认资料和功能。未知版本仅保留原版。历史 RPM 修复和系统卸载由管理员依据[独立指南](../recovery/README.zh.md)执行，未在用户机演练。
