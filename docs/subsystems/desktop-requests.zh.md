# 桌面请求与连接归属

[English](desktop-requests.md) | 中文

## 相同请求号能否接收回执

`createBoardBroker` 将 HTTP、CLI 和 MCP 的实时操作交给一个桌面窗口。`pendingRequests.take` 移除请求前核对接收方 `WebContents`，其他窗口不能取走回执。窗口销毁时只取消自己的请求。[窗口转发](../../src/runtime/board/broker.ts) · [请求表](../../src/runtime/requests.ts) · [归属测试](../../src/runtime/requests.test.ts)

[主进程 IPC 解析](../../src/extensions/desktop/main.ts)的返回类型定义原生命令。命令和会话观察共用账号和主机校验。[原生窗口](../../src/extensions/desktop/world.ts)从 React ref 或 memo Hook 读取带 `AppScope` 标识的应用状态，并与[连接适配器](../../src/extensions/desktop/connection.ts)共用分区字段。转发前 `besideBoard` 默认为 `false`。两种桥接共用[错误格式化](../../src/error-text.ts)。

[看板存储](../../src/runtime/board/storage.ts)为两种传输提供完整的 IPC 通道名。TODO 缓存和项目台账通道仅在 Electron 注册。

App Server 请求发往具体宿主。会话 ID 可以在不同主机重复，`receiveReply` 遇到宿主不匹配的回执会拒绝该调用。[桌面连接](../../src/extensions/desktop/connection.ts) · [宿主错配回归](../../src/extensions/desktop/connection.test.ts)

新建和更新项目共用回执校验。读取项目时，特定的项目不存在错误转换为 `null`。线程写入共用类型化入口，各操作按自己的规则读回确认。

## 重连与写入结果

主机名相同不能证明连接仍是发起操作时的连接。`setConnection` 在连接或目录成员关系改变时更新代次并取消该主机的在途请求。`assertCurrent` 拒绝旧句柄。账号和窗口身份仍须分别核对，否则切换账号后旧操作可能碰到相同会话、相同修订号。超时表示调用方停止等待；若写入可能已提交，应按[恢复契约](recovery.zh.md)读回。[连接测试](../../src/extensions/desktop/connection.test.ts) `a disconnected catalog host retires pending reads and prior connection epochs` · [切换账号的服务回归](../../src/extensions/discovery.test.ts)

侧栏移卡、侧边会话关系和数据目录读取均在发送前和回执后核对宿主连接。侧边会话关系读取另有等待上限。

同一文档替换或停止 preload、触发 `pagehide` 或启动中途失败时，该实例释放 DOM 和 IPC 监听、计时器、UI 订阅及在途等待，并向当前连接请求撤销自己的文件观察。旧回调不能再发布结果，已经发出的写入仍可能完成。[打包入口回归](../../acceptance/verify-preload-reentry.cjs)

「全部任务」观察当前窗口的活动主区。加载结束后，已显示的会话实例提供宿主与会话标识。账号变更会清空选中态，停用旧会话和在途的账号读取。卸载侧栏时停止观察。[主会话观察](../../src/extensions/desktop/main-conversation.ts)

官方启动器独立跟踪每个 App 窗口。窗口关闭或重载时，只释放它自己的连接和在途请求，复用请求号也适用。[桥接清理](../../src/installer/official/shim.test.ts) · [同文档重连](../../acceptance/verify-official-preload-reconnect.cjs) · [窗口复用决策](../../.agents/notes/implemented/architecture/2026-11-22-reuse-desktop-connections.zh.md)。

macOS 网页监听在渲染器重连期间继续运行。[请求中继](../../src/runtime/board/broker.ts)绑定当前桥接和账号。

<a id="instance-account"></a>

## 服务实例与看板账号

兼容桥凭证确认被调用的服务实例，快照的可见范围由桌面账号确定。等待桌面回执期间账号变化，成功结果与离线回退都须重新核对，避免向新账号展示旧账号数据。维护 CLI 的复用或停止判定时查看[命令入口](../../src/bin/README.zh.md)，修改授权与离线投影时查看[兼容服务](../../src/compat/README.zh.md)的实例替换和切换账号回归。
