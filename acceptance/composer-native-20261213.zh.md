# Fedora 官方 RPM 的原生 TODO 验收

**候选 `0.7.81` 在三个官方构建上各通过十项双入口测试，九次从卡片启动的会话均只读回一轮和一条匹配的用户消息。**

2026 年 12 月 12 日在 Fedora 45 x86_64 上开工，本机 `rpm -q chatgpt` 返回 `26.1209.21633-1`。12 月 13 日 00:10 上海时间再次核验 `openai-chatgpt` 仓库签名和主索引，当时唯一列出的构建为 `26.1209.32027-1`。三份 RPM 的签名、头和载荷均通过 `rpm -Kv`。用 `rpm -qp --dump` 同解包字节核对[程序、启动器、App Server 和两份归档](../src/installer/official-rpm.ts)。

候选源码为 `8b25fe9b9c72c3026f5839774eb6b13b46fe7a13`。Linux 归档 SHA-256 为 `60ab852a87c03f1fca98fbc0e4f82248034c783b9cd78a749a90c0eae67d74f0`。主工作区的 `state/acceptance/candidates/0.7.81/candidate.json` 记录两平台归档指纹。下文现场路径相对于主工作区 `state/acceptance/composer-20261213/`，文件摘要在 `SHA256SUMS`，汇总为 `results.json`。这些原始附件只在本机留存。

## 从安装到窗口

每版单独启动无外网的 Fedora 45 KVM 虚拟机。客体复用只读 Fedora 用户空间，使用临时可写层、空 RPM 数据库和已核对的公钥。已提供运行依赖，使用 `rpm -i --nodeps --noscripts --notriggers` 安装官方载荷，每场结束以 `rpm -V --nodeps --noscripts chatgpt` 核对文件。每场从空白 `tester` 家目录和 Xvfb 启动，运行[已安装入口脚本](live/composer/run-installed-composer.sh)，从生成的桌面文件执行 `Exec`。原版显示官方窗口，进程参数无增强标识，未生成调试端口文件和看板回执。完全退出后增强入口自行生成启动回执，最后读回 `app.running`、`board.running` 和 `board.injected` 均为真。

| 官方 RPM | 双入口 | 原始记录 | 保存与重开的卡片 ID |
| --- | --- | --- | --- |
| `26.1209.32027-1` | 10/10 | `vm/0.7.81-32027.log` | `01c54b2b-c610-43d8-9f8e-d8fba6ca4692` |
| `26.1209.22210-1` | 10/10 | `vm/0.7.81-22210.log` | `551132b3-ae46-452f-890e-235216981df4` |
| `26.1209.21633-1` | 10/10 | `vm/0.7.81-21633.log` | `d4767085-0b1d-4645-9393-face1fcd4f71` |

| 场景 | 三版读回结果 |
| --- | --- |
| `clean` | 从增强看板打开原生编辑器。主按钮写入第 1 版，重开后回车写入第 2 版。多行正文、原生文档、PNG 和文件摘要、`gpt-6.1-sol`、`medium`、计划模式及审批开关一致。取消目录写权限后看板保留恢复草稿，恢复并重试得到原文。双窗口分别写入不同卡片。模型请求为零。 |
| `settings`、`worktree` | 隔离存储中预置的完整访问权限在界面和第 2 版均可读回。不可用的工作树报告部分恢复，原文件不变，没有第 3 版。另在开启原生工作树入口的场景创建 Git 项目，通过 `/worktree` 选中 `main`，两次保存的起点相同，环境配置路径为 `null`。 |
| `late`、`replace` | 挂起旧修订的真实发布操作，重开输入后放行。旧版本落盘，新草稿不变。另一场验证旧编辑器已卸载，新编辑器为空，仅新编辑器的保存产生记录。 |
| `ordinary`、`return` | 普通会话和同窗口保存 TODO 后再新建的会话都成功发送。各有一次成功的 `thread/start` 和 `turn/start`。回环模型看到了普通消息，没收到 TODO 正文，原修订仍在。 |
| `run`、`run-worktree`、`run-recovery` | 见下表。每场从已保存卡片连续触发两次运行，实际只交付一次。 |

## 首轮交付与恢复

[运行测试](live/composer/native-composer-run.mjs)核对本机 `local` 连接、项目 ID、目标与实际目录、权限、模型、推理强度和速度。项目场景使用原生 `@` 建议插入文件引用，比较重开的节点、路径、正文和持久化文本。普通项目在 `/home/tester/ChatGPT/ComposerProject` 以标准速度运行。计划模式使用 `main` 创建的原生工作树和快速速度，核对检出目录与原仓库的 Git 目录。默认工作区 `/home/tester` 验证结构化审批和失败恢复。三种场景都选用 `gpt-6.1-sol` 和 `medium`。

| 构建尾号 | 普通项目的会话 ID | 计划工作树的会话 ID | 丢回执后核对的会话 ID |
| --- | --- | --- | --- |
| `32027` | `01a26b07-57ac-7691-8f77-24741647a4b9` | `01a26b06-d271-73e1-913d-4aca73af3554` | `01a26b06-4930-7ca3-9d95-d7e22cb5000f` |
| `22210` | `01a26b07-5cb6-7292-b93e-3d44a19f1015` | `01a26b06-d4c0-78d1-a0e9-306ea2f435f3` | `01a26b06-48fa-7ca3-a3b0-b489cdf72c74` |
| `21633` | `01a26b07-5df5-7532-897a-1626ca3804b2` | `01a26b06-d6d3-74b2-bd59-de6e4c1431e3` | `01a26b06-4e0f-7cc2-8ddc-f237bb5a2414` |

[窗口请求夹具](live/composer/native-composer-requests.mjs)只在隔离窗口观测本机客户端。在 `run-recovery` 中第一次在调用建会话前抛错。原卡保留，重新编辑和保存后仍为标准速度。再次运行时，夹具在实际 `turn/start` 成功后丢弃回执。账本先记为 `checking`，查到匹配的 `clientId` 后才进入 `placing` 和 `complete`，没有删除记录。每场均按 `thread/read` 和 `thread/turns/list` 核对完整首轮、消息 ID 和输入，回环服务只收到一次带该场唯一标记的请求。`native-execution` 和 `native-readback` 记录逐项原值。

## 另外的窗口证据

- 三版分别在只读挂载官方程序的独立进程和回环网络命名空间中补验同卡并发。此项由夹具提供启动回执。`driver/collision.mjs` 取得真实挂载参数并重复调用绑定。两个窗口的功能会话 ID 和原生草稿 ID 不同。先保存的第 2 版和原第 1 版均未改变，后提交的旧输入可恢复，没有第 3 版。见 `windows/race-<尾号>-official-collision.log`。
- [直发夹具](live/composer/native-composer-callback-fixture.cjs)只对临时副本增加观察点。三版的自动提交和标注直发回调在 TODO 下均未进入发送函数体，普通路径均进入。没有逐项重放标注菜单。见 `windows/final-<尾号>-callbacks.log`。
- [侧栏和导航](live/sidebar/run-native-sidebar.sh)使用候选包运行时及参数 `<版本> 1 1`。三版均完成侧栏、看板、会话浮窗、专注切换、归档恢复、多窗口重载和卸载还原。`windows/final-32027-sidebar.log` 首次等待浮窗标题栏超时，`verify-32027-sidebar.log` 与 `recheck-32027-sidebar.log` 连续通过，原因未确定。另两版首次通过。
- 旧版 `26.1201.41126`、`26.1123.101703` 的签名 RPM 载荷与已支持的官方 DEB 双归档摘要一致。仅在隔离副本各跑 `clean`、`callbacks`、`replace`、`settings`、`worktree` 和 `ordinary`，十二场通过。见 `windows/legacy-<尾号>-<场景>.log`。没有把旧版加入 Fedora 增强入口白名单。

## 构建差异与反例

基线 `bfd14f7e` 的 `prepareOfficialTodo` 对三个新归档都返回 `undefined`。本机隔离副本能开看板，无法进入新建 TODO。见 `preplans.log` 和 `pre21633.log`。按[重建方法](composer-build-analysis-20261208.zh.md#重建)以官方 `26.1201.41126` 为参考，用 `index`、`diff` 和 `source` 核对三个新构建。每版扫描 9,482 个 JS 条目，没有内置 source map。每版六个模块、22 个原文变体均核对摘要。索引与差异在 `analysis/<尾号>/`，读回见 `sources.log`。

| 变化 | 适配与验证 |
| --- | --- |
| `unKi` 变为 `A4AC` | 前两个新构建的 Composer 同为 `586229.4add0d99e1.js`，最新版为 `586229.c7c82fb943.js`。手工核对了路由、账号、草稿 ID、项目回退、附件、预热、按钮与回车共用的处理器和两条直发回调。渲染绑定（`90495545:src/installer/todo-native-composer-261209.ts`） |
| 设置模块变体和调用形状变化 | 模型 setter 先解构选项，须更早阻止写入全局默认值。计划、权限和环境选择器的读取与订阅方式变化。手工核对 React 导入和各设置写入函数。按归档指纹和原文变体绑定，未命中时停用受影响能力。设置绑定（`90495545:src/installer/todo-native-settings-261209.ts`） · 官方窗口（`90495545:src/installer/official/todo.ts`） |
| 草稿槽写入位置缺失 | 原索引找到了 Composer 和设置候选，遗漏实际写入 `homeDraftClientThreadId` 的 `Q8aV`。增加草稿赋值和自动提交角色，区分简单复制。工具仍不判断接管语义。[分析回归](../scripts/composer-build.test.mjs) |
| 默认工作区无法执行 | 结构化 `granular` 审批被旧快照丢弃，执行拒绝该模式。`41126` 也观察到结构化审批，不能归因为本次新增。契约（`90495545:src/composer/contract.ts`）保留五个布尔值，恢复（`90495545:src/installer/todo-native-bridge.ts`）和首轮（`90495545:src/extensions/todo/execution.ts`）分别核对。原提交协议、速度的卡片归属和防重流程不变。 |

首次调试中，第二窗口曾在启动期间加载失败。改为等待首次加载完成，再重载并接管模块。旧验收脚本也曾在按钮仍禁用时点击，或在写入完成前读卡片。新脚本等按钮可用和具体修订落盘。候选 `0.7.80` 的启动测试全局模拟路径存在，误报社区客户端。`8b25fe9b` 改用临时启动文件，保留校验。

## 复验范围

```bash
python3 -B scripts/board-candidate.py build --ref 8b25fe9b --version 0.7.81 --output "$(mktemp -d)"
# 每项使用新建的隔离 Fedora 账号、无外网、专用 XDG_RUNTIME_DIR 和 D-Bus 会话
bash acceptance/live/composer/run-installed-composer.sh "$EXTRACTED_LINUX" run-recovery 26.1209.32027
```

类型检查、lint、文档同步与候选映射检查通过。Node 测试通过 645 项，跳过两项 macOS 和一项 Windows 专用检查。公开接口和交互 65 项、发布门槛测试 22 项通过。两个归档的内容、排除项及完整性检查无错误。`check-candidate` 仍列出 35 项全项目待验断言，`--identify` 不授予发布资格。未测试真实登录、外部模型、SSH、KDE 图标或任务栏、非空环境配置、管理员原地安装及 macOS、Windows 窗口。
