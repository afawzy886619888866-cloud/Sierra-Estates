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
      expect(deploy).toContain('deployments: read');
      // 2026-12-20: the gate ships the commit the finished ci.yml run tested
      // (`workflow_run.head_sha`), not main's head. Shipping the head lost the
      // race on every merge, and stalled for 25 minutes whenever a bot commit
      // landed with no CI run of its own. The duplicate-deploy check, the
      // main-branch condition and the CI-success condition all stay; what
      // changed is which SHA they are asked about.
      expect(deploy).toContain('workflow_run.head_sha');
      // 2026-12-20: the gate no longer asks the conclusion in a workflow-level
      // expression. It reads ci.yml's own conclusion for the commit it is about
      // to ship, and follows main when main moves while it waits, so a CI run
      // cancelled by a later merge is not a dead end. The guarantee is the same
      // one this test exists for: no success on that commit, no deploy.
      expect(deploy).toContain('EVENT_CONCLUSION: ${{ github.event.workflow_run.conclusion }}');
      expect(deploy).toContain('--workflow=ci.yml');
      expect(deploy).toContain('--commit "$DEPLOY_TARGET"');
      expect(deploy).toContain('if [ "$RESULT" != "success" ]');
      expect(deploy).toContain('commits/main');
      expect(deploy).toContain('environment=Cloudflare%20Production&sha=${DEPLOY_TARGET}');
      expect(deploy).toContain('any(.[]; .state == "success")');
      expect(deploy).toContain('already has a successful Cloudflare Production deployment');
      expect(deploy).toContain('  workflow_dispatch:');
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
