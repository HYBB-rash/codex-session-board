# 桌面请求与连接归属

[English](desktop-requests.md) | 中文

## 相同请求号能否接收回执

HTTP、CLI 和 MCP 的实时操作最终经 `createBoardBroker` 交给一个桌面窗口。在 Electron 转发层，只有接到请求的 `WebContents` 可以结清该请求。即使另一窗口送来相同请求号，也须让原窗口仍能完成。`pendingRequests.take` 在移除记录前核对窗口；窗口销毁时只取消属于它的请求。[窗口转发](../../src/runtime/board/broker.ts) · [请求表与超时](../../src/runtime/requests.ts) · [归属与过期测试](../../src/runtime/requests.test.ts)

[主进程 IPC 解析](../../src/extensions/desktop/main.ts)的返回类型定义原生命令。需要认证的命令与会话观察共用账号和主机字段校验。[原生窗口](../../src/extensions/desktop/world.ts)和[连接适配器](../../src/extensions/desktop/connection.ts)共用侧栏分区字段。`besideBoard` 在转发前默认为 `false`。预加载和官方窗口桥接复用[错误文本格式化](../../src/error-text.ts)。

[看板存储](../../src/runtime/board/storage.ts)为两种传输提供完整的 IPC 通道名。TODO 缓存和项目台账通道仅在 Electron 注册。

App Server 层的请求发往具体宿主。相同会话 ID 可以存在于不同主机。`receiveReply` 若发现宿主不匹配，会以错误结束该调用；异宿主数据不能成为结果。两个传输层对错配回执的处置不同，维护共享请求表时须保留各自调用方的语义。[桌面连接](../../src/extensions/desktop/connection.ts) · [测试](../../src/extensions/desktop/connection.test.ts) `identical thread IDs on different hosts require matching native response hosts`

新建和更新项目共用回执校验。读取项目时，特定的项目不存在错误转换为 `null`。线程写入共用类型化入口，各操作按自己的规则读回确认。

## 重连与写入结果

主机名相同不能证明连接仍是发起操作时的连接。`setConnection` 在连接或目录成员关系改变时更新代次并取消该主机的在途请求。`assertCurrent` 拒绝旧句柄。账号和窗口身份仍须分别核对，否则切换账号后旧操作可能碰到相同会话、相同修订号。超时表示调用方停止等待；若写入可能已提交，应按[恢复契约](recovery.zh.md)读回。[连接测试](../../src/extensions/desktop/connection.test.ts) `a disconnected catalog host retires pending reads and prior connection epochs` · [切换账号的服务回归](../../src/extensions/discovery.test.ts)

官方桥接将回复绑定到发起请求的连接。替换桥接时取消本地等待、停用旧渲染入口，迟到的旧回复不能结清新连接复用的请求号。[桥接回归](../../src/installer/official/shim.test.ts) · [窗口复用决策](../../.agents/notes/implemented/architecture/2026-11-22-reuse-desktop-connections.zh.md)。真实双窗口错投待现场验证。preload 监听和轮询重复有独立的[历史复现](../../acceptance/architecture-receipt-20261202.zh.md)。

<a id="instance-account"></a>

## 服务实例与看板账号

兼容桥凭证确认被调用的服务实例，快照的可见范围由桌面账号确定。等待桌面回执期间账号变化，成功结果与离线回退都须重新核对，避免向新账号展示旧账号数据。维护 CLI 的复用或停止判定时查看[命令入口](../../src/bin/README.zh.md)，修改授权与离线投影时查看[兼容服务](../../src/compat/README.zh.md)的实例替换和切换账号回归。
