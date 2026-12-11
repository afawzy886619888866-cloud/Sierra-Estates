# AutoClaw Operations

AutoClaw reports GitHub connectivity and recent Sierra Estates deployment
runs. Cloudflare Worker releases are driven by
`.github/workflows/deploy-cloudflare.yml`.

```bash
node scripts/autoclaw.mjs status
node scripts/autoclaw.mjs cloudflare:deployments
node scripts/autoclaw.mjs github:runs
```

The deployment history command reads GitHub Actions workflow runs and requires
`GITHUB_TOKEN` or `GH_TOKEN` with read access to repository Actions metadata.
It does not manage Cloudflare credentials or mutate deployment settings.
