import type { Entry } from '../branches'
import type { GoalRecord } from '../goal'

interface RawEntry {
  id: string
  parentId?: string | null
  type: string
  timestamp: string
  message?: { role?: string; timestamp?: number; attribution?: string; content?: unknown }
  summary?: string
  targetId?: string
  label?: string
  customType?: string
  /** a custom message's */
  attribution?: string
  content?: unknown
  mode?: string
  data?: { toolCallId?: string; result?: { details?: { changes?: unknown; changesOmitted?: number } }; marker?: Entry['mark']; anchor?: { entryId?: string }; goal?: GoalRecord } & Partial<GoalRecord>
}

/** get_entries cut down as the Go side does (entries.go), for the fields the tree reads. */
export function trimEntries(data: unknown): { entries: Entry[]; leafId: string } {
  const raw = data as { entries?: RawEntry[]; leafId?: string } | null
  const text = (c: unknown): string =>
    typeof c === 'string'
      ? c
      : Array.isArray(c)
        ? c.filter((b): b is { type: string; text: string } => b?.type === 'text').map((b) => b.text).join(' ')
        : ''
  return {
    leafId: raw?.leafId ?? '',
    entries: (raw?.entries ?? []).map((e) => ({
      id: e.id,
      parentId: e.parentId ?? undefined,
      type: e.type,
      time: e.timestamp,
      role: e.message?.role,
      msgTime: e.message?.timestamp,
      attribution: e.message?.attribution,
      text: e.type === 'message' ? text(e.message?.content).slice(0, 160) : e.summary,
      // a custom message is role custom in get_messages, at its entry's time
      ...(e.type === 'custom_message'
        ? { role: 'custom', msgTime: Date.parse(e.timestamp), attribution: e.attribution, customType: e.customType, text: text(e.content).slice(0, 160) }
        : {}),
      targetId: e.targetId,
      label: e.label,
      ...(e.customType === 'shake-delta-v1' && e.data?.marker ? { mark: e.data.marker, anchor: e.data.anchor?.entryId } : {}),
      ...(e.type === 'mode_change' ? { mode: e.mode, ...(e.data?.goal?.objective ? { goal: e.data.goal } : {}) } : {}),
      ...(e.customType === 'job_result' && e.data?.result?.details?.changes ? { changes: { toolCallId: e.data.toolCallId ?? '', changes: e.data.result.details.changes, changesOmitted: e.data.result.details.changesOmitted } } : {}),
      ...(e.customType === 'goal-completed' && e.data?.objective ? { goal: { ...(e.data as GoalRecord), status: 'complete' } } : {}),
    })),
  }
}

