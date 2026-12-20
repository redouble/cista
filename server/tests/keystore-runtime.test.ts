/**
 * CistaKeystore 运行时测试（真实 WebCrypto + 模拟 IndexedDB / fetch）
 *
 * 回归背景：个人设置页「验证匹配」在生产环境始终报「无法检查密钥匹配状态 / 检查过程中出现错误」。
 * 根因：fingerprintFromPkcs8 试图对「由 pkcs8 导入的私钥 CryptoKey」调用
 *       crypto.subtle.exportKey('spki', key)，WebCrypto 不支持导出私钥的 SPKI
 *       （NotSupportedError），异常被吞成 status='error'。
 * 修复：经 exportKey('jwk') 取回 n/e 重建公钥 CryptoKey，再导出 SPKI 还原 PEM 计算指纹。
 *
 * 本测试直接执行渲染后的 keystore 脚本（与浏览器同源逻辑），覆盖：
 * - 生成 → 加密存储 → inspect → verify 匹配（核心回归）
 * - 密码错误 / 服务端无公钥 / 浏览器无私钥 / 密钥不一致
 * - 旧版全局记录验证匹配后迁移到当前用户专属槽位
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { webcrypto } from "node:crypto";
import vm from "node:vm";
import ejs from "ejs";
import { getTranslations } from "../src/i18n/index.js";

const subtle = webcrypto.subtle;
const VIEW_DIR = join(__dirname, "..", "src", "views");

interface ClientKey {
	pem: string;
	fingerprint: string;
	combined: Uint8Array;
}

/** 与 keys-generate.ejs 一致：生成 RSA-OAEP 密钥对、计算公钥 PEM 指纹、加密私钥（salt16+iv12+cipher） */
async function makeClientKey(password: string): Promise<ClientKey> {
	const keyPair = await subtle.generateKey(
		{
			name: "RSA-OAEP",
			modulusLength: 2048,
			publicExponent: new Uint8Array([1, 0, 1]),
			hash: "SHA-256",
		},
		true,
		["encrypt", "decrypt"],
	);
	const spki = await subtle.exportKey("spki", keyPair.publicKey);
	const b64 = Buffer.from(new Uint8Array(spki)).toString("base64");
	const pem = `-----BEGIN PUBLIC KEY-----\n${b64.match(/.{1,64}/g)!.join("\n")}\n-----END PUBLIC KEY-----`;
	const digest = await subtle.digest("SHA-256", new TextEncoder().encode(pem));
	const fingerprint = [...new Uint8Array(digest)]
		.map((b) => b.toString(16).padStart(2, "0"))
		.join("")
		.toUpperCase()
		.match(/.{1,4}/g)!
		.join(":");

	const salt = webcrypto.getRandomValues(new Uint8Array(16));
	const pbkdfKey = await subtle.importKey(
		"raw",
		new TextEncoder().encode(password),
		"PBKDF2",
		false,
		["deriveKey"],
	);
	const aesKey = await subtle.deriveKey(
		{ name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" },
		pbkdfKey,
		{ name: "AES-GCM", length: 256 },
		false,
		["encrypt"],
	);
	const privRaw = await subtle.exportKey("pkcs8", keyPair.privateKey);
	const iv = webcrypto.getRandomValues(new Uint8Array(12));
	const enc = await subtle.encrypt({ name: "AES-GCM", iv }, aesKey, privRaw);
	const combined = new Uint8Array(salt.length + iv.length + enc.byteLength);
	combined.set(salt);
	combined.set(iv, salt.length);
	combined.set(new Uint8Array(enc), salt.length + iv.length);
	return { pem, fingerprint, combined };
}

function createFakeIndexedDB() {
	const store = new Map<string, any>();
	const idb = {
		store,
		open: (_name: string, _version?: number) => {
			const request: any = {};
			setTimeout(() => {
				request.result = {
					objectStoreNames: { contains: () => true },
					createObjectStore: () => {},
					close: () => {},
					transaction: () => {
						const tx: any = { oncomplete: null, onerror: null, error: null };
						tx.objectStore = () => ({
							get: (id: string) => {
								const getReq: any = {};
								setTimeout(() => {
									getReq.result = store.has(id)
										? JSON.parse(JSON.stringify(store.get(id)))
										: undefined;
									if (getReq.onsuccess) getReq.onsuccess({ target: getReq });
								}, 0);
								return getReq;
							},
							put: (record: any) => {
								store.set(record.id, JSON.parse(JSON.stringify(record)));
								setTimeout(() => {
									if (tx.oncomplete) tx.oncomplete();
								}, 0);
							},
						});
						return tx;
					},
				};
				if (request.onsuccess) request.onsuccess({ target: request });
			}, 0);
			return request;
		},
	};
	return idb;
}

function loadKeystore(opts: {
	userId?: string;
	serverFingerprint?: string | null;
	initialRecords?: Record<string, any>;
}) {
	const template = readFileSync(
		join(VIEW_DIR, "partials", "keystore.ejs"),
		"utf-8",
	);
	const rendered = ejs.render(template, {
		t: (k: string) => getTranslations("zh")[k] || k,
		user: { id: opts.userId ?? "user-1" },
	});
	// 取出 <script> 标签内的 JS（模板顶部的 HTML 注释不能被当作脚本执行）
	const script = rendered.match(/<script>([\s\S]*?)<\/script>/);
	expect(script).toBeTruthy();
	const scriptBody = script![1];
	const idb = createFakeIndexedDB();
	if (opts.initialRecords) {
		for (const [k, v] of Object.entries(opts.initialRecords)) idb.store.set(k, v);
	}
	const state = {
		serverFingerprint:
			opts.serverFingerprint === undefined ? null : opts.serverFingerprint,
	};
	const fetchMock = async (url: string) => {
		if (url === "/api/keys/mine") {
			if (!state.serverFingerprint) {
				return {
					status: 404,
					ok: false,
					json: async () => ({ error: "No public key found" }),
				};
			}
			return {
				status: 200,
				ok: true,
				json: async () => ({
					publicKey: "-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----",
					algorithm: "rsa-4096",
					fingerprint: state.serverFingerprint,
				}),
			};
		}
		return { status: 404, ok: false, json: async () => ({}) };
	};
	const sandbox: any = {
		window: {},
		crypto: webcrypto,
		indexedDB: idb,
		fetch: fetchMock,
		TextEncoder,
		TextDecoder,
		Uint8Array,
		Array,
		Promise,
		JSON,
		Date,
		Math,
		String,
		Error,
		console,
		btoa: (s: string) => Buffer.from(s, "binary").toString("base64"),
		atob: (s: string) => Buffer.from(s, "base64").toString("binary"),
		setTimeout,
		clearTimeout,
	};
	vm.createContext(sandbox);
	vm.runInContext(scriptBody, sandbox);
	const keystore = sandbox.window.CistaKeystore as any;
	expect(keystore).toBeTruthy();
	return { keystore, idb, state };
}

describe("CistaKeystore 运行时：指纹推导与匹配校验（真实 WebCrypto）", () => {
	it("生成→存储→inspect→verify：匹配成功且指纹与服务端一致（核心回归）", async () => {
		const key = await makeClientKey("Pass1234!");
		const { keystore } = loadKeystore({ serverFingerprint: key.fingerprint });

		await keystore.storePrivateKey("rsa-4096", key.combined);
		const info = await keystore.inspectKeyMatch();
		expect(info.server.ok).toBe(true);
		expect(info.server.hasKey).toBe(true);
		expect(info.server.fingerprint).toBe(key.fingerprint);
		expect(info.local.present).toBe(true);
		expect(info.local.source).toBe("own");

		const r = await keystore.verifyKeyMatch("Pass1234!");
		expect(r.status).toBe("match");
		expect(r.localFingerprint).toBe(key.fingerprint);
		expect(r.serverFingerprint).toBe(key.fingerprint);
		expect(r.migrated).toBe(false);
	}, 60000);

	it("密码错误返回 wrong_password，不误报为 error", async () => {
		const key = await makeClientKey("Pass1234!");
		const { keystore } = loadKeystore({ serverFingerprint: key.fingerprint });
		await keystore.storePrivateKey("rsa-4096", key.combined);

		const r = await keystore.verifyKeyMatch("WrongPass");
		expect(r.status).toBe("wrong_password");
		expect(r.serverFingerprint).toBe(key.fingerprint);
	}, 60000);

	it("本地私钥与账号公钥不一致时返回 mismatch 并给出两组指纹", async () => {
		const localKey = await makeClientKey("Pass1234!");
		const otherKey = await makeClientKey("Other123!");
		// 服务端已是另一把公钥（例如浏览器中仍是旧私钥）
		const { keystore } = loadKeystore({ serverFingerprint: otherKey.fingerprint });
		await keystore.storePrivateKey("rsa-4096", localKey.combined);

		const r = await keystore.verifyKeyMatch("Pass1234!");
		expect(r.status).toBe("mismatch");
		expect(r.localFingerprint).toBe(localKey.fingerprint);
		expect(r.serverFingerprint).toBe(otherKey.fingerprint);
	}, 60000);

	it("服务端无公钥 → no_server_key；浏览器无私钥 → not_found", async () => {
		const key = await makeClientKey("Pass1234!");

		const noServer = loadKeystore({ serverFingerprint: null });
		await noServer.keystore.storePrivateKey("rsa-4096", key.combined);
		const r1 = await noServer.keystore.verifyKeyMatch("Pass1234!");
		expect(r1.status).toBe("no_server_key");
		const info1 = await noServer.keystore.inspectKeyMatch();
		expect(info1.server.hasKey).toBe(false);

		const noLocal = loadKeystore({ serverFingerprint: key.fingerprint });
		const r2 = await noLocal.keystore.verifyKeyMatch("Pass1234!");
		expect(r2.status).toBe("not_found");
		expect(r2.serverFingerprint).toBe(key.fingerprint);
		const info2 = await noLocal.keystore.inspectKeyMatch();
		expect(info2.local.present).toBe(false);
		expect(info2.local.source).toBeNull();
	}, 60000);

	it("旧版全局槽位记录验证匹配后迁移到当前用户专属槽位", async () => {
		const key = await makeClientKey("Pass1234!");
		const legacyRecord = {
			id: "private-key",
			algorithm: "rsa-4096",
			encryptedData: Array.from(key.combined),
			createdAt: new Date().toISOString(),
		};
		const { keystore, idb } = loadKeystore({
			serverFingerprint: key.fingerprint,
			initialRecords: { "private-key": legacyRecord },
		});

		const before = await keystore.inspectKeyMatch();
		expect(before.local.present).toBe(true);
		expect(before.local.source).toBe("legacy");

		const r = await keystore.verifyKeyMatch("Pass1234!");
		expect(r.status).toBe("match");
		expect(r.source).toBe("legacy");
		expect(r.migrated).toBe(true);
		// 已写入用户专属槽位
		expect(idb.store.has("private-key:user-1")).toBe(true);
		const after = await keystore.inspectKeyMatch();
		expect(after.local.source).toBe("own");
	}, 60000);

	it("浏览器中旧私钥属于其他账号时返回 mismatch（不迁移）", async () => {
		const otherKey = await makeClientKey("Other123!");
		const legacyRecord = {
			id: "private-key",
			algorithm: "rsa-4096",
			encryptedData: Array.from(otherKey.combined),
			createdAt: new Date().toISOString(),
		};
		const { keystore, idb } = loadKeystore({
			serverFingerprint: "AAAA:BBBB:CCCC:DDDD:1111:2222:3333:4444:5555:6666:7777:8888:9999:0000:EEEE:FFFF",
			initialRecords: { "private-key": legacyRecord },
		});

		const r = await keystore.verifyKeyMatch("Other123!");
		expect(r.status).toBe("mismatch");
		expect(r.localFingerprint).toBe(otherKey.fingerprint);
		expect(r.migrated).toBe(false);
		expect(idb.store.has("private-key:user-1")).toBe(false);
	}, 60000);
});
