// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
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
const undoRedo = async () => {
  for (const shiftKey of [false, true]) {
    await act(async () => {
      editor().dispatchEvent(new KeyboardEvent('keydown', {
        key: 'z', code: 'KeyZ', keyCode: 90, ctrlKey: true, shiftKey, bubbles: true, cancelable: true,
      }));
    });
  }
};

it('[02/03] isolates editor history, retains conflicts and resumes navigation after resolution', async () => {
  await act(async () => root.render(<NotesView />));
  await undoRedo();
  expect(editor().textContent).toBe('Content of A');
  await click('DocB');
  await undoRedo();
  expect(editor().textContent).toBe('Content of B');
  expect(save).not.toHaveBeenCalled();
  await typeTitle('new draft');
  save.mockImplementationOnce(async () => ({ ...notes[1], conflict: true, diskNote: notes[1] }));
  await click('DocA');
  expect(title().value).toBe('new draft');
  expect(document.body.textContent).toContain('检测到笔记外部变更');
  await click('采用磁盘版本');
  await undoRedo();
  expect(title().value).toBe('DocA');
  expect(editor().textContent).toBe('Content of A');
  expect(save).toHaveBeenCalledTimes(1);
});

it('[03] waits for a failed in-flight save and retries without dropping newer edits', async () => {
  await act(async () => root.render(<NotesView />));
  let reject!: (reason: Error) => void;
  save.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
  await typeTitle('first');
  await click('DocB');
  await typeTitle('latest');
  await act(async () => { app().setActiveModule('settings'); });
  expect(app().activeModule).not.toBe('settings');
  await act(async () => reject(new Error('locked')));
  expect(app().activeModule).not.toBe('settings');
  expect(title().value).toBe('latest');
  await click('DocB');
  expect(save.mock.calls.at(-1)?.[0]).toMatchObject({ path: 'A.md', title: 'latest' });
  expect(title().value).toBe('DocB');
});

it.each(['mindmap', 'flowchart'] as const)('[19] honors target for %s in either response order', async module => {
  for (const listFirst of [true, false]) {
    const calls: string[] = [];
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    const get = async (id: string) => {
      calls.push(id);
      if (listFirst) await wait;
      return { id, title: 'Map ' + id, root: { id: 'root', text: id, children: [] },
        theme: 'indigo', layout: 'logic', nodes: [], edges: [] };
    };
    Object.assign(window.workbenchAPI, { diagrams: {
      list: async () => {
        if (!listFirst) await wait;
        return ['a', 'b'].map(id => ({ id, title: 'Map ' + id, item_count: 1 }));
      },
      getMindMap: get, getFlowchart: get,
    } });
    app().navigateTo({ module, diagramId: 'b' });
    await act(async () => root.render(module === 'mindmap' ? <MindMapView /> : <FlowchartView />));
    await act(async () => release());
    expect(calls).toEqual(['b']);
    expect(document.querySelector('input')?.value).toBe('Map b');
    await act(async () => root.render(null));
  }
});

it('[13/21] rejects idle saves, blocks switches mid-session and prevents starts during a switch', async () => {
  timer().setMode('stopwatch');
  await timer().finishEarlyAndSave();
  expect(recordSession).not.toHaveBeenCalled();
  timer().start();
  expect(timer().beginWorkspaceChange()).toBe(false);
  timer().pause();
  expect(timer().beginWorkspaceChange()).toBe(false);
  timer().reset();
  expect(timer().beginWorkspaceChange()).toBe(true);
  timer().start();
  expect(timer().status).toBe('idle');
  timer().endWorkspaceChange();
  await vi.waitFor(() => expect(setDnd).toHaveBeenLastCalledWith(false));
  await vi.waitFor(() => expect(app().dndStatus.enabled).toBe(false));
});

it('[20] releases delayed and active auto-DND, preserving manual DND', async () => {
  timer().start();
  timer().reset();
  await vi.waitFor(() => expect(setDnd.mock.calls.map(c => c[0])).toEqual([true, false]));
  await vi.waitFor(() => expect(app().dndStatus.enabled).toBe(false));
  timer().start();
  await vi.waitFor(() => expect(app().dndStatus.enabled).toBe(true));
  timer().setMode('stopwatch');
  await vi.waitFor(() => expect(app().dndStatus.enabled).toBe(false));
  await app().setDndEnabled(true);
  timer().start();
  timer().reset();
  await Promise.resolve();
  expect(app().dndStatus.enabled).toBe(true);
  expect(app().dndAutoActivated).toBe(false);
});

it('[22] waits for the local sound list before resolving the saved track', async () => {
  const current = () => useFocusMusicStore.getState().currentTrackId;
  expect(current()).toBe('custom:mine.mp3');
  await app().refreshMediaAssets();
  expect(current()).toBe('custom:mine.mp3');
  vi.stubGlobal('Audio', undefined);
  Object.assign(window.workbenchAPI, { wallpapers: { list: async () => [], listSounds: async () => [] } });
  await app().refreshMediaAssets();
  expect(current()).toBe(useFocusMusicStore.getInitialState().currentTrackId);
});
