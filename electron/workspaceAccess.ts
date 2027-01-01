// Synchronous mutations complete within a single main-process turn. Imports and
// plugin installations can outlive it, so finish those before taking a snapshot.
const pending = new Set<Promise<unknown>>();
let replacing = false;

export function assertWorkspaceWritable(): void {
  if (replacing) throw new Error('正在切换或恢复工作区，请稍后重试保存');
}

export function workspaceIsBusy(): boolean {
  return replacing || pending.size > 0;
}

export function trackWorkspaceWrite<T>(write: () => T): T {
  assertWorkspaceWritable();
  const result = write();
  if (result instanceof Promise) {
    pending.add(result);
    const done = () => pending.delete(result);
    void result.then(done, done);
  }
  return result;
}

export async function lockWorkspace(): Promise<() => void> {
  assertWorkspaceWritable();
  replacing = true;
  await Promise.allSettled([...pending]);
  return () => { replacing = false; };
}
