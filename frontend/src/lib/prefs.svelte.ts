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
}

export const prefs = $state<Preferences>({ reopenTabs: true, notify: { ...defaultNotifySettings }, editor: { preset: 'auto' } })

export async function loadPrefs() {
  Object.assign(prefs, await svc.Preferences())
}

/** Applies a change at once and saves it; the Go side's answer is the truth. */
export async function setPrefs(change: Partial<Preferences>) {
  Object.assign(prefs, change)
  Object.assign(prefs, await svc.SetPreferences(change))
}
