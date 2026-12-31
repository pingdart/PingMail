#!/usr/bin/env bash
set -euo pipefail

# PingMail Native Release Packager (NO Docker, NO source code in bundle)
# Produces: dist/pingmail-<version>-<os>-<arch>.tar.gz + .sha256

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

VERSION="${1:-0.1.0}"
GIT_SHA="$(git rev-parse --short HEAD 2>/dev/null || echo 'nogit')"
OS_NAME="$(uname -s | tr '[:upper:]' '[:lower:]')"
ARCH_NAME="$(uname -m)"
OUT_DIR="$ROOT_DIR/dist"
STAGE_DIR="$(mktemp -d)"
trap 'rm -rf "$STAGE_DIR"' EXIT

TARBALL_NAME="pingmail-${VERSION}-${OS_NAME}-${ARCH_NAME}.tar.gz"
TARBALL_PATH="${OUT_DIR}/${TARBALL_NAME}"

mkdir -p "$OUT_DIR"

echo "[release] Step 1: Building Next.js standalone production bundle..."
(cd web && ./node_modules/.bin/next build)

echo "[release] Step 2: Building stripped Rust release binary..."
(cd engine && cargo build --release)

echo "[release] Step 3: Staging native bundle (no source code, no source maps)..."
mkdir -p "$STAGE_DIR/web/.next" "$STAGE_DIR/bin" "$STAGE_DIR/db/migrations" "$STAGE_DIR/deploy/systemd" "$STAGE_DIR/scripts"

cp -a web/.next/standalone/. "$STAGE_DIR/web/"
cp -a web/.next/static "$STAGE_DIR/web/.next/static"
if [[ -d web/public ]]; then
  cp -a web/public "$STAGE_DIR/web/public"
else
  mkdir -p "$STAGE_DIR/web/public"
fi
# Strip any stray source maps, TypeScript files, or .git from standalone node_modules
find "$STAGE_DIR/web" -type f \( -name "*.map" -o -name "*.ts" -o -name "*.tsx" \) -delete
find "$STAGE_DIR/web" -type d -name ".git" -exec rm -rf {} + 2>/dev/null || true

cp engine/target/release/pingdart-mail-engine "$STAGE_DIR/bin/pingdart-mail-engine"
chmod 755 "$STAGE_DIR/bin/pingdart-mail-engine"

cp db/migrations/*.sql "$STAGE_DIR/db/migrations/"
cp deploy/Caddyfile "$STAGE_DIR/deploy/Caddyfile"
cp deploy/systemd/*.service "$STAGE_DIR/deploy/systemd/"
cp install.sh "$STAGE_DIR/install.sh"
cp scripts/update.sh scripts/backup.sh scripts/doctor.sh scripts/uninstall.sh "$STAGE_DIR/scripts/"
chmod +x "$STAGE_DIR/install.sh" "$STAGE_DIR/scripts/"*.sh
cp .env.example "$STAGE_DIR/.env.example"

cat > "$STAGE_DIR/RELEASE_MANIFEST.txt" <<EOF
product=PingMail
version=${VERSION}
git_sha=${GIT_SHA}
os=${OS_NAME}
arch=${ARCH_NAME}
built_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
EOF

{
  echo "PingMail ${VERSION} (${GIT_SHA}) — Third-Party Licenses & Dependencies"
  echo "Generated: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo ""
  echo "=== Web Runtime Dependencies (web/package.json) ==="
  node -e 'const p=require("./web/package.json"); console.log(JSON.stringify(p.dependencies, null, 2));'
  echo ""
  echo "=== Rust Engine Crates (engine/Cargo.toml) ==="
  cat engine/Cargo.toml
} > "$STAGE_DIR/THIRD-PARTY-LICENSES.txt"

echo "[release] Step 4: Creating tarball $TARBALL_PATH..."
tar -czf "$TARBALL_PATH" -C "$STAGE_DIR" .

echo "[release] Step 5: Running source-leak verification gate on $TARBALL_NAME..."
LEAKS="$(tar -tzf "$TARBALL_PATH" | grep -E '(\.ts$|\.tsx$|\.rs$|\.map$|^\./?(web/|engine/)?src/|/\.git/|^\.?/?\.git/)' || true)"
if [[ -n "$LEAKS" ]]; then
  echo "[release] GATE FAILED: Source or source-map files detected in release tarball:" >&2
  echo "$LEAKS" | head -n 30 >&2
  rm -f "$TARBALL_PATH"
  exit 1
fi
echo "[release] GATE PASSED: Zero .ts, .tsx, .rs, .map, src/, or .git paths in $TARBALL_NAME."

if command -v sha256sum >/dev/null 2>&1; then
  (cd "$OUT_DIR" && sha256sum "$TARBALL_NAME" > "${TARBALL_NAME}.sha256")
else
  (cd "$OUT_DIR" && shasum -a 256 "$TARBALL_NAME" > "${TARBALL_NAME}.sha256")
fi

ls -lh "$TARBALL_PATH" "${TARBALL_PATH}.sha256"
echo ""
echo "[release] Customer native install command (after extracting tarball):"
echo "  tar -xzf ${TARBALL_NAME} -C /tmp/pingmail-setup && sudo bash /tmp/pingmail-setup/install.sh"
