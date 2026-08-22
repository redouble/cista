/**
 * 文件夹与文件操作测试：
 * 1. 文件夹 CRUD API（创建/列表/重命名/删除空文件夹/非空拒绝/重名拒绝）
 * 2. 文件改名 / 移动 / 复制 API
 * 3. 文件列表返回 folderId；上传支持 folderId
 * 4. 文件列表页渲染文件夹 UI 与操作按钮
 * 5. i18n 词条（中英）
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

	await setupTestDb("folder-ops-test.db", "folder-ops-files");
	const mod = await import("../src/index.js");
	app = mod.default;

	await request(app)
		.post("/api/auth/register")
		.send({ email: "folder@test.com", password: "FolderOps123", acceptTerms: true });
	const user = await dbGet("SELECT id FROM users WHERE email = ?", ["folder@test.com"]);
	expect(user).toBeTruthy();
	await dbRun("UPDATE users SET email_verified = 1 WHERE id = ?", [user!.id]);
	const login = await request(app)
		.post("/api/auth/login")
		.send({ email: "folder@test.com", password: "FolderOps123" });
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

describe("文件夹 CRUD API", () => {
	let folderId = "";

	it("创建文件夹", async () => {
		const res = await request(app)
			.post("/api/folders")
			.set("Cookie", cookies)
			.send({ name: "工作文档" });
		expect(res.status).toBe(200);
		expect(res.body.success).toBe(true);
		folderId = res.body.folder.id;
		expect(folderId).toBeTruthy();
	});

	it("拒绝空名称与含 / 的名称", async () => {
		const empty = await request(app)
			.post("/api/folders")
			.set("Cookie", cookies)
			.send({ name: "   " });
		expect(empty.status).toBe(400);

		const slash = await request(app)
			.post("/api/folders")
			.set("Cookie", cookies)
			.send({ name: "a/b" });
		expect(slash.status).toBe(400);
	});

	it("同级重名拒绝（409）", async () => {
		const res = await request(app)
			.post("/api/folders")
			.set("Cookie", cookies)
			.send({ name: "工作文档" });
		expect(res.status).toBe(409);
	});

	it("列表包含新建文件夹（含文件数）", async () => {
		const res = await request(app).get("/api/folders").set("Cookie", cookies);
		expect(res.status).toBe(200);
		const f = res.body.folders.find((x: any) => x.id === folderId);
		expect(f).toBeTruthy();
		expect(f.name).toBe("工作文档");
		expect(f.fileCount).toBe(0);
	});

	it("重命名文件夹", async () => {
		const res = await request(app)
			.patch(`/api/folders/${folderId}`)
			.set("Cookie", cookies)
			.send({ name: "项目资料" });
		expect(res.status).toBe(200);
		expect(res.body.success).toBe(true);

		const list = await request(app).get("/api/folders").set("Cookie", cookies);
		expect(list.body.folders.find((x: any) => x.id === folderId).name).toBe("项目资料");
	});

	it("删除空文件夹成功；非空拒绝（409）", async () => {
		// 先建一个临时空文件夹删除成功
		const created = await request(app)
			.post("/api/folders")
			.set("Cookie", cookies)
			.send({ name: "临时" });
		expect(created.status).toBe(200);
		const tmpId = created.body.folder.id;
		const del = await request(app)
			.delete(`/api/folders/${tmpId}`)
			.set("Cookie", cookies);
		expect(del.status).toBe(200);
		expect(del.body.success).toBe(true);

		// 主文件夹稍后放入文件后再验证非空拒绝（见文件操作用例之后）
	});
});

describe("文件操作 API（改名/移动/复制）", () => {
	let fileId = "";
	let folderId = "";

	it("准备：上传一个文件并创建目标文件夹", async () => {
		const up = await request(app)
			.post("/api/files/upload")
			.set("Cookie", cookies)
			.field("encryptedKey", Buffer.from("dek-folder").toString("base64"))
			.field("fileName", "report.txt")
			.attach("file", Buffer.from("folder-ops-content"), "report.txt");
		expect(up.status).toBe(200);
		fileId = up.body.file.id;

		const f = await request(app)
			.post("/api/folders")
			.set("Cookie", cookies)
			.send({ name: "归档" });
		expect(f.status).toBe(200);
		folderId = f.body.folder.id;
	});

	it("文件列表返回 folderId（默认根目录空串）", async () => {
		const list = await request(app).get("/api/files").set("Cookie", cookies);
		expect(list.status).toBe(200);
		const f = list.body.files.find((x: any) => x.id === fileId);
		expect(f).toBeTruthy();
		expect(f.folderId).toBe("");
	});

	it("重命名文件", async () => {
		const res = await request(app)
			.patch(`/api/files/${fileId}/rename`)
			.set("Cookie", cookies)
			.send({ name: "report-v2.txt" });
		expect(res.status).toBe(200);
		expect(res.body.success).toBe(true);

		const list = await request(app).get("/api/files").set("Cookie", cookies);
		expect(list.body.files.find((x: any) => x.id === fileId).name).toBe("report-v2.txt");
	});

	it("重命名拒绝非法名称", async () => {
		const res = await request(app)
			.patch(`/api/files/${fileId}/rename`)
			.set("Cookie", cookies)
			.send({ name: "bad/name.txt" });
		expect(res.status).toBe(400);
	});

	it("移动文件到文件夹", async () => {
		const res = await request(app)
			.patch(`/api/files/${fileId}/move`)
			.set("Cookie", cookies)
			.send({ folderId });
		expect(res.status).toBe(200);
		expect(res.body.success).toBe(true);

		const list = await request(app).get("/api/files").set("Cookie", cookies);
		expect(list.body.files.find((x: any) => x.id === fileId).folderId).toBe(folderId);

		// 文件夹文件数 +1
		const folders = await request(app).get("/api/folders").set("Cookie", cookies);
		expect(folders.body.folders.find((x: any) => x.id === folderId).fileCount).toBe(1);
	});

	it("移动到不存在的文件夹返回 404", async () => {
		const res = await request(app)
			.patch(`/api/files/${fileId}/move`)
			.set("Cookie", cookies)
			.send({ folderId: "non-existent-id" });
		expect(res.status).toBe(404);
	});

	it("非空文件夹拒绝删除（409）", async () => {
		const res = await request(app)
			.delete(`/api/folders/${folderId}`)
			.set("Cookie", cookies);
		expect(res.status).toBe(409);
	});

	it("复制文件（默认「(copy)」命名，留在原文件夹）", async () => {
		const res = await request(app)
			.post(`/api/files/${fileId}/copy`)
			.set("Cookie", cookies)
			.send({});
		expect(res.status).toBe(200);
		expect(res.body.success).toBe(true);
		expect(res.body.file.name).toBe("report-v2 (copy).txt");
		expect(res.body.file.folderId).toBe(folderId);
		expect(res.body.file.id).not.toBe(fileId);

		// 副本可下载且内容与原件一致（密文相同）
		const dl = await request(app)
			.get(`/api/files/download/${res.body.file.id}`)
			.set("Cookie", cookies);
		expect(dl.status).toBe(200);
		const origDl = await request(app)
			.get(`/api/files/download/${fileId}`)
			.set("Cookie", cookies);
		expect(dl.body.file.encryptedData).toBe(origDl.body.file.encryptedData);
		expect(dl.body.file.encryptedKey).toBe(origDl.body.file.encryptedKey);
	});

	it("复制文件可指定目标文件夹与新名称", async () => {
		const created = await request(app)
			.post("/api/folders")
			.set("Cookie", cookies)
			.send({ name: "备份" });
		const backupId = created.body.folder.id;

		const res = await request(app)
			.post(`/api/files/${fileId}/copy`)
			.set("Cookie", cookies)
			.send({ folderId: backupId, name: "report-backup.txt" });
		expect(res.status).toBe(200);
		expect(res.body.file.name).toBe("report-backup.txt");
		expect(res.body.file.folderId).toBe(backupId);
	});

	it("上传时可直接指定 folderId", async () => {
		const up = await request(app)
			.post("/api/files/upload")
			.set("Cookie", cookies)
			.field("encryptedKey", Buffer.from("dek-direct").toString("base64"))
			.field("fileName", "direct.txt")
			.field("folderId", folderId)
			.attach("file", Buffer.from("direct-upload"), "direct.txt");
		expect(up.status).toBe(200);

		const list = await request(app).get("/api/files").set("Cookie", cookies);
		const f = list.body.files.find((x: any) => x.id === up.body.file.id);
		expect(f.folderId).toBe(folderId);
	});

	it("上传到不存在的文件夹返回 404", async () => {
		const up = await request(app)
			.post("/api/files/upload")
			.set("Cookie", cookies)
			.field("encryptedKey", Buffer.from("dek-x").toString("base64"))
			.field("fileName", "x.txt")
			.field("folderId", "non-existent-folder")
			.attach("file", Buffer.from("x"), "x.txt");
		expect(up.status).toBe(404);
	});
});

describe("文件列表页文件夹 UI", () => {
	it("页面包含新建文件夹按钮与文件夹操作函数", async () => {
		const res = await request(app).get("/files").set("Cookie", cookies);
		expect(res.status).toBe(200);
		expect(res.text).toContain("createFolder()");
		expect(res.text).toContain("renameFolder(");
		expect(res.text).toContain("deleteFolder(");
		expect(res.text).toContain("renameFile(");
		expect(res.text).toContain("moveFile(");
		expect(res.text).toContain("copyFile(");
		// 移动/复制目标文件夹选择模态框
		expect(res.text).toContain('id="folder-pick-modal"');
		expect(res.text).toContain('id="folder-pick-select"');
	});
});

describe("文件夹/文件操作 i18n 词条", () => {
	it("中英词条齐全", () => {
		const keys = [
			"folder.create",
			"folder.name_label",
			"folder.rename",
			"folder.delete",
			"folder.delete_confirm",
			"folder.files_count",
			"file.rename",
			"file.move",
			"file.copy",
			"file.move_title",
			"file.copy_title",
			"file.root",
			"file.renamed",
			"file.moved",
			"file.copied",
		];
		for (const k of keys) {
			expect(getTranslations("zh")[k], `zh missing: ${k}`).toBeTruthy();
			expect(getTranslations("en")[k], `en missing: ${k}`).toBeTruthy();
		}
	});
});
