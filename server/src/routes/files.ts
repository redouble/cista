import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { v4 as uuidv4 } from "uuid";
import { config } from "../config.js";
import { dbRun, dbGet, dbAll } from "../db/index.js";
import { authMiddleware, hasKeyMiddleware } from "../middleware/auth.js";
import { getStorage } from "../storage/index.js";
import multer, { MulterError } from "multer";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import type { Readable } from "node:stream";

export const filesRouter = Router();

// ── 上传通道（T-108）：multer 落盘到临时目录，避免大文件驻留内存 ────────

/** 确保上传临时目录存在 */
function ensureUploadTmp(): string {
	const dir = config.storage.uploadTmpPath;
	if (!fs.existsSync(dir)) {
		fs.mkdirSync(dir, { recursive: true });
	}
	return dir;
}

/** 清理残留临时文件（启动时调用；也供测试/运维复用） */
export function cleanUploadTmp(): void {
	const dir = config.storage.uploadTmpPath;
	if (!fs.existsSync(dir)) return;
	for (const name of fs.readdirSync(dir)) {
		const full = path.join(dir, name);
		if (fs.statSync(full).isFile()) {
			fs.unlinkSync(full);
		}
	}
}

/** 安全解码文件名（multer 对上传文件名做了 latin1 转码，需还原 UTF-8） */
function decodeOriginalName(name: string): string {
	return Buffer.from(name, "latin1").toString("utf8");
}

const upload = multer({
	// diskStorage：先写临时文件，处理完再流转到正式存储，超大文件不占内存
	storage: multer.diskStorage({
		destination: (_req, _file, cb) => cb(null, ensureUploadTmp()),
		filename: (_req, file, cb) => {
			// 随机前缀防路径穿越/重名
			const rand = crypto.randomBytes(8).toString("hex");
			cb(null, `${rand}-${file.originalname}`);
		},
	}),
	limits: { fileSize: config.storage.maxFileSize },
});

// Helper: read a numeric system_config value
async function getConfigValue(key: string, fallback: number): Promise<number> {
	const row = await dbGet("SELECT value FROM system_config WHERE key = ?", [
		key,
	]);
	return parseInt(row?.value || String(fallback), 10);
}

// GET /api/files - List user's files
filesRouter.get("/", authMiddleware, async (req: Request, res: Response) => {
	const userFiles = await dbAll(
		"SELECT id, name, description, size, mime_type, folder_id, encrypted_key_algorithm, key_fingerprint, encrypted_key, created_at FROM files WHERE user_id = ? ORDER BY created_at DESC",
		[req.user!.id],
	);
	const currentKey = await dbGet<{
		fingerprint: string;
		updated_at: string;
	}>("SELECT fingerprint, updated_at FROM user_keys WHERE user_id = ?", [
		req.user!.id,
	]);

	const enriched = await Promise.all(
		userFiles.map(async (f: any) => {
			const codes = await dbAll(
				"SELECT id, code, is_active, download_count FROM share_codes WHERE file_id = ?",
				[f.id],
			);
			const totalDownloads = codes.reduce(
				(sum: number, c: any) => sum + (c.download_count || 0),
				0,
			);
			// 密钥匹配判定：优先指纹精确比对；旧文件无指纹时按「文件早于密钥更新时间」推断
			let keyMatch: boolean | null = null;
			let keyMatchSource:
				| "fingerprint"
				| "verified"
				| "inferred"
				| "none" = "none";
			if (currentKey) {
				if (f.key_fingerprint === "UNRESOLVED") {
					// 前端解密探测已确认当前私钥无法解密
					keyMatch = false;
					keyMatchSource = "verified";
				} else if (f.key_fingerprint) {
					keyMatch = f.key_fingerprint === currentKey.fingerprint;
					keyMatchSource = "fingerprint";
				} else {
					keyMatch = f.created_at >= currentKey.updated_at;
					keyMatchSource = "inferred";
				}
			}
			return {
				id: f.id,
				name: f.name,
				description: f.description,
				size: f.size,
				mimeType: f.mime_type,
				folderId: f.folder_id || "",
				encryptedKeyAlgorithm: f.encrypted_key_algorithm,
				keyMatch,
				keyMatchSource,
				// 旧文件附带 DEK 密文（base64），供前端用当前私钥探测验证
				encryptedKey:
					keyMatchSource === "inferred"
						? Buffer.from(f.encrypted_key).toString("base64")
						: undefined,
				createdAt: f.created_at,
				shareCodes: codes,
				shareCount: codes.length,
				totalDownloads,
			};
		}),
	);

	res.json({ files: enriched });
});

// POST /api/files/verify-keys - 前端解密探测结果回填（旧文件验证当前私钥能否解密 DEK）
filesRouter.post(
	"/verify-keys",
	authMiddleware,
	async (req: Request, res: Response) => {
		try {
			const schema = z.object({
				results: z
					.array(
						z.object({
							fileId: z.string().min(1),
							matched: z.boolean(),
						}),
					)
					.min(1)
					.max(500),
			});
			const data = schema.parse(req.body);

			const key = await dbGet<{ fingerprint: string }>(
				"SELECT fingerprint FROM user_keys WHERE user_id = ?",
				[req.user!.id],
			);
			if (!key) {
					return res.status(400).json({ error: "No public key on file" });
			}

			let updated = 0;
			for (const r of data.results) {
				const file = await dbGet<{ id: string }>(
					"SELECT id FROM files WHERE id = ? AND user_id = ?",
					[r.fileId, req.user!.id],
				);
				if (!file) continue; // 不存在或非本人文件：跳过
				// matched: DEK 可被当前私钥解密 → 记录当前指纹；否则标记 UNRESOLVED（已验证不匹配）
				// 注意不动 updated_at，避免污染时间推断依据
				await dbRun(
					"UPDATE files SET key_fingerprint = ?, updated_at = updated_at WHERE id = ?",
					[r.matched ? key.fingerprint : "UNRESOLVED", r.fileId],
				);
				updated++;
			}

			res.json({ success: true, updated });
		} catch (err: any) {
			if (err instanceof z.ZodError) {
					return res.status(400).json({ error: err.errors[0].message });
			}
			console.error("Verify keys error:", err);
			res.status(500).json({ error: "Internal server error" });
		}
	},
);

// GET /api/files/:id - Get file details
filesRouter.get("/:id", authMiddleware, async (req: Request, res: Response) => {
	const file = await dbGet("SELECT * FROM files WHERE id = ? AND user_id = ?", [
		req.params.id,
		req.user!.id,
	]);
	if (!file) return res.status(404).json({ error: "File not found" });

	const codes = await dbAll("SELECT * FROM share_codes WHERE file_id = ?", [
		file.id,
	]);

	res.json({
		file: {
			...file,
			mimeType: file.mime_type,
			storagePath: file.storage_path,
			encryptedKey: Buffer.from(file.encrypted_key).toString("base64"),
			encryptedKeyAlgorithm: file.encrypted_key_algorithm,
			fileHash: file.file_hash,
			shareCodes: codes,
		},
	});
});

// Multer error handling middleware (must be used on routes after upload.single)
function handleMulterError(
	err: any,
	req: Request,
	res: Response,
	next: Function,
) {
	if (err instanceof MulterError) {
		// 清理本次上传可能残留的临时文件
		cleanupRequestFile(req);
		if (err.code === "LIMIT_FILE_SIZE") {
			return res
				.status(413)
				.json({ error: "File exceeds maximum allowed size" });
		}
		return res.status(400).json({ error: `Upload error: ${err.message}` });
	}
	next(err);
}

/** 清理本次请求产生的临时文件（超限/失败时） */
function cleanupRequestFile(req: Request): void {
	const file = (req as any).file;
	if (file?.path && fs.existsSync(file.path)) {
		try {
			fs.unlinkSync(file.path);
		} catch {
			// 忽略清理失败
		}
	}
}

// POST /api/files/upload - Upload encrypted file
filesRouter.post(
	"/upload",
	authMiddleware,
	hasKeyMiddleware,
	(req, res, next) => {
		upload.single("file")(req, res, (err) => {
			if (err) return handleMulterError(err, req, res, next);
			next();
		});
	},
	async (req: Request, res: Response) => {
		let tmpPath: string | undefined;
		try {
			if (!req.file) {
				return res.status(400).json({ error: "No file provided" });
			}
			tmpPath = req.file.path;
			const fileSize = req.file.size;

			const encryptedKey = req.body.encryptedKey;
			const encryptedKeyAlgorithm =
				req.body.encryptedKeyAlgorithm || "rsa-4096";
			const description = req.body.description || "";
			const fileName =
				req.body.fileName || decodeOriginalName(req.file.originalname);

			if (!encryptedKey) {
				cleanupRequestFile(req);
				return res.status(400).json({ error: "Encrypted key is required" });
			}

			// 目标文件夹（可选；空串 = 根目录）
			const folderId =
				typeof req.body.folderId === "string" ? req.body.folderId : "";
			if (folderId) {
				const folder = await dbGet(
					"SELECT id FROM folders WHERE id = ? AND user_id = ?",
					[folderId, req.user!.id],
				);
				if (!folder) {
					cleanupRequestFile(req);
					return res.status(404).json({ error: "Folder not found" });
				}
			}

			// Check per-file max size (from system_config DB — admins can change at runtime)
			const maxFileSize = await getConfigValue(
				"max_file_size",
				config.storage.maxFileSize,
			);
			if (fileSize > maxFileSize) {
				cleanupRequestFile(req);
				return res
					.status(413)
					.json({ error: "File exceeds maximum allowed size" });
			}

			// Check per-user storage limit (from system_config DB)
			const maxStoragePerUser = await getConfigValue(
				"default_storage_per_user",
				1073741824,
			);
			const currentTotal = await dbGet(
				"SELECT COALESCE(SUM(size), 0) as total FROM files WHERE user_id = ?",
				[req.user!.id],
			);
			const currentBytes = currentTotal?.total || 0;
			if (currentBytes + fileSize > maxStoragePerUser) {
				cleanupRequestFile(req);
				return res.status(413).json({
					error:
						"Storage limit exceeded. Please delete some files before uploading.",
				});
			}

			const encryptedKeyBuffer = Buffer.from(encryptedKey, "base64");

			// Store the file（流式：从临时文件直接流转发到存储，不驻留内存）
			const fileId = uuidv4();
			const storagePath = `${req.user!.id}/${fileId}_${fileName}`;

			const storage = getStorage();
			const readStream: Readable = fs.createReadStream(tmpPath);
			await storage.save(storagePath, readStream);

			const now = new Date().toISOString();

			// 记录上传时用户当前公钥指纹，用于识别密钥更换导致的不可解密文件
			const uploadKey = await dbGet<{ fingerprint: string }>(
				"SELECT fingerprint FROM user_keys WHERE user_id = ?",
				[req.user!.id],
			);

			await dbRun(
				"INSERT INTO files (id, user_id, name, description, size, mime_type, storage_path, encrypted_key, encrypted_key_algorithm, key_fingerprint, file_hash, folder_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
				[
					fileId,
					req.user!.id,
					fileName,
					description,
					fileSize,
					req.file.mimetype || "application/octet-stream",
					storagePath,
					encryptedKeyBuffer,
					encryptedKeyAlgorithm,
					uploadKey?.fingerprint || "",
					"",
					folderId,
					now,
					now,
				],
			);

			// 成功写入正式存储后删除临时文件
			cleanupRequestFile(req);

			res.json({
				success: true,
				file: { id: fileId, name: fileName, size: fileSize },
			});
		} catch (err: any) {
			cleanupRequestFile(req);
			console.error("Upload error:", err);
			res.status(500).json({ error: "Internal server error" });
		}
	},
);

// ── 文件操作：改名 / 移动 / 复制 ─────────────────────────────────────────

const FILE_NAME_MAX = 255;

/** 校验文件名，返回错误信息（合法时返回 null） */
function validateFileName(name: unknown): string | null {
	if (typeof name !== "string") return "File name is required";
	const trimmed = name.trim();
	if (!trimmed) return "File name is required";
	if (trimmed.length > FILE_NAME_MAX)
		return `File name is too long (max ${FILE_NAME_MAX} characters)`;
	if (/[/\\]/.test(trimmed)) return "File name cannot contain / or \\";
	return null;
}

// PATCH /api/files/:id/rename - 重命名文件（仅改显示名，不动存储对象）
filesRouter.patch(
	"/:id/rename",
	authMiddleware,
	async (req: Request, res: Response) => {
		const nameErr = validateFileName(req.body.name);
		if (nameErr) return res.status(400).json({ error: nameErr });
		const name = (req.body.name as string).trim();

		try {
			const file = await dbGet(
				"SELECT id FROM files WHERE id = ? AND user_id = ?",
				[req.params.id, req.user!.id],
			);
			if (!file) return res.status(404).json({ error: "File not found" });

			await dbRun(
				"UPDATE files SET name = ?, updated_at = ? WHERE id = ?",
				[name, new Date().toISOString(), req.params.id],
			);
			res.json({ success: true });
		} catch (err) {
			console.error("Rename file error:", err);
			res.status(500).json({ error: "Internal server error" });
		}
	},
);

// PATCH /api/files/:id/move - 移动文件到指定文件夹（folderId 空串 = 根目录）
filesRouter.patch(
	"/:id/move",
	authMiddleware,
	async (req: Request, res: Response) => {
		const folderId =
			typeof req.body.folderId === "string" ? req.body.folderId : "";

		try {
			const file = await dbGet(
				"SELECT id FROM files WHERE id = ? AND user_id = ?",
				[req.params.id, req.user!.id],
			);
			if (!file) return res.status(404).json({ error: "File not found" });

			if (folderId) {
				const folder = await dbGet(
					"SELECT id FROM folders WHERE id = ? AND user_id = ?",
					[folderId, req.user!.id],
				);
				if (!folder)
					return res.status(404).json({ error: "Folder not found" });
			}

			await dbRun(
				"UPDATE files SET folder_id = ?, updated_at = ? WHERE id = ?",
				[folderId, new Date().toISOString(), req.params.id],
			);
			res.json({ success: true });
		} catch (err) {
			console.error("Move file error:", err);
			res.status(500).json({ error: "Internal server error" });
		}
	},
);

// POST /api/files/:id/copy - 复制文件（可指定目标文件夹与新名称）
filesRouter.post(
	"/:id/copy",
	authMiddleware,
	async (req: Request, res: Response) => {
		try {
			const file: any = await dbGet(
				"SELECT * FROM files WHERE id = ? AND user_id = ?",
				[req.params.id, req.user!.id],
			);
			if (!file) return res.status(404).json({ error: "File not found" });

			// 目标文件夹（默认留在原文件夹）
			const folderId =
				typeof req.body.folderId === "string" && req.body.folderId !== ""
					? req.body.folderId
					: file.folder_id || "";
			if (folderId) {
				const folder = await dbGet(
					"SELECT id FROM folders WHERE id = ? AND user_id = ?",
					[folderId, req.user!.id],
				);
				if (!folder)
					return res.status(404).json({ error: "Folder not found" });
			}

			// 新文件名（可选；默认「原名 (副本)」）
			let newName = file.name;
			if (req.body.name !== undefined && req.body.name !== "") {
				const nameErr = validateFileName(req.body.name);
				if (nameErr) return res.status(400).json({ error: nameErr });
				newName = (req.body.name as string).trim();
			} else {
				const dot = file.name.lastIndexOf(".");
				newName =
					dot > 0
						? `${file.name.slice(0, dot)} (copy)${file.name.slice(dot)}`
						: `${file.name} (copy)`;
			}

			// 存储配额检查（副本占用与原文件相同大小）
			const maxStoragePerUser = await getConfigValue(
				"default_storage_per_user",
				1073741824,
			);
			const currentTotal = await dbGet(
				"SELECT COALESCE(SUM(size), 0) as total FROM files WHERE user_id = ?",
				[req.user!.id],
			);
			if ((currentTotal?.total || 0) + file.size > maxStoragePerUser) {
				return res.status(413).json({
					error:
						"Storage limit exceeded. Please delete some files before copying.",
				});
			}

			// 复制存储对象（密文原样复制，DEK 不变，无需重新加密）
			const storage = getStorage();
			const data = await storage.read(file.storage_path);
			const newId = uuidv4();
			const newStoragePath = `${req.user!.id}/${newId}_${newName}`;
			await storage.save(newStoragePath, data);

			const now = new Date().toISOString();
			await dbRun(
				"INSERT INTO files (id, user_id, name, description, size, mime_type, storage_path, encrypted_key, encrypted_key_algorithm, key_fingerprint, file_hash, folder_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
				[
					newId,
					req.user!.id,
					newName,
					file.description,
					file.size,
					file.mime_type,
					newStoragePath,
					file.encrypted_key,
					file.encrypted_key_algorithm,
					file.key_fingerprint || "",
					file.file_hash || "",
					folderId,
					now,
					now,
				],
			);

			res.json({
				success: true,
				file: { id: newId, name: newName, size: file.size, folderId },
			});
		} catch (err) {
			console.error("Copy file error:", err);
			res.status(500).json({ error: "Internal server error" });
		}
	},
);

// DELETE /api/files/:id - Delete a file
filesRouter.delete(
	"/:id",
	authMiddleware,
	async (req: Request, res: Response) => {
		try {
			const file = await dbGet(
				"SELECT * FROM files WHERE id = ? AND user_id = ?",
				[req.params.id, req.user!.id],
			);
			if (!file) return res.status(404).json({ error: "File not found" });

			const storage = getStorage();
			await storage.delete(file.storage_path);

			// Delete related share codes and file
			await dbRun("DELETE FROM share_codes WHERE file_id = ?", [file.id]);
			await dbRun("DELETE FROM files WHERE id = ?", [file.id]);

			res.json({ success: true });
		} catch (err) {
			console.error("Delete file error:", err);
			res.status(500).json({ error: "Internal server error" });
		}
	},
);

// GET /api/files/download/:id - Download a file
filesRouter.get(
	"/download/:id",
	authMiddleware,
	async (req: Request, res: Response) => {
		try {
			const file = await dbGet("SELECT * FROM files WHERE id = ?", [
				req.params.id,
			]);
			if (!file) return res.status(404).json({ error: "File not found" });

			const storage = getStorage();
			const data = await storage.read(file.storage_path);

			res.json({
				file: {
					id: file.id,
					name: file.name,
					size: data.length,
					encryptedData: data.toString("base64"),
					encryptedKey: Buffer.from(file.encrypted_key).toString("base64"),
					encryptedKeyAlgorithm: file.encrypted_key_algorithm,
					mimeType: file.mime_type,
				},
			});
		} catch (err) {
			console.error("Download error:", err);
			res.status(500).json({ error: "Internal server error" });
		}
	},
);
