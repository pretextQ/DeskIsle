import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { initDatabase, closeDatabase, getDb } from '../electron/db/database';
import { ensureWorkspaceDirs, reindexWorkspace, exportWorkspaceZip, restoreWorkspaceZip } from '../electron/workspace';
import { createGoal, getGoalById, spawnDailyTodoFromGoal, updateGoal, updateTodo, registerTodoIpc } from '../electron/ipc/todo.ipc';
import { trackWorkspaceWrite } from '../electron/workspaceAccess';
import { clearConfigCache } from '../electron/config';
import { registerCheckinIpc } from '../electron/ipc/checkin.ipc';
import { registerPomodoroIpc } from '../electron/ipc/pomodoro.ipc';
import { registerPluginsIpc } from '../electron/ipc/plugins.ipc';
import { readNoteDetailFromDisk, saveNoteWithConflictCheck } from '../electron/ipc/notes.ipc';
import { markdownToMindMap, mindMapToMarkdown } from '../src/modules/mindmap/markdownBridge';
import { installPluginFromBundle } from '../electron/plugins/pluginManager';

let root = '', ws = '';
const handlers: Record<string, Function> = {};
vi.mock('node:child_process', () => ({ spawn: vi.fn(() => ({ unref: vi.fn() })) }));
vi.mock('electron', () => ({
  net: { fetch: vi.fn() },
  dialog: { showOpenDialog: vi.fn(), showMessageBox: vi.fn() },
  ipcMain: { handle: (name: string, cb: Function) => { handlers[name] = cb; }, on: () => {} },
  app: { quit: vi.fn(), getPath: (n: string) => n === 'appData' ? root : path.join(root, n) },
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

it('[R01] 保存被拒或窗口阻止卸载时不启动更新，最终退出只启动一次', async () => {
  const { app } = await import('electron');
  const { spawn } = await import('node:child_process');
  const { UpdaterService } = await import('../electron/services/updaterService');
  const prepare = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  const updater = new UpdaterService({
    isPackaged: true, getAppVersion: () => '1.4.0', onStateChanged: () => {}, prepareBeforeInstallQuit: prepare,
  });
  const file = path.join(root, 'mock.exe');
  fs.writeFileSync(file, 'test');
  Object.assign(updater, {
    installKind: 'win-setup',
    state: { ...updater.getState(), status: 'ready', release: { version: '1.5.0' }, downloadedFilePath: file },
  });
  expect((await updater.installAndRestart()).ok).toBe(false);
  expect(updater.getState().status).toBe('ready');
  expect(app.quit).not.toHaveBeenCalled();
  expect((await updater.installAndRestart()).ok).toBe(true);
  expect(app.quit).toHaveBeenCalledOnce();
  updater.cancelPendingInstall();
  updater.launchPendingInstall();
  expect(spawn).not.toHaveBeenCalled();
  expect(updater.getState().status).toBe('ready');
  expect((await updater.installAndRestart()).ok).toBe(true);
  expect(spawn).not.toHaveBeenCalled();
  updater.launchPendingInstall();
  updater.launchPendingInstall();
  expect(spawn).toHaveBeenCalledOnce();
});

it('[R02] 恢复前应保全工作区内的历史备份', async () => {
  await exportWorkspaceZip(ws, inputZip());
  fs.writeFileSync(noteFile(), 'only copy');
  const oldZip = path.join(ws, 'assets', 'saved.zip');
  await exportWorkspaceZip(ws, oldZip);
  fs.unlinkSync(noteFile());
  expect((await archive(oldZip)).file('notes/live.md')).toBeTruthy();
  const restored = await restoreWorkspaceZip(ws, inputZip());
  const pre = await archive(restored.preBackupPath!);
  const recovered = await JSZip.loadAsync(await pre.file('assets/saved.zip')!.async('nodebuffer'));
  expect(await recovered.file('notes/live.md')!.async('string')).toBe('only copy');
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
    } catch (error) {
      expect(String(error)).toContain('请稍后重试保存');
    }
    return generate.apply(this, args);
  });
  const result = await restoreWorkspaceZip(ws, inputZip());
  const pre = await archive(result.preBackupPath!);
  expect(!acknowledged || fs.existsSync(noteFile()) || Boolean(pre.file('notes/live.md'))).toBe(true);
  expect(saveNoteWithConflictCheck(notes(), { path: 'retry.md', content: 'retry' }).content).toBe('retry');
});

it('[R03] 等待已开始的异步写入，快照期间禁止待办和插件写入，完成后重新开放', async () => {
  registerTodoIpc();
  registerPluginsIpc({ getWorkspacePath: () => ws } as any);
  await exportWorkspaceZip(ws, inputZip());
  let complete!: () => void;
  const pending = new Promise<void>(resolve => { complete = resolve; });
  trackWorkspaceWrite(async () => {
    await pending;
    fs.writeFileSync(noteFile(), 'pending');
  });
  const generate = JSZip.prototype.generateAsync;
  vi.spyOn(JSZip.prototype, 'generateAsync').mockImplementationOnce(function (this: JSZip, ...args) {
    expect(this.file('notes/live.md')).toBeTruthy();
    expect(() => handlers['todo:create'](null, { title: 'test' })).toThrow(/工作区/);
    expect(() => handlers['plugins:kvSet'](null, 'app', 'key', 1)).toThrow(/工作区/);
    return generate.apply(this, args);
  });
  const restore = restoreWorkspaceZip(ws, inputZip());
  setTimeout(complete, 30);
  await restore;
  expect(handlers['todo:create'](null, { title: 'ok' }).title).toBe('ok');
});

it('[R06] 新备份缺失未建立索引的附件也应拒绝，保留当前笔记', async () => {
  fs.writeFileSync(path.join(ws, 'assets', 'paper.txt'), 'unique');
  await exportWorkspaceZip(ws, inputZip());
  const zip = await archive(inputZip());
  zip.remove('assets/paper.txt');
  fs.writeFileSync(inputZip(), await zip.generateAsync({ type: 'nodebuffer' }));
  fs.writeFileSync(noteFile(), 'keep');
  await expect(restoreWorkspaceZip(ws, inputZip())).rejects.toThrow(/清单/);
  expect(fs.readFileSync(noteFile(), 'utf8')).toBe('keep');
});

it('[R06a] 索引有笔记而 ZIP 缺少所有笔记文件时应在替换前中止', async () => {
  fs.writeFileSync(noteFile(), 'important');
  reindexWorkspace(ws);
  fs.writeFileSync(inputZip(), await backedDb().generateAsync({ type: 'nodebuffer' }));
  await expect(restoreWorkspaceZip(ws, inputZip())).rejects.toThrow();
  expect(fs.readFileSync(noteFile(), 'utf8')).toBe('important');
});

it('[R06] 旧备份中的导图索引也要对应实际文件', async () => {
  const file = path.join(ws, 'mindmaps', 'demo.mindmap.json');
  fs.writeFileSync(file, JSON.stringify({ id: 'demo', title: 'Map', root: { text: 'A', children: [] } }));
  expect(reindexWorkspace(ws).diagrams).toBe(1);
  fs.writeFileSync(inputZip(), await backedDb().generateAsync({ type: 'nodebuffer' }));
  await expect(restoreWorkspaceZip(ws, inputZip())).rejects.toThrow(/缺少索引/);
  expect(fs.existsSync(file)).toBe(true);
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
  expect(copy).toMatchObject({ metadataWarning: expect.stringContaining('自定义字段') });
  expect(() => saveNoteWithConflictCheck(notes(), { ...payload, forceOverwrite: true })).toThrow(/YAML/);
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
  handlers['checkin:checkIn'](null, { mood: 'happy' });
  expect(handlers['pomodoro:getStats']()).toMatchObject({ todayMinutes: 91, totalMinutes: 91 });
  expect(read()).toBe(91);
  handlers['pomodoro:deleteSession'](null, session.id);
  expect(read()).toBe(90);
});

it('[R08] 历史基数与跨会话累计取整互不干扰', () => {
  registerCheckinIpc();
  registerTodoIpc();
  registerPomodoroIpc();
  const todo = handlers['todo:create'](null, { title: '阅读', actual_minutes: 17, actual_pomodoros: 1 });
  handlers['checkin:checkIn'](null, { mood: 'good' });
  getDb().run('UPDATE checkins SET focus_minutes=17', [], true);
  const now = new Date().toISOString();
  const record = () => handlers['pomodoro:recordSession'](null, {
    todo_id: todo.id, mode: 'stopwatch', duration_seconds: 31, started_at: now, ended_at: now, completed: true,
  });
  const check = (minutes: number) => {
    expect(handlers['todo:list'](null)[0]).toMatchObject({ actual_minutes: minutes, actual_pomodoros: 1 });
    expect(handlers['checkin:getSummary']().todayRecord.focus_minutes).toBe(minutes);
    expect(handlers['pomodoro:getStats']().todayMinutes).toBe(minutes);
  };
  const a = record(), b = record();
  check(18);
  handlers['pomodoro:deleteSession'](null, a.id);
  check(18);
  handlers['pomodoro:deleteSession'](null, b.id);
  check(17);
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

it('[R09] 换算多个待办时累计取整，撤回后保留手动进度', () => {
  const db = getDb();
  const goal = createGoal(db, { title: 'Tasks', step: 1, daily_target: 1, current_value: 1, target_value: 6 });
  const first = spawnDailyTodoFromGoal(db, goal.id);
  const second = spawnDailyTodoFromGoal(db, goal.id);
  for (const todo of [first, second]) updateTodo(db, todo.id, { status: 'done' });
  expect(updateGoal(db, goal.id, { progress_mode: 'percent' })).toMatchObject({
    current_value: 50, step: 17, daily_target: 17, today_delta: 33,
  });
  for (const todo of [first, second]) {
    expect(updateTodo(db, todo.id, { status: 'todo' }).goal_increment).toBe(17);
  }
  expect(getGoalById(db, goal.id)).toMatchObject({ current_value: 17, today_delta: 0 });
});

it('[R10] 撤销待办时只扣除已删除的会话', () => {
  const { todo, session } = createSession(90, 3);
  const token = handlers['todo:remove'](null, todo.id);
  handlers['pomodoro:deleteSession'](null, session.id);
  expect(handlers['todo:restore'](null, token)).toMatchObject({ actual_minutes: 90, actual_pomodoros: 3 });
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

it('[R12] 示例插件替换同 ID 的低权限版本也要确认', async () => {
  const { dialog } = await import('electron');
  registerPluginsIpc({ getWorkspacePath: () => ws } as any);
  const manifest = { id: 'daily-micro-habits', name: 'Demo', description: '', version: '1.0.0', entry: 'index.html', permissions: [] };
  expect(installPluginFromBundle(ws, { manifest, files: { 'index.html': 'old' } }).ok).toBe(true);
  vi.mocked(dialog.showMessageBox).mockResolvedValue({ response: 0, checkboxChecked: false });
  expect(await handlers['plugins:installExample'](null, manifest.id)).toMatchObject({ error: '已取消插件更新' });
  expect(handlers['plugins:list']()[0].manifest.permissions).toEqual([]);
});

it.each(['Zip', 'Bundle'])('[R12] %s 新增权限确认前保持旧版，允许后才替换', async kind => {
  const { dialog } = await import('electron');
  registerPluginsIpc({ getWorkspacePath: () => ws } as any);
  const manifest = { id: 'demo-update', name: 'Demo', description: '', version: '1.0.0', entry: 'index.html', permissions: [] };
  const files = { 'index.html': 'demo' };
  expect(installPluginFromBundle(ws, { manifest, files }).ok).toBe(true);
  const next = { manifest: { ...manifest, version: '2.0.0', permissions: ['theme'] }, files };
  const zip = new JSZip().file('manifest.json', JSON.stringify(next.manifest)).file('index.html', 'demo');
  fs.writeFileSync(inputZip(), await zip.generateAsync({ type: 'nodebuffer' }));
  vi.mocked(dialog.showOpenDialog).mockResolvedValue({ canceled: false, filePaths: [inputZip()] });
  vi.mocked(dialog.showMessageBox)
    .mockResolvedValueOnce({ response: 0, checkboxChecked: false })
    .mockResolvedValueOnce({ response: 1, checkboxChecked: false });
  const install = () => handlers['plugins:installFrom' + kind](null, next);
  expect(await install()).toMatchObject({ error: '已取消插件更新' });
  expect(handlers['plugins:list']()[0].manifest.version).toBe('1.0.0');
  expect((await install()).plugin.manifest.permissions).toEqual(['theme']);
  await install();
  expect(dialog.showMessageBox).toHaveBeenCalledTimes(2);
});

it('[R16] 导图文本包含完成标记时，来回转换保留完整文字', () => {
  const tree = markdownToMindMap('# One\n## Two\n- Three\n  - Four\n');
  tree.children[0].children[0].children[0].text = '[x] Done';
  const copy = markdownToMindMap(mindMapToMarkdown(tree));
  expect(copy.children[0].children[0].children[0].text).toBe('[x] Done');
});

it.each(['[ ] task', '[X] Done', '\\[x] text', '\\\\[X] text'])('[R16] 保留字面前缀 %s，仍支持真实任务列表', text => {
  const tree = markdownToMindMap('# One\n## Two\n- [x] Three\n');
  const item = tree.children[0].children[0];
  expect(item.text).toBe('Three');
  item.text = text;
  expect(markdownToMindMap(mindMapToMarkdown(tree)).children[0].children[0].text).toBe(text);
});

it('[R17] 保留旧版可读的数字标签前导零', () => {
  fs.writeFileSync(noteFile(), '---\ntitle: A Book\ntags: [001, 010, 2025]\n---\nhello');
  const before = readNoteDetailFromDisk(notes(), 'live.md');
  const after = saveNoteWithConflictCheck(notes(), { path: 'live.md', content: 'edit', tags: before.tags });
  expect(after.tags).toEqual(['001', '010', '2025']);
  expect(fs.readFileSync(noteFile(), 'utf8')).toContain('tags: [001, 010, 2025]');
  const changed = saveNoteWithConflictCheck(notes(), { path: 'live.md', content: 'new', tags: ['001', '02'] });
  expect(changed.tags).toEqual(['001', '02']);
});
