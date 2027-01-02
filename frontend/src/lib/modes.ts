import type { TabState } from './tab.svelte'
import { t } from './i18n.svelte'
import { loopLeft, loopText } from './loop'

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
  /** more than the label for the chip: what is left of a loop */
  chip?: string
  /** on, but standing still: a paused loop */
  held?: string
  icon: string
  description: string
  active: boolean
  block: string | null
  actions: ModeAction[]
}

/** What a mode asks of the menu: the forms that set the objective, or what the agent asks about it, and the loop; and the time, for a loop that ends by the clock. */
export interface ModeMenu {
  openGoal: () => void
  openGuidedGoal: () => void
  openLoop: () => void
  now: number
}

/** The modes, in the menu's order; the loop, and an objective set by questions, only where omp has them. */
export function composerModes(tab: TabState, menu: ModeMenu): ComposerMode[] {
  const goal = tab.goal?.goal
  const loop = tab.loop
  const left = loop ? loopLeft(loop, menu.now) : ''
  // With a goal, its own actions run whatever goalBlock says (it says a goal exists).
  const closed = tab.blocked ? t('goal.closed') : null
  const goalActions: ModeAction[] = !goal
    ? [
        { id: 'set', label: t('modes.goalSet'), run: menu.openGoal },
        ...(tab.guidedGoalOffered ? [{ id: 'guided', label: t('modes.goalGuided'), hint: t('goal.guidedExplain'), run: menu.openGuidedGoal }] : []),
      ]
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
      actions: [
        ...(tab.planMode && tab.planReviewOffered ? [{ id: 'review', label: t('plan.review'), hint: t('plan.reviewHint'), run: () => void tab.planReview.open() }] : []),
        tab.planMode ? { id: 'off', label: t('modes.turnOff'), hint: t('plan.offHint'), run: () => void tab.setPlanMode(false) } : { id: 'on', label: t('modes.turnOn'), hint: t('plan.onHint'), run: () => void tab.setPlanMode(true) },
      ],
    },
    {
      id: 'goal',
      label: t('goal.chip'),
      icon: '◎',
      description: t('modes.goalDescription'),
      active: !!goal,
      block: goal ? closed : tab.goalBlock,
      actions: goalActions,
    },
    ...(tab.loopOffered
      ? [
          {
            id: 'loop',
            label: t('loop.chip'),
            chip: left && `${t('loop.chip')} ${left}`,
            held: loop?.state === 'paused' ? t('loop.pausedMark') : undefined,
            icon: '',
            description: loop ? loopText(loop, menu.now) : t('modes.loopDescription'),
            active: !!loop,
            block: tab.blocked ? t('goal.closed') : null,
            actions: [loop ? { id: 'off', label: t('modes.turnOff'), run: () => void tab.stopLoop() } : { id: 'on', label: t('modes.loopSet'), run: menu.openLoop }],
          },
        ]
      : []),
  ]
}
