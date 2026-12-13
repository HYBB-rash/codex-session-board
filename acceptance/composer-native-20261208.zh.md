# 原生 Composer 契约与现场验收

## 现场结果

2026 年 12 月 8 日，用同一份 Enhancer 功能实现和同一套场景验收官方 Linux x64 DEB `26.1201.41126` 和 `26.1123.101703`。两份官方包以只读方式挂载，分别生成受验副本。原生窗口和 App Server 运行在断网 Fedora 45 容器中，用合成账号和回环模型服务隔离日常数据。Linux 候选归档 `0.4.73` 解包后复验，两份官方 DEB 的十二次运行全部通过。两个对应的 Fedora RPM 衍生版也各通过六个场景。

| 场景 | 两份官方 DEB 的结果 |
| --- | --- |
| `clean` | 主按钮写入一条 TODO，回车写入同一记录的下一修订。多行正文、原生编辑器文档、PNG 和普通文件字节、计划模式、模型与推理力度可重开。写入失败保留输入，手动重试成功。双窗口保存各自内容及记录，TODO 路径的模型请求为零。 |
| `callbacks` | 隔离副本捕获真实的自动提交和标注直发回调。调用各回调时，TODO 接管在宿主发送函数体之前结束该路径，普通会话进入函数体。 |
| `late` | 在真实存储写入挂起时释放会话并打开新编辑器。旧保存之后可完成，新编辑器的输入和状态保持有效。 |
| `replace` | 比较两个实际编辑器对象，确认旧对象已卸载、新对象不同且只有新对象的提交写入记录。 |
| `settings` | 隔离存储模拟已有权限和工作树设置。重开后原生界面显示 Full access，实际再保存得到同一权限模式。工作树不可用时报告部分恢复，并保留原修订。 |
| `ordinary` | 普通输入框在真实 App Server 成功发出一次 `thread/start`、一次 `turn/start`，回环模型收到预期正文。 |

`candidate-0473-deb-41126-clean.log` 与 `candidate-0473-deb-101703-clean.log` 包含实际选择的 `gpt-6.1-sol` 和 `medium`、两次保存的附件摘要和双窗口隔离。
本地生成目录 `state/acceptance/composer-20261208/` 保留 `candidate-0473-deb-<构建>-<场景>.log`、`candidate-0473-rpm-<构建>-<场景>.log` 及其退出码。构建来源、归档 SHA-256、factory 范围及重建索引命令见[构建分析回执](composer-build-analysis-20261208.zh.md)。

标注测试调用实际宿主回调，未在标注菜单重放整条操作。窗口测试观察关闭和重开导致的实际挂载替换。同会话挂载替换、重复挂载、归属变化、旧异步响应和输入冲突的细粒度断言见 bridge 回归（`90495545:src/installer/todo-native-bridge.test.ts`）。账号和模型服务使用隔离测试数据，现场范围为 Linux x64。其他平台和真实账户未纳入本次现场验收。

两份官方构建在同一离线配置的普通项目会话中都只提供 `This computer`，普通权限下拉也不可用。补验发现旧实现会把已有工作树设置静默改为本机。修复后打开会话时核对实际工作树类型与起点，宿主回退则报告部分恢复并保护保存。两份构建均验证权限恢复和工作树不可用的失败路径。这轮运行结束时尚未验收可选择工作树时的成功往返。`deb-41126-settings-availability.jsonl` 和 `deb-101703-settings-availability.jsonl` 保留了离线探测结果。

## 工作树补验与最终候选

2026 年 12 月 8 日，在相同两个官方构建及对应 Fedora RPM 上，从 Linux 候选归档 `0.4.77` 解包，各跑七个场景，合计 28 次通过。现场依然使用断网隔离用户和新建测试数据。测试脚本为 `worktree` 场景提供单个工作树入口的功能开关，其他场景沿用默认开关。原生 Git 查询、输入框、设置与保存流程由受验应用执行。

原生界面创建本机项目，Git 接受实际的 `main` 分支。通过原生 `/worktree` 建议选择工作树模式，保存的首个修订包含 `branch/main`。重开后再次保存，第二个修订中的工作树类型、分支和环境字段与首个修订一致，共产生零次模型请求。独立的 `settings` 场景依旧覆盖宿主不可用时保留原修订并报告部分恢复。环境配置路径在本次成功往返中为 `null`。

本地生成目录 `state/acceptance/composer-20261208/` 中的 `candidate-0477-<包类型>-<构建>-<场景>.log` 及 `.exit` 对应本次结果。最终候选清单为 `candidates/0.4.77/candidate.json`。同一次复验还重新生成了官方构建索引、差异与原文摘要，参见 `state/acceptance/composer-builds/verified-0477/verification.log`。

## 复验命令

解包上述任一 DEB，令 `COMPOSER_APP` 指向解包目录内的 `usr/lib/chatgpt`。使用具备 [Fedora 测试依赖](README.md#fedora-rpm-兼容性)的隔离镜像，设置 `FEDORA_TEST_IMAGE`。`worktree` 场景还需要镜像中可以执行的 Git。在仓库根目录运行：

```bash
npm run build
for scenario in clean callbacks late replace settings worktree ordinary; do
    podman run --rm --pull=never --network=none --user 0:0 \
        --security-opt label=disable --security-opt seccomp=unconfined \
        --volume "$COMPOSER_APP:/codex-original:ro" \
        --volume "$PWD/dist:/runtime:ro" \
        --volume "$PWD/acceptance/live/composer:/suite:ro" \
        --entrypoint /usr/bin/bash "$FEDORA_TEST_IMAGE" \
        /suite/run-native-composer.sh "$scenario" || exit
done
```

```bash
npm run typecheck
npm run lint
npm test
node --test acceptance/board-interaction.test.mjs
node acceptance/check-candidate.mjs
python3 -B acceptance/verify-typescript.py --model-only
python3 -B -m unittest discover -s acceptance -p test_release_gate.py
npm --prefix .agents/doc-sync run doc-sync
python3 -B scripts/board-candidate.py build --ref 5171d9df --version 0.4.77
```

本地生成目录下的 `candidates/0.4.77/candidate.json` 记录两份归档的内容、完整性检查和摘要。macOS 此次只验证打包，正式发布门槛仍需要对应宿主的完整现场凭证。

## 独立接入与提交

独立实现者以新的上下文只接收公开类型、调用示例和诊断说明。实验在功能层增加保存前的空白检查，有附件时仍允许保存，继续携带原接管请求 ID。实验没有读取 bundle 或修改适配器。示例实现（`90495545:src/runtime/board/composer-example.ts`）与其契约回归（`90495545:src/runtime/board/composer-example.test.ts`）可以复核结果。

| 提交 | 交付 |
| --- | --- |
| `404d2fda`、`d28e8574`、`e03a0707`、`c21157ae` | 绑定具体挂载、公开契约、TODO 迁移、依赖检查及独立示例。 |
| `d2fa7c03`、`c2cc65f3`、`abc5dbaa` | factory 提取、可重建索引及 `index`、`diff`、`source` 命令。 |
| `481d4419` | 官方 DEB 适配、窗口草稿隔离和自动提交及标注直发保护。 |
| `1cdb02cf` | 契约、源码导航与构建分析记录。 |
| `307cb930`、`a88a0057` | 现场驱动、回调夹具、真实窗口生命周期与延迟存储场景。 |
| `75a33e0f` | 共用现场运行入口、原生输入往返和普通会话回归。 |
| `af24a02e`、`5cc661a8` | 检测宿主回退、保护旧工作树设置及真实窗口的设置恢复回归。 |
| `5171d9df` | 在两份官方构建及 Fedora 衍生版中验证原生工作树设置成功往返。 |
