/**
 * S3 兼容对象存储驱动（T-106）— 适配 DigitalOcean Spaces / MinIO
 *
 * 通过 @aws-sdk/client-s3 实现 FileStorage 契约：
 *   save / read / delete，路径策略与 LocalStorage 一致（userId/fileId_name）。
 *
 * 配置（config.storage.s3，env）：
 *   S3_ENDPOINT           必填，如 https://sgp1.digitaloceanspaces.com 或 http://localhost:9000
 *   S3_BUCKET             bucket 名（如 cista-dev）
 *   S3_REGION             region（DO Spaces 传区域代码即可，如 sgp1）
 *   S3_ACCESS_KEY_ID      DO 控制台生成的 Spaces Access Key
 *   S3_SECRET_ACCESS_KEY  对应 Secret Key
 *   S3_FORCE_PATH_STYLE   默认 true（DO Spaces / MinIO 均支持 path style）
 */
import {
	S3Client,
	PutObjectCommand,
	GetObjectCommand,
	DeleteObjectCommand,
	HeadBucketCommand,
	CreateBucketCommand,
} from "@aws-sdk/client-s3";
import type { Readable } from "node:stream";
import type { FileStorage } from "./index.js";
import type { config } from "../config.js";

type S3Config = typeof config.storage.s3;

export class S3Storage implements FileStorage {
	private readonly client: S3Client;
	private readonly bucket: string;
	private bucketReady: Promise<void> | null = null;

	constructor(cfg: S3Config) {
		if (!cfg.endpoint) {
			throw new Error(
				"S3 storage requires S3_ENDPOINT (e.g. https://sgp1.digitaloceanspaces.com or http://localhost:9000 for MinIO)",
			);
		}
		if (!cfg.accessKeyId || !cfg.secretAccessKey) {
			throw new Error(
				"S3 storage requires S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY",
			);
		}
		this.bucket = cfg.bucket || "cista";
		this.client = new S3Client({
			endpoint: cfg.endpoint,
			region: cfg.region || "us-east-1",
			credentials: {
				accessKeyId: cfg.accessKeyId,
				secretAccessKey: cfg.secretAccessKey,
			},
			forcePathStyle: cfg.forcePathStyle !== false,
		});
	}

	/** 惰性确保 bucket 存在（幂等；并发安全通过 Promise 合并） */
	private ensureBucket(): Promise<void> {
		if (!this.bucketReady) {
			this.bucketReady = this.ensureBucketInner();
		}
		return this.bucketReady;
	}

	private async ensureBucketInner(): Promise<void> {
		try {
			await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
		} catch (err: any) {
			if (err?.$metadata?.httpStatusCode === 404) {
				await this.client.send(
					new CreateBucketCommand({ Bucket: this.bucket }),
				);
			} else {
				throw err;
			}
		}
	}

	async save(
		filename: string,
		data: Buffer | Readable,
	): Promise<string> {
		await this.ensureBucket();
		await this.client.send(
			new PutObjectCommand({
				Bucket: this.bucket,
				Key: filename,
				Body: data, // AWS SDK v3 原生支持 Readable 流，避免大文件 OOM
			}),
		);
		return filename;
	}

	async read(storagePath: string): Promise<Buffer> {
		await this.ensureBucket();
		const result = await this.client.send(
			new GetObjectCommand({ Bucket: this.bucket, Key: storagePath }),
		);
		const body = result.Body;
		if (!body) return Buffer.alloc(0);
		// Body 是 ReadableStream（node 环境为 Readable），转 Buffer
		const chunks: Buffer[] = [];
		for await (const chunk of body as any as AsyncIterable<Buffer>) {
			chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
		}
		return Buffer.concat(chunks);
	}

	async delete(storagePath: string): Promise<void> {
		await this.ensureBucket();
		await this.client.send(
			new DeleteObjectCommand({ Bucket: this.bucket, Key: storagePath }),
		);
	}
}
