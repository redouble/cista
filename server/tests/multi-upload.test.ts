/**
 * 多文件上传测试：
 * 1. 上传页面支持一次选择多个文件（input multiple）
 * 2. 上传页面支持拖拽多个文件（handleDrop 读取 dataTransfer.files 全部文件）
 * 3. 文件队列 UI（逐个加密上传、单项状态、移除/清空）
 * 4. 连续多文件上传 API 均成功且互不影响（每个文件独立 DEK）
 * 5. i18n 中英词条
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { dbGet, dbRun } from "../src/db/index.js";
import { config } from "../src/config.js";
import { getTranslations } from "../src/i18n/index.js";
import { setupTestDb, teardownTestDb } from "./helpers/setup.js";

let app: any;
let cookies: string[] = [];

beforeAll(async () => {
	process.env.NODE_ENV = "test";
	process.env.PORT = "0";
	(config.rateLimit as any).max = 1000;

	await setupTestDb("multi-upload-test.db", "multi-upload-files");
	const mod = await import("../src/index.js");
	app = mod.default;

	await request(app)
		.post("/api/auth/register")
		.send({ email: "multi@test.com", password: "MultiUp123", acceptTerms: true });
	const user = await dbGet("SELECT id FROM users WHERE email = ?", ["multi@test.com"]);
	expect(user).toBeTruthy();
	await dbRun("UPDATE users SET email_verified = 1 WHERE id = ?", [user!.id]);
	const login = await request(app)
		.post("/api/auth/login")
		.send({ email: "multi@test.com", password: "MultiUp123" });
	cookies = (login.headers["set-cookie"] as unknown as string[]) || [];
	expect(cookies.length).toBeGreaterThan(0);

	// 上传需要 hasKeyMiddleware：先登记公钥
	const pem = `-----BEGIN PUBLIC KEY-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAwLkNRvETL4bR6oKSEd5R\nz0EoRg8V3HG9sJ8mFn3FJ42aDv1rT5Zx7QIDAQAB\n-----END PUBLIC KEY-----`;
	await request(app)
		.post("/api/keys/upload")
		.set("Cookie", cookies)
		.send({ publicKey: pem, algorithm: "rsa-4096" });
});

afterAll(async () => {
	await teardownTestDb();
});

describe("上传页面多文件支持", () => {
	it("文件选择框支持多选（multiple 属性）", async () => {
		const res = await request(app).get("/files/upload").set("Cookie", cookies);
		expect(res.status).toBe(200);
		expect(res.text).toContain('id="file-input"');
		// input 必须带 multiple 才能一次选择多个文件
		expect(res.text).toMatch(/id="file-input"[^>]*multiple/);
	});

	it("拖拽处理读取全部拖入文件（非仅第一个）", async () => {
		const res = await request(app).get("/files/upload").set("Cookie", cookies);
		expect(res.status).toBe(200);
		// handleDrop 将 dataTransfer.files 整体加入队列
		expect(res.text).toContain("handleDrop(event)");
		expect(res.text).toContain("event.dataTransfer.files");
		expect(res.text).toContain("addFiles(event.dataTransfer.files)");
		// 旧版只取 files[0] 的写法不应再存在
		expect(res.text).not.toContain("dataTransfer.files[0]");
	});

	it("文件队列 UI：逐项状态、移除与清空", async () => {
		const res = await request(app).get("/files/upload").set("Cookie", cookies);
		expect(res.status).toBe(200);
		// 队列遍历渲染
		expect(res.text).toContain("x-for=\"(item, idx) in queue\"");
		// 单项状态标记
		expect(res.text).toContain("item.status === 'pending'");
		expect(res.text).toContain("item.status === 'done'");
		expect(res.text).toContain("item.status === 'error'");
		// 移除与清空
		expect(res.text).toContain("removeFile(idx)");
		expect(res.text).toContain("clearQueue()");
		// 批量上传按钮文案（>1 个文件时显示数量）
		expect(res.text).toContain("uploadLabel()");
	});

	it("数量限制：一次最多 100 个文件（超限截断并提示）", async () => {
		const res = await request(app).get("/files/upload").set("Cookie", cookies);
		expect(res.status).toBe(200);
		// 上限常量与截断逻辑
		expect(res.text).toContain("MAX_FILES_PER_BATCH = 100");
		expect(res.text).toContain("MAX_FILES_PER_BATCH - this.queue.length");
		expect(res.text).toContain("files.slice(0, remaining)");
		// 超限提示走 toast
		expect(res.text).toContain("TXT.maxFilesLimit");
		// 页面提示文案含数量上限
		expect(res.text).toContain("最多 100 个");
	});

	it("英文环境下渲染英文多文件文案", async () => {
		const user = await dbGet("SELECT id FROM users WHERE email = ?", ["multi@test.com"]);
		await dbRun("UPDATE users SET locale = 'en' WHERE id = ?", [user!.id]);
		const login = await request(app)
			.post("/api/auth/login")
			.send({ email: "multi@test.com", password: "MultiUp123" });
		const enCookies = (login.headers["set-cookie"] as unknown as string[]) || [];

		const res = await request(app).get("/files/upload").set("Cookie", enCookies);
		expect(res.status).toBe(200);
		expect(res.text).toContain("Drop files here or click to select");
		expect(res.text).toContain("You can select or drag multiple files at once");

		// 还原 locale，避免影响后续用例
		await dbRun("UPDATE users SET locale = 'zh' WHERE id = ?", [user!.id]);
	});
});

describe("多文件连续上传 API", () => {
	it("连续上传 3 个文件全部成功且列表完整", async () => {
		const names = ["batch-a.txt", "batch-b.txt", "batch-c.txt"];
		for (let i = 0; i < names.length; i++) {
			const res = await request(app)
				.post("/api/files/upload")
				.set("Cookie", cookies)
				.field("encryptedKey", Buffer.from(`dek-${i}`).toString("base64"))
				.field("encryptedKeyAlgorithm", "rsa-4096")
				.field("fileName", names[i])
				.field("description", "batch upload")
				.attach("file", Buffer.from(`content-${i}`), names[i]);
			expect(res.status).toBe(200);
			expect(res.body.success).toBe(true);
			expect(res.body.file.name).toBe(names[i]);
		}

		const list = await request(app).get("/api/files").set("Cookie", cookies);
		expect(list.status).toBe(200);
		const listNames = list.body.files.map((f: any) => f.name);
		for (const n of names) expect(listNames).toContain(n);
	});

	it("批量中单个文件超限不影响其它文件上传", async () => {
		// 临时把单文件上限调低到 1KB
		await dbRun(
			"INSERT OR REPLACE INTO system_config (key, value) VALUES (?, ?)",
			["max_file_size", "1024"],
		);

		const tooBig = await request(app)
			.post("/api/files/upload")
			.set("Cookie", cookies)
			.field("encryptedKey", Buffer.from("dek-big").toString("base64"))
			.field("fileName", "batch-big.bin")
			.attach("file", Buffer.alloc(2048, 1), "batch-big.bin");
		expect(tooBig.status).toBe(413);

		// 同批次的小文件仍然成功
		const ok = await request(app)
			.post("/api/files/upload")
			.set("Cookie", cookies)
			.field("encryptedKey", Buffer.from("dek-small").toString("base64"))
			.field("fileName", "batch-small.txt")
			.attach("file", Buffer.from("small"), "batch-small.txt");
		expect(ok.status).toBe(200);

		// 恢复
		await dbRun(
			"INSERT OR REPLACE INTO system_config (key, value) VALUES (?, ?)",
			["max_file_size", "1073741824"],
		);
	});
});

describe("多文件上传 i18n 词条", () => {
	it("中英词条齐全", () => {
		const keys = [
			"file.drop_multi",
			"file.multi_hint",
			"file.max_files_limit",
			"file.upload_n",
			"file.queue_count",
			"file.clear_all",
			"file.remove",
			"file.status_pending",
			"file.status_done",
			"file.status_failed",
			"file.processing",
			"file.upload_batch_success",
			"file.upload_batch_partial",
		];
		for (const k of keys) {
			expect(getTranslations("zh")[k], `zh missing: ${k}`).toBeTruthy();
			expect(getTranslations("en")[k], `en missing: ${k}`).toBeTruthy();
		}
	});
});
