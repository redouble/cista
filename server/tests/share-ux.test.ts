/**
 * 分享码生成 UX 测试：
 * 1. 非注册分享：邮箱选填提示（i18n 中英）
 * 2. 注册分享：cookie 记住/回填上次收件人邮箱 + 邮箱必填校验提示
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { v4 as uuidv4 } from "uuid";
import { dbRun, dbGet } from "../src/db/index.js";
import { config } from "../src/config.js";
import { getTranslations } from "../src/i18n/index.js";
import { setupTestDb, teardownTestDb } from "./helpers/setup.js";

let app: any;
let cookies: string[] = [];
let fileId = "";

beforeAll(async () => {
	process.env.NODE_ENV = "test";
	process.env.PORT = "0";
	(config.rateLimit as any).max = 1000;

	await setupTestDb("share-ux-test.db", "share-ux-files");
	const mod = await import("../src/index.js");
	app = mod.default;

	await request(app)
		.post("/api/auth/register")
		.send({ email: "share-ux@test.com", password: "Sh@reUx123", acceptTerms: true });
	const user = await dbGet("SELECT id FROM users WHERE email = ?", ["share-ux@test.com"]);
	expect(user).toBeTruthy();
	await dbRun("UPDATE users SET email_verified = 1 WHERE id = ?", [user!.id]);
	const login = await request(app)
		.post("/api/auth/login")
		.send({ email: "share-ux@test.com", password: "Sh@reUx123" });
	cookies = (login.headers["set-cookie"] as unknown as string[]) || [];
	expect(cookies.length).toBeGreaterThan(0);

	fileId = uuidv4();
	const now = new Date().toISOString();
	await dbRun(
		"INSERT INTO files (id, user_id, name, description, size, mime_type, storage_path, encrypted_key, encrypted_key_algorithm, file_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
		[
			fileId,
			user!.id,
			"share-ux.pdf",
			"",
			1024,
			"application/pdf",
			`${user!.id}/${fileId}_share-ux.pdf`,
			Buffer.from("test-key"),
			"rsa-4096",
			"",
			now,
			now,
		],
	);
});

afterAll(async () => {
	await teardownTestDb();
});

describe("分享码生成 UX（邮箱提示与记忆）", () => {
	it("文件详情页包含非注册分享的邮箱选填提示（默认隐藏，切换类型时显示）", async () => {
		const res = await request(app).get(`/files/${fileId}`).set("Cookie", cookies);
		expect(res.status).toBe(200);
		expect(res.text).toContain('id="email-hint"');
		expect(res.text).toContain("邮箱为选填");
		// 切换分享类型时联动提示
		expect(res.text).toContain("email-hint').classList.toggle");
	});

	it("英文环境下渲染英文选填提示", async () => {
		// 用户账户 locale 优先于 cookie；改库后需重新登录以刷新会话快照
		const user = await dbGet("SELECT id FROM users WHERE email = ?", ["share-ux@test.com"]);
		await dbRun("UPDATE users SET locale = 'en' WHERE id = ?", [user!.id]);
		const login = await request(app)
			.post("/api/auth/login")
			.send({ email: "share-ux@test.com", password: "Sh@reUx123" });
		const cookiesEn = (login.headers["set-cookie"] as unknown as string[]) || [];
		const res = await request(app).get(`/files/${fileId}`).set("Cookie", cookiesEn);
		expect(res.status).toBe(200);
		expect(res.text).toContain("Email is optional");
		await dbRun("UPDATE users SET locale = 'zh' WHERE id = ?", [user!.id]);
	});

	it("注册分享：通过 cookie 记住/回填上次收件人，且邮箱必填有明确提示", async () => {
		const res = await request(app).get(`/files/${fileId}`).set("Cookie", cookies);
		expect(res.status).toBe(200);
		expect(res.text).toContain("rememberRecipient");
		expect(res.text).toContain("recallRecipient");
		expect(res.text).toContain("cista_share_recipient");
		expect(res.text).toContain("recallRecipient();");
		expect(res.text).toContain("分享给注册用户时必须填写对方邮箱");
	});

	it("i18n 词条存在（中英）", () => {
		for (const k of ["share.email_optional_hint", "share.email_required_registered"]) {
			expect(getTranslations("zh")[k]).toBeTruthy();
			expect(getTranslations("en")[k]).toBeTruthy();
		}
	});
});
