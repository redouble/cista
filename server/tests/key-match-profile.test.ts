/**
 * 个人设置页「账号与浏览器密钥匹配状态」测试
 *
 * 需求：在个人设置页醒目显示当前登录账号与当前浏览器所存密钥是否匹配，
 * 帮助用户判断是否需要重新生成密钥。
 *
 * 实现：
 * - keystore（CistaKeystore）新增 inspectKeyMatch（无需密码探测线索）与
 *   verifyKeyMatch（密码仅在本地解密私钥 → 推导公钥指纹 → 与服务端账号公钥指纹比较）
 * - profile.ejs 顶部状态横幅：未配置公钥 / 浏览器无私钥 / 待验证 / 匹配 / 不匹配 / 密码错误
 * - i18n 中英词条 key.match_*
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
let testDbPath = "";
let testStoragePath = "";
let cookies: string[] = [];
let userId = "";

const VIEW_DIR = join(__dirname, "..", "src", "views");

const PEM_A = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAwLkNRvETL4bR6oKSEd5R
z0EoRg8V3HG9sJ8mFn3FJ42aDv1rT5Zx7QIDAQAB
-----END PUBLIC KEY-----`;

function view(name: string): string {
	return readFileSync(join(VIEW_DIR, name), "utf-8");
}

/** 提取 keystore 中指定函数的源码块（至下一个顶层函数边界或 return 对象） */
function keystoreFunctionSource(src: string, name: string): string {
	const start = src.indexOf(`async function ${name}(`);
	expect(start).toBeGreaterThan(-1);
	const rest = src.slice(start);
	const end = rest.indexOf("\n    async function ", 10);
	const boundary = end === -1 ? rest.length : end;
	return rest.slice(0, boundary);
}

beforeAll(async () => {
	process.env.NODE_ENV = "test";
	process.env.PORT = "0";
	(config.rateLimit as any).max = 1000;

	const r = await setupTestDb("key-match-profile-test.db", "key-match-profile-files");
	testDbPath = r.dbPath;
	testStoragePath = r.storagePath;

	const mod = await import("../src/index.js");
	app = mod.default;

	const email = "keymatchprofile@test.com";
	await request(app)
		.post("/api/auth/register")
		.send({ email, password: "KeyMatch123", acceptTerms: true });
	const user = await dbGet<{ id: string }>("SELECT id FROM users WHERE email = ?", [email]);
	expect(user).toBeTruthy();
	userId = user!.id;
	await dbRun("UPDATE users SET email_verified = 1 WHERE id = ?", [userId]);
	const login = await request(app)
		.post("/api/auth/login")
		.send({ email, password: "KeyMatch123" });
	cookies = (login.headers["set-cookie"] as unknown as string[]) || [];
	expect(cookies.length).toBeGreaterThan(0);
});

afterAll(async () => {
	await teardownTestDb(testStoragePath, testDbPath);
});

describe("profile 密钥匹配状态横幅", () => {
	it("未上传公钥时渲染匹配状态卡片并标记 data-has-server-key=false", async () => {
		const res = await request(app).get("/profile").set("Cookie", cookies);
		expect(res.status).toBe(200);
		expect(res.text).toContain('id="key-match-card"');
		expect(res.text).toContain('data-state="loading"');
		expect(res.text).toContain('data-has-server-key="false"');
		expect(res.text).toContain('data-server-fingerprint=""');
		// 初始状态与操作按钮元素
		expect(res.text).toContain('id="key-match-verify-btn"');
		expect(res.text).toContain('id="key-match-generate-link"');
		expect(res.text).toContain('id="key-match-import-link"');
		expect(res.text).toContain('id="key-match-upload-link"');
		expect(res.text).toContain('id="key-match-fps"');
		expect(res.text).toContain('id="key-match-local-fp"');
		expect(res.text).toContain('id="key-match-server-fp"');
		// 卡片位于页面最上方（h1 之后、账号信息卡片之前，保证醒目）
		const cardPos = res.text.indexOf('id="key-match-card"');
		const accountPos = res.text.indexOf("账户信息");
		expect(cardPos).toBeGreaterThan(-1);
		expect(accountPos).toBeGreaterThan(cardPos);
		// 中文文案与标题
		expect(res.text).toContain("账号与浏览器密钥匹配状态");
		expect(res.text).toContain("验证匹配");
		expect(res.text).toContain("正在检查密钥匹配状态");
	});

	it("profile 页面脚本复用 CistaKeystore 探测与验证，密码走密文模态", async () => {
		const res = await request(app).get("/profile").set("Cookie", cookies);
		expect(res.status).toBe(200);
		expect(res.text).toContain("CistaKeystore.inspectKeyMatch()");
		expect(res.text).toContain("CistaKeystore.verifyKeyMatch(password)");
		expect(res.text).toContain("promptPassword(TXT.passwordPrompt)");
		expect(res.text).not.toContain("prompt('");
		// 全部结果分支均有处理
		for (const s of ["match", "mismatch", "wrong_password", "not_found", "no_server_key"]) {
			expect(res.text).toContain(`r.status === '${s}'`);
		}
		// 提示无需重新生成 / 重新生成的备份提醒
		expect(res.text).toContain("无需重新生成密钥");
		expect(res.text).toContain("请先导出备份");
	});

	it("上传公钥后 data-has-server-key=true 且带服务端指纹", async () => {
		const up = await request(app)
			.post("/api/keys/upload")
			.set("Cookie", cookies)
			.send({ publicKey: PEM_A, algorithm: "rsa-4096" });
		expect(up.status).toBe(200);
		expect(up.body.success).toBe(true);
		const fp = up.body.fingerprint as string;

		const res = await request(app).get("/profile").set("Cookie", cookies);
		expect(res.status).toBe(200);
		expect(res.text).toContain('data-has-server-key="true"');
		expect(res.text).toContain(`data-server-fingerprint="${fp}"`);
	});

	it("英文 locale 渲染英文匹配状态文案", async () => {
		const switchRes = await request(app)
			.post("/api/locale")
			.set("Cookie", cookies)
			.send({ locale: "en" });
		expect(switchRes.status).toBe(200);
		const newCookies = (switchRes.headers["set-cookie"] as unknown as string[]) || cookies;

		try {
			const res = await request(app).get("/profile").set("Cookie", newCookies);
			expect(res.status).toBe(200);
			expect(res.text).toContain("Account &amp; Browser Key Match Status");
			expect(res.text).toContain("Verify Match");
			expect(res.text).toContain("Checking key match status");
		} finally {
			const back = await request(app)
				.post("/api/locale")
				.set("Cookie", newCookies)
				.send({ locale: "zh" });
			const backCookies = (back.headers["set-cookie"] as unknown as string[]) || newCookies;
			cookies = backCookies;
		}
	});
});

describe("keystore 匹配验证逻辑", () => {
	it("导出 inspectKeyMatch / verifyKeyMatch / fingerprintFromPkcs8", () => {
		const ks = view("partials/keystore.ejs");
		expect(ks).toContain("async function inspectKeyMatch()");
		expect(ks).toContain("async function verifyKeyMatch(password)");
		expect(ks).toContain("fingerprintFromPkcs8,");
		expect(ks).toContain("inspectKeyMatch,");
		expect(ks).toContain("verifyKeyMatch,");
	});

	it("inspectKeyMatch 无需密码，区分本用户槽位与旧版回退记录", () => {
		const ks = view("partials/keystore.ejs");
		const fn = keystoreFunctionSource(ks, "inspectKeyMatch");
		expect(fn).not.toContain("decryptRecordBytes");
		expect(fn).not.toContain("promptPassword");
		expect(fn).toContain("fetch('/api/keys/mine')");
		expect(fn).toContain("res.status === 404");
		expect(fn).toContain("source: own ? 'own' : (legacy ? 'legacy' : null)");
	});

	it("verifyKeyMatch 本地解密并精确比较指纹，返回各状态", () => {
		const ks = view("partials/keystore.ejs");
		const fn = keystoreFunctionSource(ks, "verifyKeyMatch");
		// 先取服务端指纹，再本地解密与推导
		expect(fn).toContain("fetch('/api/keys/mine')");
		expect(fn).toContain("decryptRecordBytes(stored, password)");
		expect(fn).toContain("fingerprintFromPkcs8(rawPkcs8)");
		expect(fn).toContain("const matched = localFingerprint === serverFingerprint;");
		expect(fn).toContain("status: 'no_server_key'");
		expect(fn).toContain("status: 'not_found', serverFingerprint");
		expect(fn).toContain("status: 'wrong_password', serverFingerprint");
		expect(fn).toContain("status: matched ? 'match' : 'mismatch'");
		expect(fn).toContain("localFingerprint,");
		expect(fn).toContain("serverFingerprint,");
		// 旧版记录匹配时顺带迁移到当前账号专属槽位
		expect(fn).toContain("if (matched && legacyRecord)");
		expect(fn).toContain("id: SLOT_ID");
		expect(fn).toContain("migrated = true");
	});

	it("密码绝不出现在网络请求中（仅在本地解密使用）", () => {
		const ks = view("partials/keystore.ejs");
		expect(ks).not.toMatch(/fetch\([^)]*password/);
		expect(ks).not.toContain("JSON.stringify({ password");
		const fn = keystoreFunctionSource(ks, "verifyKeyMatch");
		expect(fn).not.toMatch(/fetch\([^)]*password/);
		expect(fn).not.toContain("body:");
	});

	it("keys-generate 导入区提供 import 锚点（供「导入密钥备份」链接直达）", () => {
		const gen = view("keys-generate.ejs");
		expect(gen).toContain('id="import"');
	});
});

describe("密钥匹配 i18n 词条", () => {
	it("中英双语词条齐全", () => {
		const zh = getTranslations("zh");
		const en = getTranslations("en");
		expect(zh["key.match_title"]).toBeTruthy();
		for (const key of Object.keys(zh).filter((k) => k.startsWith("key.match_"))) {
			expect(zh[key], `zh missing ${key}`).toBeTruthy();
			expect(en[key], `en missing ${key}`).toBeTruthy();
			expect(en[key]).not.toBe(zh[key]);
		}
		// 关键状态词条
		for (const k of [
			"key.match_title",
			"key.match_no_server_key_title",
			"key.match_no_local_title",
			"key.match_unverified_own_title",
			"key.match_unverified_legacy_title",
			"key.match_match_title",
			"key.match_mismatch_title",
			"key.match_wrong_password_title",
			"key.match_error_title",
			"key.match_verify",
			"key.match_password_prompt",
		]) {
			expect(zh[k], `zh missing ${k}`).toBeTruthy();
			expect(en[k], `en missing ${k}`).toBeTruthy();
		}
	});
});
