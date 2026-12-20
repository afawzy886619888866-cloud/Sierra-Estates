# Git workflow

The rules are in [`../AGENTS.md`](../AGENTS.md), section "Two agents, one repository". This file does not add to them.

- `main` is production. A green CI run on `main` deploys the Cloudflare Worker automatically (`.github/workflows/deploy-cloudflare.yml`). There is no separate release step.
- Nobody pushes to `main`. Branch off current `main`, open a pull request against `main`, wait for CI.
- There is no `staging` branch and Vercel is not a deploy target. Both were retired with the Cloudflare cutover; an earlier version of this file still described them.
- Claim the area in [`../OWNERS.md`](../OWNERS.md) before the first edit.
- Open pull requests against `main`. Nothing else.
- Delete a branch once it merges: `scripts/maintenance/clean-branches.sh`.

Branch names, from [`CONTRIBUTING.md`](CONTRIBUTING.md): `feature/...`, `fix/...`, `refactor/...`, `docs/...`, `chore/...`.
