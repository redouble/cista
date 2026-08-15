import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { dbGet } from "../src/db/index.js";
import { config } from "../src/config.js";
import { setupTestDb, teardownTestDb } from "./helpers/setup.js";

let app: any;
let testDbPath = "";
let testStoragePath = "";

beforeAll(async () => {
	process.env.NODE_ENV = "test";
	process.env.PORT = "0";
	process.env.BASE_URL = "http://localhost:9999";

	const r = await setupTestDb("legal-test.db", "legal-test-files");
	testDbPath = r.dbPath;
	testStoragePath = r.storagePath;

	(config.emailVerification as any).baseUrl = "http://localhost:9999";

	const mod = await import("../src/index.js");
	app = mod.default;
});

afterAll(async () => {
	await teardownTestDb(testStoragePath, testDbPath);
});

describe("Legal Pages", () => {
	it("GET /privacy should render Chinese privacy policy by default", async () => {
		const res = await request(app).get("/privacy");
		expect(res.status).toBe(200);
		expect(res.text).toContain("隐私协议");
		expect(res.text).toContain("零知识端到端加密");
	});

	it("GET /terms should render Chinese terms by default", async () => {
		const res = await request(app).get("/terms");
		expect(res.status).toBe(200);
		expect(res.text).toContain("服务条款");
		expect(res.text).toContain("欢迎使用密匣");
	});

	it("GET /privacy should render English with locale cookie", async () => {
		const res = await request(app)
			.get("/privacy")
			.set("Cookie", ["locale=en"]);
		expect(res.status).toBe(200);
		expect(res.text).toContain("Privacy Policy");
		expect(res.text).toContain("zero-knowledge end-to-end encryption");
	});

	it("GET /terms should render English with locale cookie", async () => {
		const res = await request(app)
			.get("/terms")
			.set("Cookie", ["locale=en"]);
		expect(res.status).toBe(200);
		expect(res.text).toContain("Terms of Service");
		expect(res.text).toContain("Welcome to Cista");
	});

	it("footer on home page should contain privacy/terms links", async () => {
		const res = await request(app).get("/");
		expect(res.status).toBe(200);
		expect(res.text).toContain('href="/privacy"');
		expect(res.text).toContain('href="/terms"');
	});
});

describe("Register requires terms acceptance", () => {
	const email = "legal-user@test.com";
	const password = "LegalPass123";

	it("should reject registration without acceptTerms", async () => {
		const res = await request(app)
			.post("/api/auth/register")
			.send({ email, password });
		expect(res.status).toBe(400);
		expect(res.body.error).toBeTruthy();
		const user = await dbGet("SELECT id FROM users WHERE email = ?", [
			email,
		]);
		expect(user).toBeUndefined();
	});

	it("should reject registration with acceptTerms=false", async () => {
		const res = await request(app)
			.post("/api/auth/register")
			.send({ email, password, acceptTerms: false });
		expect(res.status).toBe(400);
		const user = await dbGet("SELECT id FROM users WHERE email = ?", [
			email,
		]);
		expect(user).toBeUndefined();
	});

	it("should accept registration with acceptTerms=true", async () => {
		const res = await request(app)
			.post("/api/auth/register")
			.send({ email, password, acceptTerms: true });
		expect(res.status).toBe(200);
		expect(res.body.success).toBe(true);
		const user = await dbGet("SELECT id FROM users WHERE email = ?", [
			email,
		]);
		expect(user).toBeTruthy();
	});

	it("should accept registration with acceptTerms='true' string (form-encoded)", async () => {
		const res = await request(app)
			.post("/api/auth/register")
			.send({
				email: "legal-user2@test.com",
				password,
				acceptTerms: "true",
			});
		expect(res.status).toBe(200);
		expect(res.body.success).toBe(true);
	});
});
