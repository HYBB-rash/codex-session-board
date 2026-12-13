# 旧待办保全和 Session 优先级交接

[English](session-retirement.md) | 中文

## 只读盘点

从同一候选包根目录调用[独立工具](../src/migration/retirement.ts)。源码工作树先执行 `npm run build`。每个操作系统用户、安装副本和目标主机分别运行。仅使用已核实的本机或 SSH 宿主数据目录，远端默认在原机处理。映射不能用主机显示名、项目、路径或标题推测。已知但未连接的路由写入 `disconnected`。若 `session-board` 只在发起端存在，则在该安装单独收录，远端计划省略 `board`。

在用户私有目录保存计划。把示例占位值替换成当前主机和规范绝对路径。`archive` 指向安装、更新、卸载范围之外的私有目录，其父目录须存在。使用当前用户拥有的普通文件和目录。工具拒绝路径中的符号链接、文件硬链接和源与输出重叠。

```json
{
  "hostId": "local",
  "home": "/ABSOLUTE/CODEX_HOME",
  "board": "/ABSOLUTE/session-board",
  "archive": "/ABSOLUTE/private-export",
  "disconnected": ["remote-ssh-lab"],
  "writersStopped": false,
  "draftsExported": false
}
```

```sh
umask 077
node dist/migration/retirement.js inspect plan.json
```

`inspect` 只读三个带账号范围的宿主存储、配置、账本及两种缓存。控制台仅显示数量、摘要和脱敏标识。`verified-empty` 只适用于已检查的本地目录。`pending-connection` 需要在所属端复核。`needs-review` 要复查损坏记录、缺失附件或归属。错误退出 `1`，输出含断线、待决或冲突时退出 `2`。成功仅确认所执行步骤。

## 封存和取回

先在每个旧窗口保存或另行导出未提交、失败及恢复中的编辑，核对文本与附件可取回。暂停所有相关窗口、其他设备的旧写端、认领和辅助调用。确认输入已导出、写入已停止后才将两个布尔字段改为 `true`。工具依赖操作者确认，不能读取其他进程内存或证明其他设备静止。无法确认停写时，可以用 `node dist/migration/retirement.js backup plan.json` 取得可恢复副本。工具前后核对所有文件并演练取回，源文件变化时报错。`cutover=false` 的副本只能校验或向独立目录恢复，待旧端停写后重新盘点、封存。

```sh
node dist/migration/retirement.js seal plan.json
node dist/migration/retirement.js verify "$ARCHIVE"
node dist/migration/retirement.js restore "$ARCHIVE" "$NEW_DIRECTORY"
```

`ARCHIVE` 为计划中 `archive` 下以 `seal` 输出的 `digest` 命名的目录。`contents/manifest.json` 记录版本、源路径、字节数和文件摘要。`contents/index.json` 包含私密正文、各修订的状态、附件相对位置、原生线程、工作树检出信息及未决映射。文件原件在 `contents/snapshot`。只向独立的新目录恢复，结果位于 `NEW_DIRECTORY/snapshot`。工作树、Git 分支、原生会话和用户文件保留原位，需另外备份。原件或索引损坏时保留两份材料和失败清单。不要用备份覆盖在线账本，也不要启动会恢复首发的旧客户端。

## 核对与条件提交

每个账号范围单独准备私有 `evidence.json`。只在同一主机、同一范围和访问代次下从官方客户端收集只读回执，按 `thread/read` 核对身份、工作目录、项目和持久性。以 `thread/turns/list` 的 `itemsView=full` 从空游标核对至最后一页，保留每个轮次 ID 和逐项类型，仅用户消息保留 `clientId`。不复制正文、凭据或原生日志。示例结构如下。`stores` 逐项对应索引中的存储标识，缺失的存储省略。权限、代次或来源变化后重新核实。工具校验提供的回执及其一致性，无法独立认证外部凭证的采集过程。没有可靠读回就保留未决，禁止重发。

```json
{
  "digest": "ARCHIVE_DIGEST",
  "hostId": "local",
  "scope": "FULL_SCOPE_HASH",
  "stores": {"todos": "STORE_ID", "priorities": "PRIORITY_STORE_ID", "tasks": "TASK_STORE_ID"},
  "epoch": "OBSERVED_CONNECTION_EPOCH",
  "writersStopped": true,
  "draftsExported": true,
  "threads": [{
    "id": "THREAD_UUID", "cwd": "/ABSOLUTE/CHECKOUT", "projectId": null, "ephemeral": false,
    "pages": [{"cursor": null, "nextCursor": null, "itemsView": "full",
      "data": [{"id": "TURN_ID", "items": [{"type": "userMessage", "clientId": "MESSAGE_UUID"}]}]}]
  }]
}
```

```sh
node dist/migration/retirement.js preview "$ARCHIVE" evidence.json new-private-preview.json
node dist/migration/retirement.js apply "$ARCHIVE" evidence.json "$TOKEN"
node dist/migration/retirement.js retire-columns "$ARCHIVE" "$DIGEST"
```

`TOKEN` 来自同一预览。`apply` 逐条复核，按目标现有版本追加优先级并读回。源版本与目标版本独立。丢失回执时复用相同输入与令牌，先读原操作。`priority-*.json` 在归档目录内，保存逐条结果和前后版本。`migration-v1.json` 在所属优先级目录，仅登记摘要、范围、存储身份和受限线程。准备中的草稿不限制无关 Session。人工冲突处理可在证据中加 `resolutions` 数组，每项填 `thread`、`legacy` 和 `target` 两边的 `sha256` 及 `take`，值为 `session` 或 `retired`。重新预览并核对后才能提交。源或目标变更后重新封存与核对，保留较新值。

`retire-columns` 单独按 `DIGEST` 核对原始账本，只移除两种列偏好中的旧待办项。撤销优先级变更应对照回执和最新版本，通过正常 Session 编辑条件提交补偿。原值为无记录时，显式清空仍保留新版本。无法无损撤销时保留两个版本及受限状态。现场未决项必须单独跟踪，归档校验成功不代表所有交接已完成。
