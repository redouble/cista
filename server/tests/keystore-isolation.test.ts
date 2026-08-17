/**
 * 私钥 IndexedDB 用户隔离测试（修复：兑换分享码提示"未找到私钥"）
 *
 * 根因：浏览器 IndexedDB cista-keys 库中原以固定 id "private-key" 全局存储私钥，
 * 同一浏览器多账户互相覆盖；且兑换页解密失败后被"未找到私钥"错误覆盖真实原因。
 * 修复：私钥按用户隔离（id: "private-key:<userId>"）+ 旧记录指纹校验迁移 + 精确错误提示。
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { readFileSync } from "fs";
import { join } from "path";
import { dbRun, dbGet } from "../src/db/index.js";
import { config } from "../src/config.js";
import { getTranslations } from "../src/i18n/index.js";
import { setupTestDb, teardownTestDb } from "./helpers/setup.js";

let app: any;
const VIEW_DIR = join(__dirname, "..", "src", "views");

function view(name: string): string {
	return readFileSync(join(VIEW_DIR, name), "utf-8");
}

async function registerAndLogin(email: string) {
	await request(app)
		.post("/api/auth/register")
		.send({ email, password: "Test1234", acceptTerms: true });
	const user = await dbGet("SELECT id FROM users WHERE email = ?", [email]);
	expect(user).toBeTruthy();
	await dbRun("UPDATE users SET email_verified = 1 WHERE id = ?", [user!.id]);
	const login = await request(app)
		.post("/api/auth/login")
		.send({ email, password: "Test1234" });
	const cookies = (login.headers["set-cookie"] as unknown as string[]) || [];
	expect(cookies.length).toBeGreaterThan(0);
	return { userId: user!.id as string, cookies };
}

beforeAll(async () => {
	process.env.NODE_ENV = "test";
	process.env.PORT = "0";
	(config.rateLimit as any).max = 1000;

	await setupTestDb("keystore-isolation-test.db", "keystore-isolation-files");
	const mod = await import("../src/index.js");
	app = mod.default;
});

afterAll(async () => {
	await teardownTestDb();
});

describe("私钥 IndexedDB 用户隔离（keystore）", () => {
	it("登录用户页面注入 CistaKeystore 且槽位为 private-key:<userId>", async () => {
		const u = await registerAndLogin("ks-a@test.com");
		const res = await request(app).get("/shares/redeem").set("Cookie", u.cookies);
		expect(res.status).toBe(200);
		expect(res.text).toContain("window.CistaKeystore");
		expect(res.text).toContain(`const userId = '${u.userId}'`);
		expect(res.text).toContain("'private-key:' + userId");
	});

	it("同一浏览器两个账户注入各自专属槽位（互不覆盖）", async () => {
		const a = await registerAndLogin("ks-b1@test.com");
		const b = await registerAndLogin("ks-b2@test.com");
		const ra = await request(app).get("/shares/redeem").set("Cookie", a.cookies);
		const rb = await request(app).get("/shares/redeem").set("Cookie", b.cookies);
		expect(ra.status).toBe(200);
		expect(rb.status).toBe(200);
		expect(ra.text).toContain(`const userId = '${a.userId}'`);
		expect(rb.text).toContain(`const userId = '${b.userId}'`);
		expect(ra.text).not.toContain(`const userId = '${b.userId}'`);
	});

	it("匿名访问注入 userId = null，页面正常渲染", async () => {
		const res = await request(app).get("/shares/redeem");
		expect(res.status).toBe(200);
		expect(res.text).toContain("const userId = null;");
	});

	it("keystore 提供：旧记录回退、指纹校验迁移、用户槽位写入", () => {
		const ks = view("partials/keystore.ejs");
		expect(ks).toContain("LEGACY_ID = 'private-key'");
		expect(ks).toContain("readPrivateKeyRecord");
		expect(ks).toContain("verifyAndMigrateLegacy");
		expect(ks).toContain("/api/keys/mine");
		expect(ks).toContain("storePrivateKey");
		expect(ks).toContain("id: SLOT_ID");
	});

	it("兑换/详情页改用 CistaKeystore，移除本地实现与错误覆盖", () => {
		const redeem = view("shares-redeem.ejs");
		expect(redeem).toContain("CistaKeystore.getPrivateKey");
		expect(redeem).not.toContain("async function getPrivateKey()");
		// 修复前：解密失败的真实错误被"未找到私钥"覆盖
		expect(redeem).not.toContain("key.import_prompt_download");

		const detail = view("file-detail.ejs");
		expect(detail).toContain("CistaKeystore.getPrivateKey");
		expect(detail).not.toContain("async function getPrivateKey()");
		expect((detail.match(/CistaKeystore\.getPrivateKey/g) || []).length).toBe(2);
	});

	it("keys-generate 写入委托 CistaKeystore；files/dashboard 读取走用户槽位", () => {
		const gen = view("keys-generate.ejs");
		expect(gen).toContain("CistaKeystore.storePrivateKey");
		expect(gen).not.toContain("id: 'private-key'");

		const files = view("files.ejs");
		expect(files).toContain("CistaKeystore.readPrivateKeyRecord");
		expect(files).toContain("CistaKeystore.decryptPrivateKeyRecord");
		expect(files).not.toContain("get('private-key')");

		const dash = view("dashboard.ejs");
		expect(dash).toContain("CistaKeystore.hasPrivateKey");
		expect(dash).not.toContain("get('private-key')");
	});

	it("i18n 提供新增错误词条（中英双语）", () => {
		const keys = [
			"key.keystore_no_account",
			"key.keystore_not_found",
			"key.keystore_wrong_password",
			"key.keystore_foreign_key",
		];
		for (const k of keys) {
			expect(getTranslations("zh")[k]).toBeTruthy();
			expect(getTranslations("en")[k]).toBeTruthy();
		}
	});
});
