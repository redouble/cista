# 密匣 Cista — SaaS 开发计划（Development Plan）

> 版本：v0.3 · 2026-08-09 · 基于 docs/saas-plan.md 细化
> 已确认决策：① 保留开源双轨制 ② 目标市场海外 ③ 支付/定价后置，先做架构改造 ④ 本计划按优先级与依赖细化任务清单 ⑤ M1/M2 均在 saas 分支完成 ⑥ 对象存储选用 DigitalOcean Spaces ⑦ 支付通道选用 PayPal

---

## 一、双轨制与分支策略（已确认）

| 分支 | 定位 | 技术栈 |
| --- | --- | --- |
| **master** | 开源版：完整可用的自托管产品（延续 BSL 1.1 双轨承诺） | SQLite + 本地存储（维持现状，不引入 M1/M2 改造） |
| **saas** | SaaS 版：开源能力 + M1 架构改造 + 商业化/运营功能 | PostgreSQL + DigitalOcean Spaces（S3 兼容） |

**已确认决策：M1（架构地基）与 M2（商业化核心）均在 saas 分支完成。**

- master 分支保持现状（SQLite + 本地存储），仅接收 bugfix 与开源功能迭代
- saas 分支承载全部 SaaS 化改造（M1 架构 + M2 商业化 + M3~M5）
- 同步机制：master 的 bugfix 按 AGENTS.md 流程定期 cherry-pick 到 saas（每次需用户确认）
- 分支分叉是预期结果：master 维持 sql.js/本地存储，saas 演进为 PG/Spaces；靠 master → saas 单向 cherry-pick 控制冲突

---

## 二、总体架构目标（配置驱动，双轨共存）

```
                    ┌─────────────────────────────┐
                    │         Cista Server        │
                    │                             │
   env 切换 ───────►│  DataAccess 抽象层           │
                    │  ├─ SQLiteDriver (sql.js)   │  ← master 分支
                    │  └─ PostgresDriver (pg)     │  ← saas 分支
                    │                             │
                    │  FileStorage 抽象层          │
                    │  ├─ LocalStorage            │  ← master 分支
                    │  └─ S3Storage (DigitalOcean Spaces)  │  ← saas 分支
                    │                             │
                    │  后台任务框架 (node-cron)    │
                    │  配置校验 (zod env)          │
                    └─────────────────────────────┘
```

**核心原则**：

1. `dbGet/dbAll/dbRun/transaction` 签名保持不变 → routes 层几乎零改动
2. 存储接口 `FileStorage` 已存在 → 补 S3 实现即可
3. saas 分支内仍保持配置驱动（env 切换 SQLite/PG、Local/S3），便于开发测试与回退；master 分支不引入这些改造
4. 每个任务必须带测试（AGENTS.md 要求）

---

## 三、任务清单

### M1 架构地基（P0 优先，本轮执行）

#### 阶段 1a — 数据层（最大风险，先啃）

**✅ T-101 数据访问接口抽象** `[P0] [依赖: 无] [工作量: M]`

- 定义 `DataAccess` 接口：`dbGet / dbAll / dbRun / transaction<T>(fn)`
- 新增 `db/index.ts` 改为导出接口实例（对外签名不变，routes 层仅增加 await）
- 验收：现有 74 个测试全绿；接口被全部路由引用
  - ✅ 2026-08-09 完成：`db/types.ts` 定义接口；`db/index.ts` 改为 DataAccess 门面；8 个引用文件全部接入 await

**✅ T-102 SQLite 驱动封装** `[P0] [依赖: T-101] [工作量: M]`

- 把 sql.js 现有逻辑（initDb/saveDb/dbAll/dbGet/dbRun）收拢为 `SqliteDriver implements DataAccess`
- 保留 WAL、外键、落盘机制；事务实现
- 验收：74 测试全绿；`saveDb` 行为不变
  - ✅ 2026-08-09 完成：`db/drivers/sqlite.ts`（事务内不落盘、COMMIT 统一落盘）

**✅ T-103 PostgreSQL 驱动实现** `[P0] [依赖: T-101, T-102] [工作量: L]`

- 引入 `pg`（连接池）；实现 `PostgresDriver implements DataAccess`
- 方言适配：占位符 `?`→`$n`、布尔 `0/1`↔`BOOLEAN`、日期 TEXT↔TIMESTAMPTZ、BLOB↔BYTEA、`last_insert_rowid`→`RETURNING id`、UPSERT 语法差异
- `DATABASE_URL` / `DB_TYPE` 环境变量切换
- 验收：同一查询在 SQLite 与 PG 返回一致结果（契约测试）
  - ✅ 2026-08-09 完成：`db/drivers/postgres.ts`（占位符重写、INSERT OR IGNORE/REPLACE 方言翻译、结果归一化、测试 schema 隔离）

**✅ T-104 版本化迁移机制** `[P0] [依赖: T-103] [工作量: L]`

- 现状 migrate.ts 是硬编码 `CREATE TABLE IF NOT EXISTS` + ALTER，替换为版本化迁移 runner（TS 迁移数组，含已执行记录表）
- 现有 6 张表迁移到新机制，双方言 SQL；**已有 SQLite 数据必须可保留迁移**
- 验收：全新库可迁移到最新版本；已有库无损升级；PG/SQLite 各跑一遍
  - ✅ 2026-08-09 完成：`schema_migrations` 版本表 + 迁移数组（v1 baseline 幂等兼容老库）+ 方言感知列检测

**✅ T-105 测试双跑（SQLite + PostgreSQL）** `[P0] [依赖: T-103, T-104] [工作量: M]`

- vitest 默认跑 SQLite；`TEST_DB=postgres` 时跑 PG（测试用独立测试库）
- CI（GitHub Actions）增加 postgres service 容器
- 验收：全部测试在两种数据库上通过（CI 矩阵）
  - ✅ 2026-08-09 完成：`tests/helpers/setup.ts` 双跑 helper（TEST_DB 切换 + PG 每文件独立 schema 并行隔离）；**89 个测试在 SQLite 与 PostgreSQL 16 上全部通过**；CI 矩阵归 T-113

#### 阶段 1b — 存储层（可与 1a 并行）

**✅ T-106 对象存储实现（DigitalOcean Spaces）** `[P0] [依赖: 无] [工作量: M]`

- 引入 `@aws-sdk/client-s3`；`S3Storage implements FileStorage`（save/read/delete，支持 Buffer 与流式数据）
- Spaces 与 AWS S3 API 兼容：配置 endpoint `https://<region>.digitaloceanspaces.com`、bucket（如 `cista-<env>`）、region、Access Key/Secret Key（DO 控制台生成）
- 存储路径策略与现有 `userId/fileId_name` 保持一致
- 验收：S3Storage 单元测试通过（mock 或本地 MinIO 模拟 Spaces 契约）
  - ✅ 2026-08-09 完成：`src/storage/s3.ts`（S3Client + ensureBucket 惰性建桶 + 流式 Body）；`config.storage.s3` env 配置；`getStorage()` 支持 `STORAGE_TYPE=s3`

**✅ T-107 存储契约测试** `[P0] [依赖: T-106] [工作量: S]`

- LocalStorage 与 S3Storage 跑同一套契约测试（save/read/delete/覆盖/删除不存在）
- 验收：双实现通过同一套测试（本地用 MinIO 模拟 DO Spaces，生产直连）
  - ✅ 2026-08-09 完成：`tests/storage-contract.test.ts` 同一套 7 用例双跑；Local 8 个 + S3（本地 MinIO）14 个测试全绿；`TEST_STORAGE=s3` 切换

**✅ T-108 大文件上传通道改造** `[P1] [依赖: 无] [工作量: M]`

- `multer.memoryStorage` → 磁盘临时文件（或流式）；`express.json` 50mb 限制与文件上传解耦
- 上传超限/中断的临时文件清理
- 验收：1GB 级文件上传不 OOM；上传/下载集成测试（小文件回归 + 大文件冒烟）
  - ✅ 2026-08-09 完成：multer `diskStorage` 落盘 `data/upload-tmp`（随机前缀防路径穿越）；`FileStorage.save` 支持 `Buffer | Readable` 流式（Local 流式写、S3 原生流 Body）；上传成功/失败均清理临时文件；启动时 `cleanUploadTmp()` 清理残留；`tests/upload-channel.test.ts` 6 用例（8MB 大文件、残留检查、超限/缺 key 清理、流式写）

#### 阶段 1c — 运维与部署（依赖 1a/1b 产物）

**T-111 配置与密钥管理** `[P0] [依赖: 无] [工作量: S]`

- 用 zod 校验 config 全部 env；生产环境强制 `JWT_SECRET`/`ADMIN_PASSWORD` 显式设置（缺失则启动失败并给出明确报错）
- 移除/警告开发默认值（现 config.ts 有 dev fallback，SaaS 版必须禁用）
- 验收：缺关键 env 启动即失败；测试通过

**T-109 后台任务框架** `[P1] [依赖: T-101] [工作量: M]`

- 引入 `node-cron`（轻量，不引 Redis 依赖）；任务注册机制；单实例执行锁（数据库锁表或 env 标志，防多实例重复执行）
- 验收：定时任务可注册/执行/测试（用短周期任务验证）

**T-110 清理任务实现** `[P1] [依赖: T-109] [工作量: M]`

- 过期分享码自动失效/删除；孤儿文件回收（存储中有、DB 无记录）；过期未验证用户清理（如 7 天）
- 验收：集成测试覆盖各清理场景

**T-112 Docker 化部署** `[P1] [依赖: T-103, T-106, T-109] [工作量: L]`

- server Dockerfile（多阶段构建）；docker-compose：app + postgres + minio（本地模拟 DO Spaces）+ （可选 redis）
- 环境变量模板（.env.example 补齐）
- 验收：`docker compose up` 后注册→密钥→上传→分享全流程可用

**T-113 CI 流水线增强** `[P1] [依赖: T-105, T-107] [工作量: M]`

- 测试矩阵：sqlite + postgres；存储契约测试（minio service 模拟 DO Spaces 或 mock）
- 验收：PR 全绿，矩阵覆盖双库双存储
**✅ 生产部署（2026-08-15，pm2 + nginx，非 Docker）**

- 目标服务器：DigitalOcean Droplet（134.209.13.96:5522，Ubuntu 24.04，共享主机）
- 运行时：Node.js 20.20.2（NodeSource）+ pm2 进程守护（pm2 startup 开机自启）
- 数据库：DO Managed PostgreSQL（cista 库，SSL 强制；连接串追加 ?uselibpqcompat=true&sslmode=require）
- 对象存储：DO Spaces（cista-oss @ sfo3，STORAGE_TYPE=s3）
- 反代：nginx cista.eonmyst.com → 127.0.0.1:3001（client_max_body_size 1100M，proxy_request_buffering off）；TLS 待 DNS 生效后用 certbot 申请
- 构建修复：
pm run build 增加 scripts/copy-assets.mjs 复制 EJS 视图到 dist/views；seed.ts/migrate.ts 补 import "dotenv/config"
- 验证：迁移应用、管理员 seed、登录 200、Spaces put/get/delete 全通过
- ✅ 2026-08-15 续：DNS A 记录已配置生效；certbot 签发 Let's Encrypt 证书（有效期至 2026-11-13，自动续期）；nginx 启用 HTTPS + HTTP 301 跳转；BASE_URL 已更新为 https://cista.eonmyst.com

### M2 商业化核心（saas 分支执行；启动依赖定价/支付选型决策）

| 编号 | 任务 | 优先级 | 依赖 | 工作量 |
| --- | --- | --- | --- | --- |
| T-201 | 数据模型：plans / subscriptions / usage（现 users 表扩展套餐字段） | P0* | T-101 | L |
| T-202 | PayPal 集成：Checkout/订阅 API、Webhook（签名校验）、订阅状态机（ACTIVE/PAYMENT_PENDING/SUSPENDED/CANCELLED） | P0* | T-201 | XL |
| T-203 | 配额计量引擎：套餐→配额解析；上传/下载时校验与扣减（存储、文件数、分享码数、下载流量） | P0* | T-201 | L |
| T-204 | 账单与发票：账单历史、PDF、dunning 重试邮件 | P1* | T-202 | M |
| T-205 | 用户侧用量仪表：Dashboard 展示已用/限额，升级入口 | P1* | T-203 | M |

> *标注为"后置待决策"：T-201/T-202/T-203 为 M2 核心，T-204/T-205 可后置。定价方案确定后启动。

### M3 运营闭环（依赖 M1 完成）

| 编号 | 任务 | 优先级 | 依赖 | 工作量 |
| --- | --- | --- | --- | --- |
| T-301 | 运营后台升级：订阅/订单管理（退款、调套餐、用量明细） | P1 | T-202 | L |
| T-302 | 优惠券/折扣码 | P2 | T-202 | M |
| T-303 | 数据看板：DAU/MAU、注册→激活→上传→分享转化漏斗、存储与带宽成本表、套餐分布 | P2 | 无 | L |
| T-304 | 事务邮件模板：欢迎、试用到期、续费提醒/失败、存储将满（免费转付费钩子） | P1 | 无（mail 已接 Zeptomail） | M |
| T-305 | 监控告警：Sentry 错误追踪、/healthz 健康检查、Uptime 状态页 | P1 | 无 | M |
| T-306 | 滥用举报 + 分享封禁（配合 ToS，合规底线） | P1 | 无 | M |
| T-307 | 审计日志：登录、密钥变更、分享生成/撤销、删号（写审计表 + 管理后台查询） | P1 | T-101 | M |
| T-308 | 隐私政策/ToS 页面 + 帮助中心/FAQ | P2 | 无 | M | ✅ 隐私政策/ToS 页面已完成（2026-08-15，中英双语 i18n + 页脚入口 + 注册强制勾选）；帮助中心/FAQ 待做 |
| T-309 | 修改密码二次确认（新密码输入两次并校验一致） | P2 | 无 | S | ✅ 已完成（2026-08-15，后端 confirmPassword 校验 + 前端确认框 + 测试用例） |
| T-310 | 密码输入密文显示：生成分享码与分享码兑换解密时的私钥密码改为密文输入框（promptPassword 模态替代原生 prompt 明文） | P2 | 无 | S | ✅ 已完成（2026-08-16，footer 全局密文密码模态 + 中英 i18n + password-mask 测试） |
| T-311 | 文件密钥匹配标识：files 表记录上传时公钥指纹（key_fingerprint），文件列表显示密钥不匹配徽章（指纹精确比对；旧文件按时间推断） | P2 | 无 | M | ✅ 已完成（2026-08-16，v2 迁移 + 上传记录指纹 + 列表 API keyMatch + 徽章 UI + 中英 i18n + key-match 测试 4 用例） |
| T-312 | 旧文件密钥一次性精确探测：文件列表对无指纹旧文件用当前私钥解密探测 DEK，结果回填 key_fingerprint（匹配=当前指纹 / 不匹配=UNRESOLVED），徽章升级为精确结果 | P2 | T-311 | M | ✅ 已完成（2026-08-16，列表附带 encryptedKey + POST /api/files/verify-keys 回填 + 前端 promptPassword 探测 + key-match 测试增至 9 用例） |
| T-313 | 修复分享码兑换「未找到私钥」：浏览器 IndexedDB 私钥改为按用户隔离（private-key:<userId>，记录含 userId），旧单槽位记录经公钥指纹校验后自动迁移；私钥解密失败显示真实原因（密码错误/他账户私钥），不再被「未找到私钥」提示覆盖 | P1 | 无 | M | ✅已完成（2026-08-17，共享 keystore partial（CistaKeystore）+ 5 视图改造 + 中英 i18n 4 词条 + keystore-isolation 测试 7 用例，全套 133 通过）|
| T-314 | 密码输入全面密文化：生成密钥对（getPassword）、导入私钥备份（doImport）、删除账户确认（profile）由原生明文 prompt() 统一改为全局密文弹窗 promptPassword()，新增 i18n 词条 key.generate_password_prompt（中英） | P2 | 无 | S | ✅已完成（2026-08-17，password-mask 测试新增 2 用例）|
| T-315 | 分享码生成 UX：①非注册分享时提示邮箱为选填（i18n 中英，切换分享类型联动显示）②注册分享通过 Cookie（cista_share_recipient，90 天）记住并回填上次收件人邮箱③注册分享邮箱必填前置校验（原空邮箱时报误导性错误） | P2 | 无 | S | ✅已完成（2026-08-17，share-ux 测试 4 用例）|
| T-316 | 文件详情页分享码下载状态：新增迁移 v3（share_codes.last_downloaded_at），redeem 接口同步记录下载时间，页面展示绿色「已下载」/灰色「待下载」状态徽章 + 最近下载时间 | P2 | 无 | S | ✅已完成（2026-08-17，share-status 测试 4 用例）|
| T-317 | 上传页多文件支持：文件选择框 multiple 一次多选 + 拖拽多文件入队，队列逐个加密上传（公钥获取一次复用、每文件独立 DEK），单项状态（等待/加密/上传/完成/失败）+ 移除/清空 + 批量结果汇总（全部成功/部分失败），单文件失败不阻塞其余文件 | P2 | 无 | M | ✅已完成（2026-08-22，files-upload 队列改造 + 中英 i18n 13 词条 + multi-upload 测试 8 用例，全套 151 通过；含单次最多 100 个文件数量限制，超限截断并 toast 提示）|
| T-318 | Web 界面浅色/暗色双主题：全部视图批量添加 Tailwind dark: 变体（22 个 EJS），header 渲染前主题初始化（localStorage 优先、默认跟随系统、防闪屏）+ tailwind darkMode class 配置，顶栏主题切换按钮（🌙/☀️ 持久化切换），全局暗色兜底 CSS（表单控件/原生元素），动态 :class 绑定暗色适配 | P2 | 无 | L | ✅已完成（2026-08-22，dark-theme 测试 10 用例，全套 161 通过；2026-08-22 追加边框柔化：全部暗色边框加透明度修饰符、裸 border 补齐暗色变体、输入框边框柔化，版本 0.1.0-alpha.17）|
| T-319 | 文件夹与文件管理：迁移 v4（folders 表 + files.folder_id）；文件夹创建/重命名/删除（仅空）API；文件改名/移动/复制 API（复制含存储配额检查、密文原样复制无需重加密）；files.ejs 文件夹导航栏 + 文件操作按钮 + 移动/复制目标选择模态框；上传页 folderId 透传（URL 参数）；footer 通用文本输入模态框（promptText） | P1 | 无 | L | ✅已完成（2026-08-22，folder-ops 测试 19 用例，全套 180 通过）|
| T-320 | 白板实时协作（端到端加密）：迁移 v5（whiteboards/whiteboard_members/whiteboard_updates 三表，服务端仅存密文）；创建/兑换/详情/state/添加成员/关闭 API（仅 registered 模式，分享码 8 位）；WebSocket 实时通道（/ws/whiteboards/:id，Cookie JWT 鉴权 + 成员校验，密文转发与持久化，关闭广播）；Yjs CRDT + CodeMirror 6 Markdown 高亮编辑器（esm.sh importmap，暗色主题 Compartment 切换）；列表/兑换/编辑器三页面 + 导航入口；i18n 中英 33 词条 | P1 | 无 | L | ✅已完成（2026-08-25，whiteboard 测试 28 用例含 WS 集成，全套 208 通过）|

| T-321 | 统一分享码兑换：合并 /shares/redeem 与 /whiteboards/join 两个兑换入口为单一页面；新增 POST /api/shares/resolve 自动识别分享码类型（文件分享/白板/碰撞歧义/无效），兑换页先 resolve 再分流（文件走下载解密流、白板走加入跳转）；/whiteboards/join 302 重定向到统一页；碰撞歧义码提供二选一；导航与白板列表入口文案统一为「兑换分享码」；i18n 中英 6 词条 | P1 | T-320 | M | ✅已完成（2026-08-25，resolve API + 统一兑换页 + 重定向，新增 8 用例，全套 216 通过）|

| T-322 | 白板删除：DELETE /api/whiteboards/:id，仅所有者且仅已关闭状态可删除（活跃白板需先关闭）；外键 ON DELETE CASCADE 级联清空成员与密文更新记录；列表页已关闭白板显示删除按钮（二次确认）；附带修复 SQLite 驱动 bug：sql.js export() 会重置 PRAGMA foreign_keys 导致外键约束（含级联删除）在写后失效，修复为 persist 后重新开启 | P1 | T-320 | M | ✅已完成（2026-08-25，新增 5 用例，全套 221 通过）|

| T-323 | 白板 Markdown 工具栏：编辑器上方增加格式工具条 — 粗体/斜体/下划线（<u>）/删除线/行内代码/链接、H1-H3 标题/引用/无序/有序/任务列表（行首前缀 toggle，同类互斥替换）、表格模板/分割线（块插入）、emoji 面板（60+ 常用表情点击插入）；全部通过 CodeMirror view.dispatch 操作选区实现，兼容 Yjs CRDT 协同；i18n 中英 16 词条 | P2 | T-320 | M | ✅已完成（2026-08-26，新增 1 用例，全套 222 通过）|

| T-324 | 复制分享码成功提示：公共 copyToClipboard(text, msg) 增加 toast 通知（右上角，4s 自动消失），分享码场景（文件详情页/分享生成对话框/分享列表/白板列表/白板创建对话框/白板编辑器）传入专用文案"分享码已成功复制到剪贴板"，其余场景（指纹等）显示通用"已复制到剪贴板"；同时修复 footer.ejs 中硬编码 'Copied!' 未走 i18n 的问题，按钮文字变化仅对 BUTTON 元素生效 | P2 | T-320 | S | ✅已完成（2026-08-26，新增 1 用例，全套 223 通过）|
| T-325 | 个人设置页密钥匹配状态：profile 顶部醒目状态横幅（未配置公钥/浏览器无私钥/待验证/匹配/不匹配/密码错误），CistaKeystore 新增 inspectKeyMatch（无需密码探测服务端公钥与本地记录线索）与 verifyKeyMatch（账户密码仅本地解密私钥 → 推导公钥指纹 → 与服务端账号公钥指纹精确比对，旧版通用槽位匹配时顺带迁移），不匹配时给出「导入密钥备份 / 重新生成密钥对」指引与旧文件无法解密的备份提醒；i18n 中英 29 词条 | P2 | T-313 | M | ✅已完成（2026-12-20，新增 10 用例，全套 233 通过）|
| T-326 | 修复个人设置页「验证匹配」始终报错：fingerprintFromPkcs8 对由 pkcs8 导入的私钥 CryptoKey 调用 exportKey('spki', key) 抛 NotSupportedError（WebCrypto 不支持导出私钥的 SPKI），异常被吞为 status='error' 显示「无法检查密钥匹配状态」；改为经 JWK 取回 n/e 重建公钥 CryptoKey 再导出 SPKI 还原 PEM 计算指纹（同时修复旧版记录迁移的同一隐患）；新增 keystore-runtime 真实 WebCrypto 运行时测试 6 用例 | P1 | T-325 | S | ✅已完成（2026-12-20，全套 239 通过）|
| T-327 | 品牌标识与站点图标接入：从「密匣 Logo 素材包」派生全套站点资源（新增 server/public/：favicon.ico 多尺寸、favicon-16/32/48.png、apple-touch-icon.png 180、icon-192/512.png PWA manifest、brand-mark.png / brand-mark-white.png 图形标、og-image.png 1200×630 分享卡片）；新增 partials/brand-head.ejs 统一输出 icon/apple-touch-icon/manifest/theme-color/OG/Twitter 元信息并接入 header.ejs 与 layout.ejs；页头与首页首屏用图形标替换 📦 emoji（暗色主题自动切纯白版）；根路径路由 /favicon.ico、/apple-touch-icon.png(-precomposed)；pages.ts 传入 baseUrl 供 og:image 绝对地址；i18n 中英新增 meta.description；新增 scripts/build-brand-assets.sh 可复现生成脚本；README×3 增加品牌标识章节与 Logo | P2 | 无 | M | ✅已完成（2026-12-22，新增 13 用例，全套 252 通过）|

### M4 增长（提升付费转化）

| 编号 | 任务 | 优先级 | 依赖 | 工作量 |
| --- | --- | --- | --- | --- |
| T-401 | 分享短链 + 二维码（`/s/:code` 可点击链接） | P1 | 无 | M |
| T-402 | Onboarding 向导：注册→验证→密钥→首次上传 | P2 | 无 | M |
| T-403 | 2FA（TOTP），Pro 卖点 | P2 | 无 | M |
| T-404 | 多设备会话管理 + 登录告警邮件 | P2 | 无 | M |
| T-405 | 分享页品牌化：密码保护页、发送者展示、到期倒计时、下载限速 | P2 | T-401 | M |
| T-406 | presigned URL 直传（大文件性能优化，前端流式加密后直传 S3） | P2 | T-106, T-108 | L |
| T-407 | 数据导出（GDPR 合规） | P2 | 无 | S |
| T-408 | SEO 与 GEO 优化（获客向）：技术性 SEO（sitemap.xml、robots.txt、全页面 meta/Open Graph 标签、语义化 HTML、性能基线、关键词策略）+ 生成式引擎优化 GEO（schema.org 结构化数据：Organization/WebSite/BreadcrumbList/FAQPage、功能对比页与隐私白皮书内容、品牌实体建设、AI 引擎可读性检查与效果监测） | P2 | T-308（帮助中心 FAQ 内容联动） | L |

### M5 企业级（远期，按市场反馈启动）

| 编号 | 任务 | 优先级 | 依赖 | 工作量 |
| --- | --- | --- | --- | --- |
| T-501 | 组织/团队空间：多租户数据模型、成员管理、组织配额 | P3 | T-201 | XL |
| T-502 | SSO / LDAP / SCIM | P3 | T-501 | XL |
| T-503 | 开放 API + Webhook | P3 | T-501 | L |
| T-504 | SOC 2 准备（依赖审计日志与监控完备） | P3 | T-307, T-305 | L |

---

## 四、任务依赖关系图

```
【M1 数据层】                        【M1 存储层】
T-111(独立) ─────┐
T-101 ──► T-102 ──► T-103 ──► T-104 ──► T-105     T-106 ──► T-107
                         │                            │
                         └────────────┬───────────────┘
                                      ▼
T-109 ──► T-110                  T-112 (Docker)
   │                                │
   └────────────────────────────────┴──► T-113 (CI)
T-108 (独立，可与 1b 并行)

【M2 商业化】  T-201 ──► T-202 ──► T-203 ──► T-204/T-205
【M3 运营】    T-301/T-302 依赖 T-202；其余大多独立
【M4 增长】    T-405 依赖 T-401；T-406 依赖 T-106/T-108；T-408 依赖 T-308
【M5 企业】    T-501 依赖 T-201；其余链式依赖
```

**M1 推荐执行顺序**（单人串行，风险前置，全部在 saas 分支）：

1. T-111（独立小任务，热身）→ T-101 → T-102 → T-103 → T-104 → T-105（数据层一口气做完，这是最大风险）
2. 并行窗口：T-106 → T-107（存储层，可与数据层测试等待期并行）
3. T-108（上传通道）→ T-109 → T-110（后台任务）→ T-112（Docker）→ T-113（CI 收尾）

**M2 执行顺序**（定价决策后启动，仍在 saas 分支）：

1. T-201（数据模型）→ T-202（PayPal 集成）→ T-203（配额计量）→ T-204/T-205（账单/用量仪表）

---

## 五、测试策略

| 层 | 策略 |
| --- | --- |
| 单元测试 | 驱动/存储/配置/任务逻辑，vitest 单测 |
| 集成测试 | 现有 62 个 API 集成测试保持为契约基准；SQLite + PostgreSQL 双跑 |
| 契约测试 | 存储双实现（Local/S3）同一套用例；数据库双驱动同一套查询用例 |
| CI | GitHub Actions 矩阵：sqlite / postgres / minio |
| 大文件 | 冒烟脚本（1GB 上传下载，非 CI 默认） |

---

## 六、工作量与里程碑预估

| 里程碑 | 任务 | 预估（单人） |
| --- | --- | --- |
| M1 架构地基 | T-101~T-113（13 个任务） | 3~4 周 |
| M2 商业化核心 | T-201~T-205 | 4~6 周（含 PayPal） |
| M3 运营闭环 | T-301~T-308 | 3~4 周 |
| M4 增长 | T-401~T-408 | 3~4 周 |
| M5 企业 | T-501~T-504 | 6~8 周 |

---

## 七、风险与注意事项

1. **sql.js → PG 迁移**是最大风险：方言差异（占位符/布尔/日期/BLOB）多，靠测试双跑兜底；迁移期保留 SQLite 跑测试，PG 用于生产（saas 分支）
2. **大文件上传**：multer 内存模式是隐患，T-108 必须优先于任何商业化功能
3. **配置驱动（saas 分支内）**依赖严格 env 校验（T-111），防止开发/测试环境误连生产库
4. **PayPal Webhook 必须校验签名**（T-202 硬性要求，用 Webhook ID 验证 + 幂等处理），订阅状态机要有补偿逻辑（webhook 乱序/重试）
5. **海外合规**：隐私政策/ToS（T-308）应在付费前上线；PayPal 不代缴税，税务需商家自行申报（相比 Stripe 多一层义务）
6. **带宽成本**：T-203 的下载流量计量是盈亏底线，免费版必须有上限
7. **双轨 cherry-pick 纪律**：M1/M2 均在 saas 分支开发，master 维持现状；master 的 bugfix 按 AGENTS.md 定期 cherry-pick 到 saas（需用户确认）。分支分叉是预期结果，数据层改动（T-101~T-105）涉及 db/index.ts 等核心文件，与 master 后续 bugfix 冲突概率较高，需保持同步节奏

---

## 八、待确认事项汇总

1. ✅ 双轨制：已确认保留
2. ✅ 海外市场：已确认
3. ✅ 支付通道：已确认选用 PayPal（2026-08-09）；定价方案仍后置（M2 启动前需给出）
4. ✅ M1/M2 执行分支：已确认均在 saas 分支完成（master 维持现状）
5. ✅ M1 启动顺序：已确认从 T-111/T-101 开始；2026-08-09 数据层 T-101~T-105 已完成并验证（SQLite + PG 双跑全绿）
