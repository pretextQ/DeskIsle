# DeskIsle 修复后复审

2026-12-31 · Windows x64 · Node.js 22.14 · DeskIsle `1.4.0` · [初审清单与首轮修复记录](./code-review-2026-12-31.md)

审查范围为 [b192c5c 到 3de2be4 的 16 条提交](https://github.com/pretextQ/DeskIsle/compare/b192c5c...3de2be4)，覆盖 [原审查清单](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/docs/code-review-2026-12-31.md) 的 01–22、C1、S1–S4。下方代码链接固定在本次审查的提交上。

**复审发现 17 组问题，建议先解决 R01–R06 再发布。** 其中 6 组为 P1、8 组为 P2、2 组为 P3，另有 1 项标签兼容性变化。优先保护已保存的正文、尚未落盘的编辑和恢复前的历史备份。

[待验收清单](#checklist) · [原清单逐项结果](#coverage) · [复测记录与边界](#verification) · [复测用例与运行方法](./code-review-2026-12-31-probes.md)

| 分组 | 编号 | 判定依据 |
| --- | --- | --- |
| 这次改动带来的新行为 | R01、R02、R07、R08、R13 | 对照旧版时未出现相同结果。R08 特指新增会话时的覆盖 |
| 原问题仍在，触发方式或后果有变化 | R04、R14 | 旧版会丢失编辑或显示过期状态，新版还可能写回旧稿或关闭手动勿扰 |
| 仍有遗漏 | R03、R05、R06、R09、R10、R11、R12、R15、R16 | 基线也存在相同或相邻缺口。R16 的旧版同时存在层级错误 |
| 新的兼容性变化 | R17 | 新旧版解析未加引号的数字标签不同，需决定标签按文本还是按 YAML 类型处理 |

<a id="checklist"></a>

## 待验收清单

以下项目在复审时均待处理。完成修复并验证后再勾选，原清单的勾选状态仅代表首轮已验证的范围。

- [ ] [R01](#r01) · P1 · 退出前完成笔记保存。取消退出后仍能查询待办并再次保存笔记。
- [ ] [R02](#r02) · P1 · 恢复工作区后，可以取回放在附件目录内的旧备份和其中独有的文件。
- [ ] [R03](#r03) · P1 · 快照生成期间，每次确认成功的写入都可找回。被拒绝的写入可重试。
- [ ] [R04](#r04) · P1 · 删除笔记失败后再改标题，新正文和哈希保持一致。采用外部版本后重新确认删除。
- [ ] [R05](#r05) · P1 · 导图和流程图删除失败后，待保存的标题、节点和连线在重新打开时仍在。
- [ ] [R06](#r06) · P1 · 恢复前识别缺少正文、CRC 不一致和缺少必需列的备份，避免静默替换。
- [ ] [R07](#r07) · P2 · 外部 YAML 损坏时，允许另存本地草稿，并保留原始文件。
- [ ] [R08](#r08) · P2 · 新增或删除计时后，待办和签到中没有会话明细的历史累计值保持不变。
- [ ] [R09](#r09) · P2 · 将计数计划改为百分比再撤回待办，恢复原有进度比例。
- [ ] [R10](#r10) · P2 · 撤销删除待办时，不再计入撤销期间已删除的专注记录。
- [ ] [R11](#r11) · P2 · 区分数据操作成功和插件刷新失败，其余模块正常刷新。
- [ ] [R12](#r12) · P2 · 本地导入同 ID 插件时核对新增权限，取消升级可保留旧版。
- [ ] [R13](#r13) · P2 · 托盘触发沉浸模式后，若笔记未能保存，窗口和模块状态保持一致。
- [ ] [R14](#r14) · P2 · 启动时的旧响应不会导致计时结束后关闭手动勿扰。
- [ ] [R15](#r15) · P3 · 声音目录恢复可读后，恢复原曲目并尊重期间的手动选择。
- [ ] [R16](#r16) · P3 · 导图与 Markdown 往返后保留节点文字中的 `[x]` 前缀。
- [ ] [R17](#r17) · 兼容性 · 确认数字标签的兼容策略，验证仅编辑正文时对前导零的处理。

## P1　先保护工作区和编辑内容

<a id="r01"></a>

### R01　笔记阻止退出后，窗口仍然打开，数据库却已关闭

**关联 03 · 新回归**　[main.ts 第 1086–1101 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/main.ts#L1086-L1101) · [NotesView.tsx 第 389–403 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/src/modules/notes/NotesView.tsx#L389-L403) · [notes.ipc.ts 第 237–242 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/ipc/notes.ipc.ts#L237-L242)

笔记尚未自动保存、保存正在进行或冲突尚未处理时，从托盘选择“完全退出”。主进程在 `before-quit` 阶段处置服务并关闭数据库，笔记的 `beforeunload` 随后阻止窗口关闭。该事件还会尝试保存笔记。写入正文后更新索引需要活动数据库。

用当前 Electron 启动隐藏窗口，载入项目相应的两个事件处理函数，用状态标记替代数据库、模拟勿扰清理。实测顺序为关闭数据库、发起保存、触发 `will-prevent-unload`，1.4 秒后窗口仍开着且数据库已关。修复前同样提前关库，但窗口最终关闭。另用真实临时数据库验证，关库后的首次保存已经改写文件，保存和重试却都报 `Database has not been initialized yet.`。这是分段复现，未对真实桌面会话做整机退出测试。

**修复与验收**　主进程先等待渲染进程排空保存队列或解决冲突，允许取消。获得退出确认后再清理服务和数据库。覆盖托盘退出、关闭窗口和更新重启，取消后应仍能查询待办、继续编辑及保存。更新流程还要核对 [updaterService.ts 第 945–949 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/services/updaterService.ts#L945-L949) 的延迟强制退出。

<a id="r02"></a>

### R02　保存在工作区里的旧备份会被恢复操作清掉

**关联 01、10a · 新回归**　[workspace.ts 第 282–305 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/workspace.ts#L282-L305) · [workspace.ts 第 558–596 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/workspace.ts#L558-L596)

将一次导出的 `saved.zip` 放到 `assets`，其中有一份随后从工作区删除的笔记。再从另一份备份恢复。旧包带应用备份标记，普通导出会跳过它，恢复前自动备份也复用了这个过滤条件。替换成功后旧目录被清理，现场和自动备份里都找不到 `saved.zip`。旧版本的自动备份中仍有它。

**修复与验收**　分开普通导出和恢复前保护策略。可将旧包移动到工作区外的保留目录并告知位置，或单独纳入恢复前副本。普通导出仍应避免递归嵌套。验证旧包内独有的笔记确实可取回。

<a id="r03"></a>

### R03　压缩恢复前备份时保存成功的笔记可能丢失

**关联 01、04、10 · 遗漏**　[workspace.ts 第 304–312 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/workspace.ts#L304-L312) · [workspace.ts 第 558–576 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/workspace.ts#L558-L576) · [system.ipc.ts 第 109–129 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/ipc/system.ipc.ts#L109-L129) · [App.tsx 第 188–217 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/src/App.tsx#L188-L217)

自动备份先把内容读入内存，再异步压缩。测试在此间隙通过实际笔记保存函数写入 `live.md`，函数返回正文 `fresh`。恢复完成后，新工作区和恢复前 ZIP 都没有这篇笔记。当前互斥只限制切换与恢复，不能阻止普通写入。设置弹窗能挡住鼠标操作，但全局快捷键仍可切换模块。复测在压缩期间模拟写入，未测量实际发生频率。

**修复与验收**　至少从读取恢复前快照到切换完成，主进程应阻止会改变工作区的写入，并给出明确、可重试的错误。对已经开始的保存先等待完成。不要把旧工作区的排队写入自动重放到新工作区。分别覆盖笔记、待办和插件数据。

<a id="r04"></a>

### R04　删除笔记失败后，下次编辑会把旧正文写回磁盘

**关联 03 · 原有问题出现新的覆盖路径**　[NotesView.tsx 第 701–739 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/src/modules/notes/NotesView.tsx#L701-L739) · [NotesView.tsx 第 941–943 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/src/modules/notes/NotesView.tsx#L941-L943)

输入新正文，在 450 毫秒自动保存触发前点击删除并确认，模拟删除被文件占用拒绝。离开检查先保存了新正文，失败分支却从打开删除弹窗时的旧对象恢复编辑器，同时保留新正文的哈希。随后仅修改标题并切换笔记，保存请求携带旧正文和新哈希，正常冲突检查无法识别。用真实 Tiptap 和模拟 IPC 记录到第一次正文是 `new text`，第二次变回 `Content of A`。旧版在删除前便会丢掉待保存内容。

**修复与验收**　删除操作成功前保留当前编辑器，或使用保存队列排空后的同一份正文、标签和哈希恢复。若删除前出现冲突，选择“采用磁盘版本”后当前实现还会继续发出删除请求，建议对刚采用的版本重新确认删除。

<a id="r05"></a>

### R05　导图和流程图删除失败后仍显示编辑结果，但不会再保存

**关联 17 · 遗漏**　[MindMapView.tsx 第 360–386 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/src/modules/mindmap/MindMapView.tsx#L360-L386) · [FlowchartView.tsx 第 404–431 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/src/modules/flowchart/FlowchartView.tsx#L404-L431)

更改标题后立即删除，让移除接口失败。两个界面都还显示新标题，等待 650 毫秒再打开另一张图，两条路径的保存调用均为 0。主进程已经能正确保留索引，但前端删除前清空了定时器和待保存文档，失败时只还原显示对象。

**修复与验收**　保留待保存的完整文档和脏状态，删除失败后恢复保存任务，或先完成保存再删除。标题、节点和连线都应在重新打开后保留。

<a id="r06"></a>

### R06　恢复前的校验仍会放过缺文件、文件损坏和缺列的备份

**关联 05 · 遗漏**　[workspace.ts 第 482–488 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/workspace.ts#L482-L488) · [workspace.ts 第 522–558 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/workspace.ts#L522-L558) · [database.ts 第 85–108 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/db/database.ts#L85-L108) · [workspace.ts 第 160–176 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/workspace.ts#L160-L176)

| 复测 | 输入 | 实际结果 |
| --- | --- | --- |
| R06a | 仅有有效数据库，笔记索引中有记录但 ZIP 没有对应文件 | 恢复返回成功，空目录被创建，笔记索引被清空，原笔记只能从恢复前副本取回 |
| R06b | ZIP 中普通笔记有一字节损坏，独立 CRC 检查报错 | 恢复仍成功，`Hello` 变为 `Jello` |
| R06c | 数据库版本号正确、可读，`todos` 缺少 `description` | 恢复成功，随后新建待办报缺列错误 |

**修复与验收**　解压时校验文件内容，在重建索引前对照旧索引和 ZIP 文件清单，按版本核对读写必需列。新备份可加入清单。对缺少空目录的旧包保留兼容性，区分真正的空工作区和有索引但缺正文的情况。明确中止或展示缺失项让用户决定，避免静默替换。

## P2　异常恢复、统计和跨模块状态

<a id="r07"></a>

### R07　外部文件头部损坏时，冲突副本也保存不了

**关联 03、07 · 新回归**　[notes.ipc.ts 第 166–195 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/ipc/notes.ipc.ts#L166-L195) · [markdownMeta.ts 第 33–37 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/utils/markdownMeta.ts#L33-L37) · [NotesView.tsx 第 541–584 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/src/modules/notes/NotesView.tsx#L541-L584)

打开有效笔记，再用外部程序写入未闭合的 YAML 数组。保存时会正确提示冲突，但“另存为冲突副本”和覆盖保存都要解析损坏的磁盘头部，二者均报错，目录里没有副本。旧版可独立保存副本。阻止覆盖坏文件有保护作用，独立副本仍应提供安全出口。

**建议**　保留原文件不动，允许用最近一次有效元数据或最小头部生成新副本，并明确告知未能复制的字段。验证用户能保留本地草稿并离开当前笔记。

<a id="r08"></a>

### R08　没有原始会话的历史累计值，会在第一次新计时后被覆盖

**关联 14 · 新增写入回归**　[migrations.ts 第 178–195 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/db/migrations.ts#L178-L195) · [pomodoro.ipc.ts 第 11–23 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/ipc/pomodoro.ipc.ts#L11-L23) · [checkin.ipc.ts 第 87–88 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/ipc/checkin.ipc.ts#L87-L88)

迁移跳过了没有原始会话的历史数据，但随后汇总只看会话表。模拟旧待办累计 90 分钟、3 次，新增一次 25 分钟后变成 25 分钟、1 次，旧版是 115 分钟、4 次。同样的签到记录从 90 分钟新增 1 分钟后变成 1 分钟，旧版是 91 分钟。删除新会话后两个版本都可能归零。影响的是有汇总却没有明细的数据，普通新建待办不受这一条件影响。

**建议**　把不可从会话重建的历史值作为单独基数，新增、删除和读取摘要时采用同一口径。验证新增后为 115 分钟、4 次，撤回新记录后回到 90 分钟、3 次。

<a id="r09"></a>

### R09　计划从计数改为百分比后，撤销仍按旧单位扣减

**关联 11 · 遗漏**　[PlanDetailDrawer.tsx 第 236–253 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/src/modules/todos/PlanDetailDrawer.tsx#L236-L253) · [todo.ipc.ts 第 357–377 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/ipc/todo.ipc.ts#L357-L377) · [todo.ipc.ts 第 839–848 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/ipc/todo.ipc.ts#L839-L848)

计划为 20/200，完成步长 20 的待办后为 40/200，切换为百分比后显示 20%。撤回时扣掉 20 个百分点，结果为 0%，原有 10% 也被扣掉。

**建议**　变更计量单位时同步换算待办入账值和相关步长，或保留原始单位统一换算。加入多个待办和舍入场景。

<a id="r10"></a>

### R10　删除待办后先删除专注记录，再撤销待办会恢复过期累计值

**关联 12、14 · 遗漏**　[todo.ipc.ts 第 1148–1186 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/ipc/todo.ipc.ts#L1148-L1186) · [pomodoro.ipc.ts 第 102–122 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/ipc/pomodoro.ipc.ts#L102-L122)

主进程接口复测中，待办绑定一次 25 分钟专注。删除待办，在撤销凭据有效期内删除该会话，然后恢复待办。会话数为 0，待办仍显示 25 分钟、1 次。原测试只覆盖先撤销待办再删除会话。实际界面可操作时间取决于撤销提示的显示时长。

**建议**　恢复前对照撤销期间的关联会话变动，结合 R08 区分历史基数和可重建统计。

<a id="r11"></a>

### R11　切换或恢复已经成功，插件列表读取失败却提示整个操作失败

**关联 01、04 · 遗漏**　[SettingsView.tsx 第 77–98 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/src/modules/settings/SettingsView.tsx#L77-L98) · [SettingsView.tsx 第 114–138 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/src/modules/settings/SettingsView.tsx#L114-L138) · [useAppStore.ts 第 425–437 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/src/store/useAppStore.ts#L425-L437)

组件测试让更换目录或恢复成功，再模拟插件目录暂时不可读。两条路径都提示操作失败，数据版本号没有变化。用户可能误以为仍在原工作区，或重复执行恢复。

**建议**　分开显示数据操作结果和刷新错误。主进程成功后应保证触发全量刷新，单个模块失败时提供单独重试。恢复成功也应显示恢复前副本位置。

<a id="r12"></a>

### R12　本地文件夹升级仍可在没有确认的情况下增加插件权限

**关联 16、S3 · 目录外入口遗漏**　[plugins.ipc.ts 第 40–72 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/ipc/plugins.ipc.ts#L40-L72) · [plugins.ipc.ts 第 79–102 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/ipc/plugins.ipc.ts#L79-L102) · [pluginManager.ts 第 416–480 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/plugins/pluginManager.ts#L416-L480)

使用只有静态文字的本地示例，1.0.0 没有权限，2.0.0 新增 `theme`。从文件夹安装同 ID 的新版后，确认框调用次数为 0，版本已经替换为 2.0.0。官方目录的权限检查和禁用状态保留均通过。ZIP 等其他本地入口只作静态核对，本次动态验证限于文件夹。

**建议**　在所有升级入口共用替换前的权限比较和确认。若有意对手动导入采用不同规则，应在安装界面明确提示替换范围和新权限。

<a id="r13"></a>

### R13　托盘进入沉浸模式时，笔记保存失败仍会切换窗口状态

**关联 03、13 · 新回归**　[main.ts 第 554–584 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/main.ts#L554-L584) · [useAppStore.ts 第 222–232 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/src/store/useAppStore.ts#L222-L232) · [useAppStore.ts 第 286–293 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/src/store/useAppStore.ts#L286-L293) · [AppShell.tsx 第 233–241 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/src/components/layout/AppShell.tsx#L233-L241)

模拟托盘发来的沉浸事件和一次笔记保存失败。`activeModule` 保持 `notes`，而 `isImmersive` 与 `focusScreenOpen` 均变成 `true`，侧栏和顶栏会隐藏。旧版会直接跳转，缺少草稿保护。新版异步离开检查与窗口状态没有同步。

**建议**　先获得离开许可再改变窗口，或在被拒绝时退出沉浸模式并恢复窗口，验证保存异常和取消冲突两条路径。

<a id="r14"></a>

### R14　启动时的旧状态可能使计时结束关闭手动勿扰

**关联 20 · 旧竞态与新队列交互**　[useAppStore.ts 第 263–277 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/src/store/useAppStore.ts#L263-L277) · [useAppStore.ts 第 372–386 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/src/store/useAppStore.ts#L372-L386) · [usePomodoroStore.ts 第 96–98 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/src/store/usePomodoroStore.ts#L96-L98)

模拟启动时较慢的壁纸加载和较早返回的“勿扰关闭”状态。用户先手动开启勿扰，随后整个后台加载批次返回，旧状态把界面改成关闭。此时开始并迅速重置专注，模拟接口收到开启、开启、关闭三个请求。该时序下旧版虽也显示旧状态，但没有发出最后的关闭请求。

**建议**　初始化读值不能覆盖之后的手动变更，可给读取和设置操作加顺序标记，或分别处理各项返回结果。验证最后仍保留手动勿扰。本次未修改系统音量。

## P3 与兼容性

<a id="r15"></a>

### R15　声音目录恢复可读后，已选曲目仍未恢复

**关联 22 · 遗漏**　[useAppStore.ts 第 169–173 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/src/store/useAppStore.ts#L169-L173) · [useAppStore.ts 第 413–423 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/src/store/useAppStore.ts#L413-L423)

启动时声音目录暂时读取失败，重新刷新成功后列表已包含 `custom:mine.mp3`，当前曲目仍是默认的 `serene-view`。区分读取失败和文件不存在，首次成功读取后补做恢复，期间若用户手动选曲则优先保留用户选择。

<a id="r16"></a>

### R16　导图往返 Markdown 后丢失节点文字中的任务标记

**关联 15 · 遗漏**　[markdownBridge.ts 第 4–18 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/src/modules/mindmap/markdownBridge.ts#L4-L18) · [markdownBridge.ts 第 56–61 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/src/modules/mindmap/markdownBridge.ts#L56-L61)

第四层节点文字为 `[x] Done` 时，Markdown 往返后层级正确，文字变为 `Done`。解析器把文本前缀当作任务语法删除。建议导出时区分字面文本和任务标记，并针对真实节点树验证。

<a id="r17"></a>

### R17　数字标签前导零的解析方式发生变化

**关联 07 · 兼容性变化**　[markdownMeta.ts 第 22–29 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/utils/markdownMeta.ts#L22-L29) · [markdownMeta.ts 第 186–190 行](https://github.com/pretextQ/DeskIsle/blob/3de2be494434c9ce774346acee05b79014ebc97f/electron/utils/markdownMeta.ts#L186-L190)

旧版把 `tags: [001, 010, 2025]` 读成三个文本标签。新解析器先按 YAML 数字处理，编辑正文再保存后变成 `["1", "10", "2025"]`。带引号的字符串不受影响。若标签按标识符使用，建议读取原始标量文本，或至少在用户未改标签时保留原写法。

<a id="coverage"></a>

## 原清单逐项结果

| 原编号 | 已复核的范围 | 本次补充 |
| --- | --- | --- |
| 01、04、05、10a/b | 8 个目录共 16 个移动故障点，切换目标不可用，缺数据库或数据库不可读，根目录过滤与空文件夹 | R02、R03、R06、R11 |
| 02、03、07 | 首次打开、跨笔记与冲突后撤销，失败后重试和最新草稿，正常 YAML 自定义内容和重命名 | R01、R04、R07、R13、R17 |
| 06、08、09 | 日期回退保留记录，独立配置与手动迁移说明，便携版移动和自选路径 | 未在这些用例中复现原故障。08 采用手动迁移 |
| 11、12、14 | 达上限后撤回、调整步长与换计划，按原 ID 恢复，合计秒数统一取整 | R08、R09、R10 |
| 13、20a/b、21、22 | 会话中限制切换，延迟勿扰响应，空闲计时拒绝保存，本地曲目正常加载和缺失回退 | R13、R14、R15 |
| 15、17、19 | 四层分支缩进，普通文件占用错误和索引保留，两个绘图模块在两种返回顺序下的选择 | R05、R16 |
| 16、S3 | 官方目录更新保留禁用状态，版本与权限比较，取消扩权保留旧版。批量入口共用同一接口，未在真实应用逐个操作 | R12 |
| 18、S2 | 模拟三条来源设置、偏好修改和发布源失败，元数据不回退到包体镜像 | 模拟环境通过，未连接实际发布服务 |
| C1、S1、S4 | 两个仓库配置文件已被跟踪，干净检出构建通过。Windows ZIP 启动失败脚本使用模拟启动命令。错误标签、缺失发布包检查通过 | S1 不涵盖启动命令成功后进程立即崩溃的情况。未实际安装或替换应用 |

<a id="verification"></a>

## 复测记录与边界

1. 在独立的临时目录检出代码，按锁文件离线安装依赖。首次安装时跳过脚本，导致 Electron 运行文件缺失，补跑其安装脚本后，类型检查、18 个测试文件的 130 项测试、生产构建和 `git diff --check` 均通过。
2. 初审复现包原样执行通过 22/25。08 原本期望自动接管 DeskSill，12 用新建待办模拟撤销，16 的旧请求未携带版本和权限。在临时副本中按手动迁移约定调整 08，改用 `todo:restore` 检查 12，为 16 补齐目录参数并模拟确认后，17 个核心检查与 8 个组件检查均通过。未改动原复现包。
3. [复测附录](./code-review-2026-12-31-probes.md)收录了覆盖 R02–R17 的 13 个核心用例和 8 个组件用例。21 个新增用例专门针对这些发现，当前版本均未达到所列期望。示例验收策略包括对不一致备份直接中止、给本地扩权增加确认、按文本保留历史标签。若产品采用其他等效方案，应同步更新对应断言。R01 另用隐藏 Electron 窗口与隔离数据库验证。
4. 额外用例使用临时数据、模拟 IPC、临时文件和时序注入。没有接触真实用户工作区、变更系统音量、执行安装或线上发布。以上结果说明特定条件下的行为，不能推算故障率。
