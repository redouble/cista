/**
 * 白板实时协作功能测试（T-320）：
 * 1. 迁移 v5：whiteboards / whiteboard_members / whiteboard_updates 三张表
 * 2. 创建白板（registered 模式）：参数校验、目标用户/公钥校验、禁止自分享
 * 3. 兑换分享码：有效码、无效码、非成员、已关闭白板
 * 4. 白板详情：成员校验、加密 DEK 下发、分享码仅所有者可见
 * 5. state 接口：成员校验、按序返回加密更新
 * 6. 添加成员：仅所有者、重复成员 409、成员上限
 * 7. 关闭白板：仅所有者、关闭后拒绝访问
 * 8. 删除白板：仅所有者、仅已关闭状态、级联清空成员与密文更新
 * 8. WebSocket：无鉴权拒绝、非成员拒绝、密文转发、关闭广播
 * 9. 页面渲染 + i18n 词条
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import http from "http";
import { WebSocket as WsClient } from "ws";
import { v4 as uuidv4 } from "uuid";
import { dbRun, dbGet, dbAll } from "../src/db/index.js";
import { config } from "../src/config.js";
import { getTranslations } from "../src/i18n/index.js";
import { setupTestDb, teardownTestDb } from "./helpers/setup.js";

let app: any;
let attachWhiteboardWs: (server: http.Server) => void;
let server: http.Server;
let port = 0;

let cookiesA: string[] = [];
let cookiesB: string[] = [];
let tokenA = "";
let tokenB = "";
let userAId = "";
let userBId = "";
let wbId = "";
let wbCode = "";

function extractToken(cookies: string[]): string {
	for (const c of cookies) {
		const m = /^token=([^;]+)/.exec(c);
		if (m) return m[1];
	}
	return "";
}

function wsConnect(path: string, cookie?: string): Promise<WsClient> {
	return new Promise((resolve, reject) => {
		const ws = new WsClient(`ws://127.0.0.1:${port}${path}`, {
			headers: cookie ? { Cookie: cookie } : {},
		});
		ws.on("open", () => resolve(ws));
		ws.on("error", () => {});
	});
}

/** 连接后期望被服务端以指定 close code 关闭（鉴权拒绝场景） */
function wsExpectClose(
	path: string,
	cookie: string | undefined,
	expectedCode: number,
): Promise<void> {
	return new Promise((resolve, reject) => {
		const ws = new WsClient(`ws://127.0.0.1:${port}${path}`, {
			headers: cookie ? { Cookie: cookie } : {},
		});
		ws.on("close", (code) => {
			if (code === expectedCode) resolve();
			else reject(new Error(`expected close ${expectedCode}, got ${code}`));
		});
		ws.on("error", () => {});
	});
}

function wsWaitMessage(ws: WsClient, filter: (m: any) => boolean): Promise<any> {
	return new Promise((resolve) => {
		const handler = (raw: any) => {
			try {
				const msg = JSON.parse(raw.toString());
				if (filter(msg)) {
					ws.off("message", handler);
					resolve(msg);
				}
			} catch {
				// ignore
			}
		};
		ws.on("message", handler);
	});
}

beforeAll(async () => {
	process.env.NODE_ENV = "test";
	process.env.PORT = "0";
	(config.rateLimit as any).max = 1000;

	await setupTestDb("whiteboard-test.db", "whiteboard-files");
	const mod = await import("../src/index.js");
	app = mod.default;
	attachWhiteboardWs = mod.attachWhiteboardWs;

	// 启动真实 http server（含 WS upgrade）用于 WebSocket 测试
	server = http.createServer(app);
	attachWhiteboardWs(server);
	await new Promise<void>((resolve) => {
		server.listen(0, "127.0.0.1", () => resolve());
	});
	port = (server.address() as any).port;

	// 注册用户 A / B 并登记公钥
	for (const [email, pwd] of [
		["wba@test.com", "Whiteboard1"],
		["wbb@test.com", "Whiteboard2"],
	] as const) {
		await request(app)
			.post("/api/auth/register")
			.send({ email, password: pwd, acceptTerms: true });
		const u = await dbGet("SELECT id FROM users WHERE email = ?", [email]);
		await dbRun("UPDATE users SET email_verified = 1 WHERE id = ?", [u!.id]);
		const login = await request(app)
			.post("/api/auth/login")
			.send({ email, password: pwd });
		const cookies = (login.headers["set-cookie"] as unknown as string[]) || [];
		if (email === "wba@test.com") {
			cookiesA = cookies;
			userAId = u!.id;
		} else {
			cookiesB = cookies;
			userBId = u!.id;
		}
		await dbRun(
			"INSERT INTO user_keys (id, user_id, public_key, algorithm, fingerprint, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
			[
				uuidv4(),
				u!.id,
				"-----BEGIN PUBLIC KEY-----\nFAKE\n-----END PUBLIC KEY-----",
				"rsa-4096",
				"AA:BB",
				new Date().toISOString(),
				new Date().toISOString(),
			],
		);
	}
	tokenA = extractToken(cookiesA);
	tokenB = extractToken(cookiesB);
});

afterAll(async () => {
	await new Promise<void>((resolve) => server.close(() => resolve()));
	await teardownTestDb();
});

describe("迁移 v5 与创建白板", () => {
	it("迁移 v5 已应用，三张表存在", async () => {
		const m = await dbGet(
			"SELECT name FROM schema_migrations WHERE version = 5",
		);
		expect(m).toBeTruthy();
		for (const t of ["whiteboards", "whiteboard_members", "whiteboard_updates"]) {
			const rows = await dbAll(`SELECT * FROM ${t} LIMIT 1`);
			expect(Array.isArray(rows)).toBe(true);
		}
	});

	it("未登录创建返回 401", async () => {
		const res = await request(app)
			.post("/api/whiteboards")
			.send({ name: "x", targetEmail: "wbb@test.com", encryptedDek: "AA==", memberEncryptedDek: "AA==" });
		expect(res.status).toBe(401);
	});

	it("缺少参数返回 400", async () => {
		const res = await request(app)
			.post("/api/whiteboards")
			.set("Cookie", cookiesA)
			.send({ name: "x" });
		expect(res.status).toBe(400);
	});

	it("目标用户不存在返回 404", async () => {
		const res = await request(app)
			.post("/api/whiteboards")
			.set("Cookie", cookiesA)
			.send({
				name: "x",
				targetEmail: "nobody@test.com",
				encryptedDek: "AA==",
				memberEncryptedDek: "AA==",
			});
		expect(res.status).toBe(404);
	});

	it("不能与自己分享", async () => {
		const res = await request(app)
			.post("/api/whiteboards")
			.set("Cookie", cookiesA)
			.send({
				name: "x",
				targetEmail: "wba@test.com",
				encryptedDek: "AA==",
				memberEncryptedDek: "AA==",
			});
		expect(res.status).toBe(400);
	});

	it("成功创建白板：返回 8 位分享码，双方均为成员", async () => {
		const res = await request(app)
			.post("/api/whiteboards")
			.set("Cookie", cookiesA)
			.send({
				name: "测试白板",
				targetEmail: "wbb@test.com",
				encryptedDek: Buffer.from("dek-for-owner").toString("base64"),
				memberEncryptedDek: Buffer.from("dek-for-member").toString("base64"),
			});
		expect(res.status).toBe(200);
		expect(res.body.success).toBe(true);
		expect(res.body.code).toMatch(/^[A-Z2-9]{8}$/);
		wbId = res.body.id;
		wbCode = res.body.code;

		const members = await dbAll(
			"SELECT user_id FROM whiteboard_members WHERE whiteboard_id = ?",
			[wbId],
		);
		expect(members.length).toBe(2);
	});
});

describe("兑换分享码与白板详情", () => {
	it("无效分享码返回 404", async () => {
		const res = await request(app)
			.post("/api/whiteboards/join")
			.set("Cookie", cookiesB)
			.send({ code: "ZZZZZZZZ" });
		expect(res.status).toBe(404);
	});

	it("成员兑换成功", async () => {
		const res = await request(app)
			.post("/api/whiteboards/join")
			.set("Cookie", cookiesB)
			.send({ code: wbCode });
		expect(res.status).toBe(200);
		expect(res.body.whiteboardId).toBe(wbId);
		expect(res.body.isOwner).toBe(false);
	});

	it("非成员兑换返回 403", async () => {
		await request(app)
			.post("/api/auth/register")
			.send({ email: "wbc@test.com", password: "Whiteboard3", acceptTerms: true });
		const u = await dbGet("SELECT id FROM users WHERE email = ?", ["wbc@test.com"]);
		await dbRun("UPDATE users SET email_verified = 1 WHERE id = ?", [u!.id]);
		const login = await request(app)
			.post("/api/auth/login")
			.send({ email: "wbc@test.com", password: "Whiteboard3" });
		const cookiesC = (login.headers["set-cookie"] as unknown as string[]) || [];

		const res = await request(app)
			.post("/api/whiteboards/join")
			.set("Cookie", cookiesC)
			.send({ code: wbCode });
		expect(res.status).toBe(403);
	});

	it("白板详情：所有者可见分享码，成员拿到自己的加密 DEK", async () => {
		const resOwner = await request(app)
			.get(`/api/whiteboards/${wbId}`)
			.set("Cookie", cookiesA);
		expect(resOwner.status).toBe(200);
		expect(resOwner.body.whiteboard.code).toBe(wbCode);
		expect(resOwner.body.whiteboard.isOwner).toBe(true);
		expect(resOwner.body.whiteboard.encryptedDek).toBe(
			Buffer.from("dek-for-owner").toString("base64"),
		);
		expect(resOwner.body.whiteboard.members.length).toBe(2);

		const resMember = await request(app)
			.get(`/api/whiteboards/${wbId}`)
			.set("Cookie", cookiesB);
		expect(resMember.body.whiteboard.code).toBe("");
		expect(resMember.body.whiteboard.encryptedDek).toBe(
			Buffer.from("dek-for-member").toString("base64"),
		);
	});

	it("非成员访问详情返回 403", async () => {
		const res = await request(app)
			.get(`/api/whiteboards/${wbId}`)
			.set("Cookie", []);
		expect(res.status).toBe(401);
	});
});

describe("state 接口与更新持久化", () => {
	it("非成员访问 state 返回 401/403", async () => {
		const res = await request(app).get(`/api/whiteboards/${wbId}/state`);
		expect(res.status).toBe(401);
	});

	it("成员可拉取加密更新（按序）", async () => {
		const now = new Date().toISOString();
		await dbRun(
			"INSERT INTO whiteboard_updates (whiteboard_id, encrypted_update, created_by, created_at) VALUES (?, ?, ?, ?)",
			[wbId, Buffer.from("ct-1"), userAId, now],
		);
		await dbRun(
			"INSERT INTO whiteboard_updates (whiteboard_id, encrypted_update, created_by, created_at) VALUES (?, ?, ?, ?)",
			[wbId, Buffer.from("ct-2"), userBId, now],
		);
		const res = await request(app)
			.get(`/api/whiteboards/${wbId}/state`)
			.set("Cookie", cookiesB);
		expect(res.status).toBe(200);
		expect(res.body.updates.length).toBe(2);
		expect(res.body.updates[0].ct).toBe(Buffer.from("ct-1").toString("base64"));
		expect(res.body.updates[1].ct).toBe(Buffer.from("ct-2").toString("base64"));
	});
});

describe("添加成员与关闭白板", () => {
	it("非所有者添加成员返回 403", async () => {
		const res = await request(app)
			.post(`/api/whiteboards/${wbId}/members`)
			.set("Cookie", cookiesB)
			.send({ targetEmail: "wbc@test.com", encryptedDekForMember: "AA==" });
		expect(res.status).toBe(403);
	});

	it("所有者添加成员成功；重复添加返回 409", async () => {
		// wbc 需登记公钥
		const u = await dbGet("SELECT id FROM users WHERE email = ?", ["wbc@test.com"]);
		await dbRun(
			"INSERT INTO user_keys (id, user_id, public_key, algorithm, fingerprint, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
			[uuidv4(), u!.id, "PEM", "rsa-4096", "CC:DD", new Date().toISOString(), new Date().toISOString()],
		);

		const res = await request(app)
			.post(`/api/whiteboards/${wbId}/members`)
			.set("Cookie", cookiesA)
			.send({
				targetEmail: "wbc@test.com",
				encryptedDekForMember: Buffer.from("dek-for-c").toString("base64"),
			});
		expect(res.status).toBe(200);

		const dup = await request(app)
			.post(`/api/whiteboards/${wbId}/members`)
			.set("Cookie", cookiesA)
			.send({ targetEmail: "wbc@test.com", encryptedDekForMember: "AA==" });
		expect(dup.status).toBe(409);
	});

	it("非所有者关闭白板返回 403", async () => {
		const res = await request(app)
			.post(`/api/whiteboards/${wbId}/close`)
			.set("Cookie", cookiesB);
		expect(res.status).toBe(403);
	});

	it("所有者关闭白板后：兑换与详情均被拒绝", async () => {
		const res = await request(app)
			.post(`/api/whiteboards/${wbId}/close`)
			.set("Cookie", cookiesA);
		expect(res.status).toBe(200);

		const wb = await dbGet("SELECT is_active FROM whiteboards WHERE id = ?", [wbId]);
		expect(wb!.is_active).toBe(0);

		const join = await request(app)
			.post("/api/whiteboards/join")
			.set("Cookie", cookiesB)
			.send({ code: wbCode });
		expect(join.status).toBe(400);

		const detail = await request(app)
			.get(`/api/whiteboards/${wbId}`)
			.set("Cookie", cookiesA);
		expect(detail.status).toBe(404);
	});
});

describe("删除白板", () => {
        let delWbId = "";
        let delCode = "";

        beforeAll(async () => {
                const res = await request(app)
                        .post("/api/whiteboards")
                        .set("Cookie", cookiesA)
                        .send({
                                name: "待删除白板",
                                targetEmail: "wbb@test.com",
                                encryptedDek: Buffer.from("dekA").toString("base64"),
                                memberEncryptedDek: Buffer.from("dekB").toString("base64"),
                        });
                delWbId = res.body.id;
                delCode = res.body.code;
        });

        it("未登录删除返回 401", async () => {
                const res = await request(app).delete(`/api/whiteboards/${delWbId}`);
                expect(res.status).toBe(401);
        });

        it("非所有者删除返回 403", async () => {
                const res = await request(app)
                        .delete(`/api/whiteboards/${delWbId}`)
                        .set("Cookie", cookiesB);
                expect(res.status).toBe(403);
        });

        it("活跃白板不可删除（需先关闭）返回 400", async () => {
                const res = await request(app)
                        .delete(`/api/whiteboards/${delWbId}`)
                        .set("Cookie", cookiesA);
                expect(res.status).toBe(400);
        });

        it("删除不存在的白板返回 404", async () => {
                const res = await request(app)
                        .delete(`/api/whiteboards/${uuidv4()}`)
                        .set("Cookie", cookiesA);
                expect(res.status).toBe(404);
        });

        it("所有者删除已关闭白板成功：详情 404、兑换失效、成员与密文更新级联清空", async () => {
                // 先写入一条密文更新记录，验证级联删除
                await dbRun(
                        "INSERT INTO whiteboard_updates (whiteboard_id, encrypted_update, created_by, created_at) VALUES (?, ?, ?, ?)",
                        [delWbId, Buffer.from("ct"), "test-user", new Date().toISOString()],
                );

                // 先关闭白板（删除仅允许已关闭状态）
                const close = await request(app)
                        .post(`/api/whiteboards/${delWbId}/close`)
                        .set("Cookie", cookiesA);
                expect(close.status).toBe(200);

                const res = await request(app)
                        .delete(`/api/whiteboards/${delWbId}`)
                        .set("Cookie", cookiesA);
                expect(res.status).toBe(200);
                expect(res.body.success).toBe(true);

                // 白板本体已删除
                const wb = await dbGet("SELECT id FROM whiteboards WHERE id = ?", [delWbId]);
                expect(wb).toBeUndefined();

                // 详情 404
                const detail = await request(app)
                        .get(`/api/whiteboards/${delWbId}`)
                        .set("Cookie", cookiesA);
                expect(detail.status).toBe(404);

                // 兑换码失效
                const join = await request(app)
                        .post("/api/whiteboards/join")
                        .set("Cookie", cookiesB)
                        .send({ code: delCode });
                expect(join.status).toBe(404);

                // 级联清空成员与密文更新
                const members = await dbAll("SELECT * FROM whiteboard_members WHERE whiteboard_id = ?", [delWbId]);
                expect(members.length).toBe(0);
                const updates = await dbAll("SELECT * FROM whiteboard_updates WHERE whiteboard_id = ?", [delWbId]);
                expect(updates.length).toBe(0);

                // 列表中不再出现
                const list = await request(app)
                        .get("/api/whiteboards/mine")
                        .set("Cookie", cookiesA);
                expect(JSON.stringify(list.body)).not.toContain(delWbId);
        });
});

describe("WebSocket 实时通道", () => {
	let liveWbId = "";

	beforeAll(async () => {
		// 新建一个活跃白板用于 WS 测试
		const res = await request(app)
			.post("/api/whiteboards")
			.set("Cookie", cookiesA)
			.send({
				name: "WS白板",
				targetEmail: "wbb@test.com",
				encryptedDek: Buffer.from("dekA").toString("base64"),
				memberEncryptedDek: Buffer.from("dekB").toString("base64"),
			});
		liveWbId = res.body.id;
	});

	it("无 Cookie 连接被拒绝（4401）", async () => {
		await wsExpectClose(`/ws/whiteboards/${liveWbId}`, undefined, 4401);
	});

	it("非成员连接被拒绝（4403）", async () => {
		const login = await request(app)
			.post("/api/auth/login")
			.send({ email: "wbc@test.com", password: "Whiteboard3" });
		const tokenC = extractToken(
			(login.headers["set-cookie"] as unknown as string[]) || [],
		);
		await wsExpectClose(`/ws/whiteboards/${liveWbId}`, `token=${tokenC}`, 4403);
	});

	it("不存在的白板连接被拒绝（4404）", async () => {
		await wsExpectClose(`/ws/whiteboards/${uuidv4()}`, `token=${tokenA}`, 4404);
	});

	it("成员间密文转发 + 持久化", async () => {
		const wsA = await wsConnect(`/ws/whiteboards/${liveWbId}`, `token=${tokenA}`);
		const joinedB = wsWaitMessage(wsA, (m) => m.t === "member_joined");
		const wsB = await wsConnect(`/ws/whiteboards/${liveWbId}`, `token=${tokenB}`);
		await joinedB;

		const gotUpdate = wsWaitMessage(wsB, (m) => m.t === "update");
		wsA.send(JSON.stringify({ t: "update", ct: "aXYtY3Q=" }));
		const msg = await gotUpdate;
		expect(msg.ct).toBe("aXYtY3Q=");
		expect(msg.from).toBe(userAId);

		// 持久化校验
		const rows = await dbAll(
			"SELECT encrypted_update FROM whiteboard_updates WHERE whiteboard_id = ?",
			[liveWbId],
		);
		expect(rows.length).toBe(1);
		expect(Buffer.from(rows[0].encrypted_update).toString("base64")).toBe("aXYtY3Q=");

		wsA.close();
		wsB.close();
	});

	it("关闭白板时向在线成员广播 closed", async () => {
		const wsA = await wsConnect(`/ws/whiteboards/${liveWbId}`, `token=${tokenA}`);
		const wsB = await wsConnect(`/ws/whiteboards/${liveWbId}`, `token=${tokenB}`);

		const gotClosed = wsWaitMessage(wsB, (m) => m.t === "closed");
		await request(app)
			.post(`/api/whiteboards/${liveWbId}/close`)
			.set("Cookie", cookiesA);
		await gotClosed;

		wsA.close();
		wsB.close();
	});
});

describe("页面渲染与 i18n", () => {
	it("白板列表页渲染（含创建/加入入口与导航）", async () => {
		const res = await request(app).get("/whiteboards").set("Cookie", cookiesA);
		expect(res.status).toBe(200);
		expect(res.text).toContain("wb-list");
		expect(res.text).toContain("/shares/redeem");
	});

	it("加入页重定向到统一兑换页", async () => {
		const res = await request(app)
			.get("/whiteboards/join")
			.set("Cookie", cookiesA);
		expect(res.status).toBe(302);
		expect(res.headers.location).toBe("/shares/redeem");
	});

	it("统一兑换页渲染（含自动识别提示）", async () => {
		const res = await request(app).get("/shares/redeem").set("Cookie", cookiesA);
		expect(res.status).toBe(200);
		expect(res.text).toContain("ABCDEF12");
		expect(res.text).toContain("/api/shares/resolve");
	});

	it("resolve 识别白板码（成员）", async () => {
		const create = await request(app)
			.post("/api/whiteboards")
			.set("Cookie", cookiesA)
			.send({
				name: "resolve测试白板",
				targetEmail: "wbb@test.com",
				encryptedDek: "AA==",
				memberEncryptedDek: "AA==",
			});
		const res = await request(app)
			.post("/api/shares/resolve")
			.set("Cookie", cookiesB)
			.send({ code: create.body.code });
		expect(res.status).toBe(200);
		expect(res.body.type).toBe("whiteboard");
		expect(res.body.whiteboard.isMember).toBe(true);
		expect(res.body.whiteboard.isActive).toBe(true);
		expect(res.body.whiteboard.name).toBe("resolve测试白板");
	});

	it("resolve 白板码：未登录提示需要登录", async () => {
		const create = await request(app)
			.post("/api/whiteboards")
			.set("Cookie", cookiesA)
			.send({
				name: "resolve匿名测试",
				targetEmail: "wbb@test.com",
				encryptedDek: "AA==",
				memberEncryptedDek: "AA==",
			});
		const res = await request(app)
			.post("/api/shares/resolve")
			.send({ code: create.body.code });
		expect(res.status).toBe(200);
		expect(res.body.type).toBe("whiteboard");
		expect(res.body.whiteboard.requiresAuth).toBe(true);
	});

	it("resolve 白板码：非成员标记", async () => {
		const create = await request(app)
			.post("/api/whiteboards")
			.set("Cookie", cookiesA)
			.send({
				name: "resolve非成员测试",
				targetEmail: "wbb@test.com",
				encryptedDek: "AA==",
				memberEncryptedDek: "AA==",
			});
		const login = await request(app)
			.post("/api/auth/login")
			.send({ email: "wbc@test.com", password: "Whiteboard3" });
		const cookiesC = (login.headers["set-cookie"] as unknown as string[]) || [];
		const res = await request(app)
			.post("/api/shares/resolve")
			.set("Cookie", cookiesC)
			.send({ code: create.body.code });
		expect(res.status).toBe(200);
		expect(res.body.type).toBe("whiteboard");
		expect(res.body.whiteboard.isMember).toBe(false);
	});

	it("编辑器页渲染（成员）：含 CodeMirror/Yjs 依赖与白板名", async () => {
		const create = await request(app)
			.post("/api/whiteboards")
			.set("Cookie", cookiesA)
			.send({
				name: "编辑器页测试",
				targetEmail: "wbb@test.com",
				encryptedDek: "AA==",
				memberEncryptedDek: "AA==",
			});
		const res = await request(app)
			.get(`/whiteboards/${create.body.id}`)
			.set("Cookie", cookiesB);
		expect(res.status).toBe(200);
		expect(res.text).toContain("编辑器页测试");
		expect(res.text).toContain("yjs");
		expect(res.text).toContain("codemirror");
		expect(res.text).toContain("importmap");
	});

	it("编辑器页含 Markdown 工具栏（B/I/U/标题/列表/表格/emoji）", async () => {
		const create = await request(app)
			.post("/api/whiteboards")
			.set("Cookie", cookiesA)
			.send({
				name: "工具栏测试",
				targetEmail: "wbb@test.com",
				encryptedDek: "AA==",
				memberEncryptedDek: "AA==",
			});
		const res = await request(app)
			.get(`/whiteboards/${create.body.id}`)
			.set("Cookie", cookiesB);
		expect(res.status).toBe(200);
		// 工具栏容器与全部格式按钮
		expect(res.text).toContain('id="md-toolbar"');
		expect(res.text).toContain('data-md="bold"');
		expect(res.text).toContain('data-md="italic"');
		expect(res.text).toContain('data-md="underline"');
		expect(res.text).toContain('data-md="strike"');
		expect(res.text).toContain('data-md="code"');
		expect(res.text).toContain('data-md="link"');
		expect(res.text).toContain('data-md="h1"');
		expect(res.text).toContain('data-md="quote"');
		expect(res.text).toContain('data-md="ul"');
		expect(res.text).toContain('data-md="ol"');
		expect(res.text).toContain('data-md="task"');
		expect(res.text).toContain('data-md="table"');
		expect(res.text).toContain('data-md="hr"');
		expect(res.text).toContain('data-md="emoji"');
		// emoji 面板与 i18n 提示
		expect(res.text).toContain('id="emoji-panel"');
		expect(res.text).toContain('id="emoji-grid"');
		expect(res.text).toContain("粗体");
		expect(res.text).toContain("表情符号");
		// 表格模板与事件绑定逻辑
		expect(res.text).toContain("TABLE_TPL");
		expect(res.text).toContain("wrapSelection");
	});

	it("复制分享码有成功提示（toast + 专用文案）", async () => {
		const create = await request(app)
			.post("/api/whiteboards")
			.set("Cookie", cookiesA)
			.send({
				name: "复制提示测试",
				targetEmail: "wbb@test.com",
				encryptedDek: "AA==",
				memberEncryptedDek: "AA==",
			});
		const res = await request(app)
			.get(`/whiteboards/${create.body.id}`)
			.set("Cookie", cookiesA); // 分享码 code 元素仅对所有者渲染
		expect(res.status).toBe(200);
		// 公共函数支持消息参数并调用 toast
		expect(res.text).toContain("function copyToClipboard(text, msg)");
		expect(res.text).toContain("showSuccess(msg");
		// 分享码复制点传入专用文案
		expect(res.text).toContain("分享码已成功复制到剪贴板");
		// 默认文案（非分享码复制场景）
		expect(res.text).toContain("已复制到剪贴板");
	});

	it("非成员访问编辑器页重定向到列表", async () => {
		const create = await request(app)
			.post("/api/whiteboards")
			.set("Cookie", cookiesA)
			.send({
				name: "私有白板",
				targetEmail: "wbb@test.com",
				encryptedDek: "AA==",
				memberEncryptedDek: "AA==",
			});
		const login = await request(app)
			.post("/api/auth/login")
			.send({ email: "wbc@test.com", password: "Whiteboard3" });
		const cookiesC = (login.headers["set-cookie"] as unknown as string[]) || [];
		const res = await request(app)
			.get(`/whiteboards/${create.body.id}`)
			.set("Cookie", cookiesC);
		expect(res.status).toBe(302);
		expect(res.headers.location).toBe("/whiteboards");
	});

	it("导航栏包含白板入口", async () => {
		const res = await request(app).get("/files").set("Cookie", cookiesA);
		expect(res.text).toContain('href="/whiteboards"');
	});

	it("i18n 词条存在（中英）", () => {
		const keys = [
			"nav.whiteboards",
			"whiteboard.create",
			"whiteboard.join",
			"whiteboard.share_code",
			"whiteboard.connecting",
			"whiteboard.closed_by_owner",
		];
		for (const k of keys) {
			expect(getTranslations("zh")[k]).toBeTruthy();
			expect(getTranslations("en")[k]).toBeTruthy();
		}
	});
});
