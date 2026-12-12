# Chat 和 Work 客户端缓存探查

2026 年 12 月 12 日，Linux 版本 26.1209.21633 和 26.1209.22210 的隔离窗口通过 [只读探针](../src/extensions/desktop/cloud-client-probe.ts) 检查。初次验证只覆盖诊断命令。当时看板仍主动请求云端。下文另记正式读取路径接入后的复验。

## 本地目录能提供什么

核对两个构建的 `app.asar` 主进程实现时，`localThreadCatalog.readStatus()` 按当前身份筛选来源。`readPage` 的 `sourceHistory` 选项会影响是否进入 `reconcileEntries` 补查分支。探针固定使用 `false`，只读取匹配当前账号和用户的目录页。相同版本的本地目录读到末页，仍无法证明云端无遗漏。归档和临时会话在原生目录转换时被排除。

另对日用客户端打开的 SQLite 目录做了只读汇总。`local_thread_catalog` 中 `source_kind` 为 `chatgpt` 且 `missing_candidate` 为零的 159 条记录来自一个来源，34 条标记为 `tpp`，125 条来源字段为空，22 条有关联项目。158 条 `chatgpt_async_status` 为空。该表没有最后一轮输入 ID 或终态消息 ID。`active_chat_turns` 仅登记启动实例和会话级观察，不能补全终态。此样本不代表全部历史。探针不打开数据库。

## 窗口验收

在仓库根目录构建后，使用已安装的官方 RPM，或向脚本传入另一份已解包的应用目录。脚本在独立网络和进程命名空间内启动临时资料目录、Xvfb 与桌面应用，仅启用回环接口。第二份应用目录只挂载在该命名空间内。

```sh
npm run build
bash acceptance/live/cloud-probe.sh
bash acceptance/live/cloud-probe.sh "$OTHER_RPM_ROOT/usr/lib/chatgpt"
```

[窗口夹具](live/cloud-probe.mjs) 为临时进程登记测试回执，使用合成账号调用 `node dist/bin/codex-enhancer.js official probe`，两份构建的结果相同。

| 检查 | 结果 |
| --- | --- |
| 原生目录服务 | 本地主机的分页返回条目数组和游标字段。合成账号没有对应的 ChatGPT 来源，探针报告 `not-attached` |
| 冷启动 | Chat、Work、项目各有一个待加载查询，归档查询尚未出现 |
| 手动填入测试缓存 | 识别 Work 的后续页、归档页和项目会话。统计的是查询中的行数，跨查询可能重叠 |
| 两次探查之间及期间 | `chatgpt-` 前缀的查询没有新增 `fetch` 事件。该计数不覆盖所有网络传输 |
| 恢复初始身份 | 窗口拒绝原合成账号的探针命令 |

[单元测试](../src/extensions/desktop/cloud-client-probe.test.ts) 覆盖合成目录翻页、身份冲突、版本变化、访问失效和缓存分类。当前详情按原生路由匹配，普通历史及项目缓存键未携带完整账号身份，统计结果不授予管理权限。

## 正式读取路径复验

2026 年 12 月 12 日在 0.7.68 上重跑两份 Linux 构建。窗口夹具先检查实际本机目录服务，再在隔离窗口中替换目录返回值、模拟在线标记，并向真实查询缓存放入合成 Work 分支。夹具通过打包后的 [桌面入口](../src/extensions/desktop/world.ts) 读取目录和单条会话。分支可核实时返回待审阅，移除详情后仅保留摘要，模拟离线后目录为空。两次运行都没有观察到新增的 `chatgpt-` 查询 `fetch` 事件。

旧跳转标记在两个构建中都未命中。修正后，两份构建均能按原生函数生成普通会话和项目会话路径，并定位改名、归档和恢复函数。夹具没有向真实账号写入，也没有用函数存在性证明实际写入成功。

[窗口调用回归](../src/runtime/board/authority/cloud-client-board.test.ts) 覆盖刷新、排序、归档发现、恢复区、旧凭据和访问失效。[官方桥接回归](../src/installer/official/cloud-board.test.ts) 核对观察凭据和编辑凭据的区别。[交互回归](board-interaction.test.mjs) 覆盖筛选、归档阅读和恢复区。全量测试通过 638 项，跳过 macOS 和 Windows 的 3 项，浏览器交互测试通过 49 项。候选清单仍有 35 项待验证，不构成发行验收。

## 仍需实测

日用窗口由普通入口启动，未提供增强启动器登记的连接。真实登录后的 ChatGPT 来源翻页、跨工作区缓存清理、原生归档后更新、离线与恢复、后台轮次衔接仍待核对。未通过探针触发加载或写入，未改动 [产品原则](../docs/product-principles.zh.md)。
