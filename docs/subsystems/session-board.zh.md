# 会话看板契约

[English](session-board.md) | 中文

## 桌面负责的数据

当前 Codex 窗口负责登录、宿主连接、项目、会话和原生侧栏分区。[桌面适配器](../../src/extensions/desktop/connection.ts)用宿主和会话 ID 标识一条会话，并区分逻辑分区及其宿主副本。[位置规则](../../src/extensions/placement.ts)将原生分区成员关系映射到看板列。

看板的「Codex 远程连接」打开当前窗口的原生连接设置。[连接入口](../../src/ui/connection/settings.ts)

## 本地状态与公开操作

看板通过[运行时存储适配器](../../src/runtime/board/storage.ts)保存自己的备注和栏目排序偏好。[归档台账](../../src/extensions/archive.ts)追踪单条会话的归档与恢复，并按宿主继续核对旧批次中已提交的会话。会话写入经由桌面连接执行。HTTP 和 MCP 共享操作定义及参数校验，CLI 通过同一个本地 HTTP 服务调用运行时。服务在需要时提供缓存读取。[操作定义](../../src/compat/operation-registry.ts) · [参数校验](../../src/compat/operations.ts) · [本地服务](../../src/compat/server.ts)

任务与 TODO 台账共用[宿主目录访问和文件发布](../../src/extensions/task-store.ts)。每个台账在写入前各自核对版本。

## 会话卡片和落位

[共享会话卡片](../../src/ui/card.tsx)在标题下展示项目、侧边会话和适用的归档状态标签。拖拽或编辑提交后，卡片留在最后已知位置，直到[保存流程](../../src/ui/edit/edits.ts)收到有效回执或刷新读到已确认的位置。用户通过卡片所在列判断落位。

桌面看板和独立网页默认显示「进行中」，各自在本地存储中记住选择。[看板页面](../../src/ui/BoardPage.vue)在栏目跳转入口旁保留显示开关。隐藏的会话照常更新，转入可见栏目且符合当前筛选时会重新显示。

## 项目管理

[项目管理服务](../../src/extensions/project-management.ts)经当前窗口更新原生项目目录和目标 App Server，读回后才确认完成。看板按账号保留原生项目 ID、目标项目 ID 和待核对操作。SSH 和 Remote Control 交叉读回同一项目与成员会话后复用看板身份。仅有 Remote Control 时可以读取及关联原生入口，远端项目写入需要同源 SSH。远端删除只在原 ID 确认消失后同步移除仍匹配的原生入口。

项目管理默认关闭。使用隔离配置验收时，在看板状态目录的 `session-board/config.json` 设置 `"projectManagement": true`。回退时将该值设为 `false`，保留 `session-board/project-journal.json` 供后续核对。正式发布须完成两种连接及原生入口的现场验收。

## TODO 启动校验

创建会话前，[TODO 启动服务](../../src/extensions/todo/service.ts)核对执行主机、项目和工作目录，并准备已保存的附件及显式选择的技能。行内文件引用随正文保留原路径和行号，文件可读性及行号是否有效由执行中的会话判断。

## TODO 删除

[TODO 服务](../../src/extensions/todo/service.ts)从所属主机读回最新记录后，只允许删除草稿或可重试运行的 TODO。删除、编辑和启动认领竞争同一条后续版本。删除回执丢失后，看板先从所属主机核实，确认删除后再移除卡片。删除只为该 TODO 写入终态标记，原生会话、工作树和共享附件继续由原有流程管理。旧版客户端读到终态后也会隐藏卡片。
