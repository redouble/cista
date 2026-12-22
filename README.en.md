# 🔒 Cista — Zero-Knowledge End-to-End Encrypted File Sharing

<p align="center">
  <img src="docs/images/logo-horizontal.png" alt="Cista Logo" width="420">
</p>

> **Lock it in a Cista. Only you hold the key.**

Cista is an open-source, self-hosted web application for secure end-to-end encrypted file sharing. Files are encrypted in your browser **before** upload — the server never sees your plaintext data.

> **No terminal, no OpenSSL, no technical skills required. If you can use a website, you can use Cista.**

[![CI](https://github.com/redouble/cista/actions/workflows/test.yml/badge.svg)](https://github.com/redouble/cista/actions/workflows/test.yml)

> **License:** Business Source License 1.1 — see [📄 License](#-license) below for details.

---

## ✨ Features

### 🔑 One-Click Key Generation

Generate RSA-4096 or RSA-2048 key pairs directly in your browser using the Web Crypto API. **No command line, no technical knowledge required.** Your private key never leaves your device. Private keys are stored in a per-account browser slot (`private-key:<userId>`), so multiple accounts sharing one browser never overwrite each other; legacy single-slot keys migrate automatically after fingerprint verification.

The profile page displays prominently **whether the signed-in account matches the key stored in this browser**: states such as no public key / no private key in this browser / unverified are detected automatically; clicking **Verify Match** asks for your account password (used locally only, never sent to the server) to decrypt the local private key and compare its public key fingerprint with the account public key, clearly reporting **Match (no need to regenerate)** or **Mismatch (import a backup or regenerate)**.

### 🔒 End-to-End Encryption

- **AES-256-GCM** encrypts each file with a unique random key (DEK)
- **RSA-4096 or RSA-2048** encrypts the DEK with the recipient's public key
- Files are encrypted in the browser **before upload** — server stores only ciphertext
- Decryption happens in the browser **after download**
- All password entries — key generation, private-key import, share-code creation, redeem, and account deletion — use a **masked input dialog**, never a plaintext browser prompt
- The upload page supports **selecting or dragging multiple files at once** (up to 100); files are encrypted and uploaded one by one (each with its own encryption key), and a single failure never blocks the rest

### 📤 Secure File Sharing via Share Codes

- Generate 6-8 character alphanumeric share codes (uppercase + digits, excluding confusing chars)
- Recipient email is optional for unregistered shares (hinted in the dialog); for registered shares the last recipient email is remembered via cookie
- **Two sharing modes:**
  1. **Registered users** — uses recipient's public key for maximum security
  2. **Unregistered users (one-time)** — generates a temporary key pair; **no login required** to download
- Download page accessible to anyone via the homepage or header "Redeem Code" link
- Configurable expiry dates and download limits
- Revoke share codes at any time
- See download status (downloaded/pending + timestamp) for each share code on the file detail page

### 👥 Complete User Management

Email-based registration and login (with email verification), password change with confirmation, password reset flow, account deletion with all data cleanup, admin panel.

### 📁 Folders & File Management

- Create / rename / delete (empty only) folders
- Rename, move to folder, and copy files (with target folder & new name)
- Upload directly into a folder (auto-carried from folder view)

### 🎨 Light / Dark Theme

- One-click light/dark theme toggle in the top bar, persisted in localStorage
- Follows system preference by default; theme applied before render to avoid dark-mode flash
- Full dark-mode coverage across all pages (forms, modals, toasts); borders use opacity modifiers to avoid harsh contrast in dark mode

### 🎨 Branding & Site Icons

- Full visual asset set (metallic blue #2D93E1): horizontal lockup, vertical lockup, mark, wordmark, mono versions, app icons and favicon
- Header and hero use the interlocking-rings mark — metallic blue in light theme, pure white in dark theme
- Complete icon coverage: `/favicon.ico` (16/32/48/64 multi-size), 16/32/48 PNG, `apple-touch-icon` (180), PWA manifest (192/512), `theme-color`
- Social share card `og-image.png` (1200×630 on the brand dark background #0B1018) plus OG / Twitter Card metadata (titles follow zh/en i18n)

### 📝 Whiteboard Real-Time Collaboration (E2EE)

- Create a whiteboard and invite a registered user via an 8-character share code (registered mode only)
- Unified redeem page: enter a share code and the system automatically detects whether it is a file share or a whiteboard
- Owners can delete their own closed whiteboards (members and encrypted content are cascaded)
- Markdown formatting toolbar: bold/italic/underline/strikethrough/inline code/link/headings/quote/lists/task list/table/horizontal rule/emoji picker
- CodeMirror 6 editor with Markdown syntax highlighting, light/dark theme aware
- Bidirectional real-time collaborative editing powered by Yjs CRDT over WebSocket, with automatic reconnection
- Zero-knowledge encryption: content is stored and transmitted as AES-GCM-encrypted Yjs updates; the DEK is distributed encrypted with each member's public key; all encryption/decryption happens locally in the browser — the server never sees plaintext

### 🌐 Multi-Language Support

English and Chinese (中文) supported. Easy to add more languages.

### 📜 Legal Pages

Built-in Privacy Policy and Terms of Service pages (bilingual), linked from the footer. Registration requires explicit consent to the Terms of Service.

### 📦 Technology Stack

| Layer        | Technology                                               |
| ------------ | -------------------------------------------------------- |
| Frontend     | TypeScript, HTMX, Alpine.js, Tailwind CSS                |
| Backend      | TypeScript (Node.js), Express.js                         |
| Database     | SQLite (dev) / PostgreSQL (prod) — via DataAccess abstraction |
| Encryption   | Web Crypto API (browser), bcrypt (server)                |
| File Storage | Local filesystem (dev) / S3-compatible incl. DigitalOcean Spaces (prod) |
| Auth         | JWT (HTTP-only cookies)                                  |

---

## 🚀 Quick Start

### Prerequisites

- Node.js 18+
- npm

### One-Click Setup

```bash
git clone https://github.com/your-org/cista.git
cd cista
bash scripts/setup.sh
```

### Manual Setup

```bash
# Install dependencies
cd server && npm install && cd ..
cd client && npm install && cd ..

# Create data directories
mkdir -p server/data

# Copy env template and adjust as needed
cp server/.env.example server/.env

# Run database migrations (creates tables + schema_migrations)
cd server && npx tsx src/db/migrate.ts && cd ..

# Seed admin user (default: admin@cista.local / Admin123!)
cd server && npx tsx src/db/seed.ts && cd ..

# Start the server
cd server && npx tsx src/index.ts
```

The server runs at **<http://localhost:3000>**.

### Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | Server port |
| `HOST` | `0.0.0.0` | Server host |
| `NODE_ENV` | `development` | Environment (`development` / `production` / `test`) |
| `DB_TYPE` | auto (`sqlite` / `postgres`) | Database driver — inferred from `DATABASE_URL` scheme when omitted |
| `DATABASE_URL` | `./data/cista.db` | SQLite file path, or `postgres://...` for PostgreSQL |
| `JWT_SECRET` | dev default | JWT signing secret (set a strong value in production) |
| `JWT_EXPIRES_IN` | `7d` | JWT lifetime |
| `STORAGE_TYPE` | `local` | `local` (filesystem) or `s3` (S3-compatible) |
| `STORAGE_LOCAL_PATH` | `./data/files` | Local storage directory |
| `STORAGE_UPLOAD_TMP` | `./data/upload-tmp` | Multer temp dir for large uploads (disk-backed, avoids OOM) |
| `MAX_FILE_SIZE` | `1073741824` (1GB) | Max per-file upload size (bytes) |
| `S3_ENDPOINT` | — | S3 endpoint, e.g. `https://sgp1.digitaloceanspaces.com` or `http://localhost:9000` (MinIO) |
| `S3_BUCKET` | `cista` | S3 bucket name |
| `S3_REGION` | `us-east-1` | S3 region code (e.g. `sgp1` for DO Spaces) |
| `S3_ACCESS_KEY_ID` | — | S3/Spaces access key (required when `STORAGE_TYPE=s3`) |
| `S3_SECRET_ACCESS_KEY` | — | S3/Spaces secret key (required when `STORAGE_TYPE=s3`) |
| `S3_FORCE_PATH_STYLE` | `true` | Path-style requests (DO Spaces / MinIO) |
| `ADMIN_EMAIL` | `admin@cista.local` | Seed admin email |
| `ADMIN_PASSWORD` | `Admin123!` | Seed admin password (change in production) |
| `BASE_URL` | `http://localhost:3000` | Public base URL (email verification links) |
| `ZEPTOMAIL_API_KEY` | — | Zeptomail email service API key |
| `ZEPTOMAIL_FROM_EMAIL` | `noreply@hanqing.in` | Outgoing email sender |
| `ZEPTOMAIL_FROM_NAME` | `Cista` | Outgoing email sender name |
| `DEFAULT_STORAGE_PER_USER` | `1073741824` | Per-user storage quota (bytes, initializes `system_config`) |

---

## 🚢 Deployment Guide

### Option A — Quick (SQLite + local filesystem)

Suitable for personal use / evaluation. No external services needed.

```bash
# 1. Install dependencies
cd server && npm install

# 2. Configure
cp .env.example .env
#   - Keep DATABASE_URL=./data/cista.db (SQLite)
#   - Keep STORAGE_TYPE=local

# 3. Migrate + seed
npx tsx src/db/migrate.ts
npx tsx src/db/seed.ts

# 4. Run
npx tsx src/index.ts
# Server at http://localhost:3000
```

### Option B — Production (PostgreSQL + DigitalOcean Spaces)

Recommended for public / multi-user deployments. Files are stored in DO Spaces, metadata in PostgreSQL.

#### 1. PostgreSQL setup

Create a database and user (or use a managed instance such as DO Managed Databases):

```sql
CREATE DATABASE cista;
CREATE USER cista WITH PASSWORD 'choose-a-strong-password';
GRANT ALL PRIVILEGES ON DATABASE cista TO cista;
```

#### 2. DigitalOcean Spaces setup

1. Create a **Spaces** bucket in the DO console (region e.g. `sgp1`).
2. Generate an **API key**: DO console → **API** → **Spaces Keys** → *Generate New Key* (Access Key + Secret Key shown once).

#### 3. Server environment

```bash
# server/.env (production)
NODE_ENV=production
DB_TYPE=postgres
DATABASE_URL=postgres://cista:choose-a-strong-password@<db-host>:5432/cista

JWT_SECRET=<generate-a-long-random-string>   # e.g. openssl rand -hex 64
BASE_URL=https://cista.example.com

# Object storage (DO Spaces)
STORAGE_TYPE=s3
S3_ENDPOINT=https://sgp1.digitaloceanspaces.com
S3_BUCKET=cista
S3_REGION=sgp1
S3_ACCESS_KEY_ID=<your-spaces-access-key>
S3_SECRET_ACCESS_KEY=<your-spaces-secret-key>
S3_FORCE_PATH_STYLE=true

# Email (optional but recommended — required for email verification)
ZEPTOMAIL_API_KEY=<your-zeptomail-key>
ZEPTOMAIL_FROM_EMAIL=noreply@cista.example.com

# Admin (change from the dev defaults!)
ADMIN_EMAIL=admin@cista.example.com
ADMIN_PASSWORD=<strong-admin-password>
```

#### 4. Migrate, seed & run

```bash
cd server
npx tsx src/db/migrate.ts   # creates tables + schema_migrations in PostgreSQL
npx tsx src/db/seed.ts       # creates the admin user

# Production build & start
npm run build
NODE_ENV=production node dist/index.js
```

#### 5. Verify

- Visit `https://cista.example.com` — register, verify email, generate a key, upload & share a file.
- Login as admin and check **Admin Panel** → system config / user management.
- Files land in the `cista` bucket (check via DO Spaces console).

> **Note on zero-knowledge:** the server never holds decryption keys, so storage costs (bandwidth + space) are the main operating cost — configure quotas via `DEFAULT_STORAGE_PER_USER` and `MAX_FILE_SIZE` before opening up to users.

#### 6. One-command deploy script (incremental updates)

After the initial deployment, use `.deploy/deploy.sh` to ship subsequent releases (includes pre-release quality gate and live verification):

```bash
# Full deploy: local tsc + tests -> rsync code -> remote build + pm2 restart -> view check -> HTTPS verify
bash .deploy/deploy.sh

# Force npm install on the server (use when new npm dependencies were added)
bash .deploy/deploy.sh --install

# Code already synced — rebuild and restart only (skip rsync)
bash .deploy/deploy.sh --no-sync

# Verify production health only, no deploy (login 200 / WebSocket 101 / redeem API 200)
bash .deploy/deploy.sh --verify
```

Script pipeline (aborts immediately on any failure):

| Step | Action |
| --- | --- |
| 0 | Local `tsc --noEmit` + full test suite (nothing ships if tests fail) |
| 1 | rsync `server/` -> remote (excludes node_modules / dist / data / .env / *.db) |
| 2 | Remote `npm run build` (auto npm install when package*.json changed) + `pm2 restart` |
| 3 | dist view integrity spot-check on the server |
| 4 | End-to-end HTTPS verification: login 200 / WS handshake 101 / resolve API 200 |

> **Prerequisites:** the `.deploy/` directory must contain `askpass.sh` (SSH password via the SSH_ASKPASS mechanism) and `remote.sh` (remote executor); adjust the server address / SSH port / domain at the top of the script for your environment.

### Running Tests

```bash
cd server

# Unit + integration (SQLite)
npm test

# Same suite against PostgreSQL
TEST_DB=postgres npm test

# Storage contract tests (LocalStorage + S3/MinIO)
TEST_STORAGE=s3 npm test
```

## 🏗️ Architecture

```
cista/
├── server/                    # Backend (Express.js)
│   ├── src/
│   │   ├── index.ts          # Entry point
│   │   ├── config.ts         # Configuration (env-driven)
│   │   ├── db/               # Database layer (DataAccess abstraction)
│   │   │   ├── index.ts      # DataAccess facade (dbGet/dbAll/dbRun/transaction)
│   │   │   ├── types.ts      # DataAccess interface
│   │   │   ├── drivers/      # Dialect drivers
│   │   │   │   ├── sqlite.ts     # SQLite (sql.js)
│   │   │   │   └── postgres.ts   # PostgreSQL (pg pool, dialect rewriting)
│   │   │   ├── migrate.ts    # Versioned migrations (schema_migrations)
│   │   │   └── seed.ts       # Admin user seeding
│   │   ├── routes/           # API & page routes
│   │   │   ├── auth.ts       # Authentication endpoints
│   │   │   ├── keys.ts       # Public key management
│   │   │   ├── files.ts      # File CRUD & upload (disk-backed temp files)
│   │   │   ├── shares.ts     # Share code management
│   │   │   ├── admin.ts      # Admin endpoints
│   │   │   └── pages.ts      # HTML page rendering
│   │   ├── middleware/       # Express middleware
│   │   ├── storage/          # File storage abstraction
│   │   │   ├── index.ts      # FileStorage interface + LocalStorage
│   │   │   └── s3.ts         # S3-compatible storage (DO Spaces / MinIO)
│   │   ├── i18n/             # Internationalization
│   │   └── views/            # EJS templates
│   ├── tests/                # Vitest suites (SQLite + PostgreSQL dual-run)
│   └── data/                 # SQLite DB, uploaded files, upload temp
├── client/                   # Frontend build
│   ├── src/
│   │   ├── main.ts           # Entry point
│   │   └── crypto/           # Web Crypto API helpers
│   └── vite.config.ts
├── scripts/
│   └── setup.sh              # One-click setup
└── package.json              # Root workspace
```

### Database Schema

- **users** — User accounts with password hashes and roles
- **user_keys** — RSA public keys with fingerprints
- **files** — Encrypted file metadata and storage paths
- **share_codes** — Share codes with encrypted DEKs and access controls
- **password_reset_tokens** — Time-limited password reset tokens
- **system_config** — Key-value system configuration
- **schema_migrations** — Applied migration versions (versioned migration bookkeeping)

---

## 🔐 Security Design

### Zero-Knowledge Architecture

```
┌─────────────────────┐          ┌──────────────────────┐
│     Sender's        │          │      Server          │
│     Browser         │          │                      │
│                     │          │  Stores only:        │
│  1. Generates DEK   │ ──────►  │  • Encrypted file    │
│  2. Encrypts file   │  Upload  │  • Encrypted DEK     │
│     with AES-256-GCM│          │  • Public keys       │
│  3. Encrypts DEK    │          │  • Hashed passwords  │
│     with recipient's│          │                      │
│     public key      │          │  Cannot decrypt:     │
│  4. Deletes plain-  │          │  • Files ✗           │
│     text & DEK      │          │  • DEKs ✗            │
│                     │          │  • Private keys ✗    │
└─────────────────────┘          └──────────────────────┘
         │                                 │
         │          Share Code             │
         ▼                                 ▼
┌─────────────────────┐          ┌──────────────────────┐
│    Recipient's      │◄─────────│    (or share code    │
│    Browser          │  Download│     via URL)         │
│                     │          │                      │
│  1. Downloads       │          │                      │
│     encrypted file  │          │                      │
│  2. Decrypts DEK    │          │                      │
│     with private key│          │                      │
│  3. Decrypts file   │          │                      │
│     with DEK        │          │                      │
└─────────────────────┘          └──────────────────────┘
```

### Encryption Algorithms

| Purpose          | Algorithm                        |
| ---------------- | -------------------------------- |
| File encryption  | AES-256-GCM (random IV per file) |
| Key encryption   | RSA-OAEP (SHA-256)                |
| Key generation   | RSA-4096 / RSA-2048                |
| Key derivation   | PBKDF2 (600,000 iterations)      |
| Password hashing | bcrypt (cost 10)                 |

### Security Measures

- All private keys generated and stored **exclusively in the browser** (IndexedDB)
- Private keys encrypted at rest with a key derived from the user's password
- Server stores zero knowledge: no plaintext files, no private keys, no passwords
- HTTP-only cookies for JWT tokens (not accessible via JavaScript)
- Rate limiting on auth endpoints
- Password strength enforcement
- System is fully auditable — all source code open

---

## 📋 Comparison with Similar Projects

| Feature                           | **Cista**                   | Vellaris              | Privipod         | Yopass          |
| --------------------------------- |:---------------------------:|:---------------------:|:----------------:|:---------------:|
| **One-click key generation**      | ✅ Browser-based            | ❌ Manual CLI         | ❌ Manual CLI    | ❌ Manual CLI   |
| **Share with unregistered users** | ✅ "One-time share"         | ❌                    | ✅               | ✅              |
| **File management dashboard**     | ✅ Full CRUD                | ✅                    | ❌               | ❌              |
| **Share code management**         | ✅ Revoke, expiry, limits   | ❌                    | Limited          | Limited         |
| **Self-hosted**                   | ✅ Open source              | ✅                    | ✅               | ✅              |
| **E2E encryption**                | ✅ AES-256-GCM + RSA        | ✅ AES-256 + RSA-4096 | ✅ Browser-based | ✅ OpenPGP      |
| **Zero-knowledge**                | ✅                          | ✅                    | ✅               | ✅              |
| **Admin panel**                   | ✅ User & system management | ❌                    | ❌               | ❌              |
| **i18n**                          | ✅ Chinese & English        | ❌ English only       | ❌ English only  | ❌ English only |
| **License**                       | BSL 1.1 (4yr → Apache 2.0) | —                     | AGPL v3          | GPL v3          |

---

## 🧪 Development

```bash
# Run tests
cd server && npm test

# Start in development mode
npm run dev
```

### Test Coverage

- **252 tests** (SQLite) / **252 tests** (PostgreSQL 16) — dual-run on both databases
- Database operations + 64 API integration tests covering all endpoints
- 8 storage contract tests (LocalStorage) + 14 with S3 (local MinIO)
- 6 upload-channel tests (large-file uploads, temp-file cleanup, streaming)
- 8 multi-file upload tests (multi-select/drag, queue UI, 100-file cap, batch upload, zh/en i18n)
- 10 dark-theme tests (darkMode config, flash-free init, toggle button, dark: variants, i18n)
- 19 folder/file-ops tests (folder CRUD, rename/move/copy, folderId upload, UI, i18n)
- 10 key-match status tests (profile status banner, inspectKeyMatch/verifyKeyMatch, password never leaves the browser, zh/en i18n)
- 6 keystore runtime tests (real WebCrypto + mocked IndexedDB: generate→store→verify match, wrong password, mismatch, legacy record migration)
- 13 brand asset tests (favicon/app icon/mark files and dimensions, ICO/PNG magic bytes, webmanifest validation, brand asset HTTP endpoints, header/hero/OG markup, zh/en i18n)
- Run: `cd server && npm test` · PostgreSQL: `TEST_DB=postgres npm test` · S3: `TEST_STORAGE=s3 npm test`

### Brand Assets (logo / icons)

Every icon and brand image shipped by the site is derived from the Cista/密匣 logo asset pack and can be regenerated in one command:

```bash
# The source directory may be omitted — it defaults to the WSL-mounted Windows asset folder
bash scripts/build-brand-assets.sh [asset-pack-dir]
```

| Output | Purpose |
|---|---|
| `server/public/favicon.ico`, `favicon-{16,32,48}.png` | Browser tab icons (multi-size) |
| `server/public/apple-touch-icon.png` | iOS home-screen icon (180, opaque) |
| `server/public/icon-{192,512}.png` | PWA manifest icons |
| `server/public/brand-mark.png` / `brand-mark-white.png` | Header and hero mark (metallic blue / white for dark theme) |
| `server/public/og-image.png` | Social share card (1200×630) |
| `docs/images/logo-horizontal.png` | Horizontal wordmark used in the docs |

Routing: `/favicon.ico` and `/apple-touch-icon.png` are served from the site root (where browsers request them by default); everything else is served from `/static/*`. The assets live under `server/`, so `deploy.sh` ships them with no extra nginx configuration.

---

## 📄 License

**Business Source License 1.1**

Copyright © 2026 Cista Contributors

**Licensed Work:** Cista

**Licensor:** Cista Contributors

**Additional Use Grant:** You may use the Licensed Work in development, testing, and personal non-production environments. For production deployments exceeding reasonable limits, please contact the author for commercial licensing.

**Change Date:** 4 years from the release date of each version (e.g., versions released July 2026 change to Apache 2.0 in July 2030).

**Change License:** Apache License 2.0

**Limitations:** Prior to the Change Date, the Licensed Work may not be used for commercial hosting or provided as part of a SaaS product to third parties without express permission.

See the [LICENSE](LICENSE) file for the full license text.

---

## ☕ Sponsor

If you find this project helpful, please consider sponsoring its development.

### WeChat Pay

<img src="docs/wechat-qr.png" width="200" alt="WeChat Pay QR Code" />

### Alipay

<img src="docs/alipay-qr.png" width="200" alt="Alipay QR Code" />

### PayPal

<p>
  <a href="https://paypal.me/redouble117" target="_blank">
    <img src="https://img.shields.io/badge/PayPal-00457C?style=for-the-badge&logo=paypal&logoColor=white" alt="PayPal" />
  </a>
</p>

**Thank you to all supporters!** 🙏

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

## ⚠️ Security Disclaimer

**Important: Please read carefully before use**

1. **No Warranty:** This software is provided "AS IS", without warranty of any kind, express or implied, including but not limited to the warranties of merchantability, fitness for a particular purpose, and non-infringement.

2. **Limitation of Liability:** In no event shall the authors or copyright holders be liable for any claim, damages, or other liability, whether in an action of contract, tort, or otherwise, arising from the use of this software.

3. **Security Audits:** While this software employs end-to-end encryption and other security measures, **no software is absolutely secure**. You **must** conduct an independent security audit and penetration testing by qualified security professionals before deploying to production.

4. **Key Management:** Users are solely responsible for the security of their private keys. Loss of a private key will result in permanent, irretrievable loss of access to encrypted data. The authors cannot recover lost keys or encrypted data.

5. **Legal Compliance:** Users are responsible for ensuring their use of this software complies with all applicable local, national, and international laws and regulations.

6. **Third-Party Dependencies:** This software depends on third-party libraries and services. The authors assume no responsibility for the security or behavior of these third-party components.

7. **Data Backup:** It is recommended that users maintain regular backups of their data. The authors assume no liability for any damages arising from data loss.

8. **Version Updates:** It is recommended that users always use the latest version. Older versions may contain known security vulnerabilities.
