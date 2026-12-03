export interface McpToolDefinition {
  name: string;
  description: string;
  category: string;
}

export const TOOL_DEFINITIONS = new Map<string, McpToolDefinition>([
  ['search_inventory', { name: 'search_inventory', description: 'Hybrid search over New Cairo units', category: 'inventory' }],
  ['get_listing_detail', { name: 'get_listing_detail', description: 'Fetch full unit dossier by code or ID', category: 'inventory' }],
  ['valuate_unit_avm', { name: 'valuate_unit_avm', description: 'Run Cairo AVM fair-value estimation', category: 'valuation' }],
  ['calculate_roi', { name: 'calculate_roi', description: '3-to-5 year rental yield and capital growth projection', category: 'valuation' }],
  ['match_buyer_lead', { name: 'match_buyer_lead', description: 'Score inventory candidates for a buyer profile', category: 'crm' }],
  ['create_lead', { name: 'create_lead', description: 'Insert qualified lead into CRM pipeline', category: 'crm' }],
  ['schedule_viewing', { name: 'schedule_viewing', description: 'Book viewing slot and send client notification', category: 'viewings' }],
  ['enqueue_whatsapp', { name: 'enqueue_whatsapp', description: 'Queue opt-out guarded WhatsApp dispatch', category: 'outreach' }],
  ['generate_contract_draft', { name: 'generate_contract_draft', description: 'Draft bilingual sale/lease agreement', category: 'closer' }],
  ['sync_google_sheets', { name: 'sync_google_sheets', description: 'Mirror record updates to canonical sheet tabs', category: 'sync' }],
  ['check_agent_fleet', { name: 'check_agent_fleet', description: 'Inspect AI agent fleet heartbeat and status', category: 'ops' }],
]);
