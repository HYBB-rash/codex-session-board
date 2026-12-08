# 官方构建的原生导航与布局差异

## 输入与索引

2026 年 12 月 8 日，在两个官方 Linux x64 DEB 上运行同一套构建分析。安装包及 ASAR 摘要逐项匹配 [Composer 官方 DEB 对照](composer-build-analysis-20261208.zh.md#官方-deb-对照)。索引保留下载包和归档 SHA-256、资源内路径、原文 UTF-16 半开区间、factory 摘要、导出、直接依赖、DOM 标记偏移和机械格式化视图。

| 官方构建 | 发行包 SHA-256 | 扫描 JS | 索引资源 / 源码记录 |
| --- | --- | ---: | ---: |
| `26.1201.41126` | `d36ae731696996058332c2b03961c19e752e5c33015d425b8068c25f87695aa6` | 9,226 | 68 / 83 |
| `26.1123.101703` | `96e9fe1a07d7d818fba7fd01645a5ff8ec4a9bc717cb72028cdf586d98ffa731` | 9,299 | 74 / 92 |

报告的 `conversation-navigation` 与 `conversation-layout` 分别列出角色、匹配证据、相关源码变化和应复验的行为。`static-candidates` 是自动识别，`manually-located` 是源码位置经核对，`unknown` 是工具没有候选。两份索引都标记 `runtimeVerification: required`。静态证据始终要求现场确认，工具不会自动启用适配绑定。

## Navigation

以下路径位于 `webview.asar` 的 `webview/assets/async/`。完整位置和核对依据见[人工定位清单](navigation-build-confirmations.json)。

| 角色 | `41126` | `101703` | 变化 |
| --- | --- | --- | --- |
| 原生 Router 和 Provider | `42289.fb536d7d08.js`，`Ywss` `[193993,286241)` | `42289.d91d170487.js`，`Ywss` `[193993,286231)` | factory ID 与导出列表相同，原文和语法结构变化。两份都实现导航、位置快照、订阅和 Provider 路由值。窗口绑定到哪一个 Router 仍由运行时确认 |
| 草稿首条消息转换 | `816708.633a6d3bc7.js`，`aVy5` `[528989,555602)` | `852088.50ab00f41d.js`，`aVy5` `[527670,551774)` | 同编号迁至不同资源，直接依赖 71／69，源码与结构摘要变化。两份源码均出现 pending 草稿和正式提交的路由状态 |
| 导航 rail 与 workspace | `938697.90e1a83b6b.js`，`gxri` | `334728.ed05badf66.js`，`xQ1O` | shell factory 更换，scroll 在旧版与 rail 之间多一层包装。已有适配按可见后代定位 |

首次传入的路由是否已就绪、归档是否触发自动回主页、用户点击是否退出宽看板，以及旧请求迟到时的处理依赖运行时顺序。归档保护、草稿转换和普通用户导航由路由适配转换成契约事件。源码定位不推断账号或操作归属。

## Layout

| 角色 | `41126` | `101703` | 变化 |
| --- | --- | --- | --- |
| 主区、焦点区域和标题槽 | `223015.1289ef1650.js`，`laJa` `[37520,152005)` | `223015.407441d291.js`，`laJa` `[38387,152676)` | 同编号的新原文和 AST，直接依赖 118／117。主区及右侧面板保留焦点标记 |
| 活动页面选择器 | `710843.7bdff36723.js`，`eJl1` `[2674242,2674691)` | `400187.31a2f0e760.js`，`eJl1` `[2688564,2689013)` | 资源和原文区间迁移，factory 原文摘要相同 |
| 原生时间线 | `674184.8c1dcf9225.js`，`VGpT` | `632620.18568814ed.js`，`Gjet` | factory ID、源码和 AST 变化，时间线继续应用展开的 scroll 属性 |
| 原生摘要浮层 | `604859.2e701414b4.js`，`o4bv` `[17620,40759)` | `604859.b00653e6ac.js`，`o4bv` `[17796,40975)` | 两份均标记摘要触发器和 popover。直接依赖 34／35 |

会话浮层由增强版把原生会话投放到看板之上。官方资源索引定位支撑它的 shell、活动页面、标题、时间线与右侧区域。scrim、浮层样式、焦点归还和观察者释放由增强版与真实宿主互操作，属于运行时检查。静态记录仍保留带相同标记的其他候选，依赖链和现场证据用于区分实际使用的节点。

## 重建与核对

依照 [Composer 官方 DEB 对照](composer-build-analysis-20261208.zh.md#官方-deb-对照)准备两个发行包，用 `dpkg-deb -x` 解到 `$base/41126` 与 `$base/101703`，并将 `PRIMARY_DEB`、`COMPARISON_DEB` 指向原包。

```bash
npm run build
base="$PWD/state/acceptance/navigation-layout-20261208"
proof=acceptance/navigation-build-confirmations.json
node scripts/composer-build.mjs index --platform linux --arch x64 \
    --resources "$base/41126/usr/lib/chatgpt/resources" --distribution "$PRIMARY_DEB" \
    --confirmations "$proof" --out "$base/index-41126"
node scripts/composer-build.mjs index --platform linux --arch x64 \
    --resources "$base/101703/usr/lib/chatgpt/resources" --distribution "$COMPARISON_DEB" \
    --confirmations "$proof" --reference-index "$base/index-41126/index.json" \
    --out "$base/index-101703"
node scripts/composer-build.mjs diff --reference-index "$base/index-41126/index.json" \
    --candidate-index "$base/index-101703/index.json" --out "$base/diff-official.json"
node scripts/composer-build.mjs source --index "$base/index-41126/index.json" \
    --archive webview.asar --entry webview/assets/async/42289.fb536d7d08.js --factory Ywss | sha256sum
node scripts/composer-build.mjs source --index "$base/index-101703/index.json" \
    --archive webview.asar --entry webview/assets/async/42289.d91d170487.js --factory Ywss | sha256sum
```

两次 `source` 输出的 Router factory SHA-256 分别为 `f016e026aa541842781e4e67620575966dddaa671fb454dbe831878fcdc1138a` 和 `6835d50a71a6e0e8f61e01966037248a9fe75f385633ec7e06464f964fabbd42`，与索引一致。手工定位以构建、资源、角色和 factory 摘要同时匹配为前提，原文变化后的绑定需要再次核对。
