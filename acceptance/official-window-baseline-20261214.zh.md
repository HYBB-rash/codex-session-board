# P0 官方窗口与历史恢复冻结记录

2026 年 12 月 14 日。以开工时本地 `main` 的 `f144a4e85dd98b096225b8a403628085539c1999` 和 `1.0.23` 为复现对象。相对[调查报告](../docs/research/unified-official-window-architecture-20261214.zh.md)提交 `b84d6046` 只有侧栏提示监听 `src/ui/entry/desktop/task-info.tsx` 和版本变化。冻结后同步的 `e18cfdaa` 增加云端归档回归与测试命令，未修改以下受测入口。P0 没有改变产品安装或运行逻辑，提交钩子的版本递增不改变冻结对象。

## 复现与清单

从含本文的工作树根执行。需有完整 Git 历史、Node 24、npm、Python 3.11+、tar。只构建 Enhancer，在新的临时目录中读取历史源码，保留输出供核验。历史脚本只对明确指定的旧构建运行，禁止在当前候选中把旧缺陷当成功条件。

```bash
baseline=$(mktemp -d)
git archive f144a4e85dd98b096225b8a403628085539c1999 | tar -x -C "$baseline"
(
  set -e
  cd "$baseline"
  npm ci --include=dev
  npm run build
  for platform in linux-x86_64 macos-arm64; do
    node dist/bin/codex-enhancer.js package 1.0.23 state/archives "$platform"
  done
  python3 -B acceptance/release_gate.py --identify --archive linux-x86_64=state/archives/session-board-1.0.23-linux-x86_64.tar.gz --archive macos-arm64=state/archives/session-board-1.0.23-macos-arm64.tar.gz
)
python3 -B acceptance/official_window_baseline.py --archives "$baseline/state/archives"
python3 -B acceptance/official_window_baseline.py --files
CODEX_BASELINE_ROOT="$baseline" node --test acceptance/official-baseline/replay.mjs
python3 -B -m unittest discover -s recovery/fixtures -v
```

[文件清单与发行摘要](official_window_baseline.py)从固定提交逐文件输出路径、责任类别和原因，覆盖 689 项。A 移除旧安装或写入能力，B 重构入口和门槛，C 保留共享行为或不在范围内的证据，D 仅隔离恢复。多标签文件先拆职责，具体调用关系与处置见调查报告第 4 节。`--archives` 对每件发行清单及声明的运行文件逐一复核。独立打包时间会改变 tar 摘要，比较内部清单。`--identify` 只验交付物，不能签收平台。

|目标|基线实物|原装客户端样本与限制|
|---|---|---|
|Fedora x86_64|Linux 清单 305 文件，schema 1，sessionProtocol 1，inPlaceProtocol 1|`chatgpt-26.1209.21633-1.x86_64` 为本机 N。`26.1209.22210-1`、`26.1209.32027-1` 为已登记的后续签名构建，见[指纹](../src/installer/official-rpm.ts)和[分别安装的证据](native-modes.zh.md)。没有从 N 连续升级的证明。|
|macOS arm64|Mac 标签清单 305 文件，schema 1，sessionProtocol 1，在 Linux 构建|本次只读观察 Apple Silicon、27.2.1、`/Applications/ChatGPT.app` 26.1209.41427，签名要求和严格验签通过，`app.asar`、`webview.asar` SHA-256 前缀 `5263f5ab`、`a2f3c118`。系统原件已有活跃窗口。无 N+1 实物，旧签名副本不作证明。|
|Windows 11 x64|`releasePlatforms` 无此项，空值表示缺失|现有 MSIX 离线只读解析为 `OpenAI.Codex` x64 `26.1120.6357.0`，归档 SHA-256 `70a09c02a0dab1411fff42a6d9ec8ae8a6ef1c03686c0c8fdcfdbf0fc90dbbdc`。有签名文件不等同系统验签。无新版本实物。|

两份归档识别器的运行文件摘要均为 `be7f50af06aa69e69a255dd5a6a6f76f2d85ef495a679d6776d6dfeb8728c46b`。固定样本中的 `syntheticRejected` 仅供未知版本拒绝测试。三平台需在受控专机以官方渠道对同一安装先后采集版本、发布者、资料归属、原生入口、实际监听和 UI 证据，原装 N+1 缺失的情况维持阻塞。

## 反例与资料边界

[用例索引](official-baseline/index.json)逐项记录输入、期望、实测和证据位置，绑定八个输出文件摘要。[隔离重放](official-baseline/replay.mjs)实跑 7/7 符合历史行为。Mac 接受已退出 PID 和旧端口，Windows 有页面无侧栏超时且盘符和 UNC 均被拒，清单缺 shim 被接受，非空目标静默跳过，控制器失联两分钟桥仍在。Windows 端口替换及 PID 重用已有拒绝保护，是正对照。均为生产代码的隔离夹具。

[历史布局](../recovery/fixtures/layouts.py)和[夹具校验](../recovery/fixtures/test_layouts.py)实跑 4/4。包含两个用户、原地登记、预览、两代 Mac 恢复材料、Windows 自定义入口、解包安装、WAL 和故障样本。程序和签名是惰性占位，绝不当作可用官方原件。真实安装来源与七处历史备份见[既有保全记录](product-release-final-20261214.zh.md)。其旧样本有未交接项，不能给今天的切换授权。

|归属|盘点对象|迁移界限|
|---|---|---|
|每用户、每安装|XDG `official`、`preview-rpm`、`in-place`，解包 `state/`，旧快捷方式和用户配置|按回执和规范化根定位。非空目标和多来源都保留，禁止默选。|
|安装实例内的账号与工作区|`session-board` 的账本、记录、项目、Chat/Work 目录、偏好、历史同步、未决写入、旧库快照|按作用域独立备份。未决只核对，不重放。|
|所属主机|Session 与优先级修订、身份、工作树和草稿|保留原位。旧待办仅由[保全工具](../scripts/session-retirement.zh.md)处理。|
|系统与官方应用|RPM 事务、签名原件、回执、发行库、进程、锁、服务凭证、登录与 Keychain|区分核验材料和临时状态。凭证不复制，官方程序不复制，安装文件不写回。|
