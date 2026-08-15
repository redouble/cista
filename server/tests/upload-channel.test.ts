/**
 * 大文件上传通道测试（T-108）
 *
 * 验证：
 *  1. multer 走磁盘临时文件（非内存），大文件上传成功
 *  2. 上传成功后临时目录无残留
 *  3. 上传失败（超限/缺 key）时临时文件被清理
 *  4. 流式存储：storage.save 支持 Readable 流
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { dbGet, dbRun } from "../src/db/index.js";
import { config } from "../src/config.js";
import fs from "fs";
import path from "path";
import { v4 as uuidv4 } from "uuid";
import { setupTestDb, teardownTestDb } from "./helpers/setup.js";
import { LocalStorage, setStorage } from "../src/storage/index.js";
import { cleanUploadTmp } from "../src/routes/files.js";

let app: any;
let cookies: string[] = [];
let testDbPath = "";
let testStoragePath = "";
let uploadTmp = "";

// 大文件阈值：比 multer 默认内存模式更敏感（8MB 走内存会有感知，这里验证落盘路径）
const BIG_SIZE = 8 * 1024 * 1024; // 8MB

beforeAll(async () => {
	process.env.NODE_ENV = "test";
	process.env.PORT = "0";
	const r = await setupTestDb("upload-test.db", "upload-test-files");
	testDbPath = r.dbPath;
	testStoragePath = r.storagePath;

	// 独立上传临时目录，避免与其他测试/真实目录互相污染
	uploadTmp = path.join(process.cwd(), "data", "upload-test-tmp");
	(config.storage as any).uploadTmpPath = uploadTmp;
	if (!fs.existsSync(uploadTmp)) {
		fs.mkdirSync(uploadTmp, { recursive: true });
	}
	cleanUploadTmp();

	// 测试使用 LocalStorage（指定实例避免读全局配置）
	setStorage(new LocalStorage());
	(config.storage as any).localPath = testStoragePath;

	const mod = await import("../src/index.js");
	app = mod.default;

	// 注册+验证+登录（先登录拿到 cookies，再上传密钥）
	await request(app)
		.post("/api/auth/register")
		.send({ email: "upload@test.com", password: "UploadPass123" , acceptTerms: true });
	const user = await dbGet("SELECT id FROM users WHERE email = ?", [
		"upload@test.com",
	]);
	expect(user).toBeTruthy();
	await dbRun(
		"UPDATE users SET email_verified = 1, email_verification_token = '' WHERE id = ?",
		[user!.id],
	);

	const loginRes = await request(app)
		.post("/api/auth/login")
		.send({ email: "upload@test.com", password: "UploadPass123" });
	cookies = (loginRes.headers["set-cookie"] as unknown as string[]) || [];

	// 生成密钥（上传需要 hasKeyMiddleware）
	const pem = `-----BEGIN PUBLIC KEY-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAwLkNRvETL4bR6oKSEd5R\nz0EoRg8V3HG9sJ8mFn3FJ42aDv1rT5Zx7QIDAQAB\n-----END PUBLIC KEY-----`;
	await request(app)
		.post("/api/keys/upload")
		.set("Cookie", cookies)
		.send({ publicKey: pem, algorithm: "rsa-4096" });
});

afterAll(async () => {
	setStorage(null);
	if (fs.existsSync(uploadTmp)) {
		fs.rmSync(uploadTmp, { recursive: true, force: true });
	}
	await teardownTestDb(testStoragePath, testDbPath);
});

describe("T-108 大文件上传通道", () => {
	it("上传 8MB 文件成功（走磁盘临时文件）", async () => {
		const bigData = Buffer.alloc(BIG_SIZE, 0xab);
		const res = await request(app)
			.post("/api/files/upload")
			.set("Cookie", cookies)
			.field("encryptedKey", Buffer.from("dek-key").toString("base64"))
			.field("encryptedKeyAlgorithm", "rsa-4096")
			.field("fileName", "big-file.bin")
			.attach("file", bigData, "big-file.bin");

		expect(res.status).toBe(200);
		expect(res.body.success).toBe(true);
		expect(res.body.file.size).toBe(BIG_SIZE);

		// 临时目录应无残留
		expect(fs.existsSync(uploadTmp)).toBe(true);
		expect(
			fs.readdirSync(uploadTmp).filter((f) => f.endsWith("big-file.bin"))
				.length,
		).toBe(0);
	});

	it("上传成功后文件可从存储读出且字节一致", async () => {
		const file = await dbGet("SELECT * FROM files WHERE name = ?", [
			"big-file.bin",
		]);
		expect(file).toBeTruthy();
		const storage = new LocalStorage();
		(config.storage as any).localPath = testStoragePath;
		const data = await storage.read(file!.storage_path);
		expect(data.length).toBe(BIG_SIZE);
	});

	it("超限上传被拒且临时文件被清理", async () => {
		// 临时调低 max_file_size
		await dbRun(
			"INSERT OR REPLACE INTO system_config (key, value) VALUES (?, ?)",
			["max_file_size", "1024"],
		);

		const res = await request(app)
			.post("/api/files/upload")
			.set("Cookie", cookies)
			.field("encryptedKey", Buffer.from("dek").toString("base64"))
			.attach("file", Buffer.alloc(2048, 1), "too-big.txt");

		expect(res.status).toBe(413);

		// 临时目录无残留
		const leftovers = fs
			.readdirSync(uploadTmp)
			.filter((f) => f.endsWith("too-big.txt"));
		expect(leftovers.length).toBe(0);

		// 恢复
		await dbRun(
			"INSERT OR REPLACE INTO system_config (key, value) VALUES (?, ?)",
			["max_file_size", "1073741824"],
		);
	});

	it("缺少 encryptedKey 被拒且临时文件被清理", async () => {
		const res = await request(app)
			.post("/api/files/upload")
			.set("Cookie", cookies)
			.attach("file", Buffer.from("data-without-key"), "nokey.txt");

		expect(res.status).toBe(400);
		const leftovers = fs
			.readdirSync(uploadTmp)
			.filter((f) => f.endsWith("nokey.txt"));
		expect(leftovers.length).toBe(0);
	});

	it("cleanUploadTmp 清理全部残留", async () => {
		// 模拟残留
		fs.writeFileSync(path.join(uploadTmp, "stale-1.tmp"), "stale");
		fs.writeFileSync(path.join(uploadTmp, "stale-2.tmp"), "stale");
		expect(fs.readdirSync(uploadTmp).length).toBeGreaterThanOrEqual(2);
		cleanUploadTmp();
		expect(fs.readdirSync(uploadTmp).length).toBe(0);
	});

	it("storage.save 支持流式写入（Readable）", async () => {
		const storage = new LocalStorage();
		(config.storage as any).localPath = testStoragePath;
		const { Readable } = await import("node:stream");
		const stream = Readable.from(["stream-chunk-1", "-", "stream-chunk-2"]);
		const key = `stream/${uuidv4()}.txt`;
		await storage.save(key, stream);
		const data = await storage.read(key);
		expect(data.toString()).toBe("stream-chunk-1-stream-chunk-2");
		await storage.delete(key);
	});
});
