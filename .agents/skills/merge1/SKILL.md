---
name: merge1
description: Scan target folders, nested git repos, and all local/remote branches to merge valuable updates into H:\Sierra Estates, delete exact duplicates and junk, offload uncertain/unrelated/secret artifacts to H:\other, verify repo health, and push clean main.
---

# `merge1` — Multi-Folder & Multi-Branch Consolidation Skill

Use this skill whenever the user asks to scan folders, nested repos, or branches, merge genuine updates into the main repository, eliminate duplicates/junk, and isolate non-project or uncertain files.

## Default Locations

- **Main repository:** `H:\Sierra Estates` (branch `main`)
- **Quarantine / uncertain / non-project archive:** `H:\other\sierra-estates-cleanup-YYYY-MM-DD\`
- **User-supplied source folders:** e.g., `H:\New folder`, `H:\Sierra-Data`, nested folders inside `H:\Sierra Estates`

---

## Phase 1 — Safety & Environment Guard (Mandatory Before Any Mutation)

1. **Check active system & package-manager environment variables** (`User` + `Machine` scopes):
   ```powershell
   Get-ChildItem Env: | Where-Object { $_.Name -match 'TEMP|TMP|CACHE|STORE|NUGET|PIP|PNPM|NPM|YARN|UV' }
   ```
   - **Never delete or move** directories actively referenced by `TEMP`, `TMP`, `npm_config_cache`, `npm_config_store_dir`, `PNPM_STORE_DIR`, `UV_CACHE_DIR`, `PIP_CACHE_DIR`, `YARN_CACHE_FOLDER`, or `NUGET_PACKAGES` (e.g., `H:\Sierra-Data`, `F:\C FILES\dev-caches`).
2. **Check active operational & WhatsApp paths** in `H:\Sierra Estates`:
   - **Strictly protect everything WhatsApp-related** unless the user explicitly approves modifying it: `apps/agents/whatsapp-multi-session/**`, `apps/whatsapp-bot/**`, `data/*whatsapp*`, `workflows/**`, `workflows/.state/**`.
   - Protect `data/` (live inventory/media), `.env`, `.env.local`, `.state/` (PM2/autostart logs), `Sierra_Estates_Master_Units.xlsx`, `sierra_checkpoint.json`, `node_modules/`, `.venv/`, and any non-empty git stashes unless explicitly approved.
3. **Create a safety backup branch** on `main` before merging or pruning:
   ```powershell
   git branch "backup/pre-merge1-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
   ```
4. **Check for stale git locks:** if `.git\index.lock` exists, check running `git.exe` processes (`git fsmonitor--daemon` vs active operations) before removing a stale 0-byte lock.
5. **Secret hygiene:** never print `.env*`, tokens, or `github-secrets.txt` contents in logs or responses. If any nested `.git/config` or folder contains a plaintext token, move/remove it safely and instruct the user to revoke/rotate the token.

---

## Phase 2 — Git Branches & Open PRs Audit

1. **Fetch & list everything:**
   ```powershell
   git fetch --all --prune
   git branch -a -vv
   git branch --no-merged main
   git branch -r --no-merged main
   gh pr list --state open --limit 30 --json number,title,headRefName,isDraft,mergeable,statusCheckRollup
   ```
2. **Classify every unmerged branch** using `git rev-list --count main..<branch>`, `git merge-base main <branch>`, `git cherry -v main <branch>`, and `git merge-tree --write-tree main <branch>`:
   - **Merge into `main` (`--no-ff --no-edit`):** clean-merging branches with green/fixable PRs. If a merged PR breaks a unit test mock or small import, fix it cleanly on `main`.
   - **Hold & report:** conflicting draft/WIP PRs or ambiguous overlapping PRs.
   - **Archive before deleting:** unrelated-history branches (e.g., legacy sub-app forks) or superseded/closed branches — create `archive/<short-name>-YYYY-MM-DD` tags, push tags, then delete the remote/local branch.
   - **Prune:** branches already at `0` unmerged commits (`git rev-list --count main..<branch> -eq 0`), keeping only the latest safety backup branch.
   - **Never force-push `main`.**

---

## Phase 3 — Multi-Folder, Nested-Repo & Duplicate Scan

For each target folder (external source folders + suspicious untracked/legacy directories inside `H:\Sierra Estates`):

1. **Inventory & classify** by:
   - File count & byte size
   - Git tracking (`git ls-files`) & code references (`git grep -l`)
   - SHA-256 content hashes (`Get-FileHash -Algorithm SHA256`) against canonical copies in `H:\Sierra Estates` (`assets/`, `public/`, `data/`, `scripts/`, `apps/`)
   - Nested `.git` repos: inspect `git remote -v`, `git log -n 5`, `git status -s`, and check if any commits or files are missing from `main`.
   - `.worktrees/*`: check `git worktree list` and `git status -s`; save any unique uncommitted diffs as `.patch` + copy untracked source files to `H:\other\...\<worktree>-preserved\` before `git worktree remove --force`.
2. **Apply disposition (reclaim disk space — merge, then delete):**
   - **Integrate into `H:\Sierra Estates`:** copy/merge ONLY genuinely needed newer/missing code, assets, or docs into the active monorepo (and verify tests/hygiene pass), then **delete the redundant source folder** so two copies never remain.
   - **Delete directly (never bloat `H:\other` with junk or duplicates):**
     - Empty directory trees (0 files) and exact SHA-256 duplicates already in canonical folders (both across source folders and inside `H:\Sierra Estates`).
     - Obsolete/regenerable non-WhatsApp bloat inside `H:\Sierra Estates`: `coverage/`, redundant caches (`.cache`, `.next-temp`, `.swc-cache`, `.amphion.disabled`, `.claude-flow`), regenerable gitignored draft exports (e.g. `docs/drafts/propertyfinder/*.xml|*.csv` except tracked files), `debug.log`, orphaned clean `.worktrees`, and superseded caches in `H:\Sierra-Data` once env vars point elsewhere. (Never auto-delete any WhatsApp sessions, `.tmp` profiles, or `workflows/.state` files without explicit approval.)
     - Empty the drive Recycle Bin (`Clear-RecycleBin -DriveLetter H -Force`) after confirming deletions.
   - **Move to `H:\other\sierra-estates-cleanup-YYYY-MM-DD\` (strictly minimal):** ONLY uncertain non-project files or untracked sensitive/secret dumps (`.env.production`, `github-secrets.txt`, unmerged `.patch` backups) that must not be committed yet cannot safely be discarded immediately.
   - *(Tip on Windows: for deep `node_modules` or read-only `.git/objects`, use `robocopy <emptyDir> <targetDir> /MIR /MT:16 /NFL /NDL /NJH /NJS /NC /NS /NP /R:0 /W:0` followed by `cmd /c rd /s /q <targetDir>`.)*

---

## Phase 4 — Verification, Commit & Push

1. Run repository verification gates:
   ```powershell
   git grep -n -E "^(<<<<<<<|=======|>>>>>>>) "   # must return no matches
   node scripts/check-repository-hygiene.mjs
   node scripts/check-no-compiled-twins.mjs
   node scripts/check-legacy-runtime-boundary.mjs
   ```
2. Run relevant Jest/Vitest tests and `pnpm --filter sierra-estates-client-page type-check`.
3. Push `main` and archive tags:
   ```powershell
   git push origin main
   git push origin --tags
   ```
4. Report exact commits merged, `main` HEAD SHA, tags/branches archived & pruned, items moved to `H:\other`, items deleted (with MB/GB freed), protected folders left untouched, and any remaining open PRs or security token rotations required.
