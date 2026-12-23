/**
 * Ask GitHub Actions to run a workflow.
 *
 * The shape the research sweep route established on 2026-12-22: work that needs
 * a CPU budget the Worker does not have, or a credential the Worker does not
 * hold, runs in GitHub Actions, and the Worker only asks for it. One POST, no
 * module graph, no self-fetch.
 *
 * The token is GITHUB_DISPATCH_TOKEN, already a Worker secret (the snapshot and
 * the daily brief use it). No caller introduces a new secret.
 */

export interface WorkflowDispatchResult {
    ok: boolean;
    workflow: string;
    /** GitHub's HTTP status, or 0 when the request never reached GitHub. */
    status: number;
    detail?: string;
}

export const GITHUB_REPO = process.env.GITHUB_REPOSITORY || 'afawzy886619888866-cloud/Sierra-Estates';

/** The public runs page for a workflow: a real link, not a guessed run id. */
export function workflowRunsUrl(workflow: string): string {
    return `https://github.com/${GITHUB_REPO}/actions/workflows/${workflow}`;
}

export async function dispatchWorkflow(
    workflow: string,
    inputs: Record<string, string> = {},
    ref: string = 'main',
): Promise<WorkflowDispatchResult> {
    const token = process.env.GITHUB_DISPATCH_TOKEN;
    if (!token) {
        return {
            ok: false,
            workflow,
            status: 0,
            detail: 'GITHUB_DISPATCH_TOKEN is not configured, so the run was never asked for',
        };
    }

    try {
        const res = await fetch(
            `https://api.github.com/repos/${GITHUB_REPO}/actions/workflows/${workflow}/dispatches`,
            {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${token}`,
                    accept: 'application/vnd.github+json',
                    'content-type': 'application/json',
                    'user-agent': 'sierra-estates-dispatch',
                },
                body: JSON.stringify({ ref, ...(Object.keys(inputs).length ? { inputs } : {}) }),
                signal: AbortSignal.timeout(10_000),
            },
        );
        if (!res.ok) {
            const detail = (await res.text().catch(() => '')).slice(0, 200);
            return {
                ok: false,
                workflow,
                status: res.status,
                detail: `GitHub refused the dispatch: HTTP ${res.status} ${detail}`.trim(),
            };
        }
        return { ok: true, workflow, status: res.status };
    } catch (err) {
        return {
            ok: false,
            workflow,
            status: 0,
            detail: err instanceof Error ? err.message : String(err),
        };
    }
}
