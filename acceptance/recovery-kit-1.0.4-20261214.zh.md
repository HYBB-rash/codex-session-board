# 历史恢复工具 1.0.4 独立交付与退出覆盖

2026 年 12 月 14 日。**离线工程交付准备通过，正式发布、用户切换与旧写端退役均未获准。** 工具不依赖或启动主产品。公开支持仍需发布者身份、独立信任渠道和现场退出证明。见[交接总表](official-window-convergence-20261214.zh.md)与[独立使用说明](../recovery/README.zh.md)。

## 制品与信任

冻结运行代码 `fadc1c3566ed472564892f78f0f686283817cc4b`，含两份说明的交付快照 `08c7f54b6ea6a745dc422406be43108d5a18b96f`，`recovery/` Git 树 `866b52ad566d2f5a200d1fc8d31ee9381adcc195`。从这个子树单独构建。与本轮产品候选内的子树相同。主项目 `logs/` 下的私有制品可取走离线使用，未放进产品包，不依赖包管理器或在线服务。

|文件|SHA-256|
|---|---|
|`codex-enhancer-recovery-1.0.4.zip`，36,212 字节|`cd6a51973a71ebcf8959f2d41714bc17f3a1d297721de87a2ca3265dd5b942f4`|
|`recovery-1.0.4/kit.pyz`，53,657 字节|`27bfefd893994a95926019ecbb89652ac40647daa6820a4ca0e2029c7226308c`|
|`recovery-1.0.4/manifest.json`|`d559e884c3eae7f1611bf61f004995cba716f0281ef81e50c43e81e197532e5d`|
|`recovery-1.0.4/distribution.py`|`db8b3721f2971d34ec390fefc636b6945932fd7f6feae0e7e12d08f75532e910`|

压缩包重新解出后已经用仓库的校验器及预留清单摘要复核。六文件目录还包含中英文说明和 `kit.pyz.sha256`。同包清单、校验器和侧车摘要均可以被一起替换。以上摘要用于审计比对。`publisherSignature=null`，`publisherAuthenticated=false`。发布前以专用离线或硬件密钥分离签名，通过独立管理的通道提供可信校验器、公钥指纹、批准版本和撤销表。没有可信锚时停止，不能先执行下载的校验器。签名、轮换、紧急撤销与版本支持以[恢复工具发布约定](../recovery/README.zh.md#发布身份与安全更新)为准。

从受信快照取出 `recovery/` 即可独立复验。`WORK` 须为安装树外新建的本地私有目录。以下 `PIN` 在可信构建现场另存，验证外来发行物时从独立批准清单取得。测试使用合成目录，不向任何在线账本导入。

```sh
umask 077
WORK=$(mktemp -d "$HOME/kit-check.XXXXXXXX")
python3 -I -B -S recovery/distribution.py build "$WORK/delivery"
python3 -I -B -S recovery/distribution.py verify "$WORK/delivery" --sha256 "$PIN" &&
  python3 -I -B -S "$WORK/delivery/kit.pyz" --version
python3 -I -B -S -m unittest discover -s recovery/fixtures -v
python3 -I -B -S -m unittest discover -s recovery -v
python3 -B recovery/drill.py "$WORK/drill"
```

## 实际运行范围

[交付检查](../recovery/test_distribution.py)阻断网络与子进程，验证离线构建、核验、备份、恢复和篡改拒绝。运行模块只使用标准库及系统能力。Windows 可执行解释器、SQLite 和受信校验器需另行获得。Linux、macOS 声明 CPython 3.10 起，Windows 3.13 起，SQLite 3.37 起。以下每次复验均校验同一清单并通过 4 项布局基线。工具测试共 47 项，均无失败。

|系统与磁盘|Python / SQLite|通过 / 跳过|证据边界|
|---|---|---|---|
|Fedora 45 x86_64，Btrfs|3.12.14 / 3.53.1、3.14.9 / 3.53.1、3.15.2 / 3.54.1|各 46 / 1|清空命令搜索路径，跳过原生 Windows 检查。未实测 3.10、3.11。|
|macOS 27.2.1 arm64|3.13.5 / 3.54.0|45 / 2|原生临时目录与 WAL 校验。Xcode 的 Python 3.9.6 低于下限。|
|Windows 11 x64 10.0.26100，隔离桌面来宾，固定 NTFS|3.13.17 / 3.50.4|45 / 2|普通用户 SID、私有 DACL、目录联接拒绝、实际临时 `.lnk`，跳过 POSIX 专项。|

各环境的[独立演练](../recovery/drill.py)分别执行 186 次 CLI，11 套合成布局、168 文件、34,255 字节。每套有一项未决操作。按相对路径、内容、业务键及数量读回，命中仅存在于 WAL 的记录。每套在备份和恢复各中断一次，共 22 次异常终止，重试后 454 个来源条目不变。覆盖重复运行、非空和异源目标、缺件、坏回执与摘要错误。进程异常终止不证明磁盘断电持久性。另在 Fedora 用 1.0.0 生成 7 套备份，1.0.4 验证并恢复。异源双进程竞争同一目标 8 轮，每轮仅发布一个，失败方重试不覆盖，322 个来源条目不变。详见[结构化回执](../docs/research/official-window-evidence-1.1.15-20261214.json)中 `recovery`。

## 已覆盖的退出路径与人工边界

|来源|本次实测|仍需单独核实|
|---|---|---|
|Fedora 原地，`alice`、`bob`|两套独立状态各 18 文件，合成登记、故障与独立恢复|同一测试身份模拟两个布局。真实逐 UID 停写、原始签名包、服务和补丁归属需管理员在维护窗口核实。工具不提权、不替换、不卸包。|
|RPM 预览、解包、自选目录|`preview` 14、`unpacked` 16 文件，含数据库与 WAL|真实草稿、附件、工作树及独立待办另案保留。不能批量合并不同安装。|
|旧 Mac 副本与原始签名|`mac-bundle`、`mac-metadata` 各 14 文件。合成材料的混合、缺失、中断和确认保护|未移动任何真实材料。真实签名链、备份完整性、无占用、同卷与单独审批均需在原机核实。恢复原件只走官方渠道。|
|旧 Windows 启动器|`windows` 14 文件。真实快捷方式的目标匹配、参数被改，文件字节保持不变|真实用户桌面、跨 SID、重定向目录及旧计划任务需人工核查。保留所有旧链接。|
|预览、试用、官方、RPM 前快照|四种 `archive-*` 各 15 文件，独立核对来源|逐安装确认锁、发行物、快照和待处理写入，禁止自动重放。|

`window-v2`、系统凭据、登录资料和整份旧 Codex Home 不进入管理数据负载。输出未加密，保留在私有本地存储。`cutover=false` 始终有效。未执行真实用户切换、停止未知写入端、默认隔离、清理或导入。恢复成功后仍须核实旧写端与新账本隔离。签名交付及逐用户停写证据齐备前，保留 D 类恢复能力和仍被依赖的旧模块。
