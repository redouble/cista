import { config } from "../config.js";
import type { DataAccess, Dialect, Row } from "./types.js";
import { SqliteDriver } from "./drivers/sqlite.js";
import { PostgresDriver } from "./drivers/postgres.js";

/**
 * DataAccess 门面（T-101 接线）
 *
 * 旧实现直接操作 sql.js 实例；现在统一走 DataAccess 抽象，
 * 由 config.database.type 决定使用 SQLite 还是 PostgreSQL 驱动。
 * dbGet/dbAll/dbRun 签名不变（sql, params），仅改为 async。
 */
let da: DataAccess | null = null;

/** 按方言创建驱动实例 */
export function createDataAccess(dialect: Dialect, url: string): DataAccess {
	return dialect === "postgres"
		? new PostgresDriver(url)
		: new SqliteDriver(url);
}

/** 初始化数据库连接（幂等） */
export async function initDb(): Promise<DataAccess> {
	if (da) return da;
	da = createDataAccess(config.database.type, config.database.url);
	await da.init();
	return da;
}

/** 获取当前 DataAccess 实例（未初始化则抛错） */
export function getDb(): DataAccess {
	if (!da) {
		throw new Error("Database not initialized. Call initDb() first.");
	}
	return da;
}

/**
 * 关闭并清空当前实例（测试/优雅退出用）。
 * 返回关闭前的实例，便于调用方在 close 后继续使用引用。
 */
export async function resetDb(): Promise<void> {
	if (da) {
		await da.close();
		da = null;
	}
}

// ── 兼容门面：签名与旧版一致，仅返回 Promise ──────────────────────

/** 查询所有行 */
export function dbAll<T extends Row = Row>(
	sql: string,
	params?: any[],
): Promise<T[]> {
	return getDb().dbAll<T>(sql, params);
}

/** 查询第一行，无结果返回 undefined */
export function dbGet<T extends Row = Row>(
	sql: string,
	params?: any[],
): Promise<T | undefined> {
	return getDb().dbGet<T>(sql, params);
}

/** 执行写语句（INSERT/UPDATE/DELETE/DDL） */
export function dbRun(sql: string, params?: any[]): Promise<void> {
	return getDb().dbRun(sql, params);
}

/** 获取最后插入的自增 id（SQLite 可用；PostgreSQL 请使用 RETURNING） */
export function dbLastInsertId(): Promise<number> {
	return getDb().lastInsertId();
}

/** 事务：fn 内的 dbGet/dbAll/dbRun 路由到同一连接 */
export function dbTransaction<T>(
	fn: (tx: DataAccess) => Promise<T>,
): Promise<T> {
	return getDb().transaction(fn);
}

/**
 * 落盘（仅 SQLite 语义；PostgreSQL 由驱动自动持久化）。
 * 保留此导出以兼容旧调用方（SIGINT handler / seed），委托给驱动 persist。
 */
export async function saveDb(): Promise<void> {
	const current = da;
	if (
		current &&
		current.dialect === "sqlite" &&
		typeof (current as any).persist === "function"
	) {
		(current as any).persist();
	}
}
