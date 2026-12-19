export function hasSystemWarnings(erroringBots: number, webhookErrors: number): boolean {
  return erroringBots > 0 || webhookErrors > 0;
}
