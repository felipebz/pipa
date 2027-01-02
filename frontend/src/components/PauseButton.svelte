<script lang="ts">
  // Beside Stop: holds the agent where it is, and has it go on. In a pause it
  // stays once the reply ended, as subagents may be held too.
  import type { TabState } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import Icon from './Icon.svelte'

  /** onPress: before it acts, as the button pressed may go away; tight: no room for the word */
  let { tab, onPress, tight = false }: { tab: TabState; onPress?: () => void; tight?: boolean } = $props()
  const press = (paused: boolean) => {
    onPress?.()
    void tab.pause.set(paused)
  }
</script>

{#if tab.pause.on}
  <button class={['btn go-on', { tight }]} onclick={() => press(false)} title={t('pause.resumeHint')} aria-label={t('pause.resume')}><Icon name="play" size={13} />{#if !tight}{t('pause.resume')}{/if}</button>
{:else if tab.pause.offered && tab.busy}
  <button class="btn ghost hold" onclick={() => press(true)} title={t('pause.pauseHint')} aria-label={t('pause.pause')}><Icon name="pause" size={14} /></button>
{/if}

<style>
  .hold,
  .go-on {
    flex: none;
    height: 30px;
  }
  .hold,
  .tight {
    width: 30px;
    padding: 0;
    justify-content: center;
  }
  .go-on {
    gap: 5px;
    color: var(--text);
  }
</style>
