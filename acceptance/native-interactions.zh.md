# 会话浮窗与三模式验收矩阵

2026 年 12 月 13 日从本地 `main` 的 `75c0d0f19f9bb8146332b068c62074e2576c1016` 开始。按[交互连续性](../docs/product-principles.zh.md#7-交互连续性)核对。`922865d1` 上仍是原生菜单、旧任务侧栏和展开按钮。下表保留各入口实际可达的范围，三模式联合验收未通过。

## 真实窗口

Fedora 45 x86_64，官方 RPM `26.1209.21633-1` 经 `rpm -V chatgpt` 核对。增强副本运行真实 Desktop、原生编辑器和 App Server。账号和模型回复由夹具提供。每场使用空白家目录、独立 Xvfb 和仅回环网络。原生菜单显示的 ChatGPT Work 是界面选项，本次执行的会话来源为本机 Codex。

| 界面模式 | 已有现场证据 | 增强入口的三模式复验 |
| --- | --- | --- |
| Codex | [原版入口](native-modes.zh.md)鼠标切入，保留会话、输入和执行轮次。增强副本关窗后快捷键可切入 | 未验从 Enhancer 切入及返回 |
| ChatGPT | 原版入口用 Enter 切回 ChatGPT Work。增强副本在专注中拦截鼠标、Enter、命令菜单和已分配的切换快捷键 | 未验登录后的 Chat 分支和第三项互切 |
| Enhancer | [旧展开按钮](native-drawer.zh.md)覆盖底层输入、外部点击保留看板。六次关窗回到同一看板与卡片 | 未验新拉手、最后一次 Escape、带编辑切换和重新进入 |

| 来源 | 原生导航与草稿 | 执行、断线与恢复 |
| --- | --- | --- |
| Codex 本机 | [旧看板导航](live/sidebar/native-navigation.mjs)核对正式会话、草稿首发接续同一浮窗和原生主动换页。重复关窗保留输入 | 下述轮次贯穿开合，原生回执确认完成 |
| Codex SSH | 未验真实远程浮窗、专注、断线还焦和未发送输入 | [4B 回环 SSH](work-4b-recovery.zh.md)只证实对应账本与重放结果 |
| Remote Control | 未验配对窗口、断线和重连。不能从目录读回推断可写或可打开原生只读浮窗 | [4B 目录交错](work-4b-recovery.zh.md)为模拟 |
| Chat | 未验登录后打开、草稿和离线返回 | 未验真实执行连续性 |
| Work | [原生项目导航](cloud-client-probe-20261212.zh.md)有历史读回，未验本版浮窗与草稿 | 未验真实执行连续性 |

### 六次开合

[用例](live/sidebar/native-interactions.mjs)随 `0827823e` 合入，`922865d1` 增加点击命中与导航失败诊断。视口 960 × 800，线程 `01a26b80-634d-7603-8e4f-6001a55cc444`，第二轮 `01a26b80-6643-77a3-a902-fc520d5ffbb3`。进入前与离开后，窗口 `thread/turns/list` 均返回原轮次执行中。放行回环回复后同轮完成，看板回到待审阅。原生输入仍在，模型请求未包含该输入。

每轮从卡片进入专注。两轮用原生命令菜单验证第一下 Escape 仅关菜单，第二下退出专注，第三下关闭浮窗。其余四轮退出专注后各两次点击标题栏关闭按钮和浮窗外遮罩。每次返回均核对搜索词、优先级排序、横向偏移 28 像素及卡片焦点。打开时恰有一份遮罩、标题栏操作组和会话路由锚点。关窗后均归零，看板锚点仍为一。收回后看板锚点归零。未测长期内存占用。

独立启用 `MODE_SHORTCUT_LIVE=1`，给原生命令分配 `Ctrl+Alt+Shift+M`，专注时无法切换，关窗后可切换并返回。两场均完成副本卸载和原归档比对。基线有一次归档回首页超时，`0827823e` 有一次第五次打开等待标题栏超时。追踪点击的 18 轮复验和两场最终脚本未复现，原因未定。

## 模拟回归

- [宿主夹具](verify-host-mount.mjs) `d7ab187f` 使用 Chrome 和合成 Desktop 外壳。浮窗或专注中再次打开会话、操作底层看板开关或触发模式菜单均未生效。内部菜单、输入法组合和按键重复不会多退一层。六轮均保留卡片焦点、纵向偏移 135 像素与原生输入，路由订阅数从一增至二再回到一，收回后归零。
- [看板回归](board-interaction.test.mjs)核对离线后按账号恢复备注草稿、恢复区隐藏写入口及 Remote Control 只读重试。[路由回归](../src/extensions/desktop/conversation-route.test.ts)覆盖主机身份、Chat 和 Work 草稿映射及迟到导航。上述结果不能证明远程原生输入仍在或所有原生写入口均已封锁。

## 复验

在独立工作树构建。实测日志在该工作树的 `state/ui3/step3-live.log` 和 `state/ui3/step3-shortcut.log`，首次超时见 `base-native.log` 和 `0827823e-native.log`。以下两次调用各创建独立副本。

```bash
npm run build
node acceptance/verify-host-mount.mjs
node --test acceptance/board-interaction.test.mjs
node --test dist/extensions/desktop/{conversation-route,main-conversation,mode-commands,connection}.test.js \
  dist/runtime/navigation-access.test.js dist/extensions/discovery.test.js \
  dist/runtime/board/{todo-composer,authority/cloud-client-board}.test.js

run_interactions() {
    timeout 140s bwrap --unshare-all --die-with-parent --new-session --clearenv \
        --ro-bind /usr /usr --ro-bind /etc /etc --symlink usr/bin /bin --symlink usr/lib64 /lib64 \
        --symlink usr/lib /lib --proc /proc --dev /dev --tmpfs /tmp --tmpfs /run --tmpfs /home \
        --dir /tmp/test-home --dir /var/tmp --dir /var/cache --setenv PATH /tmp/test-node:/usr/bin:/bin \
        --ro-bind "$(realpath "$(command -v node)")" /tmp/test-node/node --setenv LANG C.UTF-8 \
        --ro-bind /usr/lib/chatgpt /tmp/codex-original --ro-bind "$PWD/dist" /tmp/sidebar-runtime \
        --ro-bind "$PWD/acceptance/live" /tmp/sidebar-suite --setenv "$1" 1 \
        --chdir /tmp/test-home /usr/bin/bash /tmp/sidebar-suite/sidebar/run-native-sidebar.sh \
        "$(rpm -q --qf '%{VERSION}' chatgpt)" 1 1
}
run_interactions UI3_LIVE
run_interactions MODE_SHORTCUT_LIVE
```
