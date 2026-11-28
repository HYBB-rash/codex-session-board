# 项目约定

- 代码是唯一真相。
- 注释会腐败，用良好可读的函数接口设计和可读的实现来达成代码的自我解释。
- 通过 TypeScript 的类型体操达成对业务领域的准确描述，而不是靠会过期的文档来标注。
- 小步提交，把 git 版本历史当 log 来用。

## 工作入口

- 开工先读[架构概览](docs/architecture.zh.md)。进入目标目录前，补读尚未加载的各级适用 `AGENTS.md`。
- `src/` 是产品实现，入口和各模块职责见[源码导航](src/README.zh.md)。
- `scripts/` 维护构建、打包、安装和提交检查。`acceptance/` 维护冻结行为模型、验收脚本和发布证据。
- `docs/` 保存架构和验收资料，写入前读[文档规则](docs/AGENTS.md)。`.agents/notes/` 保存[长期决策理由](.agents/notes/README.zh.md)，`.agents/skills/` 保存项目工作流。

## 上下文提交

- 交付产品或项目上下文改动前，对照 Git 差异确认受影响的文档并完成更新，再运行 `npm --prefix .agents/doc-sync run doc-sync`。首次使用先运行 `npm ci --prefix .agents/doc-sync`。
- 每完成一次项目上下文写入，校验后单独提交该批上下文。
- 若上下文描述尚未提交的产品改动，把上下文提交紧接在对应代码提交之后，并在同一变更中交付两笔提交。暂存前核对路径，保留其他工作的暂存内容。可用 `agent-git` 时用 `agent-git commit`。
- [提交检查](scripts/hooks/pre-commit)从文件数和增删行数中排除项目上下文与本地校验配置。纯上下文提交跳过产品升版，混合提交按其中的产品改动判断。
