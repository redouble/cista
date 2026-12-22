import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import fs from "fs";
import path from "path";
import { config } from "../src/config.js";
import { setupTestDb, teardownTestDb } from "./helpers/setup.js";

let app: any;
let testDbPath = "";
let testStoragePath = "";
const publicDir = config.paths.public;

beforeAll(async () => {
	process.env.NODE_ENV = "test";
	process.env.PORT = "0";
	process.env.BASE_URL = "http://localhost:9999";

	const r = await setupTestDb("brand-test.db", "brand-test-files");
	testDbPath = r.dbPath;
	testStoragePath = r.storagePath;

	// config 在测试文件顶部便被静态引入，需在此处覆盖 baseUrl（og:image 绝对地址依赖它）
	(config.emailVerification as any).baseUrl = "http://localhost:9999";

	const mod = await import("../src/index.js");
	app = mod.default;
});

afterAll(async () => {
	await teardownTestDb(testStoragePath, testDbPath);
});

/** 读取 PNG 的 IHDR 尺寸（字节 16-19 宽、20-23 高） */
function pngSize(buf: Buffer): { width: number; height: number; colorType: number } {
	return {
		width: buf.readUInt32BE(16),
		height: buf.readUInt32BE(20),
		colorType: buf[25],
	};
}

describe("Brand assets on disk", () => {
	it("public 目录下 favicon / app 图标齐备且魔数正确", () => {
		const ico = fs.readFileSync(path.join(publicDir, "favicon.ico"));
		// ICO 文件头：00 00 01 00
		expect(ico.subarray(0, 4).toString("hex")).toBe("00000100");
		// favicon.ico 内嵌多个尺寸（ICO 头 count 字段，小端）
		expect(ico.readUInt16LE(4)).toBeGreaterThanOrEqual(4);

		const pngs: Array<[string, number, number]> = [
			["favicon-16.png", 16, 16],
			["favicon-32.png", 32, 32],
			["favicon-48.png", 48, 48],
			["apple-touch-icon.png", 180, 180],
			["icon-192.png", 192, 192],
			["icon-512.png", 512, 512],
		];
		for (const [name, w, h] of pngs) {
			const buf = fs.readFileSync(path.join(publicDir, name));
			expect(buf.subarray(0, 8).toString("hex"), name).toBe("89504e470d0a1a0a");
			const size = pngSize(buf);
			expect(size.width, name).toBe(w);
			expect(size.height, name).toBe(h);
		}
	});

	it("站点品牌图形标为透明底（RGBA / 灰度+Alpha）且高度为 128", () => {
		const colored = fs.readFileSync(path.join(publicDir, "brand-mark.png"));
		expect(colored.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
		const coloredSize = pngSize(colored);
		expect(coloredSize.height).toBe(128);
		expect(coloredSize.colorType).toBe(6); // RGBA

		const white = fs.readFileSync(path.join(publicDir, "brand-mark-white.png"));
		const whiteSize = pngSize(white);
		expect(whiteSize.height).toBe(128);
		expect([4, 6]).toContain(whiteSize.colorType); // 灰度+Alpha 或 RGBA
	});

	it("og-image.png 为 1200x630 不透明分享卡片", () => {
		const buf = fs.readFileSync(path.join(publicDir, "og-image.png"));
		expect(buf.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
		const size = pngSize(buf);
		expect(size.width).toBe(1200);
		expect(size.height).toBe(630);
		expect(size.colorType).toBe(2); // RGB 不透明
	});

	it("site.webmanifest 合法且声明 192/512 图标与品牌主题色", () => {
		const raw = fs.readFileSync(
			path.join(publicDir, "site.webmanifest"),
			"utf-8",
		);
		const m = JSON.parse(raw);
		expect(m.short_name).toBe("密匣");
		expect(m.start_url).toBe("/");
		expect(m.theme_color).toBe("#2D93E1");
		const sizes = m.icons.map((i: any) => i.sizes);
		expect(sizes).toContain("192x192");
		expect(sizes).toContain("512x512");
		for (const icon of m.icons) {
			expect(icon.type).toBe("image/png");
			// manifest 引用的图标文件必须存在
			const rel = icon.src.replace(/^\/static\//, "");
			expect(fs.existsSync(path.join(publicDir, rel))).toBe(true);
		}
	});

	it("仓库内保留文档用横排主标志与可复现的素材构建脚本", () => {
		const repoRoot = path.join(publicDir, "..", "..");
		expect(fs.existsSync(path.join(repoRoot, "docs/images/logo-horizontal.png"))).toBe(
			true,
		);
		expect(fs.existsSync(path.join(repoRoot, "scripts/build-brand-assets.sh"))).toBe(
			true,
		);
	});
});

describe("Brand asset HTTP endpoints", () => {
	it("GET /favicon.ico 返回 ICO 字节", async () => {
		const res = await request(app).get("/favicon.ico");
		expect(res.status).toBe(200);
		expect(res.headers["content-type"]).toContain("icon");
		expect(Buffer.from(res.body).subarray(0, 4).toString("hex")).toBe(
			"00000100",
		);
	});

	it("GET /apple-touch-icon.png 与 precomposed 别名返回 PNG", async () => {
		for (const url of ["/apple-touch-icon.png", "/apple-touch-icon-precomposed.png"]) {
			const res = await request(app).get(url);
			expect(res.status, url).toBe(200);
			expect(res.headers["content-type"], url).toContain("image/png");
			expect(Buffer.from(res.body).subarray(0, 8).toString("hex"), url).toBe(
				"89504e470d0a1a0a",
			);
		}
	});

	it("GET /static/* 提供缓存缓存的品牌资源", async () => {
		for (const url of [
			"/static/favicon-32.png",
			"/static/brand-mark.png",
			"/static/brand-mark-white.png",
			"/static/icon-512.png",
			"/static/og-image.png",
		]) {
			const res = await request(app).get(url);
			expect(res.status, url).toBe(200);
			expect(res.headers["content-type"], url).toContain("image/png");
		}

		const manifest = await request(app).get("/static/site.webmanifest");
		expect(manifest.status).toBe(200);
		expect(JSON.parse(manifest.text).theme_color).toBe("#2D93E1");
	});
});

describe("Brand markup rendering", () => {
	it("中文页面 head 含 favicon / apple-touch-icon / manifest / OG 元信息", async () => {
		const res = await request(app).get("/login");
		expect(res.status).toBe(200);
		expect(res.text).toContain('<link rel="icon" href="/favicon.ico" sizes="any">');
		expect(res.text).toContain('href="/static/favicon-32.png"');
		expect(res.text).toContain('href="/static/favicon-16.png"');
		expect(res.text).toContain(
			'<link rel="apple-touch-icon" sizes="180x180" href="/static/apple-touch-icon.png">',
		);
		expect(res.text).toContain('href="/static/site.webmanifest"');
		expect(res.text).toContain('<meta name="theme-color" content="#2D93E1">');
		expect(res.text).toContain('property="og:image" content="http://localhost:9999/static/og-image.png"');
		expect(res.text).toContain('name="twitter:card" content="summary_large_image"');
		expect(res.text).toContain("og:title\" content=\"密匣 — 匣中剑气，唯你可启。\"");
	});

	it("页头品牌区用图形标替换原 emoji，并区分亮/暗两版", async () => {
		const res = await request(app).get("/login");
		expect(res.text).toContain('src="/static/brand-mark.png"');
		expect(res.text).toContain('src="/static/brand-mark-white.png"');
		expect(res.text).toContain("dark:hidden");
		expect(res.text).toContain("hidden h-7 w-auto dark:block");
		// 原有品牌名文本保留（中英 i18n）
		expect(res.text).toContain(">密匣</span>");
	});

	it("首页首屏用图形标替代 📦 大 emoji", async () => {
		const res = await request(app).get("/");
		expect(res.status).toBe(200);
		expect(res.text).toContain("brand-hero-logo");
		expect(res.text).toContain('src="/static/brand-mark.png"');
		expect(res.text).not.toContain("📦");
	});

	it("英文 locale 下 OG 元信息与品牌名走 i18n", async () => {
		const res = await request(app)
			.get("/login")
			.set("Cookie", ["locale=en"]);
		expect(res.status).toBe(200);
		expect(res.text).toContain("og:title\" content=\"Cista — Lock it in a Cista. Only you hold the key.\"");
		expect(res.text).toContain("zero-knowledge, end-to-end encrypted file sharing");
		// 图标链接与语言无关
		expect(res.text).toContain('<link rel="icon" href="/favicon.ico" sizes="any">');
	});

	it("旧版 layout.ejs 模板同样引用品牌资源", () => {
		const layout = fs.readFileSync(
			path.join(config.paths.views, "layout.ejs"),
			"utf-8",
		);
		expect(layout).toContain("include('partials/brand-head')");
		expect(layout).toContain("/static/brand-mark.png");
		expect(layout).toContain("/static/brand-mark-white.png");
		expect(layout).not.toContain("📦");
	});
});
