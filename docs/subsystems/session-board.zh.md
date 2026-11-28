# 会话看板契约

[English](session-board.md) | 中文

## 桌面负责的数据

当前 Codex 窗口负责登录、宿主连接、项目、会话和原生侧栏分区。[桌面适配器](../../src/extensions/desktop/connection.ts)用宿主和会话 ID 标识一条会话，并区分逻辑分区及其宿主副本。[位置规则](../../src/extensions/placement.ts)将原生分区成员关系映射到看板列。

## 本地状态与公开操作

看板通过[运行时存储适配器](../../src/runtime/board/storage.ts)保存自己的备注和偏好。[归档台账](../../src/extensions/archive.ts)追踪看板发起的归档与恢复。会话写入经由桌面连接执行。[兼容操作](../../src/compat/operations.ts)为 CLI 和 MCP 共享操作定义，[兼容服务](../../src/compat/server.ts)把实时请求转发给运行时，并在需要时提供缓存读取。

## TODO 启动校验

创建会话前，[TODO 启动服务](../../src/extensions/todo/service.ts)核对执行主机、项目和工作目录，并准备已保存的附件及显式选择的技能。行内文件引用随正文保留原路径和行号，文件可读性及行号是否有效由执行中的会话判断。

## TODO 删除

[TODO 服务](../../src/extensions/todo/service.ts)从所属主机读回最新记录后，只允许删除草稿或可重试运行的 TODO。删除、编辑和启动认领竞争同一条后续版本。删除回执丢失后，看板先从所属主机核实，确认删除后再移除卡片。删除只为该 TODO 写入终态标记，原生会话、工作树和共享附件继续由原有流程管理。旧版客户端读到终态后也会隐藏卡片。
