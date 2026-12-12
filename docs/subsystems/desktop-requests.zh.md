# 桌面请求与连接归属

[English](desktop-requests.md) | 中文

## 两层回执归属

同一请求号可能被其他窗口使用，同一会话 ID 也可能出现在其他主机。窗口转发收到错窗口回执时，保留原请求等待实际接收方。主机层收到错主机回执时，以当前调用失败结束。两处都忽略会掩盖宿主错投，两处都取走请求则可能让其他窗口提前结束。[窗口回归](../../src/runtime/requests.test.ts) · [宿主回归](../../src/extensions/desktop/connection.test.ts)

## 连接退役与实际写入

连接重建可沿用主机 ID，preload 重入可沿用文档。各代分别释放自己的等待和监听，避免旧回调发布到新上下文。正式窗口通过原生桥接直接发出宿主请求，所以退役时可在看板服务退出后解除原生文件监听。已经交给宿主的写入仍可完成，超时或释放后按[恢复规则](recovery.zh.md)读回。[连接代次](../../src/extensions/desktop/connection.ts) · [正式窗口桥接](../../src/ui/entry/official/inject.ts)

官方 RPM 的 `26.1209` 构建复用[当前窗口的 App Server 客户端](../../src/runtime/window-rpc.ts)和就绪主机。原写入可能已生效，失败后不能通过旧通道重发。旧版缺少启动资料时可用只读请求重新发现本机连接。明确断开的连接继续等待原生通知。[正式入口实测](../../acceptance/session-architecture-20261210.zh.md#正式入口首次启用与服务替换)

任务侧栏跟随本窗口实际显示的主会话。导航受理可以早于实际显示，侧边会话和其他窗口也各有自己的会话。高亮以本窗口挂载后的主会话身份为准。当前云端会话尚未出现在历史列表时，侧栏按会话 ID 从 App 读取，可以在历史继续加载时高亮会话并跟随项目。切换会话时会移除仍在排队的侧栏查询。[主会话观察](../../src/extensions/desktop/main-conversation.ts) · [现场验收](../../acceptance/task-sidebar.zh.md)

<a id="instance-account"></a>

## 服务实例与看板账号

凭证约束的是服务实例。端口可以复用，同一实例也可以切换账号。实时回执与断线回退都必须按最初请求重新核对账号，否则旧账号的结果可能进入新账号。[兼容服务](../../src/compat/README.zh.md) · [账号切换回归](../../src/compat/entrypoints.test.ts)

卡片编辑与归档确认绑定原连接代次和原账号访问。换回原账号仍使用原存储标识。嵌入式 App 请求的多次原生核对都绑定发起文档。文档替换时丢弃未返回的核对结果，旧请求也不能继续读新文档。[旧表单回归](../../src/extensions/discovery.test.ts) · [文档生命周期](../../src/runtime/ipc/guard.ts)

已保存的优先级可在重连和账号切换后读回。宿主连接、Codex 账号访问或云端工作区访问换代时，原编辑资格随即失效。看板按此资格处理待确认的操作和重试。[宿主优先级](../../src/extensions/session-authority/priority.ts) · [看板投影](../../src/ui/session-changes.ts)

Codex 项目分配的确认绑定连接、账号访问和卡片版本。目标项目必须有匹配的根目录。人工分配与草稿补配都在活动目录核对之后读取会话归属。写入回执丢失时，从原生项目 ID 确认结果。[项目分配回归](../../src/extensions/project-assignment.test.ts)
