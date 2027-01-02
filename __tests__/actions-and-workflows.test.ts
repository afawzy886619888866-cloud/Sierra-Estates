import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

describe('GitHub Actions & CI/CD Workflows Test Suite', () => {
  const ROOT_DIR = path.resolve(__dirname, '..');
  const WORKFLOWS_DIR = path.join(ROOT_DIR, '.github', 'workflows');

  const EXPECTED_WORKFLOWS = [
    'agent-fleet.yml',
    'ci.yml',
    'codeql.yml',
    'dependency-review.yml',
    'deploy-supabase.yml',
    'whatsapp-outreach.yml',
  ];

  it('all expected workflows must exist in .github/workflows', () => {
    for (const wf of EXPECTED_WORKFLOWS) {
      const fullPath = path.join(WORKFLOWS_DIR, wf);
      expect(fs.existsSync(fullPath), `Workflow ${wf} must exist`).toBe(true);
    }
  });

  describe('Node.js Version & Package Manager Standards', () => {
    it('uses Node.js 24-compatible versions of GitHub Actions', () => {
      const workflowDirs = [
        WORKFLOWS_DIR,
      ];

      for (const dir of workflowDirs) {
        const workflows = fs.readdirSync(dir).filter((file) => file.endsWith('.yml') || file.endsWith('.yaml'));
        for (const wf of workflows) {
          const content = fs.readFileSync(path.join(dir, wf), 'utf-8');
          expect(content, `${wf} must not use the Node.js 20 checkout action`).not.toContain('actions/checkout@v4');
          expect(content, `${wf} must not use the Node.js 20 setup-node action`).not.toContain('actions/setup-node@v4');
          expect(content, `${wf} must not use the Node.js 20 pnpm setup action`).not.toContain('pnpm/action-setup@v4');
          expect(content, `${wf} must not use the Node.js 20 dependency-review action`).not.toContain('actions/dependency-review-action@v4');
        }
      }
    });

    it('uses current Node.js 24-compatible CodeQL and artifact actions', () => {
      const codeql = fs.readFileSync(path.join(WORKFLOWS_DIR, 'codeql.yml'), 'utf-8');
      expect(codeql).toContain('github/codeql-action/init@v4');
      expect(codeql).toContain('github/codeql-action/analyze@v4');
      expect(codeql).toContain('actions/upload-artifact@v7');
      expect(codeql).not.toMatch(/github\/codeql-action\/(?:init|analyze)@v3/);
      expect(codeql).not.toContain('actions/upload-artifact@v4');

      for (const wf of ['agent-fleet.yml', 'sierra.yml']) {
        const content = fs.readFileSync(path.join(WORKFLOWS_DIR, wf), 'utf-8');
        expect(content, `${wf} should use the Node.js 24 artifact action`).toContain('actions/upload-artifact@v7');
      }
    });

    it('primary Node workflows should use Node.js 22 and pnpm setup', () => {
      const nodeWorkflows = [
        'ci.yml',
        'agent-fleet.yml',
        'whatsapp-outreach.yml',
      ];

      for (const wf of nodeWorkflows) {
        const content = fs.readFileSync(path.join(WORKFLOWS_DIR, wf), 'utf-8');
        expect(content, `${wf} should use node-version 22`).toMatch(/node-version:\s*['"]?22['"]?/);
      }
    });

    it('submodule cloning should be disabled across workflows to prevent ghost-submodule fetch failures', () => {
      const submodulesWorkflows = [
        'ci.yml',
        'agent-fleet.yml',
        'whatsapp-outreach.yml',
      ];

      for (const wf of submodulesWorkflows) {
        const content = fs.readFileSync(path.join(WORKFLOWS_DIR, wf), 'utf-8');
        expect(content, `${wf} should have submodules: false`).toContain('submodules: false');
      }
    });
  });

  describe('Workflow Concurrency, Retired EC2 Decommission & Permission Scopes', () => {
    it('production agent fleet must validate Supabase and select tasks explicitly', () => {
      const content = fs.readFileSync(path.join(WORKFLOWS_DIR, 'agent-fleet.yml'), 'utf-8');
      expect(content).toContain('name: Production agent fleet');
      expect(content).toContain('pnpm check:backend');
      expect(content).toContain('pnpm check:legacy-runtime');
      expect(content).toContain('workflow_dispatch:');
      expect(content).toContain('briefing:daily');
      expect(content).toContain('fleet:run-all');
      expect(content).toContain('concurrency:');
      expect(content).toContain('cancel-in-progress: false');
    });

    it('documentation-only main pushes do not trigger CI or production deployments', () => {
      const ci = fs.readFileSync(path.join(WORKFLOWS_DIR, 'ci.yml'), 'utf-8');
      expect(ci).toMatch(/push:\s*\n\s+branches:\s*\[main\]\s*\n\s+paths-ignore:/);
      expect(ci).toContain("'docs/**'");
      expect(ci).toContain("'**/*.md'");
      expect(ci).toContain('  pull_request:');
      expect(ci).toContain('  workflow_dispatch:');
      const pullRequestTrigger = ci.slice(ci.indexOf('  pull_request:'), ci.indexOf('  workflow_dispatch:'));
      expect(pullRequestTrigger).not.toContain('paths-ignore:');
    });

    it('automatic Cloudflare deploys skip SHAs already successfully deployed', () => {
      const deploy = fs.readFileSync(path.join(WORKFLOWS_DIR, 'deploy-cloudflare.yml'), 'utf-8');
      // 2026-12-23: `deployments: read` became `write` because the deploy now
      // records its own deployment instead of letting a job-level
      // `environment:` record one for the run's head_sha. See the assertions
      // below for why that mattered.
      expect(deploy).toContain('deployments: write');
      // 2026-12-20: the gate ships the commit its own green ci.yml run tested
      // (`workflow_run.head_sha`), not main's head. Chasing the head meant every
      // deploy waited on a target that kept moving and none of them finished.
      // A commit that has since left main is skipped immediately as `stale-sha`
      // and the next green run ships the newer one. The duplicate-deploy check,
      // the main-branch condition and the red-on-skip outcome all stay; what
      // changed is which SHA they ask about.
      expect(deploy).toContain('workflow_run.head_sha');
      // 2026-12-22: the TRIGGERING run's conclusion must not decide the deploy.
      // Gating the job on it meant a superseded CI run skipped the gate, left the
      // SHA empty, and the outcome job went red with nothing shipped (860c77971,
      // runs 50967575242 and 50967786681). The gate now runs on every main event
      // and the decide step judges CI for the exact SHA it will ship.
      expect(deploy).not.toContain("github.event.workflow_run.conclusion == 'success'");
      expect(deploy).toContain('skip_reason=stale-sha');
      expect(deploy).toContain('environment=Cloudflare%20Production&sha=${DEPLOY_TARGET}');
      expect(deploy).toContain("github.event.workflow_run.head_branch == 'main'");
      expect(deploy).toContain('any(.[]; .state == "success")');
      expect(deploy).toContain('already has a successful Cloudflare Production deployment');
      expect(deploy).toContain('  workflow_dispatch:');

      // 2026-12-23: the deployment record must name the commit the job actually
      // checked out and built, never the run's head_sha. A job-level
      // `environment:` made GitHub record the run's head_sha, so on a push where
      // main moved the record named a commit that was never built - and the
      // duplicate check then skipped the real commit as "already deployed"
      // (7d46eba1 recorded, fe8adea1 served, the charts off production for
      // twenty minutes while every run read green).
      expect(deploy).toContain('Record the deployment against the sha this job builds');
      expect(deploy).toContain('Close the deployment record');
      expect(deploy).toContain('needs.gate.outputs.deploy_sha');
      expect(deploy).not.toMatch(/\n {4}environment:\n {6}name: Cloudflare Production/);
      // And the duplicate skip is only taken when the Worker itself agrees it
      // serves that sha, so a record written before the fix cannot block a
      // real commit either.
      //
      // 2027-01-02: that comparison moved into
      // scripts/deploy/already-deployed.mjs, and the direction of the
      // unreadable case was reversed. The gate used to skip when /api/version
      // could not be read ("skipping as before"), so the one case the check
      // exists for was the one case it passed: the deploy that should have run
      // quietly did not, and the run stayed green. Unreadable is a deploy now.
      // Both halves are asserted, so neither can come back: the workflow must
      // call the script and skip only on DECISION=skip, and the script must
      // treat an unreadable answer as a deploy.
      expect(deploy).toContain('scripts/deploy/already-deployed.mjs');
      expect(deploy).toContain("grep -qx 'DECISION=skip'");
      // The inversion itself, structurally rather than by comment text: an
      // empty read of the served sha must never reach an already-deployed skip.
      expect(deploy).not.toMatch(/if \[ -z "\$\{SERVED\}" \][\s\S]{0,400}skip_reason=already-deployed/);
      const decision = fs.readFileSync(
        path.join(ROOT_DIR, 'scripts', 'deploy', 'already-deployed.mjs'),
        'utf-8',
      );
      expect(decision).toContain("version-unreadable");
      expect(decision).toContain("'no-successful-deployment-record'");
      expect(decision).toContain("decision: 'deploy'");
    });

    it('a production deploy that does not run must not read as a successful run', () => {
      const deploy = fs.readFileSync(path.join(WORKFLOWS_DIR, 'deploy-cloudflare.yml'), 'utf-8');
      expect(deploy).toContain('name: Deploy outcome');
      expect(deploy).toContain('needs: [gate, deploy]');
      // Accountable runs only: a deploy run opened by a pull-request CI
      // completion is SKIPPED, so it can never read as a deploy.
      expect(deploy).toContain('always() &&');
      expect(deploy).toContain("github.event.workflow_run.head_branch == 'main'");
      expect(deploy).toContain('No production deploy happened');
      // A skipped gate on a main event is a failed deploy, not a no-op: on
      // 2026-12-20 a real merge read green here while production stayed on the
      // previous commit.
      expect(deploy).toContain('the gate was skipped, which on a main-branch run means');
      // A duplicate deploy is not a failure: red has to stay meaningful, so
      // only the already-deployed skip reads green, with its own message.
      expect(deploy).toContain('skip_reason=already-deployed');
      expect(deploy).toContain('Skipped as a duplicate');
    });

    it('CI and deployment workflows must declare concurrency groups to cancel obsolete runs', () => {
      const cancelConcurrencyWorkflows = [
        'ci.yml',
        'deploy-cloudflare.yml',
      ];

      for (const wf of cancelConcurrencyWorkflows) {
        const content = fs.readFileSync(path.join(WORKFLOWS_DIR, wf), 'utf-8');
        expect(content, `${wf} should declare concurrency group`).toContain('concurrency:');
        if (wf === 'ci.yml') {
          expect(content, `${wf} should preserve in-progress CI runs`).toContain('cancel-in-progress: false');
        } else {
          // 2026-11-19 (Lane A unified architecture): production deploys are
          // SERIALIZED — cancel-in-progress: false, so a mid-deploy is never
          // killed; obsolete runs queue instead of racing.
          expect(content, `${wf} should serialize deploys (cancel-in-progress: false)`).toContain('cancel-in-progress: false');
          expect(content, `${wf} should pin a dedicated concurrency group`).toContain('group:');
        }
      }
    });

    it('Cron scheduled workflows must not cancel in-progress runs', () => {
      const cronWorkflows: string[] = [
        'agent-fleet.yml',
        'whatsapp-outreach.yml',
      ];

      for (const wf of cronWorkflows) {
        const content = fs.readFileSync(path.join(WORKFLOWS_DIR, wf), 'utf-8');
        expect(content, `${wf} should have cancel-in-progress: false`).toContain('cancel-in-progress: false');
      }
    });

    it('no GitHub Actions workflow may reference the retired AWS EC2 IP 54.89.162.250', () => {
      const files = fs.readdirSync(WORKFLOWS_DIR).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'));
      for (const wf of files) {
        const content = fs.readFileSync(path.join(WORKFLOWS_DIR, wf), 'utf-8');
        expect(content, `${wf} must not reference retired EC2 IP`).not.toContain('54.89.162.250');
      }
    });

    it('all workflows must define explicit permissions', () => {
      for (const wf of EXPECTED_WORKFLOWS) {
        const content = fs.readFileSync(path.join(WORKFLOWS_DIR, wf), 'utf-8');
        expect(content, `${wf} should define permissions block`).toContain('permissions:');
      }
    });
  });
});
