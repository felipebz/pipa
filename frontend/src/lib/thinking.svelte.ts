// omp's hideThinkingBlock, by profile: the setting Ctrl+T flips in omp's TUI.
// It changes only what shows (omp sends the thinking either way), so every
// open tab of the profile follows it at once. Read once per profile; an omp
// that cannot say shows the thinking.
import { svc } from './bridge'

/** The context key of a conversation's profile, as `() => string`. */
export const thinkingProfile = Symbol('thinkingProfile')

const hidden = $state<Record<string, boolean>>({})
const asked = new Set<string>()

/** Whether replies in profile hide their thinking; reads the setting the first time. */
export function thinkingHidden(profile: string): boolean {
  if (!asked.has(profile)) void readHideThinking(profile).catch(() => {})
  return hidden[profile] ?? false
}

/** Reads the setting of profile again, as the settings dialog shows it. */
export async function readHideThinking(profile: string): Promise<boolean> {
  asked.add(profile)
  const on = await svc.HideThinking(profile)
  hidden[profile] = on
  return on
}

/** Writes the setting to profile's config; its tabs follow. */
export async function setHideThinking(profile: string, on: boolean): Promise<void> {
  await svc.SetHideThinking(profile, on)
  hidden[profile] = on
}
