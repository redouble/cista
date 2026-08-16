import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { v4 as uuidv4 } from "uuid";
import { dbRun, dbGet } from "../src/db/index.js";
import { config } from "../src/config.js";
import { setupTestDb, teardownTestDb } from "./helpers/setup.js";

let app: any;
let testDbPath = "";
let testStoragePath = "";
let cookies: string[] = [];
let userId = "";

const PEM_A = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAwLkNRvETL4bR6oKSEd5R
z0EoRg8V3HG9sJ8mFn3FJ42aDv1rT5Zx7QIDAQAB
-----END PUBLIC KEY-----`;
const PEM_B = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAwLkNRvETL4bR6oKSEd5R
z0EoRg8V3HG9sJ8mFn3FJ42aDv1rT5Zx7QIDAQAC
-----END PUBLIC KEY-----`;

async function uploadPublicKey(pem: string) {
        const res = await request(app)
                .post("/api/keys/upload")
                .set("Cookie", cookies)
                .send({ publicKey: pem, algorithm: "rsa-4096" });
        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
}

beforeAll(async () => {
        process.env.NODE_ENV = "test";
        process.env.PORT = "0";
        (config.rateLimit as any).max = 1000;

        const r = await setupTestDb("key-match-test.db", "key-match-files");
        testDbPath = r.dbPath;
        testStoragePath = r.storagePath;

        const mod = await import("../src/index.js");
        app = mod.default;

        const email = "keymatch@test.com";
        await request(app)
                .post("/api/auth/register")
                .send({ email, password: "KeyMatch123", acceptTerms: true });
        const user = await dbGet<{ id: string }>(
                "SELECT id FROM users WHERE email = ?",
                [email],
        );
        expect(user).toBeTruthy();
        userId = user!.id;
        await dbRun("UPDATE users SET email_verified = 1 WHERE id = ?", [userId]);
        const login = await request(app)
                .post("/api/auth/login")
                .send({ email, password: "KeyMatch123" });
        cookies = (login.headers["set-cookie"] as unknown as string[]) || [];
        expect(cookies.length).toBeGreaterThan(0);

        await uploadPublicKey(PEM_A);
});

afterAll(async () => {
        await teardownTestDb(testStoragePath, testDbPath);
});

describe("File key fingerprint & keyMatch", () => {
        it("records the owner key fingerprint at upload and reports a match", async () => {
                const res = await request(app)
                        .post("/api/files/upload")
                        .set("Cookie", cookies)
                        .field("encryptedKey", Buffer.from("dek").toString("base64"))
                        .field("encryptedKeyAlgorithm", "rsa-4096")
                        .field("description", "")
                        .field("fileName", "a.txt")
                        .attach("file", Buffer.from("data"), "a.txt");
                expect(res.status).toBe(200);
                expect(res.body.success).toBe(true);

                const key = await dbGet<{ fingerprint: string }>(
                        "SELECT fingerprint FROM user_keys WHERE user_id = ?",
                        [userId],
                );
                const row = await dbGet<{ key_fingerprint: string }>(
                        "SELECT key_fingerprint FROM files WHERE id = ?",
                        [res.body.file.id],
                );
                expect(row!.key_fingerprint).toBe(key!.fingerprint);

                const list = await request(app)
                        .get("/api/files")
                        .set("Cookie", cookies);
                const f = list.body.files.find((x: any) => x.id === res.body.file.id);
                expect(f.keyMatch).toBe(true);
                expect(f.keyMatchSource).toBe("fingerprint");
        });

        it("reports exact mismatch after the key pair is replaced", async () => {
                await uploadPublicKey(PEM_B);
                const list = await request(app)
                        .get("/api/files")
                        .set("Cookie", cookies);
                expect(list.body.files.length).toBeGreaterThan(0);
                for (const f of list.body.files) {
                        expect(f.keyMatch).toBe(false);
                        expect(f.keyMatchSource).toBe("fingerprint");
                }
        });

        it("infers match status for legacy files without fingerprint", async () => {
                const key = await dbGet<{ updated_at: string }>(
                        "SELECT updated_at FROM user_keys WHERE user_id = ?",
                        [userId],
                );
                const before = new Date(
                        new Date(key!.updated_at).getTime() - 3600_000,
                ).toISOString();
                const after = new Date(
                        new Date(key!.updated_at).getTime() + 3600_000,
                ).toISOString();

                const mk = async (createdAt: string) => {
                        const id = uuidv4();
                        await dbRun(
                                "INSERT INTO files (id, user_id, name, description, size, mime_type, storage_path, encrypted_key, encrypted_key_algorithm, key_fingerprint, file_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                                [
                                        id,
                                        userId,
                                        "legacy.pdf",
                                        "",
                                        1,
                                        "application/pdf",
                                        `${userId}/${id}.pdf`,
                                        Buffer.from("x"),
                                        "rsa-4096",
                                        "",
                                        "",
                                        createdAt,
                                        createdAt,
                                ],
                        );
                        return id;
                };
                const oldId = await mk(before);
                const newId = await mk(after);

                const list = await request(app)
                        .get("/api/files")
                        .set("Cookie", cookies);
                const oldFile = list.body.files.find((x: any) => x.id === oldId);
                const newFile = list.body.files.find((x: any) => x.id === newId);
                expect(oldFile.keyMatch).toBe(false);
                expect(oldFile.keyMatchSource).toBe("inferred");
                expect(newFile.keyMatch).toBe(true);
                expect(newFile.keyMatchSource).toBe("inferred");
        });

        it("files page renders key-mismatch badge logic and copy", async () => {
                const res = await request(app).get("/files").set("Cookie", cookies);
                expect(res.status).toBe(200);
                expect(res.text).toContain("function keyMatchBadge");
                expect(res.text).toContain("密钥不匹配");
                expect(res.text).toContain("该文件在密钥对更换前加密");
        });
});
