<script lang="ts">
  // The agent's todo list above the composer: one line with the progress and
  // the task in progress, or every phase and task. The user can close, abandon,
  // reopen or reword a task while the agent is stopped.
  import type { TabState } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import { closed, current, progress, taskCount, withContent, withStatus, type TodoStatus } from '../lib/todos'
  import { motion } from '../lib/motion.svelte'

  let { tab }: { tab: TabState } = $props()

  const shown = $derived(!tab.todoHidden && taskCount(tab.todos) > 0)
  const counts = $derived(progress(tab.todos))
  const now = $derived(current(tab.todos))
  const done = $derived(closed(tab.todos))
  /** Edits race the agent's own todo calls: only while it is stopped. */
  const editable = $derived(!tab.working && !tab.blocked)
  // A pending request needs the room: the list folds to its line meanwhile, unless opened again.
  let openDuringRequest = $state(false)
  const pending = $derived(tab.ui.length > 0)
  $effect(() => {
    if (!pending) openDuringRequest = false
  })
  const folded = $derived(pending ? !openDuringRequest : tab.todoCollapsed)

  function toggle() {
    if (pending) openDuringRequest = !openDuringRequest
    else tab.todoCollapsed = !tab.todoCollapsed
  }

  /** the task being reworded: "phase/task" */
  let editing = $state<string | null>(null)
  let draft = $state('')

  function setStatus(pi: number, ti: number, status: TodoStatus) {
    void tab.editTodos(withStatus(tab.todos, pi, ti, status))
  }

  function startEdit(pi: number, ti: number, text: string) {
    if (!editable) return
    editing = `${pi}/${ti}`
    draft = text
  }

  function saveEdit(pi: number, ti: number) {
    const original = tab.todos[pi]?.tasks[ti]?.content
    editing = null
    if (draft.trim() === original) return
    const next = withContent(tab.todos, pi, ti, draft)
    if (next) void tab.editTodos(next)
    else if (draft.trim()) tab.toast('warning', t('todo.duplicate'))
  }

  function keys(e: KeyboardEvent, pi: number, ti: number) {
    if (e.key === 'Enter') {
      e.preventDefault()
      saveEdit(pi, ti)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      editing = null
    }
  }

  function focus(el: HTMLInputElement) {
    el.focus()
    el.select()
  }
</script>

{#if shown}
  <div class="todos" class:open={!folded}>
    <button
      class="bar"
      aria-expanded={!folded}
      title={folded ? t('todo.expand') : t('todo.collapse')}
      onclick={toggle}
    >
      <span class="chev" class:open={!folded}>›</span>
      <span class="label">{t('todo.title')}</span>
      <span class="count mono">{counts.done}/{counts.total}</span>
      {#if now}
        <span class="mark in_progress" class:loop={tab.phase === 'running' && !motion.reduced} role="img" aria-label={t('todo.status.in_progress')} title={t('todo.status.in_progress')}></span>
        <span class="now ellipsis">{now.task.content}</span>
      {:else if done}
        <span class="now faint">{t('todo.allDone')}</span>
      {/if}
    </button>
    {#if !folded}
      <div class="list">
        {#each tab.todos as phase, pi (pi)}
          {#if phase.tasks.length}
            {#if tab.todos.length > 1 || phase.name}<div class="phase">{phase.name}</div>{/if}
            {#each phase.tasks as task, ti (ti)}
              <div class="task {task.status}">
                <span class="mark {task.status}" class:loop={task.status === 'in_progress' && tab.phase === 'running' && !motion.reduced} role="img" aria-label={t(`todo.status.${task.status}`)} title={t(`todo.status.${task.status}`)}></span>
                {#if editing === `${pi}/${ti}`}
                  <input class="edit" bind:value={draft} use:focus onkeydown={(e) => keys(e, pi, ti)} onblur={() => saveEdit(pi, ti)} />
                {:else}
                  <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
                  <span class="text selectable" class:editable ondblclick={() => startEdit(pi, ti, task.content)}>{task.content}</span>
                {/if}
                {#if editable && editing !== `${pi}/${ti}`}
                  <span class="acts">
                    {#if task.status === 'completed' || task.status === 'abandoned'}
                      <button onclick={() => setStatus(pi, ti, 'pending')} title={t('todo.reopen')} aria-label={t('todo.reopen')}>↺</button>
                    {:else}
                      <button onclick={() => setStatus(pi, ti, 'completed')} title={t('todo.markDone')} aria-label={t('todo.markDone')}>✓</button>
                      <button onclick={() => setStatus(pi, ti, 'abandoned')} title={t('todo.abandon')} aria-label={t('todo.abandon')}>✕</button>
                    {/if}
                    <button onclick={() => startEdit(pi, ti, task.content)} title={t('todo.edit')} aria-label={t('todo.edit')}>✎</button>
                  </span>
                {/if}
              </div>
            {/each}
          {/if}
        {/each}
      </div>
    {/if}
  </div>
{/if}

<style>
  .todos {
    margin-bottom: 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--bg-elev);
    font-size: var(--fs-sm);
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 6px 10px;
    text-align: left;
    color: var(--text-dim);
  }
  .bar:hover {
    color: var(--text);
  }
  .chev {
    display: inline-block;
    width: 10px;
    color: var(--text-faint);
    transition: transform 0.12s;
  }
  .chev.open {
    transform: rotate(90deg);
  }
  .label {
    font-size: var(--fs-xs);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text-faint);
  }
  .count {
    color: var(--text);
  }
  .now {
    min-width: 0;
    flex: 1;
    color: var(--text);
  }
  .list {
    max-height: 38vh;
    overflow-y: auto;
    padding: 2px 10px 8px 28px;
    border-top: 1px solid var(--border-soft);
  }
  .phase {
    margin: 8px 0 2px;
    font-size: var(--fs-xs);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text-faint);
  }
  .task {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 26px;
    line-height: 1.45;
  }
  .text {
    flex: 1;
    min-width: 0;
  }
  .task.in_progress .text {
    color: var(--text);
  }
  .task.pending .text {
    color: var(--text-dim);
  }
  .task.completed .text {
    color: var(--text-faint);
  }
  .task.abandoned .text {
    color: var(--text-faint);
    text-decoration: line-through;
  }
  /* Status marks: a hollow square to do, the kite's diamond in progress, a tick done, a cross abandoned. */
  .mark {
    flex: none;
    width: 12px;
    height: 12px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: calc(11px * var(--ui-scale));
    line-height: 1;
  }
  .mark.pending::before {
    content: '';
    width: 8px;
    height: 8px;
    border: 1.5px solid var(--text-faint);
    border-radius: 2px;
  }
  .mark.in_progress::before {
    content: '';
    width: 7px;
    height: 7px;
    border-radius: 1px;
    background: var(--running);
    transform: rotate(45deg);
  }
  .mark.in_progress.loop::before {
    animation: pulse 1.2s ease-in-out infinite;
  }
  .mark.completed::before {
    content: '✓';
    color: var(--ok);
  }
  .mark.abandoned::before {
    content: '✕';
    color: var(--text-faint);
  }
  .acts {
    display: none;
    gap: 2px;
  }
  .task:hover .acts {
    display: inline-flex;
  }
  .acts button {
    padding: 0 5px;
    color: var(--text-faint);
    border-radius: var(--radius);
  }
  .acts button:hover {
    color: var(--text);
    background: var(--hover-bg);
  }
  .edit {
    flex: 1;
    min-width: 0;
    padding: 1px 6px;
    font: inherit;
    color: var(--text);
    background: var(--bg);
    border: 1px solid var(--accent);
    border-radius: var(--radius);
  }
</style>
