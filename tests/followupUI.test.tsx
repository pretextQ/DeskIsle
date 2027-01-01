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

it('[R01] 保存失败时保留草稿，允许取消退出并再次编辑', async () => {
  let prepare!: () => Promise<boolean>;
  Object.assign(window.workbenchAPI, { system: { ...api.system, onPrepareQuit: (cb: typeof prepare) => {
    prepare = cb;
    return () => {};
  } } });
  await act(async () => root.render(<NotesView />));
  await typeTitle('draft');
  save.mockRejectedValueOnce(Error('busy'));
  await act(async () => { expect(await prepare()).toBe(false); });
  expect(title().value).toBe('draft');
  await typeTitle('second draft');
  await act(async () => { expect(await prepare()).toBe(true); });
  expect(save.mock.calls.at(-1)?.[0].title).toBe('second draft');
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

it('[R04] 采用冲突中的外部版本后不会继续发出原删除请求', async () => {
  const remove = vi.fn(async () => {});
  Object.assign(window.workbenchAPI, { notes: { ...api.notes, remove } });
  save.mockResolvedValueOnce({ ...notes[0], conflict: true, diskNote: { ...notes[0], title: 'disk' } } as any);
  await act(async () => root.render(<NotesView />));
  await typeTitle('fresh');
  await titled('删除笔记');
  await click('确认删除');
  await click('采用磁盘版本');
  expect(title().value).toBe('disk');
  expect(remove).not.toHaveBeenCalled();
});

it.each(['mindmap', 'flowchart'] as const)('[R05] %s 删除失败后恢复待保存的修改', async module => {
  const saved = new Map<string, any>();
  const saveGraph = vi.fn(async item => {
    saved.set(item.id, item);
    return item;
  });
  const get = async (id: string) => saved.get(id) ?? ({
    id, title: 'Map ' + id, root: { id: 'root', text: id, children: [{ id: 'child', text: 'Branch', children: [] }] },
    theme: 'indigo', layout: 'logic',
    nodes: ['n1', 'n2'].map((id, i) => ({ id, type: 'process', position: { x: i * 200, y: 0 }, data: { label: id } })),
    edges: [{ id: 'e1', source: 'n1', target: 'n2' }],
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
  await click('Map a');
  expect(document.querySelector('input')!.value).toBe('New Title');
  if (module === 'mindmap') expect(saved.get('a').root.children[0].text).toBe('Branch');
  else {
    expect(saved.get('a').nodes).toHaveLength(2);
    expect(saved.get('a').edges).toMatchObject([{ source: 'n1', target: 'n2' }]);
  }
});

it.each(['switch', 'restore'])('[R11] %s 成功后插件刷新失败不应误报数据操作失败', async mode => {
  let live = 'workspace A';
  const reload = vi.fn().mockRejectedValueOnce(Error('plugins busy')).mockResolvedValue([]);
  const version = useDataStore.getState().version;
  Object.assign(window.workbenchAPI, {
    system: {
      ...api.system,
      getAppInfo: async () => ({ version: '1.4.0', isPortable: false, platform: 'win32', workspacePath: live }),
      chooseWorkspaceDir: async () => 'workspace B',
      updateConfig: async (patch: any) => { live = patch.workspacePath; return { ...config, ...patch }; },
      restoreBackupZip: async () => { live = 'restored'; return { ok: true, restoredFiles: 6, preBackupPath: 'recovery/archive.zip' }; },
    },
    plugins: { list: reload },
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
  if (mode === 'restore') expect(document.body.textContent).toContain('recovery/archive.zip');
  const retry = app().toasts.find(t => t.text.includes('插件刷新失败'))?.action;
  expect(retry).toBeDefined();
  await act(async () => { await retry!.onClick(); });
  expect(reload).toHaveBeenCalledTimes(2);
});

it('[R13] 笔记保存失败时不应在笔记界面启用沉浸模式', async () => {
  let external!: (value: boolean) => void;
  const closeFocusScreen = vi.fn();
  Object.assign(window.workbenchAPI, {
    system: { ...api.system, closeFocusScreen, onImmersiveChanged: (handler: typeof external) => { external = handler; } },
  });
  await app().init();
  await app().setActiveModule('notes');
  await act(async () => root.render(<NotesView />));
  save.mockRejectedValueOnce(Error('cannot save'));
  await typeTitle('draft');
  await act(async () => { external(true); });
  expect(app().activeModule).toBe('notes');
  expect(app().isImmersive).toBe(false);
  expect(app().focusScreenOpen).toBe(false);
  expect(closeFocusScreen).toHaveBeenCalledOnce();
});

it('[R13] 取消笔记冲突时不请求主进程进入全屏', async () => {
  const openFocusScreen = vi.fn();
  Object.assign(window.workbenchAPI, { system: { ...api.system, openFocusScreen } });
  await app().setActiveModule('notes');
  await act(async () => root.render(<NotesView />));
  await typeTitle('my draft');
  save.mockResolvedValueOnce({ ...notes[0], conflict: true, diskNote: notes[0] } as any);
  let pending!: Promise<void>;
  await act(async () => { pending = app().openFocusScreen(); });
  expect(document.body.textContent).toContain('检测到笔记外部变更');
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await pending;
  });
  expect(openFocusScreen).not.toHaveBeenCalled();
  expect(app()).toMatchObject({ activeModule: 'notes', isImmersive: false, focusScreenOpen: false });
  expect(title().value).toBe('my draft');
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

it('[R15] 目录恢复时保留用户期间手动选中的默认曲目', async () => {
  vi.stubGlobal('Audio', undefined);
  Object.assign(window.workbenchAPI, {
    wallpapers: { ...api.wallpapers, listSounds: async () => { throw Error('drive offline'); } },
  });
  await app().init();
  const selected = useFocusMusicStore.getState().currentTrackId;
  useFocusMusicStore.getState().selectTrack(selected, false);
  Object.assign(window.workbenchAPI, { wallpapers: api.wallpapers });
  await app().refreshMediaAssets();
  expect(useFocusMusicStore.getState().currentTrackId).toBe(selected);
});
