# Claim log

Who is working on what, right now. One line per piece of work.

## Lanes, first

Four workers, one repo, and no two of them on the same work. These are rules a
pull request is checked against, not advice. `.github/workflows/lane-guard.yml`
runs `agents/check-lane.mjs` on every pull request and fails it when a lane is
missing, does not match the files, or crosses into another lane's paths without
declaring it.

**2026-12-31 (owner ruling).** The boundary is not "you may not touch". A lane
may work in another lane's path - fleet in the UI, anti-gravity in the backend -
as long as it says so on a `Cross-lane:` line naming the owner whose path it is
touching, and that owner approves the pull request. An undeclared crossing
fails the guard, and the failure names the file, the lane that file is in, and
the line to add. Code ownership is mapped in `.github/CODEOWNERS`; the guard is
what enforces, because CODEOWNERS can only name GitHub accounts and this repo
has one.

1. **The seven fleet agents write code, one owner per path, never two.** The
   seven are `site-frontend`, `data-core`, `admin-console`, `automation`,
   `whatsapp-channel`, `listings-growth`, `analytics`, defined in
   `agents/fleet.json` and registered in `agents_registry`. A fleet pull request
   states `Lane: fleet` and `Owner: <agent id>`, and every domain path it touches
   must belong to that agent.
2. **Copilot reviews and runs tests. It never writes to a domain path.** A
   pull request from that lane states `Lane: copilot`, and it fails the moment it
   edits a path any agent owns.
3. **Anti-Gravity takes one specific order at a time on its own branch.** It
   states `Lane: anti-gravity` and `Order: <the one order>`. If the order lives
   inside a domain path, it also states `Owner: <agent id>`. A second owner's
   path needs a `Cross-lane:` line naming that owner and saying why. One order
   per branch, and a crossing is declared rather than hidden.
4. **Every pull request states which lane it came from.** A pull request that
   touches no domain path still names its lane, because "which lane" is the
   question that stops two workers starting the same file.

Where a rule and a job disagree, the rule in this section wins and the job gets
fixed. One known disagreement is written down in `agents/lanes.json`: his rule
says anti-gravity never touches a fleet path, and its current order (the five
false-success jobs) lives inside `automation`'s paths, so the enforced rule is
"never inside a domain path without naming its owner".

**Before your first edit:** add your line.
**When your pull request merges:** remove it.
**While a line is there:** that area is taken. Do not edit those files. Ask in the pull request and wait for the answer there.
**A line older than three days with no open pull request:** delete it, and say so in the pull request that removes it.

Keep this to one screen. A claim log nobody maintains is worse than none.

## Claims

| Area | Claimed by | Since | Doing |
| --- | --- | --- | --- |
| app: apps/sierra-estates-realty/components/site/SchematicPlan.tsx, apps/sierra-estates-realty/lib/site/masterplan-geo.ts, apps/sierra-estates-realty/app/(en)/(site)/compounds/CompoundsPage.tsx | Anti-Gravity (local PC) | 2027-01-01 | vector master map redesign with Google Maps coordinates |


Empty is the normal state. One filled line looks like this:

```text
| app: apps/sierra-estates-realty/app/request | Anti-Gravity | 2026-12-20 | smart filter panel and map wiring |
```

`Claimed by` is `Instinct (cloud)` or `Anti-Gravity (local PC)`.

Areas are the ones in [`AGENTS.md`](AGENTS.md): app, migrations, ops scripts, local stack, docs, runner workflows, CI and deploy. When you are claiming something smaller than a whole area, name the paths, as above.
