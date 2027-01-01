import { ipcMain } from 'electron';
import { trackWorkspaceWrite } from '../workspaceAccess';

export function handleWorkspaceWrite(channel: string, handler: Parameters<typeof ipcMain.handle>[1]): void {
  ipcMain.handle(channel, (event, ...args) => trackWorkspaceWrite(() => handler(event, ...args)));
}
