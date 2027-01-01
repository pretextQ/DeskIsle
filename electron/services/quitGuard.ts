import type { WebContents } from 'electron';

let requestId = 0;

// Only the main frame can approve its own request. A missing reply cancels quit.
export function confirmRendererSaved(contents: WebContents): Promise<boolean> {
  const id = ++requestId;
  return new Promise((resolve) => {
    const ipc = contents.ipc;
    const finish = (allowed: boolean) => {
      clearTimeout(timeout);
      ipc.removeListener('app:quit-result', onReply);
      contents.removeListener('destroyed', onDestroyed);
      resolve(allowed);
    };
    const onDestroyed = () => finish(false);
    const onReply = (event: Electron.IpcMainEvent, token: number, allowed: boolean) => {
      if (token === id && event.senderFrame === contents.mainFrame) finish(allowed === true);
    };
    const timeout = setTimeout(() => finish(false), 15_000);
    ipc.on('app:quit-result', onReply);
    contents.once('destroyed', onDestroyed);
    try {
      contents.send('app:prepare-quit', id);
    } catch {
      finish(false);
    }
  });
}
