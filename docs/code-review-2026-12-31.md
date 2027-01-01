# DeskIsle 全项目代码审查与修复清单

2026-12-31 · Windows x64 · 版本 `1.4.0` · 基线 `cd335da` 加当时的未提交改动

**初审建议暂缓发布。** 优先保护笔记和工作区数据，尤其是跨笔记撤销、保存冲突、备份回滚和切换工作区失败这四条路径。

| 结果 | 范围 | 详情 |
| --- | --- | --- |
| 已复现 7 组 P1 问题 | 笔记、备份恢复、工作区切换、签到 | [优先修复](#priority) |
| 已复现 13 组 P2、2 组 P3 问题 | 迁移、计时、待办、绘图、插件和更新 | [按模块修复](#modules) |
| 另有 1 项提交遗漏风险和 4 项静态审查风险 | 构建、更新回滚、校验来源、插件权限、版本一致性 | [提交和发布](#release) |

## 修复后复审

2027-01-01 更新 · 针对 `3de2be4` 的 17 组复审发现均已修复。详见[复审修复清单](./code-review-2026-12-31-followup.md#checklist)和[本轮验证与边界](./code-review-2026-12-31-followup.md#fix-verification)。下文保留首轮问题和验证记录，便于对照。

## 首轮处理结果

按原编号处理了 22 组问题、4 项静态风险和 1 项文件跟踪风险。下文保留初审时的现象及建议，代码行链接指向修复前的 `a9a8d85`。每项的「本轮处理」记录实际做法，勾选表示在所述范围内完成验证。

- 在独立目录重新安装锁文件中的依赖，类型检查、18 个测试文件的 130 个测试和生产构建均通过。Windows x64 解包目录构建也已通过。
- [工作区与 IPC 回归测试](../tests/workspaceRegression.test.ts) 使用临时数据并模拟文件占用、时钟变化及网络响应。[组件回归测试](../tests/rendererRegression.test.tsx) 使用 jsdom、React 和 Tiptap，模拟 Electron 接口。
- [更新回滚与发布检查](../tests/releaseRegression.test.ts) 在临时目录执行 Windows 更新脚本，以模拟启动命令代替实际启动。未在真实用户工作区、系统音量或在线发布环境中试验。
- 升级前请先备份，尤其留意 09 的便携版配置变化及 11 的旧数据限制。正式发布前仍需在隔离的 Windows 环境验证安装版、便携版和真实自更新。

<a id="scope"></a>

## 初审验证范围

- 审查时 Git 有 54 个已跟踪文件发生变化，另有 2 个新文件。`src`、`electron`、`scripts`、`tests` 共 109 个源码、样式及测试文件，约 4 万行。检查还覆盖打包配置、工作流、使用说明与随包资源。代码审查以用户操作链路和失败路径为主。
- 完整工作树副本的 `npm run typecheck`、`npm test`（15 个文件，87/87）、`npm run build` 全部通过。`git diff --check` 通过。另在空目录执行 `npm ci --offline --ignore-scripts`、构建与 `electron-builder --win --dir --publish never`，核对包内主进程、预加载脚本、SQL.js、WASM、媒体和许可文件。
- 独立于项目现有测试，另跑了 17 个 Vitest 检查和 8 个组件或状态检查。**24 个场景未达到预期，归为下文 22 组**，10、20 各有两个场景。对照用例通过，持久化数据库清理已完成待办时能级联删除子任务。用例专门针对可疑路径，比例不能代表产品整体故障率。
- 文件和 SQL 用例使用临时数据，涉及故障的用例模拟了文件锁或访问失败。组件用真实 React、Tiptap 和 Zustand，jsdom 提供 DOM，模拟 Electron IPC。网络检查用模拟响应。没有操作真实工作区、系统音量或在线发布，也未实际运行安装版、便携版或自更新替换。
- 从 DeskSill 改名为 DeskIsle 的迁移问题见 08，新增仓库配置文件的提交风险见 C1。01–07 对应的关键逻辑在基线版本中已经存在。其余按当前行为报告，未对每项做历史版本回归。

<a id="priority"></a>

## 发布前优先修复

### 02 · Ctrl+Z 能把上一份笔记的正文写进当前笔记

**本轮处理**　每次打开或重新加载文档都重建编辑器，并以正文初始化撤销历史。首次打开、切换和冲突处理后均验证了撤销与重做。

**P1 · 组件复现**　[MarkdownEditor.tsx 第 343–354 行](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/src/modules/notes/MarkdownEditor.tsx#L343-L354) · [NotesView.tsx 第 932–944 行](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/src/modules/notes/NotesView.tsx#L932-L944)

打开 A，等编辑历史分组结束后切到 B，在正文按 Ctrl+Z，等待自动保存。实际提交的路径是 `B.md`，标题是 DocB，正文却是 Content of A。此时 B 的磁盘版本没有被外部修改，原有内容哈希检查也无法识别这个错误。

同一个编辑器实例跨笔记使用。`setContent(..., false)` 关闭更新事件，加载操作仍能被撤销。建议为每个文档和重新加载序号创建独立的编辑器历史。验证首次打开后撤销、A→B 后撤销和重做、冲突解决后撤销都不会提交其他版本或空内容。

- [x] 首次打开、切换笔记、解决冲突后分别执行撤销与重做，自动保存的路径和正文始终属于当前笔记。

### 03 · 保存冲突或失败时切换笔记会丢掉当前草稿

**本轮处理**　自动保存和导航共用一个保存队列。冲突处理完成后继续原跳转，取消或写入失败时留在当前草稿，重新点击目标即可重试。保存过程中输入的新内容也会保留。

**P1 · 组件复现了冲突分支**　[NotesView.tsx 第 307–319 行](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/src/modules/notes/NotesView.tsx#L307-L319) · [第 352–394 行](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/src/modules/notes/NotesView.tsx#L352-L394)

修改 B 后在 450 毫秒内点 A，令保存返回磁盘冲突。最终显示 A，冲突对话框已关闭，新草稿没有保存。`flushPendingSave` 在请求前清空待保存内容，`openNote` 忽略返回值，加载下一篇时又清空冲突状态。保存异常也会继续切换。

建议切换前等待进行中的保存，遇到冲突或错误时保持原文档、草稿和目标路径，处理成功再继续。新建笔记、双链跳转、切换模块也要走同一套逻辑。

- [x] 模拟外部冲突和写入失败，草稿保持可编辑，处理完毕后才继续原来的跳转。

### 01 · 恢复中途失败会删除尚未参与替换的目录

**本轮处理**　恢复前先在暂存目录中校验并重建索引。只回滚已完成的同卷移动，按相反顺序执行。失败信息包含恢复前备份位置。8 个目录、16 个故障点已逐个比较文件和数据库。

**P1 · 文件故障注入**　[workspace.ts 第 586–640 行](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/workspace.ts#L586-L640)

从完整 ZIP 恢复时让暂存区的 `notes` 移动和复制都失败。回滚后旧笔记在，但还未开始替换的 `sounds/recording.txt` 消失。回滚遍历所有目录，先删除现有目录，再看有没有旧副本。尚未处理的目录根本没有回滚副本。

恢复前的 ZIP 仍可用于人工找回。应逐目录记录旧目录已转移、新目录已安装等状态，按逆序只撤销实际发生的操作。失败时显示恢复前备份路径，在每个阶段注入异常并对比全目录清单。

- [x] 在每个目录替换阶段模拟失败，回滚后文件清单、内容和数据库记录都与恢复前一致。

### 04 · 工作区切换失败后，数据库和文件分属两个工作区

**本轮处理**　先独立准备目标数据库、目录、索引和插件，再写入配置并切换运行时路径。切换与恢复互斥。模拟目标目录不可用后，重新载入配置仍指向原工作区。

**P1 · IPC 与数据库复现**　[system.ipc.ts 第 37–45 行](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/ipc/system.ipc.ts#L37-L45) · [database.ts 第 260–273 行](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/db/database.ts#L260-L273)

在 B 中放置名为 `notes` 的普通文件，从 A 切换到 B。界面收到切换失败，运行时目录仍是 A，配置和活动数据库已经是 B。此后待办写入 B，笔记文件仍写 A，索引可能写 B。重启仍会尝试打开失败的 B。

建议先用独立数据库实例校验 B，完成目录、索引和插件初始化，再统一切换配置、数据库和运行时路径。失败时三者都应继续指向 A。

- [x] 切换失败后运行时目录、配置与数据库仍指向 A，重启后可正常读取 A 的数据。

### 05 · 只有笔记的 ZIP 也会触发全工作区替换

**本轮处理**　恢复要求存在工作区数据库，通过 SQLite 完整性、版本和关键表结构检查后才会开始替换。笔记 ZIP 和损坏数据库均已验证被拒绝。

**P1 · 临时 ZIP 复现**　[workspace.ts 第 558–566 行](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/workspace.ts#L558-L566) · [第 596–610 行](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/workspace.ts#L596-L610)

只含 `notes/hello.md` 的 ZIP 被认作完整备份，恢复成功，原来 1 条待办变成 0 条，缺失的数据库被重新创建。界面确实有全量替换提示，旧数据也有自动备份，但没有告知用户所选文件缺少主要数据。

建议完整恢复至少校验数据库存在、可打开且结构匹配。支持部分导入时应列出缺失目录并保留未选择的数据。旧版全量 ZIP 可以按原有数据库和目录结构识别。

- [x] 选中缺少数据库的 ZIP 时，完整恢复在替换前中止，原有待办、签到和插件数据不变。

### 06 · 日期回退后仅查看签到就会永久删除记录

**本轮处理**　摘要和列表查询按当前日期过滤，保留所有已写入的签到与心得。模拟跨午夜回拨后再次查看，原记录仍在。

**P1 · 模拟本地日期复现**　[checkin.ipc.ts 第 36–42 行](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/ipc/checkin.ipc.ts#L36-L42) · [第 180–198 行](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/ipc/checkin.ipc.ts#L180-L198)

12 月 31 日 00:03 正常签到，模拟本地时间回到 30 日 23:59，读取摘要，再恢复到 31 日。原签到和心得都消失了。首页也会读取该摘要。跨时区或系统校时就可能满足条件。

现有测试明确覆盖清理未来日期，缺少对曾经合法记录的保护。查询可以过滤未来日期，清理可疑记录应作为独立的可恢复操作。

- [x] 本地日期回退再恢复后，签到和心得仍在，读取摘要或列表不删除数据。

### 07 · 编辑 Markdown 正文会删除自定义 frontmatter

**本轮处理**　通过 YAML 解析器读取顶层字段，保留自定义内容。保存、重命名及冲突副本复用原头部。无法安全更新格式异常的头部时中止写入。

**P1 · 文件复现**　[notes.ipc.ts 第 216–232 行](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/ipc/notes.ipc.ts#L216-L232) · [markdownMeta.ts 第 147–185 行](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/utils/markdownMeta.ts#L147-L185)

打开含 `author` 和 `aliases` 的笔记，仅改正文并保存。作者字段从 Student 变成不存在，别名也没写回。保存时只重建五个托管字段。重命名路径也使用相同写法。

建议保留原始 YAML 中的非托管字段，只修改应用负责的键。简单字段可利用已有的 `extra`，嵌套、注释和多行内容需做无损往返测试。

- [x] 保存正文或重命名后，自定义字段、嵌套值、注释和多行文本保持完整。

<a id="modules"></a>

## 按模块修复

### 工作区、迁移和备份

#### 08 · P2 · 改名后未识别 DeskSill 的工作区设置

**本轮处理**　按独立项目处理，保留旧应用的数据与配置。已在 [README](../README.md) 补充复制工作区和手动选择副本的步骤。

模拟 `DeskSill/config.json` 里有自定义路径，新版首次运行仍选 `Documents/DeskIsle`。只检查更早的两个旧名称。原数据仍在。如果 DeskIsle 是独立分支，需要明确是否承接旧用户。

提供旧目录检测与用户选择，独立分支可只提供迁移指引。[config.ts 227](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/config.ts#L227) · [394](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/config.ts#L394)

- [x] 用包含自定义路径的旧版配置验证迁移流程，或记录独立分支的手动迁移办法。

#### 09 · P2 · 便携版移动后仍指向旧路径

**本轮处理**　便携版使用程序旁的 `DeskIsle.config.json`。默认路径随程序移动，自选目录保留绝对路径。已验证移动、手选目录及安装版配置隔离。旧便携版首次升级可能需要重新选择自定义目录。

同一个 Windows 账户下将便携程序从目录 1 移到目录 2，仍使用目录 1 的绝对路径。便携目录只用于生成默认配置。

区分默认相对路径和用户手选路径，验证盘符变化和安装版共存。[config.ts 227](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/config.ts#L227) · [286](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/config.ts#L286) · [573](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/config.ts#L573)

- [x] 移动便携程序后能找到随程序携带的数据，用户手动指定的工作区仍有效。

#### 10 · P2 · 备份范围和恢复范围不一致

**本轮处理**　导出与恢复共用 8 个目录的清单，显式保存空目录，排除输出文件及带本应用备份标记的旧包，同时保留普通 ZIP 附件。设置页已说明范围。

导出会带上工作区根目录的无关文件，第二次覆盖同名 ZIP 时还会把上个 ZIP 包进去。恢复却只替换 8 个目录，用户新建的空笔记文件夹也丢失。

统一导出和恢复范围，排除输出文件、旧备份，显式记录空目录。自选目录时提示范围。[workspace.ts 291](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/workspace.ts#L291) · [318](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/workspace.ts#L318) · [547](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/workspace.ts#L547)

- [x] **10a**　导出的 ZIP 不嵌套旧备份，不意外包含无关文件。
- [x] **10b**　恢复后空笔记文件夹仍然存在。

#### 13 · P2 · 进行中的计时跨工作区写入

**本轮处理**　存在运行中、暂停中或保存中的会话时阻止切换与恢复。切换期间禁止开始计时，成功后清除原待办绑定和主题。

在 A 启动正计时，切到 B，计时仍为 running，保存请求带着 A 的主题。主进程按请求到达时的当前数据库写入。切换后只解除了待办绑定。

切换和恢复前先处理进行中的计时，或为会话绑定工作区标识，拒绝跨区写入。[SettingsView.tsx 78](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/src/modules/settings/SettingsView.tsx#L78) · [pomodoro.ipc.ts 26](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/ipc/pomodoro.ipc.ts#L26)

- [x] 运行中或暂停中的会话在切换、恢复后不会把原工作区的主题或时长写进新工作区。

### 待办、计划、签到和专注

#### 11 · P2 · 待办撤回扣除了超出上限的进度

**本轮处理**　数据库迁移至版本 6。新的待办完成、撤回、修改步长与重新关联均在事务内按实际入账值处理。旧版已完成的待办没有逐条入账值，仍以原步长初始化，无法准确还原历史截断量。

计划进度 98/100，关联待办步长 10，完成后到 100，撤回后成了 90。实际只增加 2，却按 10 扣回。

按待办记录实际入账增量。撤回、重新关联和调整步长都用该值，在同一事务内更新。[todo.ipc.ts 503](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/ipc/todo.ipc.ts#L503) · [830](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/ipc/todo.ipc.ts#L830)

- [x] 从 98/100 完成再撤回步长为 10 的待办，进度回到 98，日志净变化为 0。

#### 12 · P2 · 撤销删除待办后丢失专注记录关联

**本轮处理**　主进程保存短期撤销凭据和原始记录，列表与详情都按原 ID 恢复待办及子任务，跨工作区或重复使用的凭据失效。

待办关联 25 分钟专注后删除并撤销，待办 ID 从 1 变 2，会话仍指向 1。再删会话，恢复后的待办仍记 25 分钟。

使用可撤销删除，保留原 ID 和创建日期，或原子迁移所有引用。列表和详情抽屉均需处理。[TodosView.tsx 399](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/src/modules/todos/TodosView.tsx#L399) · [TodoDetailDrawer.tsx 123](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/src/modules/todos/TodoDetailDrawer.tsx#L123)

- [x] 撤销删除后专注记录仍关联原待办，删除对应会话后累计分钟数同步减少。

#### 14 · P2 · 签到与番茄钟统计的分钟数不同

**本轮处理**　按会话总秒数统一计算分钟数，保存与删除都重新汇总。迁移时仅校正有原始会话的历史数据。

先签到，再记两次 31 秒正计时。番茄统计为 1 分钟，签到摘要为 2 分钟。一个按总秒数取整，另一个按单次取整累加并取较大值。

统一按秒汇总，展示时再取整。同步检查待办分钟数和删除记录后的结果。[pomodoro.ipc.ts 34](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/ipc/pomodoro.ipc.ts#L34) · [checkin.ipc.ts 114](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/ipc/checkin.ipc.ts#L114)

- [x] 两次 31 秒计时在待办、签到和专注统计中均显示合计 1 分钟，删除后仍一致。

#### 20 · P2 · 计时结束后自动勿扰仍保持开启

**本轮处理**　勿扰请求按顺序处理，只释放应用自动开启的勿扰。已覆盖延迟响应、重置、跳过、模式切换和手动开启。

开启随专注自动勿扰，立即重置，或开始专注后切到正计时。两种情况计时都已空闲，勿扰状态仍为开启。前者模拟开启请求延迟 30 毫秒。

记录自动开启操作所属会话。过期结果要补偿关闭，模式切换也要释放自动勿扰，保留手动设置。此处验证的是应用状态与 IPC 调用。[usePomodoroStore.ts 93](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/src/store/usePomodoroStore.ts#L93) · [260](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/src/store/usePomodoroStore.ts#L260) · [347](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/src/store/usePomodoroStore.ts#L347)

- [x] **20a**　自动开启请求尚未返回就重置计时，迟到的响应不会留下勿扰状态。
- [x] **20b**　专注切换到空闲正计时后释放自动勿扰，保留手动开启的勿扰。

#### 21 · P3 · 空闲正计时也能保存已完成记录

**本轮处理**　空闲正计时不显示结束并记录按钮，状态层拒绝没有活动会话或实际时长的请求，主进程拒绝零时长记录。

正计时未开始就能点“提前结束并记录”。发送了 1 秒已完成会话，提示已保存 1 分钟。

空闲时隐藏结束按钮，并在状态层检查是否有真实会话。[PomodoroView.tsx 692](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/src/modules/pomodoro/PomodoroView.tsx#L692) · [usePomodoroStore.ts 431](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/src/store/usePomodoroStore.ts#L431)

- [x] 正计时尚未开始时无法提交已完成会话，记录和统计不发生变化。

#### 22 · P3 · 本地曲目选择在重启后失效

**本轮处理**　本地音频列表加载后恢复曲目，统一按 `custom:` 判断。已验证列表保留曲目及曲目消失后的回退。

已选本地曲目 `custom:mine.mp3`，重启时先解析曲目后加载本地列表，列表到达后仍选中默认曲目。恢复 ZIP 时的检查还使用了 `local:` 前缀。

媒体列表就绪后恢复选择，统一使用 `custom:`。只核对了选中项，未播放音频。[useAppStore.ts 255](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/src/store/useAppStore.ts#L255) · [focusMusic.ts 117](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/src/windows/focusMusic.ts#L117) · [SettingsView.tsx 84](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/src/modules/settings/SettingsView.tsx#L84)

- [x] 重启后恢复原本选中的本地曲目，恢复备份后仅在该曲目不存在时回退到默认曲目。

### 绘图、插件和更新

#### 15 · P2 · 导图导出 Markdown 时丢失层级

**本轮处理**　保留递归输出的缩进，已验证四层、多分支导图往返 Markdown 的结构和顺序。

四层导图导出 Markdown 后，第四层和第三层成了同级。直接点“应用到当前导图”会把扁平结构保存回去。

递归中的 `trim()` 去掉了行首缩进。只在顶层清理末尾空行，往返测试应对比整棵树。[markdownBridge.ts 17](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/src/modules/mindmap/markdownBridge.ts#L17) · [MindMapView.tsx 617](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/src/modules/mindmap/MindMapView.tsx#L617)

- [x] 至少四层、含多个分支的导图往返 Markdown 后，节点层级、文本和顺序保持不变。

#### 17 · P2 · 图表文件删除失败仍显示成功

**本轮处理**　仅容忍文件已经不存在的情况。文件被占用时，删除接口返回错误并保留索引，界面沿用原有失败提示。

模拟导图文件被占用，删除接口仍成功，列表从 1 变 0，文件仍在，重建索引又变 1。流程图共用同一处理器。

仅在确定文件不存在时容忍缺失，其他错误应保留索引并反馈用户。[diagrams.ipc.ts 197](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/ipc/diagrams.ipc.ts#L197)

- [x] 模拟文件被占用，删除失败时保留索引、显示错误，重建索引前后结果一致。

#### 19 · P2 · 跨模块跳转时首张图覆盖指定目标

**本轮处理**　默认选择只在还没有发起打开请求时执行。导图和流程图都验证了列表先返回、详情先返回两种情况。

跨模块指定导图 B，列表比详情先返回时，实际发起 B、A 两次读取，最终打开首项 A。流程图静态检查发现同样的双重加载逻辑。

只让一个 effect 负责初次打开，明确目标加载期间禁止默认选首项。[MindMapView.tsx 156](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/src/modules/mindmap/MindMapView.tsx#L156) · [FlowchartView.tsx 203](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/src/modules/flowchart/FlowchartView.tsx#L203)

- [x] 让列表和详情以两种顺序返回，导图与流程图都打开指定的目标。

#### 16 · P2 · 插件更新后自动解除禁用

**本轮处理**　各安装入口不再自动清除禁用列表。单项与批量更新使用同一目录安装接口，新增权限需单独确认。

将旧版内置微习惯插件禁用，再从插件目录更新到 2.1.0，禁用列表变空。批量更新也会包含已禁用的插件。

区分首次安装和升级，升级保留开关。新增权限应单独确认。[PluginCenterView.tsx 173](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/src/modules/plugins/PluginCenterView.tsx#L173) · [plugins.ipc.ts 105](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/ipc/plugins.ipc.ts#L105)

- [x] 单个和批量升级后，原来禁用的插件仍保持禁用。

#### 18 · P2 · 更新检查覆盖了用户刚修改的偏好

**本轮处理**　更新请求完成后重新读取偏好，仅更新检查时间。测试覆盖请求期间修改设置及清除缓存后重新读取。

检查版本过程中关闭自动检查并改为直连，请求完成后配置回到开启和自动。仅影响已配置更新仓库的构建。

请求返回后只合并 `lastCheckedAt`，避免整个旧快照覆盖用户操作。[updaterService.ts 302](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/services/updaterService.ts#L302) · [config.ts 649](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/config.ts#L649)

- [x] 检查更新期间关闭自动检查并切换直连，检查结束和重启后仍保留这两项选择。

<a id="release"></a>

## 提交和发布检查

### C1 · 仅提交已跟踪文件会导致构建失败

**本轮处理**　两个文件均已由 Git 跟踪。修复前的干净检出通过类型检查、87 个测试和生产构建。

审查时新增的 [electron/repositories.ts](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/repositories.ts) 和 [tests/repositories.test.ts](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/tests/repositories.test.ts) 尚未被 Git 跟踪。把已跟踪文件的当前内容复制到独立目录，执行 `node scripts/build-electron.mjs` 返回 1。[pluginCatalog.ts 第 11 行](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/plugins/pluginCatalog.ts#L11) 和 [updaterUtils.ts 第 10 行](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/services/updaterUtils.ts#L10) 都找不到 `../repositories`。提交时一并纳入这两个文件。这个结果只适用于遗漏新文件的提交场景，完整工作树构建已通过。

- [x] 确认两个新文件都已纳入提交，从干净检出运行类型检查、单元测试和构建。

### 静态审查发现

以下四项未在真实安装或线上环境复现，单独列出，不计入 24 个异常场景。

#### S1 · P1 · Windows ZIP 更新在重启失败时可能删掉应用文件

**本轮处理**　ZIP 更新保留旧文件至启动命令成功，失败时逆序恢复旧文件并仅移除新增文件。用临时文件和模拟启动命令验证了回滚及旧版重启调用。便携版也将清理推迟到启动命令成功后。

[updaterService.ts 第 971–987 行](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/services/updaterService.ts#L971-L987) 在启动新版前已经清理了备份目录。如果 `Start-Process` 抛错，异常分支遍历已复制文件，找不到备份就删除目标文件。应把清理推迟到确认启动成功之后，并区分原有文件和新增文件。回归时模拟启动失败，确认旧版仍可完整启动。

- [x] 模拟新版启动失败，检查旧版应用文件完整且仍可启动。

#### S2 · P2 · 更新包和校验值可以由同一条镜像线路提供

**本轮处理**　直连、镜像和自动线路的版本信息与校验值均只从发布源获取。模拟直连失败时，校验信息不会回退到包体镜像。未配置独立数字签名。

[updaterService.ts 第 202–250 行](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/services/updaterService.ts#L202-L250) 和 [updaterUtils.ts 第 285–306 行](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/services/updaterUtils.ts#L285-L306) 都按下载来源选择候选地址。结合项目自己的[发行文件校验说明](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/CODE_SIGNING_POLICY.md)，建议为版本清单独立验签，或只从发布源取得校验值，镜像只分发包体。未测试任何线上镜像。

- [x] 核对直连、镜像和自动回退三种路径，确保发布清单来源可独立验证。

#### S3 · P2 · 插件目录展示的权限与实际包没有做一致性检查

**本轮处理**　替换前核对目录和包内的版本与权限。扩权升级弹出确认，默认取消。已验证不匹配时中止和取消时保留旧版。内置示例也不会静默扩权。

[PluginCenterView.tsx 第 1044 行](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/src/modules/plugins/PluginCenterView.tsx#L1044) 展示目录项权限，[安装请求](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/src/modules/plugins/PluginCenterView.tsx#L306) 只传 ID、文件路径和校验值，[插件安装器](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron/plugins/pluginManager.ts#L525) 校验包内清单和预期 ID。运行时用的是包内权限。建议在替换前比较版本和权限集合，发现新增权限时暂停并展示差异。

- [x] 用目录与包内权限不同的测试插件验证升级前的差异提示与取消操作。

#### S4 · P2 · 发布标签与安装包版本可能分离

**本轮处理**　标签构建开始时检查包版本，构建完成和发布前核对三个 Windows 产物。已分别测试错误标签、缺少任一产物和完整产物。

[发布工作流](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/.github/workflows/release.yml#L72) 从 Git 标签推导清单版本，[打包配置](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/electron-builder.yml#L25) 使用 [package.json](https://github.com/pretextQ/DeskIsle/blob/a9a8d854843ca33bb0d13c685d0b6c29461b4891/package.json#L3) 的版本。两者不一致时，用户可能安装后仍被提示升级。建议在标签构建开始时检查版本相等，并验证三种 Windows 产物都存在。

- [x] 模拟标签与应用版本不一致、缺少任一 Windows 产物，确认发布步骤中止。

## 初审建议的验收顺序

1. 先验证 01–07，覆盖错误返回、文件占用和时钟回退。用临时工作区比较操作前后的文件清单与数据库内容。
2. 提交前核对两个新文件。决定是否提供 DeskSill 迁移入口。用全新检出验证构建，并在隔离的 Windows 环境测试更新启动失败。
3. 将修复后的用例分批加入项目。先纳入工作区和编辑器失败路径，再补计划撤销、计时、插件开关与导图往返。涉及 IPC、故障注入和模拟时间的测试应使用独立的临时工作区。
