#!/usr/bin/env bash
# Build, smoke-test and publish this fork's Solid 2 build of @ark-ui/solid as a GitHub Release.
# See FORK.md. Usage:
#
#   scripts/build-fork-release.sh [--ref solid-v2] [--version 6.0.0-next.0-solidv2.N] [--dry-run]
#
# - Builds packages/solid in a detached worktree of --ref (default solid-v2, which must match
#   the fork's pushed branch) with the repo's own `tsup && tsc -p tsconfig.build.json`, then
#   `clean-package` through `npm pack`. This checkout is never touched.
# - Gate: installs the tarball into scripts/fork-release/smoke (a Solid 2 SSR app) with the
#   @zag-js/solid patch from patches/, builds it, and drives six controls with the keyboard
#   in headless Chrome. Any failed check stops the script.
# - Publishes `v<version>` as a pre-release, checks the uploaded tarball's sha256, then marks
#   it the latest release. --dry-run stops before publishing.
#
# Environment: FORK_REPO (default jamelt/ark), FORK_BUILD_DIR, FORK_SMOKE_DIR, FORK_CACHE,
# CHROME_BIN, and FORK_RUN_WRAPPER: an optional command that the slow steps run under
# (for example a CPU limiter).
set -euo pipefail

FORK_REPO=${FORK_REPO:-jamelt/ark}
FORK_URL=${FORK_URL:-https://github.com/$FORK_REPO.git}
WORK=${FORK_BUILD_DIR:-/tmp/ark-fork-build}
SMOKE=${FORK_SMOKE_DIR:-/tmp/ark-fork-smoke}
CACHE=${FORK_CACHE:-$HOME/.cache/ark-fork}
WRAPPER=${FORK_RUN_WRAPPER:-}
CHROME_BIN=${CHROME_BIN:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}
export CHROME_BIN

ref=solid-v2
version=""
dry_run=""
while [ $# -gt 0 ]; do
  case "$1" in
    --ref) ref=$2; shift 2 ;;
    --version) version=$2; shift 2 ;;
    --dry-run) dry_run=1; shift ;;
    -h | --help) sed -n '2,19p' "$0"; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

say() { printf '\n== %s\n' "$*"; }
wrapped() { if [ -n "$WRAPPER" ]; then "$WRAPPER" "$@"; else "$@"; fi; }
repo=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
sha=$(git -C "$repo" rev-parse --verify "$ref^{commit}")
smoke_src="$repo/scripts/fork-release/smoke"

if [ -z "$dry_run" ]; then
  remote_sha=$(git ls-remote "$FORK_URL" "refs/heads/solid-v2" | cut -f1)
  if [ "$sha" != "$remote_sha" ]; then
    echo "$ref is $sha but $FORK_REPO solid-v2 is ${remote_sha:-missing}: push first (or use --dry-run)" >&2
    exit 1
  fi
fi

# --- worktree -------------------------------------------------------------------------
say "worktree $WORK at ${sha:0:12}"
mkdir -p "$(dirname "$WORK")" "$CACHE"
if git -C "$WORK" rev-parse --git-dir >/dev/null 2>&1; then
  git -C "$WORK" checkout -q --detach --force "$sha"
  git -C "$WORK" clean -q -fdx -e node_modules
else
  rm -rf "$WORK"
  git -C "$repo" worktree prune
  git -C "$repo" worktree add -q --detach "$WORK" "$sha"
fi
cd "$WORK"

base=$(node -p 'require("./packages/solid/package.json").version')
if [ -z "$version" ]; then
  last=$(gh release list -R "$FORK_REPO" --limit 500 --json tagName -q '.[].tagName' |
    sed -n "s/^v${base//./\\.}-solidv2\\.\\([0-9][0-9]*\\)\$/\\1/p" | sort -n | tail -1)
  version="$base-solidv2.$((${last:-0} + 1))"
fi
case "$version" in "$base"-solidv2.[0-9]*) ;; *) echo "version must be $base-solidv2.N, got $version" >&2; exit 2 ;; esac
tag="v$version"
if gh release view "$tag" -R "$FORK_REPO" >/dev/null 2>&1; then
  echo "release $tag already exists on $FORK_REPO" >&2
  exit 1
fi
upstream=$(git -C "$repo" fetch -q https://github.com/chakra-ui/ark.git v6 && git -C "$repo" merge-base "$sha" FETCH_HEAD)
zag=$(node -p 'require("./packages/solid/package.json").dependencies["@zag-js/solid"]')
zag_patch="patches/@zag-js%2Fsolid@$zag.patch"
say "building @ark-ui/solid $version from ${sha:0:12} (upstream v6 ${upstream:0:12}, zag $zag)"

# --- bun, at the version the repo pins --------------------------------------------------
bun_version=$(node -p 'require("./package.json").packageManager.replace(/^bun@/, "")')
BUN="$CACHE/bun-$bun_version/node_modules/.bin/bun"
if [ ! -x "$BUN" ] || [ "$("$BUN" --version)" != "$bun_version" ]; then
  mkdir -p "$CACHE/bun-$bun_version"
  (cd "$CACHE/bun-$bun_version" && echo '{"private":true}' > package.json &&
    npm install --no-audit --no-fund --silent "bun@$bun_version")
fi
PATH="$(dirname "$BUN"):$PATH"
export PATH

# --- build ------------------------------------------------------------------------------
say "bun install (solid only)"
wrapped bun install --frozen-lockfile --ignore-scripts --filter @ark-ui/solid
say "tsup && tsc -p tsconfig.build.json"
(cd packages/solid && wrapped bun run build)
if grep -rlE "['\"]solid-js/(web|store)['\"]" packages/solid/dist >/dev/null; then
  echo "dist imports solid-js/web or solid-js/store: not a Solid 2 build" >&2
  exit 1
fi

# --- pack -------------------------------------------------------------------------------
out="$WORK/.fork-release/$version"
rm -rf "$out" && mkdir -p "$out"
node -e 'const f="packages/solid/package.json",p=require("./"+f);p.version=process.argv[1];require("fs").writeFileSync(f,JSON.stringify(p,null,2)+"\n")' "$version"
say "npm pack (clean-package)"
(cd packages/solid && COPYFILE_DISABLE=1 npm pack --silent --pack-destination "$out" >/dev/null)
tarball="ark-ui-solid-$version.tgz"
test -f "$out/$tarball"
pnpm_patch="@zag-js__solid@$zag.patch"
if [ -f "$zag_patch" ]; then cp "$zag_patch" "$out/$pnpm_patch"; else pnpm_patch=""; fi

# --- smoke test -------------------------------------------------------------------------
say "keyboard smoke test in $SMOKE"
rm -rf "$SMOKE" && mkdir -p "$SMOKE"
cp "$out/$tarball" "$SMOKE/ark-ui-solid.tgz"
cp -R "$smoke_src" "$SMOKE/app"
cd "$SMOKE/app"
if [ -n "$pnpm_patch" ]; then
  mkdir -p patches && cp "$out/$pnpm_patch" "patches/$pnpm_patch"
  printf "patchedDependencies:\n  '@zag-js/solid@%s': patches/%s\n" "$zag" "$pnpm_patch" > pnpm-workspace.yaml
fi
wrapped pnpm install
node_modules/.bin/tsc -p tsconfig.json --skipLibCheck
wrapped node_modules/.bin/vite build --logLevel warn
port=$(node -e 'const s=require("net").createServer().listen(0,()=>{console.log(s.address().port);s.close()})')
node serve.mjs dist/server/node.js "$port" > serve.log 2>&1 &
server=$!
trap 'kill $server 2>/dev/null || true' EXIT
for _ in $(seq 1 50); do curl -sf -o /dev/null "http://127.0.0.1:$port/" && break; sleep 0.2; done
set +e
node drill.mjs "http://127.0.0.1:$port/" | tee "$out/smoke-test.log"
smoke_status=${PIPESTATUS[0]}
set -e
kill "$server" 2>/dev/null || true
if [ "$smoke_status" -ne 0 ]; then
  echo "keyboard smoke test failed: not publishing" >&2
  exit 1
fi

# --- release files ----------------------------------------------------------------------
cd "$out"
sha256=$(shasum -a 256 "$tarball" | cut -d' ' -f1)
integrity="sha512-$(openssl dgst -sha512 -binary "$tarball" | base64 | tr -d '\n')"
url="https://github.com/$FORK_REPO/releases/download/$tag/$tarball"
node -e '
const [version, tag, repo, sha, upstream, zag, tarball, url, sha256, integrity, patch] = process.argv.slice(1);
const m = { version, tag, repo, buildCommit: sha, upstream: { repo: "chakra-ui/ark", branch: "v6", commit: upstream },
  zag: { version: zag, solidPatch: patch || null }, package: { name: "@ark-ui/solid", file: tarball, url, sha256, integrity } };
require("fs").writeFileSync("manifest.json", JSON.stringify(m, null, 2) + "\n");
' "$version" "$tag" "$FORK_REPO" "$sha" "$upstream" "$zag" "$tarball" "$url" "$sha256" "$integrity" "$pnpm_patch"
shasum -a 256 -- *.tgz *.patch manifest.json smoke-test.log 2>/dev/null > SHA256SUMS
shasum -a 256 -c SHA256SUMS >/dev/null
cat > release-notes.md <<EOF
Solid 2 build of \`@ark-ui/solid\`, from upstream \`chakra-ui/ark\` branch \`v6\` at [\`${upstream:0:12}\`](https://github.com/chakra-ui/ark/commit/$upstream), unchanged. See [FORK.md](https://github.com/$FORK_REPO/blob/solid-v2/FORK.md).

\`\`\`json
"@ark-ui/solid": "$url"
\`\`\`

sha256 \`$sha256\`. pnpm records no integrity for URL tarballs, so check it against SHA256SUMS.

Apply \`$pnpm_patch\` (attached) to \`@zag-js/solid@$zag\`, for example as a pnpm \`patchedDependencies\` entry. Without it, parts re-create their children on every state change and lose focus. It is the fix in chakra-ui/zag#3652, which is not released yet.

Keyboard smoke test: $(tail -1 smoke-test.log).
EOF

if [ -n "$dry_run" ]; then
  say "dry run: release files in $out"
  ls -l "$out"
  exit 0
fi

# --- publish ----------------------------------------------------------------------------
say "publishing $tag on $FORK_REPO (pre-release until checked)"
assets=("$tarball" SHA256SUMS manifest.json smoke-test.log)
[ -n "$pnpm_patch" ] && assets+=("$pnpm_patch")
gh release create "$tag" -R "$FORK_REPO" --target "$sha" --prerelease \
  --title "@ark-ui/solid $version (Solid 2)" --notes-file release-notes.md "${assets[@]}"
check=$(mktemp -d)
gh release download "$tag" -R "$FORK_REPO" -D "$check" -p "$tarball" -p SHA256SUMS
(cd "$check" && grep " $tarball\$" SHA256SUMS | shasum -a 256 -c -)
rm -rf "$check"
gh release edit "$tag" -R "$FORK_REPO" --prerelease=false --latest

say "published $tag"
echo "\"@ark-ui/solid\": \"$url\""
echo "sha256 $sha256"
