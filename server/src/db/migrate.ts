import "dotenv/config";
import { config } from "../config.js";
import fs from "fs";
import type { DataAccess } from "./types.js";
import { getDb } from "./index.js";

/**
 * 版本化迁移机制（T-104）
 *
 * - 迁移按 version 升序执行，每条在独立事务中运行并记录到 schema_migrations 表
 * - 老库兼容：v1 baseline 采用幂等写法（CREATE TABLE IF NOT EXISTS + 条件 ALTER），
 *   首次执行会自动建表；已存在的旧库同样安全
 * - 方言感知：列检测在 SQLite 走 PRAGMA、PostgreSQL 走 information_schema
 */

interface Migration {
	version: number;
	name: string;
	up: (da: DataAccess) => Promise<void>;
}

/** 获取表的所有列名（方言感知） */
async function tableColumns(da: DataAccess, table: string): Promise<string[]> {
	if (da.dialect === "sqlite") {
		const rows = await da.dbAll<{ name: string }>(
			`PRAGMA table_info(${table})`,
		);
		return rows.map((r) => r.name);
	}
	const rows = await da.dbAll<{ column_name: string }>(
		"SELECT column_name FROM information_schema.columns WHERE table_name = ? ORDER BY ordinal_position",
		[table],
	);
	return rows.map((r) => r.column_name);
}

/** v1: 初始 schema（对应旧版 migrate.ts 的全部建表逻辑） */
async function baseline(da: DataAccess): Promise<void> {
	// Ensure file storage directory exists
	if (!fs.existsSync(config.storage.localPath)) {
		fs.mkdirSync(config.storage.localPath, { recursive: true });
	}

	// BLOB → BYTEA（PostgreSQL 方言）
	const blobType = da.dialect === "postgres" ? "BYTEA" : "BLOB";

	await da.dbRun(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      display_name TEXT DEFAULT '',
      role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user', 'admin')),
      is_active INTEGER NOT NULL DEFAULT 1,
      locale TEXT DEFAULT 'zh',
      email_verified INTEGER NOT NULL DEFAULT 0,
      email_verification_token TEXT DEFAULT '',
      email_verification_expires TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

	// Migration: add email verification columns to existing users table
	const existingColumns = await tableColumns(da, "users");
	const columnJustAdded = !existingColumns.includes("email_verified");
	if (columnJustAdded) {
		await da.dbRun(
			"ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0",
		);
	}
	if (!existingColumns.includes("email_verification_token")) {
		await da.dbRun(
			"ALTER TABLE users ADD COLUMN email_verification_token TEXT DEFAULT ''",
		);
	}
	if (!existingColumns.includes("email_verification_expires")) {
		await da.dbRun(
			"ALTER TABLE users ADD COLUMN email_verification_expires TEXT DEFAULT ''",
		);
	}
	// Auto-verify existing users who were created before email verification feature
	if (columnJustAdded) {
		const count = await da.dbGet<{ cnt: number }>(
			"SELECT COUNT(*) as cnt FROM users WHERE email_verified = 0",
		);
		const n = count?.cnt || 0;
		if (n > 0) {
			await da.dbRun(
				"UPDATE users SET email_verified = 1 WHERE email_verified = 0",
			);
			console.log(`  → Auto-verified ${n} existing user(s)`);
		}
	}

	await da.dbRun(`
    CREATE TABLE IF NOT EXISTS user_keys (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      public_key TEXT NOT NULL,
      algorithm TEXT NOT NULL CHECK(algorithm IN ('rsa-4096', 'ecc-x25519')),
      fingerprint TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

	await da.dbRun(`
    CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      size INTEGER NOT NULL,
      mime_type TEXT DEFAULT 'application/octet-stream',
      storage_path TEXT NOT NULL,
      encrypted_key ${blobType} NOT NULL,
      encrypted_key_algorithm TEXT NOT NULL,
      file_hash TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

	await da.dbRun(`
    CREATE TABLE IF NOT EXISTS share_codes (
      id TEXT PRIMARY KEY,
      file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      code TEXT NOT NULL UNIQUE,
      created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      share_type TEXT NOT NULL DEFAULT 'registered' CHECK(share_type IN ('registered', 'unregistered')),
      target_email TEXT DEFAULT '',
      encrypted_dek ${blobType} NOT NULL,
      temp_private_key_encrypted ${blobType} DEFAULT '',
      expires_at TEXT DEFAULT '',
      max_downloads INTEGER NOT NULL DEFAULT 5,
      download_count INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    )
  `);

	await da.dbRun(`
    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `);

	await da.dbRun(`
    CREATE TABLE IF NOT EXISTS system_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `);

	// Insert default system config (env vars take precedence, then fall back to hardcoded defaults)
	const defaults: Array<[string, string]> = [
		["max_file_size", process.env.MAX_FILE_SIZE || "1073741824"],
		["share_code_length", process.env.SHARE_CODE_LENGTH || "8"],
		["share_code_expiry_days", process.env.SHARE_CODE_EXPIRY_DAYS || "7"],
		["share_code_max_downloads", process.env.SHARE_CODE_MAX_DOWNLOADS || "5"],
		[
			"default_storage_per_user",
			process.env.DEFAULT_STORAGE_PER_USER || "1073741824",
		],
	];
	for (const [key, value] of defaults) {
		// INSERT OR IGNORE 由 PG 驱动自动翻译为 ON CONFLICT DO NOTHING
		await da.dbRun(
			"INSERT OR IGNORE INTO system_config (key, value) VALUES (?, ?)",
			[key, value],
		);
	}
}

/** v2: files 表记录上传时加密 DEK 所用公钥的指纹（用于识别密钥更换后无法解密的旧文件） */
async function addFileKeyFingerprint(da: DataAccess): Promise<void> {
	const cols = await tableColumns(da, "files");
	if (!cols.includes("key_fingerprint")) {
		await da.dbRun(
			"ALTER TABLE files ADD COLUMN key_fingerprint TEXT DEFAULT ''",
		);
	}
}

/** v3: share_codes 表记录最近一次下载时间（用于文件详情页展示下载状态） */
async function addShareLastDownloadedAt(da: DataAccess): Promise<void> {
	const cols = await tableColumns(da, "share_codes");
	if (!cols.includes("last_downloaded_at")) {
		await da.dbRun(
			"ALTER TABLE share_codes ADD COLUMN last_downloaded_at TEXT DEFAULT ''",
		);
	}
}

/** v4: 文件夹支持 — folders 表 + files.folder_id（空串表示根目录） */
async function addFolders(da: DataAccess): Promise<void> {
	await da.dbRun(`
    CREATE TABLE IF NOT EXISTS folders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      parent_id TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
	const cols = await tableColumns(da, "files");
	if (!cols.includes("folder_id")) {
		await da.dbRun(
			"ALTER TABLE files ADD COLUMN folder_id TEXT DEFAULT ''",
		);
	}
}

/** v5: 白板实时协作 — whiteboards / whiteboard_members / whiteboard_updates（服务端仅存密文） */
async function addWhiteboards(da: DataAccess): Promise<void> {
	const blobType = da.dialect === "postgres" ? "BYTEA" : "BLOB";
	await da.dbRun(`
    CREATE TABLE IF NOT EXISTS whiteboards (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE,
      encrypted_dek ${blobType} NOT NULL,
      encrypted_dek_algorithm TEXT NOT NULL DEFAULT 'rsa-4096',
      max_members INTEGER NOT NULL DEFAULT 5,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
	await da.dbRun(`
    CREATE TABLE IF NOT EXISTS whiteboard_members (
      id TEXT PRIMARY KEY,
      whiteboard_id TEXT NOT NULL REFERENCES whiteboards(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      encrypted_dek ${blobType} NOT NULL,
      joined_at TEXT NOT NULL
    )
  `);
	// 自增 id 即全局顺序号：SQLite 用 AUTOINCREMENT，PostgreSQL 用 SERIAL
	const pkCol =
		da.dialect === "postgres"
			? "id SERIAL PRIMARY KEY"
			: "id INTEGER PRIMARY KEY AUTOINCREMENT";
	await da.dbRun(`
    CREATE TABLE IF NOT EXISTS whiteboard_updates (
      ${pkCol},
      whiteboard_id TEXT NOT NULL REFERENCES whiteboards(id) ON DELETE CASCADE,
      encrypted_update ${blobType} NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `);
}

/** 全部迁移（按 version 升序；新增迁移在此追加） */
const migrations: Migration[] = [
	{ version: 1, name: "baseline", up: baseline },
	{ version: 2, name: "files_key_fingerprint", up: addFileKeyFingerprint },
	{ version: 3, name: "share_last_downloaded_at", up: addShareLastDownloadedAt },
	{ version: 4, name: "folders", up: addFolders },
	{ version: 5, name: "whiteboards", up: addWhiteboards },
];

/**
 * 执行所有未应用的迁移。
 * 返回本次应用的迁移名列表（无新迁移时为空数组）。
 */
export async function runMigrations(): Promise<string[]> {
	const da = getDb();

	await da.dbRun(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    )
  `);

	const appliedRows = await da.dbAll<{ version: number }>(
		"SELECT version FROM schema_migrations",
	);
	const applied = new Set(appliedRows.map((r) => r.version));
	const appliedNames: string[] = [];

	const pending = migrations
		.filter((m) => !applied.has(m.version))
		.sort((a, b) => a.version - b.version);
	for (const m of pending) {
		await da.transaction(async (tx) => {
			await m.up(tx);
			await tx.dbRun(
				"INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
				[m.version, m.name, new Date().toISOString()],
			);
		});
		appliedNames.push(`${m.version}:${m.name}`);
		console.log(`  → Migration ${m.version} (${m.name}) applied`);
	}

	console.log("✅ Database migrations completed successfully.");
	return appliedNames;
}
