// How urgent an alert is. Fixed rules, so staff can always tell why something is at the top.
// This orders staff follow-up only. It says nothing about anyone's health or treatment.
export const PRIORITIES = ['High', 'Medium', 'Low'] as const;
export type Priority = (typeof PRIORITIES)[number];

// Starting point by kind. Anything not listed is Medium.
const BASE: Record<string, Priority> = {
  help: 'High', // asked for a person
  no_reply: 'Low',
  missed: 'Low', // paperwork: record what happened
  delete_request: 'Low', // has its own 30-day deadline
};

/** An alert that is escalated or overdue moves up one level. */
export function priorityOf(alert: { kind: string; escalated: boolean; overdue: boolean }): Priority {
  const rank = PRIORITIES.indexOf(BASE[alert.kind] ?? 'Medium');
  return PRIORITIES[Math.max(0, rank - (alert.escalated || alert.overdue ? 1 : 0))];
}
