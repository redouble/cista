import { Router, type Request, type Response } from "express";
import { v4 as uuidv4 } from "uuid";
import crypto from "crypto";
import { dbRun, dbGet, dbAll } from "../db/index.js";
import { authMiddleware } from "../middleware/auth.js";
import { notifyWhiteboardClosed } from "../ws/whiteboardWs.js";

export const whiteboardsRouter = Router();

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateCode(length: number): string {
	let code = "";
	const bytes = crypto.randomBytes(length);
	for (let i = 0; i < length; i++) {
		code += CODE_CHARS[bytes[i] % CODE_CHARS.length];
	}
	return code;
}

async function generateUniqueCode(length: number): Promise<string> {
	let code: string;
	do {
		code = generateCode(length);
	} while (await dbGet("SELECT id FROM whiteboards WHERE code = ?", [code]));
	return code;
}

// GET /api/whiteboards/mine — 我创建/加入的白板列表
whiteboardsRouter.get(
	"/mine",
	authMiddleware,
	async (req: Request, res: Response) => {
		const rows = await dbAll(
			`SELECT w.id, w.name, w.code, w.owner_id, w.is_active, w.created_at,
        (SELECT COUNT(*) FROM whiteboard_members wm WHERE wm.whiteboard_id = w.id) as member_count
     FROM whiteboards w
     JOIN whiteboard_members m ON m.whiteboard_id = w.id
     WHERE m.user_id = ?
     ORDER BY w.created_at DESC`,
			[req.user!.id],
		);
		res.json({
			whiteboards: rows.map((r: any) => ({
				id: r.id,
				name: r.name,
				code: r.owner_id === req.user!.id ? r.code : "",
				isOwner: r.owner_id === req.user!.id,
				isActive: !!r.is_active,
				memberCount: r.member_count,
				createdAt: r.created_at,
			})),
		});
	},
);

// POST /api/whiteboards — 创建白板（registered 模式：创建时指定目标用户）
whiteboardsRouter.post(
	"/",
	authMiddleware,
	async (req: Request, res: Response) => {
		try {
			const { name, targetEmail, encryptedDek, memberEncryptedDek } =
				req.body;
			if (!name || !targetEmail || !encryptedDek || !memberEncryptedDek) {
				return res.status(400).json({
					error: "name, targetEmail, encryptedDek and memberEncryptedDek are required",
				});
			}
			if (String(name).length > 100) {
				return res.status(400).json({ error: "Whiteboard name too long" });
			}

			// 所有者必须已登记公钥
			const ownerKey = await dbGet(
				"SELECT id FROM user_keys WHERE user_id = ?",
				[req.user!.id],
			);
			if (!ownerKey) {
				return res
					.status(400)
					.json({ error: "Please generate or upload a key first" });
			}

			// 目标用户必须存在且已登记公钥
			const target = await dbGet("SELECT id FROM users WHERE email = ?", [
				String(targetEmail).toLowerCase(),
			]);
			if (!target) {
				return res.status(404).json({ error: "Target user not found" });
			}
			if (target.id === req.user!.id) {
				return res
					.status(400)
					.json({ error: "Cannot share a whiteboard with yourself" });
			}
			const targetKey = await dbGet(
				"SELECT id FROM user_keys WHERE user_id = ?",
				[target.id],
			);
			if (!targetKey) {
				return res
					.status(400)
					.json({ error: "Target user has not uploaded a public key yet" });
			}

			const code = await generateUniqueCode(8);
			const id = uuidv4();
			const now = new Date().toISOString();

			await dbRun(
				"INSERT INTO whiteboards (id, owner_id, name, code, encrypted_dek, encrypted_dek_algorithm, max_members, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)",
				[
					id,
					req.user!.id,
					String(name),
					code,
					Buffer.from(encryptedDek, "base64"),
					"rsa-4096",
					5,
					now,
					now,
				],
			);
			// 所有者成员记录
			await dbRun(
				"INSERT INTO whiteboard_members (id, whiteboard_id, user_id, encrypted_dek, joined_at) VALUES (?, ?, ?, ?, ?)",
				[uuidv4(), id, req.user!.id, Buffer.from(encryptedDek, "base64"), now],
			);
			// 目标成员记录（DEK 已用其公钥加密）
			await dbRun(
				"INSERT INTO whiteboard_members (id, whiteboard_id, user_id, encrypted_dek, joined_at) VALUES (?, ?, ?, ?, ?)",
				[
					uuidv4(),
					id,
					target.id,
					Buffer.from(memberEncryptedDek, "base64"),
					now,
				],
			);

			res.json({ success: true, id, code });
		} catch (err) {
			console.error("Create whiteboard error:", err);
			res.status(500).json({ error: "Internal server error" });
		}
	},
);

// POST /api/whiteboards/join — 兑换分享码（仅白板成员可打开）
whiteboardsRouter.post(
	"/join",
	authMiddleware,
	async (req: Request, res: Response) => {
		try {
			const { code } = req.body;
			if (!code) {
				return res.status(400).json({ error: "Share code is required" });
			}
			const wb = await dbGet("SELECT * FROM whiteboards WHERE code = ?", [
				String(code).toUpperCase(),
			]);
			if (!wb) return res.status(404).json({ error: "Invalid share code" });
			if (!wb.is_active) {
				return res.status(400).json({ error: "Whiteboard has been closed" });
			}
			const member = await dbGet(
				"SELECT id FROM whiteboard_members WHERE whiteboard_id = ? AND user_id = ?",
				[wb.id, req.user!.id],
			);
			if (!member) {
				return res
					.status(403)
					.json({ error: "You are not a member of this whiteboard" });
			}
			res.json({
				success: true,
				whiteboardId: wb.id,
				name: wb.name,
				isOwner: wb.owner_id === req.user!.id,
			});
		} catch (err) {
			console.error("Join whiteboard error:", err);
			res.status(500).json({ error: "Internal server error" });
		}
	},
);

// GET /api/whiteboards/:id — 白板详情（成员校验 + 下发当前用户的加密 DEK）
whiteboardsRouter.get(
	"/:id",
	authMiddleware,
	async (req: Request, res: Response) => {
		const wb = await dbGet("SELECT * FROM whiteboards WHERE id = ?", [
			req.params.id,
		]);
		if (!wb || !wb.is_active) {
			return res.status(404).json({ error: "Whiteboard not found" });
		}
		const member = await dbGet(
			"SELECT encrypted_dek FROM whiteboard_members WHERE whiteboard_id = ? AND user_id = ?",
			[wb.id, req.user!.id],
		);
		if (!member) return res.status(403).json({ error: "Not a member" });

		const members = await dbAll(
			`SELECT wm.user_id, u.display_name, u.email
       FROM whiteboard_members wm JOIN users u ON u.id = wm.user_id
       WHERE wm.whiteboard_id = ?`,
			[wb.id],
		);

		res.json({
			whiteboard: {
				id: wb.id,
				name: wb.name,
				code: wb.owner_id === req.user!.id ? wb.code : "",
				isOwner: wb.owner_id === req.user!.id,
				encryptedDek: Buffer.from(member.encrypted_dek).toString("base64"),
				members: members.map((m: any) => ({
					userId: m.user_id,
					displayName: m.display_name || m.email,
				})),
			},
		});
	},
);

// GET /api/whiteboards/:id/state — 拉取全部加密更新（成员校验）
whiteboardsRouter.get(
	"/:id/state",
	authMiddleware,
	async (req: Request, res: Response) => {
		const wb = await dbGet("SELECT id, is_active FROM whiteboards WHERE id = ?", [
			req.params.id,
		]);
		if (!wb || !wb.is_active) {
			return res.status(404).json({ error: "Whiteboard not found" });
		}
		const member = await dbGet(
			"SELECT id FROM whiteboard_members WHERE whiteboard_id = ? AND user_id = ?",
			[wb.id, req.user!.id],
		);
		if (!member) return res.status(403).json({ error: "Not a member" });

		const updates = await dbAll(
			"SELECT encrypted_update, created_by, created_at FROM whiteboard_updates WHERE whiteboard_id = ? ORDER BY id ASC",
			[wb.id],
		);
		res.json({
			updates: updates.map((u: any) => ({
				ct: Buffer.from(u.encrypted_update).toString("base64"),
				createdBy: u.created_by,
				createdAt: u.created_at,
			})),
		});
	},
);

// POST /api/whiteboards/:id/members — 所有者添加成员（客户端提交用新成员公钥加密的 DEK）
whiteboardsRouter.post(
	"/:id/members",
	authMiddleware,
	async (req: Request, res: Response) => {
		try {
			const { targetEmail, encryptedDekForMember } = req.body;
			if (!targetEmail || !encryptedDekForMember) {
				return res.status(400).json({
					error: "targetEmail and encryptedDekForMember are required",
				});
			}
			const wb = await dbGet("SELECT * FROM whiteboards WHERE id = ?", [
				req.params.id,
			]);
			if (!wb || !wb.is_active) {
				return res.status(404).json({ error: "Whiteboard not found" });
			}
			if (wb.owner_id !== req.user!.id) {
				return res
					.status(403)
					.json({ error: "Only the owner can add members" });
			}
			const count = await dbGet<{ cnt: number }>(
				"SELECT COUNT(*) as cnt FROM whiteboard_members WHERE whiteboard_id = ?",
				[wb.id],
			);
			if ((count?.cnt || 0) >= wb.max_members) {
				return res.status(400).json({ error: "Member limit reached" });
			}
			const target = await dbGet("SELECT id FROM users WHERE email = ?", [
				String(targetEmail).toLowerCase(),
			]);
			if (!target) {
				return res.status(404).json({ error: "Target user not found" });
			}
			const targetKey = await dbGet(
				"SELECT id FROM user_keys WHERE user_id = ?",
				[target.id],
			);
			if (!targetKey) {
				return res
					.status(400)
					.json({ error: "Target user has not uploaded a public key yet" });
			}
			const existing = await dbGet(
				"SELECT id FROM whiteboard_members WHERE whiteboard_id = ? AND user_id = ?",
				[wb.id, target.id],
			);
			if (existing) {
				return res.status(409).json({ error: "User is already a member" });
			}
			await dbRun(
				"INSERT INTO whiteboard_members (id, whiteboard_id, user_id, encrypted_dek, joined_at) VALUES (?, ?, ?, ?, ?)",
				[
					uuidv4(),
					wb.id,
					target.id,
					Buffer.from(encryptedDekForMember, "base64"),
					new Date().toISOString(),
				],
			);
			res.json({ success: true });
		} catch (err) {
			console.error("Add whiteboard member error:", err);
			res.status(500).json({ error: "Internal server error" });
		}
	},
);

// POST /api/whiteboards/:id/close — 所有者关闭白板
whiteboardsRouter.post(
	"/:id/close",
	authMiddleware,
	async (req: Request, res: Response) => {
		const wb = await dbGet("SELECT * FROM whiteboards WHERE id = ?", [
			req.params.id,
		]);
		if (!wb) return res.status(404).json({ error: "Whiteboard not found" });
		if (wb.owner_id !== req.user!.id) {
			return res
				.status(403)
				.json({ error: "Only the owner can close the whiteboard" });
		}
		await dbRun(
			"UPDATE whiteboards SET is_active = 0, updated_at = ? WHERE id = ?",
			[new Date().toISOString(), wb.id],
		);
		notifyWhiteboardClosed(wb.id);
		res.json({ success: true });
	},
);

// DELETE /api/whiteboards/:id — 所有者删除已关闭的白板（级联删除成员与密文更新记录）
whiteboardsRouter.delete(
    "/:id",
    authMiddleware,
    async (req: Request, res: Response) => {
        const wb = await dbGet("SELECT * FROM whiteboards WHERE id = ?", [
            req.params.id,
        ]);
        if (!wb) return res.status(404).json({ error: "Whiteboard not found" });
        if (wb.owner_id !== req.user!.id) {
            return res
                .status(403)
                .json({ error: "Only the owner can delete the whiteboard" });
        }
        if (wb.is_active) {
            return res.status(400).json({
                error: "Whiteboard must be closed before it can be deleted",
            });
        }
        // 外键 ON DELETE CASCADE：whiteboard_members / whiteboard_updates 一并删除
        await dbRun("DELETE FROM whiteboards WHERE id = ?", [wb.id]);
        notifyWhiteboardClosed(wb.id);
        res.json({ success: true });
    },
);
