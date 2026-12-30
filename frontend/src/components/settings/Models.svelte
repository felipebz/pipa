<script lang="ts">
  // The model and the reasoning level of each of omp's roles, in the tab's
  // profile. The roles are those the configuration names, those omp shows with
  // a model of its own choice, and one added here; none is known but the default.
  import { onDestroy, onMount, tick } from 'svelte'
  import { call, svc, errorText } from '../../lib/bridge'
  import { i18n, t } from '../../lib/i18n.svelte'
  import { focusOnMount } from '../../lib/focus'
  import { layer } from '../../lib/layers'
  import { within } from '../../lib/within'
  import { findModels, isRoleName, joinRole, roleNames, roleText, selectorOf, sharing, splitRole, switchRoles, withLevels, type HeldRole, type ModelRow } from '../../lib/modelRoles'
  import type { ModelInfo, ModelRoles } from '../../../bindings/github.com/felipebz/pipa/internal/agent'
  import ModelList from '../ModelList.svelte'
  import type { SectionProps } from './sections'
  import Caret from '../Caret.svelte'

  let { profile, tabId = '', onSection }: SectionProps = $props()

  /** omp reads a changed configuration a moment later: what it shows is asked again after it, a few times while it is behind. */
  const REREAD_MS = 1500
  const REREAD_TRIES = 3
  /** The roles show without what the tab's omp says when it takes longer: one that just started may be fetching its models. */
  const SHOWN_WAIT_MS = 3000
  const CHAT = 'chat'

  let roles = $state.raw<ModelRoles | null>(null)
  let catalog = $state.raw<ModelInfo[]>([])
  /** the chat models as the tab's omp shows them, with the roles each holds */
  let shown = $state.raw<ModelRow[]>([])
  /** what omp shows is from after the last change here */
  let current = $state(false)
  /** every role seen while the section is open: one that lost its model keeps its line */
  let seen = $state.raw<string[]>([])
  /** the kind of model a role had when it was taken out */
  let kinds = $state.raw<Record<string, string>>({})
  let loading = $state(true)
  let error = $state('')
  let busy = $state(false)
  /** the role whose list of models is open */
  let picking = $state<string | null>(null)
  let query = $state('')
  /** a model picked for a role others share its old model with: written once answered for which */
  let asking = $state.raw<{ role: string; model: ModelInfo; others: string[] } | null>(null)
  /** what a change left to say, by the role it was made on */
  let notes = $state.raw<Record<string, { text: string; bad?: boolean }>>({})
  let adding = $state(false)
  let newRole = $state('')
  let addButton = $state<HTMLButtonElement>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let reading = 0
  onDestroy(() => {
    reading++
    clearTimeout(timer)
  })

  const models = $derived(withLevels(catalog, shown))
  const held = $derived.by(() => {
    const by: Record<string, { model: ModelRow; auto: boolean }> = {}
    for (const model of shown) for (const r of model.roles ?? []) by[r.role] = { model, auto: !!r.auto }
    return by
  })
  const values = $derived<Record<string, unknown>>(roles?.profile ?? {})
  const project = $derived<Record<string, unknown>>(roles?.project ?? {})
  const names = $derived(roleNames(seen))

  /** What the role's model is for: a role for images is given another image model. */
  const kindOf = (role: string): string => (splitRole(values[role], models) ?? splitRole(project[role], models))?.model.kind ?? kinds[role] ?? CHAT

  const lines = $derived(
    names.map((role) => {
      const asked = asking?.role === role ? asking : null
      const text = roleText(values[role])
      const now = splitRole(values[role], models)
      const over = roleText(project[role])
      const auto = !text && (role === 'default' || !!held[role]?.auto)
      return {
        role,
        asked,
        text,
        now,
        auto,
        /** the model omp chose, for a role left to it */
        alone: auto ? held[role]?.model : undefined,
        // omp shows chat models only: of a role for another kind it says nothing.
        none: !text && !auto && !over && current && !held[role] && kindOf(role) === CHAT,
        /** the project's model, which wins in the folder */
        over: over && (splitRole(project[role], models)?.model.name ?? over),
        levels: now?.model.thinking ?? [],
      }
    }),
  )

  // The role's model comes first, where the choice starts; then those that hold a role, as in the composer's list, with the roles they hold.
  const list = $derived.by(() => {
    if (picking === null) return { rows: [], recent: 0 }
    const holds: Record<string, HeldRole[]> = {}
    for (const role of names) {
      const at = splitRole(values[role], models)?.model.selector
      if (at) (holds[at] ??= []).push({ role })
    }
    const kind = kindOf(picking)
    const now = splitRole(values[picking], models)?.model.selector
    const rows = findModels(
      models.filter((m) => m.kind === kind),
      query,
    ).map((m): ModelRow => ({ provider: m.provider, id: m.id, name: m.name, roles: holds[m.selector], current: m.selector === now }))
    const first = [...rows.filter((r) => r.current), ...rows.filter((r) => r.roles && !r.current)]
    return query.trim() ? { rows, recent: 0 } : { rows: [...first, ...rows.filter((r) => !r.roles)], recent: first.length }
  })

  const see = (more: string[]) => (seen = [...new Set([...seen, ...more])])

  async function loadRoles() {
    roles = await svc.ModelRoles(tabId, profile)
    see([...Object.keys(roles.profile ?? {}), ...Object.keys(roles.project ?? {})])
  }

  /** What omp shows needs its process: without a tab, the configured roles and the catalog's levels are all there is. */
  async function loadShown(tries = 1) {
    if (!tabId) return
    const mine = ++reading
    try {
      const r = (await call(tabId, 'get_model_picker', { query: '', limit: 1000 })) as { rows?: ModelRow[] } | null
      if (mine !== reading) return
      shown = r?.rows ?? []
    } catch {
      return // the tab may be starting or closing
    }
    see(Object.keys(held))
    // A role without a value that omp shows as set: it has not read the change yet.
    const behind = names.some((role) => !roleText(values[role]) && !roleText(project[role]) && held[role] && !held[role].auto)
    if (behind && tries > 1) reread(tries - 1)
    else current = true
  }

  function reread(tries: number) {
    clearTimeout(timer)
    timer = setTimeout(() => void loadShown(tries), REREAD_MS)
  }

  onMount(async () => {
    const [, m] = await Promise.all([
      loadRoles().catch((e) => (error = errorText(e))),
      svc.Models(profile).catch((e) => {
        error = errorText(e)
        return null
      }),
      within(loadShown(), SHOWN_WAIT_MS),
    ])
    catalog = m ?? []
    loading = false
  })

  const listed = (names: string[]) => new Intl.ListFormat(i18n.locale).format(names)

  /** Writes the values of some roles, for a change made on role; false when omp refuses, and what it says shows there. */
  async function save(role: string, next: Record<string, string>, note = ''): Promise<boolean> {
    busy = true
    try {
      await svc.SetModelRoles('', profile, next)
      // What omp shows now, or is being asked, is from before the change.
      reading++
      current = false
      await loadRoles()
      notes = note ? { [role]: { text: note } } : {}
      reread(REREAD_TRIES)
      return true
    } catch (e) {
      notes = { [role]: { text: errorText(e), bad: true } }
      return false
    } finally {
      busy = false
    }
  }

  function pick(role: string, row: ModelRow) {
    picking = null
    asking = null
    const model = models.find((m) => m.selector === selectorOf(row))
    if (!model || splitRole(values[role], models)?.model.selector === model.selector) return
    const others = sharing(values, role, models)
    if (others.length) asking = { role, model, others }
    else void change(role, [role], model)
  }

  async function change(role: string, all: string[], model: ModelInfo) {
    const { values: next, lost } = switchRoles(values, all, model, models)
    const note = lost.length ? t('roles.lost', { model: model.name, roles: listed(lost.map((l) => `${l.role} (${l.level})`)) }) : ''
    if (await save(role, next, note)) asking = null
  }

  function remove(role: string) {
    kinds = { ...kinds, [role]: kindOf(role) }
    void save(role, { [role]: '' })
  }

  function openList(role: string) {
    query = ''
    picking = picking === role ? null : role
  }

  const nameProblem = $derived(!newRole.trim() ? '' : !isRoleName(newRole.trim()) ? t('roles.nameBad') : names.includes(newRole.trim()) ? t('roles.nameTaken') : '')

  /** The new role gets its line and its list of models: it exists for omp once it has one. */
  function addRole(e: SubmitEvent) {
    e.preventDefault()
    const name = newRole.trim()
    if (!name || nameProblem) return
    see([name])
    stopAdding()
    openList(name)
  }

  function stopAdding() {
    adding = false
    newRole = ''
  }

  /** Back to the button that opened the form, which is on the page again. */
  function cancelAdding() {
    stopAdding()
    void tick().then(() => addButton?.focus())
  }

  /** The whole line, not the list alone: the role's name says whose model is being chosen. */
  function reveal(el: HTMLElement) {
    el.closest('[data-role]')?.scrollIntoView?.({ block: 'nearest' })
  }
</script>

<p class="faint intro">{t('roles.intro')}</p>
{#if error}<p class="problem" role="alert">{error}</p>{/if}
{#if loading}
  <p class="faint" role="status">{t('roles.loading')}</p>
{:else if roles}
  {#if roles.preset}<p class="small warn preset" role="note">{t('roles.preset', { name: roles.preset })}</p>{/if}
  {#each lines as l (l.role)}
    {const off = $derived(busy || (asking !== null && !l.asked))}
    <div class="role" data-role={l.role}>
      <div class="head">
        <span class="name">{l.role}</span>
        {#if l.role === 'default'}<span class="faint small">{t('roles.default')}</span>{/if}
        {#if l.text && !l.asked}
          <span class="acts faint small">
            {#if !l.now && onSection}<button class="link" onclick={() => onSection('omp')}>{t('roles.editInOmp')}</button>{/if}
            <button class="link" disabled={off} onclick={() => remove(l.role)}>{t('roles.remove')}</button>
          </span>
        {/if}
      </div>
      {#if l.text && !l.now && !l.asked}
        <!-- Not one model of the catalog: a list to fall back on, another role, a model that is gone. It is edited as text. -->
        <div class="raw mono small">{l.text}</div>
      {:else}
        <div class="controls">
          <button class="model" disabled={off} aria-label={t('roles.model', { role: l.role })} aria-expanded={picking === l.role} onclick={() => openList(l.role)}>
            <span class="which">
              {#if l.asked}
                <span>{l.asked.model.name}</span>
                <span class="faint mono small">{l.asked.model.selector}</span>
              {:else if l.now}
                <span>{l.now.model.name}</span>
                <span class="faint mono small">{l.now.model.selector}</span>
              {:else}
                <span class="faint">{t(l.auto ? 'roles.auto' : l.none ? 'roles.none' : 'roles.unset')}</span>
                {#if l.alone}<span class="faint mono small">{selectorOf(l.alone)}</span>{/if}
              {/if}
            </span>
            <span class="faint"><Caret to={picking === l.role ? 'up' : 'down'} /></span>
          </button>
          {#if l.now && !l.asked}
            {const now = $derived(l.now)}
            <select class="select" aria-label={t('roles.level', { role: l.role })} disabled={off || !l.levels.length} value={now.level} onchange={(e) => void save(l.role, { [l.role]: joinRole(now.model.selector, e.currentTarget.value) })}>
              <option value="">{t('roles.modelDefault')}</option>
              {#each l.levels as level (level)}<option value={level}>{level}</option>{/each}
            </select>
          {/if}
        </div>
      {/if}
      {#if picking === l.role}
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
        <div class="backdrop" onclick={() => (picking = null)}></div>
        <div class="picker" {@attach layer(() => (picking = null))} {@attach reveal}>
          <ModelList rows={list.rows} bind:query recent={list.recent} placeholder={t('roles.search')} onPick={(row) => pick(l.role, row)} />
        </div>
      {/if}
      {#if l.asked}
        {const a = $derived(l.asked)}
        <div class="ask" role="group" aria-label={t('roles.model', { role: l.role })}>
          <span>{t('roles.alsoIn', { roles: listed(a.others) })}</span>
          <button class="btn" disabled={busy} onclick={() => void change(a.role, [a.role, ...a.others], a.model)}>{t('roles.all')}</button>
          <button class="btn" disabled={busy} onclick={() => void change(a.role, [a.role], a.model)}>{t('roles.only')}</button>
        </div>
      {/if}
      {#if l.over}<div class="small warn">{t('roles.project', { model: l.over })}</div>{/if}
      {#if l.none && picking !== l.role}<div class="small warn">{t('roles.noneHint', { role: l.role })}</div>{/if}
      {#if notes[l.role]}<div class={['small', { problem: notes[l.role].bad }]} role={notes[l.role].bad ? 'alert' : 'status'}>{notes[l.role].text}</div>{/if}
    </div>
  {/each}
  {#if adding}
    <form class="add" onsubmit={addRole}>
      <input class="select" bind:value={newRole} placeholder={t('roles.addName')} aria-label={t('roles.addName')} autocomplete="off" spellcheck="false" {@attach layer(cancelAdding)} {@attach focusOnMount} />
      <button class="btn" type="submit" disabled={!newRole.trim() || !!nameProblem}>{t('roles.addPick')}</button>
      <button class="btn" type="button" onclick={cancelAdding}>{t('roles.addCancel')}</button>
      <div class={['hint small', { problem: !!nameProblem, faint: !nameProblem }]}>{nameProblem || t('roles.addHint')}</div>
    </form>
  {:else}
    <button class="btn new" bind:this={addButton} disabled={busy || asking !== null} onclick={() => (adding = true)}>{t('roles.add')}</button>
  {/if}
  {#if !tabId}<p class="faint small">{t('roles.noTab')}</p>{/if}
{/if}

<style>
  .intro {
    margin: 0 0 6px;
    font-size: var(--fs-sm);
    line-height: 1.45;
  }
  .role {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 12px 0;
    border-bottom: 1px solid var(--border-soft);
  }
  .role:last-of-type {
    border-bottom: none;
  }
  .head {
    display: flex;
    align-items: baseline;
    gap: 8px;
  }
  .name {
    min-width: 0;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .acts {
    display: flex;
    flex: none;
    gap: 12px;
    margin-left: auto;
  }
  .link:hover:not(:disabled) {
    color: var(--text);
  }
  .small {
    font-size: var(--fs-xs);
  }
  /* The model takes what the level leaves; both have the same height, and the list opens under them, from edge to edge. */
  .controls {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 160px;
    gap: 8px;
  }
  .model {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
    padding: 4px 8px;
    text-align: left;
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    background: var(--field-bg);
    color: var(--field-fg);
  }
  .model:hover:not(:disabled) {
    background: var(--hover-bg);
  }
  .model:disabled {
    background: var(--disabled-bg);
    color: var(--disabled-fg);
    cursor: default;
  }
  .model:disabled .faint {
    color: inherit;
  }
  .raw {
    overflow-wrap: anywhere;
  }
  .which {
    display: flex;
    flex-direction: column;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .select {
    width: 100%;
    background: var(--field-bg);
    color: var(--field-fg);
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    font: inherit;
    font-size: var(--fs-sm);
    padding: 4px 8px;
  }
  .select:disabled {
    background: var(--disabled-bg);
    color: var(--disabled-fg);
  }
  .ask {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 8px;
    padding: 6px 0 2px;
  }
  .add {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 8px;
    margin-top: 12px;
  }
  .add .select {
    flex: 1;
    width: auto;
  }
  .hint {
    width: 100%;
  }
  .new {
    margin-top: 12px;
  }
  .warn {
    color: var(--warn);
  }
  .preset {
    margin: 6px 0;
    overflow-wrap: anywhere;
  }
  .problem {
    margin: 0;
    color: var(--err);
    white-space: pre-wrap;
  }
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 40;
  }
  /* In the row, not over it: the dialog's scroll would cut a floating one. */
  .picker {
    position: relative;
    z-index: 41;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--bg-elev2);
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.4);
    overflow: hidden;
    --model-list-height: 230px;
  }
</style>
