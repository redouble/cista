import type { IncomingMessage } from "http";
import type { WebSocket } from "ws";
import jwt from "jsonwebtoken";
import { config } from "../config.js";
import { dbGet, dbRun } from "../db/index.js";

/**
 * 白板实时通道（WebSocket）
 *
 * 零知识原则：服务端只转发/持久化密文（AES-GCM 加密的 Yjs update），
 * 永远接触不到明文内容与明文 DEK。
 *
 * 消息协议（负载均为密文 {iv, ct} base64）：
 *   C→S  {t:'update',   ct}          追加 whiteboard_updates 并广播给房间内其他成员
 *   S→C  {t:'update',   ct, from}    广播
 *   C→S  {t:'presence', ct}          光标/选区，仅转发不存储
 *   S→C  {t:'presence', ct, from}
 *   S→C  {t:'member_joined'/'member_left', userId, displayName}
 *   S→C  {t:'closed'}                白板被所有者关闭
 */

interface WsClient {
	ws: WebSocket;
	userId: string;
	displayName: string;
	whiteboardId: string;
}

/** whiteboardId → 该白板当前在线的客户端集合 */
const rooms = new Map<string, Set<WsClient>>();

/** 从 upgrade 请求的 Cookie 头解析 JWT，返回用户信息（失败返回 null） */
function authFromRequest(req: IncomingMessage): {
	id: string;
	displayName: string;
} | null {
	const cookieHeader = req.headers.cookie || "";
	const match = /(?:^|;\s*)token=([^;]+)/.exec(cookieHeader);
	if (!match) return null;
	try {
		const decoded = jwt.verify(match[1], config.jwt.secret) as any;
		return {
			id: decoded.id,
			displayName: decoded.displayName || decoded.email || "",
		};
	} catch {
		return null;
	}
}

function send(client: WsClient, payload: Record<string, unknown>) {
	if (client.ws.readyState === client.ws.OPEN) {
		client.ws.send(JSON.stringify(payload));
	}
}

function broadcast(
	whiteboardId: string,
	payload: Record<string, unknown>,
	exclude?: WsClient,
) {
	const room = rooms.get(whiteboardId);
	if (!room) return;
	const msg = JSON.stringify(payload);
	for (const c of room) {
		if (c !== exclude && c.ws.readyState === c.ws.OPEN) {
			c.ws.send(msg);
		}
	}
}

/** 所有者关闭白板时调用：广播 closed 并断开全部连接 */
export function notifyWhiteboardClosed(whiteboardId: string) {
	const room = rooms.get(whiteboardId);
	if (!room) return;
	for (const c of room) {
		send(c, { t: "closed" });
		try {
			c.ws.close(1000, "whiteboard closed");
		} catch {
			// ignore
		}
	}
	rooms.delete(whiteboardId);
}

/** 当前房间在线成员（用于测试/调试） */
export function roomSize(whiteboardId: string): number {
	return rooms.get(whiteboardId)?.size || 0;
}

/**
 * 处理单个 WebSocket 连接。由 index.ts 在 'upgrade' 事件中调用。
 * path 形如 /ws/whiteboards/<whiteboardId>
 */
export async function handleWhiteboardConnection(
	ws: WebSocket,
	req: IncomingMessage,
	whiteboardId: string,
) {
	const user = authFromRequest(req);
	if (!user) {
		ws.close(4401, "unauthorized");
		return;
	}

	// 校验白板存在且活跃
	const wb = await dbGet(
		"SELECT id, is_active FROM whiteboards WHERE id = ?",
		[whiteboardId],
	);
	if (!wb || !wb.is_active) {
		ws.close(4404, "whiteboard not found");
		return;
	}

	// 校验成员身份
	const member = await dbGet(
		"SELECT id FROM whiteboard_members WHERE whiteboard_id = ? AND user_id = ?",
		[whiteboardId, user.id],
	);
	if (!member) {
		ws.close(4403, "not a member");
		return;
	}

	const client: WsClient = {
		ws,
		userId: user.id,
		displayName: user.displayName,
		whiteboardId,
	};

	if (!rooms.has(whiteboardId)) rooms.set(whiteboardId, new Set());
	const room = rooms.get(whiteboardId)!;
	room.add(client);

	broadcast(
		whiteboardId,
		{
			t: "member_joined",
			userId: user.id,
			displayName: user.displayName,
		},
		client,
	);

	ws.on("message", async (raw) => {
		let msg: any;
		try {
			msg = JSON.parse(raw.toString());
		} catch {
			return;
		}

		if (msg.t === "update" && typeof msg.ct === "string") {
			// 持久化密文
			try {
				await dbRunInsertUpdate(whiteboardId, user.id, msg.ct);
			} catch (err) {
				console.error("Persist whiteboard update error:", err);
			}
			// 广播给房间内其他成员
			broadcast(whiteboardId, { t: "update", ct: msg.ct, from: user.id }, client);
		} else if (msg.t === "presence" && typeof msg.ct === "string") {
			// 仅转发，不存储
			broadcast(
				whiteboardId,
				{ t: "presence", ct: msg.ct, from: user.id },
				client,
			);
		}
	});

	ws.on("close", () => {
		room.delete(client);
		if (room.size === 0) rooms.delete(whiteboardId);
		broadcast(whiteboardId, {
			t: "member_left",
			userId: user.id,
			displayName: user.displayName,
		});
	});
}

async function dbRunInsertUpdate(
	whiteboardId: string,
	userId: string,
	ctBase64: string,
) {
	await dbRun(
		"INSERT INTO whiteboard_updates (whiteboard_id, encrypted_update, created_by, created_at) VALUES (?, ?, ?, ?)",
		[whiteboardId, Buffer.from(ctBase64, "base64"), userId, new Date().toISOString()],
	);
}
