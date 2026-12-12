# 自定义侧栏与看板开合的独立验证

2026 年 12 月 13 日从 `75c0d0f1` 核对[现有宿主](../src/runtime/host.ts)和[任务侧栏](../src/ui/entry/desktop/TaskSidebar.vue)。[原生菜单验收](native-modes.zh.md)只验证官方两项。以下结果适用于旧展开与收回按钮，不能据此判定[第三种模式与抽屉交互](../docs/product-principles.zh.md#7-交互连续性)已通过。

## 执行期间的鼠标开合

在 `447105d7` 上使用 Fedora 45 官方 RPM `26.1209.21633-1` 的隔离副本。[启动脚本](live/sidebar/run-native-drawer.sh)在临时家目录和仅回环的网络中启动 Xvfb、Desktop 和 App Server。账号身份与模型回复由夹具提供。未连接日用账号或外部模型。

[原生窗口用例](live/sidebar/native-drawer.mjs)通过原生输入框发送准备消息，再挂起第二轮模型回复。在同一窗口依次使用 1024 × 700、1440 × 920、1180 × 800 三种尺寸。每次鼠标点击展开后，看板边界在窗口内，原生输入框不能取得焦点。点击看板上方空白后仍展开。点击收回按钮后焦点回到展开按钮，侧栏、输入节点和未发送正文保持不变。

每次开合都用同一客户端核对服务实例、PID 和卡片状态。服务监听和扩展加载各一次。窗口的 `thread/turns/list` 一直返回执行中的 `01a26b7d-8372-7243-bd1c-d96898f8fd3e`，放行回复后同一轮完成并回到待审阅。共两次成功的 `turn/start`，包括准备轮，零次 `turn/interrupt`。

```bash
npm run build
bash acceptance/live/sidebar/run-native-drawer.sh
```

## 监听与自动更新

`58f7fd2b` 复用[模式验收的服务检查](live/sidebar/native-mode-service.mjs)，按[主机连接代次](../docs/subsystems/desktop-requests.zh.md)绑定轮次读取。合成账号在首发前就绪。初始、三次展开、三次收回和放行回复后各写入一个独立标记文件，八次均只收到一次原生投递，监听 ID 相同。服务实例、进程、侧栏观察锚点和会话身份不变，始终只有一张目标卡片。未调用手动刷新接口，原轮次 `01a26b89-dbad-7951-bc2a-3ce87fa2b66a` 完成后自动回到待审阅。

本次复用服务检查的 `Enhancer` 参数来核对文件投递，实际操作的是旧任务侧栏。[增强入口三模式用例](live/sidebar/run-enhanced-modes.sh)仍在 ChatGPT Work 首次检查退出，旧分区选择器和任务列表可见，Recents 隐藏。未进入三模式切换步骤。

## 重新展开与键盘反例

在同版隔离副本上，`65266b84` 的默认鼠标用例通过。以下命令单独核对目标行为，实测退出码为 1。每次使用新会话，回环模型在检查期间暂缓回复。

```bash
bash acceptance/live/sidebar/run-native-drawer.sh --contract
```

| 检查 | 观察 |
| --- | --- |
| 侧栏入口 | 按前述三种窗口尺寸的顺序，按钮中心分别高于侧栏中线约 194、304、244 像素，右缘均内缩 20 像素。用例给边缘和中线各留 2 像素测量余量 |
| 收起并重开 | 旧挂载已断开。搜索词 `Prepare` 和优先级排序恢复，横向偏移从 48 像素回到 0，帮助区从展开变为折叠，焦点从搜索框移到收回按钮 |
| 原生快捷键 | 先确认未覆盖时 `Ctrl+K` 能打开原生搜索，关闭搜索。覆盖后同一快捷键仍打开原生搜索，关闭搜索后看板仍在 |
| Escape | 未打开浮窗。第一次按键后看板仍在，`01a26b85-2cb1-7901-a8e4-e2852ac7abbc` 仍为 `inProgress`。第二次按键后看板仍在，同一轮变为 `interrupted`，App Server 记录一次 `turn/interrupt` |

[窗口宿主](../src/runtime/host.ts)的 `collapseBoard` 调用 `closePage`，会停止路由观察并卸载页面。[控制器](../src/ui/controller.ts)在卸载时按账号保存筛选，另用浏览器存储保留优先级偏好，能解释部分状态恢复。原生工作区上的 `inert` 能阻止输入框取焦，无法证明全局键盘命令已被阻断。

## 与浮窗验收的边界

[当前布局接口](../src/navigation/contract.ts)只在宽看板提供 `collapse`，浮窗存续时调用无效。宿主的 `dismissOnEscape` 在没有浮窗时直接返回。[浮窗验收](native-interactions.zh.md)覆盖内部菜单、专注和浮窗的逐层退出。最后一层抽屉应沿用同一处分派，避免另一监听器在同一按键中继续收起看板。UI1 的第三项尚未接入，此处未新增抽屉开合或按键接口。

[浏览器挂载夹具](verify-host-mount.mjs)使用合成宿主，只能补验浮窗和重入时的资源释放。新拉手、开合动画、三模式重入、真实登录、远程与云端会话和其他平台均未验。
