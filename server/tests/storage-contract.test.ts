/**
 * 存储契约测试（T-107）
 *
 * LocalStorage 与 S3Storage 跑同一套用例，验证 save/read/delete/覆盖/删除不存在的语义一致。
 * - 默认只跑 LocalStorage（无需外部服务）
 * - TEST_STORAGE=s3 时额外跑 S3Storage（本地 MinIO 模拟 DigitalOcean Spaces）
 *   MinIO: docker run -d -p 9000:9000 -e MINIO_ROOT_USER=minioadmin -e MINIO_ROOT_PASSWORD=minioadmin minio/minio server /data
 *   环境变量：S3_ENDPOINT=http://localhost:9000 S3_ACCESS_KEY_ID=minioadmin S3_SECRET_ACCESS_KEY=minioadmin S3_BUCKET=cista-test
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";
import path from "path";
import os from "os";
import crypto from "crypto";
import type { FileStorage } from "../src/storage/index.js";
import { LocalStorage, setStorage } from "../src/storage/index.js";
import { S3Storage } from "../src/storage/s3.js";
import { config } from "../src/config.js";

/** 运行同一套契约用例 */
export function runStorageContractTests(label: string, storage: FileStorage) {
	const prefix = `${label}:`;

	describe(`${prefix} storage contract`, () => {
		const key = `contract/${crypto.randomUUID()}.bin`;
		const data = crypto.randomBytes(4096);

		it("save stores data and returns path", async () => {
			const saved = await storage.save(key, data);
			expect(saved).toBe(key);
		});

		it("read returns identical bytes", async () => {
			const buf = await storage.read(key);
			expect(buf).toEqual(data);
			expect(buf.length).toBe(data.length);
		});

		it("save overwrite replaces existing object", async () => {
			const updated = Buffer.from("overwritten-content-12345");
			await storage.save(key, updated);
			const buf = await storage.read(key);
			expect(buf.toString()).toBe("overwritten-content-12345");
		});

		it("delete removes object", async () => {
			const tmpKey = `contract/${crypto.randomUUID()}.bin`;
			await storage.save(tmpKey, Buffer.from("to-be-deleted"));
			await storage.delete(tmpKey);
			await expect(storage.read(tmpKey)).rejects.toThrow();
		});

		it("delete non-existent is a no-op (no throw)", async () => {
			await expect(
				storage.delete(`contract/${crypto.randomUUID()}.bin`),
			).resolves.toBeUndefined();
		});

		it("read non-existent throws", async () => {
			await expect(
				storage.read(`contract/${crypto.randomUUID()}.bin`),
			).rejects.toThrow();
		});

		it("nested path with subdirectories works", async () => {
			const nested = `users/u1/${crypto.randomUUID()}_file.bin`;
			await storage.save(nested, Buffer.from("nested-file"));
			expect((await storage.read(nested)).toString()).toBe("nested-file");
			await storage.delete(nested);
		});
	});
}

describe("Storage Contract Tests (T-107)", () => {
	// ── LocalStorage ────────────────────────────────────────────────
	const localDir = fs.mkdtempSync(
		path.join(os.tmpdir(), "cista-contract-local-"),
	);
	const local = new LocalStorage();
	const savedLocalPath = config.storage.localPath;

	beforeAll(() => {
		(config.storage as any).localPath = localDir;
	});

	afterAll(() => {
		(config.storage as any).localPath = savedLocalPath;
		setStorage(null);
		fs.rmSync(localDir, { recursive: true, force: true });
	});

	runStorageContractTests("Local", local);

	// ── S3Storage（TEST_STORAGE=s3 时启用）──────────────────────────
	const useS3 = process.env.TEST_STORAGE === "s3";

	if (useS3) {
		describe("S3 Storage (MinIO/DO Spaces)", () => {
			const s3 = new S3Storage({
				endpoint: process.env.S3_ENDPOINT || "http://localhost:9000",
				bucket: process.env.S3_BUCKET || "cista-contract-test",
				region: process.env.S3_REGION || "us-east-1",
				accessKeyId: process.env.S3_ACCESS_KEY_ID || "minioadmin",
				secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || "minioadmin",
				forcePathStyle: true,
			});

			runStorageContractTests("S3", s3);
		});
	} else {
		describe("S3 Storage (skipped)", () => {
			it("run with TEST_STORAGE=s3 to exercise S3 (needs local MinIO)", () => {
				expect(true).toBe(true);
			});
		});
	}
});
