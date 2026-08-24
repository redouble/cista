/**
 * 暗色主题支持测试：
 * 1. Tailwind darkMode: 'class' 配置 + 渲染前防闪烁主题初始化脚本
 * 2. 顶栏主题切换按钮（theme-toggle）与切换函数（toggleTheme）
 * 3. 关键页面渲染出 dark: 变体类（浅色/暗色双主题样式）
 * 4. 暗色兜底样式（表单控件）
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

	await setupTestDb("dark-theme-test.db", "dark-theme-files");
	const mod = await import("../src/index.js");
	app = mod.default;

	await request(app)
		.post("/api/auth/register")
		.send({ email: "dark@test.com", password: "DarkTheme123", acceptTerms: true });
	const user = await dbGet("SELECT id FROM users WHERE email = ?", ["dark@test.com"]);
	expect(user).toBeTruthy();
	await dbRun("UPDATE users SET email_verified = 1 WHERE id = ?", [user!.id]);
	const login = await request(app)
		.post("/api/auth/login")
		.send({ email: "dark@test.com", password: "DarkTheme123" });
	cookies = (login.headers["set-cookie"] as unknown as string[]) || [];
	expect(cookies.length).toBeGreaterThan(0);
});

afterAll(async () => {
	await teardownTestDb();
});

describe("暗色主题基础设施", () => {
	it("页面包含 darkMode class 配置与渲染前主题初始化脚本", async () => {
		const res = await request(app).get("/login");
		expect(res.status).toBe(200);
		// Tailwind class 策略（dark: 变体由 html.dark 触发）
		expect(res.text).toContain("darkMode: 'class'");
		// 防闪烁：渲染前读取 localStorage/系统偏好并设置 html.dark
		expect(res.text).toContain("cista_theme");
		expect(res.text).toContain("prefers-color-scheme: dark");
		expect(res.text).toContain("document.documentElement.classList.add('dark')");
	});

	it("顶栏包含主题切换按钮与切换函数", async () => {
		const res = await request(app).get("/login");
		expect(res.status).toBe(200);
		expect(res.text).toContain('id="theme-toggle"');
		expect(res.text).toContain("toggleTheme()");
		expect(res.text).toContain('id="theme-icon"');
		// 切换函数持久化到 localStorage
		expect(res.text).toContain("localStorage.setItem('cista_theme'");
	});

	it("登录后的页面同样包含主题切换", async () => {
		const res = await request(app).get("/dashboard").set("Cookie", cookies);
		expect(res.status).toBe(200);
		expect(res.text).toContain('id="theme-toggle"');
		expect(res.text).toContain("toggleTheme()");
	});
});

describe("页面渲染 dark: 变体样式", () => {
	it("登录页（匿名可访问）包含暗色变体", async () => {
		const res = await request(app).get("/login");
		expect(res.status).toBe(200);
		expect(res.text).toContain("dark:bg-gray-900"); // body 背景
		expect(res.text).toContain("dark:bg-gray-800"); // 卡片/顶栏背景
		expect(res.text).toContain("dark:text-gray-100"); // 标题文字
	});

	it("上传页包含暗色变体（含动态状态）", async () => {
		const res = await request(app).get("/files/upload").set("Cookie", cookies);
		expect(res.status).toBe(200);
		expect(res.text).toContain("dark:bg-gray-900");
		expect(res.text).toContain("dark:border-gray-600/50"); // 拖拽区边框（柔化透明度）
		// 批量结果横幅动态 :class 的暗色变体
		expect(res.text).toContain("dark:bg-green-900/30");
		expect(res.text).toContain("dark:border-red-800/40");
	});

	it("文件列表页包含暗色变体", async () => {
		const res = await request(app).get("/files").set("Cookie", cookies);
		expect(res.status).toBe(200);
		expect(res.text).toContain("dark:bg-gray-800");
		expect(res.text).toContain("dark:text-gray-300");
	});

	it("首页包含暗色变体", async () => {
		const res = await request(app).get("/");
		expect(res.status).toBe(200);
		expect(res.text).toContain("dark:bg-gray-900");
		expect(res.text).toContain("dark:text-gray-100");
	});
});

describe("暗色兜底样式与 i18n", () => {
	it("全局暗色兜底样式覆盖表单控件", async () => {
		const res = await request(app).get("/login");
		expect(res.status).toBe(200);
		expect(res.text).toContain(".dark { color-scheme: dark; }");
		expect(res.text).toContain(".dark input, .dark select, .dark textarea");
		// 输入框边框柔化为 gray-700
		expect(res.text).toContain("rgb(55 65 81)");
	});

	it("theme.toggle 词条中英齐全", () => {
		expect(getTranslations("zh")["theme.toggle"]).toBeTruthy();
		expect(getTranslations("en")["theme.toggle"]).toBeTruthy();
	});

	it("主题切换按钮带 i18n 提示文案", async () => {
		const res = await request(app).get("/login");
		expect(res.status).toBe(200);
		expect(res.text).toContain("切换浅色/暗色主题");
	});
});
