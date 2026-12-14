# 发布验收门槛

本页说明现行候选门槛。目标行为以[产品原则](../docs/product-principles.zh.md)为准。门槛直接运行生产代码测试、交付物检查和真实环境证据，历史验收记录不参与当前判定。

从候选源码构建后，向门槛提供同版本的 Linux x86_64 和 macOS arm64 发行归档。`--identify` 读取每个归档的 SHA-256、平台、版本和运行文件清单，并核对归档源码与本地构建。

每份归档旁边保留同名 `.sha256` 文件。交付断言核对两份归档的离线资源、测试、迁移说明、数据与缓存排除、内部运行文件清单和外部 SHA-256。报告按平台在 `archives` 的 `deliveryChecks` 列出内容或校验缺口。

```bash
npm run build
python3 -B acceptance/release_gate.py --identify \
  --archive linux-x86_64=/path/to/linux.tar.gz \
  --archive macos-arm64=/path/to/macos.tar.gz
```

候选清单由 `acceptance/check-candidate.mjs` 校验。它检查当前操作登记、CLI 命令、交付目标、现场证据路径和测试名。`candidate-map.json` 中的 `partial` 和 `pending` 项继续显示为未完成，不能因为自动夹具通过而自动关闭。

现场凭证保存在候选源码目录之外，并绑定候选源码指纹、发行归档、运行文件、宿主和带时区的观察时间。`runs` 使用 `check` 字段引用 `candidate-map.json` 的当前交付目标，每个平台各有一条记录。每条记录的 `assertions` 从 1 开始，必须包含实测结果和非空原始附件。安装、升级、回退和卸载使用 `installationRuns`，分别覆盖 Linux 与 macOS 的副本和原地路径。

```json
{
  "schemaVersion": 1,
  "sourceSha256": "候选源码指纹",
  "runs": [
    {
      "check": "linux-delivery",
      "platform": "linux-x86_64",
      "version": "0.9.80",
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
- 归档识别器执行双平台产物完整性、源码指纹、运行文件指纹和 SHA-256 检查。

```bash
python3 -B acceptance/release_gate.py \
  --archive linux-x86_64=/path/to/linux.tar.gz \
  --archive macos-arm64=/path/to/macos.tar.gz \
  --evidence /path/to/evidence.json
```

只有 `releaseReady: true` 且退出码为 `0` 才表示完整门槛通过。退出 `1` 表示输入、自动检查、交付物或现场断言失败。退出 `2` 表示仍缺少现场证据或其他待验证项。缺少归档、缺少安装方式、缺少附件、过期记录、跳过测试和失败测试都会保持未通过。

## 2026 年 12 月收敛候选

当前清单有 22 个共享操作、7 个 CLI 命令、12 组交付目标。40 项还有现场断言。自动入口按清单逐名核对生产回归的 TAP 结果。漏跑、跳过、重名、断言错配和归档混入已退役文件须单独核查，不得以套件退出成功代替。保留 TAP 的 `TODO` 指令判定。

- 复核本机和 SSH 的执行证据、系统失败、停止归因、旧版 v2/v8/v7 更正和人工决定保护。等待期间不得归档。冷启动、事件遗漏、同秒新轮、读取中再次通知和重连分别复验。
- 记录 33 条正常会话与另有 3 条异常时的全部发布及侧栏和看板节点。账号、单主机和隐藏阅读器撤权须含迟到结果。保留原生草稿。目录和通知触发的阶段切换都要在账本发布点暂停，核对上次归列、写入拒绝和失败后的恢复。
- 以[数据保全步骤](../scripts/session-retirement.zh.md)核对每个范围、原件和逐条回执。在线副本只证明取样时可取回。缺连接、未停写、待处置或未核实的数据不得切换。旧 HTTP 请求必须明确失败。
- 从同一归档分平台复验全新安装、旧补丁升级、未知构建拒绝、回退及卸载。旧写端不可打开新账本。模拟宿主不能满足正式进程所有权条件。

在隔离 Linux RPM 环境中解包候选后逐项复验双入口。`lifecycle` 在批准和输入两条路径逐轮检查宿主账本、独立原生目录、搁置、恢复自动、归档阅读和恢复后的原始轮次。`reconnect` 只终止来宾中核实过的看板子进程，检查同一文档重连、旧请求取消、单次挂载和新请求读回。保留每项原始回执及隔离条件。

```bash
for scenario in ordinary enter attachments worktree windows stop lifecycle reconnect; do
  bash acceptance/live/composer/run-rpm-composer.sh "$EXTRACTED_LINUX" "$scenario" || exit 1
done
```

离线导航夹具为两项账号读取提供合成身份，原生派发仍走隔离 API 密钥与回环模型。它验证草稿首发、焦点和同一浮窗，不能代替真实登录、账号切换或线上服务回执。任何平台都不得由另一平台的结果推定通过。

## 12 月 14 日收尾补验

[原候选结果](product-convergence-final-20261214.zh.md)只适用于 `87f5c676`。本轮保留全部现场要求。清单增加来源与项目不符、目录换代、安装实例隔离和 Mac 通知重载的自动回归。正式门槛仍需两平台逐项出具当前归档的原始附件。

[完成状态反例](chat-work-completion-detection-20261214.zh.md#repair)中的同键缺时已增加[回归](../src/extensions/cloud-management.test.ts)。只在当前终态、输入、消息与有效时间吻合时补齐缺失值，重复观察不得加版。[终态修复验收](chat-work-completion-fix-20261214.zh.md)覆盖已绑定分支、同请求无时间回执、等待与移交、冲突失效和归档复验。断网渲染器使用合成流和临时账本。`chat-work` 维持 `partial`，两平台仍须在专用登录空间分别核对真实请求与输入的绑定、连续两轮、前后台切换、关闭重开、重连、长轮、双窗口、等待、移交和迟到时间。无时间终态、不同有效时间与失效重放均不得开放归档。同轮同时间换消息也必须拒绝派发。连续候选只用于隔离验证，仍须在登录环境以独立任务结果核对 Work 可选字段缺省及切页漏报。
