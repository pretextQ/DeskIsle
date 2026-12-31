import { expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import JSZip from 'jszip';
import { winZipUpdateScript } from '../electron/services/winZipUpdateScript';
import { version } from '../package.json';

it('[S4] rejects mismatched tags and missing Windows packages', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'deskisle-release-'));
  try {
    const verify = (tag: string) => spawnSync(process.execPath, ['scripts/verify-release.mjs', temp], {
      env: { ...process.env, GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: tag }, windowsHide: true,
    });
    const names = ['portable.exe', 'Setup.exe', 'win-x64.zip'].map(s => path.join(temp, 'DeskIsle-' + version + '-' + s));
    names.forEach(file => fs.writeFileSync(file, 'example'));
    expect(verify('v' + version).status).toBe(0);
    expect(verify('v0.0.0').status).toBe(1);
    for (const file of names) {
      fs.unlinkSync(file);
      expect(verify('v' + version).status).toBe(1);
      fs.writeFileSync(file, 'example');
    }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

it.runIf(process.platform === 'win32')('[S1] restores the old ZIP installation if process creation fails', async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'deskisle-rollback-'));
  try {
    const install = path.join(temp, 'app');
    const script = path.join(temp, 'test.ps1');
    const archive = path.join(temp, 'update.zip');
    const launch = path.join(install, 'test.exe');
    fs.mkdirSync(install);
    fs.writeFileSync(launch, 'old');
    fs.writeFileSync(path.join(install, 'data.txt'), 'untouched');
    const zip = new JSZip();
    zip.file('test.exe', 'new');
    zip.file('added.txt', 'added');
    fs.writeFileSync(archive, await zip.generateAsync({ type: 'nodebuffer' }));
    // No application is launched. Record the file contents at both simulated starts.
    fs.writeFileSync(script, `function Start-Process {
      [CmdletBinding()] param([string]$FilePath)
      $content = Get-Content -LiteralPath $FilePath -Raw
      Add-Content -LiteralPath (Join-Path $PSScriptRoot "attempts.txt") -Value $content -Encoding ASCII
      if ($content -eq 'new') { throw 'simulated launch failure' }
    }
    ` + winZipUpdateScript);
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', script], {
      windowsHide: true, encoding: 'utf8', timeout: 12000, cwd: temp,
      env: { ...process.env, DESKISLE_UPD_PID: '2147483647', DESKISLE_UPD_DIR: install,
        DESKISLE_UPD_LAUNCH: launch, DESKISLE_UPD_STAGE: path.join(temp, 'stage'), DESKISLE_UPD_SRC: archive },
    });
    expect(result.status, result.stderr).toBe(1);
    expect(fs.readFileSync(path.join(temp, 'attempts.txt'), 'utf8').trim().split(/\r?\n/)).toEqual(['new', 'old']);
    expect(fs.readFileSync(launch, 'utf8')).toBe('old');
    expect(fs.readFileSync(path.join(install, 'data.txt'), 'utf8')).toBe('untouched');
    expect(fs.existsSync(path.join(install, 'added.txt'))).toBe(false);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}, 15000);
