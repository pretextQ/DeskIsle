import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { initDatabase, closeDatabase, getDb } from '../electron/db/database';
import {
  ensureWorkspaceDirs,
  reindexWorkspace,
  exportWorkspaceZip,
  restoreWorkspaceZip,
} from '../electron/workspace';
import {
  createGoal,
  getGoalById,
  spawnDailyTodoFromGoal,
  updateTodo,
  registerTodoIpc,
} from '../electron/ipc/todo.ipc';
import { registerSystemIpc } from '../electron/ipc/system.ipc';
import { loadConfig, clearConfigCache, saveConfig, getDefaultConfig } from '../electron/config';
import { registerCheckinIpc } from '../electron/ipc/checkin.ipc';
import { registerPomodoroIpc } from '../electron/ipc/pomodoro.ipc';
import { registerPluginsIpc } from '../electron/ipc/plugins.ipc';
import { registerDiagramsIpc } from '../electron/ipc/diagrams.ipc';
import { registerNotesIpc, readNoteDetailFromDisk, saveNoteWithConflictCheck } from '../electron/ipc/notes.ipc';
import { markdownToMindMap, mindMapToMarkdown } from '../src/modules/mindmap/markdownBridge';
import { installPluginFromBundle } from '../electron/plugins/pluginManager';

let root = '',
  ws = '',
  mockConfigDir = '';
const handlers: Record<string, Function> = {};
vi.mock('electron', () => ({
  net: { fetch: vi.fn() },
  dialog: { showMessageBox: vi.fn() },
  ipcMain: {
    handle: (name: string, cb: Function) => {
      handlers[name] = cb;
    },
    on: () => {},
  },
  app: {
    getPath: (n: string) =>
      n === 'userData' ? mockConfigDir : n === 'appData' ? root : path.join(root, n),
  },
}));
beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'deskisle-test-'));
  mockConfigDir = path.join(root, 'DeskIsle');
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
  fs.rmSync(root, { recursive: true, force: true });
});
const managed = ['.workbench', 'notes', 'mindmaps', 'flowcharts', 'assets', 'plugins', 'wallpapers', 'sounds'];

it.each(managed.flatMap(name => [[name, 'backup'], [name, 'install']]))(
  '[01] rolls back every completed move when %s fails during %s', async (name, step) => {
    const zipFile = path.join(root, 'ws.zip');
    await exportWorkspaceZip(ws, zipFile);
    for (const dir of managed) fs.writeFileSync(path.join(ws, dir, 'marker.txt'), dir);
    getDb().run("INSERT INTO todos(title,created_at,updated_at) VALUES ('keep','today','today')", [], true);
    const snapshot = () => fs.readdirSync(ws, { recursive: true, encoding: 'utf8' }).sort().map(file => {
      const full = path.join(ws, file);
      return [file, fs.statSync(full).isDirectory() ? null : fs.readFileSync(full).toString('base64')];
    });
    const before = snapshot();
    const rename = fs.renameSync;
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (path.basename(String(from)) === name && (step === 'backup'
        ? String(to).includes('restore-tmp-rollback') : String(from).includes('restore-tmp-stage'))) {
        throw new Error('test locked');
      }
      rename(from, to);
    });
    await expect(restoreWorkspaceZip(ws, zipFile)).rejects.toThrow(/test locked.*恢复前备份/);
    expect(snapshot()).toEqual(before);
    expect(getDb().get('SELECT title FROM todos')).toEqual({ title: 'keep' });
  }
);

it('[05] ZIP without DB should not silently reset tasks', async () => {
  const z = new JSZip();
  z.file('notes/hello.md', 'hi');
  const zipFile = path.join(root, 'notes.zip');
  fs.writeFileSync(zipFile, await z.generateAsync({ type: 'nodebuffer' }));
  getDb().run(
    "INSERT INTO todos(title,created_at,updated_at) VALUES ('do', 'today','today')",
    [],
    true,
  );
  await expect(restoreWorkspaceZip(ws, zipFile)).rejects.toThrow('数据库');
  z.file('.workbench/workbench.sqlite', 'invalid');
  fs.writeFileSync(zipFile, await z.generateAsync({ type: 'nodebuffer' }));
  await expect(restoreWorkspaceZip(ws, zipFile)).rejects.toThrow();
  expect(getDb().all('select * from todos').length).toBe(1);
});
it('[04] failed switch should keep DB and config consistent', async () => {
  const target = path.join(root, 'alternative');
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, 'notes'), 'file');
  saveConfig({ ...getDefaultConfig(), workspacePath: ws });
  let current = ws;
  registerSystemIpc({
    getWorkspacePath: () => current,
    setWorkspacePath: (p: string) => {
      current = p;
    },
  } as any);
  await expect(handlers['system:updateConfig'](null, { workspacePath: target })).rejects.toThrow();
  clearConfigCache();
  expect(current).toBe(ws);
  expect.soft(loadConfig().workspacePath).toBe(ws);
  expect(getDb().getFilePath()).toBe(path.join(current, '.workbench', 'workbench.sqlite'));
});
it('[06] today is earlier after changing local time, records should still be there', () => {
  registerCheckinIpc();
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date(2026, 11, 31, 0, 3));
    handlers['checkin:checkIn'](null, { mood: 'good', note: 'journal' });
    vi.setSystemTime(new Date(2026, 11, 30, 23, 59));
    expect(handlers['checkin:getSummary'](null).totalDays).toBe(0);
    expect(handlers['checkin:getRecords'](null)).toHaveLength(0);
    vi.setSystemTime(new Date(2026, 11, 31, 0, 5));
    expect(handlers['checkin:getRecords'](null)[0].note).toBe('journal');
  } finally {
    vi.useRealTimers();
  }
});
it('[07] saving notes preserves custom metadata', () => {
  const base = path.join(ws, 'notes');
  registerNotesIpc(() => ws);
  const extra = 'author: Student # comment\naliases: [one, two]\ncustom:\n  title: Nested\n  lines: |\n    first\n    second';
  fs.writeFileSync(
    path.join(base, 'a.md'),
    '---\ntitle: Doc A\n' + extra + '\n---\nHi',
  );
  const a = readNoteDetailFromDisk(base, 'a.md');
  expect(a.title).toBe('Doc A');
  expect(a.frontmatter.author).toBe('Student');
  saveNoteWithConflictCheck(base, { path: 'a.md', content: 'edited', baseHash: a.contentHash });
  expect(readNoteDetailFromDisk(base, 'a.md').frontmatter.author).toBe('Student');
  expect(fs.readFileSync(path.join(base, 'a.md'), 'utf8')).toContain(extra);
  handlers['notes:rename'](null, 'a.md', 'renamed');
  expect(fs.readFileSync(path.join(base, 'renamed.md'), 'utf8')).toContain(extra);
});

it('[08] keeps the original DeskSill workspace separate until manually selected', () => {
  const previous = path.join(root, 'DeskSill');
  fs.mkdirSync(previous);
  fs.writeFileSync(path.join(previous, 'config.json'), JSON.stringify({ workspacePath: ws }));
  expect(loadConfig().workspacePath).not.toBe(ws);
  expect(JSON.parse(fs.readFileSync(path.join(previous, 'config.json'), 'utf8')).workspacePath).toBe(ws);
});

it('[09] portable app uses data from its new directory after move', () => {
  const first = path.join(root, 'drive1');
  const next = path.join(root, 'drive2');
  vi.stubEnv('PORTABLE_EXECUTABLE_DIR', first);
  expect(loadConfig().workspacePath).toBe(path.join(first, 'WorkbenchData'));
  fs.renameSync(first, next);
  vi.stubEnv('PORTABLE_EXECUTABLE_DIR', next);
  clearConfigCache();
  expect(loadConfig().workspacePath).toBe(path.join(next, 'WorkbenchData'));
  saveConfig({ ...loadConfig(), workspacePath: ws });
  fs.renameSync(next, first);
  vi.stubEnv('PORTABLE_EXECUTABLE_DIR', first);
  clearConfigCache();
  expect(loadConfig().workspacePath).toBe(ws);
  vi.stubEnv('PORTABLE_EXECUTABLE_DIR', '');
  expect(loadConfig().workspacePath).toBe(path.join(root, 'documents', 'DeskIsle'));
});
it('[10a] backup does not silently include unrelated files', async () => {
  fs.writeFileSync(path.join(ws, 'unrelated.txt'), 'Other file');
  const dest = path.join(ws, 'archive.zip');
  await exportWorkspaceZip(ws, dest);
  fs.copyFileSync(dest, path.join(ws, 'notes', 'earlier.zip'));
  const attachment = new JSZip().file('example.txt', '.workbench/workbench.sqlite');
  fs.writeFileSync(path.join(ws, 'notes', 'attachment.zip'), await attachment.generateAsync({ type: 'nodebuffer' }));
  await exportWorkspaceZip(ws, dest);
  const z = await JSZip.loadAsync(fs.readFileSync(dest));
  expect(z.file('unrelated.txt')).toBeNull();
  expect(z.file('archive.zip')).toBeNull();
  expect(z.file('notes/earlier.zip')).toBeNull();
  expect(z.file('notes/attachment.zip')).not.toBeNull();
});
it('[10b] workspace backup contains empty note folders', async () => {
  fs.mkdirSync(path.join(ws, 'notes', 'study'));
  const dest = path.join(root, 'backup.zip');
  await exportWorkspaceZip(ws, dest);
  await restoreWorkspaceZip(ws, dest);
  expect(fs.existsSync(path.join(ws, 'notes', 'study'))).toBe(true);
});

it('[11] goal progress is reversible after hitting the cap', () => {
  const db = getDb();
  const g = createGoal(db, { title: 'Plan', target_value: 100, current_value: 98, step: 10 });
  const t = spawnDailyTodoFromGoal(db, g.id);
  updateTodo(db, t.id, { status: 'done' });
  expect(getGoalById(db, g.id).current_value).toBe(100);
  updateTodo(db, t.id, { status: 'todo' });
  expect(getGoalById(db, g.id).current_value).toBe(98);
  const other = createGoal(db, { title: 'Other', target_value: 50, current_value: 49 });
  updateTodo(db, t.id, { status: 'done' });
  updateTodo(db, t.id, { goal_increment: 5 });
  expect(getGoalById(db, g.id).current_value).toBe(100);
  updateTodo(db, t.id, { goal_id: other.id });
  expect(getGoalById(db, g.id).current_value).toBe(98);
  expect(getGoalById(db, other.id).current_value).toBe(50);
  updateTodo(db, t.id, { status: 'todo' });
  expect(getGoalById(db, other.id).current_value).toBe(49);
  expect(db.get('SELECT SUM(delta) AS net FROM todo_goal_logs')).toEqual({ net: 0 });
});
it('[12] undo deleted todo retains link to session', () => {
  registerTodoIpc();
  registerPomodoroIpc();
  const item = handlers['todo:create'](null, { title: 'read', subtasks: ['one'] });
  const now = new Date().toISOString();
  const session = handlers['pomodoro:recordSession'](null, {
    todo_id: item.id,
    mode: 'focus',
    duration_seconds: 1500,
    started_at: now,
    ended_at: now,
    completed: true,
  });
  const token = handlers['todo:remove'](null, item.id);
  const restored = handlers['todo:restore'](null, token);
  expect(restored.id).toBe(item.id);
  expect(restored.created_at).toBe(item.created_at);
  expect(restored.subtasks).toEqual(item.subtasks);
  expect(() => handlers['todo:restore'](null, token)).toThrow('过期');
  handlers['pomodoro:deleteSession'](null, session.id);
  expect(handlers['todo:list'](null)[0].actual_minutes).toBe(0);
});
it('[14] corrects legacy rounded totals only when original sessions exist', async () => {
  const db = getDb();
  db.exec(`
    INSERT INTO todos (id, title, actual_minutes, created_at, updated_at)
    VALUES (1, 'short', 2, 'today', 'today'), (2, 'imported', 17, 'today', 'today');
    INSERT INTO checkins (date, focus_minutes, created_at) VALUES ('today', 2, 'today');
    INSERT INTO pomodoro_sessions (todo_id, duration_seconds, started_at, ended_at, date)
    VALUES (1, 31, 'today', 'today', 'today'), (1, 31, 'today', 'today', 'today');
    ALTER TABLE todos DROP COLUMN goal_credited;
    DELETE FROM schema_migrations WHERE version = 6;
  `);
  closeDatabase();
  const reopened = await initDatabase(ws);
  expect(reopened.all('SELECT actual_minutes FROM todos ORDER BY id')).toEqual([
    { actual_minutes: 1 }, { actual_minutes: 17 },
  ]);
  expect(reopened.get('SELECT focus_minutes FROM checkins')).toEqual({ focus_minutes: 1 });
});

it('[14] focus totals agree', () => {
  registerCheckinIpc();
  registerPomodoroIpc();
  handlers['checkin:checkIn'](null, { mood: 'good', note: '' });
  const now = new Date().toISOString();
  registerTodoIpc();
  const todo = handlers['todo:create'](null, { title: 'read' });
  const record = () => handlers['pomodoro:recordSession'](null, {
    todo_id: todo.id, mode: 'stopwatch', duration_seconds: 31,
    started_at: now, ended_at: now, completed: true,
  });
  const check = (minutes: number) => {
    expect(handlers['pomodoro:getStats']().todayMinutes).toBe(minutes);
    expect(handlers['checkin:getSummary']().todayRecord.focus_minutes).toBe(minutes);
    expect(handlers['todo:list'](null)[0].actual_minutes).toBe(minutes);
  };
  const first = record();
  const second = record();
  check(1);
  handlers['pomodoro:deleteSession'](null, first.id);
  check(1);
  handlers['pomodoro:deleteSession'](null, second.id);
  check(0);
});

it('[15] markdown preserves depth', () => {
  const md = '# One\n\n## Two\n- Three\n  - Four\n  - Five\n- Six\n\n## Seven\n- Eight\n  - Nine\n';
  expect(mindMapToMarkdown(markdownToMindMap(md))).toBe(md);
  expect(mindMapToMarkdown(markdownToMindMap(mindMapToMarkdown(markdownToMindMap(md))))).toBe(md);
});

it('[17] failed diagram deletion must not report success', () => {
  registerDiagramsIpc(() => ws);
  handlers['diagrams:saveMindMap'](null, {
    id: 'abc',
    title: 'X',
    root: { text: 'hi', children: [] },
  });
  const target = path.join(ws, 'mindmaps', 'abc.mindmap.json');
  const unlink = fs.unlinkSync;
  vi.spyOn(fs, 'unlinkSync').mockImplementation((f) => {
    if (f === target) throw Error('test lock');
    unlink(f);
  });
  expect(() => handlers['diagrams:remove'](null, 'mindmap', 'abc')).toThrow('test lock');
  expect(handlers['diagrams:list'](null)).toHaveLength(1);
  reindexWorkspace(ws);
  expect(handlers['diagrams:list'](null)).toHaveLength(1);
});

it('[16] update keeps plugin disabled', async () => {
  registerPluginsIpc({ getWorkspacePath: () => ws } as any);
  const id = 'daily-micro-habits';
  installPluginFromBundle(ws, {
    manifest: { id, version: '1.0.0', name: 'Old', entry: 'index.html' },
    files: { 'index.html': 'hi' },
  } as any);
  handlers['plugins:setEnabled'](null, id, false);
  expect(loadConfig().disabledPlugins).toContain(id);
  const { dialog } = await import('electron');
  const item = (await handlers['plugins:fetchCatalog']()).plugins.find((p: { id: string }) => p.id === id);
  vi.mocked(dialog.showMessageBox).mockResolvedValueOnce({ response: 0, checkboxChecked: false });
  const canceled = await handlers['plugins:installFromCatalog'](null, item);
  expect(canceled.error).toContain('取消');
  expect(handlers['plugins:list']()[0].manifest.version).toBe('1.0.0');
  vi.mocked(dialog.showMessageBox).mockResolvedValueOnce({ response: 1, checkboxChecked: false });
  const res = await handlers['plugins:installFromCatalog'](null, item);
  expect(res.plugin?.manifest.version).toBeDefined();
  expect(loadConfig().disabledPlugins).toContain(id);
});
it.each(['mirror', 'direct', 'auto'] as const)('[18/S2] checks metadata directly and retains preferences (%s)', async (source) => {
  vi.stubEnv('DESKISLE_REPOSITORY', 'example/DeskIsle');
  vi.stubEnv('PORTABLE_EXECUTABLE_FILE', '');
  vi.resetModules();
  const { net } = await import('electron');
  const { UpdaterService } = await import('../electron/services/updaterService');
  const cfg = await import('../electron/config');
  cfg.updateConfig({ updates: { ...cfg.loadConfig().updates, downloadSource: source } });
  const updater = new UpdaterService({
    getAppVersion: () => '1.4.0',
    isPackaged: false,
    onStateChanged: () => {},
    prepareBeforeInstallQuit: async () => {},
  });
  const fetch = vi.mocked(net.fetch);
  const resp = Response.json({
    tag_name: 'v1.4.0',
    assets: [
      {
        name: 'DeskIsle-1.4.0-win-x64.zip',
        browser_download_url:
          'https://github.com/example/DeskIsle/releases/download/v1.4.0/DeskIsle-1.4.0-win-x64.zip',
      },
      {
        name: 'SHA256SUMS.txt',
        browser_download_url:
          'https://github.com/example/DeskIsle/releases/download/v1.4.0/SHA256SUMS.txt',
      },
    ],
  });
  fetch
    .mockResolvedValueOnce(resp)
    .mockResolvedValueOnce(new Response('a'.repeat(64) + '  DeskIsle-1.4.0-win-x64.zip'));
  const pending = updater.checkForUpdates({ manual: true });
  cfg.updateConfig({
    updates: { ...cfg.loadConfig().updates, autoCheck: false, downloadSource: 'direct' },
  });
  const result = await pending;
  expect(result.status).toBe('up-to-date');
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    'https://api.github.com/repos/example/DeskIsle/releases/latest',
    'https://github.com/example/DeskIsle/releases/download/v1.4.0/SHA256SUMS.txt',
  ]);
  cfg.clearConfigCache();
  expect.soft(cfg.loadConfig().updates.autoCheck).toBe(false);
  expect(cfg.loadConfig().updates.downloadSource).toBe('direct');
  cfg.updateConfig({ updates: { ...cfg.loadConfig().updates, downloadSource: source } });
  fetch.mockClear().mockRejectedValue(new Error('offline'));
  expect((await updater.checkForUpdates({ manual: true })).status).toBe('error');
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    'https://api.github.com/repos/example/DeskIsle/releases/latest',
    'https://github.com/example/DeskIsle/releases/latest/download/latest.json',
  ]);
});
