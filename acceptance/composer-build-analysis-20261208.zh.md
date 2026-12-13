# Composer 构建静态分析回执

## 输入和指纹

2026 年 12 月 8 日，以 Fedora x64 发行包中的 Desktop `26.1201.41126` 为基线，比较 `26.1123.101703`。

从两份 RPM 分别解出 `app.asar` 和 `webview.asar`，逐字节比较更新工具缓存中的副本。四份归档均一致，摘要与仓库已有适配匹配。分析工具使用 Node.js `24.23.0`、Oxc Parser `0.160.0` 和 Biome `2.6.9`。

| 项目 | `26.1201.41126` | `26.1123.101703` |
| --- | --- | --- |
| 发行包 | `codex-desktop-2026.12.07.172132-1.x86_64.rpm` | `codex-desktop-2026.12.04.091827-1.x86_64.rpm` |
| 发行包 SHA-256 | `16d8dc160f27b60af0ddd93fdc079ca4fb271e32ba31428e5c02a92754ef421d` | `57d225f6c55bf371a7f78eec404dfde68dcec46c1dab1eb35c4e1f835b1382db` |
| `app.asar` SHA-256 | `eebe8baf9d750383e3f63cb44c59d24ff4f6fa0858975301830e1bc887466078` | `67489768ae60c6361bd2b22be96fe3769fb33929fbe41064feee71cfd8db67d9` |
| `webview.asar` SHA-256 | `4e983586e60d46537a84c049ce4a5253c40a9bc78bfb593ace407a34acf18829` | `8994987ceddd50e925a757140f62a70145b82402c1b70eaf9c5fc05071443ec0` |
| 归档清单 SHA-256 | `a22f99164f1b42363a7754f9d20568265760a9c890830d81ff8e5cc8535117ad` | `bf791745c659b7fcae54303490dab45cc4a13b30096afb9b70bbdf8af8ae6be9` |
| 扫描的渲染端 JS 条目 | 9,227 | 9,299 |
| 索引资源与格式化视图 | 22 个资源，28 份视图 | 27 个资源，32 份视图 |

两份渲染归档的 `webview/assets` 均未包含 `.map` 条目。

索引资源中的 `sourceMappingURL` 声明分别有 22 和 27 个，引用的相对路径逐条核查后均判为 `absent-from-archive`。分析继续使用 factory 原文和机械格式化视图。

## 官方 DEB 对照

从对应的官方 DEB 提取 `usr/lib/chatgpt/resources`，用同一命令重建索引，并比较官方包之间及同版本的官方包与 Fedora RPM。两份官方包的 `webview/assets` 均没有 `.map` 条目。索引资源中的相对引用逐条核查后同样缺失。

| 项目 | 官方 `26.1201.41126` | 官方 `26.1123.101703` |
| --- | --- | --- |
| DEB SHA-256 | `d36ae731696996058332c2b03961c19e752e5c33015d425b8068c25f87695aa6` | `96e9fe1a07d7d818fba7fd01645a5ff8ec4a9bc717cb72028cdf586d98ffa731` |
| `app.asar` SHA-256 | `21dec494a78eafd78dee4ea1e73305b91fc7745d53ebc7bd9d362ad014f381bc` | `0562462c29e1a46bf5a1932d048eb3a9fa975fadb5d09bbadb8ac43d64f5f2f4` |
| `webview.asar` SHA-256 | `8f6c9a479c7ebd76b7e488d6cf0aefb8483000479108cf29a81b70f830437d31` | `7ac4b2140b75b73e8cd573bd058e244098099cf3c1e78d1a534dcf00ae8a4b60` |
| 归档清单 SHA-256 | `85f8308dc233387d90dc35ac9031405953866f0e3c6b44b963e9828b624cf527` | `be07e1d0548e66a7fe2367600e337e04a220638cbef71e03f16cf519b32e8e78` |
| 扫描的渲染端 JS 条目 | 9,226 | 9,299 |
| 索引资源与格式化视图 | 22 个资源，28 份视图 | 27 个资源，32 份视图 |

官方 `41126` 的 `unKi` 位于同一资源的 `[34058,528988)`，factory SHA-256 为 `854acde4f76d8594d735c4d31087af3ec8e509fb765f903e45d4552742313f72`。

在 Fedora factory 原文中，只需逆转两处开关表达式的替换，即可逐字节还原官方 factory。两处分别带有 `codexLinuxCopilotReasoningEffortUi` 和 `codexLinuxCodexMicroGateOverride` 标记，第一处移除了推理力度界面条件中的 `!M`，第二处把特性查询的结果固定为真。`101703` 的 `YxQ8` 和完整 Composer 资源在同版本官方包与 Fedora RPM 中逐字节一致。官方两构建之间仍然存在 `unKi` 到 `YxQ8` 的编号、资源和结构变化。

## 从能力定位到原文

`open-and-ready` 的 `composer` 角色在两个构建中各找到一个候选。候选保留 `ComposerContent` 导出、发送按钮文案标记、`submitTarget` 和 `getPersistedText`，模块编号、资源位置与 AST 结构摘要均发生变化。

渲染加载入口由各自的 `webview/index.html` 引用，分别是 `348410.72fffc68ce.js` 和 `348410.e9ea667b94.js`。启动资源路径 `.vite/build/early-bootstrap.js` 一致，语法结构和原文摘要有变化。

| 构建 | `webview.asar` 内路径 | factory | UTF-16 原文区间 | factory SHA-256 |
| --- | --- | --- | --- | --- |
| `26.1201.41126` | `webview/assets/async/816708.633a6d3bc7.js` | `unKi` | `[34058,529041)` | `463b861b190e659ed0e49c7337047f42a28799167eda0d9f0b11ee75e52fda51` |
| `26.1123.101703` | `webview/assets/async/852088.50ab00f41d.js` | `YxQ8` | `[35968,527669)` | `6cf247ea5acfbb637af6bfb7ebbe24c948b05a26176d173a136e638ec3d5bd29` |

两个 `source` 命令读回原文后，重新计算的 SHA-256 与索引一致。

对照索引保留相同模块编号在不同资源中的 factory 变体。差异报告在协作、模型和权限角色下列出了仍有歧义的候选。显示标记、静态导出、依赖与 AST 形状提供阅读线索，能力别名保持推测状态。已有适配分别位于 41126 构建（`90495545:src/installer/todo-native-composer-41126.ts`）和 101703 构建（`90495545:src/installer/todo-native-composer-101703.ts`），可用于人工核对。报告记录需要重跑的契约场景和行为验证状态。

## 重建

准备上表两份 RPM 的绝对路径 `PRIMARY_RPM` 和 `COMPARISON_RPM`，在仓库根目录运行。索引和视图写在忽略目录中。新构建可沿用第二次 `index` 命令，以 `--reference-index` 提供旧版已识别的 factory 编号，保留标记发生变化的已知编号变体。

```bash
npm run build
node --test scripts/composer-build.test.mjs

evidence="$PWD/state/acceptance/composer-builds"
extracted=$(mktemp -d)

extract_assets() {
    mkdir -p "$2"
    (
        cd "$2"
        rpm2cpio "$1" | cpio --quiet -id \
            ./opt/codex-desktop/resources/app.asar \
            ./opt/codex-desktop/resources/webview.asar
    )
}

extract_assets "$PRIMARY_RPM" "$extracted/primary"
extract_assets "$COMPARISON_RPM" "$extracted/comparison"
node scripts/composer-build.mjs index \
    --resources "$extracted/primary/opt/codex-desktop/resources" \
    --platform linux --arch x64 --distribution "$PRIMARY_RPM" \
    --out "$evidence/26.1201.41126"
node scripts/composer-build.mjs index \
    --resources "$extracted/comparison/opt/codex-desktop/resources" \
    --platform linux --arch x64 --distribution "$COMPARISON_RPM" \
    --reference-index "$evidence/26.1201.41126/index.json" \
    --out "$evidence/26.1123.101703"
node scripts/composer-build.mjs diff \
    --reference-index "$evidence/26.1201.41126/index.json" \
    --candidate-index "$evidence/26.1123.101703/index.json" \
    --out "$evidence/diff-26.1201.41126-26.1123.101703.json"
node scripts/composer-build.mjs source \
    --index "$evidence/26.1201.41126/index.json" \
    --archive webview.asar --entry webview/assets/async/816708.633a6d3bc7.js \
    --factory unKi | sha256sum
node scripts/composer-build.mjs source \
    --index "$evidence/26.1123.101703/index.json" \
    --archive webview.asar --entry webview/assets/async/852088.50ab00f41d.js \
    --factory YxQ8 | sha256sum
```

比较官方资源时，分别执行 `dpkg-deb -x "$PRIMARY_DEB" "$extracted/primary-deb"` 和 `dpkg-deb -x "$COMPARISON_DEB" "$extracted/comparison-deb"`。

用提取目录下的 `usr/lib/chatgpt/resources` 与对应 DEB 作为 `index` 的 `--resources` 和 `--distribution`。本次生成目录为 `official-26.1201.41126` 和 `official-26.1123.101703`，差异报告为 `diff-official-26.1201.41126-26.1123.101703.json` 以及 `diff-official-to-fedora-26.1201.41126.json` 和 `diff-official-to-fedora-26.1123.101703.json`。

`index.json` 记录工具版本、发行包和归档摘要，以及原文区间。每条记录的 `view.filename` 相对于该构建的索引目录。`view.markerOffsets` 把可对齐的视图标记关联到归档原文。`source` 重新校验资源与 factory 摘要后输出该段原文，多条同址候选可以用 `--start` 消歧。

扫描范围是打包在 ASAR 中的渲染资产及启动资源。识别范围包括 ESM 中的 `__webpack_modules__` 对象、直接 factory 作用域内的加载器调用和导出。动态 factory、动态模块表达式和解析错误会出现在 `unresolved`。间接别名、嵌套作用域及未识别的打包格式仍需人工复查。静态测试覆盖原文区间、变体保留、source map 核查、格式化视图映射，以及缺失和歧义诊断。
