import { cpSync, existsSync } from "fs";
// 构建后把 EJS 视图复制到 dist（tsc 只编译 .ts，不复制模板）
if (existsSync("src/views")) {
  cpSync("src/views", "dist/views", { recursive: true });
  console.log("✅ Views copied to dist/views");
}
