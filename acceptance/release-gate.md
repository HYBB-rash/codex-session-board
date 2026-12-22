# 发布验收门槛

本页说明现行候选门槛。目标行为以[产品原则](../docs/product-principles.zh.md)为准。门槛直接运行生产代码测试、交付物检查和真实环境证据，历史验收记录不参与当前判定。

从候选源码构建后，向门槛提供同版本的 Fedora x86_64、macOS arm64 和 Windows x64 工程验收归档。`--identify` 读取每个归档的 SHA-256、平台、版本和运行文件清单，并核对归档源码与本地构建。

每份归档旁边保留同名 `.sha256` 文件。交付断言核对三份归档的离线资源、测试、迁移说明、数据与缓存排除、内部运行文件清单和外部 SHA-256。报告按平台在 `archives` 的 `deliveryChecks` 列出内容或校验缺口。

在干净的已提交工作树中，可从 Git 快照重建全部工程归档。以下命令需要本机已有 npm 缓存。输出目录下不能有同版本候选。再次复验可指定另一个新的 `--output` 目录。

```bash
version=$(node -p 'require("./package.json").version')
python3 -B scripts/board-candidate.py build --ref HEAD --version "$version" --offline
```

`state/acceptance/candidates/<版本>/candidate.json` 记录提交、归档、构建日志和 `release-gate.json` 的摘要。构建过程不提交现场证据。仅在自动断言和三份归档通过、现场项目全部待验、门槛退出码为 2 时生成工程候选。`releaseReady` 仍为 `false`。缺少自动结果、断言重名、跳过所需测试或出现交付问题均中止构建。现场通过后需另存带独立证据的新报告。

```bash
npm run build
python3 -B acceptance/release_gate.py --identify \
  --archive linux-x86_64=/path/to/linux.tar.gz \
  --archive windows-x64=/path/to/windows.tar.gz \
  --archive macos-arm64=/path/to/macos.tar.gz
```

候选清单由 `acceptance/check-candidate.mjs` 校验。它检查当前操作登记、CLI 命令、交付目标、现场证据路径和测试名。`candidate-map.json` 中的 `partial` 和 `pending` 项继续显示为未完成，不能因为自动夹具通过而自动关闭。

现场凭证保存在候选源码目录之外。`runs` 按 `check` 记录当前目标。`linux-delivery`、`macos-delivery`、`windows-delivery` 只接受对应平台，其余公共目标必须分别核验三次。`installationRuns` 按 `mode` 和 `platform` 单独提交，唯一模式是 `official-window`。宿主配对为 `linux-x86_64` 对 `linux/x86_64`、`macos-arm64` 对 `darwin/arm64`、`windows-x64` 对 `win32/x64`。拒绝副本和原地证据。

当前[安装断言](release_gate.py)按每个平台 8 项依次编号，涵盖原件、启动、套接字、挂载、撤权、N 到 N+1、数据恢复与卸载、第 8 项平台专属核验。`installationRuns` 的每行沿用下方结构，用 `mode` 替换 `check` 并提供完整断言。每项须附带候选标识、实际宿主、操作者、带时区的观察时间和非空原始附件及其摘要。以下示例只展示字段，不构成签收凭证。具体现场序列见[阶段交接](official-window-phase1-20261214.zh.md)。

```json
{
  "schemaVersion": 1,
  "sourceSha256": "候选源码指纹",
  "runs": [
    {
      "check": "linux-delivery",
      "platform": "linux-x86_64",
      "version": "1.0.74",
      "archiveSha256": "发行归档指纹",
      "runtimeSha256": "运行文件指纹",
      "host": {"os": "linux", "arch": "x86_64", "machine": "隔离主机", "codexBuild": "目标版本"},
      "operator": "验收人",
      "observedAt": "2026-12-14T06:00:00+08:00",
      "assertions": [
        {"index": 1, "status": "pass", "observation": "实测结果", "artifacts": [{"path": "logs/run.txt", "sha256": "附件指纹"}]}
      ]
    }
  ],
  "installationRuns": []
}
```

门槛自动执行以下入口。

- `node acceptance/check-candidate.mjs` 校验当前候选清单。
- `acceptance/public-operations.test.mjs` 和 `acceptance/board-interaction.test.mjs` 运行现行 HTTP、MCP、交互和边界回归。
- `python3 -B -m unittest discover -s acceptance -p test_release_gate.py` 校验门槛、归档、附件和证据拒绝条件。
- 归档识别器执行三平台产物完整性、源码指纹、运行文件指纹和 SHA-256 检查。

```bash
python3 -B acceptance/release_gate.py \
  --archive linux-x86_64=/path/to/linux.tar.gz \
  --archive windows-x64=/path/to/windows.tar.gz \
  --archive macos-arm64=/path/to/macos.tar.gz \
  --evidence /path/to/evidence.json
```

只有 `releaseReady: true` 且退出码为 `0` 才表示完整门槛通过。退出 `1` 表示输入、自动检查、交付物或现场断言失败。退出 `2` 表示仍缺少现场证据或其他待验证项。缺少归档、缺少安装方式、缺少附件、过期记录、跳过测试和失败测试都会保持未通过。

## 2026 年 12 月收敛候选

当前清单有 22 个共享操作、7 个 CLI 命令、13 个交付目标。41 项仍有现场断言。清单与源码中的 TAP 测试名逐项对应。窗口协议、会话协议、注入文件和源码摘要均需核对。

- 复核本机和 SSH 的执行证据、系统失败、停止归因、旧版 v2/v8/v7 更正和人工决定保护。等待期间复验来源客户端的归档资格。Codex 取消、影响变化和非交互确认均不得派发。冷启动、事件遗漏、同秒新轮、读取中再次通知和重连分别复验。
- 以[官方归档说明](https://help.openai.com/en/articles/20001333-archiving-and-deleting-codex-chats-in-the-chatgpt-app)、[App Server](https://developers.openai.com/codex/app-server/) 和[工作树说明](https://developers.openai.com/codex/app/worktrees/)为核对线索。按构建区分静态调用链、合成回执、隔离窗口与真实登录证据。用专用会话核实定时任务刚创建即归档、确认期间任务变化、取消与恢复、子会话、受管工作树、当前页草稿及撤销。分别核实本机、SSH 与 Remote Control 归属和可用能力。无确认能力的入口不得代确认。
- 用[Work 撤销对照](archive-undo-receipt.test.mjs)核对看板和侧栏的归档回执送达与丢失，并覆盖先撤销、后到达回执的时序。检查恢复归列、再次管理、重开后持久化结清及写入次数。[历史同步回归](archive-reconciliation.test.mjs)覆盖旧凭据、恢复回执丢失、相反结果、写端占用、范围变化和迟到分页。`bash acceptance/live/cloud-probe.sh --obligations` 使用隔离官方渲染器和模拟云端请求。真实登录环境仍须用专用测试会话核对跨设备恢复与网络时序。
- 记录 33 条正常会话与另有 3 条异常时的全部发布及侧栏和看板节点。账号、单主机和隐藏阅读器撤权须含迟到结果。保留原生草稿。目录和通知触发的阶段切换都要在账本发布点暂停，核对上次归列、写入拒绝和失败后的恢复。
- 以[数据保全步骤](../scripts/session-retirement.zh.md)核对每个范围、原件和逐条回执。在线副本只证明取样时可取回。缺连接、未停写、待处置或未核实的数据不得切换。旧 HTTP 请求必须明确失败。
- 从同一归档分平台复验全新安装、旧补丁升级、未知构建拒绝、回退及卸载。旧写端不可打开新账本。模拟宿主不能满足正式进程所有权条件。

## 12 月 14 日收尾补验

[原候选结果](product-convergence-final-20261214.zh.md)只适用于 `87f5c676`。新窗口必须独立核对当前安装、文档代次、完整侧栏和授权范围。旧脚本的原地安装、关闭沙箱或复制宿主不得用于本轮实机复验。独立 Electron 和历史数据演练不能填入真机放行字段。

[完成状态反例](https://github.com/HYBB-rash/codex-session-board/blob/116d2232a26a258b3871b9a401cb94f906d2b273/acceptance/chat-work-completion-detection-20261214.zh.md#repair)中的同键缺时已增加[回归](../src/extensions/cloud-management.test.ts)。只在当前终态、输入、消息与有效时间吻合时补齐缺失值，重复观察不得加版。[终态修复验收](https://github.com/HYBB-rash/codex-session-board/blob/116d2232a26a258b3871b9a401cb94f906d2b273/acceptance/chat-work-completion-fix-20261214.zh.md)覆盖已绑定分支、同请求无时间回执、等待与移交、冲突失效和归档复验。断网渲染器使用合成流和临时账本。现场证据沿用 `chat-work` 标识，当前只验 Work，状态仍为 `partial`。各平台须在专用登录空间分别核对真实请求与输入的绑定、连续两轮、前后台切换、关闭重开、重连、长轮、双窗口、等待、移交和迟到时间。归列、搁置和原生归档分开验证。无时间终态、等待和移交均须核实来源客户端的实际资格。旧点击遇到新输入、换消息或版本变化必须拒绝派发。连续候选只用于隔离验证，仍须在登录环境以独立任务结果核对 Work 可选字段缺省及切页漏报。
