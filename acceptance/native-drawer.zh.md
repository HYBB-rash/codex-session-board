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

## 验证边界

[浏览器挂载夹具](verify-host-mount.mjs)使用合成宿主，可复验浮窗和重入时的资源释放。鼠标检查只覆盖当前可见的按钮与原生输入框。拉手位置、收起后的看板挂载、Escape 的处理顺序、重新进入 Enhancer 和其他平台仍需分别验证。
