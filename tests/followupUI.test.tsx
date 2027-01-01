// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { NotesView } from '../src/modules/notes/NotesView';
import { useAppStore } from '../src/store/useAppStore';
import { usePomodoroStore } from '../src/store/usePomodoroStore';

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
const typeTitle = (value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title(), value);
  title().dispatchEvent(new Event('input', { bubbles: true }));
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
