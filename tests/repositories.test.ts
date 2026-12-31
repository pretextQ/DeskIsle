import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('DeskIsle repository configuration', () => {
  it('keeps offline builds local and lists the bundled plugins', async () => {
    vi.stubEnv('DESKISLE_REPOSITORY', '');
    vi.stubEnv('DESKISLE_PLUGIN_REPOSITORY', '');
    vi.stubEnv('DESKISLE_PLUGIN_CATALOG_DIR', '');
    const { GITHUB_API_LATEST_URL, GITHUB_RELEASES_PAGE_URL } = await import('../electron/services/updaterUtils');
    expect(GITHUB_API_LATEST_URL).toBe('');
    expect(GITHUB_RELEASES_PAGE_URL).toBe('');
    const { fetchOfficialPluginCatalog } = await import('../electron/plugins/pluginCatalog');
    const fetcher = vi.fn();
    const result = await fetchOfficialPluginCatalog({ fetcher });
    expect(fetcher).not.toHaveBeenCalled();
    expect(result.repoUrl).toBe('');
    expect(result.plugins.map((plugin) => plugin.id)).toEqual([
      'ebbinghaus-flashcards', 'daily-micro-habits',
    ]);
  });

  it('builds release and plugin URLs from independent repositories', async () => {
    vi.stubEnv('DESKISLE_REPOSITORY', 'example/DeskIsle');
    vi.stubEnv('DESKISLE_PLUGIN_REPOSITORY', 'example/DeskIsle-Plugins');
    const { GITHUB_LATEST_JSON_URL } = await import('../electron/services/updaterUtils');
    expect(GITHUB_LATEST_JSON_URL).toBe('https://github.com/example/DeskIsle/releases/latest/download/latest.json');
    const { buildCatalogMirrorUrls } = await import('../electron/plugins/pluginCatalog');
    expect(buildCatalogMirrorUrls('registry.json').at(-1)?.url).toBe(
      'https://raw.githubusercontent.com/example/DeskIsle-Plugins/main/registry.json'
    );
    expect(buildCatalogMirrorUrls('registry.json', 'registry', '../invalid')).toEqual([]);
  });
});
