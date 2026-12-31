import { describe, expect, it } from 'vitest';
import { sanitizeUpdateSettings } from '../electron/config';
import {
  buildCandidateDownloadUrls,
  compareVersions,
  detectInstallKind,
  parseGithubReleasePayload,
  parseLatestJsonPayload,
  parseSha256Sums,
  resolvePortableTargetFilename,
  selectAssetForInstallKind,
  shouldRunAutoCheck,
} from '../electron/services/updaterUtils';

describe('updaterUtils', () => {
  it('compares semantic versions accurately including multi-digit and prereleases', () => {
    expect(compareVersions('1.3.0', '1.2.0')).toBe(1);
    expect(compareVersions('v1.10.0', '1.2.0')).toBe(1);
    expect(compareVersions('1.2.0', '1.2.0')).toBe(0);
    expect(compareVersions('v1.2.0', '1.2.1')).toBe(-1);
    expect(compareVersions('1.3.0', '1.3.0-beta.1')).toBe(1);
    expect(compareVersions('1.3.0-beta.2', '1.3.0-beta.1')).toBe(1);
    expect(compareVersions('2.0.0', '1.99.99')).toBe(1);
  });

  it('enforces auto-check cooldown accurately', () => {
    const now = Date.parse('2026-12-28T12:00:00.000Z');
    const sixHours = 6 * 60 * 60 * 1000;
    expect(shouldRunAutoCheck(null, now, sixHours)).toBe(true);
    expect(shouldRunAutoCheck('invalid-date', now, sixHours)).toBe(true);
    expect(shouldRunAutoCheck('2026-12-28T10:00:00.000Z', now, sixHours)).toBe(false);
    expect(shouldRunAutoCheck('2026-12-28T06:00:00.000Z', now, sixHours)).toBe(true);
    expect(shouldRunAutoCheck('2026-12-27T00:00:00.000Z', now, sixHours)).toBe(true);
  });

  it('detects install kind for Windows packaging modes', () => {
    expect(
      detectInstallKind({
        platform: 'win32',
        arch: 'x64',
        portableExecutableFile: 'D:\\Tools\\DeskIsle-1.3.0-portable.exe',
        execPath: 'C:\\Temp\\app\\DeskIsle.exe',
        fileExists: () => false,
      })
    ).toBe('win-portable');

    expect(
      detectInstallKind({
        platform: 'win32',
        arch: 'x64',
        execPath: 'C:\\Users\\demo\\AppData\\Local\\Programs\\DeskIsle\\DeskIsle.exe',
        fileExists: (p) => p.endsWith('Uninstall DeskIsle.exe'),
      })
    ).toBe('win-setup');

    expect(
      detectInstallKind({
        platform: 'win32',
        arch: 'x64',
        execPath: 'D:\\Apps\\DeskIsle\\DeskIsle.exe',
        fileExists: () => false,
      })
    ).toBe('win-zip');

    expect(
      detectInstallKind({
        platform: 'linux',
        arch: 'x64',
        execPath: '/usr/bin/deskisle',
        fileExists: () => false,
      })
    ).toBe('unsupported');
  });

  it('parses SHA256SUMS.txt and selects assets properly', () => {
    const hashA = 'a'.repeat(64);
    const hashB = 'b'.repeat(64);
    const sums = parseSha256Sums(`${hashA}  DeskIsle-1.3.0-portable.exe\n${hashB} *./DeskIsle-1.3.0-win-x64.zip`);
    expect(sums.get('DeskIsle-1.3.0-portable.exe')).toBe(hashA);
    expect(sums.get('DeskIsle-1.3.0-win-x64.zip')).toBe(hashB);

    const assets = [
      { name: 'DeskIsle-1.3.0-portable.exe', size: 100, downloadUrl: 'https://github.com/example/DeskIsle/releases/download/v1.3.0/DeskIsle-1.3.0-portable.exe' },
      { name: 'DeskIsle-1.3.0-Setup.exe', size: 120, downloadUrl: 'https://github.com/example/DeskIsle/releases/download/v1.3.0/DeskIsle-1.3.0-Setup.exe' },
      { name: 'DeskIsle-1.3.0-win-x64.zip', size: 110, downloadUrl: 'https://github.com/example/DeskIsle/releases/download/v1.3.0/DeskIsle-1.3.0-win-x64.zip' },
    ];

    expect(selectAssetForInstallKind(assets, 'win-portable')?.name).toBe('DeskIsle-1.3.0-portable.exe');
    expect(selectAssetForInstallKind(assets, 'win-setup')?.name).toBe('DeskIsle-1.3.0-Setup.exe');
    expect(selectAssetForInstallKind(assets, 'win-zip')?.name).toBe('DeskIsle-1.3.0-win-x64.zip');
    expect(selectAssetForInstallKind(assets, 'unsupported')).toBeNull();
  });

  it('parses GitHub release API and latest.json payloads safely', () => {
    const ghPayload = {
      tag_name: 'v1.3.0',
      html_url: 'https://github.com/example/DeskIsle/releases/tag/v1.3.0',
      published_at: '2026-12-28T08:00:00Z',
      body: '## Highlights\n- Auto updater',
      assets: [
        {
          name: 'DeskIsle-1.3.0-portable.exe',
          size: 200_000_000,
          browser_download_url:
            'https://github.com/example/DeskIsle/releases/download/v1.3.0/DeskIsle-1.3.0-portable.exe',
        },
        {
          name: 'SHA256SUMS.txt',
          size: 512,
          browser_download_url:
            'https://github.com/example/DeskIsle/releases/download/v1.3.0/SHA256SUMS.txt',
        },
      ],
    };
    const parsedGh = parseGithubReleasePayload(ghPayload, 'win-portable');
    expect(parsedGh?.release.version).toBe('1.3.0');
    expect(parsedGh?.release.asset.name).toBe('DeskIsle-1.3.0-portable.exe');
    expect(parsedGh?.sha256AssetUrl).toContain('SHA256SUMS.txt');

    const sha = 'f'.repeat(64);
    const latestJson = {
      version: '1.4.0',
      tag: 'v1.4.0',
      publishedAt: '2027-01-05T08:00:00Z',
      releaseUrl: 'https://github.com/example/DeskIsle/releases/tag/v1.4.0',
      releaseNotes: '- Faster plugin loading',
      assets: [
        {
          name: 'DeskIsle-1.4.0-portable.exe',
          size: 205_000_000,
          sha256: sha,
          downloadUrl:
            'https://github.com/example/DeskIsle/releases/download/v1.4.0/DeskIsle-1.4.0-portable.exe',
        },
      ],
    };
    const parsedManifest = parseLatestJsonPayload(latestJson, 'win-portable');
    expect(parsedManifest?.version).toBe('1.4.0');
    expect(parsedManifest?.asset.sha256).toBe(sha);
  });

  it('builds candidate download URLs and rejects untrusted hosts', () => {
    const validUrl =
      'https://github.com/example/DeskIsle/releases/download/v1.3.0/DeskIsle-1.3.0-portable.exe';
    const autoUrls = buildCandidateDownloadUrls(validUrl, 'auto');
    expect(autoUrls[0].label).toBe('GitHub 直连');
    expect(autoUrls.length).toBeGreaterThan(1);

    const directUrls = buildCandidateDownloadUrls(validUrl, 'direct');
    expect(directUrls).toEqual([{ url: validUrl, label: 'GitHub 直连' }]);

    const mirrorUrls = buildCandidateDownloadUrls(validUrl, 'mirror');
    expect(mirrorUrls[0].label).toContain('镜像');
    expect(mirrorUrls[mirrorUrls.length - 1].url).toBe(validUrl);

    expect(buildCandidateDownloadUrls('https://evil.example.com/a.exe', 'auto')).toEqual([]);
    expect(buildCandidateDownloadUrls('http://github.com/a.exe', 'auto')).toEqual([]);
  });

  it('resolves portable target filenames preserving custom names', () => {
    expect(
      resolvePortableTargetFilename('D:\\Apps\\DeskIsle-1.2.0-portable.exe', '1.3.0')
    ).toBe('D:\\Apps\\DeskIsle-1.3.0-portable.exe');
    expect(resolvePortableTargetFilename('D:\\Apps\\DeskIsle.exe', '1.3.0')).toBe(
      'D:\\Apps\\DeskIsle.exe'
    );
  });

  it('sanitizes update settings safely', () => {
    expect(sanitizeUpdateSettings(undefined)).toEqual({
      autoCheck: true,
      skippedVersion: null,
      lastCheckedAt: null,
      downloadSource: 'auto',
    });
    expect(
      sanitizeUpdateSettings({
        autoCheck: false,
        skippedVersion: ' 1.3.1 ',
        lastCheckedAt: 'not-a-date',
        downloadSource: 'invalid',
      })
    ).toEqual({
      autoCheck: false,
      skippedVersion: '1.3.1',
      lastCheckedAt: null,
      downloadSource: 'auto',
    });
  });
});
