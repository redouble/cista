import fs from "fs";
import path from "path";
import type { Readable } from "node:stream";
import { config } from "../config.js";
import { S3Storage } from "./s3.js";

export interface FileStorage {
	/** 保存文件：data 可以是 Buffer 或可读流（大文件用流避免 OOM） */
	save(filename: string, data: Buffer | Readable): Promise<string>;
	read(storagePath: string): Promise<Buffer>;
	delete(storagePath: string): Promise<void>;
}

export class LocalStorage implements FileStorage {
	async save(filename: string, data: Buffer | Readable): Promise<string> {
		const dir = config.storage.localPath;
		if (!fs.existsSync(dir)) {
			fs.mkdirSync(dir, { recursive: true });
		}
		const fullPath = path.join(dir, filename);
		const fileDir = path.dirname(fullPath);
		if (!fs.existsSync(fileDir)) {
			fs.mkdirSync(fileDir, { recursive: true });
		}
		if (Buffer.isBuffer(data)) {
			fs.writeFileSync(fullPath, data);
		} else {
			// 流式写入：大文件不驻留内存
			await new Promise<void>((resolve, reject) => {
				const ws = fs.createWriteStream(fullPath);
				(data as Readable).on("error", reject);
				ws.on("error", reject);
				ws.on("finish", resolve);
				(data as Readable).pipe(ws);
			});
		}
		return filename; // relative to storage root
	}

	async read(storagePath: string): Promise<Buffer> {
		const fullPath = path.join(config.storage.localPath, storagePath);
		return fs.readFileSync(fullPath);
	}

	async delete(storagePath: string): Promise<void> {
		const fullPath = path.join(config.storage.localPath, storagePath);
		if (fs.existsSync(fullPath)) {
			fs.unlinkSync(fullPath);
		}
	}
}

let storageInstance: FileStorage | null = null;

/** 供测试切换存储实现（每次切换会重置单例） */
export function setStorage(instance: FileStorage | null): void {
	storageInstance = instance;
}

export function getStorage(): FileStorage {
	if (!storageInstance) {
		if (config.storage.type === "local") {
			storageInstance = new LocalStorage();
		} else if (config.storage.type === "s3") {
			storageInstance = new S3Storage(config.storage.s3);
		} else {
			throw new Error(`Unsupported storage type: ${config.storage.type}`);
		}
	}
	return storageInstance;
}
