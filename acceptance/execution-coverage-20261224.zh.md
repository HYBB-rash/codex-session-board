# 2026-12-24 共享执行服务能覆盖哪些会话

**整机远程管理仍未通过准入验证。** 接通执行这轮工作的官方服务后，原型能找回应当提醒的批准和回答。一台设备可以同时有多个互不知情的服务，还有不会加入共享服务的命令行任务。仅凭连接成功，无法证明管理范围内没有遗漏。判断依据见[产品原则](../docs/product-principles.zh.md#6-能力在线与恢复)和[首轮对照](remote-admission-20261224.zh.md)。

## 找回一条实际在等待的会话

在同一个隔离用户目录中运行两个官方执行进程，各持有一条会话。让一条等待批准，另一条等待回答，再交换两种等待。两条连接都能读到两份记录。对方负责的会话却显示为 `notLoaded`，最新轮次为 `interrupted`，没有结束时间。真正持有该轮次的进程报告 `active`，并给出等待原因。见[同一时刻的四份读数](../docs/research/execution-coverage-20261224/receipts/paired/180-input.jsonl#L9-L12)。

[双进程试验](../docs/research/remote-admission-20261224/pair.mjs)使用 Linux 官方 CLI 0.168.0、RPM 随包 0.179.0-alpha.5.1 和 0.180.0。模型使用回环固定回复。看板通过真实回环 SSH 和官方代理访问两个进程。第二条连接在适配器中模拟 Remote Control 角色，未连官方中继。授权信号也由夹具注入。以下均测服务快照，未测窗口绘制。

| 条件 | 每版两种等待，共六组 |
|---|---|
| 关闭原型的补查入口 | 最终只认出一条阻塞，订阅者一度收到四张卡片 |
| 允许补查，转交原生状态通知 | 两条都显示已阻塞，原因正确，最多两张卡片。从转交通知到读到结果为 255–257 毫秒 |
| 已在执行，扣住等待通知 | 等 4.15 秒后调用一次 `reconcile(true)`，六组都查到等待，共 4.345–4.389 秒 |
| 两条观察连接都能证明同一轮 | 撤销其中一条仍保留阻塞，最后一条撤销后立即移除它提供的证据 |
| 已搁置的会话换进程开启新一轮 | 旧决定不能掩盖新请求，拒绝再次搁置。新一轮完成后回到待审阅 |

另做[修正前](../docs/research/execution-coverage-20261224/receipts/before/180-approval.jsonl)和[修正后](../docs/research/execution-coverage-20261224/receipts/timer/180-approval.jsonl)各六组交接对照。原持有方卸载后，另一进程加载同一会话并等人处理。截住新轮次通知，不打开卡片，用四秒定时器调用原生窗口所用的[观察器](../src/runtime/board/observation.ts)。原先要等第三次检查，中间两次采样失去归列。原型比对已授权服务的已加载会话，发现新加载的已配对会话就核实双方读数，六组均在第一次检查发现阻塞，从 12.153–12.160 秒缩短到 4.150–4.157 秒。本次从请求出现后开始计时，未测窗口休眠、同一服务在两次检查之间卸载又重载同一 ID 或持续丢包，不能当作延迟上限。

原型在独立分支 `codex/verify-remote-execution`，交接检查改动前后的代码提交分别为 `4e1395c1` 与 `93812808`。先沿用 SSH 临时写入并清除随机标记、另一端只读核实的账本配对。补查另需有效授权，同步核对账号、连接代次、记录路径、会话、轮次与输入，前后两次读取必须相符。只用实时证据补充运行与等待，不通过观察连接写入或处理请求。多路证据中优先呈现已核实的等待。撤销补查权限仅约束这条新增路径，现有 SSH 扫描、账本与监听仍需单独实现设备授权。

## 为什么无法给整台设备自动开启

- [六组原版窗口](../docs/research/execution-coverage-20261224/receipts/windows.jsonl)来自 Fedora x86_64，RPM 26.1215.41732，未登录。默认启动与预启服务后设置 `CODEX_APP_SERVER_USE_LOCAL_DAEMON=1` 均另启 stdio，工作区切换服务已注册且列表为空。显式设置 `CODEX_APP_SERVER_WS_URL` 可连接既有服务，但窗口未注册工作区切换服务。三组均未切换真实工作区。
- 原版窗口选择 `ssh-websocket-v0`。通过进程和套接字两端确认，远端相同 `CODEX_HOME` 能复用已有服务，冷启动会新建，换目录会另建。三组均止于 `login-required`。
- [35 轮无头运行](../docs/research/execution-coverage-20261224/receipts/exec.jsonl)使用 0.180.0。11 轮基础对照中，真实 TypeScript SDK 的 `run` 与 `runStreamed` 默认新建及续聊共四轮均独立。同一会话改用显式远程参数续聊后能加入共享服务，来源仍是 `exec`。另 24 轮分别设置自动启动开、关、仅桌面地址、自动启动加桌面地址。普通 `exec --json` 与直接使用 SDK 底层 `--experimental-json` 各 0/8 加入，显式 `exec --json --remote unix://` 为 8/8。后 24 轮未调用 SDK 库。
- [旧版目录与锁文件](../docs/research/execution-coverage-20261224/receipts/legacy.jsonl)共 17 组。0.180.0 观察端组合来源筛选、索引或扫描、分页大小，十二种列表查询均漏掉 0.120 和 0.130 的实验会话。0.140 仅在显式包含 exec 的八种组合中出现，执行时没有对应锁文件。通过已知测试文件名直接读取，运行中与崩溃后读数相同。不能用目录枚举证明覆盖。
- [写锁试验](../docs/research/remote-admission-20261224/writers.mjs)通过 SSH 读目录、元数据和文件通知。六组中运行、等待、已完成仍加载、独立进程退出及共享服务接手期间，锁文件元数据均未变，未收到对应变更。[随包版批准组](../docs/research/execution-coverage-20261224/receipts/writers/desktop-approval.jsonl#L38-L41)确认卸载后又过 2.6 秒仍有文件，[另四次延长观察](../docs/research/execution-coverage-20261224/receipts/late/)未复现残留。原因未定，文件存在性不能说明执行状态。

## 复核与下一步

在仓库根目录可离线核对回执。校验器同时检查未获授权、逐条撤权、重复卡片、交接前后时序与原生读数的反例。

```sh
node docs/research/remote-admission-20261224/verify.mjs
python3 docs/research/execution-coverage-20261224/verify.py
(cd docs/research/execution-coverage-20261224 && sha256sum -c --quiet SHA256SUMS)
```

复跑双进程场景需在包含本报告的原型分支独立工作树使用对应[实验脚本](../docs/research/remote-admission-20261224/run.sh)。以 Linux 普通用户运行，需允许用户、挂载、网络和 PID 命名空间，安装 OpenSSH、独立 CLI 包和 Node。默认使用当前独立 CLI，`CLI_PACKAGE=desktop` 选择 Fedora 随包版，也可指定独立包目录。写锁组在 `4e1395c1` 采集，未调用看板。当前主线没有接入实验授权入口。

```sh
npm ci
npm run build:core
export BUILD_ROOT="$PWD"
lab=docs/research/remote-admission-20261224
for kind in input approval; do
  bash "$lab/run.sh" "$kind" pair
  WITHHOLD_HANDOFF=1 bash "$lab/run.sh" "$kind" pair
  bash "$lab/run.sh" "$kind" writers
done
EXTRA_UNLOAD_SAMPLE=1 CLI_PACKAGE=desktop bash "$lab/run.sh" approval writers
```

原型分支类型检查通过，自动回归 1755 项通过、14 项跳过。撤权发生在核对中途时的归档确认仅有夹具证据。在主线 `e67c7b6d` 快照应用原型前后，均只有同名项目一项断言失败，默认英文返回「This device」，用例期望「本机」。显式中文下该文件四项通过。该快照叠加原型后会话发现测试 204 项全过，用随包 CLI 复跑[两种静默交接](../docs/research/execution-coverage-20261224/receipts/integration/)均在第一次检查发现阻塞。

**仍缺真实账号和设备证据。** 需在专用环境核实跨机配对、能否从目标卡片进入实际持有请求的客户端、工作区隔离、退出与升级。还需要能证明所有执行入口均受覆盖的官方能力。未更改用户启动方式，未启用整机管理，未还原 Dora 当时的具体原因。本轮不构成发布验收。
