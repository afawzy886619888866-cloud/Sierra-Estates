#!/usr/bin/env bash
# Merge gate: prove a SHA is fully green before it is merged.
#
#   GH_TOKEN=... scripts/merge-gate.sh <sha>
#
# Asks GitHub for the check runs of that exact SHA as JSON, prints every check
# as `status/conclusion  name`, and exits 0 only when every check is completed
# and successful (skipped and neutral count as success). Pending or in-progress
# checks are BLOCKED, never treated as green.
#
# Why this exists: two merges went in on checks that had not finished, because a
# status was read out of a concatenated line of text. Never grep prose for
# "=success" to decide a merge. Run this, or do not merge.
set -u
SHA="${1:?usage: GH_TOKEN=... merge-gate.sh <sha>}"
: "${GH_TOKEN:?GH_TOKEN is required (the API token with repo read access)}"
O="${GH_REPO_OWNER:-afawzy886619888866-cloud}"
R="${GH_REPO_NAME:-Sierra-Estates}"

json=$(curl -sS -m 30 -H "Authorization: Bearer $GH_TOKEN" \
  "https://api.github.com/repos/$O/$R/commits/$SHA/check-runs?per_page=100") || { echo "GATE: API call failed"; exit 2; }

echo "$json" | jq -r '.check_runs[] | "  \(.status)/\(.conclusion // "-")  \(.name)"' | sort

total=$(echo "$json" | jq '.check_runs | length')
unfinished=$(echo "$json" | jq '[.check_runs[] | select(.status != "completed")] | length')
failed=$(echo "$json" | jq '[.check_runs[] | select(.status == "completed" and .conclusion != "success" and .conclusion != "skipped" and .conclusion != "neutral")] | length')
echo "GATE: sha=$SHA total=$total unfinished=$unfinished failed=$failed"

if [ "$total" -eq 0 ]; then echo "GATE: BLOCKED - no checks reported yet"; exit 1; fi
if [ "$unfinished" -ne 0 ]; then echo "GATE: BLOCKED - $unfinished check(s) not completed"; exit 1; fi
if [ "$failed" -ne 0 ]; then echo "GATE: BLOCKED - $failed check(s) not successful"; exit 1; fi
echo "GATE: PASS - every check completed and successful"
exit 0
