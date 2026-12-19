<script lang="ts">
  import { t, tn } from '../lib/i18n.svelte'
  import type { TabState } from '../lib/tab.svelte'
  import Modal from './Modal.svelte'

  let { busy, onQuit, onCancel }: { busy: TabState[]; onQuit: () => void; onCancel: () => void } = $props()
</script>

<!-- Staying is the safe answer, so it holds the focus. -->
<Modal onClose={onCancel} place="top" role="alertdialog" labelledby="close-title" describedby="close-text">
  <div class="box">
    <div class="title" id="close-title">{t('close.title')}</div>
    <p class="text" id="close-text">{tn('close.working', busy.length)}</p>
    <ul class="list">
      {#each busy as tab (tab.id)}
        <li class="ellipsis">{tab.title}</li>
      {/each}
    </ul>
    <div class="buttons">
      <button class="btn danger" onclick={onQuit}>{t('close.quit')}</button>
      <button class="btn" data-autofocus onclick={onCancel}>{t('close.stay')}</button>
    </div>
  </div>
</Modal>

<style>
  .box {
    width: 420px;
    max-width: calc(100% - 40px);
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 14px 16px;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.4);
  }
  .title {
    font-weight: 600;
  }
  .text {
    margin: 6px 0 8px;
    color: var(--text-dim);
  }
  .list {
    margin: 0 0 14px;
    padding-left: 18px;
    max-height: 30vh;
    overflow-y: auto;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  .danger {
    color: var(--err);
    border-color: var(--err);
  }
</style>
