# 原生侧栏和会话布局构建差异回执

## 输入与重建规模

2026 年 12 月 8 日从两份官方 Linux x64 DEB 提取归档。发行包、两个归档的摘要与 [Composer 官方 DEB 回执](composer-build-analysis-20261208.zh.md#官方-deb-对照)逐一匹配。分析使用 Node.js 24.23.0、Oxc Parser 0.160.0 和 Biome 2.6.9。

| 构建 | 官方 DEB SHA-256 | 归档清单 SHA-256 | 扫描 JS | 索引资源 / 原文记录 |
| --- | --- | --- | ---: | ---: |
| `26.1201.41126` | `d36ae731696996058332c2b03961c19e752e5c33015d425b8068c25f87695aa6` | `85f8308dc233387d90dc35ac9031405953866f0e3c6b44b963e9828b624cf527` | 9,226 | 64 / 77 |
| `26.1123.101703` | `96e9fe1a07d7d818fba7fd01645a5ff8ec4a9bc717cb72028cdf586d98ffa731` | `be07e1d0548e66a7fe2367600e337e04a220638cbef71e03f16cf519b32e8e78` | 9,299 | 70 / 86 |

## 按能力定位

路径均相对于 `webview.asar` 的 `webview/assets/async/`。方括号为 UTF-16 原文半开区间。哈希、完整依赖、标记偏移及逐条机器诊断见 `state/acceptance/sidebar-layout-20261208/` 下的两份 `index.json`、格式化视图和 `diff-official.json`。

| 能力 | `41126` | `101703` | 人工沿 AST 核对的语义和变更 |
| --- | --- | --- | --- |
| 原生 rail、workspace、任务侧栏 scroll | `938697.90e1a83b6b.js` · `gxri` `[552340,1062401)` | `334728.ed05badf66.js` · `xQ1O` `[132409,598450)` | 都导出 `L`、`u`，加载 `ekLq`、`YswM`、`D8ee`、`qK2L`。在 JSX 中展开属性表的 `rW.sidebarScroll`，局部别名 `gT` / `pi`，并渲染 `nav` rail 及 workspace。直接依赖 729 / 663。窗口探测观察到新版 scroll 直接在 `nav` 下，旧版中间多一层 `div`。两个绑定均以 `aside nav` 后代和可见性约束，不依赖这层包装 |
| 原生任务标记表 | `710843.7bdff36723.js` · `ekLq` `[2285496,2288735)` | `400187.31a2f0e760.js` · `ekLq` `[2302878,2306560)` | 保留 `Fl`、`IX`、`fI`、`rW`。`rW.sidebarSection` 写入 section、heading 和折叠属性，`rW.sidebarThreadRow` 写入 host、ID 和选择状态。新版删除 `data-app-action-sidebar-select-project` 和 `data-app-action-sidebar-project-show-all-toggle`，试点使用的四个标记保留 |
| 原生分区与会话行组件 | `YswM`、`D8ee` 位于 `938697.90e1a83b6b.js`，`qK2L` 位于 `358928.96a46114dd.js` `[23197,38320)` | `YswM`、`D8ee` 位于 `334728.ed05badf66.js`，`qK2L` 位于 `175259.75ac4195d2.js` `[70212,86603)` | 保留对 `ekLq` 的静态依赖，使用 `rW.sidebarSection` 和 `rW.sidebarThreadRow` 生成属性。多个组件负责不同类别的分区。运行时用 Projects、Recents 和真实会话行确认关联，单一属性命中无法指定组件 |
| 分区顺序与状态 | `710843.7bdff36723.js` · `jFzS` `[7825075,7835809)` | `400187.31a2f0e760.js` · `jFzS` `[8339992,8350208)` | 状态模块迁移，保留 `QV` 和 `f2`；直接依赖 37 / 35。此试点只使用分区视图，不调用这两个导出。写入及跨账号变化需独立验证 |
| 会话标题栏及主布局 | `223015.1289ef1650.js` · `laJa` `[37520,152005)` | `223015.407441d291.js` · `laJa` `[38387,152676)` | 保留 `G`，原文和 AST 变化，直接依赖 118 / 117。JSX 创建 `data-app-shell-titlebar`、main layout 和 main surface。标题槽、右侧 panel、焦点与页面可见性仍由既有会话适配管理 |
| 主会话 timeline | `674184.8c1dcf9225.js` · `VGpT` `[142,42361)` | `632620.18568814ed.js` · `Gjet` `[142,39185)` | 两份均展开 `ekLq.rW.timelineScroll`。局部别名 `u` / `c`，依据普通 / 紧凑视图决定是否写标记。当前会话还需读可见主 timeline、宿主身份和账号范围 |

`webview/index.html` 的 Rspack 入口是 `348410.72fffc68ce.js` / `348410.e9ea667b94.js`。已核对的绑定写入 [任务侧栏适配](../src/runtime/sidebar-tasks.ts)。入口标识来自同源正式脚本资源，使用前还需在窗口里找到唯一可见的侧栏 scroll。两者皆为真实窗口已经观察到的关系。`source` 读回两个 shell factory 的 SHA-256 分别为 `7f994d3b51f1cacb9948e9c7032de5c8bc7065f8888df24a70fbd2477ad75921` 和 `adb2ce82dd0456eb170bff6eae4013f9d152674639dc317586c012cd73139e10`，与索引一致。

## 歧义与边界

差异报告保留多资源变体。裸 `data-sidebar-destination` 对照有 9 个歧义记录，会话身份标记有 27 个，分区组件角色有 1 个。复核时读取构件的导出、静态依赖和 JSX 属性传播，结合窗口观察确认行为。路由实际归属、Fiber 中的 scope、按需分支加载、React 创建与销毁顺序均需要运行时证据。两份归档未分发 source map，工具只覆盖识别到的 Rspack 表和静态直接依赖。其 `unresolved` 在这批索引中为空，不能据此推定间接引用、嵌套别名或各角色的时序已解析。每个角色的差异状态只代表静态比对，每种行为都要求复验，工具不会发布新绑定。

## 重建命令

将 `PRIMARY_DEB` 和 `COMPARISON_DEB` 设为两份官方包的绝对路径，在仓库运行。

```bash
npm run build
node --test scripts/composer-build.test.mjs
base="$PWD/state/acceptance/sidebar-layout-20261208"
dpkg-deb -x "$PRIMARY_DEB" "$base/41126"
dpkg-deb -x "$COMPARISON_DEB" "$base/101703"
node scripts/composer-build.mjs index --platform linux --arch x64 \
    --resources "$base/41126/usr/lib/chatgpt/resources" \
    --distribution "$PRIMARY_DEB" --out "$base/index-41126"
node scripts/composer-build.mjs index --platform linux --arch x64 \
    --resources "$base/101703/usr/lib/chatgpt/resources" \
    --distribution "$COMPARISON_DEB" --out "$base/index-101703" \
    --reference-index "$base/index-41126/index.json"
node scripts/composer-build.mjs diff --reference-index "$base/index-41126/index.json" \
    --candidate-index "$base/index-101703/index.json" --out "$base/diff-official.json"
node scripts/composer-build.mjs source --index "$base/index-41126/index.json" \
    --archive webview.asar --entry webview/assets/async/938697.90e1a83b6b.js \
    --factory gxri | sha256sum
node scripts/composer-build.mjs source --index "$base/index-101703/index.json" \
    --archive webview.asar --entry webview/assets/async/334728.ed05badf66.js \
    --factory xQ1O | sha256sum
```
