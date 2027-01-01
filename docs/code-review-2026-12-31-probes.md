# DeskIsle 修复后复审用例

本附录对应 [2026-12-31 复审报告](./code-review-2026-12-31-followup.md)，在 Windows x64、Node.js 22.14 上对 `3de2be4` 进行了验证。**这 21 个用例针对已知异常，复审时均未通过。** 项目原有的 130 个测试已通过。附录中的代码不会随 `npm test` 自动执行。

| 验证方式 | 复审编号 | 复现范围 |
| --- | --- | --- |
| [Electron 退出顺序](#quit) | R01 | 另行观察，未计入 21 个用例 |
| [核心用例](#core) | R02、R03、R06a–c、R07、R08a–b、R09、R10、R12、R16、R17 | 13 个用例，使用临时文件、SQL.js 和模拟 IPC |
| [组件用例](#ui) | R04、R05、R11、R13、R14、R15 | 8 个用例，使用 jsdom、React、Tiptap 和模拟 IPC。R05 分导图与流程图，R11 分切换与恢复 |

## 当前版本的回归测试（2027-01-01）

本页保留复审时的原始代码。当前版本已纳入这些场景并扩展到 41 项，详见[修复清单和验证范围](./code-review-2026-12-31-followup.md#fix-verification)。直接运行仓库内的测试即可，无需复制下方代码或覆盖测试文件。

```powershell
node node_modules/vitest/vitest.mjs run --no-cache tests/quitGuard.test.ts tests/followupCore.test.ts tests/followupUI.test.tsx
```

## 在原始复审版本上复现（3de2be4）

在独立的项目副本中按锁文件安装依赖。将本页的两个 TypeScript 代码块分别保存到标题指定的路径，保留组件用例首行的 jsdom 环境声明。在项目根目录运行以下命令。

```powershell
node node_modules/vitest/vitest.mjs run --no-cache --reporter=verbose tests/followupCore.test.ts tests/followupUI.test.tsx
```

只检查一组时，可在命令末尾加 `-t R04` 等筛选条件。修复时应对照报告检查数据和界面最终状态，不能仅凭出现任意错误就认定保护生效。以下断言采用了复审时建议的处理方式。

- R02 假定旧备份留在原处或纳入恢复前副本。若改为转存到工作区外，应验证用户能定位并打开转存文件。
- R06a 假定发现索引与文件不一致时中止。若增加缺失项预览与确认步骤，应验证用户取消后现场保持不变。
- R12 检查本地升级时的权限确认。R17 检查数字标签的字面值。若产品采用不同约定，需要相应调整断言。

<a id="quit"></a>

## R01　退出与保存顺序

本项分两步验证，详细观察见 [R01](./code-review-2026-12-31-followup.md#r01)。

1. 在隔离的 Electron 窗口中保留待保存草稿，使用与项目一致的 `before-quit` 和 `beforeunload` 处理逻辑。记录关闭数据库、发起保存、阻止窗口卸载和窗口关闭的顺序。模拟勿扰清理，不修改系统音量。
2. 用临时工作区打开笔记，在关库后调用保存函数，比较磁盘正文、索引与返回值。修复后从托盘退出，在有冲突时取消，检查待办查询、编辑和重新保存是否仍可用。再确认无冲突时能完成保存并正常退出。

<a id="core"></a>

## 核心用例 · `tests/followupCore.test.ts`

```ts
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { initDatabase, closeDatabase, getDb } from '../electron/db/database';
import { ensureWorkspaceDirs, reindexWorkspace, exportWorkspaceZip, restoreWorkspaceZip } from '../electron/workspace';
import { createGoal, getGoalById, spawnDailyTodoFromGoal, updateGoal, updateTodo, registerTodoIpc } from '../electron/ipc/todo.ipc';
import { clearConfigCache } from '../electron/config';
import { registerCheckinIpc } from '../electron/ipc/checkin.ipc';
import { registerPomodoroIpc } from '../electron/ipc/pomodoro.ipc';
import { registerPluginsIpc } from '../electron/ipc/plugins.ipc';
import { readNoteDetailFromDisk, saveNoteWithConflictCheck } from '../electron/ipc/notes.ipc';
import { markdownToMindMap, mindMapToMarkdown } from '../src/modules/mindmap/markdownBridge';
import { installPluginFromBundle } from '../electron/plugins/pluginManager';

let root = '', ws = '';
const handlers: Record<string, Function> = {};
vi.mock('electron', () => ({
  net: { fetch: vi.fn() },
  dialog: { showOpenDialog: vi.fn(), showMessageBox: vi.fn() },
  ipcMain: { handle: (name: string, cb: Function) => { handlers[name] = cb; }, on: () => {} },
  app: { getPath: (n: string) => n === 'appData' ? root : path.join(root, n) },
}));

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'deskisle-retake-'));
  ws = path.join(root, 'live');
  ensureWorkspaceDirs(ws);
  await initDatabase(ws);
  vi.stubEnv('PORTABLE_EXECUTABLE_DIR', '');
  vi.stubEnv('DESKISLE_PLUGIN_CATALOG_DIR', '');
  vi.clearAllMocks();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  closeDatabase();
  clearConfigCache();
  if (root && path.dirname(root) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('deskisle-retake-')) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

const notes = () => path.join(ws, 'notes');
const noteFile = () => path.join(notes(), 'live.md');
const inputZip = () => path.join(root, 'input.zip');
const archive = (file: string) => JSZip.loadAsync(fs.readFileSync(file));
const backedDb = () => new JSZip().file('.workbench/workbench.sqlite', fs.readFileSync(getDb().getFilePath()!));

it('[R02] 恢复前应保全工作区内的历史备份', async () => {
  await exportWorkspaceZip(ws, inputZip());
  fs.writeFileSync(noteFile(), 'only copy');
  const oldZip = path.join(ws, 'assets', 'saved.zip');
  await exportWorkspaceZip(ws, oldZip);
  fs.unlinkSync(noteFile());
  expect((await archive(oldZip)).file('notes/live.md')).toBeTruthy();
  const restored = await restoreWorkspaceZip(ws, inputZip());
  const pre = await archive(restored.preBackupPath!);
  expect(fs.existsSync(oldZip) || Boolean(pre.file('assets/saved.zip'))).toBe(true);
});

it('[R03] 开始压缩后确认保存的笔记应可找回，或者保存明确失败', async () => {
  await exportWorkspaceZip(ws, inputZip());
  const generate = JSZip.prototype.generateAsync;
  let acknowledged = false;
  vi.spyOn(JSZip.prototype, 'generateAsync').mockImplementationOnce(async function (this: JSZip, ...args) {
    await new Promise(resolve => setImmediate(resolve));
    try {
      const saved = saveNoteWithConflictCheck(notes(), { path: 'live.md', content: 'fresh' });
      acknowledged = !saved.conflict;
    } catch {
      // 允许以明确的写入错误阻止变更。
    }
    return generate.apply(this, args);
  });
  const result = await restoreWorkspaceZip(ws, inputZip());
  const pre = await archive(result.preBackupPath!);
  expect(!acknowledged || fs.existsSync(noteFile()) || Boolean(pre.file('notes/live.md'))).toBe(true);
});

it('[R06a] 索引有笔记而 ZIP 缺少所有笔记文件时应在替换前中止', async () => {
  fs.writeFileSync(noteFile(), 'important');
  reindexWorkspace(ws);
  fs.writeFileSync(inputZip(), await backedDb().generateAsync({ type: 'nodebuffer' }));
  await expect(restoreWorkspaceZip(ws, inputZip())).rejects.toThrow();
  expect(fs.readFileSync(noteFile(), 'utf8')).toBe('important');
});

it('[R06b] 不应恢复校验不一致的正文', async () => {
  const zip = backedDb().file('notes/doc.md', 'Hello from snapshot');
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'STORE' });
  const offset = buf.indexOf('Hello from snapshot');
  expect(offset).toBeGreaterThan(0);
  buf[offset] = 'J'.charCodeAt(0);
  fs.writeFileSync(inputZip(), buf);
  await expect(JSZip.loadAsync(buf, { checkCRC32: true })).rejects.toThrow(/CRC32/);
  await expect(restoreWorkspaceZip(ws, inputZip())).rejects.toThrow();
});

it('[R06c] 同版本数据库缺少待办必需列时应中止恢复', async () => {
  const db = getDb();
  db.exec('ALTER TABLE todos DROP COLUMN description');
  await exportWorkspaceZip(ws, inputZip());
  db.exec("ALTER TABLE todos ADD COLUMN description TEXT NOT NULL DEFAULT ''");
  await expect(restoreWorkspaceZip(ws, inputZip())).rejects.toThrow();
});

it('[R07] 外部 YAML 损坏时仍能独立保留冲突副本', () => {
  fs.writeFileSync(noteFile(), 'old');
  const base = readNoteDetailFromDisk(notes(), 'live.md');
  const broken = '---\ntitle: [broken\n---\nnew';
  fs.writeFileSync(noteFile(), broken);
  const payload = { path: 'live.md', content: 'draft', baseHash: base.contentHash };
  expect(saveNoteWithConflictCheck(notes(), payload).conflict).toBe(true);
  const copy = saveNoteWithConflictCheck(notes(), { ...payload, saveAsConflictCopy: true });
  expect(copy.content).toBe('draft');
  expect(fs.readFileSync(noteFile(), 'utf8')).toBe(broken);
});

function createSession(minutes = 0, poms = 0) {
  registerTodoIpc();
  registerPomodoroIpc();
  const todo = handlers['todo:create'](null, { title: 'study', actual_minutes: minutes, actual_pomodoros: poms });
  const now = new Date().toISOString();
  const session = handlers['pomodoro:recordSession'](null, {
    todo_id: todo.id, mode: 'focus', duration_seconds: 1500, started_at: now, ended_at: now, completed: true,
  });
  return { todo, session };
}

it('[R08a] 无原始会话的待办应保留以前累计的时长和次数', () => {
  const { todo, session } = createSession(90, 3);
  expect(todo).toMatchObject({ actual_minutes: 90, actual_pomodoros: 3 });
  expect.soft(handlers['todo:list'](null)[0]).toMatchObject({ actual_minutes: 115, actual_pomodoros: 4 });
  handlers['pomodoro:deleteSession'](null, session.id);
  expect(handlers['todo:list'](null)[0]).toMatchObject({ actual_minutes: 90, actual_pomodoros: 3 });
});

it('[R08b] 无原始会话的签到不应被一次短计时覆盖', () => {
  registerCheckinIpc();
  registerPomodoroIpc();
  handlers['checkin:checkIn'](null, { mood: 'good' });
  const now = new Date().toISOString();
  getDb().run('UPDATE checkins SET focus_minutes=90', [], true);
  const read = () => handlers['checkin:getSummary']().todayRecord.focus_minutes;
  expect(read()).toBe(90);
  const session = handlers['pomodoro:recordSession'](null, {
    todo_id: null, mode: 'stopwatch', duration_seconds: 60, started_at: now, ended_at: now, completed: true,
  });
  expect.soft(read()).toBe(91);
  handlers['pomodoro:deleteSession'](null, session.id);
  expect(read()).toBe(90);
});

it('[R09] 计数计划改成百分比后撤回待办仍保留原比例', () => {
  const db = getDb();
  const goal = createGoal(db, { title: 'Items', step: 20, current_value: 20, target_value: 200 });
  const t = spawnDailyTodoFromGoal(db, goal.id);
  updateTodo(db, t.id, { status: 'done' });
  expect(updateGoal(db, goal.id, { progress_mode: 'percent' }).current_value).toBe(20);
  updateTodo(db, t.id, { status: 'todo' });
  expect(getGoalById(db, goal.id).current_value).toBe(10);
});

it('[R10] 撤销删除不应恢复期间已删除的专注时长', () => {
  const { todo, session } = createSession();
  const token = handlers['todo:remove'](null, todo.id);
  handlers['pomodoro:deleteSession'](null, session.id);
  expect(getDb().all('SELECT * FROM pomodoro_sessions')).toHaveLength(0);
  const restored = handlers['todo:restore'](null, token);
  expect(restored).toMatchObject({ actual_minutes: 0, actual_pomodoros: 0 });
});

it('[R12] 本地文件夹更新新增权限时也应允许用户取消', async () => {
  const { dialog } = await import('electron');
  registerPluginsIpc({ getWorkspacePath: () => ws } as any);
  const manifest = { id: 'sample-abc', name: 'Demo', version: '1.0.0', entry: 'index.html', permissions: [] };
  expect(installPluginFromBundle(ws, { manifest, files: { 'index.html': 'local test' } } as any).ok).toBe(true);
  const folder = path.join(root, 'example');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'manifest.json'), JSON.stringify({ ...manifest, version: '2.0.0', permissions: ['theme'] }));
  fs.writeFileSync(path.join(folder, 'index.html'), 'local test');
  vi.mocked(dialog.showOpenDialog).mockResolvedValue({ canceled: false, filePaths: [folder] });
  vi.mocked(dialog.showMessageBox).mockResolvedValue({ response: 0, checkboxChecked: false });
  await handlers['plugins:installFromFolder']();
  expect.soft(dialog.showMessageBox).toHaveBeenCalledTimes(1);
  expect(handlers['plugins:list']()[0].manifest.version).toBe('1.0.0');
});

it('[R16] 导图文本包含完成标记时，来回转换保留完整文字', () => {
  const tree = markdownToMindMap('# One\n## Two\n- Three\n  - Four\n');
  tree.children[0].children[0].children[0].text = '[x] Done';
  const copy = markdownToMindMap(mindMapToMarkdown(tree));
  expect(copy.children[0].children[0].children[0].text).toBe('[x] Done');
});

it('[R17] 保留旧版可读的数字标签前导零', () => {
  fs.writeFileSync(noteFile(), '---\ntitle: A Book\ntags: [001, 010, 2025]\n---\nhello');
  const before = readNoteDetailFromDisk(notes(), 'live.md');
  const after = saveNoteWithConflictCheck(notes(), { path: 'live.md', content: 'edit', tags: before.tags });
  expect(after.tags).toEqual(['001', '010', '2025']);
});
```

<a id="ui"></a>

## 组件用例 · `tests/followupUI.test.tsx`

```tsx
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { SettingsView } from '../src/modules/settings/SettingsView';
import { useDataStore } from '../src/store/useDataStore';
import { NotesView } from '../src/modules/notes/NotesView';
import { MindMapView } from '../src/modules/mindmap/MindMapView';
import { FlowchartView } from '../src/modules/flowchart/FlowchartView';
import { useAppStore } from '../src/store/useAppStore';
import { usePomodoroStore } from '../src/store/usePomodoroStore';
import { useFocusMusicStore } from '../src/store/useFocusMusicStore';

const timer = usePomodoroStore.getState;
const app = useAppStore.getState;
const notes = ['A', 'B'].map(id => ({
  path: id + '.md', title: 'Doc' + id, tags: [], folder: '', content: 'Content of ' + id,
  contentHash: 'hash' + id, links: [], pinned: false, excerpt: '', word_count: 3,
}));
const save = vi.fn(async (p: { path: string; title: string }) => ({ ...notes.find(n => n.path === p.path)!, ...p }));
const recordSession = vi.fn();
const setDnd = vi.fn(async (enabled: boolean) => {
  await new Promise(resolve => setTimeout(resolve, 10));
  return { enabled, supported: true, mutedApps: [] };
});
const config = {
  workspacePath: 'workspace A', theme: 'light', accentColor: 'sky', pomodoro: timer().settings,
  focusScreen: { musicTrackId: 'custom:mine.mp3', dndAutoOnFocus: true, autoEnterOnFocus: false },
  updates: { autoCheck: false, downloadSource: 'auto' },
};
const api = {
  notes: {
    list: async () => notes, get: async (path: string) => notes.find(n => n.path === path),
    listFolders: async () => [], getBacklinks: async () => [], save,
  },
  diagrams: { list: async () => [] },
  system: {
    syncPomodoroState: vi.fn(), setDndEnabled: setDnd, updateWindowTheme: vi.fn(),
    onFocusScreenClosed: vi.fn(), getConfig: async () => config,
    updateConfig: async (patch: Partial<typeof config>) => ({ ...config, ...patch }),
    isFloatingTimerOpen: async () => false, isFocusScreenOpen: async () => false,
  },
  plugins: { list: async () => [] },
  wallpapers: { list: async () => [], listSounds: async () => [{ id: 'custom:mine.mp3', name: 'Mine', filename: 'mine.mp3' }] },
  pomodoro: { recordSession },
};

let root: Root;
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(window, { workbenchAPI: { ...api }, matchMedia: () => ({ matches: false, addEventListener() {} }) });
  Object.assign(Range.prototype, { getClientRects: () => [], getBoundingClientRect: () => new DOMRect() });
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.clearAllMocks();
  useAppStore.setState(useAppStore.getInitialState(), true);
  usePomodoroStore.setState(usePomodoroStore.getInitialState(), true);
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  await app().init();
});
afterEach(async () => {
  await act(async () => root.unmount());
  timer().reset();
  vi.unstubAllGlobals();
});

const title = () => document.querySelector<HTMLInputElement>('input[placeholder^="输入笔记标题"]')!;
const editor = () => document.querySelector('.ProseMirror')!;
const click = (text: string) => act(async () => {
  Array.from(document.querySelectorAll('button')).find(e => e.textContent?.includes(text))!.click();
});
const typeTitle = (value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title(), value);
  title().dispatchEvent(new Event('input', { bubbles: true }));
});
const titled = (key: string) => act(async () => {
  document.querySelector<HTMLButtonElement>('button[title="' + key + '"]')!.click();
});

it('[R04] 删除失败后保留已经保存的新正文，后续编辑不能写回旧正文', async () => {
  let disk = { ...notes[0] };
  save.mockImplementation(async p => {
    disk = { ...disk, ...p, contentHash: 'new-' + p.title };
    return disk;
  });
  Object.assign(window.workbenchAPI, {
    notes: { ...api.notes, remove: async () => { throw Error('locked'); } },
  });
  await act(async () => root.render(<NotesView />));
  const el = editor();
  await act(async () => {
    el.innerHTML = '<p>new text</p>';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 20));
  });
  await titled('删除笔记');
  await click('确认删除');
  expect(disk.content.trim()).toBe('new text');
  expect.soft(editor().textContent).toBe('new text');
  await typeTitle('edited title');
  await click('DocB');
  expect(disk.content.trim()).toBe('new text');
});

it.each(['mindmap', 'flowchart'] as const)('[R05] %s 删除失败后恢复待保存的修改', async module => {
  const saveGraph = vi.fn(async item => item);
  const get = async (id: string) => ({
    id, title: 'Map ' + id, root: { id: 'root', text: id, children: [] },
    theme: 'indigo', layout: 'logic', nodes: [], edges: [],
  });
  Object.assign(window.workbenchAPI, { diagrams: {
    list: async () => ['a', 'b'].map(id => ({ id, title: 'Map ' + id, item_count: 1 })),
    getMindMap: get, getFlowchart: get, saveMindMap: saveGraph, saveFlowchart: saveGraph,
    remove: async () => { throw Error('file busy'); },
  } });
  await act(async () => root.render(module === 'mindmap' ? <MindMapView /> : <FlowchartView />));
  await act(async () => {
    const input = document.querySelector('input')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'New Title');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(document.querySelector('input')!.value).toBe('New Title');
  await titled(module === 'mindmap' ? '删除导图' : '删除流程图');
  await click('确认删除');
  await act(async () => { await new Promise(r => setTimeout(r, 650)); });
  expect(document.querySelector('input')!.value).toBe('New Title');
  await click('Map b');
  expect(document.querySelector('input')!.value).toBe('Map b');
  expect(saveGraph).toHaveBeenCalledWith(expect.objectContaining({ id: 'a', title: 'New Title' }));
});

it.each(['switch', 'restore'])('[R11] %s 成功后插件刷新失败不应误报数据操作失败', async mode => {
  let live = 'workspace A';
  const version = useDataStore.getState().version;
  Object.assign(window.workbenchAPI, {
    system: {
      ...api.system,
      getAppInfo: async () => ({ version: '1.4.0', isPortable: false, platform: 'win32', workspacePath: live }),
      chooseWorkspaceDir: async () => 'workspace B',
      updateConfig: async (patch: any) => { live = patch.workspacePath; return { ...config, ...patch }; },
      restoreBackupZip: async () => { live = 'restored'; return { ok: true, restoredFiles: 6 }; },
    },
    plugins: { list: async () => { throw Error('plugins busy'); } },
  });
  await act(async () => root.render(<SettingsView />));
  if (mode === 'switch') await click('更换数据目录');
  else {
    await click('从 ZIP 恢复');
    await click('选择备份 ZIP 并恢复');
  }
  expect(live).not.toBe('workspace A');
  expect.soft(app().toasts.map(t => t.text).join()).not.toMatch(/切换目录失败|恢复备份失败/);
  expect(useDataStore.getState().version).toBeGreaterThan(version);
});

it('[R13] 笔记保存失败时不应在笔记界面启用沉浸模式', async () => {
  let external!: (value: boolean) => void;
  Object.assign(window.workbenchAPI, {
    system: { ...api.system, onImmersiveChanged: (handler: typeof external) => { external = handler; } },
  });
  await app().init();
  await app().setActiveModule('notes');
  await act(async () => root.render(<NotesView />));
  save.mockRejectedValueOnce(Error('cannot save'));
  await typeTitle('draft');
  await act(async () => { external(true); });
  expect(app().activeModule).toBe('notes');
  expect(app().isImmersive).toBe(false);
});

it('[R14] 初始化响应滞后时也要保留手动勿扰', async () => {
  let complete!: (value: unknown[]) => void;
  const pending = new Promise<unknown[]>(resolve => { complete = resolve; });
  Object.assign(window.workbenchAPI, {
    system: { ...api.system, getDndStatus: async () => ({ enabled: false, supported: true, mutedApps: [] }) },
    wallpapers: { ...api.wallpapers, list: () => pending },
  });
  await app().init();
  await app().setDndEnabled(true);
  complete([]);
  await new Promise(resolve => setTimeout(resolve, 5));
  expect.soft(app().dndStatus.enabled).toBe(true);
  timer().start();
  timer().reset();
  await new Promise(resolve => setTimeout(resolve, 100));
  expect(setDnd).not.toHaveBeenCalledWith(false);
});

it('[R15] 声音目录短暂不可读后恢复之前选择的曲目', async () => {
  Object.assign(window.workbenchAPI, {
    wallpapers: { ...api.wallpapers, listSounds: async () => { throw Error('drive offline'); } },
  });
  await app().init();
  Object.assign(window.workbenchAPI, { wallpapers: api.wallpapers });
  await app().refreshMediaAssets();
  expect(app().customSounds).toHaveLength(1);
  expect(useFocusMusicStore.getState().currentTrackId).toBe(config.focusScreen.musicTrackId);
});
```
