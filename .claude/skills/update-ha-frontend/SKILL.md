---
name: update-ha-frontend
description: Updates the homeassistant-frontend submodule with script/upgrade-frontend and adapts this repository to upstream changes in build scripts and used components. Use when asked to update, upgrade or bump the HA frontend. Takes an optional upstream tag.
---

# Update the Home Assistant frontend

Bump the `homeassistant-frontend` submodule and bring this repository back in line with it.
An optional argument is the upstream tag to update to; without one the latest tag is used.

## 1. Run the script

Fetch the upstream tags first, so the Node version of the new tag is known before anything is
installed:

```bash
git submodule update --init
git -C homeassistant-frontend fetch --tags
```

Without a tag argument, the tag to update to is the newest upstream one, which can be a beta:

```bash
git -C homeassistant-frontend describe --tags "$(git -C homeassistant-frontend rev-list --tags --max-count=1)"
```

Then run the script on the Node version that tag builds with:

```bash
. .claude/skills/update-ha-frontend/use-node.sh <tag> && script/upgrade-frontend <tag>
```

Note the old and new tag the script prints and name the new one in the summary. If it reports
that the submodule is already on the requested tag, stop and say so - there is nothing to do.

Do not use `make update-submodule`: it re-clones the submodule onto upstream's `dev` branch.

The script updates the submodule, `.nvmrc`, `.browserslistrc`, `package.json`,
`pnpm-workspace.yaml` and the lockfile. Never edit files inside `homeassistant-frontend/`.

### Node version

`use-node.sh` switches the shell to the version in the tag's `.nvmrc`, or without a tag to the
one in this repository's `.nvmrc`, and installs it with nvm when it is missing. The default
Node of the machine is often a different one, and a switch does not outlast the command it was
made in. So from here on, start every command that runs `node` or `pnpm` with it, from the
repository root:

```bash
. .claude/skills/update-ha-frontend/use-node.sh && pnpm install
```

It prints the version in use. When it fails because nvm is missing or can't install the
version, carry on with the installed Node and mention the mismatch in the summary.

## 2. Check the dependency overrides

`script/merge_requirements.js` replaces the dependencies with upstream's and then applies
`dependenciesOverride` / `devDependenciesOverride` from `package.json`. Compare every
override with `homeassistant-frontend/package.json`:

- Not in upstream: a KNX-only dependency, keep it.
- In upstream at the same or a newer version: the override now holds the package back. Drop
  it unless `git log -S'"<package>"' -- package.json` shows a reason that still applies, then
  run `node script/merge_requirements.js && pnpm install && pnpm dedupe`.

When upstream removed a package that KNX code or build scripts still import, port upstream's
replacement instead of re-adding the package.

## 3. Adapt mirrored build files

These files are adapted copies of upstream's and are not touched by the script:
`build-scripts/`, `rspack.config.cjs`, `gulpfile.js`, `eslint.config.mjs`, `tsconfig.json`,
`vitest.config.ts`.

Inside the submodule, diff the same paths between the two tags:

```bash
git diff <old> <new> -- build-scripts rspack.config.cjs gulpfile.js eslint.config.mjs tsconfig.json vitest.config.ts
```

Apply each upstream change to the local counterpart where it applies. The local copies only
build the KNX panel, so changes to the app, demo, cast, gallery, landing page or e2e targets
are skipped. Keep line endings as they are - `tsconfig.json` uses CRLF.

Upstream sources import generated files from `homeassistant-frontend/build/` (icons,
translations). When upstream adds a `gen-*` gulp task to its `app.js` build, the KNX build
fails with "Can't resolve '../../build/<file>.json'". If the panel does not use the data, stub
the importing module in `build-scripts/stubs.cjs` (as done for `data/integration_collections.ts`).
Otherwise copy the task to `build-scripts/gulp/` (writing to `paths.upstream_build_dir`) and
add it to both task lists in `build-scripts/gulp/knx.js` and to `index.mjs`.

`build-scripts/stubs.cjs` replaces upstream modules by path. Check that every `ha(...)` and
`haDirectory(...)` path still exists under `homeassistant-frontend/src/` - a stub whose
target moved matches nothing, silently, and the panel grows.

## 4. Adapt to changed components

List the upstream files that changed between the tags and intersect them with what this
repository imports (`@ha/...` maps to `homeassistant-frontend/src/...`; also check
`@home-assistant/components` if `homeassistant-frontend/packages` changed). Read the diff of
every match and fix KNX code where an API was renamed, removed or changed in behaviour.

`tsc` only sees type changes. `src/main.ts` builds on upstream's `contextMixin` and
`HassBaseEl`, so read their diff as well. KNX files import `consume` from either
`@lit/context` or `@ha/common/decorators/consume`; only the latter takes `transform` / `watch`.

Translation keys from Home Assistant are resolved at runtime, so `tsc` does not catch
renamed or removed ones - check `src/translations/en.json` in the upstream diff against the
`ui.*` keys used here.

Do not adopt new upstream features on your own. List the ones that could be useful for the
KNX panel in the summary and let the maintainer decide.

## 5. Verify

Build first: `tsc` fails until the build has generated the icon and translation JSON files.

```bash
. .claude/skills/update-ha-frontend/use-node.sh && pnpm run build
. .claude/skills/update-ha-frontend/use-node.sh && pnpm run lint
. .claude/skills/update-ha-frontend/use-node.sh && pnpm test
```

`lint:lit` prints warnings; only errors matter. Report anything that fails. None of these exercise the panel inside Home Assistant; say in
the summary that this smoke test is still open.

## 6. Commit

Commit as `Update HA frontend to <new tag>`. Keep follow-up changes that go beyond what the
update requires in separate commits. Open a pull request only when asked; its description
links `https://github.com/home-assistant/frontend/compare/<old>..<new>` and lists what was
adapted, what needed no change, and the optional new features found in step 4.

## Keep this skill current

This file describes the repository as it was when the skill was last touched. When a step
no longer matches - a script, file or command was renamed, a mirrored file was added or
dropped, a check became pointless or a new pitfall cost time during the update - correct the
skill in a separate commit of the same branch and mention it in the summary.
