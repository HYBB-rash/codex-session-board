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
      "version": "0.7.47",
      "archiveSha256": "发行归档指纹",
      "runtimeSha256": "运行文件指纹",
      "host": {"os": "linux", "arch": "x86_64", "machine": "隔离主机", "codexBuild": "目标版本"},
      "operator": "验收人",
      "observedAt": "2026-12-11T12:00:00+08:00",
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
