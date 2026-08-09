import pg from "pg";
import type { DataAccess, Dialect, Row } from "../types.js";

// PostgreSQL OIDs for the column types we normalize
const OID = {
	BOOL: 16,
	INT8: 20,
	TIMESTAMP: 1114,
	TIMESTAMPTZ: 1184,
};

// pg 默认把 int8（COUNT/SUM 的返回类型）序列化为字符串，会导致 JS 中 数字+字符串 拼接错误。
// 这里统一解析为 number（本项目数值规模远小于 Number.MAX_SAFE_INTEGER）。
pg.types.setTypeParser(OID.INT8, (value: string | null) =>
	value === null ? null : Number(value),
);

/**
 * PostgreSQL 驱动（T-103）— 通过 `pg` 连接池实现 DataAccess
 *
 * 方言适配：
 *  - 占位符 `?` → `$1..$n`（重写时跳过字符串/标识符内的字符）
 *  - SQLite 惯用语法翻译：`INSERT OR IGNORE INTO` → `INSERT INTO ... ON CONFLICT DO NOTHING`；
 *    `INSERT OR REPLACE INTO t (cols)` → `INSERT INTO ... ON CONFLICT DO UPDATE SET ...`
 *  - 结果归一化（保证与 SQLite 返回一致）：
 *      BOOLEAN → 1/0；TIMESTAMP[TZ] → ISO 字符串；BYTEA → Buffer（pg 原生）
 *  - 布尔参数 0/1：pg 以文本发送，PG 端解析为 BOOLEAN（已验证）
 *
 * 测试隔离：可通过连接字符串 `?options=--search_path%3D<schema>` 指定 schema，
 * 每个测试文件使用独立 schema，reset() 只清当前 schema 的表。
 */

/** 从连接字符串的 options 参数解析 search_path schema（无则返回 null） */
function extractSearchPath(connectionString: string): string | null {
	try {
		const url = new URL(connectionString);
		const options = url.searchParams.get("options");
		if (!options) return null;
		const m = /search_path[=\s]+([^,\s]+)/i.exec(options);
		return m ? m[1].replace(/^['"]|['"]$/g, "") : null;
	} catch {
		return null;
	}
}

/** 安全地给标识符加双引号 */
function quoteIdent(ident: string): string {
	return `"${ident.replace(/"/g, '""')}"`;
}
export class PostgresDriver implements DataAccess {
	readonly dialect: Dialect = "postgres";

	private pool: pg.Pool | null = null;
	private txClient: pg.PoolClient | null = null;

	/** 从连接字符串 options 解析出的 search_path schema（测试隔离用） */
	private readonly schema: string | null;

	constructor(private readonly connectionString: string) {
		this.schema = extractSearchPath(connectionString);
	}

	async init(): Promise<void> {
		if (this.pool) return;
		this.pool = new pg.Pool({
			connectionString: this.connectionString,
			max: 10,
		});
		// search_path 指定的 schema 可能不存在：连接后先创建，避免 CREATE TABLE 报 3F000
		if (this.schema) {
			const client = await this.pool.connect();
			try {
				await client.query(
					`CREATE SCHEMA IF NOT EXISTS ${quoteIdent(this.schema)}`,
				);
			} finally {
				client.release();
			}
		}
	}

	async close(): Promise<void> {
		if (this.pool) {
			await this.pool.end();
			this.pool = null;
			this.txClient = null;
		}
	}

	private getPool(): pg.Pool {
		if (!this.pool) {
			throw new Error("Database not initialized. Call init() first.");
		}
		return this.pool;
	}

	// ── 方言适配：SQL 重写 ──────────────────────────────────────────────

	/** 把 `?` 占位符重写为 `$1..$n`，跳过单引号字符串与双引号标识符内部 */
	static rewritePlaceholders(sql: string): string {
		let out = "";
		let paramIndex = 0;
		let inSingle = false;
		let inDouble = false;
		for (let i = 0; i < sql.length; i++) {
			const ch = sql[i];
			if (inSingle) {
				out += ch;
				if (ch === "'") {
					// 处理转义引号 ''（SQL 标准字符串内转义）
					if (sql[i + 1] === "'") {
						out += sql[i + 1];
						i++;
					} else {
						inSingle = false;
					}
				}
				continue;
			}
			if (inDouble) {
				out += ch;
				if (ch === '"') inDouble = false;
				continue;
			}
			if (ch === "'") {
				inSingle = true;
				out += ch;
			} else if (ch === '"') {
				inDouble = true;
				out += ch;
			} else if (ch === "?") {
				paramIndex++;
				out += `$${paramIndex}`;
			} else {
				out += ch;
			}
		}
		return out;
	}

	/** SQLite 惯用语法 → PG 语法 */
	static rewriteDialect(sql: string): string {
		let rewritten = PostgresDriver.rewritePlaceholders(sql.trim());

		// INSERT OR IGNORE INTO → INSERT INTO ... ON CONFLICT DO NOTHING
		rewritten = rewritten.replace(
			/^INSERT\s+OR\s+IGNORE\s+INTO/i,
			"INSERT INTO",
		);
		if (
			/^INSERT\s+INTO/i.test(rewritten) &&
			!/\bON\s+CONFLICT\b/i.test(rewritten)
		) {
			rewritten = rewritten.replace(/;\s*$/, "");
			if (/OR\s+IGNORE/i.test(sql)) {
				rewritten += " ON CONFLICT DO NOTHING";
			}
		}

		// INSERT OR REPLACE INTO t (c1, c2, ...) → INSERT INTO ... ON CONFLICT (c1) DO UPDATE SET c2=EXCLUDED.c2,...
		// PG 要求 ON CONFLICT 必须指定 arbiter（目标列/约束），取第一列（SQLite 语义中通常是主键）。
		const orReplace =
			/^INSERT\s+OR\s+REPLACE\s+INTO\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]+)\)/i.exec(
				rewritten,
			);
		if (orReplace) {
			rewritten = rewritten.replace(
				/^INSERT\s+OR\s+REPLACE\s+INTO/i,
				"INSERT INTO",
			);
			const columns = orReplace[2]
				.split(",")
				.map((c) => c.trim())
				.filter((c) => c.length > 0);
			if (columns.length > 0 && !/\bON\s+CONFLICT\b/i.test(rewritten)) {
				const arbiter = columns[0];
				const setClause = columns
					.slice(1)
					.map((c) => `${c} = EXCLUDED.${c}`)
					.join(", ");
				rewritten =
					rewritten.replace(/;\s*$/, "") +
					` ON CONFLICT (${arbiter}) DO UPDATE SET ${setClause}`;
			}
		}

		return rewritten;
	}

	// ── 结果归一化 ─────────────────────────────────────────────────────

	/** 依据 pg 返回的字段元数据（OID）把行转换为与 SQLite 一致的形态 */
	private normalizeRows<T extends Row>(fields: pg.FieldDef[], rows: T[]): T[] {
		if (fields.length === 0) return rows;
		for (const row of rows) {
			const mutable = row as Record<string, any>;
			for (const field of fields) {
				const value = mutable[field.name];
				if (value === null || value === undefined) continue;
				switch (field.dataTypeID) {
					case OID.BOOL:
						mutable[field.name] = value ? 1 : 0;
						break;
					case OID.TIMESTAMP:
					case OID.TIMESTAMPTZ:
						mutable[field.name] =
							value instanceof Date ? value.toISOString() : value;
						break;
					default:
						break;
				}
			}
		}
		return rows;
	}

	// ── 查询执行 ───────────────────────────────────────────────────────

	private async query<T extends Row>(
		sql: string,
		params?: any[],
	): Promise<{ rows: T[]; fields: pg.FieldDef[] }> {
		const rewritten = PostgresDriver.rewriteDialect(sql);
		const values = params || [];
		if (this.txClient) {
			const result = await this.txClient.query(rewritten, values);
			return { rows: result.rows as T[], fields: result.fields };
		}
		const result = await this.getPool().query(rewritten, values);
		return { rows: result.rows as T[], fields: result.fields };
	}

	async dbAll<T extends Row = Row>(sql: string, params?: any[]): Promise<T[]> {
		const { rows, fields } = await this.query<T>(sql, params);
		return this.normalizeRows(fields, rows);
	}

	async dbGet<T extends Row = Row>(
		sql: string,
		params?: any[],
	): Promise<T | undefined> {
		const { rows, fields } = await this.query<T>(sql, params);
		const normalized = this.normalizeRows(fields, rows);
		return normalized[0];
	}

	async dbRun(sql: string, params?: any[]): Promise<void> {
		await this.query(sql, params);
	}

	async transaction<T>(fn: (da: DataAccess) => Promise<T>): Promise<T> {
		const pool = this.getPool();
		const client = await pool.connect();
		try {
			await client.query("BEGIN");
			this.txClient = client;
			const result = await fn(this);
			await client.query("COMMIT");
			return result;
		} catch (err) {
			try {
				await client.query("ROLLBACK");
			} catch {
				// 连接可能已断开，忽略回滚失败
			}
			throw err;
		} finally {
			this.txClient = null;
			client.release();
		}
	}

	async reset(): Promise<void> {
		// 只清当前 search_path schema 的表（测试隔离：各测试文件独立 schema，互不干扰）
		// pi-lens-ignore: no-sql-in-code
		await this.query(
			`DO $$
	       DECLARE r RECORD;
	       BEGIN
	         FOR r IN (SELECT tablename FROM pg_tables WHERE schemaname = current_schema()) LOOP
	           EXECUTE 'DROP TABLE IF EXISTS ' || quote_ident(r.tablename) || ' CASCADE';
	         END LOOP;
	       END $$;`,
		);
	}

	async lastInsertId(): Promise<number> {
		throw new Error(
			"PostgresDriver does not support lastInsertId(); use a RETURNING clause instead.",
		);
	}
}
