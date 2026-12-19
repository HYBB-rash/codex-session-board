# P1 兼容性维护上下文与待办

> 本页是项目上下文和待办记录，不是新的验收结果。P1.4、P1.5、P1.6 的原始报告和日志仍以各自证据目录为准；本页不覆盖、不改写原始证据。

## 记录范围

本次只整理现有代码、主线和历史报告，没有修改产品代码、构建逻辑、版本、依赖、验收门禁或运行状态；没有启动 Agent、维修官方构建、生成候选包或发布版本。

## 已确认的产品与架构方向

- Enhancer 是官方 Codex Desktop 的增强层，不替代官方客户端；官方客户端负责会话执行，Enhancer 负责会话的管理、组织、呈现和兼容性维护。
- Chat、Work、Codex 的来源、会话身份和执行环境必须保持区分；真实 Session 是管理对象。
- 不引入独立服务器、常驻守护进程或共享用户资料。可靠性优先于功能覆盖率；失败时保留官方原生入口。
- 目标架构是 C 方案：未来由系统发现官方新版本，在受限适配层中完成诊断、维修、回归和候选交付。当前只交付 B 方案：同一仓库内运行维护控制器，候选仍须人工审批。
- 产品逻辑依赖稳定的内部能力接口；模块 ID、导出名、资源路径和 DOM 等易变细节集中在适配层。适配后必须经过固定回归、证据绑定和发布门禁，不能把隔离实验授权为正式启动或发布。
- 以上是后续建设方向，本记录不实现 SDK 拆分、远程适配数据分发、自动正式发布或跨平台全面迁移。

## 当前分支与证据边界

| 范围 | 实际状态 | 可引用的事实 | 不能据此宣称 |
|---|---|---|---|
| `main` | `4d921933bae63fe9ceab19154820cd98186ab692`，产品版本 `1.3.61` | 当前主线；P0 门禁和历史兼容维护入口以此为准 | P1.5/P1.6 的 Agent 实证完成 |
| P1.5 | `codex/p1.5-agent-20261219`，`ffafa6cb` | `--force-agent` 路径和负向控制已落在实验分支 | 真实 Agent 已被调用 |
| P1.6 | `codex/p1.6-compatibility-20261219`，`4ae58718` | listener 重复 IPv4 行处理和 ownership 拒绝归因改动在实验分支 | 已解决官方窗口 ownership，或已生成候选 |
| P1.4 现场 | `/home/herman/.local/state/codex-enhancer-p1-finish-20261218/` | 真实签名 RPM、隔离窗口、候选打包和诊断型回归的历史证据 | 真实 Agent 维修完成或正式发布资格 |
| P1.5 现场 | `/home/herman/.local/state/codex-enhancer-p1.5-agent-repair-20261219/` | 目标 RPM 和三次 fresh run 的阻塞证据 | Agent、patch、候选或发布门禁通过 |
| P1.6 现场 | `/home/herman/.local/state/codex-enhancer-p1.6-agent-repair-20261219/` | ownership 修复后的再次阻塞证据 | 真实 Agent 维修闭环完成 |

P1.5 和 P1.6 均未合入 `main`。主线结果、实验分支结果、模拟/静态结果和隔离官方窗口结果必须继续分开引用。

## 已完成并需持续保护的 P0 不变量

这些是已建立的产品约束，不是本页要重新实现的功能；后续修改必须保留回归保护。若新的代码或报告与它们冲突，应先标记“需要重新核实”，不能静默放行。

### P0-01 旧版不兼容不得静默放行

**状态：已修复，持续回归保护。** 已有反例和维护决策区分源码、已发布版本与本机选中运行时。完成标准是：旧版 Enhancer 实际不兼容时只能报告升级、限定结果或安全失败，保留可追溯证据，不能返回 `compatible`、`engineeringReview=not-required` 或 `appliesToCurrentProduct=true`。

**非目标：** 不以当前 `main`、工程候选或本机安装推测其他用户的已发布版本。

### P0-02 未知版本必须 fail-closed

**状态：已修复，持续回归保护。** 未登记、无法读取、来源不可信或证据不完整的版本不得进入正常放行路径；相似 renderer、旧版本通过、旧 proposal、Agent 自述或静态索引均不能替代签名、身份、窗口和安装证据。

**非目标：** 不关闭官方签名、摘要、launcher、安装归属或完整性校验。

### P0-03 候选证据必须严格绑定

**状态：约束已建立，持续回归保护。** 候选必须绑定官方版本及摘要、源码提交/tree、适配提交、测试和窗口证据、证据目录、生成时间、构建来源和发布状态。输入摘要、源码、安装选择、报告或控制器变化后旧结论失效；缺任一绑定不得进入 `releaseReady=true`。

**非目标：** 隔离候选不等同于正式发行包，也不自动授予日常启动资格。

## P1.4 历史边界

P1.4 的 `postfreeze/pressure-abc.audit.json` 记录 120/120 诊断型窗口通过，首轮通过率 1、重试 0、隔离卸载通过；覆盖模式切换、重选、键盘、抽屉、重挂、快捷键、草稿和负向检查。该报告的 `agentCalls=0`、`releaseReady=false`、`grantsApproval=false`。

`postfreeze/blind-report.json` 为 39 窗口的 pending 记录；`postfreeze/final-candidate.json` 为 16 窗口的 pending 候选，维修方法是 `verified-profile`，不是 Agent。它们可以证明确定性 profile、隔离构建和门禁边界，不能证明真实 Agent 自动维修。P1.4 的所有结果仍是历史实验，不得自动继承为当前主线资格。

## P1.5 实际状态

目标 `26.1215.40051` RPM 真实签名、header/payload/RPM 摘要已核验，当前 catalog/profile 未登记。三次全新维护命令均在 `before-reference` 阶段停止，错误为“官方 Codex 调试端口的进程归属已变更”。报告明确记录 `agentCalls=0`、`releaseReady=false`、无候选，且 `proposalReused=false`、`receiptReused=false`。

`--force-agent` 只是把确定性任务转为 Agent 任务的代码路径；它不是 Agent 已执行的证据。P1.5 当前不能标记为完成。

## P1.6 实际状态

P1.6 在实验分支 `4ae58718` 中改善了稳定重复 IPv4 listener 行的处理，并把 Linux listener/connection ownership 拒绝原因传入报告。新的参考运行仍在 Agent 调用前阻塞，原始错误仍为：

```text
官方 Codex 调试端口的进程归属已变更
```

关键结果为：

```text
agentCalls=0
candidate=null
releaseReady=false
exitCode=2
```

证据显示官方进程、监听端口、页面、文档和 RPC 缓存可能已经成功读取；失败出现在 WebSocket 连接后的进程归属重新校验。现有证据不足以证明真实 Agent 维修、候选生成、完整多版本回归或发布门禁通过。P1.6 不得标记为完成。

## 正式 TODO

每项包含优先级、状态、证据、前置条件、完成标准、非目标和建议入口。完成前不得把实验结果升级为产品资格。

### P1-01 完成官方调试端口进程归属诊断

- **状态：阻塞。**
- **问题：** listener 已确认后，WebSocket 阶段仍可能触发 ownership 拒绝；需区分启动进程、监听进程、连接进程及 PID/inode/FD 的生命周期。
- **证据：** P1.5 三次报告；P1.6 `P1.6/ownership-investigation.json`、`ownership-reproduction.json` 和 `run3/.../before-reference.log`。
- **前置条件：** 固定参考 RPM、临时资料、nonce、端口和进程清理；不使用 `--force-agent` 绕过。
- **完成标准：** 三次独立真实参考运行完成连接；失败时输出 PID、创建时间、可执行文件及摘要、命令行、父子关系、监听者、资料目录、nonce 和 CDP 连接两端的完整证据；不再使用无法区分进程归属的笼统错误。
- **非目标：** 不降低安全校验、不按进程名豁免、不创建常驻服务。
- **建议入口：** `src/installer/official/attach.ts`、`launch.ts`、`linux-process.ts` 与 `acceptance/live/compatibility/connection.mjs` 的只读诊断设计。

### P1-02 完成真实 Agent 维修实证

- **状态：未完成。**
- **问题：** 尚无 `agentCalls>0` 的真实未登记版本维修证据。
- **证据：** P1.5/P1.6 `agent-invocation.json` 均为 0 calls；P1.4 仅有 `verified-profile`。
- **前置条件：** P1-01 三次真实参考连接通过；目标 RPM 重新证明签名、未登记且无可复用 proposal/receipt/patch。
- **完成标准：** Agent 在独立工作树实际退出；有 taskId/thread/nonce/usage、真实 diff/tree/patch 摘要；静态审计、旧/中/新版本回归、安装卸载和候选绑定全部通过，失败路径仍 fail-closed。
- **非目标：** 不用 verified-profile、历史回放、模拟夹具或人工补丁冒充 Agent 成功。
- **建议入口：** `scripts/compatibility-maintenance.mjs run --force-agent`，但只能在 P1-01 完成后重新开始。

### P1-03 建立未登记版本隔离流程

- **状态：部分存在，缺真实运行证明。**
- **问题：** 验签和私有 RPM 准入已有基础，但完整未登记版本从隔离验证到回滚的现行证明不足。
- **证据：** P1.4 隔离 RPM 证据；P1.5/P1.6 在 reference 阶段阻塞。
- **前置条件：** 独立资料、私有 RPM 数据库、独立证据根和正式安装归属检查。
- **完成标准：** 未登记版本自动进入隔离路径，不污染 catalog、稳定版本或用户资料；失败可回滚，结果不可自动累积到其他版本。
- **非目标：** 不自动把隔离准入提升为正式 launcher 资格。
- **建议入口：** `scripts/compatibility/rpm-lab.mjs`、`trial.mjs`、`selection.mjs`。

### P1-04 防止多个版本适配结果自动累积

- **状态：待补强。**
- **问题：** 多版本候选需要独立 lineage；历史失败、拒绝或不同源码树不得混入新候选。
- **证据：** P1.4 组合候选与 README 中的组合规则；P1.5/P1.6 尚无 Agent patch 可追踪。
- **前置条件：** 每个版本固定 RPM 摘要、源码 tree、适配结果和审核状态。
- **完成标准：** 每个候选明确对应版本和源码快照；组合只重算未拒绝意图；拒绝映射不可从其他组合重新提交；中间版本仍纳入回归。
- **非目标：** 不替用户降级官方客户端，不擅自决定版本淘汰期限。
- **建议入口：** `scripts/compatibility/catalog.mjs`、`enrollment.mjs`、`audit.mjs`。

### P1-05 建立正式发布门禁

- **状态：待补齐。**
- **问题：** 工程候选、已发布增强层、本机选中运行时和正式发布证据仍需统一绑定。
- **证据：** P1.4 候选的 `releaseReady=false`、`published`/`engineeringReview` 缺失；P1.5/P1.6 无候选。
- **前置条件：** P1-02、P1-03、P1-04 完成，并有独立发布基线和安装归属证据。
- **完成标准：** 官方输入、源码、Agent patch、窗口 nonce、观察、回归报告、安装卸载日志和产物摘要均可独立复核；只有全部条件满足才可 `releaseReady=true`，且仍等待人工审批。
- **非目标：** 不自动合入、推送、替换日常安装或正式发布。
- **建议入口：** `scripts/compatibility/audit.mjs`、`evidence.mjs`、`decision.mts`、`acceptance/release-gate.md`。

### P2-01 关闭态菜单误识别防护

- **状态：已发现，未实现。**
- **问题：** closed-state、残留 DOM、延迟渲染或同样式无关按钮可能被误识别为模式入口。
- **证据：** P1.4/P1.5 模式控制器反例和现有模拟回归记录。
- **前置条件：** 不影响官方原生入口；中文/英文、隐藏/禁用/重挂载反例先固定。
- **完成标准：** 入口必须有身份、语义和实际选择证据，未知结构拒绝接管。
- **非目标：** 本轮不重构模式控制器。
- **建议入口：** `src/extensions/desktop/mode-control.ts` 与 `acceptance/live/compatibility/`。

### P2-02 中文真实登录环境覆盖

- **状态：未完成。** 中文语言夹具已有，但不等于真实登录环境。
- **证据：** P1.4/P1.5 的隔离中文窗口记录。
- **前置条件：** 独立测试账户、临时资料和不写入正式用户资料的环境。
- **完成标准：** 真实登录中文窗口完成模式、键盘、抽屉、重挂和会话连续性回归，并与夹具结果分开报告。
- **非目标：** 不把夹具结果改写为真实登录证据。
- **建议入口：** `acceptance/live/compatibility/language-fixture.mjs` 和真实窗口验收记录。

### P2-03 正式发布证据链

- **状态：待补齐。**
- **问题：** 正式安装、启动器、用户可见版本、发行包和发布者身份之间仍需独立证据。
- **证据：** P1.4 候选均 `published` 未确认，`releaseReady=false`。
- **前置条件：** 发布基线、签名记录、安装归属和回退包。
- **完成标准：** 归档、runtime、安装 release、文件清单、发布记录和回退方式逐项绑定。
- **非目标：** 不在本任务自动发布。
- **建议入口：** `acceptance/release-gate.md` 与 `scripts/compatibility/publication.mjs`。

### P2-04 Windows、macOS、Remote Control 覆盖

- **状态：未完成，后续范围。**
- **问题：** 本轮结论主要来自 Fedora Linux x86_64 隔离环境。
- **证据：** `acceptance/README.md` 的平台边界和各平台现场记录。
- **前置条件：** 各平台真实官方构建、安装归属和安全边界。
- **完成标准：** 按同一证据模型分别完成窗口、连接、候选和回退验证。
- **非目标：** 不因本待办扩大当前 P1 实现范围。
- **建议入口：** 对应平台 acceptance 文档。

### P3-01 完整 Desktop SDK 迁移

- **状态：长期规划。**
- **问题：** 当前仍是同仓库独立 Desktop SDK 方向，尚未拆分独立 SDK 仓库。
- **证据：** `docs/architecture.zh.md`、`src/README.zh.md` 的当前模块边界。
- **前置条件：** P1 证据闭环、稳定能力契约和跨平台责任边界。
- **完成标准：** 由单独产品决策定义，不以本轮待办自动启动。
- **非目标：** 本轮不设计实现、不迁移代码、不改变发布前提。
- **建议入口：** 后续架构评审，而非兼容性维修命令。

## 复核规则

- 历史报告保留原始结论和适用提交；本页只做索引，不能提高证据等级。
- 真实官方窗口、真实登录、正式安装、隔离窗口、模拟夹具、静态检查和历史回放必须分别标注。
- 任一输入摘要、源码提交、安装选择、控制器或报告摘要发生变化，旧验证失效。
- 在 P1-01 和 P1-02 完成前，不得把“B 方案可维护”写成已证明，不得进入自动发布或 C 方案建设承诺。
