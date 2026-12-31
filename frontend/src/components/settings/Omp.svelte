<script lang="ts">
  // omp's own settings, as omp lists them: no key, type or choice is known here.
  // Each key's control comes from its type; writing is `omp config set` (omp
  // refuses with its own words, shown at the key) and the list is read again.
  // A running omp follows what is written: the tabs are told (onConfigWritten).
  import { onMount } from 'svelte'
  import { svc, errorText } from '../../lib/bridge'
  import { t, tn } from '../../lib/i18n.svelte'
  import { editorOf, fieldText, groupConfig, isNumber, jsonArg, jsonProblem, keyName, shownValue, summarize } from '../../lib/ompConfig'
  import type { ConfigEntry } from '../../../bindings/github.com/felipebz/pipa/internal/agent'
  import type { SectionProps } from './sections'

  let { profile, tabId = '', onSection, onConfigWritten }: SectionProps = $props()

  type Scope = 'user' | 'project'
  let scope = $state<Scope>('user')
  let entries = $state<ConfigEntry[]>([])
  let loading = $state(true)
  /** the list could not be read */
  let error = $state('')
  let query = $state('')
  /** what is typed in a field and not yet written, by key */
  let drafts = $state<Record<string, string>>({})
  /** what is wrong with a key's last write, by key: omp's words or ours */
  let problems = $state<Record<string, string>>({})
  let busy = $state<string | null>(null)
  /** the keys whose box (a list or object) or password field is open */
  let editing = $state<Record<string, boolean>>({})
  let seq = 0

  // omp writes the user's layer only (`omp config set`): the project's is for reading.
  const editable = $derived(scope === 'user')
  const groups = $derived(groupConfig(entries, query))

  async function load() {
    const mine = ++seq
    loading = true
    try {
      const list = await svc.OmpConfig(tabId, profile, scope)
      if (mine !== seq) return
      entries = list?.entries ?? []
      error = ''
    } catch (e) {
      if (mine === seq) error = errorText(e)
    } finally {
      if (mine === seq) loading = false
    }
  }
  onMount(() => void load())

  function pick(next: Scope) {
    if (next === scope) return
    scope = next
    drafts = {}
    problems = {}
    editing = {}
    void load()
  }

  const clear = (rec: Record<string, string>, id: string) => {
    const { [id]: _, ...rest } = rec
    return rest
  }

  /** Writes a value the way omp parses it; its refusal shows at the key. */
  async function write(e: ConfigEntry, arg: string): Promise<boolean> {
    busy = e.id
    problems = clear(problems, e.id)
    try {
      await svc.SetOmpConfig(profile, e.id, arg)
      onConfigWritten?.()
      drafts = clear(drafts, e.id)
      editing = { ...editing, [e.id]: false }
      await load()
      return true
    } catch (err) {
      problems = { ...problems, [e.id]: errorText(err) }
      return false
    } finally {
      busy = null
    }
  }

  async function reset(e: ConfigEntry) {
    busy = e.id
    problems = clear(problems, e.id)
    try {
      await svc.ResetOmpConfig(profile, e.id)
      onConfigWritten?.()
      drafts = clear(drafts, e.id)
      await load()
    } catch (err) {
      problems = { ...problems, [e.id]: errorText(err) }
    } finally {
      busy = null
    }
  }

  /** the field's change: a number is checked here, a list or an object in its box by Save */
  function commit(e: ConfigEntry, text: string) {
    if (editorOf(e) === 'number' && !isNumber(text)) {
      problems = { ...problems, [e.id]: t('omp.notNumber') }
      return
    }
    void write(e, text)
  }

  function saveJson(e: ConfigEntry) {
    const text = drafts[e.id] ?? fieldText(shownValue(e))
    const bad = jsonProblem(text, e.type)
    if (bad) {
      problems = { ...problems, [e.id]: t(`omp.json.${bad}`) }
      return
    }
    void write(e, jsonArg(text))
  }

  /** a credential is never shown: its field starts empty */
  const draftOf = (e: ConfigEntry) => drafts[e.id] ?? (e.redacted ? '' : fieldText(shownValue(e)))
  const typing = (e: ConfigEntry, text: string) => (drafts = { ...drafts, [e.id]: text })

  function edit(e: ConfigEntry) {
    editing = { ...editing, [e.id]: true }
    problems = clear(problems, e.id)
  }
  function cancel(e: ConfigEntry) {
    editing = { ...editing, [e.id]: false }
    drafts = clear(drafts, e.id)
    problems = clear(problems, e.id)
  }
  /** a password is written as typed: omp parses it as the string it is */
  const savePassword = (e: ConfigEntry) => void write(e, drafts[e.id] ?? '')

  function summary(e: ConfigEntry): string {
    const v = summarize(shownValue(e))
    switch (v.kind) {
      case 'unset':
        return t('omp.sum.unset')
      case 'empty':
        return t('omp.sum.empty')
      case 'items':
        return tn('omp.sum.items', v.n)
      case 'keys':
        return tn('omp.sum.keys', v.n)
      default:
        return v.text
    }
  }
</script>

<div class="bar">
  <div class="scope" role="group" aria-label={t('omp.scope')}>
    <button class={['seg', { on: scope === 'user' }]} aria-pressed={scope === 'user'} onclick={() => pick('user')}>{t('omp.scope.user')}</button>
    <button class={['seg', { on: scope === 'project' }]} aria-pressed={scope === 'project'} disabled={!tabId} title={tabId ? '' : t('omp.noProject')} onclick={() => pick('project')}>{t('omp.scope.project')}</button>
  </div>
  <input class="field search" type="search" bind:value={query} placeholder={t('omp.search')} aria-label={t('omp.search')} autocomplete="off" spellcheck="false" />
</div>
{#if !editable}<p class="faint note">{t('omp.projectNote')}</p>{/if}

{#if error}
  <p class="problem" role="alert">{error}</p>
{:else if loading && entries.length === 0}
  <p class="faint" role="status">{t('omp.loading')}</p>
{:else}
  {#each groups as g (g.prefix)}
    <details class="group" open={g.prefix === '' || query.trim() !== ''}>
      <summary class="head">{g.prefix || t('omp.groupGeneral')}<span class="faint count">{g.entries.length}</span></summary>
      {#each g.entries as e (e.id)}
        {const kind = $derived(editorOf(e))}
        {const field = $derived(`omp-${e.id}`)}
        {const off = $derived(!editable || busy === e.id)}
        <div class="row">
          <label class="name mono" for={field} title={e.id}>{keyName(e.id, g.prefix)}</label>
          <div class="ctl">
            {#if e.redacted}
              {#if editing[e.id]}
                <input id={field} class="field mono" type="password" autocomplete="off" spellcheck="false" disabled={off} value={drafts[e.id] ?? ''} oninput={(ev) => typing(e, ev.currentTarget.value)} />
                <div class="btns">
                  <button class="btn" disabled={off} onclick={() => savePassword(e)}>{t('omp.save')}</button>
                  <button class="btn" onclick={() => cancel(e)}>{t('omp.cancel')}</button>
                </div>
              {:else}
                <div class="sum">
                  <span id={field}>{t('omp.credentialSet')}</span>
                  <button class="btn" disabled={off} onclick={() => edit(e)}>{t('omp.change')}</button>
                </div>
              {/if}
            {:else if kind === 'switch'}
              <input
                id={field}
                class="switch"
                type="checkbox"
                role="switch"
                checked={shownValue(e) === true}
                disabled={off}
                onchange={(ev) => {
                  const box = ev.currentTarget
                  // A write omp refuses leaves the switch where the key is.
                  void write(e, String(box.checked)).then((ok) => ok || (box.checked = shownValue(e) === true))
                }}
              />
            {:else if kind === 'select'}
              <select id={field} class="select mono" value={fieldText(shownValue(e))} disabled={off} onchange={(ev) => void write(e, ev.currentTarget.value)}>
                {#if !e.options?.includes(fieldText(shownValue(e)))}<option value={fieldText(shownValue(e))}>{fieldText(shownValue(e)) || '—'}</option>{/if}
                {#each e.options ?? [] as o (o)}<option value={o}>{o}</option>{/each}
              </select>
            {:else if kind === 'json'}
              <div class="sum">
                <span id={field} class="faint">{summary(e)}</span>
                {#if !editing[e.id]}<button class="btn" disabled={off} onclick={() => edit(e)}>{t('omp.edit')}</button>{/if}
              </div>
              <!-- The roles and the subagents' models have a screen of their own; the record stays here for what that one only shows. -->
              {#if (e.id === 'modelRoles' || e.id === 'task.agentModelOverrides') && onSection}<button class="link faint to-models" onclick={() => onSection('models')}>{t('omp.editInModels')}</button>{/if}
            {:else}
              <input
                id={field}
                class="field mono"
                type={kind === 'number' ? 'number' : 'text'}
                step={kind === 'number' ? 'any' : undefined}
                spellcheck="false"
                autocomplete="off"
                disabled={off}
                value={draftOf(e)}
                oninput={(ev) => typing(e, ev.currentTarget.value)}
                onchange={(ev) => commit(e, ev.currentTarget.value)}
              />
            {/if}
            {#if e.set}
              <div class="meta faint">
                <span>{t(scope === 'user' ? 'omp.setUser' : 'omp.setProject')}</span>
                {#if editable}<button class="link" disabled={busy === e.id} onclick={() => void reset(e)}>{t('omp.reset')}</button>{/if}
              </div>
            {/if}
          </div>
          {#if e.description}<div class="desc faint">{e.description}</div>{/if}
          {#if kind === 'json' && !e.redacted && editing[e.id]}
            <div class="box">
              <textarea
                id={`${field}-json`}
                class="field json mono"
                rows={Math.min(12, Math.max(3, draftOf(e).split('\n').length + 1))}
                spellcheck="false"
                aria-label={e.id}
                disabled={off}
                value={draftOf(e)}
                oninput={(ev) => typing(e, ev.currentTarget.value)}
              ></textarea>
              <div class="btns">
                <button class="btn" disabled={off} onclick={() => saveJson(e)}>{t('omp.save')}</button>
                <button class="btn" onclick={() => cancel(e)}>{t('omp.cancel')}</button>
              </div>
            </div>
          {/if}
          {#if problems[e.id]}<p class="problem" role="alert">{problems[e.id]}</p>{/if}
        </div>
      {/each}
    </details>
  {:else}
    <p class="faint">{t('omp.empty')}</p>
  {/each}
{/if}

<style>
  .bar {
    display: flex;
    gap: 10px;
    align-items: center;
    margin-bottom: 10px;
  }
  .scope {
    display: flex;
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    overflow: hidden;
  }
  .seg {
    background: var(--field-bg);
    color: var(--text-dim);
    border: 0;
    padding: 4px 12px;
    font: inherit;
    font-size: var(--fs-sm);
    cursor: pointer;
  }
  .seg.on {
    background: var(--sel-bg);
    color: var(--sel-fg);
  }
  .seg:disabled {
    background: var(--disabled-bg);
    color: var(--disabled-fg);
    cursor: default;
  }
  .search {
    flex: 1;
    min-width: 0;
  }
  .note {
    margin: 0 0 8px;
    font-size: var(--fs-sm);
  }
  /* A group's head reads as a section's: bold, with its count, and its own arrow where the browser's is hidden. */
  .head {
    display: flex;
    align-items: baseline;
    gap: 8px;
    list-style: none;
    cursor: pointer;
    padding: 10px 0 6px;
    border-bottom: 1px solid var(--border-soft);
    font-size: var(--fs-md);
    font-weight: 600;
  }
  .head::-webkit-details-marker {
    display: none;
  }
  .head::before {
    content: '';
    width: 0.55em;
    height: 0.55em;
    margin: 0 0.3em 0 0.15em;
    background: var(--text-dim);
    clip-path: polygon(10% 0, 95% 50%, 10% 100%);
  }
  .group[open] > .head::before {
    clip-path: polygon(0 15%, 100% 15%, 50% 100%);
  }
  .count {
    font-size: var(--fs-xs);
    font-weight: 400;
  }
  /* The same two columns in every row: the name takes what is left, the control a column of its own. */
  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 240px;
    align-items: start;
    column-gap: 16px;
    row-gap: 4px;
    padding: 10px 0;
    border-bottom: 1px solid var(--border-soft);
  }
  .name {
    font-size: var(--fs-sm);
    padding-top: 5px;
    overflow-wrap: anywhere;
  }
  .ctl {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 4px;
    min-width: 0;
  }
  .switch {
    align-self: flex-end;
    margin: 6px 0 0;
    accent-color: var(--sel-mark);
    width: 15px;
    height: 15px;
  }
  .field,
  .select {
    width: 100%;
    box-sizing: border-box;
    background: var(--field-bg);
    color: var(--field-fg);
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    font: inherit;
    font-size: var(--fs-sm);
    padding: 4px 8px;
  }
  .field:disabled,
  .select:disabled {
    background: var(--disabled-bg);
    color: var(--disabled-fg);
  }
  .sum {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: var(--fs-sm);
    padding-top: 2px;
  }
  .to-models {
    align-self: flex-end;
    font-size: var(--fs-xs);
    text-decoration: underline;
  }
  .btns {
    display: flex;
    gap: 6px;
    justify-content: flex-end;
  }
  .meta {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    font-size: var(--fs-xs);
  }
  .desc {
    grid-column: 1 / -1;
    font-size: var(--fs-xs);
    line-height: 1.45;
  }
  .box {
    grid-column: 1 / -1;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .json {
    resize: vertical;
  }
  .problem {
    grid-column: 1 / -1;
    margin: 0;
    font-size: var(--fs-sm);
    color: var(--err);
    white-space: pre-wrap;
  }
  p.problem {
    margin: 0 0 6px;
  }
</style>
