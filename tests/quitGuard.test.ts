import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { confirmRendererSaved } from '../electron/services/quitGuard';

it('[R01] 退出检查只接受主帧对当前请求的回复', async () => {
  const ipc = new EventEmitter();
  const mainFrame = {};
  const send = vi.fn();
  const web = Object.assign(new EventEmitter(), { ipc, mainFrame, send });
  const request = () => confirmRendererSaved(web as any);
  const pending = request();
  const id = send.mock.calls[0][1];
  ipc.emit('app:quit-result', { senderFrame: {} }, id, true);
  ipc.emit('app:quit-result', { senderFrame: mainFrame }, id, false);
  expect(await pending).toBe(false);
  const next = request();
  ipc.emit('app:quit-result', { senderFrame: mainFrame }, id, false);
  ipc.emit('app:quit-result', { senderFrame: mainFrame }, send.mock.calls[1][1], true);
  expect(await next).toBe(true);
  expect(ipc.listenerCount('app:quit-result')).toBe(0);
  expect(web.listenerCount('destroyed')).toBe(0);
});

it('[R01] 超时后取消退出并释放监听器', async () => {
  vi.useFakeTimers();
  try {
    const ipc = new EventEmitter();
    const web = Object.assign(new EventEmitter(), { ipc, mainFrame: {}, send: vi.fn() });
    const pending = confirmRendererSaved(web as any);
    await vi.advanceTimersByTimeAsync(15000);
    expect(await pending).toBe(false);
    expect(ipc.listenerCount('app:quit-result')).toBe(0);
    expect(web.listenerCount('destroyed')).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
