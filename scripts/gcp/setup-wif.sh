#!/usr/bin/env bash
# One-time setup: let this repo's GitHub Actions authenticate to Google as
# sierra-sheets-writer@sierra-blu WITHOUT a service-account key, using
# Workload Identity Federation. Idempotent-ish; re-running reports "already exists".
#
# Why: the master-sheet sync used to need GOOGLE_SERVICE_ACCOUNT_JSON, a static
# key that never existed. WIF mints short-lived tokens from the workflow's own
# OIDC identity, so there is no key to leak, rotate or paste anywhere.
set -euo pipefail

PROJECT=sierra-blu
SA=sierra-sheets-writer@sierra-blu.iam.gserviceaccount.com
REPO=afawzy886619888866-cloud/Sierra-Estates
POOL=github-pool
PROVIDER=github-oidc

gcloud services enable sts.googleapis.com iamcredentials.googleapis.com --project="$PROJECT"
PN=$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')

gcloud iam workload-identity-pools create "$POOL" \
  --location=global --display-name='GitHub Actions' --project="$PROJECT" || true

gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" \
  --location=global --workload-identity-pool="$POOL" \
  --display-name='GitHub OIDC' \
  --issuer-uri='https://token.actions.githubusercontent.com' \
  --attribute-mapping='google.subject=assertion.sub,attribute.repository=assertion.repository' \
  --attribute-condition="assertion.repository=='${REPO}'" \
  --project="$PROJECT" || true

gcloud iam service-accounts add-iam-policy-binding "$SA" \
  --role='roles/iam.workloadIdentityUser' \
  --member="principalSet://iam.googleapis.com/projects/${PN}/locations/global/workloadIdentityPools/${POOL}/attribute.repository/${REPO}" \
  --project="$PROJECT"

echo "provider: projects/${PN}/locations/global/workloadIdentityPools/${POOL}/providers/${PROVIDER}"
