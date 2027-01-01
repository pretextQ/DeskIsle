import { handleWorkspaceWrite } from './workspaceWrite';
import { dialog, ipcMain, shell } from 'electron';
import { loadConfig, updateConfig } from '../config';
import {
  getPluginsRoot,
  installExamplePlugin,
  installPluginFromBundle,
  installPluginFromFolder,
  installPluginFromZip,
  listInstalledPlugins,
  pluginKvDelete,
  pluginKvGet,
  pluginKvList,
  pluginKvSet,
  uninstallPlugin,
  validateManifest,
} from '../plugins/pluginManager';
import {
  type CatalogInstallRequest,
  fetchOfficialPluginCatalog,
  installOfficialCatalogPlugin,
} from '../plugins/pluginCatalog';
import { BUILTIN_EXAMPLE_PLUGINS } from '../plugins/builtinExamples';
import type { PluginBundlePayload, PluginManifest } from '../../src/types/workbench';
import type { SystemIpcContext } from './system.ipc';
import { resolveSafeSubPath } from '../workspace';

export function registerPluginsIpc(ctx: SystemIpcContext): void {
  async function confirmUpgrade(workspace: string, item: Pick<PluginManifest, 'id' | 'version' | 'permissions'>) {
    const previous = listInstalledPlugins(workspace, []).find(p => p.manifest.id === item.id);
    const added = previous ? item.permissions.filter(p => !previous.manifest.permissions.includes(p)) : [];
    if (previous && added.length) {
      const { response } = await dialog.showMessageBox({
        type: 'question',
        title: '确认插件新增权限',
        message: `「${previous.manifest.name}」更新至 ${item.version} 将新增权限`,
        detail: added.join('、'),
        buttons: ['取消', '允许并更新'],
        cancelId: 0,
        defaultId: 0,
      });
      if (response !== 1) return false;
    }
    return workspace === ctx.getWorkspacePath();
  }

  ipcMain.handle('plugins:list', () => {
    const cfg = loadConfig();
    return listInstalledPlugins(ctx.getWorkspacePath(), cfg.disabledPlugins);
  });

  handleWorkspaceWrite('plugins:setEnabled', (_e, id: string, enabled: boolean) => {
    const cfg = loadConfig();
    const set = new Set(cfg.disabledPlugins);
    if (enabled) set.delete(id);
    else set.add(id);
    const nextCfg = updateConfig({ disabledPlugins: Array.from(set) });
    return listInstalledPlugins(ctx.getWorkspacePath(), nextCfg.disabledPlugins);
  });

  handleWorkspaceWrite('plugins:installFromFolder', async () => {
    const res = await dialog.showOpenDialog({
      title: '选择插件文件夹（需包含 manifest.json）',
      properties: ['openDirectory'],
    });
    if (res.canceled || !res.filePaths.length) return { canceled: true };
    const workspace = ctx.getWorkspacePath();
    const installed = await installPluginFromFolder(workspace, res.filePaths[0], item => confirmUpgrade(workspace, item));
    if (!installed.ok) return { error: installed.error };
    return { plugin: installed.plugin };
  });

  handleWorkspaceWrite('plugins:installFromZip', async () => {
    const res = await dialog.showOpenDialog({
      title: '选择插件 ZIP 压缩包',
      properties: ['openFile'],
      filters: [{ name: 'ZIP 插件包', extensions: ['zip'] }],
    });
    if (res.canceled || !res.filePaths.length) return { canceled: true };
    const workspace = ctx.getWorkspacePath();
    const installed = await installPluginFromZip(workspace, res.filePaths[0], {
      confirmUpgrade: item => confirmUpgrade(workspace, item),
    });
    if (!installed.ok) return { error: installed.error };
    return { plugin: installed.plugin };
  });

  handleWorkspaceWrite('plugins:installFromBundle', async (_e, bundle: PluginBundlePayload) => {
    const workspace = ctx.getWorkspacePath();
    const valid = validateManifest(bundle?.manifest);
    if (!valid.ok) return { error: valid.error };
    if (!(await confirmUpgrade(workspace, valid.manifest))) return { error: '已取消插件更新' };
    const installed = installPluginFromBundle(workspace, bundle);
    if (!installed.ok) return { error: installed.error };
    return { plugin: installed.plugin };
  });

  handleWorkspaceWrite('plugins:installExample', async (_e, exampleId: string) => {
    const workspace = ctx.getWorkspacePath();
    const example = BUILTIN_EXAMPLE_PLUGINS.find(p => p.manifest.id === exampleId);
    if (!example) return { error: '未找到示例插件' };
    if (!(await confirmUpgrade(workspace, example.manifest))) return { error: '已取消插件更新' };
    const installed = installExamplePlugin(workspace, exampleId);
    if (!installed.ok) return { error: installed.error };
    return { plugin: installed.plugin };
  });

  ipcMain.handle('plugins:fetchCatalog', async () => {
    return fetchOfficialPluginCatalog();
  });

  handleWorkspaceWrite(
    'plugins:installFromCatalog',
    async (_e, item: CatalogInstallRequest) => {
      const workspace = ctx.getWorkspacePath();
      if (!Array.isArray(item.permissions)) return { error: '请刷新插件目录后重试' };
      if (!(await confirmUpgrade(workspace, item))) return { error: '已取消插件更新' };
      const installed = await installOfficialCatalogPlugin(workspace, item);
      if (!installed.ok) return { error: installed.error };
      return { plugin: installed.plugin, sourceLabel: installed.sourceLabel };
    }
  );

  handleWorkspaceWrite(
    'plugins:uninstall',
    (_e, pluginId: string, options?: { purgeData?: boolean }) => {
      uninstallPlugin(ctx.getWorkspacePath(), pluginId, options);
      const cfg = loadConfig();
      const dashId = `plugin:${pluginId}`;
      const hasDisabled = cfg.disabledPlugins.includes(pluginId);
      const hasDashCard = cfg.dashboard.cards.some((c) => c.id === dashId);
      if (hasDisabled || hasDashCard) {
        updateConfig({
          disabledPlugins: hasDisabled
            ? cfg.disabledPlugins.filter((id) => id !== pluginId)
            : cfg.disabledPlugins,
          dashboard: hasDashCard
            ? {
                ...cfg.dashboard,
                cards: cfg.dashboard.cards.filter((c) => c.id !== dashId),
              }
            : cfg.dashboard,
        });
      }
    }
  );

  ipcMain.handle('plugins:openFolder', async (_e, pluginId?: string) => {
    const root = getPluginsRoot(ctx.getWorkspacePath());
    if (pluginId) {
      try {
        const target = resolveSafeSubPath(root, pluginId);
        await shell.openPath(target);
        return;
      } catch {
        // fallback to root
      }
    }
    await shell.openPath(root);
  });

  ipcMain.handle('plugins:kvGet', (_e, pluginId: string, key: string) =>
    pluginKvGet(pluginId, key)
  );
  handleWorkspaceWrite('plugins:kvSet', (_e, pluginId: string, key: string, value: unknown) =>
    pluginKvSet(pluginId, key, value)
  );
  handleWorkspaceWrite('plugins:kvDelete', (_e, pluginId: string, key: string) =>
    pluginKvDelete(pluginId, key)
  );
  ipcMain.handle('plugins:kvList', (_e, pluginId: string) => pluginKvList(pluginId));
}
