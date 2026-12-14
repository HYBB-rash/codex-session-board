# 官方窗口接入与历史恢复工具交付复验

2026 年 12 月 14 日，按北京时间记录。**P1 三平台均未签收，P2 离线工程交付准备通过，P3 暂不进入。** 保持[产品原则](../docs/product-principles.zh.md)与[官方窗口架构](../docs/architecture.zh.md)。在未核实环境中关闭增强，保留官方图标。没有开放商业分发、授权、数据导入或旧架构退役。

|工作线|真实进展|阻塞与边界|
|---|---|---|
|[macOS Apple Silicon](official-window-macos-recheck-20261214.zh.md)|原件验签，Aqua 与后台均通过网络预检。独立进程实测两端归属、错端口和双栈拒绝。|原版用户窗口占用，未验证新启动官方实例的注入、账号、撤权及升级。|
|[Windows 11 x64](official-window-windows-recheck-20261214.zh.md)|断网 KVM 图形来宾实际激活 Store 应用，核实进程、单回环和连接两端。真实 NTFS 双进程竞争只成功一次。|工作区未呈现，账号读回失败，侧栏挂载超时。缺有权登录的实体机、完整 Session 和升级。|
|[Fedora x86_64](official-window-fedora-recheck-20261214.zh.md)|普通用户 Wayland、enforcing、RPM 文件、社区版并存及用户入口只读核实。|当前桌面已占用。缺专用用户、X11 实跑、双入口和 N+1。只保持兼容性验证。|
|[恢复工具 1.0.4](recovery-kit-1.0.4-20261214.zh.md)|六件套脱离产品构建、复验、备份和隔离恢复。三种系统五组解释器的合成演练一致。|独立发布者签名与分发渠道待建立。无真实切换、系统退役或跨身份交接。|

## 统一候选与逐项证据

开工时本地 `main` 为 `cc691e55ce9bccf365111478a30434b325089a03`，1.0.78。按最新主线分批合入并重建。第一次完整采集的 [1.1.13 记录](../docs/research/official-window-evidence-20261214.json)只用于追溯。复查发现 Mac 旧实例在两次检查间退出时可能跳过网络预检。先复现再修复，重新构建并在三台环境重新采集。以下结论仅对 **1.1.15** 有效。并行主线后续变更、文档提交和其他版本均不继承签收。

|对象|精确身份|
|---|---|
|受验 Git 提交|`504d6b7b0d4b2e818e38e734b6e8d9efe18c648a`|
|源码 SHA-256|`1db5c4713259dc5b4e0c70971b61b18e7df81720911099b57c194b2edebd0594`|
|三个包和本地测试的 343 个运行文件 SHA-256|`e326b75d3c2e1990f50d93128db108f395b5f59747b3dcdec700605e1da71d5b`|
|候选清单 SHA-256|`caffa66183486bc17bfc690f656312e236c96bff796c29bbcae2a7364ae8c36e`|
|macos-arm64|`6ce08c4dd3a56f1f9199c0e6cdfd48b1905e6bc05a9a7abfe04763ae79ffce25`|
|windows-x64|`26b5f5626f2db4cd6b8d36a665f834ee241cef4862b59e3c6d0baf8e0e79b03d`|
|linux-x86_64|`302249a57b1905738955a5149bdde0148ed22730b6153abd2c8490fb1dd895d5`|

[机器可读回执](../docs/research/official-window-evidence-1.1.15-20261214.json)保留宿主、版本、时间、工具摘要、四段 Windows 观察和独立恢复清单。`state/acceptance/candidates/1.1.15/` 保存一次性生成的工程归档、构建日志、`candidate.json` 和 `release-gate.json`。主项目 `state/acceptance/official-window-convergence-1.1.15-20261214/` 保存脱敏回执、现场辅助脚本和 `SHA256SUMS`。大文件和现场附件仅在交付工作区留存。仓库记录可独立核对各附件摘要。不得把现场程序顺利退出当作产品启动成功。

在主项目工作区核对 42 项附件时，先根据上述受验提交和受审证据记录核实来源。以下命令核对本地副本的完整性。

```sh
cd state/acceptance/official-window-convergence-1.1.15-20261214
printf '%s  SHA256SUMS\n' dcde74edc9e9cc465094803ee08e525d4e0b20c59135cc178f935c6228ddcf6b | sha256sum -c - && sha256sum -c SHA256SUMS
```

## 自动验证与复现

回到受验提交的独立干净工作树根目录，使用 Node 24.23.0、Python 3.15.2 和已备好的 npm 缓存。先核对依赖。原候选不可覆盖，重建使用新的输出目录 `NEW_OUTPUT`。构建日志会含新时间和路径。重建须重新核对清单，不能用新清单顶替现场原件。

```sh
test "$(git rev-parse HEAD)" = 504d6b7b0d4b2e818e38e734b6e8d9efe18c648a
npm ci --offline --no-audit --no-fund
npm run typecheck
npm run build
node --test dist/installer/official/*.test.js dist/extensions/desktop/host-path.test.js dist/extensions/session-authority/windows-ledger*.test.js
python3 -B -m unittest discover -s acceptance -p 'test_*.py'
node acceptance/check-candidate.mjs --open
xvfb-run -a node acceptance/live/official-window-cdp.mjs
python3 -B scripts/board-candidate.py build --ref HEAD --version 1.1.15 --offline --output "$NEW_OUTPUT"
```

- Git 快照内独立安装、lint、编译和打包成功。`npm test` 1,216 项，1,204 通过、12 跳过、0 失败。公开测试 90/90，Python 门槛 29/29。工作树专项 126 项，115 通过、11 跳过、0 失败。lint 和构建仍有非阻塞警告。不同测试集合有交集，不能相加。
- Electron 45.5.0 在 Xvfb 下保持沙箱，测试连接端点、主世界、心跳过期及重载撤权。它只证明隔离夹具。三个归档的文件、排除项和完整性全部通过。[发布门槛](release-gate.md)中 165 个自动断言通过，13 个目标的 33 个现场组合及 3×8 个安装断言全部待签。`releaseReady=false`。`check-candidate` 仍报告 41 条登记有未完成断言。
- 回环限制网络可达性。宿主身份、监听所有者和实际连接两端逐一验证。CDP 不提供本机进程白名单。其他本机进程仍可能连接，故仅在可信单用户环境明确同意后进行工程复验。停控制器、撤销本机同意和关闭调试监听分别验证。用户须完全退出官方应用才能确认端口关闭。保留正常官方入口，不强杀进程或自动接管既有实例。

## 提交与依赖索引

|提交|范围及核实依据|
|---|---|
|`b662c48f`、`fd004b66`、`0438aea3`、`504d6b7b`|Mac 多源监听、Aqua/后台对照、资料锁与映像复查，修复启动预检竞态。|
|`5dffa0f8`、`b422da44`、`d8d9f967`、`0395b8ec`|Windows PowerShell、MSIX 激活和默认目录，私有 NTFS 刷盘、竞争、丢回执，按文件身份管理自有快捷方式。|
|`642f0e8d`、`8a74476f`|Fedora 独立入口排他发布、并发编辑保全与只读宿主采集。|
|`d1d3921c`、`bbd47e47`、`b74cf002`|恢复工具 1.0.1 隔离历史来源、独立构建、清单及外部信任约定。|
|`ab98f848`、`0157119d`、`da06dd1b`、`fadc1c35`、`08c7f54b`|1.0.2–1.0.4 依次修正 Mac 私有临时路径、NTFS 路径与句柄时间语义、私有权限及路径长度，冻结六文件交付。|
|`42fb87b6`、`c9cb2254`、`bbb140dd`|中英文安装、架构与恢复边界。同步主线验收名和跨窗口测试准入、随包依赖，保持必需断言。|
|`13101c44`、`dbda87b4`、`52ef4083`|中间候选及其观察记录，保留反例来源。最终阶段的证据与报告提交可用下方命令定位。|

```sh
git log --format='%h %s' -- acceptance/official-window-convergence-20261214.zh.md docs/research/official-window-evidence-1.1.15-20261214.json
```

沿用[冻结分类](official-window-baseline-20261214.zh.md)和[第一阶段依赖](official-window-phase1-20261214.zh.md)。新启动入口不依赖 `recovery/`。只读 RPM 探测及 Mac 验签仍被生产路径引用，不能随历史写入代码一并移除。`window-v2` 与旧账本隔离不代表旧写端全部停用。此次没有变更产品原则、引入 Session 服务器、复制或修改官方程序、替换原生入口、关闭沙箱或重签宿主。

## 下一阶段准入

1. macOS 与 Windows 各自准备获准使用的真实登录桌面、默认资料、受控网络和原装升级对。逐项完成[八项安装和业务断言](release-gate.md)，每个现场回执绑定同一候选、宿主、操作系统、时区和附件摘要。未知构建、证据丢失与账号变化须拒绝或撤权。Windows 还要通过官方执行通道验证条件提交和故障恢复。
2. Fedora 明确限定官方 RPM 与普通用户。两种显示会话、双入口、并存和升级仍待现场核实，未通过的组合保持关闭。跨平台成功不得互相抵消。
3. 保持独立恢复交付，落实可信签名、撤销与安全支持，完成逐用户备份读回与停写审查。系统级退出、移动真实旧材料及用户切换另行审批。D 类取得独立可信渠道后才可安排旧写入模块退役。
4. 以上条件按各自范围满足后再启动 P3 的用户级安装、发布者身份、License Core、Release Manifest 与更新分发设计。后续应验证签名、公证、独立升级、兼容矩阵及不回滚用户数据的失败恢复。现阶段任何失败回到官方原版，保留原件与未决记录。
