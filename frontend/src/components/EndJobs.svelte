<script lang="ts">
  // Asks before omp starts again over running background jobs, which end with it.
  import type { TabState } from '../lib/tab.svelte'
  import { t, tn } from '../lib/i18n.svelte'
  import ConfirmClose from './ConfirmClose.svelte'

  let { tab, onConfirm, onCancel }: { tab: TabState; onConfirm: () => void; onCancel: () => void } = $props()
</script>

<ConfirmClose
  title={t('jobs.endTitle')}
  text={tab.jobs.running ? tn('jobs.end', tab.jobs.running) : t('jobs.endNone')}
  confirm={t('jobs.endConfirm')}
  stay={t('jobs.endStay')}
  {onConfirm}
  {onCancel}
/>
