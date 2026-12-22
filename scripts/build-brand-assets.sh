#!/usr/bin/env bash
# ============================================================================
# 从「密匣 Logo 素材包」派生站点所需的品牌资源
#
# 用法：
#   bash scripts/build-brand-assets.sh [素材包目录]
#
# 默认素材包目录（WSL 访问 Windows 盘）：
#   /mnt/d/PortableApps/Documents/汗青科技/产品研发/2026Cista/密匣Logo
#
# 输出（全部为仓库内静态文件，纳入版本控制）：
#   server/public/favicon.ico            —— 多尺寸 16/32/48/64
#   server/public/favicon-{16,32,48}.png —— 现代浏览器 PNG favicon
#   server/public/apple-touch-icon.png   —— iOS 主屏图标（180，不透明）
#   server/public/icon-{192,512}.png     —— PWA manifest 图标
#   server/public/brand-mark.png         —— 页头/首屏图形标（金属蓝，透明底，高 128）
#   server/public/brand-mark-white.png   —— 暗色主题图形标（纯白，透明底，高 128）
#   server/public/og-image.png           —— 社交分享卡片（1200x630，深底 #0B1018）
#   docs/images/logo-horizontal.png      —— 文档用横排主标志（800 宽）
#
# 依赖：ImageMagick（convert）
# ============================================================================
set -euo pipefail

SRC="${1:-/mnt/d/PortableApps/Documents/汗青科技/产品研发/2026Cista/密匣Logo}"
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PUBLIC_DIR="$REPO_DIR/server/public"
DOCS_IMG_DIR="$REPO_DIR/docs/images"

[ -d "$SRC" ] || { echo "找不到素材包目录: $SRC" >&2; exit 1; }
command -v convert >/dev/null || { echo "缺少 ImageMagick (convert)" >&2; exit 1; }

APP="$SRC/06_App图标与Favicon"
MARK="$SRC/03_图形标_仅图标/密匣_图形标_金属蓝_透明底_256h.png"
MARK_WHITE="$SRC/05_单色版/密匣_图形标_纯白_透明底_1200h.png"
LOCKUP="$SRC/01_主标志_横排/密匣logo_横排_金属蓝_透明底_800.png"

mkdir -p "$PUBLIC_DIR" "$DOCS_IMG_DIR"

# ── App 图标与 favicon ──────────────────────────────────────────────────────
cp "$APP/favicon.ico"              "$PUBLIC_DIR/favicon.ico"
cp "$APP/app_icon_32.png"          "$PUBLIC_DIR/favicon-32.png"
cp "$APP/app_icon_48.png"          "$PUBLIC_DIR/favicon-48.png"
# 16px 版本素材包未单独提供，从 favicon.ico 的 16x16 帧提取
convert "$APP/favicon.ico[0]" -strip "$PUBLIC_DIR/favicon-16.png"
cp "$APP/apple-touch-icon_180.png" "$PUBLIC_DIR/apple-touch-icon.png"
cp "$APP/app_icon_192.png"         "$PUBLIC_DIR/icon-192.png"
cp "$APP/app_icon_512.png"         "$PUBLIC_DIR/icon-512.png"

# ── 站点内品牌图形标（页头 / 首屏）───────────────────────────────────────────
convert "$MARK"       -resize x128 -strip "$PUBLIC_DIR/brand-mark.png"
convert "$MARK_WHITE" -resize x128 -strip "$PUBLIC_DIR/brand-mark-white.png"

# ── 社交分享卡片（品牌说明中的深底 #0B1018）──────────────────────────────────
convert -size 1200x630 "xc:#0B1018" \
  \( "$LOCKUP" -resize 760x \) -gravity center -composite \
  -depth 8 -strip -define png:compression-level=9 "$PUBLIC_DIR/og-image.png"

# ── 文档用横排主标志 ────────────────────────────────────────────────────────
convert "$LOCKUP" -strip "$DOCS_IMG_DIR/logo-horizontal.png"

echo "✔ 品牌资源生成完成："
identify "$PUBLIC_DIR/favicon.ico" "$PUBLIC_DIR"/favicon-*.png \
  "$PUBLIC_DIR/apple-touch-icon.png" "$PUBLIC_DIR"/icon-*.png \
  "$PUBLIC_DIR"/brand-mark*.png "$PUBLIC_DIR/og-image.png" \
  "$DOCS_IMG_DIR/logo-horizontal.png"
