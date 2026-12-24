# 桌面请求与连接归属

[English](desktop-requests.md) | 中文

## 两层回执归属

只有当前主框架能提交回执。导航换文档、渲染进程消失或窗口销毁时，即使没有 `pagehide` 也要撤销转发等待。错窗口回执不取走等待，错主机回执让本次请求失败。[窗口回归](../../src/runtime/board/broker.test.ts) · [宿主回归](../../src/extensions/desktop/connection.test.ts)

## 连接退役与实际写入

重载可以沿用同一 App Server，`pagehide` 时原生桥接可能已不可用。[窗口运行时](../../src/runtime/preload.ts)在 `beforeunload` 先发退订，取消离开时由后续主机发现恢复仍属本代的监听。显式停止和文档退役会清空归属并取消等待。验收须数[原生投递](../../acceptance/live/sidebar/native-runtime.mjs)，仅清空渲染器集合无法证明订阅已释放。

[窗口宿主](../../src/runtime/board/file-watches.ts)按主机保留尚未确认退订的监听 ID，跨重载有效。新文档先清理遗留 ID 再订阅，退订回执只能清除对应 ID。[副本](../../src/runtime/board/broker.ts)按 WebContents 隔离，[官方服务](../../src/installer/official/board.ts)按调试目标隔离。

同一主机 ID 可以换代，文档内也能替换 [官方桥接](../../src/ui/entry/official/inject.ts)。每个[连接代次](../../src/extensions/desktop/connection.ts)只释放自己的资源。已发出的写入可能完成，超时或退役后按[恢复规则](recovery.zh.md)读回。

官方 RPM 的 `26.1209` 构建把请求绑定到发现时的[原生客户端](../../src/runtime/window-rpc.ts)。同一主机 ID 更换客户端也要换代，发送前和接收回执时都核对归属。只有最新发起的发现可以更新其间未换代的主机。禁止通过旧通道重发写入。旧版缺少启动资料时可用只读请求重新发现本机连接。明确断开的连接继续等待原生通知。[正式入口实测](../../acceptance/session-architecture-20261210.zh.md#正式入口首次启用与服务替换)

[归档](../../src/runtime/window-archive.ts)在确认前和派发前都要核对本次刷新的定时任务列表。侧栏按会话查找的结果可能暂时缺少刚创建的任务。影响变更时原确认失效。[回归](../../src/runtime/window-archive.test.ts)

任务侧栏跟随本窗口实际显示的主会话。导航受理可能早于页面显示。Work 沿用[看板的客户端数据](session-board.zh.md#client-data)，缺少对应卡片时不按 ID 补查。侧栏只提示待核对数量，恢复区保留在看板。[主会话观察](../../src/extensions/desktop/main-conversation.ts)

<a id="instance-account"></a>

## 服务实例与看板账号

凭证约束的是服务实例。端口可以复用，同一实例也可以切换账号。实时回执与断线回退都必须按最初请求重新核对账号，否则旧账号的结果可能进入新账号。[兼容服务](../../src/compat/README.zh.md) · [账号切换回归](../../src/compat/entrypoints.test.ts)

卡片编辑与归档确认绑定原连接代次和原账号访问。换回原账号仍使用原存储标识。嵌入式 App 请求的多次原生核对都绑定发起文档。文档替换时丢弃未返回的核对结果，旧请求也不能继续读新文档。[旧表单回归](../../src/extensions/discovery.test.ts) · [文档生命周期](../../src/runtime/ipc/guard.ts)

已保存的优先级可在重连和账号切换后读回。宿主连接、Codex 账号访问或云端工作区访问换代时，原编辑资格随即失效。看板按此资格处理待确认的操作和重试。[宿主优先级](../../src/extensions/session-authority/priority.ts) · [看板投影](../../src/ui/session-changes.ts)

宿主项目 ID 为空时，桌面端仍可保存[原生归属](../../src/extensions/desktop/local-projects.ts)。按主机和数据目录解析项目 ID，仅供展示。[项目分配](../../src/extensions/project-assignment.test.ts)的确认绑定连接、账号访问、卡片版本和原生选择。核对根目录和原生选择后，写入前复验活动状态。回执丢失时，从宿主项目 ID 确认结果。
