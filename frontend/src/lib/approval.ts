// omp's tool approval modes (tools.approvalMode), from asking the most to asking the least.
export const APPROVAL_MODES = ['always-ask', 'always-ask-cached', 'write', 'yolo'] as const
export type ApprovalMode = (typeof APPROVAL_MODES)[number]

/** A tab's approval mode: its profile's (under its project's config) and its own over it. */
export interface Approval {
  /** null when omp could not say: an omp without the setting */
  profile: ApprovalMode | null
  /** the mode the tab runs with over its profile's, null for none */
  own: ApprovalMode | null
}

export function approvalMode(s: unknown): ApprovalMode | null {
  return APPROVAL_MODES.find((m) => m === s) ?? null
}

/** The mode as the Go service reports it, '' for none. */
export function approvalFrom(r: { profile?: string; own?: string } | null | undefined): Approval {
  return { profile: approvalMode(r?.profile), own: approvalMode(r?.own) }
}

/** The mode the tab runs with: its own, else its profile's. */
export function effectiveMode(a: Approval): ApprovalMode | null {
  return a.own ?? a.profile
}
