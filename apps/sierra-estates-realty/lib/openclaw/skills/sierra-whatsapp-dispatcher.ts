/**
 * OpenClaw skill: admin-controlled outbound WhatsApp.
 *
 * WHY a skill and not a route: the three intents below are what the owner says
 * to OpenClaw ("send unit SE27S-… to Karim", "dispatch the November available
 * units", "how is the campaign, stop it"), and the skill is where the intent is
 * turned into a preview. It never sends: the only send path is confirm on a
 * jobId, which is the admin's second, explicit step.
 */

import {
  DispatchJobError,
  WhatsappDispatcher,
  type CampaignFilter,
} from '@/lib/whatsapp/dispatch/service';
import type { DispatchPreview, DispatchRecipient } from '@/lib/whatsapp/dispatch/types';
import type { OpenClawSkillManifest } from '@/lib/openclaw/skills/sierra-ops-watchdog';

export const SIERRA_WHATSAPP_DISPATCHER_MANIFEST: OpenClawSkillManifest = {
  id: 'sierra-whatsapp-dispatcher',
  name: 'Sierra WhatsApp Dispatcher',
  role: 'whatsapp_dispatcher',
  modelTier: 'fast',
  description:
    'Admin-only outbound WhatsApp: one 2027 unit to a named or numbered client, a CRM/Sheet campaign filtered by month and status, and campaign status with an immediate STOP. Preview always precedes send.',
  channel: 'internal',
  ownerFirewallRequired: true,
};

export type DispatcherIntent = 'dispatch_unit' | 'dispatch_batch' | 'campaign_status';

export interface DispatcherCommand {
  intent: DispatcherIntent;
  /** dispatch_unit */
  unitCode?: string;
  client?: DispatchRecipient;
  /** dispatch_batch */
  filter?: CampaignFilter;
  /** dispatch_batch: one client number per selected unit, paired in row order. */
  clientPhones?: string[];
  /** dispatch_campaign / status / stop */
  jobId?: string;
  stop?: boolean;
  /** Optional dispatch line; line-2 is refused by the line guard. */
  line?: string | null;
}

export type DispatcherSkillResult =
  | { intent: 'dispatch_unit' | 'dispatch_batch'; preview: DispatchPreview; sent: false }
  | { intent: 'campaign_status'; status: Awaited<ReturnType<WhatsappDispatcher['status']>> };

/**
 * Run one dispatcher intent. Every branch that could send returns a preview and
 * nothing else: `sent: false` is the contract, not a comment.
 */
export async function runSierraWhatsappDispatcherSkill(params: {
  command: DispatcherCommand;
  dispatcher: WhatsappDispatcher;
  requestedBy: string;
}): Promise<DispatcherSkillResult> {
  const { command, dispatcher, requestedBy } = params;

  switch (command.intent) {
    case 'dispatch_unit': {
      if (!command.unitCode) throw new DispatchJobError('invalid_request', 'unitCode is required');
      if (!command.client?.phone) throw new DispatchJobError('invalid_request', 'a client phone is required');
      const preview = await dispatcher.previewSingleUnit({
        unitCode: command.unitCode,
        client: command.client,
        line: command.line ?? null,
        requestedBy,
      });
      return { intent: 'dispatch_unit', preview, sent: false };
    }
    case 'dispatch_batch': {
      if (!command.filter) throw new DispatchJobError('invalid_request', 'a CRM or Sheet filter is required');
      const preview = await dispatcher.previewCampaign({
        filter: command.filter,
        line: command.line ?? null,
        requestedBy,
        clientPhones: command.clientPhones,
      });
      return { intent: 'dispatch_batch', preview, sent: false };
    }
    case 'campaign_status': {
      if (!command.jobId) throw new DispatchJobError('invalid_request', 'jobId is required');
      const status = command.stop
        ? await dispatcher.stop(command.jobId)
        : await dispatcher.status(command.jobId);
      return { intent: 'campaign_status', status };
    }
    default:
      throw new DispatchJobError('invalid_request', `unknown intent: ${String((command as DispatcherCommand).intent)}`);
  }
}
