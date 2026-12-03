export const VIEWING_STATUSES = [
  'pending_approval',
  'scheduled',
  'completed',
  'cancelled',
  'no_show',
] as const;

export const UNIT_ACCURACY = ['exact', 'minor_diff', 'major_diff'] as const;
export const CLIENT_REACTION = ['very_positive', 'positive', 'neutral', 'negative'] as const;
export const PRICE_REACTION = ['fair', 'slightly_high', 'too_high', 'not_discussed'] as const;
export const INTEREST_LEVEL = ['hot', 'warm', 'cool', 'not_interested'] as const;
export const NEXT_ACTIONS = ['offer', 'second_viewing', 'alternatives', 'follow_up', 'closed_lost'] as const;

export const FEEDBACK_LABELS: Record<string, string> = {
  pending_approval: 'Pending approval',
  scheduled: 'Scheduled',
  completed: 'Completed',
  cancelled: 'Cancelled',
  no_show: 'No-show',
  exact: 'Matches listing',
  minor_diff: 'Minor differences',
  major_diff: 'Major discrepancy',
  very_positive: 'Very positive',
  positive: 'Positive',
  neutral: 'Neutral',
  negative: 'Negative',
  fair: 'Fair market price',
  slightly_high: 'Slightly high',
  too_high: 'Too high',
  not_discussed: 'Not discussed',
  hot: 'Hot (ready to offer)',
  warm: 'Warm (interested)',
  cool: 'Cool (comparing)',
  not_interested: 'Not interested',
  offer: 'Prepare offer',
  second_viewing: 'Book 2nd viewing',
  alternatives: 'Send alternatives',
  follow_up: 'Follow up in 48h',
  closed_lost: 'Close lost',
};
