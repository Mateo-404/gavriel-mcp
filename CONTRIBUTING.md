# Contributing

Thank you for wanting to contribute to **gavriel-mcp**.

## Getting Started

```bash
bun install --frozen-lockfile
bun run build
bun run selfcheck   # offline invariants (preview, write gate, retries, secrets)
bun run test        # typecheck + bun test + node-only tests
bun run dev         # runs from src with bun --watch (no prior build required)
```

[Bun](https://bun.sh) is the package manager, test runner and binary compiler (version pinned in `package.json` → `packageManager`). Node is only needed for `bun run test:node` and is preinstalled on CI runners.

### Installers and binaries

`bun run build:bin` builds the single-file executables into `bin/` (git-ignored). `bun run install:cli` /
`install:mcp` build and install them on your machine; `uninstall:cli` reverts. `test/install.test.mjs` runs the real
executable in a sandbox (temp dirs, `--no-path`, overridden client config paths; it never touches your PATH or your
real Claude/Codex/OpenCode files) and is skipped when `bin/` is missing; the PowerShell installer test runs on Windows only.

### Quick Development (optional)

`bun run test:fast` runs only the selfcheck for quick local iteration. It does not replace `bun run test` or the canonical CI path — that is what must pass before opening a PR.

## Conventions

* **Commits**: [Conventional Commits](https://www.conventionalcommits.org/)
  (`feat:`, `fix:`, `docs:`, `refactor:`, `chore:`). These are used to generate automatic release notes.
* **Keep PR scope small.** One tool / one change per PR whenever possible.
* **No third-party runtime dependencies without review.** If a new feature introduces a `dependency`, justify it in the PR. Build-time dependencies (typescript, biome, mcpb) are already approved.

## After rebuilding

* Restart or reconnect the MCP client session after every rebuild: clients cache the tool schemas per session, so a stale session keeps sending the old parameters.
* Unknown arguments now fail loudly (inputs are strict, with a "did you mean" hint such as `confrim` -> `confirm`) instead of being silently dropped. A rejected call with a new parameter usually means the session is stale.

## Security

* Never commit secrets. The Gavriel token lives in the system keyring
  (or in `GAVRIEL_API_TOKEN`); the server reads it at runtime and does not
  store it in the repository.
* Writes (create/close/delete) go through a `confirm` gate (see
  `config.GAVRIEL_MCP_DESTRUCTIVE_APPROVAL`). Do not bypass it in code.

## Releases

* Versioning is manual SemVer in `package.json`.
* To publish: push a `vX.Y.Z` tag (a pushed tag triggers
  `.github/workflows/release.yml`). This workflow builds the single-executable
  binaries (`bun build --compile`, cross-compiled from one runner and smoke-tested on each OS) for each platform and attaches them to the GitHub
  Release with `sha256` checksums.
* Do not publish to npm: the package is `private: true`. Distribution is via
  binaries in GitHub Releases.

## Structure

* `src/` — MCP server, client, tools.
* `scripts/` — `selfcheck.mjs`, `regression.mjs`, `build-bin.mjs` (bun --compile), `smoke-bin.mjs`, `bench.mjs`, `realtime-probe.mjs`.
* `TIER3_PENDIENTE.md` — endpoints pending implementation.

Also consult `AGENTS.md` (agent rules) and `CHANGELOG.md`.
