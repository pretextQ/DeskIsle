# DeskIsle 全项目代码审查报告

2027-01-01 · Windows x64 · 版本 `1.4.0` · 基线 `54daf54` · **审查者：DeepSeek**

- **审查对象**：DeskIsle 1.4.0，Git HEAD `54daf54`，工作树干净。
- **审查范围**：全仓库 179 个已跟踪文件（143 个文本文件 + 36 个二进制资产），覆盖 Electron 主进程、preload、数据库与迁移、工作区备份恢复、IPC、插件后端、React 渲染层全部模块、测试、脚本、构建与发布配置、文档。
- **已执行验证**：`npm run typecheck` 通过；`npm test` 通过（21 个测试文件、171 项测试全部通过）。
- **方式与限制**：只读审查，未修改、创建或删除任何仓库文件；所有结论均回到当前源码核实过行号与逻辑。未运行真实 Electron 应用、Windows 安装/更新、真实 DND 音频会话测试；涉及这些环境的行为仅按源码判定。

## 审查结论：需修改

项目分层清楚、测试基础扎实（171 项回归测试全部通过），但存在若干会导致**未保存数据丢失、插件权限绕过、更新/恢复失败**的问题。建议先修复“严重”和“重要”中的前三组问题，再安排发布。

---

## 🔴 严重（3）

### 1. 导图保存失败会丢弃最新待保存内容，退出时不等待落盘

- **等级**：严重
- **文件**：`src/modules/mindmap/MindMapView.tsx`
- **行号**：`103-121`、`172-189`
- **问题原因**：`scheduleSave` 在 `await saveMindMap(nextDoc)` 之前就执行 `pendingSaveDocRef.current = null`（178 行），保存失败时只在 186 行弹 toast，既不恢复 pending，也不重新调度保存；此时文档已不在“待保存”状态，用户若不再编辑就永久丢改动。`flushPendingSave` 同样先清空 pending 再调用 `saveMindMap(pending).catch(() => {})`（108-112 行），`beforeunload` 不会等待 Promise 完成，磁盘满、权限、文件锁或进行中的写入失败都会静默丢失最后一批修改。
- **修复建议**：在成功 `await` 之后才清空 pending；失败时保留 pending/脏标记、登记重试并提示用户；`flushPendingSave` 返回 Promise，并在组件卸载、自定义退出确认流程中 `await` 完成结果。可参考笔记模块的串行保存与退出确认实现。

### 2. 流程图保存失败后不再重试，退出同样不等待保存完成

- **等级**：严重
- **文件**：`src/modules/flowchart/FlowchartView.tsx`
- **行号**：`93-112`、`289-301`
- **问题原因**：`scheduleSave` 定时器触发后立即执行 `pendingSaveDocRef.current = null` 与 `isDirtyRef.current = false`（292-293 行），随后才调用 `saveFlowchart(nextDoc)`；失败只 toast（298-300 行）。由于 pending 与脏标记已被清空，后续没有编辑就不会再保存，且退出清理也认为无待保存内容。`flushPendingSave`（93-104 行）同样是 fire-and-forget，并在调用前清空状态，`beforeunload` 无法等待落盘。
- **修复建议**：与导图问题同一套修复：成功保存后才清 pending/dirty；失败恢复待保存状态并自动重试或提供重试入口；把保存队列与退出确认统一到一个可等待的 flush 函数，并补齐保存失败后退出、切换文档、关闭窗口的测试。

### 3. 数据库关闭时持久化异常被吞掉，静默关闭并丢失内存改动

- **等级**：严重
- **文件**：`electron/db/database.ts`
- **行号**：`279-293`
- **问题原因**：`close()` 在 `persistNow()` 抛错时仅 `console.error`（288-289 行），随后 `finally` 中照常 `this.db.close()` 并向调用方返回成功。退出流程依赖这个关闭动作落盘，磁盘满、权限不足、文件被占用或 rename 失败时，用户得不到任何提示，未落盘的待办、笔记元数据、签到或专注记录会丢失。
- **修复建议**：让 `close()` 返回结果或抛出明确错误，由退出流程提示用户并保留重试机会（或阻止退出/尝试写入备份位置）；至少不要在持久化失败时静默继续关闭。补充持久化失败的单元测试。

---

## 🟡 重要（18）

### 4. DND 退出只等待 800ms，短于在途命令 4 秒超时，可能遗留系统级静音

- **等级**：重要
- **文件**：`electron/services/dndManager.ts`
- **行号**：`738`、`890-924`
- **问题原因**：`sendCommand` 默认超时为 4000ms（738 行），而 `dispose()` 只等待 `opQueue` 最长 800ms（898-901 行）就读取 `trackedSessionIds` 快照并清空状态。若在途的静音 sweep 超过 800ms，它可能在快照之后继续静音新会话并写入 tracked；随后 quit 只恢复旧快照，成功后还会删除 recovery 文件，导致应用退出后其他进程仍被静音且下次启动无法恢复。
- **修复建议**：`dispose` 取消或等待全部在途操作之后再取最终会话集合，最好让 quit 命令带上完整 tracked 集合并由 worker 原子确认；停止任何可能再静音会话的定时任务；成功恢复后再清理 recovery，失败时保留并记录可恢复信息。

### 5. DND worker spawn 失败不清理 worker/workerReady，可能永久失败

- **等级**：重要
- **文件**：`electron/services/dndManager.ts`
- **行号**：`632-635`、`726-734`
- **问题原因**：worker 的 `error` 事件只 reject `readyPromise`（726-731 行），没有像 `exit` 处理器那样把 `this.worker` / `this.workerReady` 置空（709-723 行）。若 spawn 失败只触发 `error` 而没有 `exit`，后续 `ensureWorker()` 会一直返回已拒绝的 Promise，整个 DND 功能永久不可用。
- **修复建议**：在 `error` 处理中执行与 `onExit` 相同的工作区清理（置空 worker/workerReady、拒绝 pending、释放监听），并允许后续重新创建 worker；增加 spawn 失败后再次启用的测试。

### 6. 手动检查更新撞上后台静默检查时，界面可能停在“检查中”

- **等级**：重要
- **文件**：`electron/services/updaterService.ts`
- **行号**：`296-329`
- **问题原因**：任一检查/下载状态存在时，手动 `checkForUpdates` 直接返回当前状态（296-302 行）；手动路径会 `setState({status: 'checking'})` 推送事件，而后台静默路径只直接改 `this.state`（306-310 行）。当后台检查完成且 `prevState.status === 'idle'`、`manual === false` 时，319-329 行向 `setState` 传入的 `emit` 为 false，不发送 `updater:state-changed`。渲染层可能一直显示“检查中”。
- **修复建议**：为检查请求增加可等待的共享 Promise/请求标识；手动检查遇到进行中的静默检查时等待其完成并返回最终状态；静默检查完成若状态从 checking 离开应始终广播事件。补充并发手动+静默检查的测试。

### 7. 更新安装时 spawn PowerShell 未挂 error 监听，失败后应用照常退出

- **等级**：重要
- **文件**：`electron/services/updaterService.ts`
- **行号**：`905-917`
- **问题原因**：`pendingInstall` 中 `spawn('powershell.exe', ...).unref()` 没有 `error` 监听；如果 spawn 失败（路径、权限、系统策略等），Node 会发出未处理的 error 事件，而且 `app.quit()` 已在 917 行继续执行。结果可能是应用退出但更新脚本从未运行，用户没有收到失败反馈。
- **修复建议**：在 spawn 前确认 PowerShell/脚本存在，挂载 `error` 事件并记录/通知失败；只有在子进程成功创建后才确认进入安装阶段，失败时恢复状态并保留应用。

### 8. ZIP 自更新脚本等待最多 25 秒后不确认旧进程已退出就覆盖文件

- **等级**：重要
- **文件**：`electron/services/winZipUpdateScript.ts`
- **行号**：`9-14`、`35-44`
- **问题原因**：脚本循环 50 次 × 500ms 等待旧 PID 退出（9-12 行），循环结束后没有检查进程是否仍存在，13-14 行后直接解压并开始覆盖目标目录（35-44 行）。若旧进程慢退超过 25 秒，文件仍被占用时会覆盖失败或破坏半更新状态；脚本回滚逻辑也依赖每一步正常执行。
- **修复建议**：循环结束后再次 `Get-Process` 确认目标进程已退出，若仍存活则提示用户并中止（保留回滚/清理），不要继续覆盖；同时处理等待过程中的权限或路径错误。

### 9. 工作区恢复要求 ZIP 必须包含全部 8 个受管目录，旧/精简备份会失败

- **等级**：重要
- **文件**：`electron/workspace.ts`
- **行号**：`600-604`
- **问题原因**：恢复交换阶段对 `WORKSPACE_MANAGED_DIRS` 每一项无条件执行 `move(path.join(stagingDir, dirName), liveDir)`。旧版本或只导出部分目录的备份缺少其中某些目录时，会在已经移走部分 live 目录后抛出 ENOENT，再进入回滚；不仅恢复失败，还可能因回滚失败留下部分交换状态。
- **修复建议**：在开始交换前完整校验 staging 内容（明确哪些目录必须存在、缺失时如何处理，例如为空目录或拒绝但不动 live）；按实际存在的目录交换并记录已移动项，保证任何失败都能恢复原状。

### 10. `diagrams_index` 以单列 id 为主键，但业务按 (id, kind) 使用，跨类型同 id 会互相覆盖/误删

- **等级**：重要
- **文件**：`electron/db/migrations.ts`、`electron/ipc/diagrams.ipc.ts`
- **行号**：`migrations.ts:82-84`；`diagrams.ipc.ts:131-144`、`186-210`
- **问题原因**：表结构定义 `id TEXT PRIMARY KEY`（migrations.ts 82-83 行），但保存导图和流程图都使用 `INSERT OR REPLACE INTO diagrams_index (id, kind, ...)`（131-144、186-199 行），删除条件为 `WHERE id = ? AND kind = ?`（203-210 行）。当一张导图与一张流程图恰好同 id 时，后保存的类型会覆盖另一条的索引，列表缺失/打开错误；按类型删除时还可能只删掉一条索引而残留另一类的文件。
- **修复建议**：改成 `(id, kind)` 复合主键并补迁移；查询、更新、删除统一按复合键；补充同 id 不同 kind 的创建/列表/删除回归测试。

### 11. 新建导图不推进打开序号，迟到的旧请求会覆盖刚创建的导图

- **等级**：重要
- **文件**：`src/modules/mindmap/MindMapView.tsx`
- **行号**：`134-155`、`234-269`
- **问题原因**：`openDoc` 用 `openSeqRef` 丢弃过期的 `getMindMap` 响应（137-140 行），但 `handleCreateNew` 既不递增 `openSeqRef`，也没有取消此前在途的 `openDoc`。若用户先点击一个旧导图（请求尚未返回）马上点“新建”，旧导图返回时 `seq === openSeqRef.current` 仍成立，会把它设置为当前 doc，覆盖新建结果。
- **修复建议**：新建、删除或任何切换当前文档的入口都先推进同一个 `openSeqRef`（或统一走一个 `claimActiveDoc` 方法）；在 `handleCreateNew` 开始时失效所有旧的读取请求；补充延迟响应下新建导图的测试。

### 12. 导图 SVG 导出未转义节点颜色，可构造属性注入

- **等级**：重要
- **文件**：`src/modules/mindmap/markdownBridge.ts`、`src/modules/mindmap/layoutEngine.ts`
- **行号**：`markdownBridge.ts:98`、`104-113`；`layoutEngine.ts:118`、`189`
- **问题原因**：`exportMindMapToSvgString` 把 `e.color`、`b.branchColor` 直接插入 SVG 属性（98、104、113 行），而颜色来自 `MindMapNode.color`（`src/types/workbench.ts:483`），只在布局时做 `node.color || ...` 回退（layoutEngine.ts 118、189 行），没有格式校验或转义。工作区文件/备份可携带任意字符串颜色，导出后若用户打开 SVG，恶意属性可能闭合引号注入事件处理或额外标签。节点文本已 escapeXml，但颜色没有。
- **修复建议**：在数据入口和导出两处都校验颜色只允许安全格式（如 `#RGB`/`#RRGGBB`/`rgb(...)` 白名单），或至少对属性值做严格 XML 属性转义；导出路径不要使用未验证的原始字符串。

### 13. 流程图导出直接修改当前真实 DOM，导出后主题变量被固化

- **等级**：重要
- **文件**：`src/modules/flowchart/flowLayout.ts`
- **行号**：`5-23`、`114`、`139`
- **问题原因**：`inlineCssVarsOnSvgClone` 名为 clone，但实际是在传入的 `el` 上执行 `el.querySelectorAll('svg *')` 并 `setAttribute` 写回解析后的颜色（5-23 行），PNG 导出（114 行）和 SVG 导出（139 行）都直接传入真实画布元素 `el`。导出后，画布中被处理过的 `fill`/`stroke`/`color` 被固化为当前主题的具体色值，切换明暗/强调色时这些图形不再跟随主题；同时还漏掉 style 属性、stop-color 等。
- **修复建议**：只操作离线克隆（如 `el.cloneNode(true)` 或导出库回调提供的 clonedNode），不要修改应用画布；颜色展开考虑 computed style 或导出前临时克隆后统一序列化。补充“导出后切换主题画布仍跟随”的回归测试。

### 14. 插件首次安装没有权限确认，敏感权限静默授予

- **等级**：重要
- **文件**：`electron/ipc/plugins.ipc.ts`
- **行号**：`29-45`、`61-121`
- **问题原因**：`confirmUpgrade` 只有在已安装同 id 插件且新增了权限时才弹窗；`previous` 不存在时直接返回 `workspace === ctx.getWorkspacePath()`（29-44 行）。文件夹、ZIP、Bundle、示例和官方目录安装都复用这一检查（68、82、92、102、117 行），因此首次安装声明了 `notes:read`、`todos:read/write` 等权限的插件不会得到显式“允许”确认。
- **修复建议**：首次安装也展示将要授予的权限清单并要求用户显式确认；“无权限”插件可以直达；安装结果需区分取消并保持旧状态不变。

### 15. `theme` 权限从未被宿主执行，权限文档与实际能力不一致

- **等级**：重要
- **文件**：`src/modules/plugins/PluginSandboxFrame.tsx`、`electron/plugins/sdkRuntime.ts`
- **行号**：`PluginSandboxFrame.tsx:89-104`、`155-260`；`sdkRuntime.ts:200-216`；`PLUGIN-DEVELOPMENT.md:42`、`54`
- **问题原因**：文档把 `theme` 列为权限并称未声明的 SDK 方法会被宿主拒绝（PLUGIN-DEVELOPMENT.md:42、54），但宿主在挂载/就绪/主题变化时无条件 `sendTheme()`（PluginSandboxFrame.tsx 89-104 行），消息桥 switch 中没有 `theme` 分支也不调用 `requirePerm('theme')`；SDK 的 `theme.get/onChange` 只是读取本地 `currentTheme`（sdkRuntime.ts 200-216 行）。因此 `theme` 权限从未生效，未声明该权限的插件仍可获得主题信息。
- **修复建议**：二选一——要么在宿主发送主题前检查 `perms.has('theme')`、移除 SDK 本地绕过并补齐测试；要么从权限模型和文档中移除 `theme` 权限，明确主题变量为所有插件默认能力。

### 16. 插件目录的 SHA-256 与 ZIP 来自同一组未认证镜像，校验不能防止镜像替换

- **等级**：重要
- **文件**：`electron/plugins/pluginCatalog.ts`
- **行号**：`63-105`、`374-396`、`444-448`、`482-499`
- **问题原因**：目录文件 `registry.json` 从第三方镜像列表获取（374-396 行），其中携带 `sha256` 与 `zipPath`；安装时 ZIP 又从同一组镜像列表下载（482-499 行），再用目录项里的 `expectedSha` 校验包体（444-448 行）。这些镜像（jsDelivr、gh-proxy 等）不是独立信任根，能控制代理/CDN 响应的主体可同时替换目录中的 SHA 与 ZIP，校验只能防传输损坏，不能防篡改；目录项 `sizeBytes` 也未参与下载校验。
- **修复建议**：将官方插件目录的哈希固定在应用内/签名清单中，或从独立信任源获取签名并验证；至少让包体与目录来自不同信任域并校验签发者；下载时同时校验声明大小。补充镜像替换目录项的负向测试。

### 17. 插件沙箱消息桥只校验来源窗口，不限制远程导航/外部连接，离线承诺缺少技术强制

- **等级**：重要
- **文件**：`src/modules/plugins/PluginSandboxFrame.tsx`、`electron/plugins/sdkRuntime.ts`
- **行号**：`PluginSandboxFrame.tsx:96-99`、`111-136`、`299`；`sdkRuntime.ts:179-185`
- **问题原因**：宿主只检查 `event.source === 当前 iframe.contentWindow`（111-112、134-136 行），不校验 event.origin，所有 `postMessage` 目标为 `'*'`（96-99、128-131 行）；iframe 只设置 `sandbox="allow-scripts allow-forms allow-downloads"`（299 行），没有 CSP 约束外部连接，也未阻止 top-level 导航。虽然沙箱无 `allow-same-origin` 时 origin 为 opaque，source 校验是主防线，但插件页若加载远程脚本或被导航到远程页面，远程内容仍持有同一 WindowProxy 并可调用声明的全部宿主方法，“100% 离线”仅靠文档建议。
- **修复建议**：在协议响应中注入严格 CSP（限制 `connect-src`/`img-src`/`media-src`/`script-src` 为本地，除非明确放行），在主进程拦截插件 iframe 的远程导航/窗口打开并提示；在文档中明确离线是可被技术限制的行为而非建议；对来源与消息类型做更严格校验。

### 18. 待办删除/清理已完成项不回退目标进度，而撤销完成会回退，两条路径语义不一致

- **等级**：重要
- **文件**：`electron/ipc/todo.ipc.ts`
- **行号**：`746-756`、`864-874`、`1164-1179`
- **问题原因**：`updateTodo` 在状态从 done 改为其他状态时会按 `goal_credited` 调用 `advanceGoal(..., -existing.goal_credited, ...)`（864-870 行）；但 `clearCompletedTodos` 直接 DELETE done（746-756 行），`todo:remove` 也直接删除待办与子任务（1164-1174 行），两者都没有回退 `todo_goals.current_value` 或写进度日志。于是同一个“已完成待办”经由撤销、清理、删除三种路径，对长期目标进度产生不同结果，可能产生凭空保留或丢失的进度。
- **修复建议**：明确产品语义并统一实现：如果清理/删除应保持目标历史进度，则在 UI 与 API 文档中明确并让撤销/改状态路径一致；如果需要回退，则在事务中调用相同的目标回退逻辑。为三条路径补一致性测试。

### 19. 待办周统计缺少上界，未来完成/创建时间会计入本周

- **等级**：重要
- **文件**：`electron/ipc/todo.ipc.ts`
- **行号**：`907-914`
- **问题原因**：`weekDone` 的过滤条件中 `dueInWeek` 同时有 `>= weekStart` 与 `<= weekEnd`（908 行），但 `compInWeek` 与 `createdInWeek` 只比较 `>= weekStart`（911-912 行），没有上界。带未来 `completed_at`/`created_at` 的数据会被算入当前周，导致仪表盘/待办统计虚高。
- **修复建议**：给 `compInWeek`、`createdInWeek` 增加 `<= weekEnd`（与 due 条件一致），并为未来时间戳补测试。

### 20. 普通打开数据库不拒绝未知/更高 schema，备份校验却严格拒绝，行为不一致

- **等级**：重要
- **文件**：`electron/db/database.ts`
- **行号**：`92-102`、`130-153`
- **问题原因**：备份校验函数检查 `MAX(version)` 必须存在于 `MIGRATIONS` 且迁移记录完整（92-102 行），但正常 `open` 调用的 `runMigrations` 只把已应用版本记到 Set 后补跑缺失迁移（130-153 行），不检查是否有比当前代码更新的未知版本或非连续迁移记录。用户用旧版应用直接打开新版数据库时不会被拒绝，可能在未知 schema 上继续读写，造成静默损坏。
- **修复建议**：正常打开也校验 `MAX(version)` 不超过当前支持版本且迁移记录连续/完整，未知版本应明确报错并拒绝写入（提示升级应用）；与备份校验共用同一校验函数。

### 21. 内置 MoeWalls 动态壁纸存在公开再分发许可风险，但资源仍随安装包发布

- **等级**：重要
- **文件**：`ASSETS-LICENSE.md`、`electron-builder.yml`
- **行号**：`ASSETS-LICENSE.md:3-5`；`electron-builder.yml:54-60`
- **问题原因**：ASSETS-LICENSE.md 3、5 行明确说明 4 个来自 MoeWalls 的动态壁纸并非统一 CC0/MIT 商用可再分发授权，并建议公开分发时改为用户导入或替换；但 `resources/media` 仍通过 `extraResources` 整体打进安装包（electron-builder.yml 54-60 行），公开 Release 会一起分发这些 `.mp4`。这是合规风险，与代码正确性无关，但会影响公开发布。
- **修复建议**：公开发布前移除内置的 4 个 MoeWalls 视频，改为用户本地导入或替换为明确授权的素材；如仅内部分发，应在构建/发布文档中标明限制。

---

## 🟢 轻微 / 💡 建议 / 📚 说明

### 22. 插件沙箱属性文档与实现不一致

- **等级**：轻微
- **文件**：`PLUGIN-DEVELOPMENT.md`、`src/modules/plugins/PluginSandboxFrame.tsx`
- **行号**：`PLUGIN-DEVELOPMENT.md:83`；`PluginSandboxFrame.tsx:299`
- **问题原因**：文档写 iframe 为 `sandbox="allow-scripts allow-forms allow-modals allow-downloads"`，实际代码只有 `allow-scripts allow-forms allow-downloads`，没有 `allow-modals`。依赖 `alert/confirm/prompt` 的插件会与文档预期不符。
- **修复建议**：以最小权限原则为准，更新文档删除 `allow-modals`；如果确实需要模态能力，再显式添加并说明安全边界。

### 23. 渲染窗口禁用 Electron sandbox，建议评估开启纵深防御

- **等级**：建议
- **文件**：`electron/main.ts`
- **行号**：`308-313`、`437-442`
- **问题原因**：主窗口与悬浮计时窗均配置了 `contextIsolation: true`、`nodeIntegration: false`，但 `sandbox: false`（308-313、437-442 行）。在 Electron 34 中关闭 Chromium sandbox 会降低渲染进程被攻破后的隔离强度，与项目文档强调的“沙箱隔离”表述存在落差；目前 preload 暴露的 `workbenchAPI` 面较大，更应 rely on sandbox。
- **修复建议**：评估 preload 与 `workbenchAPI` 对 sandbox 的兼容性，尽可能启用 `sandbox: true`；若因 sql.js/preload 限制暂不能开启，在文档和威胁模型中明确这一边界，并收紧渲染进程可加载内容。

### 24. 发布门禁要求的 e2e 与视觉复查在工具链/CI 中不存在

- **等级**：建议
- **文件**：`DESIGN-STANDARDS.md`、`package.json`、`.github/workflows/release.yml`
- **行号**：`DESIGN-STANDARDS.md:16-17`；`package.json:9-21`；`.github/workflows/release.yml:33-36`
- **问题原因**：设计规范把“打包构建、无头浏览器端到端交互测试与明暗主题/小组件视觉复查”列为提交前必须通过的发布门禁（16-17 行），但 package.json 脚本只有 typecheck/test/build/dist（9-21 行），CI 只执行 typecheck 与 vitest（33-36 行），仓库没有 e2e/视觉回归工具。现有 171 项测试均为 Vitest 单元/jsdom 组件测试，无法覆盖真实 Electron、DND、更新安装与主题视觉回归。门禁文档目前无法被验证。
- **修复建议**：要么补齐可执行的 Playwright/Electron e2e 与视觉回归脚本并接入 CI，要么调整 DESIGN-STANDARDS.md 的门禁表述并记录手工验收清单；至少为真实保存/退出、DND、更新替换链路增加可重复的集成/手工验收证据。

### 25. 其他已确认但本次未展开的低风险项（说明）

- **等级**：说明
- **文件**：`src/modules/flowchart/FlowchartView.tsx`、`src/modules/flowchart/flowLayout.ts` 等
- **行号**：`FlowchartView.tsx:130-171`、`233-257`；`flowLayout.ts:68-72`
- **问题原因**：前一次全量通读还记录了若干次要问题：流程图撤销栈只覆盖部分变更路径、自动布局的节点估算尺寸与真实渲染尺寸不一致、`renderer` 多处 IPC 调用缺少统一错误处理等。这些不改变本次“需修改”结论，但建议纳入后续改进清单。
- **修复建议**：按“数据可靠性 > 安全/权限 > 状态一致性 > 体验/可维护性”的顺序分批评审和修复；本轮只做只读审查，未改动代码。

---

## 总体评价与建议优先级

- **优点**：Electron/React/TypeScript 分层清晰；本地数据库快照与原子写、工作区 ZIP 校验/回滚、更新包域名白名单与 SHA-256 校验、插件 manifest 白名单、171 项回归测试和审查文档都体现了较强的工程意识；`npm run typecheck` 与 `npm test` 当前全部通过。
- **建议修复顺序**：
  1. **先修数据丢失**：导图/流程图保存失败与退出落盘（第 1、2 条）、数据库关闭持久化失败（第 3 条）。
  2. **再修系统级副作用与更新/恢复可靠性**：DND 退出/worker 恢复（4、5）、更新检查竞态与安装脚本（6、7、8）、工作区恢复（9）。
  3. **随后处理安全与权限**：插件首次安装确认、theme 权限、目录校验信任模型、沙箱边界（14-17），以及导图 SVG 注入与流程图画布导出副作用（12、13）、索引主键（10）。
  4. **最后处理数据一致性与工程质量**：待办统计/目标语义（18、19）、数据库版本校验（20）、资源许可（21）、文档与发布门禁（22-24）。

**最终结论：需修改。**
