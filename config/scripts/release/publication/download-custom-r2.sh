#!/usr/bin/env bash
set -euo pipefail

PLATFORM="${1:-macos}"
OUT_DIR="${2:-$HOME/Downloads}"
BASE_URL="${ORCA_R2_PUBLIC_BASE_URL:-}"

if [[ -z "$BASE_URL" && -f "$HOME/.orca-r2-config" ]]; then
  BASE_URL="$(grep -E '^ORCA_R2_PUBLIC_BASE_URL=' "$HOME/.orca-r2-config" | head -n 1 | cut -d'=' -f2- | tr -d '[:space:]')"
fi

if [[ -z "$BASE_URL" ]]; then
  echo "Missing ORCA_R2_PUBLIC_BASE_URL. Export it or put ORCA_R2_PUBLIC_BASE_URL=https://your-domain in ~/.orca-r2-config" >&2
  exit 1
fi

BASE_URL="${BASE_URL%/}"
mkdir -p "$OUT_DIR"

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if command -v node >/dev/null 2>&1 && [[ -f "$SCRIPT_DIR/download-custom-r2.mjs" ]]; then
  exec node "$SCRIPT_DIR/download-custom-r2.mjs" --platform "$PLATFORM" --base-url "$BASE_URL" --out-dir "$OUT_DIR"
fi

download_one() {
  local target="$1"
  local manifest_url="$BASE_URL/latest/$target.json"
  echo "[r2] fetching manifest: $manifest_url"
  local json
  json="$(curl -fsSL "$manifest_url")"

  local url filename expected_sha tag
  url="$(node -e 'const m=JSON.parse(process.argv[1]); console.log(m.url || "")' "$json")"
  filename="$(node -e 'const m=JSON.parse(process.argv[1]); console.log(m.filename || "")' "$json")"
  expected_sha="$(node -e 'const m=JSON.parse(process.argv[1]); console.log((m.sha256 || "").toLowerCase())' "$json")"
  tag="$(node -e 'const m=JSON.parse(process.argv[1]); console.log(m.tag || "")' "$json")"

  if [[ -z "$url" || -z "$filename" || -z "$expected_sha" ]]; then
    echo "Invalid manifest at $manifest_url" >&2
    exit 1
  fi

  local dest="$OUT_DIR/$filename"
  if [[ -f "$dest" && "$(sha256_of "$dest")" == "$expected_sha" ]]; then
    echo "[r2] already up-to-date and verified ($tag): $dest"
    return 0
  fi

  if command -v aria2c >/dev/null 2>&1; then
    echo "[r2] downloading via aria2c (16 connections): $filename"
    aria2c -x 16 -s 16 -k 1M --continue=true --auto-file-renaming=false --allow-overwrite=true \
      -d "$OUT_DIR" -o "$filename" "$url"
  else
    echo "[r2] downloading via curl: $filename"
    curl -fL --retry 5 --retry-delay 2 -C - -o "$dest" "$url"
  fi

  local actual_sha
  actual_sha="$(sha256_of "$dest")"
  if [[ "$actual_sha" != "$expected_sha" ]]; then
    rm -f "$dest"
    echo "SHA256 mismatch for $filename: expected $expected_sha, got $actual_sha" >&2
    exit 1
  fi

  echo "[r2] verified OK ($tag): $dest"
}

if [[ "$PLATFORM" == "all" ]]; then
  for p in macos windows android ios; do
    download_one "$p"
  done
else
  download_one "$PLATFORM"
fi
