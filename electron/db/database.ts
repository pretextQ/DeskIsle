import { assertWorkspaceWritable } from '../workspaceAccess';
import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type Database, type SqlValue } from 'sql.js';
import { writeFileAtomicSync } from '../utils/atomicWrite';
import { MIGRATIONS } from './migrations';

export type SqlRow = Record<string, SqlValue>;

let cachedSqlJs: Awaited<ReturnType<typeof initSqlJs>> | null = null;

function resolveSqlWasmBinary(): Buffer {
  const candidates: string[] = [];
  try {
    candidates.push(require.resolve('sql.js/dist/sql-wasm.wasm'));
  } catch {
    // ignore
  }
  const appPath = process.resourcesPath
    ? path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm')
    : '';
  if (appPath) candidates.push(appPath);
  candidates.push(path.join(process.cwd(), 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm'));

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return fs.readFileSync(candidate);
    }
  }
  throw new Error(`Could not locate sql-wasm.wasm. Tried: ${candidates.join(', ')}`);
}

async function getSqlJs() {
  if (!cachedSqlJs) {
    const wasmBinary = resolveSqlWasmBinary();
    const arrayBuffer = wasmBinary.buffer.slice(
      wasmBinary.byteOffset,
      wasmBinary.byteOffset + wasmBinary.byteLength
    ) as ArrayBuffer;
    cachedSqlJs = await initSqlJs({ wasmBinary: arrayBuffer });
  }
  return cachedSqlJs;
}

export class LocalDatabase {
  private db: Database;
  private filePath: string | null;
  private persistTimer: NodeJS.Timeout | null = null;
  private dirty = false;
  private inTransactionDepth = 0;
  private pendingPersistAfterTx = false;
  private savepointSeq = 0;

  private constructor(db: Database, filePath: string | null) {
    this.db = db;
    this.filePath = filePath;
    this.db.run('PRAGMA foreign_keys = ON;');
    this.runMigrations();
  }

  static async open(filePath: string): Promise<LocalDatabase> {
    const SQL = await getSqlJs();
    const resolvedPath = path.resolve(filePath);
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
    let db: Database;
    if (fs.existsSync(resolvedPath)) {
      const data = fs.readFileSync(resolvedPath);
      db = new SQL.Database(data);
    } else {
      db = new SQL.Database();
    }
    try {
      const instance = new LocalDatabase(db, resolvedPath);
      instance.persistNow();
      return instance;
    } catch (err) {
      try {
        db.close();
      } catch {
        // ignore close failure
      }
      throw err;
    }
  }

  // 在迁移前检查数据库，避免把空文件或其他应用的数据库当作工作区。
  static async validateBackup(filePath: string): Promise<void> {
    const SQL = await getSqlJs();
    const db = new SQL.Database(fs.readFileSync(filePath));
    try {
      if (db.exec('PRAGMA quick_check')[0]?.values[0]?.[0] !== 'ok') throw new Error('数据库损坏');
      const version = Number(db.exec('SELECT MAX(version) FROM schema_migrations')[0]?.values[0]?.[0]);
      if (!MIGRATIONS.some((m) => m.version === version)) throw new Error('不支持的数据库版本');
      // Derive required columns from the schema that produced this backup, before
      // migrations or reindexing can conceal missing data.
      const expected = new SQL.Database();
      try {
        const applied = db.exec('SELECT version FROM schema_migrations ORDER BY version')[0]?.values ?? [];
        const migrations = MIGRATIONS.filter(m => m.version <= version);
        if (applied.length !== migrations.length || migrations.some((m, i) => m.version !== applied[i][0])) {
          throw new Error('数据库迁移记录不完整');
        }
        for (const migration of migrations) expected.run(migration.sql);
        const tables = expected.exec("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")[0];
        for (const [table] of tables.values) {
          const columns = (source: Database) =>
            source.exec('PRAGMA table_info(' + table + ')')[0]?.values.map(row => String(row[1])) ?? [];
          const actual = new Set(columns(db));
          const missing = columns(expected).filter(name => !actual.has(name));
          if (missing.length) throw new Error('备份数据库缺少必要字段：' + table + '.' + missing.join(', '));
        }
      } finally {
        expected.close();
      }
    } finally {
      db.close();
    }
  }

  static async openMemory(): Promise<LocalDatabase> {
    const SQL = await getSqlJs();
    const db = new SQL.Database();
    return new LocalDatabase(db, null);
  }

  getFilePath(): string | null {
    return this.filePath;
  }

  private runMigrations(): void {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);

    const appliedRows = this.all<{ version: number }>('SELECT version FROM schema_migrations');
    const applied = new Set(appliedRows.map((r) => Number(r.version)));

    for (const migration of MIGRATIONS) {
      if (!applied.has(migration.version)) {
        this.transaction(() => {
          this.db.run(migration.sql);
          this.db.run(
            'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
            [migration.version, migration.name, new Date().toISOString()]
          );
        });
      }
    }
  }

  all<T = SqlRow>(sql: string, params: SqlValue[] = []): T[] {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params);
      const rows: T[] = [];
      while (stmt.step()) {
        rows.push(stmt.getAsObject() as T);
      }
      return rows;
    } finally {
      stmt.free();
    }
  }

  get<T = SqlRow>(sql: string, params: SqlValue[] = []): T | null {
    const rows = this.all<T>(sql, params);
    return rows.length > 0 ? rows[0] : null;
  }

  run(sql: string, params: SqlValue[] = [], immediatePersist = false): { changes: number; lastInsertRowid: number } {
    if (this === activeDb) assertWorkspaceWritable();
    this.db.run(sql, params);
    const changesRow = this.get<{ c: number }>('SELECT changes() AS c');
    const idRow = this.get<{ id: number }>('SELECT last_insert_rowid() AS id');
    this.dirty = true;
    if (this.inTransactionDepth > 0) {
      this.pendingPersistAfterTx = true;
    } else if (immediatePersist) {
      this.persistNow();
    } else {
      this.schedulePersist();
    }
    return {
      changes: Number(changesRow?.c ?? 0),
      lastInsertRowid: Number(idRow?.id ?? 0),
    };
  }

  exec(sql: string): void {
    if (this === activeDb) assertWorkspaceWritable();
    this.db.run(sql);
    this.dirty = true;
    if (this.inTransactionDepth > 0) {
      this.pendingPersistAfterTx = true;
    } else {
      this.persistNow();
    }
  }

  transaction<T>(fn: () => T): T {
    if (this === activeDb) assertWorkspaceWritable();
    const isNested = this.inTransactionDepth > 0;
    const spName = isNested ? `sp_${++this.savepointSeq}` : '';
    if (isNested) {
      this.db.run(`SAVEPOINT ${spName};`);
    } else {
      this.db.run('BEGIN TRANSACTION;');
    }
    this.inTransactionDepth++;
    try {
      const result = fn();
      if (isNested) {
        this.db.run(`RELEASE SAVEPOINT ${spName};`);
      } else {
        this.db.run('COMMIT;');
      }
      this.inTransactionDepth--;
      this.dirty = true;
      if (this.inTransactionDepth === 0) {
        this.pendingPersistAfterTx = false;
        this.persistNow();
      } else {
        this.pendingPersistAfterTx = true;
      }
      return result;
    } catch (err) {
      this.inTransactionDepth = Math.max(0, this.inTransactionDepth - 1);
      try {
        if (isNested) {
          this.db.run(`ROLLBACK TO SAVEPOINT ${spName};`);
          this.db.run(`RELEASE SAVEPOINT ${spName};`);
        } else {
          this.db.run('ROLLBACK;');
        }
      } catch {
        // Never mask original error if SQLite already aborted the transaction
      }
      if (this.inTransactionDepth === 0) {
        this.pendingPersistAfterTx = false;
      }
      throw err;
    }
  }

  private schedulePersist(): void {
    if (!this.filePath) return;
    if (this.inTransactionDepth > 0) {
      this.pendingPersistAfterTx = true;
      return;
    }
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.persistNow();
    }, 120);
  }

  persistNow(): void {
    if (!this.filePath) return;
    if (this.inTransactionDepth > 0) {
      this.pendingPersistAfterTx = true;
      return;
    }
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    if (!this.dirty && !this.pendingPersistAfterTx && fs.existsSync(this.filePath)) return;
    const data = Buffer.from(this.db.export());
    writeFileAtomicSync(this.filePath, data);
    this.dirty = false;
    this.pendingPersistAfterTx = false;
  }

  close(persist = true): void {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    try {
      if (persist && (this.dirty || this.pendingPersistAfterTx) && this.inTransactionDepth === 0) {
        this.persistNow();
      }
    } catch (err) {
      console.error('[LocalDatabase] Failed to persist database on close:', err);
    } finally {
      this.db.close();
    }
  }
}

let activeDb: LocalDatabase | null = null;

export async function initDatabase(workspacePath: string): Promise<LocalDatabase> {
  const dbPath = path.resolve(path.join(workspacePath, '.workbench', 'workbench.sqlite'));
  const nextDb = await LocalDatabase.open(dbPath);
  return activateDatabase(nextDb);
}

export function activateDatabase(nextDb: LocalDatabase): LocalDatabase {
  const dbPath = nextDb.getFilePath();
  const prevDb = activeDb;
  activeDb = nextDb;
  if (prevDb) {
    try {
      const sameFile = prevDb.getFilePath() === dbPath;
      prevDb.close(!sameFile);
    } catch (err) {
      console.error('[LocalDatabase] Failed to close previous database:', err);
    }
  }
  return nextDb;
}

export function getDb(): LocalDatabase {
  if (!activeDb) {
    throw new Error('Database has not been initialized yet.');
  }
  return activeDb;
}

export function closeDatabase(): void {
  if (activeDb) {
    activeDb.close();
    activeDb = null;
  }
}
