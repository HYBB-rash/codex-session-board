# Codex Enhancer 架构

[English](architecture.md) | 中文

## 启动与请求流程

1. [安装 CLI](../src/bin/codex-enhancer.ts)选择部署方式。副本模式准备隔离的应用和运行时。Fedora 原地模式在通过校验的 RPM 构建上登记 Loader。两种模式共用[启动归档的 Loader 检查与补丁](../src/installer/todo-native.ts)，各自执行安装和恢复检查。支持的部署和恢复操作以[项目 README](../README.md)为准。
2. [Electron 主进程运行时](../src/runtime/main.ts)启动扩展和本地页面服务。[预加载入口](../src/runtime/preload.ts)挂载原生侧栏和看板，并连接当前桌面窗口。构建将[原生桌面命令](../src/extensions/desktop/world.ts)打包，供原生窗口执行。
3. [看板服务](../src/extensions/service.ts)通过桌面连接读写会话及侧栏分区。宿主身份、状态归属和公开操作见[看板契约](subsystems/session-board.zh.md)。
4. 原生页面和独立网页共用看板操作。CLI 和 MCP 经本地兼容桥访问这些操作。[源码导航](../src/README.zh.md)列出了各入口的负责模块。

桌面连接、Electron 转发和官方启动器共用[请求超时与清理](../src/runtime/requests.ts)。修改回执处理前核对[桌面请求与连接归属](subsystems/desktop-requests.zh.md)。

[迁移操作登记](../src/extensions/migration-requests.ts)由安装 CLI、本地 HTTP 服务和看板运行时共用。修改分派前核对[公开接口的授权边界](../src/compat/README.zh.md#public-access)。

安装器、迁移命令和本地服务共用[独占私有文件写入](../src/installer/system-files.ts)，用于迁移文件与回执暂存。

兼容桥、运行时和安装器共用[对象结构检查](../src/object.ts)。各读取入口校验各自格式要求的字段。

看板通过[原生 Composer 契约](subsystems/composer.zh.md)编辑和提交 TODO。安装器维护构建专用绑定。静态匹配与原生行为分别留存证据。

任务侧栏通过[原生侧栏契约](subsystems/sidebar.zh.md)请求挂载和分区显隐。窗口宿主负责重新定位与释放。

原生会话浮层与看板导航使用[导航与布局契约](subsystems/navigation.zh.md)。各窗口拥有自己的路由订阅、浮层和原生挂载资源。

## 验证

构建、类型检查、lint 和单元测试使用根目录的 npm 脚本。[验收入口](../acceptance/README.md)覆盖冻结模型对照和桌面实测。[发布门槛](../acceptance/release-gate.md)定义交付需要的候选证据。
