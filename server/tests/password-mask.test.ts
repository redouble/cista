import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { v4 as uuidv4 } from "uuid";
import { dbRun, dbGet } from "../src/db/index.js";
import { config } from "../src/config.js";
import { setupTestDb, teardownTestDb } from "./helpers/setup.js";

let app: any;
let testDbPath = "";
let testStoragePath = "";
let cookies: string[] = [];
let fileId = "";

beforeAll(async () => {
        process.env.NODE_ENV = "test";
        process.env.PORT = "0";
        (config.rateLimit as any).max = 1000; // disable rate limiting for tests

        const r = await setupTestDb("password-mask-test.db", "password-mask-files");
        testDbPath = r.dbPath;
        testStoragePath = r.storagePath;

        const mod = await import("../src/index.js");
        app = mod.default;

        // Register + verify + login a user
        const email = "pwmask@test.com";
        await request(app)
                .post("/api/auth/register")
                .send({ email, password: "PwMask123", acceptTerms: true });
        const user = await dbGet("SELECT id FROM users WHERE email = ?", [email]);
        expect(user).toBeTruthy();
        await dbRun("UPDATE users SET email_verified = 1 WHERE id = ?", [user!.id]);
        const login = await request(app)
                .post("/api/auth/login")
                .send({ email, password: "PwMask123" });
        cookies = (login.headers["set-cookie"] as unknown as string[]) || [];
        expect(cookies.length).toBeGreaterThan(0);

        // Create a file owned by the user so /files/:id renders
        fileId = uuidv4();
        const now = new Date().toISOString();
        await dbRun(
                "INSERT INTO files (id, user_id, name, description, size, mime_type, storage_path, encrypted_key, encrypted_key_algorithm, file_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                [
                        fileId,
                        user!.id,
                        "secret.pdf",
                        "",
                        1024,
                        "application/pdf",
                        `${user!.id}/${fileId}_secret.pdf`,
                        Buffer.from("test-key"),
                        "rsa-4096",
                        "",
                        now,
                        now,
                ],
        );
});

afterAll(async () => {
        await teardownTestDb(testStoragePath, testDbPath);
});

describe("Masked password prompt (share code generation & redeem)", () => {
        it("footer provides a password modal with a masked input on public pages", async () => {
                const res = await request(app).get("/");
                expect(res.status).toBe(200);
                expect(res.text).toContain("function promptPassword");
                expect(res.text).toContain('id="password-modal-input"');
                expect(res.text).toContain('type="password"');
        });

        it("share redeem page uses promptPassword instead of native prompt", async () => {
                const res = await request(app).get("/shares/redeem");
                expect(res.status).toBe(200);
                expect(res.text).toContain("promptPassword(");
                expect(res.text).not.toContain("prompt('Enter your password");
                expect(res.text).toContain("请输入您的账户密码以解密私钥");
        });

        it("share redeem page renders English prompt text with locale cookie", async () => {
                const res = await request(app)
                        .get("/shares/redeem")
                        .set("Cookie", ["locale=en"]);
                expect(res.status).toBe(200);
                expect(res.text).toContain(
                        "Enter your account password to decrypt your private key",
                );
        });

        it("file detail page (share code generation) uses promptPassword instead of native prompt", async () => {
                const res = await request(app)
                        .get(`/files/${fileId}`)
                        .set("Cookie", cookies);
                expect(res.status).toBe(200);
                expect(res.text).toContain("promptPassword(");
                expect(res.text).not.toContain("prompt('Enter your password");
        });
});


describe("Masked password prompt (key generation & profile)", () => {
	it("keys generate page uses promptPassword for both generate & import", async () => {
		const res = await request(app).get("/keys/generate").set("Cookie", cookies);
		expect(res.status).toBe(200);
		expect(res.text).toContain("promptPassword(");
		expect(res.text).not.toContain("prompt('");
		expect(res.text).toContain("请输入您的账户密码以加密私钥");
	});

	it("profile page delete-account password uses promptPassword", async () => {
		const res = await request(app).get("/profile").set("Cookie", cookies);
		expect(res.status).toBe(200);
		expect(res.text).toContain("promptPassword(");
		expect(res.text).not.toContain("prompt('");
	});
});
