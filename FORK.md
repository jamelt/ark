# Solid 2 build of `@ark-ui/solid`

This fork publishes upstream Ark's Solid 2 port (upstream branch `v6`) as installable release tarballs, until upstream
publishes a release with Solid 2 peers. It changes no library code.

## The branch

`solid-v2` is upstream `chakra-ui/ark` branch `v6` at
[`f237b6d66b4526238dad280ee305e32ce89251b7`](https://github.com/chakra-ui/ark/commit/f237b6d66b4526238dad280ee305e32ce89251b7)
(2026-12-03) plus:

- `scripts/build-fork-release.sh`: builds, smoke-tests and publishes a release;
- `scripts/fork-release/smoke/`: a small Solid 2 SSR app that the release is tested in;
- this file.

Nothing under `packages/` differs from upstream. `packages/solid` is built the way upstream builds it: `tsup && tsc -p
tsconfig.build.json`, then `clean-package` through `npm pack`.

Upstream `v6` still carries the version `6.0.0-next.0`, which on npm is the earlier Solid 1 build. Releases here are
`6.0.0-next.0-solidv2.N`, so the two never share a version.

## Releases

Each release `v6.0.0-next.0-solidv2.N` has:

| Asset | What |
|---|---|
| `ark-ui-solid-<version>.tgz` | the package, as `npm pack` makes it |
| `@zag-js__solid@<zag>.patch` | the `@zag-js/solid` patch the package needs (see below) |
| `smoke-test.log` | the keyboard smoke test's result for this tarball |
| `manifest.json` | version, build commit, upstream commit, zag version, sha256 and integrity |
| `SHA256SUMS` | checksums of the files above |

Dependencies are upstream's exact pins: 75 `@zag-js/*` packages at `2.0.0-next.4`, and `@internationalized/date`
3.12.3. Peers are `solid-js` and `@solidjs/web` `>=2.0.0-rc.19`.

## Installing

```json
"@ark-ui/solid": "https://github.com/jamelt/ark/releases/download/v6.0.0-next.0-solidv2.1/ark-ui-solid-6.0.0-next.0-solidv2.1.tgz"
```

**Apply the `@zag-js/solid` patch.** Without it, a part such as `Switch.Root` re-creates its children on every state
change, so the first Tab loses focus. With pnpm, save the release's patch file and add:

```yaml
# pnpm-workspace.yaml
patchedDependencies:
  '@zag-js/solid@2.0.0-next.4': patches/@zag-js__solid@2.0.0-next.4.patch
```

The patch changes `has` in `dist/merge-props.mjs` and `dist/merge-props.js` to check the sources from last to first. It
is the same patch upstream Ark keeps in `patches/`, and the fix zag merged in
[chakra-ui/zag#3652](https://github.com/chakra-ui/zag/pull/3652). That fix is not in a published release yet.

Upstream's `patches/` also patches other zag packages for its own test suite: `field`, `fieldset`, `menu`, `menubar`,
`combobox`, `tree-view`, `hotkeys`, `virtualizer`, `toc` and `vanilla`. A tarball cannot carry them. The smoke test
passes without them.

pnpm records no integrity hash for URL tarballs, so check the download:

```bash
gh release download v6.0.0-next.0-solidv2.1 -R jamelt/ark -p '*.tgz' -p '*.patch' -p SHA256SUMS
shasum -a 256 -c --ignore-missing SHA256SUMS
```

A published release's assets are never replaced; a fix ships as a new release.

## Rebuilding

```bash
scripts/build-fork-release.sh            # or --dry-run to stop before publishing
```

The script:

1. checks that local `solid-v2` matches the pushed branch;
2. builds in a detached worktree with the bun version the repo pins, installing only `@ark-ui/solid`'s dependencies;
3. packs the tarball at the next free `6.0.0-next.0-solidv2.N`;
4. installs the tarball and the zag patch into `scripts/fork-release/smoke`, then type-checks and builds the app, serves
   it, and runs `drill.mjs`. Any failed check stops the script. In headless Chrome, after SSR and hydration, the drill
   reaches each control by Tab:
   - switch: Space toggles it, and it shows `data-focus-visible`;
   - dialog: Enter and Space open it, focus is trapped, and Escape returns focus;
   - field: `aria-invalid` and `aria-describedby` follow validation;
   - toast: Alt+T focuses it, and Dismiss closes it;
   - select and menu: arrow keys move, Enter selects, and Escape returns focus;
5. publishes the release as a pre-release, checks the uploaded tarball's sha256, then marks it latest.

`FORK_RUN_WRAPPER` names a command for the slow steps (installs and builds) to run under, for example a CPU limiter.

## Following upstream

Track upstream `v6`, not `main`. Rebuild when a fix is needed or zag publishes a new `next`:

```bash
git fetch upstream v6
git rebase FETCH_HEAD
git push --force-with-lease origin solid-v2
scripts/build-fork-release.sh
```

If the zag version changes, update the patch file name and the `patchedDependencies` key with it. When a published
`@zag-js/solid` includes chakra-ui/zag#3652, drop the patch.

## Retiring

Once `@ark-ui/solid` publishes a release whose peers include `solid-js ^2` and `@solidjs/web`, switch to that npm
version and archive this fork.
