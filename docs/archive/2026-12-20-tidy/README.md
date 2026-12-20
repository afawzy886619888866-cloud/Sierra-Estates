# Archive: 2026-12-20 root tidy

Nothing in here was deleted. Each file was moved out of the repository root
because it was loose, duplicated or superseded, and each one is still readable
where it sits. If you are looking for one of these, this is where it went.

| File | Why it moved |
|---|---|
| `HANDOVER_CHECKPOINT.md` | An 85 KB point-in-time handover from an earlier stage of the build. Superseded by `README.md`, which is written from the code as it stands. |
| `CONSOLIDATION-2026-12-03.md` | A dated consolidation note. Its decisions are either in the code or in `README.md`. |
| `TEST_INFRA.md` | A dated description of the test infrastructure. The tests themselves are the record now. |
| `DEPLOYMENT-pointer-stub.md` | The old `docs/DEPLOYMENT.md`, which was only a pointer to the root file. The root file now lives at `docs/DEPLOYMENT.md`, so the pointer has nothing left to point at. |

Moved rather than archived, because they are still live reference documents and
only the location changed:

| File | New home |
|---|---|
| `ARCHITECTURE.md` | `docs/architecture/ARCHITECTURE.md` |
| `DEPLOYMENT.md` | `docs/DEPLOYMENT.md` (replaces the pointer stub above) |
| `API.md` | `docs/API.md` |
| `SECURITY.md` | `.github/SECURITY.md` (GitHub reads the security policy from there) |
| `CONTRIBUTING.md` | `docs/CONTRIBUTING.md` (GitHub reads it from there too) |

The repository root now holds the brief (`README.md`), the rules (`AGENTS.md`),
the licence, the workspace files, and the tool configuration each tool insists
on finding at the root.

The Windows launchers (`*.bat`, `*.ps1`, `*.vbs`) stayed where they are. The
operator PC's start-up tasks call them by name from the root, so moving them is
a decision for the owner and not part of a tidy.
