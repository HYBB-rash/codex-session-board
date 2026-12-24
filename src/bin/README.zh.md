# 命令入口

[English](README.md) | 中文

## 确认操作由谁执行

[试装入口](installed.ts)共用[窗口交接](window-controller.ts)。本机授权由各登录用户自行确认。

命令和首次启动提示可能先于官方窗口运行，因此[语言选择](../i18n/command/locale.ts)跟随系统。运行命令时可用 `CODEX_ENHANCER_LANGUAGE` 指定 `zh-CN` 或 `en-US`。此设置不改写看板偏好，也不会传给[官方进程](../installer/official/host-integrity.ts)。

[`codex-enhancer`](codex-enhancer.ts) 将安装、启动和运行时版本切换交给[安装器](../installer/README.zh.md)。其中的 `task-migration` 和 `archive-migration` 走另一条路径，通过兼容服务调用当前桌面，实际应用更改需要当前预览返回的确认值。[`codex-session-board migrate`](codex-session-board.ts) 将旧 SQLite 数据导入私有快照。这些命令各有自己的恢复方式。[旧数据导入](../migration/README.zh.md) · [用户命令](../../README.md)

`install`、`start`、`status` 和 `stop` 统一使用官方入口。`official trust-local` 仅记录本机调试风险确认。`serve` 子进程必须从启动器 IPC 收到同一回执。`stop` 按实例请求退出，不向官方进程发信号。

`official probe` 连接启动器登记的窗口，汇总 Work 本地目录与查询缓存。Linux 使用当前命令的探针和已安装启动器的回执。读到本地末页仍无法确认云端覆盖范围。[隔离验证](../../acceptance/cloud-client-probe-20261212.zh.md)

## 复用或停止服务

跨窗口、宿主与账号的边界见[桌面请求契约](../../docs/subsystems/desktop-requests.zh.md#instance-account)。

`codex-session-board serve` 查找已经运行的服务。发现超时且凭证对应的进程仍存活时，CLI 报告不可用并保留状态目录，避免两个实例争用目录。见[回归](../compat/entrypoints.test.ts) `an unreachable live host keeps its state directory and cannot be replaced`。`scan` 读取快照，`check-sections` 还要求本机原生目录给出有效且唯一的栏目绑定。离线快照不能确认这些绑定。[命令分派](codex-session-board.ts) · [服务发现](../compat/client.ts)

`connectBoard` 在复用前核对构建与配置。过期服务仍可在核实身份后停止。`stopBoard` 等待活动凭证不再指向该实例，Codex 桌面继续运行。把凭证复制到另一个数据目录，不能取得停止原服务的权限。[服务身份测试](../compat/service/identity.test.ts) · [CLI 测试](../compat/entrypoints.test.ts)，包括 `a client bound to a stopped instance cannot close its replacement`。

`mcp` 通过同一本地客户端处理 stdio 请求。CLI 端到端夹具覆盖 stdio 协商、读取随包页面和被拒绝的保存。[验收清单](../../acceptance/candidate-map.json)列出了仍需在已安装桌面上核对的行为。
