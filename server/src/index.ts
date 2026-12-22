import "dotenv/config";
import express from "express";
import path from "path";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import cors from "cors";
import { config } from "./config.js";
import { initDb, resetDb } from "./db/index.js";
import { runMigrations } from "./db/migrate.js";
import { apiLimiter } from "./middleware/rateLimit.js";
import { authRouter } from "./routes/auth.js";
import { keysRouter } from "./routes/keys.js";
import { filesRouter, cleanUploadTmp } from "./routes/files.js";
import { foldersRouter } from "./routes/folders.js";
import { sharesRouter } from "./routes/shares.js";
import { whiteboardsRouter } from "./routes/whiteboards.js";
import { adminRouter } from "./routes/admin.js";
import { pagesRouter } from "./routes/pages.js";
import http from "http";
import { WebSocketServer } from "ws";
import { handleWhiteboardConnection } from "./ws/whiteboardWs.js";

const app = express();

// Security
app.use(
	helmet({
		contentSecurityPolicy: false,
	}),
);
app.use(
	cors({
		origin:
			config.nodeEnv === "production"
				? false
				: ["http://localhost:5173", "http://localhost:3000"],
		credentials: true,
	}),
);

// Body parsing
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));
app.use(cookieParser());

// View engine
app.set("view engine", "ejs");
app.set("views", config.paths.views);
app.set("view options", { root: config.paths.views });

// Static files
const publicDir = config.paths.public;
app.use("/static", express.static(publicDir));

// 根级品牌图标：浏览器默认请求 /favicon.ico，iOS 添加到主屏会请求 /apple-touch-icon.png
const BRAND_ROOT_FILES: Record<string, { file: string; type: string }> = {
	"/favicon.ico": {
		file: "favicon.ico",
		type: "image/x-icon",
	},
	"/apple-touch-icon.png": {
		file: "apple-touch-icon.png",
		type: "image/png",
	},
	"/apple-touch-icon-precomposed.png": {
		file: "apple-touch-icon.png",
		type: "image/png",
	},
};
for (const [route, { file, type }] of Object.entries(BRAND_ROOT_FILES)) {
	app.get(route, (_req, res) => {
		res.setHeader("Content-Type", type);
		res.setHeader("Cache-Control", "public, max-age=604800");
		res.sendFile(path.join(publicDir, file));
	});
}

// API rate limiting
app.use("/api", apiLimiter);

// API routes
app.use("/api/auth", authRouter);
app.use("/api/keys", keysRouter);
app.use("/api/files", filesRouter);
app.use("/api/folders", foldersRouter);
app.use("/api/shares", sharesRouter);
app.use("/api/whiteboards", whiteboardsRouter);
app.use("/api/admin", adminRouter);

// Page routes
app.use("/", pagesRouter);

// Error handling
app.use(
	(
		err: any,
		_req: express.Request,
		res: express.Response,
		_next: express.NextFunction,
	) => {
		console.error("Unhandled error:", err);
		res.status(500).json({ error: "Internal server error" });
	},
);

/**
 * 白板实时通道挂载：/ws/whiteboards/:id（鉴权在连接处理中完成）。
 * 独立导出以便测试中手动挂载到自建 http server。
 */
export function attachWhiteboardWs(server: http.Server): void {
	const wss = new WebSocketServer({ noServer: true });
	server.on("upgrade", (req, socket, head) => {
		const m = /^\/ws\/whiteboards\/([A-Za-z0-9-]+)/.exec(req.url || "");
		if (!m) {
			socket.destroy();
			return;
		}
		wss.handleUpgrade(req, socket, head, (ws) => {
			handleWhiteboardConnection(ws, req, m[1]).catch(() => {
				ws.close(1011, "internal error");
			});
		});
	});
}

// Initialize and start (skip listening in test mode)
async function start() {
	try {
		cleanUploadTmp(); // 清理上次运行残留的上传临时文件
		await initDb();
		await runMigrations();
		if (config.nodeEnv === "test") {
			// In test mode, app is used via supertest, no need to listen
			return;
		}
		const server = http.createServer(app);
		attachWhiteboardWs(server);
		server.listen(config.port, config.host, () => {
			console.log(
				`🔒 Cista (密匣) server running at http://${config.host}:${config.port}`,
			);
			console.log(`   Environment: ${config.nodeEnv}`);
			console.log(`   Database: ${config.database.url}`);
			console.log(
				`   Storage: ${config.storage.type} (${config.storage.localPath})`,
			);
		});
	} catch (err) {
		console.error("Failed to start server:", err);
		process.exit(1);
	}
}

// Graceful shutdown
async function shutdown() {
	await resetDb();
	process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

start();

export default app;
