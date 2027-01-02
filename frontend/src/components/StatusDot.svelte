<script lang="ts" module>
  /** A state a mark shows. Each has its own shape, not only its own colour. */
  export type DotState = 'running' | 'needsYou' | 'failed' | 'paused' | 'pausing' | 'done' | 'queued' | 'stopped' | 'idle'

  /** The state of a run (a subagent, a side question, a task) from the status omp reports. */
  export function runState(status: string | undefined): DotState {
    switch (status) {
      case 'started':
      case 'running':
        return 'running'
      case 'complete':
      case 'completed':
        return 'done'
      case 'error':
      case 'failed':
        return 'failed'
      case 'aborted':
      case 'cancelled':
      case 'interrupted':
        return 'stopped'
      // Nobody said.
      case '':
        return 'idle'
      default:
        return 'queued'
    }
  }
</script>

<script lang="ts">
  import { t } from '../lib/i18n.svelte'
  import { motion } from '../lib/motion.svelte'

  /** label: the state's name, for the tooltip and screen readers; the state's own by default.
      named: the name is already written beside the mark, which screen readers then skip. */
  let { state, label, named = false }: { state: DotState; label?: string; named?: boolean } = $props()
  const name = $derived(label ?? t(`phase.${state === 'stopped' ? 'idle' : state}`))
</script>

<!-- running ◆ (teal, pulsing) · needs you ▲ (amber) · failed ✕ (red) · paused ‖ (dim) · done ● (green)
     · queued ◇ · stopped ■ · idle ◇ (faint) -->
<span class={['sd', state, { loop: state === 'running' && !motion.reduced }]} role={named ? undefined : 'img'} aria-hidden={named || undefined} aria-label={named ? undefined : name} title={name}></span>

<style>
  .sd {
    display: inline-block;
    flex: none;
    width: 8px;
    height: 8px;
    margin: 0 1px;
    background: var(--text-faint);
  }
  /* The kite's diamond, filled: it moves. */
  .running {
    background: var(--running);
    clip-path: polygon(50% 0, 100% 50%, 50% 100%, 0 50%);
  }
  .loop {
    animation: pulse 1.2s steps(6) infinite;
  }
  .needsYou {
    background: var(--needs-you);
    clip-path: polygon(50% 0, 100% 100%, 0 100%);
  }
  .failed {
    background: var(--err);
    clip-path: polygon(20% 0, 50% 30%, 80% 0, 100% 20%, 70% 50%, 100% 80%, 80% 100%, 50% 70%, 20% 100%, 0 80%, 30% 50%, 0 20%);
  }
  .paused,
  .pausing {
    background: var(--text-dim);
    clip-path: polygon(12% 0, 38% 0, 38% 100%, 12% 100%, 12% 0, 62% 0, 88% 0, 88% 100%, 62% 100%, 62% 0);
  }
  .done {
    background: var(--ok);
    border-radius: 50%;
  }
  .stopped {
    width: 7px;
    height: 7px;
    border-radius: 1px;
  }
  /* Hollow diamonds: waiting their turn, or nothing going on. */
  .queued,
  .idle {
    background: none;
    position: relative;
  }
  .queued::before,
  .idle::before {
    content: '';
    position: absolute;
    inset: 1px;
    border: 1.5px solid var(--text-dim);
    transform: rotate(45deg);
  }
  .idle::before {
    border-color: var(--text-faint);
  }
</style>
