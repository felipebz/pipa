// pipa's own preferences, kept by the Go side (state.json). The UI language
// is not here: i18n keeps it, as it is needed before the Go side answers.
import { svc } from './bridge'
import { defaultNotifySettings, type NotifySettings } from './attention'

export interface EditorChoice {
  /** auto, a preset's id, or custom */
  preset: string
  /** custom: the program and its arguments, with {file}, {line} and {col} */
  command?: string
}

export interface Preferences {
  reopenTabs: boolean
  notify: NotifySettings
  editor: EditorChoice
  /** the interface's size, in percent */
  uiScale: number
  /** code's size on top of the interface's, in percent */
  codeScale: number
  /** pipa looks for new versions of itself */
  checkUpdates: boolean
  /** minutes nothing goes on in a tab that does not show before its omp ends; 0 for never */
  sleepAfter: number
  /** the agent has the tool that suggests a conversation, from the next start of each tab's omp */
  suggestConversations: boolean
  /** the same for the tool that schedules a message in the conversation */
  scheduleMessages: boolean
}

/** The sizes Settings offers, and the steps Ctrl+= and Ctrl+- go through. */
export const SCALES = [90, 100, 110, 125]

/** The times Settings offers for sleepAfter. */
export const SLEEP_TIMES = [0, 15, 30, 60, 120]

export const prefs = $state<Preferences>({ reopenTabs: true, notify: { ...defaultNotifySettings }, editor: { preset: 'auto' }, uiScale: 100, codeScale: 100, checkUpdates: true, sleepAfter: 30, suggestConversations: true, scheduleMessages: true })

export async function loadPrefs() {
  Object.assign(prefs, await svc.Preferences())
  applySizes()
}

/** Applies a change at once and saves it; the Go side's answer is the truth. */
export async function setPrefs(change: Partial<Preferences>) {
  Object.assign(prefs, change)
  applySizes()
  Object.assign(prefs, await svc.SetPreferences(change))
  applySizes()
}

/** The sizes, as the CSS variables style.css scales its type with. */
function applySizes() {
  const root = document.documentElement.style
  root.setProperty('--ui-scale', String(prefs.uiScale / 100))
  root.setProperty('--code-scale', String(prefs.codeScale / 100))
}

/** One step bigger (+1) or smaller (-1) for the interface, or back to 100% (0). */
export function stepUiScale(by: -1 | 0 | 1) {
  const known = SCALES.indexOf(prefs.uiScale)
  const at = known < 0 ? SCALES.indexOf(100) : known
  const next = by === 0 ? 100 : SCALES[Math.max(0, Math.min(SCALES.length - 1, at + by))]
  if (next !== prefs.uiScale) void setPrefs({ uiScale: next })
}
