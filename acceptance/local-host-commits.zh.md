# Codex 本机权威提交验收

2026 年 12 月 13 日，从本地 `main` 的 `a155ec99` 开始，使用独立工作树和临时数据。下列结果绑定 `9374b3a8`。目标见[并发与重试原则](../docs/product-principles.zh.md#visual-projection)，接入见[账本恢复](../docs/subsystems/recovery.zh.md#ledger-writes)。

## 隔离的本机 App Server

在 Fedora 上执行 `npm run build` 和 `bash acceptance/live/run-local-host-commits.sh`。[启动脚本](live/run-local-host-commits.sh)为新进程挂载临时家目录，网络仅启用回环。[实测脚本](live/local-host-commits.mjs)使用系统安装的 App Server `0.177.0-alpha.2.1`。会话、首轮、标题、文件请求和发布命令均由本机 App Server 执行。账号和窗口消息由脚本提供，故障由转发层注入。

会话 `01a26b3b-6d7a-7723-af14-cfe8ec65f410` 的结果如下。

| 操作 | 实际发布与读回 |
| --- | --- |
| 两个看板服务各连一个 App Server，同时从版本 1 搁置，备注和理由不同 | 进程 258 发布版本 2 成功，进程 125 的发布退出码为 1，调用方收到 `TaskConflict`。两端读回获胜决定。 |
| 进程 125 发布版本 3 后丢弃回执，并让首次文件读回失败 | 原调用报错。关闭两端后，进程 381 读回操作 `d3720bdd-95cd-8d70-8660-9eb5b8ac2e8a`。两次并发重放加一次顺序重放均返回版本 3，新增发布 0 次，版本文件字节未变。 |
| 从新进程读原生会话 | `thread/read` 返回完整的 `[待审阅]【进行中】 User-owned title`。除准备测试会话外，服务没有发出改名请求。 |

## 模拟窗口与独立进程

运行 `node --test acceptance/local-host-commits.test.mjs`。[跨进程回归](local-host-commits.test.mjs)使用两个独立 Node 进程、生产看板服务、真实临时文件和宿主发布命令。会话目录、轮次、连接和账号来自夹具。

- `ab8abc82` 在发布前同步两个进程。旧断言要求新记录含 `title: {}`，实际该字段缺席。沿用 `839c9164` 的[旧记录解码](../src/migration/session-placement.ts)，原文件不变，新版本不携带旧标题任务。
- `1d84f85d` 前，未送达的请求重试会生成另一个操作 ID，发布后退出再重放会被当作旧表单拒绝。现在保留原请求才能复用 ID。进程在硬链接发布后立即退出可能留下 `.draft-*`，它不参与版本裁定。重放旧操作不会撤回后续决定。
- `efbcbc7a` 前，发布后替换账本标识或更换同版本内容仍可能报告成功。现在拒绝确认，已确认版本的内容不一致时单条进入恢复。其他会话的隔离见[服务回归](../src/extensions/discovery.test.ts)。

## 后续接入与未验项

2C 须独立证明路由指向同一宿主账本。标识相同的副本仍可能互相不可见，见[跨路径验收](cross-route-authority.zh.md)。工作 3 可在重新取得访问资格后以原请求核对结果。[宿主读回](../src/extensions/session-authority/task-store.ts)区分原提交 `committed` 和最新记录 `latest`。未见下一版仍须通过当前写入校验，读失败不能当作未提交。旧连接和旧账号访问不能授权新写入。

本次未启用已登录的原生窗口，未验跨机、Remote Control、机器断电或非 Linux 文件系统。未验证界面能否在重启后保留未确认请求，也未改变公开操作格式。该结果只覆盖本机宿主模式的会话编辑。
