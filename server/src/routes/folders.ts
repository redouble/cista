import { Router, type Request, type Response } from "express";
import { v4 as uuidv4 } from "uuid";
import { dbRun, dbGet, dbAll } from "../db/index.js";
import { authMiddleware } from "../middleware/auth.js";

export const foldersRouter = Router();

const NAME_MAX = 100;

/** 校验文件夹名称，返回错误信息（合法时返回 null） */
function validateFolderName(name: unknown): string | null {
	if (typeof name !== "string") return "Folder name is required";
	const trimmed = name.trim();
	if (!trimmed) return "Folder name is required";
	if (trimmed.length > NAME_MAX)
		return `Folder name is too long (max ${NAME_MAX} characters)`;
	if (/[/\\]/.test(trimmed)) return "Folder name cannot contain / or \\";
	return null;
}

// GET /api/folders - 列出用户全部文件夹（含各文件夹内文件数）
foldersRouter.get("/", authMiddleware, async (req: Request, res: Response) => {
	try {
		const folders = await dbAll(
			"SELECT id, name, parent_id, created_at FROM folders WHERE user_id = ? ORDER BY created_at ASC",
			[req.user!.id],
		);
		const counts = await dbAll<{ folder_id: string; cnt: number }>(
			"SELECT folder_id, COUNT(*) as cnt FROM files WHERE user_id = ? GROUP BY folder_id",
			[req.user!.id],
		);
		const countMap: Record<string, number> = {};
		for (const r of counts) countMap[r.folder_id || ""] = r.cnt;

		res.json({
			folders: (folders as any[]).map((f) => ({
				id: f.id,
				name: f.name,
				parentId: f.parent_id || "",
				fileCount: countMap[f.id] || 0,
				createdAt: f.created_at,
			})),
		});
	} catch (err) {
		console.error("List folders error:", err);
		res.status(500).json({ error: "Internal server error" });
	}
});

// POST /api/folders - 创建文件夹
foldersRouter.post("/", authMiddleware, async (req: Request, res: Response) => {
	const nameErr = validateFolderName(req.body.name);
	if (nameErr) return res.status(400).json({ error: nameErr });
	const name = (req.body.name as string).trim();
	const parentId =
		typeof req.body.parentId === "string" ? req.body.parentId : "";

	try {
		if (parentId) {
			const parent = await dbGet(
				"SELECT id FROM folders WHERE id = ? AND user_id = ?",
				[parentId, req.user!.id],
			);
			if (!parent)
				return res.status(404).json({ error: "Parent folder not found" });
		}
		const dup = await dbGet(
			"SELECT id FROM folders WHERE user_id = ? AND parent_id = ? AND name = ?",
			[req.user!.id, parentId, name],
		);
		if (dup)
			return res
				.status(409)
				.json({ error: "A folder with this name already exists" });

		const id = uuidv4();
		const now = new Date().toISOString();
		await dbRun(
			"INSERT INTO folders (id, user_id, name, parent_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
			[id, req.user!.id, name, parentId, now, now],
		);
		res.json({ success: true, folder: { id, name, parentId } });
	} catch (err) {
		console.error("Create folder error:", err);
		res.status(500).json({ error: "Internal server error" });
	}
});

// PATCH /api/folders/:id - 重命名文件夹
foldersRouter.patch(
	"/:id",
	authMiddleware,
	async (req: Request, res: Response) => {
		const nameErr = validateFolderName(req.body.name);
		if (nameErr) return res.status(400).json({ error: nameErr });
		const name = (req.body.name as string).trim();

		try {
			const folder = await dbGet(
				"SELECT * FROM folders WHERE id = ? AND user_id = ?",
				[req.params.id, req.user!.id],
			);
			if (!folder)
				return res.status(404).json({ error: "Folder not found" });

			const dup = await dbGet(
				"SELECT id FROM folders WHERE user_id = ? AND parent_id = ? AND name = ? AND id != ?",
				[req.user!.id, (folder as any).parent_id || "", name, req.params.id],
			);
			if (dup)
				return res
					.status(409)
					.json({ error: "A folder with this name already exists" });

			await dbRun(
				"UPDATE folders SET name = ?, updated_at = ? WHERE id = ?",
				[name, new Date().toISOString(), req.params.id],
			);
			res.json({ success: true });
		} catch (err) {
			console.error("Rename folder error:", err);
			res.status(500).json({ error: "Internal server error" });
		}
	},
);

// DELETE /api/folders/:id - 删除空文件夹（含文件或子文件夹时拒绝）
foldersRouter.delete(
	"/:id",
	authMiddleware,
	async (req: Request, res: Response) => {
		try {
			const folder = await dbGet(
				"SELECT * FROM folders WHERE id = ? AND user_id = ?",
				[req.params.id, req.user!.id],
			);
			if (!folder)
				return res.status(404).json({ error: "Folder not found" });

			const fileCount = await dbGet<{ cnt: number }>(
				"SELECT COUNT(*) as cnt FROM files WHERE user_id = ? AND folder_id = ?",
				[req.user!.id, req.params.id],
			);
			const subCount = await dbGet<{ cnt: number }>(
				"SELECT COUNT(*) as cnt FROM folders WHERE user_id = ? AND parent_id = ?",
				[req.user!.id, req.params.id],
			);
			if ((fileCount?.cnt || 0) > 0 || (subCount?.cnt || 0) > 0) {
				return res
					.status(409)
					.json({ error: "Folder is not empty. Move or delete its contents first." });
			}

			await dbRun("DELETE FROM folders WHERE id = ?", [req.params.id]);
			res.json({ success: true });
		} catch (err) {
			console.error("Delete folder error:", err);
			res.status(500).json({ error: "Internal server error" });
		}
	},
);
