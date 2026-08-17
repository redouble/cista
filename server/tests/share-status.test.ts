/**
 * 分享码下载状态测试：
 * 1. 迁移 v3 添加 last_downloaded_at 字段
 * 2. redeem 接口更新 download_count 和 last_downloaded_at
 * 3. 文件详情页渲染下载状态徽章
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { v4 as uuidv4 } from "uuid";
import { dbRun, dbGet } from "../src/db/index.js";
import { config } from "../src/config.js";
import { getTranslations } from "../src/i18n/index.js";
import { setupTestDb, teardownTestDb } from "./helpers/setup.js";
import { getStorage } from "../src/storage/index.js";

let app: any;
let cookies: string[] = [];
let fileId = "";
let shareCodeId = "";
const SHARE_CODE = "TESTCODE1";

beforeAll(async () => {
	process.env.NODE_ENV = "test";
	process.env.PORT = "0";
	(config.rateLimit as any).max = 1000;

	const { storagePath } = await setupTestDb("share-status-test.db", "share-status-files");
	const mod = await import("../src/index.js");
	app = mod.default;

	await request(app)
		.post("/api/auth/register")
		.send({ email: "status@test.com", password: "Status123", acceptTerms: true });
	const user = await dbGet("SELECT id FROM users WHERE email = ?", ["status@test.com"]);
	expect(user).toBeTruthy();
	await dbRun("UPDATE users SET email_verified = 1 WHERE id = ?", [user!.id]);
	const login = await request(app)
		.post("/api/auth/login")
		.send({ email: "status@test.com", password: "Status123" });
	cookies = (login.headers["set-cookie"] as unknown as string[]) || [];

	fileId = uuidv4();
	shareCodeId = uuidv4();
	const now = new Date().toISOString();
	const storagePathFile = `${user!.id}/${fileId}_test.bin`;

	// 写入存储文件
	await getStorage().save(storagePathFile, Buffer.from("encrypted-content"));

	await dbRun(
		"INSERT INTO files (id, user_id, name, description, size, mime_type, storage_path, encrypted_key, encrypted_key_algorithm, file_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
		[fileId, user!.id, "test.bin", "", 17, "application/octet-stream", storagePathFile, Buffer.from("dek"), "rsa-4096", "", now, now],
	);

	await dbRun(
		"INSERT INTO share_codes (id, file_id, code, created_by, share_type, target_email, encrypted_dek, temp_private_key_encrypted, expires_at, max_downloads, download_count, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?)",
		[shareCodeId, fileId, SHARE_CODE, user!.id, "unregistered", "", Buffer.from("dek"), Buffer.from(""), "", 5, now],
	);
});

afterAll(async () => {
	await teardownTestDb();
});

describe("分享码下载状态", () => {
	it("初始状态：文件详情页显示待下载徽章", async () => {
		const res = await request(app).get(`/files/${fileId}`).set("Cookie", cookies);
		expect(res.status).toBe(200);
		expect(res.text).toContain("待下载");
		expect(res.text).not.toContain("已下载");
	});

	it("redeem 后：download_count 和 last_downloaded_at 更新", async () => {
		const res = await request(app)
			.post("/api/shares/redeem")
			.send({ code: SHARE_CODE });
		expect(res.status).toBe(200);
		expect(res.body.success).toBe(true);

		const share = await dbGet("SELECT download_count, last_downloaded_at FROM share_codes WHERE id = ?", [shareCodeId]);
		expect(share!.download_count).toBe(1);
		expect(share!.last_downloaded_at).toBeTruthy();
	});

	it("redeem 后：文件详情页显示已下载徽章和时间", async () => {
		const res = await request(app).get(`/files/${fileId}`).set("Cookie", cookies);
		expect(res.status).toBe(200);
		expect(res.text).toContain("已下载");
		expect(res.text).toContain("bg-green-100");
	});

	it("i18n 词条存在（中英）", () => {
		for (const k of ["share.downloaded", "share.pending_download"]) {
			expect(getTranslations("zh")[k]).toBeTruthy();
			expect(getTranslations("en")[k]).toBeTruthy();
		}
	});
});
