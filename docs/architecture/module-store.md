# Module Store

How Lumen discovers, downloads and installs modules from the community catalog.

Source: `src-tauri/src/module_runtime/store.rs`, `install.rs`, `manifest.rs`, `registry.rs`
Frontend commands: `src/services/module-store-service.ts` (if present), invoked from the module store UI.

---

## Overview

The store is a thin client over a catalog published on GitHub. There is no server: Lumen reads a static `modules.json`, resolves each module's latest GitHub Release, downloads a `.lumenpack` archive, and installs it through the same path used for sideloading.

```
Lumen
  │
  ├─ GET  raw.githubusercontent.com/.../modules.json     (catalog)
  ├─ GET  api.github.com/repos/{owner}/{repo}/releases    (latest tag)
  ├─ GET  github.com/.../releases/download/{tag}.lumenpack  (pack bytes)
  │
  └─ Installer::install_from_pack()  →  modules/{id}/  +  registry entry
```

---

## Constants

| Name | Value | Purpose |
|---|---|---|
| `CATALOG_URL` | `raw.githubusercontent.com/Lumen-media/community-modules/main/modules.json` | Catalog source |
| `CATALOG_SCHEMA_VERSION` | `1` | Bumped on breaking catalog changes |
| `MAX_PACK_BYTES` | 100 MiB | Hard cap on pack download size |
| `MAX_README_BYTES` | 2 MiB | Hard cap on README fetch |
| `RELEASE_TTL` | 1 hour | Release metadata cache lifetime |
| `DEFAULT_BRANCHES` | `["main", "master"]` | Probed in order for README/manifest |

Defined at the top of `store.rs`.

---

## Commands

All six are `#[tauri::command]`s in `store.rs`.

### `store_fetch_catalog() -> StoreCatalogResponse`

Fetches `CATALOG_URL`, caches the parsed result at `store_dir/catalog.json`, and returns it. On network failure it falls back to the cached copy rather than erroring — the store must open offline.

### `store_get_release(repo, force?) -> StoreReleaseResponse`

Resolves the latest Release for one repository. Cached per-repo at `store_cache_subdir("releases")/{sanitized_repo}.json` with `RELEASE_TTL` (1 hour).

`force: true` bypasses the TTL. The cache is written on successful resolution only, so a failed lookup never poisons the cache.

### `store_download_module(repo, tag) -> String` (path)

Downloads the `.lumenpack` asset for an exact tag and returns the path where it was staged (`store_packs_dir`). Enforces `MAX_PACK_BYTES`.

### `store_install(repo, tag) -> InstalledModule`

Resolves the release, downloads the pack, and runs it through `Installer::install_from_path` with the pack's extension being `.lumenpack`. Returns the resulting `InstalledModule` including the manifest.

### `store_get_readme(repo, branch?, locale?) -> Option<StoreReadmeResponse>`

Fetches a rendered README for the store listing. Probes `DEFAULT_BRANCHES` in order. Bounded by `MAX_README_BYTES`.

### `store_get_manifest(repo, branch?) -> Option<ModuleManifest>`

Returns the `manifest.json` from a repository without installing anything. Used for the store's "about this module" view. Same branch probing as the README.

---

## Repo identifier validation

Every command that accepts a `repo` string runs it through `validate_repo` first:

```rust
let parts: Vec<&str> = repo.split('/').collect();
let ok = parts.len() == 2
    && parts.iter().all(|p| {
        !p.is_empty()
            && p.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    });
```

Exactly two segments, alphanumeric plus `.` `_` `-`. This is what stops a caller from smuggling a path, a scheme, or extra segments into the GitHub API URLs and cache filenames. `sanitize_repo` performs the same character filter when deriving the on-disk cache filename.

---

## Installation

`install.rs` exposes `Installer`, which holds a reference to the modules directory and the registry.

### `install_from_path(source_path, dev_mode)`

Dispatches on the extension:

- `.lumenpack` → `install_from_pack`
- a directory → `install_from_dir`
- anything else → `Err`, with the message naming both accepted forms

### `install_from_pack(pack_path)`

1. Opens the file as a `ZipArchive`
2. Extracts and validates `manifest.json` **before** writing anything
3. Destroys any existing `modules/{manifest.id}` directory
4. Extracts every archive entry
5. Inserts a `ModuleEntry` into the registry with `source: "sideload"`

The manifest is validated first on purpose: an archive with no valid manifest cannot choose a destination directory, so validation has to gate extraction.

### `install_from_dir(dir, dev_mode)`

With `dev_mode: true` the source directory is used **in place** and no copy is made — the registry points straight at the developer's folder so edits are picked up on reload. Otherwise the tree is copied to `modules/{manifest.id}` and the entry is recorded as `sideload`.

---

## Zip Slip protection in `install_from_pack`

`install_from_pack` validates each archive entry through `resolve_archive_entry` before writing (see `src-tauri/src/module_runtime/install.rs:303-324`). This function checks that the resolved path stays within the destination directory, preventing Zip Slip attacks. Tests at lines ~366-381 and ~480-502 confirm the protection blocks path traversal attempts.

The per-module filesystem API additionally enforces this guard via `module_fs_*` — paths escaping the module root are rejected with `path traversal attempt blocked` — and this same check applies during pack extraction in the runtime code path.

---

## Registry

`registry.rs` persists one `ModuleEntry` per installed module:

| Field | Meaning |
|---|---|
| `id` | Manifest id |
| `version` | Manifest version |
| `source` | `bundled` \| `store` \| `sideload` \| `dev` |
| `enabled` | Whether the loader should boot it |
| `path` | Absolute path to the module directory |

`source` is what lets the UI distinguish a store install from a local sideload, and is why `install_from_dir` in dev mode records `dev` while a copy records `sideload`.

---

## Failure handling

- Catalog fetch failure falls back to cache; the store still opens offline.
- Release resolution caches only on success.
- A pack that fails manifest validation writes nothing.
- Install errors are returned as `String` to the frontend; the module is not added to the registry, so a failed install leaves no partial entry.

## Core module commands

The following `#[tauri::command]` functions in `src-tauri/src/module_runtime/mod.rs` and `store.rs` are the module lifecycle commands available to the frontend:

| Command | Signature | Location |
|---|---|---|
| `module_list_installed` | `() -> Vec<ModuleRecord>` | `mod.rs:163-187` |
| `module_install(path, dev_mode)` | `(path: String, dev_mode: bool) -> InstalledModule` | `mod.rs:197-228` |
| `module_get(id)` | `(id: String) -> Option<ModuleRecord>` | `mod.rs:231` |
| `module_enable(id)` | `(id: String) -> ModuleRecord` | `mod.rs:249` |
| `module_disable(id)` | `(id: String) -> ModuleRecord` | `mod.rs:256` |
| `module_uninstall(id)` | `(id: String) -> bool` | `mod.rs:267` |
| `store_update_installed` | `() -> StoreUpdateResponse` | `store.rs:805-952` |

These are the commands the module store UI uses to list, install, enable, disable, and uninstall modules. `store_update_installed` periodically checks GitHub Releases for updates to installed store modules.

---
