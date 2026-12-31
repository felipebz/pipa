// The messages scheduled in the conversations, one for each, as the Go side
// has them (schedules.go): it has the clock, and says when one is due.
import { onSchedules, svc, type ScheduleInfo } from './bridge'
import { stamp } from './format'
import { i18n, t } from './i18n.svelte'
import { samePath } from './paths'

export const schedules = $state<{ list: ScheduleInfo[]; now: number }>({ list: [], now: Date.now() })

/** Follows the schedules, and the time for how their runs are named. Gives what ends it. */
export function followSchedules(): () => void {
  const take = (list: ScheduleInfo[] | null) => {
    schedules.list = list ?? []
    schedules.now = Date.now()
  }
  let told = false
  const off = onSchedules((list) => {
    told = true
    take(list)
  })
  // One told meanwhile is newer.
  void svc
    .Schedules()
    .then((list) => told || take(list))
    .catch(() => {})
  const timer = setInterval(() => (schedules.now = Date.now()), 60_000)
  return () => {
    off()
    clearInterval(timer)
  }
}

/** The one of a tab's conversation. */
export function scheduleOf(tab: { localSession: string }): ScheduleInfo | undefined {
  return schedules.list.find((s) => samePath(s.file, tab.localSession))
}

/** When it runs next, in short: the time today, the day too in the week ahead, the date after that. */
export function nextRun(s: ScheduleInfo, now = schedules.now): string {
  const at = new Date(s.next)
  const time = at.toLocaleTimeString(i18n.locale, { hour: '2-digit', minute: '2-digit' })
  const days = Math.round((new Date(at).setHours(12, 0, 0, 0) - new Date(now).setHours(12, 0, 0, 0)) / 86_400_000)
  if (days <= 0) return time
  if (days === 1) return t('schedule.tomorrow', { time })
  if (days < 7) return `${at.toLocaleDateString(i18n.locale, { weekday: 'short' }).replace('.', '')} ${time}`
  return stamp(s.next, new Date(now))
}

/** Where it stands: paused, waiting for the conversation to be free, or when it runs next. */
export function scheduleState(s: ScheduleInfo): string {
  if (s.due) return t('schedule.waiting')
  return s.paused ? t('schedule.paused') : nextRun(s)
}
