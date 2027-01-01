import { lockWorkspace } from './workspaceAccess';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { LocalDatabase, getDb, initDatabase } from './db/database';
import { parseMarkdownFile } from './utils/markdownMeta';
import { seedWorkspaceIfEmpty } from './utils/seedData';

const WORKSPACE_MANAGED_DIRS = [
  '.workbench', 'notes', 'mindmaps', 'flowcharts', 'assets', 'plugins', 'wallpapers', 'sounds',
] as const;
const BACKUP_COMMENT = 'DeskIsle workspace backup';
const BACKUP_MANIFEST = 'DeskIsle-backup.json';

export function ensureWorkspaceDirs(workspacePath: string): void {
  for (const dir of WORKSPACE_MANAGED_DIRS) {
    fs.mkdirSync(path.join(workspacePath, dir), { recursive: true });
  }
}

export function normalizeRelPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '');
}

function pathExistsOrSymlink(p: string): boolean {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

function isSubPathContained(base: string, target: string, requireChild: boolean): boolean {
  const isWin = process.platform === 'win32';
  const cmpBase = isWin ? base.toLowerCase() : base;
  const cmpTarget = isWin ? target.toLowerCase() : target;
  const baseWithSep = cmpBase.endsWith(path.sep) ? cmpBase : cmpBase + path.sep;
  if (cmpTarget === cmpBase) {
    return !requireChild;
  }
  return cmpTarget.startsWith(baseWithSep);
}

export function resolveSafeSubPath(
  baseDir: string,
  relPath: string,
  options?: { requireChild?: boolean }
): string {
  const requireChild = Boolean(options?.requireChild);
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, relPath);
  if (!isSubPathContained(normalizedBase, resolved, requireChild)) {
    throw new Error(`Unsafe path detected: ${relPath}`);
  }

  if (fs.existsSync(normalizedBase)) {
    let realBase: string;
    try {
      realBase = fs.realpathSync(normalizedBase);
    } catch {
      realBase = normalizedBase;
    }

    let probe = resolved;
    const trailingSegments: string[] = [];
    while (!pathExistsOrSymlink(probe)) {
      const parent = path.dirname(probe);
      if (parent === probe) break;
      trailingSegments.unshift(path.basename(probe));
      probe = parent;
    }

    let realTarget: string;
    if (pathExistsOrSymlink(probe)) {
      try {
        const realAncestor = fs.realpathSync(probe);
        realTarget =
          trailingSegments.length > 0
            ? path.resolve(realAncestor, ...trailingSegments)
            : realAncestor;
      } catch {
        // Handle dangling symlink explicitly so it cannot escape baseDir
        try {
          const lst = fs.lstatSync(probe);
          if (lst.isSymbolicLink()) {
            const linkTarget = fs.readlinkSync(probe);
            let parentReal = path.dirname(probe);
            try {
              parentReal = fs.realpathSync(parentReal);
            } catch {
              // fallback to lexical parent
            }
            const resolvedLink = path.resolve(parentReal, linkTarget);
            realTarget =
              trailingSegments.length > 0
                ? path.resolve(resolvedLink, ...trailingSegments)
                : resolvedLink;
          } else {
            realTarget = resolved;
          }
        } catch {
          realTarget = resolved;
        }
      }
    } else {
      realTarget = resolved;
    }

    if (!isSubPathContained(realBase, realTarget, requireChild)) {
      throw new Error(`Unsafe symlink path detected: ${relPath}`);
    }
  }

  return resolved;
}

const WINDOWS_RESERVED_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function sanitizeFileName(name: string): string {
  let cleaned = name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/[. ]+$/g, '')
    .slice(0, 100)
    .replace(/[. ]+$/g, '');
  if (!cleaned) return '未命名';
  if (WINDOWS_RESERVED_NAME_RE.test(cleaned)) {
    cleaned = `_${cleaned}`;
  }
  return cleaned;
}

function walkFiles(dir: string, exts: string[]): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, exts));
    } else if (exts.some((ext) => entry.name.toLowerCase().endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

function countMindMapNodes(node: unknown): number {
  if (!node || typeof node !== 'object') return 0;
  const n = node as { children?: unknown[] };
  let count = 1;
  if (Array.isArray(n.children)) {
    for (const child of n.children) count += countMindMapNodes(child);
  }
  return count;
}

export function reindexWorkspace(workspacePath: string, db = getDb()): { notes: number; diagrams: number } {
  ensureWorkspaceDirs(workspacePath);
  const notesRoot = path.join(workspacePath, 'notes');
  const mindmapsRoot = path.join(workspacePath, 'mindmaps');
  const flowchartsRoot = path.join(workspacePath, 'flowcharts');

  const mdFiles = walkFiles(notesRoot, ['.md']);
  const mmFiles = walkFiles(mindmapsRoot, ['.mindmap.json']);
  const fcFiles = walkFiles(flowchartsRoot, ['.flowchart.json']);

  let indexedNotes = 0;
  let indexedDiagrams = 0;

  db.transaction(() => {
    db.run('DELETE FROM notes_index');
    for (const full of mdFiles) {
      try {
        const rel = normalizeRelPath(path.relative(notesRoot, full));
        const stat = fs.statSync(full);
        const raw = fs.readFileSync(full, 'utf-8');
        const baseTitle = path.basename(full, '.md');
        const parsed = parseMarkdownFile(raw, baseTitle);
        const folder = normalizeRelPath(path.dirname(rel));
        const safeFolder = folder === '.' ? '' : folder;
        const createdAt = parsed.createdAt || stat.birthtime.toISOString();
        const updatedAt = parsed.updatedAt || stat.mtime.toISOString();

        db.run(
          `INSERT OR REPLACE INTO notes_index
           (path, title, folder, tags_json, pinned, excerpt, word_count, links_json, updated_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            rel,
            parsed.title,
            safeFolder,
            JSON.stringify(parsed.tags),
            parsed.pinned ? 1 : 0,
            parsed.excerpt,
            parsed.wordCount,
            JSON.stringify(parsed.links),
            updatedAt,
            createdAt,
          ]
        );
        indexedNotes++;
      } catch (err) {
        console.warn('[workspace] Failed to index note file, skipping:', full, err);
      }
    }

    db.run('DELETE FROM diagrams_index');
    for (const full of mmFiles) {
      try {
        const raw = JSON.parse(fs.readFileSync(full, 'utf-8'));
        const stat = fs.statSync(full);
        const rel = normalizeRelPath(path.relative(workspacePath, full));
        const id = String(raw.id || path.basename(full, '.mindmap.json'));
        db.run(
          `INSERT OR REPLACE INTO diagrams_index
           (id, kind, title, path, tags_json, item_count, updated_at, created_at)
           VALUES (?, 'mindmap', ?, ?, ?, ?, ?, ?)`,
          [
            id,
            String(raw.title || '未命名导图'),
            rel,
            JSON.stringify(Array.isArray(raw.tags) ? raw.tags : []),
            countMindMapNodes(raw.root),
            String(raw.updatedAt || stat.mtime.toISOString()),
            String(raw.createdAt || stat.birthtime.toISOString()),
          ]
        );
        indexedDiagrams++;
      } catch {
        // skip corrupted json
      }
    }

    for (const full of fcFiles) {
      try {
        const raw = JSON.parse(fs.readFileSync(full, 'utf-8'));
        const stat = fs.statSync(full);
        const rel = normalizeRelPath(path.relative(workspacePath, full));
        const id = String(raw.id || path.basename(full, '.flowchart.json'));
        const nodeCount = Array.isArray(raw.nodes) ? raw.nodes.length : 0;
        db.run(
          `INSERT OR REPLACE INTO diagrams_index
           (id, kind, title, path, tags_json, item_count, updated_at, created_at)
           VALUES (?, 'flowchart', ?, ?, ?, ?, ?, ?)`,
          [
            id,
            String(raw.title || '未命名流程图'),
            rel,
            JSON.stringify(Array.isArray(raw.tags) ? raw.tags : []),
            nodeCount,
            String(raw.updatedAt || stat.mtime.toISOString()),
            String(raw.createdAt || stat.birthtime.toISOString()),
          ]
        );
        indexedDiagrams++;
      } catch {
        // skip corrupted json
      }
    }
  });

  return { notes: indexedNotes, diagrams: indexedDiagrams };
}

export function initializeWorkspaceData(workspacePath: string, db = getDb()): void {
  ensureWorkspaceDirs(workspacePath);
  seedWorkspaceIfEmpty(workspacePath, db);
  reindexWorkspace(workspacePath, db);
}

export async function exportWorkspaceZip(
  workspacePath: string,
  targetZipPath: string,
  purpose: 'export' | 'safety' = 'export'
): Promise<{ fileCount: number; sizeBytes: number }> {
  getDb().persistNow();
  const zip = new JSZip();
  let fileCount = 0;

  function addDir(absDir: string, zipPrefix: string) {
    if (!fs.existsSync(absDir)) return;
    if (fs.lstatSync(absDir).isSymbolicLink()) throw new Error('无法备份链接目录：' + absDir);
    zip.folder(zipPrefix);
    const entries = fs.readdirSync(absDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.endsWith('.tmp') || entry.name.startsWith('.workbench-restore-tmp-')) continue;
      const full = path.join(absDir, entry.name);
      if (path.relative(full, targetZipPath) === '' || entry.isSymbolicLink()) continue;
      const zipPath = zipPrefix + '/' + entry.name;
      if (entry.isDirectory()) {
        addDir(full, zipPath);
      } else {
        const contents = fs.readFileSync(full);
        // Keep ordinary ZIP attachments but avoid nesting an earlier workspace export.
        if (purpose === 'export' && /\.zip$/i.test(entry.name) && contents.subarray(-BACKUP_COMMENT.length).toString() === BACKUP_COMMENT) continue;
        zip.file(zipPath, contents);
        fileCount++;
      }
    }
  }

  for (const name of WORKSPACE_MANAGED_DIRS) addDir(path.join(workspacePath, name), name);
  const files = Object.keys(zip.files).filter(name => !zip.files[name].dir);
  zip.file(BACKUP_MANIFEST, JSON.stringify({ format: 1, files }));
  const buf = await zip.generateAsync({
    type: 'nodebuffer',
    comment: BACKUP_COMMENT,
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  fs.mkdirSync(path.dirname(targetZipPath), { recursive: true });
  fs.writeFileSync(targetZipPath, buf);
  return { fileCount, sizeBytes: buf.length };
}

let isRestoringWorkspace = false;

function formatLocalDateStamp(d: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

function hasUnsafeZipPath(rawName: string): boolean {
  const normalized = rawName.replace(/\\/g, '/');
  if (!normalized) return false;
  if (normalized.includes('\0') || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    return true;
  }
  return normalized.split('/').some((seg) => seg === '..');
}

function assertSafeRawZipHeaders(zipBuf: Buffer): void {
  // Locate End of Central Directory (PK\x05\x06) to avoid false-positive signature matches inside compressed payloads
  let eocdOffset = -1;
  const minEocd = Math.max(0, zipBuf.length - 65557);
  for (let i = zipBuf.length - 22; i >= minEocd; i--) {
    if (
      zipBuf[i] === 0x50 &&
      zipBuf[i + 1] === 0x4b &&
      zipBuf[i + 2] === 0x05 &&
      zipBuf[i + 3] === 0x06
    ) {
      const commentLen = zipBuf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === zipBuf.length) {
        eocdOffset = i;
        break;
      }
    }
  }

  let verifiedViaCentralDir = false;
  if (eocdOffset >= 0) {
    const cdSize = zipBuf.readUInt32LE(eocdOffset + 12);
    const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);
    if (
      cdOffset !== 0xffffffff &&
      cdSize !== 0xffffffff &&
      cdOffset + cdSize <= zipBuf.length
    ) {
      let offset = cdOffset;
      const cdEnd = cdOffset + cdSize;
      while (offset + 46 <= cdEnd) {
        if (
          zipBuf[offset] !== 0x50 ||
          zipBuf[offset + 1] !== 0x4b ||
          zipBuf[offset + 2] !== 0x01 ||
          zipBuf[offset + 3] !== 0x02
        ) {
          break;
        }
        verifiedViaCentralDir = true;
        const nameLen = zipBuf.readUInt16LE(offset + 28);
        const extraLen = zipBuf.readUInt16LE(offset + 30);
        const commentLen = zipBuf.readUInt16LE(offset + 32);
        const localHeaderOffset = zipBuf.readUInt32LE(offset + 42);

        if (nameLen > 0 && offset + 46 + nameLen <= cdEnd) {
          const cdName = zipBuf
            .subarray(offset + 46, offset + 46 + nameLen)
            .toString('utf-8')
            .replace(/\\/g, '/');
          if (hasUnsafeZipPath(cdName)) {
            throw new Error(`备份包包含非法路径：${cdName}`);
          }
        }

        // Also validate the referenced Local File Header (PK\x03\x04)
        if (
          localHeaderOffset + 30 <= zipBuf.length &&
          zipBuf[localHeaderOffset] === 0x50 &&
          zipBuf[localHeaderOffset + 1] === 0x4b &&
          zipBuf[localHeaderOffset + 2] === 0x03 &&
          zipBuf[localHeaderOffset + 3] === 0x04
        ) {
          const lfNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
          if (lfNameLen > 0 && localHeaderOffset + 30 + lfNameLen <= zipBuf.length) {
            const lfName = zipBuf
              .subarray(localHeaderOffset + 30, localHeaderOffset + 30 + lfNameLen)
              .toString('utf-8')
              .replace(/\\/g, '/');
            if (hasUnsafeZipPath(lfName)) {
              throw new Error(`备份包包含非法路径：${lfName}`);
            }
          }
        }

        offset += 46 + nameLen + extraLen + commentLen;
      }
    }
  }

  // Fallback: walk local file headers sequentially from offset 0 (e.g., ZIP64 or non-standard EOCD)
  if (!verifiedViaCentralDir) {
    let pos = 0;
    const VALID_METHODS = new Set([0, 8, 9, 12, 14]);
    while (pos + 30 <= zipBuf.length) {
      if (
        zipBuf[pos] !== 0x50 ||
        zipBuf[pos + 1] !== 0x4b ||
        zipBuf[pos + 2] !== 0x03 ||
        zipBuf[pos + 3] !== 0x04
      ) {
        break;
      }
      const version = zipBuf.readUInt16LE(pos + 4);
      const flags = zipBuf.readUInt16LE(pos + 6);
      const method = zipBuf.readUInt16LE(pos + 8);
      const compSize = zipBuf.readUInt32LE(pos + 18);
      const nameLen = zipBuf.readUInt16LE(pos + 26);
      const extraLen = zipBuf.readUInt16LE(pos + 28);
      if (version > 63 || !VALID_METHODS.has(method) || nameLen === 0 || pos + 30 + nameLen > zipBuf.length) {
        break;
      }
      const rawEntryName = zipBuf
        .subarray(pos + 30, pos + 30 + nameLen)
        .toString('utf-8')
        .replace(/\\/g, '/');
      if (hasUnsafeZipPath(rawEntryName)) {
        throw new Error(`备份包包含非法路径：${rawEntryName}`);
      }
      if ((flags & 0x08) !== 0 || compSize === 0xffffffff) {
        break;
      }
      pos += 30 + nameLen + extraLen + compSize;
    }
  }
}

function makeRestoreTempDir(workspacePath: string, suffix: string): string {
  // 同卷重命名失败时不做递归复制，避免留下半份原目录。
  return fs.mkdtempSync(path.join(workspacePath, '.workbench-restore-tmp-' + suffix + '-'));
}

export async function restoreWorkspaceZip(
  workspacePath: string,
  zipFilePath: string,
  options?: { preBackupDir?: string }
): Promise<{
  ok: true;
  restoredFiles: number;
  preBackupPath: string;
  notes: number;
  diagrams: number;
}> {
  if (isRestoringWorkspace) {
    throw new Error('正在执行工作区恢复，请等待当前恢复完成');
  }
  isRestoringWorkspace = true;

  try {
    if (!fs.existsSync(zipFilePath)) {
      throw new Error('备份文件不存在');
    }
    const zipBuf = fs.readFileSync(zipFilePath);
    if (zipBuf.length < 22 || zipBuf[0] !== 0x50 || zipBuf[1] !== 0x4b) {
      throw new Error('所选文件不是有效的 ZIP 压缩包');
    }

    // Validate Central Directory & Local File Headers before JSZip normalization
    assertSafeRawZipHeaders(zipBuf);

    const zip = await JSZip.loadAsync(zipBuf, { checkCRC32: true });
    const rawNames = Object.keys(zip.files).filter((name) => {
      const clean = name.replace(/\\/g, '/');
      return (
        !clean.startsWith('__MACOSX/') &&
        !clean.endsWith('.tmp') &&
        !clean.includes('.workbench-restore-tmp-')
      );
    });

    // Detect optional single top-level wrapper folder (e.g., "PersonalWorkbench/")
    let stripPrefix = '';
    const topSegments = new Set(
      rawNames
        .map((n) => n.replace(/\\/g, '/').replace(/^\/+/, '').split('/')[0])
        .filter(Boolean)
    );
    if (topSegments.size === 1) {
      const onlyTop = Array.from(topSegments)[0];
      if (!WORKSPACE_MANAGED_DIRS.includes(onlyTop as (typeof WORKSPACE_MANAGED_DIRS)[number])) {
        stripPrefix = `${onlyTop}/`;
      }
    }

    const normalizedEntries: Array<{ relPath: string; zipName: string }> = [];
    for (const zipName of rawNames) {
      let rel = zipName.replace(/\\/g, '/').replace(/^\/+/, '');
      if (stripPrefix && rel.startsWith(stripPrefix)) {
        rel = rel.slice(stripPrefix.length);
      }
      if (!rel) continue;
      if (hasUnsafeZipPath(rel)) {
        throw new Error(`备份包包含非法路径：${rel}`);
      }
      const firstSeg = rel.split('/')[0];
      if (WORKSPACE_MANAGED_DIRS.includes(firstSeg as (typeof WORKSPACE_MANAGED_DIRS)[number])) {
        normalizedEntries.push({ relPath: rel, zipName });
      }
    }

    if (!normalizedEntries.some(({ relPath }) => relPath === '.workbench/workbench.sqlite')) {
      throw new Error('该 ZIP 不是有效的 DeskIsle 工作区备份包，缺少工作区数据库');
    }

    const manifest = zip.file(stripPrefix + BACKUP_MANIFEST);
    if (manifest) {
      const { format, files } = JSON.parse(await manifest.async('string'));
      if (format !== 1 || !Array.isArray(files)) throw new Error('备份文件清单无效');
      const present = new Set(normalizedEntries.filter(e => !zip.files[e.zipName].dir).map(e => e.relPath));
      for (const name of files) {
        if (typeof name !== 'string' || !present.delete(name)) {
          throw new Error('备份清单中的文件缺失或重复：' + String(name));
        }
      }
      if (present.size) throw new Error('备份包包含清单之外的文件：' + [...present][0]);
    }

    // Stage extraction inside workspace (same volume) first so entire ZIP is validated before touching live data
    const stamp = formatLocalDateStamp() + '-' + Date.now();
    const stagingDir = makeRestoreTempDir(workspacePath, 'stage');
    const preBackupDir =
      options?.preBackupDir ?? path.join(path.dirname(workspacePath), 'DeskIsle-恢复前备份');
    const preBackupPath = path.join(preBackupDir, `恢复前自动备份-${stamp}.zip`);

    let unlock: (() => void) | undefined;
    let restoredFiles = 0;
    try {
      for (const item of normalizedEntries) {
        const dest = resolveSafeSubPath(stagingDir, item.relPath, { requireChild: true });
        if (zip.files[item.zipName].dir) {
          fs.mkdirSync(dest, { recursive: true });
          continue;
        }
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        const data = await zip.files[item.zipName].async('nodebuffer');
        fs.writeFileSync(dest, data);
        restoredFiles++;
      }

      const stagedFile = path.join(stagingDir, '.workbench', 'workbench.sqlite');
      await LocalDatabase.validateBackup(stagedFile);
      const stagedDb = await LocalDatabase.open(stagedFile);
      let indexed;
      try {
        // Older exports have no manifest. Never erase evidence of missing files
        // by rebuilding their index before comparing it with the extracted data.
        const indexedFiles = stagedDb.all<{ file: string }>(
          "SELECT 'notes/' || path AS file FROM notes_index UNION ALL SELECT path FROM diagrams_index"
        );
        for (const { file } of indexedFiles) {
          const full = resolveSafeSubPath(stagingDir, file, { requireChild: true });
          if (!fs.statSync(full, { throwIfNoEntry: false })?.isFile()) {
            throw new Error('备份缺少索引所指的文件：' + file);
          }
        }
        indexed = reindexWorkspace(stagingDir, stagedDb);
        stagedDb.persistNow();
      } finally {
        stagedDb.close(false);
      }

      unlock = await lockWorkspace();
      await exportWorkspaceZip(workspacePath, preBackupPath, 'safety');
      const rollbackDir = makeRestoreTempDir(workspacePath, 'rollback');
      const moves: Array<{ from: string; to: string }> = [];
      const move = (from: string, to: string) => {
        fs.renameSync(from, to);
        moves.push({ from, to });
      };
      let rollbackCleanupAllowed = false;
      try {
        // SQL.js 在内存中运行，直到新数据库打开成功才释放原实例。
        getDb().persistNow();
        for (const dirName of WORKSPACE_MANAGED_DIRS) {
          const liveDir = path.join(workspacePath, dirName);
          if (fs.existsSync(liveDir)) move(liveDir, path.join(rollbackDir, dirName));
          move(path.join(stagingDir, dirName), liveDir);
        }
        await initDatabase(workspacePath);
        rollbackCleanupAllowed = true;
        return { ok: true, restoredFiles, preBackupPath, ...indexed };
      } catch (swapErr) {
        const failures: string[] = [];
        for (const { from, to } of moves.reverse()) {
          try {
            fs.renameSync(to, from);
          } catch (err) {
            failures.push(String(err));
          }
        }
        rollbackCleanupAllowed = failures.length === 0;
        const warning = failures.length ? '。回滚未完成，请保留 ' + rollbackDir + '：' + failures.join('，') : '';
        throw new Error('恢复失败：' + String(swapErr) + '。恢复前备份：' + preBackupPath + warning);
      } finally {
        if (rollbackCleanupAllowed) {
          try {
            fs.rmSync(rollbackDir, { recursive: true, force: true });
          } catch {
            // ignore rollback dir cleanup failure
          }
        }
      }
    } finally {
      unlock?.();
      try {
        fs.rmSync(stagingDir, { recursive: true, force: true });
      } catch {
        // ignore staging dir cleanup failure
      }
    }
  } finally {
    isRestoringWorkspace = false;
  }
}
