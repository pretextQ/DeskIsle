import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { initDatabase, closeDatabase, getDb } from '../electron/db/database';
import { ensureWorkspaceDirs, exportWorkspaceZip, restoreWorkspaceZip } from '../electron/workspace';
import { registerTodoIpc } from '../electron/ipc/todo.ipc';
import { trackWorkspaceWrite } from '../electron/workspaceAccess';
import { clearConfigCache } from '../electron/config';
import { registerPluginsIpc } from '../electron/ipc/plugins.ipc';
import { saveNoteWithConflictCheck } from '../electron/ipc/notes.ipc';

let root = '', ws = '';
const handlers: Record<string, Function> = {};
vi.mock('electron', () => ({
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
