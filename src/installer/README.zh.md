# 官方窗口启动器

[English](README.md) | 中文

## 唯一产品入口

[试装服务](../compat/service/identity.ts)核对[桌面清单](release/desktop.ts)。保留[用户数据](desktop-layout.ts)。[更新提醒](official/client-updates.ts)不能授权接入。

[CLI](../bin/codex-enhancer.ts)启动前核实[用户互斥与风险确认](official/control.ts)、默认资料和[原装构建](official/launch.ts)。不指定替代资料，不接管普通实例。退出仅请求匹配的控制器退役。

[Mac](official/mac-host.ts)按签名、架构、封印和用户检查。[Windows](official/windows-host.ts)核对 Store 包注册与摘要，并以登记的[应用 ID](official/windows-activation.ts)激活。启动前锁定完整包名与该版本的文件摘要。若 Store 在激活时更换了软件包，停止接入。新窗口可能已带调试参数启动，请保存工作并完全退出官方客户端，确认监听消失后再从官方图标重开。[Fedora](official/linux-host.ts)保留旧模块中只读的 [RPM 校验](in-place/target.ts)。[桌面入口](official/linux-install.ts)只管理增强图标。自定义入口冲突时保留原件。

Fedora 的 `start --prefer-local-daemon` 仅在冷启动时请求[共享本机服务](official/linux-daemon.ts)。私有控制目录的 `local-daemon.sha256` 保存已核验的服务程序摘要，不接受外部地址。共享时账号切换可能不可用。

## 连接官方窗口

[启动回执](official/launch.ts)只有结合当前进程、实际监听与[已连接端点](official/attach.ts)才可使用。回环不验证调试客户端。[主文档](official/document.ts)限定执行和消息来源。[控制器](official/board.ts)核对账号、实际挂载和心跳。切换窗口不会转让旧权限。无法核实则停止并保留官方入口。

Fedora 子进程可能短暂沿用父进程的映像和参数。[首次启动](official/linux-launch.ts)可等待直接子进程完成初始化，拒绝其他实例，仅在原主进程单独可辨时继续。仅 Wayland 使用输入法参数。

Fedora 的窗口发现短连接和子进程继承的描述符可能在[采样](official/linux-process.ts)期间消失。只复查原有连接，须完整核实同一监听或同一页面连接的两端。新发现请求不扩大范围。主归属丢失、存活的外来持有者或权限错误均拒接。

[Mac 采样](official/mac-network.ts)要求单一 IPv4 回环监听。交叉核对 `nettop`、`lsof` 和可用的 `netstat`。仅对已固定的宿主和 CUAService，[原生核验](official/mac-listener.c)按进程出生、映像、运行签名和内核对象确认继承的同一监听。缺证即拒接。已建立连接的服务端仍须唯一归属主进程。

[Windows 快捷方式](official/windows-shortcut.ts)仅在原目录按身份和摘要更新。[单页挂载](official/launch.test.ts)也会与下一轮页面发现并行。控制器和连接的同步核验须等在途目标读取结束，以免阻塞响应。等待后重新核对回执和当次归属。首次挂载与重连各有期限。[日志](official/trace.ts)按运行标识关联交接、页面代次、退役和控制器首个停止原因。进程退出另记。

## 切换看板运行时

[发行清单](release/manifest.ts)限定窗口协议、平台及必要载荷。[发行库](release/store.ts)核实文件与指针。桌面入口固定到已校验的启动器，启动时再核对当前版本。控制器退役后可以[只切换运行时](official/linux-install.ts)，避免中断依赖官方窗口的 Agent。保留入口所指的原版本。原装客户端更新使构建证据失效。内部 SHA-256 无法提供发布者签名。

<a id="package-origin"></a>

[打包](release/package.ts)拒绝残留的退役组件。其他陈旧文件仍可能通过随包生成的清单校验。核对来源应与同一提交的干净构建逐文件比较。[构建清理](../../scripts/emit-node.mjs) · [逐文件补验](../../acceptance/architecture-receipt-20261202.zh.md#干净构建补验)

## 旧安装与恢复

[独立恢复工具](../../recovery/README.zh.md)离线核对旧安装与保全材料。保留历史模块以复验旧格式、签名和升级反例，产品 CLI 不调用其安装、补丁、换签和数据搬运入口。旧资料和新账本不可直接混用。

## 验证边界

[三平台记录](../../acceptance/official-window-phase1-20261214.zh.md)区分本机测试、原装宿主、未验证项和下一阶段门槛。[安装说明](../../README.md) · [发布门槛](../../acceptance/release-gate.md)
