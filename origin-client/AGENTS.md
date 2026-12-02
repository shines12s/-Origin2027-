# Repository Guidelines

## Project Structure & Module Organization

`src/` contains the Vue 3 and TypeScript frontend. Put page-level UI in `src/views/`, reusable UI in `src/components/`, Pinia state in `src/store/`, MQTT code in `src/mqtt/`, and helpers in `src/utils/`. The Tauri 2 backend lives in `src-tauri/src/`; its Rust modules handle UDP video, decoding, MQTT, configuration, and shared memory. Runtime configuration, maps, and HUD definitions belong in `resources/`. Automation is under `scripts/`, and design notes are under `docs/`. Do not edit `src-tauri/vendor/` unless intentionally updating that dependency.

## Build, Test, and Development Commands

- `npm ci`: install the exact dependencies from `package-lock.json`.
- `npm run tauri -- dev`: run the Vite frontend inside the desktop shell.
- `npm run build`: regenerate MQTT protocol JSON and build the frontend.
- `npm run tauri build`: create a platform desktop release.
- `cargo check --manifest-path src-tauri/Cargo.toml`: type-check the Rust backend.
- `cargo test --manifest-path src-tauri/Cargo.toml --no-fail-fast`: run Rust unit tests.
- `npm run verify:mqtt-proto`: verify generated protocol data after protobuf changes.

Protocol generation expects `UDP-MQTT Server/proto/messages.proto`. If unavailable, preserve the checked-in `src/generated/mqtt-proto.json` and consult the README before regenerating it.

## Coding Style & Naming Conventions

Use two-space indentation in TypeScript, Vue, CSS, YAML, and JSON. Follow existing extensionless TypeScript imports and single-quoted strings. Name Vue components in PascalCase (`StatusBar.vue`), utilities in descriptive kebab-case or camelCase consistent with neighboring files, and Rust modules/functions in `snake_case`. Run `cargo fmt --manifest-path src-tauri/Cargo.toml --all` before committing; CI also runs Clippy with warnings denied. No repository-wide frontend formatter or linter is configured, so match nearby code.

## Testing Guidelines

Rust tests are inline `#[cfg(test)]` modules with focused `snake_case` names. Add tests beside the behavior they cover and test feature-gated code with its matching Cargo feature. Frontend test infrastructure and coverage thresholds are not yet defined; at minimum, run `npm run build` and manually exercise affected views. CI invokes `npm test --if-present` for future frontend suites.

## Commit & Pull Request Guidelines

History uses short, imperative English or Chinese subjects such as `Fix libde265 allocator config on macOS`; keep each commit focused and explain motivation, change, and scope. Use `feature/<topic>` or `fix/<topic>` branches. PRs should describe behavior and platform impact, link relevant issues, include screenshots for UI/HUD changes, and list verification commands. For protocol changes, commit the regenerated JSON. Consider both Windows and Linux paths; avoid hard-coded separators.
