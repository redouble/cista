import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Resolve database URL: DATABASE_URL (PostgreSQL) or a local file path (SQLite)
const databaseUrl =
	process.env.DATABASE_URL || path.join(__dirname, "..", "data", "cista.db");

// Resolve driver type: explicit DB_TYPE wins, otherwise infer from the URL scheme
function resolveDbType(url: string): "sqlite" | "postgres" {
	if (process.env.DB_TYPE === "sqlite" || process.env.DB_TYPE === "postgres") {
		return process.env.DB_TYPE;
	}
	return url.startsWith("postgres://") || url.startsWith("postgresql://")
		? "postgres"
		: "sqlite";
}

export const config = {
	// Server
	port: parseInt(process.env.PORT || "3000", 10),
	host: process.env.HOST || "0.0.0.0",
	nodeEnv: process.env.NODE_ENV || "development",

	// Database
	database: {
		type: resolveDbType(databaseUrl) as "sqlite" | "postgres",
		url: databaseUrl,
	},

	jwt: {
		secret: process.env.JWT_SECRET || "cista-dev-secret-change-in-production",
		expiresIn: (process.env.JWT_EXPIRES_IN ||
			"7d") as `${number}${"s" | "m" | "h" | "d" | "w" | "y"}`,
	},

	// File storage
	storage: {
		type: process.env.STORAGE_TYPE || "local", // local | s3
		localPath:
			process.env.STORAGE_LOCAL_PATH ||
			path.join(__dirname, "..", "data", "files"),
		uploadTmpPath:
			process.env.STORAGE_UPLOAD_TMP ||
			path.join(__dirname, "..", "data", "upload-tmp"),
		maxFileSize: parseInt(process.env.MAX_FILE_SIZE || "1073741824", 10), // 1GB default
		// S3 兼容存储（DigitalOcean Spaces / MinIO）
		s3: {
			endpoint: process.env.S3_ENDPOINT || "", // 如 https://sgp1.digitaloceanspaces.com 或 http://localhost:9000
			bucket: process.env.S3_BUCKET || "cista",
			region: process.env.S3_REGION || "us-east-1",
			accessKeyId: process.env.S3_ACCESS_KEY_ID || "",
			secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || "",
			forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== "false", // DO Spaces/MinIO 用 path style
		},
	},

	// Share code
	shareCode: {
		length: parseInt(process.env.SHARE_CODE_LENGTH || "8", 10),
		defaultExpiryDays: parseInt(process.env.SHARE_CODE_EXPIRY_DAYS || "7", 10),
		defaultMaxDownloads: parseInt(
			process.env.SHARE_CODE_MAX_DOWNLOADS || "5",
			10,
		),
	},

	// Rate limiting
	rateLimit: {
		windowMs: 15 * 60 * 1000, // 15 minutes
		max: 100, // max requests per window
	},

	// Password
	password: {
		minLength: 8,
		bcryptRounds: 10,
		pbkdf2Iterations: 600000,
	},

	// Email (Zeptomail)
	email: {
		zeptomailApiKey: process.env.ZEPTOMAIL_API_KEY || "",
		zeptomailFromEmail:
			process.env.ZEPTOMAIL_FROM_EMAIL || "noreply@hanqing.in",
		zeptomailFromName: process.env.ZEPTOMAIL_FROM_NAME || "Cista",
	},

	// Email verification
	emailVerification: {
		tokenExpiresInMs: 24 * 60 * 60 * 1000, // 24 hours
		baseUrl: process.env.BASE_URL || "",
	},

	// Paths
	paths: {
		views: path.join(__dirname, "views"),
		public: path.join(__dirname, "..", "public"),
		data: path.join(__dirname, "..", "data"),
	},
};
