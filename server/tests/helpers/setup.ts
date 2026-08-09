/**
 * 测试双跑共享工具（T-105）
 *
 * 通过环境变量 TEST_DB 选择驱动：
 *   - 默认 / TEST_DB=sqlite   → 本地 SQLite 文件（无需外部服务）
 *   - TEST_DB=postgres        → 连接 TEST_DATABASE_URL（默认 postgres://postgres@localhost:5432/cista_test）
 *
 * PostgreSQL 并行隔离：每个测试文件通过 dbFileName 生成独立 schema（search_path），
 * reset() 只清当前 schema 的表，测试文件之间互不干扰。
 *
 * 用法：
 *   TEST_DB=postgres npx vitest run
 */
import { config } from '../../src/config.js';
import { initDb, resetDb, getDb } from '../../src/db/index.js';
import { runMigrations } from '../../src/db/migrate.js';
import fs from 'fs';
import path from 'path';

export const USE_POSTGRES = process.env.TEST_DB === 'postgres';
export const TEST_PG_URL =
  process.env.TEST_DATABASE_URL || 'postgres://postgres@localhost:5432/cista_test';

/** 从 db 文件名生成合法 PG schema 名（如 integration-test.db → integration_test） */
function schemaNameFromDbFile(dbFileName: string): string {
  return dbFileName.replace(/\.db$/, '').replace(/[^A-Za-z0-9_]/g, '_');
}

/** 构造带 search_path 的连接字符串（每个测试文件独立 schema） */
function pgUrlForSchema(schema: string): string {
  const base = TEST_PG_URL.split('?')[0];
  return `${base}?options=--search_path%3D${encodeURIComponent(schema)}`;
}

/**
 * 初始化测试数据库并跑迁移。
 * @param dbFileName   SQLite 数据库文件名 / PG schema 名来源（每个测试文件必须唯一）
 * @param storageDir   测试存储目录名
 * @returns 存储目录绝对路径（teardown 时清理用）
 */
export async function setupTestDb(
  dbFileName = 'test.db',
  storageDirName = 'test-files'
): Promise<{ storagePath: string; dbPath: string }> {
  // 先关闭可能存在的旧连接，避免文件被占用
  await resetDb();

  const dbPath = path.join(process.cwd(), 'data', dbFileName);
  const storagePath = path.join(process.cwd(), 'data', storageDirName);

  if (USE_POSTGRES) {
    (config.database as any).type = 'postgres';
    (config.database as any).url = pgUrlForSchema(schemaNameFromDbFile(dbFileName));
  } else {
    if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
    (config.database as any).type = 'sqlite';
    (config.database as any).url = dbPath;
  }

  if (!fs.existsSync(storagePath)) {
    fs.mkdirSync(storagePath, { recursive: true });
  }
  (config.storage as any).localPath = storagePath;

  await initDb();

  // 清空当前 schema 的全部表，保证测试幂等（SQLite 已通过删文件实现）
  if (USE_POSTGRES) {
    await getDb().reset();
  }

  await runMigrations();
  return { storagePath, dbPath };
}

/** 关闭连接并清理测试产物 */
export async function teardownTestDb(storagePath: string, dbPath: string): Promise<void> {
  await resetDb();
  if (fs.existsSync(storagePath)) {
    fs.rmSync(storagePath, { recursive: true, force: true });
  }
  if (!USE_POSTGRES && fs.existsSync(dbPath)) {
    fs.unlinkSync(dbPath);
  }
}
