# 12 月 2 日架构审查回执索引

受验的本地 `main` 为 `efa31fed136cd69f19b01a55bf70035ab26e4fdf`。`253cbc1574db1b738e496947d40275d9e1123c03` 是先前完成文档交付的检查点，两者都保留了完整回执。[批次与合入记录](architecture-review-20261201.zh.md#12-月-2-日续审)

最终回执的实际文件为 `/home/herman/Documents/Codex/2026-12-02/architecture-concept-review/efa31fed/verification.json`。同目录 `evidence.zip` 的 SHA-256 为 `5493d77511035080c06fd2eda7f0d5e7611eefeb37058ff78a41a313ffa7e002`。核对了 ZIP 的 113 个唯一条目与 CRC、`continuation/final-start.sha` 和 `continuation/final-finish.sha` 的完整提交、`batches.tsv` 的五笔快进及 `changes.tsv` 的逐文件统计。较早检查点的实际回执为 `/home/herman/Documents/Codex/2026-12-02/architecture-concept-review/253cbc15/verification.json`。

## 命令与原始结果

本机可直接打开[最终回执](/home/herman/Documents/Codex/2026-12-02/architecture-concept-review/efa31fed/verification.json)和[原始日志包](/home/herman/Documents/Codex/2026-12-02/architecture-concept-review/efa31fed/evidence.zip)。插件只需读取本页即可取得提交和日志对应关系。

ZIP 根目录的 `verify.sh` 给出共用检查，`continuation/final.sh` 给出最终隔离套件与顺序，`continuation/gate.sh` 给出打包及门槛命令。下列 `final-*` 日志均在 ZIP 的 `continuation/` 下。逐批局部验证使用 `batches.tsv` 中对应前缀。

| 实际命令或入口 | 最终结果与对应日志 |
| --- | --- |
| `npm run typecheck`、`npm run lint`、`npm --prefix .agents/doc-sync run doc-sync` | 全部通过。lint 有 71 条警告。分别见 `final-typecheck.log`、`final-lint.log`、`final-docs.log` |
| `npm test` | 216 项中 213 通过，2 项 macOS 与 1 项 Windows 测试按平台跳过，零失败。`final-test.log` |
| `python3 -B acceptance/verify-typescript.py --model-only` | 11 项通过，覆盖 520 条边、1,417 次操作、40 次重开和 40 次查看。`final-model.log` |
| `continuation/final.sh` 的浏览器与公共操作、排序、回环握手、服务回归和独立 Chrome | 四组分别通过 26、1、3、88 项。原生挂载、PWA 可安装性通过，门槛自身单测 23 项通过。`final-isolated.log` |
| `python3 -B acceptance/release_gate.py`，传入 Linux 与 macOS 两份归档 | 退出 `2`，`releaseReady=false`。31 项需求中 17 项通过、14 项待验，4 种安装组合待现场凭证。`final-packages.log`、`final-identify.json`、`final-gate.json`、`final-gate.exit` |

## 干净构建补验

本机核对入口为[逐文件对照](/home/herman/Documents/Codex/2026-12-02/architecture-concept-review/efa31fed-clean-build/comparison.json)和[补验门槛报告](/home/herman/Documents/Codex/2026-12-02/architecture-concept-review/efa31fed-clean-build/release-gate.json)。

同一文档重载 preload 的独立复现另见原回执目录的 `preload-reentry.json`。官方窗口传输重连前后，轮询和窗口消息监听均从 1 份增至 2 份。该复现绑定当时的 preload 指纹，两个平台包的校验结果不证明这一生命周期缺陷已修复。

原始门槛核验了当时两份发行包，但临时归档在脚本结束时被删除。逐文件比对发现，旧工作树打包时还包含 5 个从该提交空 `dist` 构建不会生成的 `dist/ui` 文件。两次历史构建的源码、冻结模型使用的扩展和 preload 指纹可复现；完整运行时指纹不等于干净构建的指纹。历史日志保留原结果。

针对最终提交的补验位于 `/home/herman/Documents/Codex/2026-12-02/architecture-concept-review/efa31fed-clean-build/comparison.json`。同目录 `README.md`、`verify.sh`、`*-inventory.json`、`CHECKSUMS.sha256` 和 `archives/` 保存命令、逐文件清单、校验和及实际包。两包各有 154 个运行文件，逐项与干净构建一致，五个旧文件均未进入归档。Linux 包 SHA-256 为 `8f844cfcaba1dbff86f20b0a0173d9d7e593798f837cc79455d39e141a9004d3`，macOS 包为 `38e57abe99939836ac18f8f2dd81f47c57adcec28f11edca6a3b457517f2a468`。补验门槛的 80 个自动检查通过，现场状态仍为待验。没有据此认定已完成真实系统安装、升级或回退。
