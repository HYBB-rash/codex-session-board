# P1.0 原生前端兼容性首轮验收

**首轮结论。** P1.0 的检测、静态差异、隔离运行、受限 Agent 维修和候选门禁骨架已完成。B 模式已达到“自动检查，必要时能自动调用维修 Agent，独立结果仍需人工批准”的试点程度。它还没有达到可对未知官方构建自动发布的程度，也不能把未知构建自动接入现有启动器。

## 证据范围

本轮固定在 Fedora Linux x86_64。旧官方构建为 `26.1209.21633`，新官方构建为 `26.1212.21740`。索引、差异和窗口证据在本机受限目录 `/home/herman/.local/state/codex-enhancer-p1-20261216/`，其中 `legacy/` 是首次扫描，`shared/` 是修正后的扫描和差异，`live-lab/` 是两版隔离官方窗口，`trust/` 是官方 Fedora 源和 `26.1212.42035` RPM 的验签及启动准入证据。

静态扫描分别读取 9,482 和 9,573 个打包 JavaScript 文件，旧工具在 15 个抽样模块中只覆盖 1 个。修正 renderer entry 后两版都定位到 15/15 个抽样模块，重复 ID 仍产生多个候选，索引不会自动启用绑定。`shared/diff.json` 把历史更新判为 74 个 changed、126 个 ambiguous、3 个 missing，行为仍要求运行时验证。

隔离官方窗口用完整官方资源、临时资料、临时账号和回环模型运行。两版各完成 12 次模式切换、4 次看板抽屉开合、容器重挂和同轮执行读回。每版一轮 `turn/start`，零次 `turn/interrupt`，未发送草稿和窗口焦点保持。没有真实登录、正式安装或多平台证据。

## 自动维修试点

`scripts/compatibility-maintenance.mjs` 提供 `check` 和 `repair`。`check` 复用共享索引差异并输出 `no-static-change`、`runtime-verification-required` 或 `repair-required-*`，永远不会自动启用绑定。`repair` 用只读基线、结构化输出和工作树限制调用 `codex exec`，只允许 `src/extensions/desktop/`、`src/runtime/` 和专用兼容性测试目录，越界路径或缺少独立结果时输出 `blocked`。

本轮在临时 Git 工作树中实际调用一次 `codex exec`。Agent 将 `legacyMode` 适配改为 `nativeMode`，运行指定 Node 测试并返回结构化结果，没有修改测试、脚本或发布配置。一次经脚本封装的重复调用因工作树含有未预期控制文件而被阻止，这个失败也保留为门禁证据，说明“Agent 返回成功”不能代替工作树净差异检查。

## 当前风险和后续事项

- 启动器把官方构建身份和摘要校验编译进程序。`26.1212.42035` 已验签但仍被 `requireCompatibleBuild` 拒绝。真正的零升级需要签名、防降级的适配数据通道，不能通过跳过身份或完整性校验解决。
- 静态特征会产生同名重复候选。模块存在也不证明语义相同，`Kktf` 的运行信号在新构建中已经换位。必须把加载缓存、导出形状和行为回归分层，并在歧义时拒绝绑定。
- 现有生产代码仍有 40 个固定模块 ID，分布在 5 个适配文件中。SDK 还没有覆盖全部调用方，也没有阻止所有业务层绕过适配器。
- 真实登录、Windows 和 macOS、官方更新撤回或同版本换包、多账号多窗口、适配数据独立发布、签名候选和回退仍未验。
- L2 Agent 修复尚未形成正式候选包。下一步最小验证是让维修任务在干净独立工作树完成适配测试、真实两版回归、候选打包和越界拒绝，再把候选交给人工审批。

## 复验命令

```sh
node scripts/composer-build.mjs index --platform linux --arch x64 \
  --resources /path/to/resources --out /path/to/index
node scripts/composer-build.mjs diff \
  --reference-index /path/to/old/index.json \
  --candidate-index /path/to/new/index.json --out /path/to/diff.json
node scripts/compatibility-maintenance.mjs check \
  --reference-index /path/to/old/index.json \
  --candidate-index /path/to/new/index.json --out /path/to/check.json
npm test
npm run typecheck
npm run lint
```
