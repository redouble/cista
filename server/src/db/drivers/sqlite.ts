import initSqlJs, { type Database as SqlJsDatabase } from 'sql.js';
import fs from 'fs';
import path from 'path';
import type { DataAccess, Dialect, Row } from '../types.js';

/**
 * SQLite 驱动（T-102）— 封装 sql.js
 *
 * 保留原实现的行为：WAL、外键、每次写后落盘（saveDb）。
 * 事务内不落盘，COMMIT 时统一落盘一次。
 */
export class SqliteDriver implements DataAccess {
  readonly dialect: Dialect = 'sqlite';

  private db: SqlJsDatabase | null = null;
  private inTransaction = false;

  constructor(private readonly filePath: string) {}

  async init(): Promise<void> {
    if (this.db) return;

    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const SQL = await initSqlJs();

    // Load existing database if it exists, otherwise create new one
    if (fs.existsSync(this.filePath)) {
      const buffer = fs.readFileSync(this.filePath);
      this.db = new SQL.Database(buffer);
    } else {
      this.db = new SQL.Database();
    }

    this.db.run('PRAGMA journal_mode=WAL');
    this.db.run('PRAGMA foreign_keys=ON');
  }

  /** 将内存库导出并落盘（原 saveDb 行为） */
  persist(): void {
    if (!this.db) return;
    const data = this.db.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(this.filePath, buffer);
    // sql.js 的 export() 会将 PRAGMA foreign_keys 重置为 0，
    // 导出后需重新开启，否则外键约束（含 ON DELETE CASCADE）失效
    this.db.run('PRAGMA foreign_keys=ON');
  }

  async close(): Promise<void> {
    if (this.db) {
      this.persist();
      this.db.close();
      this.db = null;
    }
  }

  private getDb(): SqlJsDatabase {
    if (!this.db) {
      throw new Error('Database not initialized. Call init() first.');
    }
    return this.db;
  }

  async dbAll<T extends Row = Row>(sql: string, params?: any[]): Promise<T[]> {
    const stmt = this.getDb().prepare(sql);
    try {
      if (params && params.length > 0) {
        stmt.bind(params);
      }
      const results: T[] = [];
      while (stmt.step()) {
        results.push(stmt.getAsObject() as T);
      }
      return results;
    } finally {
      stmt.free();
    }
  }

  async dbGet<T extends Row = Row>(sql: string, params?: any[]): Promise<T | undefined> {
    const stmt = this.getDb().prepare(sql);
    try {
      if (params && params.length > 0) {
        stmt.bind(params);
      }
      if (stmt.step()) {
        return stmt.getAsObject() as T;
      }
      return undefined;
    } finally {
      stmt.free();
    }
  }

  async dbRun(sql: string, params?: any[]): Promise<void> {
    this.getDb().run(sql, params);
    // 事务内不落盘，COMMIT 时统一落盘
    if (!this.inTransaction) {
      this.persist();
    }
  }

  async transaction<T>(fn: (da: DataAccess) => Promise<T>): Promise<T> {
    if (this.inTransaction) {
      // 嵌套事务：SQLite 不支持 SAVEPOINT 以外的嵌套，这里直接复用外层事务
      return fn(this);
    }
    this.inTransaction = true;
    this.getDb().run('BEGIN');
    try {
      const result = await fn(this);
      this.getDb().run('COMMIT');
      this.persist();
      return result;
    } catch (err) {
      this.getDb().run('ROLLBACK');
      throw err;
    } finally {
      this.inTransaction = false;
    }
  }

  async reset(): Promise<void> {
    await this.close();
    if (fs.existsSync(this.filePath)) {
      fs.unlinkSync(this.filePath);
    }
  }

  async lastInsertId(): Promise<number> {
    const row = await this.dbGet<{ id: number }>('SELECT last_insert_rowid() as id');
    return row?.id || 0;
  }
}
