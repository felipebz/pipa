import type { TabState } from './tab.svelte'
import { t } from './i18n.svelte'

/** Something a mode's line offers: turn it on, off, pause it… */
export interface ModeAction {
  id: string
  label: string
  hint?: string
  /** asks again before it runs (dropping a goal) */
  confirm?: string
  run: () => void
}

/**
 * A mode of the composer's "Mode" chip: one item per mode, so another one
 * only adds an item here. active and block come from omp's state; block is
 * why its actions cannot run now (another mode, a reply in progress).
 */
export interface ComposerMode {
  id: string
  label: string
  icon: string
  description: string
  active: boolean
  block: string | null
  actions: ModeAction[]
}

/** The modes, in the menu's order; openGoal opens the objective's setter. */
export function composerModes(tab: TabState, openGoal: () => void): ComposerMode[] {
  const goal = tab.goal?.goal
  const goalActions: ModeAction[] = !goal
    ? [{ id: 'set', label: t('modes.goalSet'), run: openGoal }]
    : [
        ...(goal.status === 'active' ? [{ id: 'pause', label: t('goal.pause'), hint: t('goal.pauseHint'), run: () => void tab.goalCommand({ op: 'pause' }) }] : []),
        ...(goal.status === 'paused' ? [{ id: 'resume', label: t('goal.resume'), hint: t('goal.resumeHint'), run: () => void tab.goalCommand({ op: 'resume' }) }] : []),
        ...(goal.status !== 'complete' ? [{ id: 'drop', label: t('goal.drop'), confirm: t('goal.dropConfirm'), run: () => void tab.goalCommand({ op: 'drop' }) }] : []),
      ]
  return [
    {
      id: 'plan',
      label: t('plan.chip'),
      icon: '',
      description: t('modes.planDescription'),
      active: tab.planMode,
      block: tab.planBlock,
      actions: [tab.planMode ? { id: 'off', label: t('modes.turnOff'), hint: t('plan.offHint'), run: () => void tab.setPlanMode(false) } : { id: 'on', label: t('modes.turnOn'), hint: t('plan.onHint'), run: () => void tab.setPlanMode(true) }],
    },
    {
      id: 'goal',
      label: t('goal.chip'),
      icon: '◎',
      description: t('modes.goalDescription'),
      active: !!goal,
      // With a goal, its own actions run whatever goalBlock says (it says a goal exists).
      block: goal ? (tab.blocked ? t('goal.closed') : null) : tab.goalBlock,
      actions: goalActions,
    },
  ]
}
