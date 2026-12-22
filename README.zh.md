# 🔒 密匣 (Cista) — 零知识端到端加密文件共享系统

<p align="center">
  <img src="docs/images/logo-horizontal.png" alt="密匣 (Cista) Logo" width="420">
</p>

> **匣中剑气，唯你可启。**

密匣是一个开源自托管 Web 应用，提供零知识端到端加密文件共享。文件在**上传前**就在您的浏览器中完成加密——服务器永远无法查看您的明文数据。

> **无需终端，无需 OpenSSL，无需技术知识。会用网站就会用密匣。**

[![CI](https://github.com/redouble/cista/actions/workflows/test.yml/badge.svg)](https://github.com/redouble/cista/actions/workflows/test.yml)

> **许可证：** Business Source License 1.1 — 详见下方 [📄 许可证](#-许可证) 章节。

---

## ✨ 功能特性

### 🔑 一键密钥生成

使用浏览器原生 Web Crypto API 直接生成 RSA-4096 或 RSA-2048 密钥对。**无需命令行，无需技术知识。** 您的私钥永不离开您的设备。每个账户的私钥存储在独立的用户专属浏览器槽位（private-key:<userId>）中，同一浏览器多账户互不覆盖；旧版单槽位密钥会在指纹校验通过后自动迁移。

个人设置页顶部会醒目显示**当前登录账号与当前浏览器所存密钥是否匹配**：自动识别未配置公钥 / 浏览器无私钥 / 待验证等状态，点击「验证匹配」输入账户密码（仅在本地使用，绝不发送到服务器）即可解密本地私钥并比对其公钥指纹与账号公钥，明确告知「匹配（无需重新生成）」或「不匹配（需导入备份或重新生成）」。

### 🔒 端到端加密

- **AES-256-GCM** 使用独立的随机密钥对每个文件进行加密
- **RSA-4096 或 RSA-2048** 使用接收人的公钥加密文件加密密钥
- 文件在**上传前**即在浏览器中加密——服务器仅存储密文
- 解密在**下载后**的浏览器中完成
- 所有密码输入（生成密钥对、导入私钥备份、生成分享码、兑换下载解密、删除账户）均通过**密文输入框**，绝不使用明文提示框
- 上传页支持**一次选择或拖拽多个文件**（最多 100 个），队列逐个加密上传（每个文件独立加密密钥），单项状态/失败不阻塞其余文件

### 📤 通过分享码安全分享

- 生成 6-8 位字母数字分享码（大写字母+数字，排除易混淆字符）
- 面向未注册用户分享时邮箱为选填（弹窗内有提示）；面向注册用户分享时会通过 Cookie 记住上次填写的收件人邮箱
- **两种分享模式：**
  1. **对已注册用户** — 使用接收人公钥加密，安全性最高
  2. **对未注册用户（一次性分享）** — 生成临时密钥对，**无需登录即可下载**
- 首页和顶栏都有「兑换分享码」入口，任何人可直接访问
- 可配置有效期限和下载次数
- 随时撤销分享码
- 文件详情页可查看每个分享码的下载状态（已下载/待下载 + 最近下载时间）

### 👥 完整用户管理

基于邮箱的注册和登录（含邮箱验证）、修改密码（二次确认）、密码重置流程、账号删除（同步清理所有数据）、管理后台。

### 📁 文件夹与文件管理

- 支持创建 / 重命名 / 删除（仅空文件夹）文件夹
- 文件支持改名、移动到文件夹、复制（可指定目标文件夹与新名称）
- 上传页支持直接上传到指定文件夹（从文件夹视图跳转自动携带）

### 🎨 浅色 / 暗色双主题

- 顶栏一键切换浅色/暗色主题，选择持久化到浏览器（localStorage）
- 默认跟随系统外观偏好，渲染前应用主题避免暗色闪屏
- 全部页面（含表单控件、弹窗、Toast）完整暗色适配，边框采用透明度修饰避免暗色下对比过强

### 🎨 品牌标识与站点图标

- 全套视觉资产（金属蓝 #2D93E1 系）：横排主标志、竖排标志、图形标、字标、单色版、App 图标与 favicon
- 页头与首屏使用双环互扣图形标，浅色用金属蓝版、暗色自动切换纯白版
- 完整站点图标：`/favicon.ico`（16/32/48/64 多尺寸）、16/32/48 PNG、`apple-touch-icon`（180）、PWA manifest（192/512）、`theme-color`
- 社交分享卡片 `og-image.png`（1200×630，深底 #0B1018）与 OG / Twitter Card 元信息（标题走中英 i18n）

### 📝 白板实时协作（端到端加密）

- 创建白板并通过 8 位分享码邀请已注册用户（仅 registered 模式）
- 统一兑换页：输入分享码后自动识别是文件分享还是白板，无需区分入口
- 所有者可删除自己创建的已关闭白板（级联清空成员与密文内容）
- Markdown 格式工具栏：粗体/斜体/下划线/删除线/行内代码/链接/标题/引用/列表/任务列表/表格/分割线/emoji 面板
- CodeMirror 6 编辑器，Markdown 语法高亮，适配浅色/暗色主题
- 基于 Yjs CRDT 的双向实时协同编辑，WebSocket 低延迟同步，断线自动重连
- 零知识加密：白板内容以 AES-GCM 加密的 Yjs 增量更新形式存储与传输，DEK 用成员公钥加密分发，加解密全部在浏览器本地完成，服务端无法读取任何明文

### 🌐 多语言支持

支持中文和英文两种语言，易于扩展更多语言。

### 📜 法律页面

内置隐私协议和服务条款页面（中英双语），页脚提供入口链接。注册时需明确勾选同意服务条款。

### 📦 技术栈

| 层         | 技术                                               |
| ---------- | -------------------------------------------------- |
| 前端       | TypeScript, HTMX, Alpine.js, Tailwind CSS          |
| 后端       | TypeScript (Node.js), Express.js                   |
| 数据库     | SQLite (开发) / PostgreSQL (生产) — 通过 DataAccess 抽象层     |
| 加密       | Web Crypto API (浏览器端), bcrypt (服务端)         |
| 文件存储   | 本地文件系统 (开发) / S3 兼容存储含 DigitalOcean Spaces (生产) |
| 认证       | JWT (HTTP-only Cookie)                             |

---

## 🚀 快速启动

### 前提条件

- Node.js 18+
- npm

### 一键安装

```bash
git clone https://github.com/your-org/cista.git
cd cista
bash scripts/setup.sh
```

### 手动安装

```bash
# 安装依赖
cd server && npm install && cd ..
cd client && npm install && cd ..

# 创建数据目录
mkdir -p server/data

# 复制环境变量模板并按需调整
cp server/.env.example server/.env

# 运行数据库迁移（创建表 + schema_migrations）
cd server && npx tsx src/db/migrate.ts && cd ..

# 创建管理员用户（默认: admin@cista.local / Admin123!）
cd server && npx tsx src/db/seed.ts && cd ..

# 启动服务器
cd server && npx tsx src/index.ts
```

服务器运行在 **<http://localhost:3000**。>

### 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 服务端口 |
| `HOST` | `0.0.0.0` | 服务主机 |
| `NODE_ENV` | `development` | 运行环境（`development` / `production` / `test`） |
| `DB_TYPE` | 自动（`sqlite`/`postgres`） | 数据库驱动 — 省略时按 `DATABASE_URL` 协议自动推断 |
| `DATABASE_URL` | `./data/cista.db` | SQLite 数据库路径，或 `postgres://...`（PostgreSQL） |
| `JWT_SECRET` | 开发默认值 | JWT 签名密钥（生产环境务必设置强值） |
| `JWT_EXPIRES_IN` | `7d` | JWT 有效期 |
| `STORAGE_TYPE` | `local` | `local`（文件系统）或 `s3`（S3 兼容存储） |
| `STORAGE_LOCAL_PATH` | `./data/files` | 本地存储目录 |
| `STORAGE_UPLOAD_TMP` | `./data/upload-tmp` | 大文件上传临时目录（磁盘落盘，避免内存溢出） |
| `MAX_FILE_SIZE` | `1073741824` (1GB) | 单文件上传上限（字节） |
| `S3_ENDPOINT` | — | S3 端点，如 `https://sgp1.digitaloceanspaces.com` 或 `http://localhost:9000`（MinIO） |
| `S3_BUCKET` | `cista` | S3 bucket 名称 |
| `S3_REGION` | `us-east-1` | S3 区域代码（DO Spaces 如 `sgp1`） |
| `S3_ACCESS_KEY_ID` | — | S3/Spaces 访问密钥（`STORAGE_TYPE=s3` 时必填） |
| `S3_SECRET_ACCESS_KEY` | — | S3/Spaces 密钥（`STORAGE_TYPE=s3` 时必填） |
| `S3_FORCE_PATH_STYLE` | `true` | Path-style 请求（DO Spaces / MinIO） |
| `ADMIN_EMAIL` | `admin@cista.local` | 初始管理员邮箱 |
| `ADMIN_PASSWORD` | `Admin123!` | 初始管理员密码（生产环境务必修改） |
| `BASE_URL` | `http://localhost:3000` | 对外访问地址（邮件验证链接用） |
| `ZEPTOMAIL_API_KEY` | — | Zeptomail 邮件服务 API 密钥 |
| `ZEPTOMAIL_FROM_EMAIL` | `noreply@hanqing.in` | 发件邮箱 |
| `ZEPTOMAIL_FROM_NAME` | `Cista` | 发件人名称 |
| `DEFAULT_STORAGE_PER_USER` | `1073741824` | 每用户存储配额（字节，初始化 `system_config`） |

---

## 🚢 部署指南

### 方案 A — 快速部署（SQLite + 本地文件系统）

适合个人使用/评估，无需任何外部服务。

```bash
# 1. 安装依赖
cd server && npm install

# 2. 配置
cp .env.example .env
#   - 保持 DATABASE_URL=./data/cista.db（SQLite）
#   - 保持 STORAGE_TYPE=local

# 3. 迁移 + 种子
npx tsx src/db/migrate.ts
npx tsx src/db/seed.ts

# 4. 运行
npx tsx src/index.ts
# 服务地址 http://localhost:3000
```

### 方案 B — 生产部署（PostgreSQL + DigitalOcean Spaces）

推荐用于公开/多用户部署。文件存 DO Spaces，元数据存 PostgreSQL。

#### 1. 准备 PostgreSQL

创建数据库和用户（也可用托管实例，如 DO Managed Databases）：

```sql
CREATE DATABASE cista;
CREATE USER cista WITH PASSWORD 'choose-a-strong-password';
GRANT ALL PRIVILEGES ON DATABASE cista TO cista;
```

#### 2. 准备 DigitalOcean Spaces

1. 在 DO 控制台创建 **Spaces** bucket（区域如 `sgp1`）。
2. 生成 **API 密钥**：DO 控制台 → **API** → **Spaces Keys** → *Generate New Key*（Access Key + Secret Key 只显示一次）。

#### 3. 配置服务环境变量

```bash
# server/.env（生产）
NODE_ENV=production
DB_TYPE=postgres
DATABASE_URL=postgres://cista:choose-a-strong-password@<db-host>:5432/cista
# DO 托管数据库强制 SSL。pg v8.23+ 请追加：
#   ?uselibpqcompat=true&sslmode=require

JWT_SECRET=<生成一段长随机字符串>   # 如 openssl rand -hex 64
BASE_URL=https://cista.example.com

# 对象存储（DO Spaces）
STORAGE_TYPE=s3
S3_ENDPOINT=https://sgp1.digitaloceanspaces.com
S3_BUCKET=cista
S3_REGION=sgp1
S3_ACCESS_KEY_ID=<你的 spaces 访问密钥>
S3_SECRET_ACCESS_KEY=<你的 spaces 密钥>
S3_FORCE_PATH_STYLE=true

# 邮件（可选但推荐 — 邮箱验证依赖邮件）
ZEPTOMAIL_API_KEY=<你的 zeptomail 密钥>
ZEPTOMAIL_FROM_EMAIL=noreply@cista.example.com

# 管理员（务必修改开发默认值！）
ADMIN_EMAIL=admin@cista.example.com
ADMIN_PASSWORD=<强密码>
```

#### 4. 迁移、种子与启动

```bash
cd server
npx tsx src/db/migrate.ts   # 在 PostgreSQL 中创建表 + schema_migrations
npx tsx src/db/seed.ts       # 创建管理员用户

# 生产构建与启动
npm run build
NODE_ENV=production node dist/index.js
```

推荐：用 **pm2** 进程守护，并通过 **nginx** 反向代理对外提供服务。

```bash
# pm2 进程管理（自动重启 + 开机自启）
npm i -g pm2
pm2 start dist/index.js --name cista
pm2 startup && pm2 save
```

nginx 站点配置（`/etc/nginx/sites-available/cista`），然后软链到 `sites-enabled`：

```nginx
server {
    listen 80;
    server_name cista.example.com;
    client_max_body_size 1100M;   # 需 >= MAX_FILE_SIZE

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_request_buffering off;   # 大文件流式上传
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
    }
}
```

随后用 `certbot --nginx -d cista.example.com` 申请 TLS 证书。

#### 5. 验证

- 访问 `https://cista.example.com` — 注册、验证邮箱、生成密钥、上传并分享文件。
- 用管理员登录查看 **管理后台** → 系统配置 / 用户管理。
- 文件进入 `cista` bucket（可在 DO Spaces 控制台确认）。

> **零知识说明：** 服务器永远不持有解密密钥，因此带宽 + 存储是主要运营成本 — 开放给用户前请先通过 `DEFAULT_STORAGE_PER_USER` 与 `MAX_FILE_SIZE` 配置好配额。

#### 6. 一键部署脚本（增量更新）

首次部署完成后，后续版本更新使用 `.deploy/deploy.sh` 一键完成（含发布前质量门禁与线上验证）：

```bash
# 完整部署：本地 tsc + 测试 → rsync 同步代码 → 远程构建 + pm2 重启 → 视图抽查 → HTTPS 验证
bash .deploy/deploy.sh

# 新增了 npm 依赖时：强制在服务器执行 npm install
bash .deploy/deploy.sh --install

# 服务器代码已同步，仅重新构建并重启（跳过 rsync）
bash .deploy/deploy.sh --no-sync

# 只验证生产环境健康度，不部署（登录页 200 / WebSocket 握手 101 / 兑换 API 200）
bash .deploy/deploy.sh --verify
```

脚本流程（任一步失败立即中止）：

| 步骤 | 内容 |
| --- | --- |
| 0 | 本地 `tsc --noEmit` + 全量测试（测试不通过不会上线） |
| 1 | rsync 同步 `server/` → 服务器（排除 node_modules / dist / data / .env / *.db） |
| 2 | 远程 `npm run build`（package*.json 有变化时自动 npm install）+ `pm2 restart` |
| 3 | 服务器 dist 视图完整性抽查 |
| 4 | HTTPS 端到端验证：登录页 200 / WS 握手 101 / resolve API 200 |

> **前置条件：** `.deploy/` 目录内需有 `askpass.sh`（SSH 密码，经 SSH_ASKPASS 机制提供）与 `remote.sh`（远程执行器）；脚本顶部的服务器地址 / SSH 端口 / 域名按实际环境修改。

### 运行测试

```bash
cd server

# 单元 + 集成测试（SQLite）
npm test

# 同一套测试跑 PostgreSQL
TEST_DB=postgres npm test

# 存储契约测试（LocalStorage + S3/MinIO）
TEST_STORAGE=s3 npm test
```

## 🏗️ 系统架构

```
cista/
├── server/                    # 后端 (Express.js)
│   ├── src/
│   │   ├── index.ts          # 入口
│   │   ├── config.ts         # 配置（环境变量驱动）
│   │   ├── db/               # 数据库层（DataAccess 抽象）
│   │   │   ├── index.ts      # DataAccess 门面（dbGet/dbAll/dbRun/transaction）
│   │   │   ├── types.ts      # DataAccess 接口定义
│   │   │   ├── drivers/      # 方言驱动
│   │   │   │   ├── sqlite.ts     # SQLite（sql.js）
│   │   │   │   └── postgres.ts   # PostgreSQL（pg 连接池，方言改写）
│   │   │   ├── migrate.ts    # 版本化迁移（schema_migrations）
│   │   │   └── seed.ts       # 管理员种子
│   │   ├── routes/           # API 与页面路由
│   │   │   ├── auth.ts       # 认证接口
│   │   │   ├── keys.ts       # 公钥管理
│   │   │   ├── files.ts      # 文件管理（磁盘临时文件上传）
│   │   │   ├── shares.ts     # 分享码管理
│   │   │   ├── admin.ts      # 管理接口
│   │   │   └── pages.ts      # 页面渲染
│   │   ├── middleware/       # Express 中间件
│   │   ├── storage/          # 文件存储抽象
│   │   │   ├── index.ts      # FileStorage 接口 + LocalStorage
│   │   │   └── s3.ts         # S3 兼容存储（DO Spaces / MinIO）
│   │   ├── i18n/             # 国际化
│   │   └── views/            # EJS 视图模板
│   ├── tests/                # Vitest 测试（SQLite + PostgreSQL 双跑）
│   └── data/                 # SQLite 数据库、上传文件、上传临时目录
├── client/                   # 前端构建
│   ├── src/
│   │   ├── main.ts           # 入口
│   │   └── crypto/           # Web Crypto API 加密助手
│   └── vite.config.ts
├── scripts/
│   └── setup.sh              # 一键安装脚本
└── package.json              # 根工作空间
```

### 数据库表结构

| 表                        | 说明                         |
| ------------------------- | ---------------------------- |
| **users**                 | 用户账户（密码哈希、角色）   |
| **user_keys**             | RSA 公钥与指纹           |
| **files**                 | 加密文件元数据与存储路径     |
| **share_codes**           | 分享码（加密DEK、访问控制）  |
| **password_reset_tokens** | 限时密码重置令牌             |
| **system_config**         | 键值对系统配置               |
| **schema_migrations**     | 已应用的迁移版本（版本化迁移记录） |

---

## 🔐 安全设计

### 零知识架构

```
┌─────────────────────┐          ┌──────────────────────┐
│     发送者浏览器    │          │        服务器        │
│                     │          │                      │
│  1. 生成文件密钥    │ ──────►  │  仅存储：            │
│  2. 使用 AES-256-   │  上传    │  • 加密后的文件      │
│     GCM 加密文件    │          │  • 加密后的文件密钥  │
│  3. 使用接收人公钥  │          │  • 公钥              │
│     加密文件密钥    │          │  • 密码哈希          │
│  4. 清除明文文件和  │          │                      │
│     文件密钥        │          │  无法解密：          │
│                     │          │  • 文件 ✗            │
│                     │          │  • 文件密钥 ✗        │
└─────────────────────┘          │  • 私钥 ✗            │
         │                       └──────────────────────┘
         │    分享码                      │
         ▼                                ▼
┌─────────────────────┐          ┌──────────────────────┐
│     接收者浏览器    │◄─────────│  (或分享码链接)      │
│                     │  下载    │                      │
│  1. 下载加密文件    │          │                      │
│  2. 使用私钥解密    │          │                      │
│     文件密钥        │          │                      │
│  3. 使用文件密钥    │          │                      │
│     解密文件        │          │                      │
└─────────────────────┘          └──────────────────────┘
```

### 加密算法

| 用途           | 算法                             |
| -------------- | -------------------------------- |
| 文件加密       | AES-256-GCM（每文件随机 IV）     |
| 密钥加密       | RSA-OAEP (SHA-256)                |
| 密钥生成       | RSA-4096 / RSA-2048                |
| 密钥派生       | PBKDF2（600,000 次迭代）         |
| 密码哈希       | bcrypt（cost 10）                |

### 安全措施

- 所有私钥**仅在浏览器中**生成和存储（IndexedDB）
- 私钥使用用户密码派生的密钥进行加密存储
- 服务器零知识：不存储明文文件、私钥或密码
- JWT 令牌使用 HTTP-only Cookie（JavaScript 不可访问）
- 认证接口限流保护
- 密码强度要求
- 完全可审计——全部源代码开放

---

## 📋 竞品对比

| 特性                   | **密匣 (Cista)**         | Vellaris              | Privipod        | Yopass         |
| ---------------------- |:------------------------:|:---------------------:|:---------------:|:--------------:|
| **一键密钥生成**       | ✅ 浏览器端生成          | ❌ 命令行操作         | ❌ 命令行操作   | ❌ 命令行操作  |
| **对未注册用户分享**   | ✅ "一次性分享"          | ❌                    | ✅              | ✅             |
| **文件管理后台**       | ✅ 完整增删查改          | ✅                    | ❌              | ❌             |
| **分享码管理**         | ✅ 撤销、期限、限制      | ❌                    | 有限            | 有限           |
| **自托管**             | ✅ 开源                  | ✅                    | ✅              | ✅             |
| **端到端加密**         | ✅ AES-256-GCM + RSA     | ✅ AES-256 + RSA-4096 | ✅ 浏览器端     | ✅ OpenPGP     |
| **零知识**             | ✅                       | ✅                    | ✅              | ✅             |
| **管理后台**           | ✅ 用户和系统管理        | ❌                    | ❌              | ❌             |
| **国际化**             | ✅ 中英双语              | ❌ 仅英文             | ❌ 仅英文       | ❌ 仅英文      |
| **许可证**             | BSL 1.1（4年→Apache 2.0）| —                     | AGPL v3         | GPL v3         |

---

## 🧪 开发

```bash
# 运行测试
cd server && npm test

# 启动开发模式
npm run dev
```

### 测试覆盖

- **252 个测试**（SQLite）/ **252 个测试**（PostgreSQL 16）— 两种数据库双跑
- 数据库操作 + 64 个 API 集成测试覆盖所有端点
- 8 个存储契约测试（LocalStorage）+ 14 个（S3/MinIO）
- 6 个大文件上传通道测试（大文件、临时文件清理、流式写入）
- 8 个多文件上传测试（多选/拖拽多文件、队列 UI、数量上限 100、批量上传、中英 i18n）
- 10 个暗色主题测试（darkMode 配置、防闪烁初始化、切换按钮、dark: 变体渲染、i18n）
- 19 个文件夹/文件操作测试（文件夹 CRUD、文件改名/移动/复制、folderId 上传、UI、i18n）
- 10 个密钥匹配状态测试（个人设置页状态横幅、inspectKeyMatch/verifyKeyMatch、密码不离开本地、中英 i18n）
- 6 个 keystore 运行时测试（真实 WebCrypto + 模拟 IndexedDB：生成→存储→验证匹配、密码错误、密钥不一致、旧版记录迁移）
- 13 个品牌资源测试（favicon/App 图标/图形标文件与尺寸、ICO/PNG 魔数、webmanifest 校验、品牌资源 HTTP 端点、页头/首屏/OG 元信息渲染、中英 i18n）
- 运行：`cd server && npm test` · PostgreSQL：`TEST_DB=postgres npm test` · S3：`TEST_STORAGE=s3 npm test`

### 品牌资源（Logo / 图标）

站点使用的图标与品牌图均由「密匣 Logo 素材包」派生，可通过脚本一键重新生成：

```bash
# 素材包目录可省略，默认读取 WSL 下的 Windows 素材目录
bash scripts/build-brand-assets.sh [素材包目录]
```

| 输出文件 | 用途 |
|---|---|
| `server/public/favicon.ico`、`favicon-{16,32,48}.png` | 浏览器标签页图标（多尺寸） |
| `server/public/apple-touch-icon.png` | iOS 主屏图标（180，不透明） |
| `server/public/icon-{192,512}.png` | PWA manifest 图标 |
| `server/public/brand-mark.png` / `brand-mark-white.png` | 页头与首屏图形标（金属蓝 / 暗色主题纯白） |
| `server/public/og-image.png` | 社交分享卡片（1200×630） |
| `docs/images/logo-horizontal.png` | 文档用横排主标志 |

路由约定：`/favicon.ico`、`/apple-touch-icon.png` 挂在根路径（浏览器默认请求路径），其余资源经 `/static/*` 提供；图标与品牌资源随 `server/` 一起由 `deploy.sh` 同步上线，无需额外 nginx 配置。

---

## 📄 许可证

**Business Source License 1.1**

版权所有 © 2026 Cista 贡献者

**许可协议：** 本软件采用 Business Source License 1.1 授权。

**变更日期：** 自每个版本发布之日起 4 年后（例如 2026 年 7 月发布的版本，将在 2030 年 7 月变更为 Apache 2.0），本软件将自动变更为 **Apache License 2.0**。

**额外使用授权：** 您可以在开发、测试和个人非生产环境中自由使用本软件。对于生产环境的部署，若实例数超过特定限制，请联系作者获取商业授权。

**限制：** 在变更日期之前，不得将本软件用于商业托管或作为 SaaS 产品的一部分提供给第三方，除非获得明确授权。

完整条款详见 [LICENSE](LICENSE) 文件。

---

## ☕ 赞助

如果你觉得这个项目有帮助，欢迎赞助支持持续开发。

### 微信赞赏 (WeChat Pay)

<img src="docs/wechat-qr.png" width="200" alt="微信赞赏码" />

### 支付宝 (Alipay)

<img src="docs/alipay-qr.png" width="200" alt="支付宝收款码" />

### PayPal

<p>
  <a href="https://paypal.me/redouble117" target="_blank">
    <img src="https://img.shields.io/badge/PayPal-00457C?style=for-the-badge&logo=paypal&logoColor=white" alt="PayPal" />
  </a>
</p>

**感谢所有支持者！** 🙏

---

## ⭐ Star History

<a href="https://www.star-history.com/#redouble/cista&Date">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=redouble/cista&type=Date&theme=dark" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=redouble/cista&type=Date" />
   <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=redouble/cista&type=Date" />
 </picture>
</a>

---

## ⚠️ 安全免责声明

**重要：使用前请仔细阅读**

1. **无担保：** 本软件按「现状」提供，不附带任何明示或暗示的担保，包括但不限于适销性、特定用途适用性和非侵权的保证。

2. **责任限制：** 在任何情况下，作者或版权持有者均不对因使用本软件而产生的任何索赔、损害或其他责任负责，无论该责任是基于合同、侵权或其他原因。

3. **安全审计：** 尽管本软件采用了端到端加密等安全措施，但**没有软件是绝对安全的**。在生产环境部署前，**必须**由合格的安全专家进行独立的安全审计和渗透测试。

4. **密钥管理：** 用户对其私钥的安全负全部责任。丢失私钥将导致加密数据永久无法访问。作者无法恢复丢失的密钥或加密数据。

5. **法律合规：** 用户有责任确保其使用本软件的方式符合所有适用的当地、国家和国际法律法规。

6. **第三方依赖：** 本软件依赖第三方库和服务。作者不对这些第三方组件的安全性或行为负责。

7. **数据备份：** 建议用户定期备份数据。作者不对因数据丢失造成的任何损害承担责任。

8. **版本更新：** 建议用户始终使用最新版本。旧版本可能存在已知的安全漏洞。
