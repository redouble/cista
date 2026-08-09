/**
 * DataAccess 抽象层 — 数据访问接口（T-101）
 *
 * 签名与旧 db/index.ts 的 dbGet/dbAll/dbRun 保持一致（sql, params），
 * 仅改为 async 以支持异步的 PostgreSQL 驱动。routes 层只增加 await，不改变调用形态。
 */

export type Dialect = 'sqlite' | 'postgres';

/** 数据库行：任意字段的键值对象 */
export type Row = Record<string, any>;

export interface DataAccess {
  /** 当前方言标识 */
  readonly dialect: Dialect;

  /** 初始化连接/加载数据库文件（幂等） */
  init(): Promise<void>;

  /** 关闭连接（SQLite 会先落盘；PostgreSQL 关闭连接池） */
  close(): Promise<void>;

  /** 查询所有行 */
  dbAll<T extends Row = Row>(sql: string, params?: any[]): Promise<T[]>;

  /** 查询第一行，无结果返回 undefined */
  dbGet<T extends Row = Row>(sql: string, params?: any[]): Promise<T | undefined>;

  /** 执行写语句（INSERT/UPDATE/DELETE/DDL） */
  dbRun(sql: string, params?: any[]): Promise<void>;

  /**
   * 事务：fn 中的 dbGet/dbAll/dbRun 会路由到同一个连接。
   * fn 抛错则回滚；成功则提交。
   */
  transaction<T>(fn: (da: DataAccess) => Promise<T>): Promise<T>;

  /**
   * 删除所有表（开发/测试用）。生产代码不应调用。
   * SQLite 会关闭句柄并删除数据库文件；PostgreSQL 会 DROP 全部表。
   */
  reset(): Promise<void>;

  /** 获取最后插入的自增 id（SQLite 可用；PostgreSQL 请使用 RETURNING） */
  lastInsertId(): Promise<number>;
}
