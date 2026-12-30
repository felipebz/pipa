<script lang="ts">
  import { onDestroy, onMount } from 'svelte'
  import type { TabState } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import { call, errorText, svc } from '../lib/bridge'
  import { openSettings } from '../lib/settings.svelte'
  import { layer } from '../lib/layers'
  import { focusComposer } from '../lib/focus'
  import { lacksModel } from '../lib/advisor'
  import { statusLabel } from '../lib/advisor.svelte'
  import { money } from '../lib/format'
  import { roleText, rowModels, selectorOf, startModel, switchRoles, type ModelRow } from '../lib/modelRoles'
  import type { ModelRoles } from '../../bindings/github.com/felipebz/pipa/internal/agent'
  import ModelList from './ModelList.svelte'

  /** omp reads its config by watching the file: the list is asked for this often, this many times, until it has the change. */
  const LABEL_POLL_MS = 300
  const LABEL_POLL_TRIES = 20

  let { tab, onClose }: { tab: TabState; onClose: () => void } = $props()

  let query = $state('')
  /** whose model a pick sets: the conversation's, or the advisor's (the role omp has no command for) */
  let target = $state<'chat' | 'advisor'>('chat')
  const advisor = $derived(tab.advisor.overview)

  // What the advisors have cost, read once as the picker opens.
  onMount(() => void tab.advisor.loadCost())
  let rows = $state.raw<ModelRow[]>([])
  /** the rows without a search: the models that hold a role are among them */
  let home = $state.raw<ModelRow[]>([])
  let recent = $state(0)
  let error = $state('')
  let loading = $state(true)
  let seq = 0
  let gone = false
  onDestroy(() => (gone = true))

  const page = (q: string) => call(tab.id, 'get_model_picker', { query: q, limit: 80 }) as Promise<{ rows?: ModelRow[]; recent?: number } | null>

  async function load(q: string) {
    const mine = ++seq
    loading = true
    try {
      const r = await page(q)
      if (mine !== seq) return
      rows = r?.rows ?? []
      if (!q) home = rows
      recent = q ? 0 : (r?.recent ?? 0)
      error = ''
    } catch (e) {
      if (mine === seq) error = errorText(e)
    } finally {
      if (mine === seq) loading = false
    }
  }

  $effect(() => {
    void load(query)
  })

  /** Whose model a pick sets changes: the list starts over, its search empty and focused, with no row of the last search left to pick. */
  function aim(to: typeof target) {
    target = to
    if (!query) return
    query = ''
    rows = home
    recent = 0
  }

  /** A model is chosen: the picker closes and the composer is next. */
  function chosen() {
    onClose()
    focusComposer()
  }

  async function pick(row: ModelRow) {
    if (target === 'advisor') {
      // Kept open on a refusal (omp's answer is a toast), to pick another.
      if (await tab.advisor.chooseModel(selectorOf(row))) chosen()
      return
    }
    const params: Record<string, any> = { provider: row.provider, modelId: row.id }
    if (row.role) params.role = row.role
    if (row.thinkingLevel) params.thinkingLevel = row.thinkingLevel
    await tab.command('set_model', params)
    chosen()
  }

  // A pick changes this conversation alone. When its model is not the one new
  // conversations start with, a line says which that is and offers to change it.
  let roles = $state.raw<ModelRoles | null>(null)
  let saving = $state(false)
  let rolesSeq = 0
  async function loadRoles() {
    const mine = ++rolesSeq
    try {
      const r = await svc.ModelRoles(tab.id, tab.profile)
      if (mine === rolesSeq) roles = r
    } catch {
      /* no line: nothing else here depends on it */
    }
  }
  // As it opens, and as omp's configuration changes.
  $effect(() => {
    void tab.configSeq
    void loadRoles()
  })

  async function pickPreset(name: string | null) {
    // Closed meanwhile, the focus is where the user took it.
    if ((await tab.switchPreset(name)) && !gone) chosen()
  }
  const here = $derived(tab.state?.model as { provider: string; id: string; name?: string } | undefined)
  // Not before the rows are there, which have the names.
  const start = $derived.by(() => {
    if (!here || !roles || roles.preset || !home.length) return null
    const s = startModel(roles, home)
    return s.selector !== selectorOf(here) ? s : null
  })

  /** Writes the conversation's model as the profile's default, which keeps its own reasoning level. */
  async function useAsDefault() {
    if (!here || !roles) return
    saving = true
    try {
      const selector = selectorOf(here)
      // The list has its first rows only: a model past them is searched for.
      let models = rowModels(home)
      if (!models.some((m) => m.selector === selector)) {
        const found = await page(selector)
        models = [...models, ...rowModels(found?.rows ?? [])]
      }
      const model = models.find((m) => m.selector === selector) ?? { selector, name: here.name || here.id, thinking: null }
      const { values, lost } = switchRoles(roles.profile ?? {}, ['default'], model, models)
      await svc.SetModelRoles(tab.id, tab.profile, values)
      rolesSeq++ // a read from before it has the old one
      roles = { ...roles, profile: { ...roles.profile, ...values } }
      void relabel(selector)
      tab.toast('info', t(lost.length ? 'models.defaultSetLost' : 'models.defaultSet', { model: model.name, level: lost[0]?.level ?? '' }))
    } catch (e) {
      tab.toast('error', errorText(e))
    } finally {
      saving = false
    }
  }

  /**
   * The roles the rows hold, as omp shows them once it has read the new default.
   * Only the labels change: the rows stay as they are listed. Without a search the
   * models that hold a role come first, so one that is not there holds none.
   */
  async function relabel(selector: string) {
    for (let i = 0; i < LABEL_POLL_TRIES && !gone; i++) {
      const fresh = (await page('').catch(() => null))?.rows ?? []
      if (gone) return
      const held = new Map(fresh.map((r) => [selectorOf(r), r.roles]))
      if (held.get(selector)?.some((r) => r.role === 'default')) {
        home = fresh
        rows = rows.map((r) => (r.role ? r : { ...r, roles: held.get(selectorOf(r)) }))
        // Asked for before omp had it, or a list of the roles themselves: read again.
        if (loading || query.startsWith('@')) void load(query)
        return
      }
      await new Promise((r) => setTimeout(r, LABEL_POLL_MS))
    }
  }

  /** The advisor's model as the folder's project sets it, over the profile's. */
  const advisorHere = $derived(roleText(roles?.project?.advisor))
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={onClose}></div>
<div class="picker" role="dialog" aria-label={t('composer.modelHint')} tabindex="-1" {@attach layer(() => onClose())}>
  {#if target === 'advisor'}
    <div class="pick-head">
      <button class="link" onclick={() => aim('chat')}>‹ {t('advisor.pickBack')}</button>
      <span class="nm">{t('advisor.pickTitle')}</span>
    </div>
    <div class="pick-scope faint">{advisorHere ? t('advisor.pickProject', { model: advisorHere }) : t('advisor.pickScope')}</div>
  {/if}
  {#if target === 'chat' && tab.presets.names.length}
    {const hint = $derived(t(roles?.storage === 'session' ? 'presets.hintSession' : 'presets.hint'))}
    {const waits = $derived(tab.switchingPreset || tab.blocked)}
    <div class="presets" role="group" aria-label={t('presets.title')}>
      <span class="faint">{t('presets.title')}</span>
      {#each tab.presets.names as name (name)}
        {const on = $derived(tab.presets.active === name)}
        <button class={['preset', { on }]} aria-pressed={on} aria-disabled={waits} title={hint} onclick={() => void pickPreset(name)}>{name}</button>
      {/each}
      {#if tab.presets.active !== null}<button class="preset none" aria-disabled={waits} title={hint} onclick={() => void pickPreset(null)}>{t('presets.none')}</button>{/if}
    </div>
  {/if}
  {#key target}
    <ModelList {rows} bind:query {recent} {loading} {error} placeholder={target === 'advisor' ? t('advisor.pickSearch') : t('models.search')} mark={target === 'chat'} onPick={(row) => void pick(row)}>
      {#snippet noModels()}
        <!-- No model at all: no provider is logged in. -->
        <div class="faint">{t('models.noProvider')}</div>
        <button
          class="btn primary login"
          onclick={() => {
            onClose()
            openSettings('accounts')
          }}>{t('models.logIn')}</button
        >
      {/snippet}
    </ModelList>
  {/key}
  {#if target === 'chat' && (tab.fast.supported || tab.fast.enabled)}
    <!-- Fast is omp's: shown where the model allows it, or while on, so it can be turned off. -->
    <label class="band fast">
      <span class="txt">
        <span class="nm">⚡ {t('models.fast')}</span>
        <span class="faint small">{t('models.fastHint')}</span>
      </span>
      <input type="checkbox" role="switch" checked={tab.fast.enabled} onchange={(e) => void tab.setFastMode((e.currentTarget as HTMLInputElement).checked)} />
    </label>
  {/if}
  {#if target === 'chat' && (tab.slow.supported || tab.slow.enabled)}
    <!-- Slow is omp's too: a flex tier (this session) or a low priority on a subscription (every session). -->
    <label class="band slow">
      <span class="txt">
        <span class="nm">{t('models.slow')}</span>
        <span class="faint small">{t(tab.slow.scope === 'global' ? 'models.slowHintLowPriority' : 'models.slowHintFlex')}{tab.slow.scope === 'global' ? ` ${t('models.slowGlobal')}` : ''}</span>
      </span>
      <input type="checkbox" role="switch" checked={tab.slow.enabled} onchange={(e) => void tab.setSlowMode((e.currentTarget as HTMLInputElement).checked)} />
    </label>
  {/if}
  {#if target === 'chat' && advisor.supported}
    <!-- The advisor is omp's too: on or off by /advisor, then each advisor with its model and how it stands. -->
    <div class="advisor">
      <label class="band">
        <span class="txt">
          <span class="nm">{t('advisor.title')}</span>
          <span class="faint small">{t('advisor.hint')}</span>
        </span>
        <input
          type="checkbox"
          role="switch"
          checked={advisor.enabled}
          disabled={!tab.advisor.available}
          aria-disabled={tab.advisor.busy}
          onclick={(e) => tab.advisor.busy && e.preventDefault()}
          onchange={async (e) => {
            const box = e.currentTarget as HTMLInputElement
            await tab.advisor.setEnabled(box.checked)
            box.checked = tab.advisor.overview.enabled
          }}
        />
      </label>
      {#if advisor.enabled}
        <div class="roster">
          {#each advisor.advisors as a (a.name)}
            <div class="adv-line">
              <span class="dot {a.status}" aria-hidden="true">●</span>
              <span class="nm">{a.name}</span>
              {#if a.model}<span class="faint mono small">{a.model}</span>{/if}
              <span class="st {a.status}">{statusLabel(a.status)}</span>
            </div>
          {/each}
          {#if lacksModel(advisor)}
            <div class="adv-line nomodel">
              <span class="warn">{t('advisor.noModel')}</span>
              <button class="btn" disabled={tab.advisor.busy} onclick={() => aim('advisor')}>{t('advisor.chooseModel')}</button>
            </div>
          {/if}
          {#if tab.advisor.cost != null}<div class="faint small">{t('advisor.cost', { cost: money(tab.advisor.cost) })}</div>{/if}
        </div>
      {/if}
    </div>
  {/if}
  {#if target === 'chat' && roles?.preset}
    <!-- Its roles are used over the profile's and the project's: writing a default there would change nothing. -->
    <div class="start faint"><span>{t('models.startPreset', { name: roles.preset })}</span></div>
  {:else if target === 'chat' && start}
    <div class="start faint">
      <span>{t(start.project ? 'models.startProject' : start.auto ? 'models.startAuto' : 'models.start', { model: start.name })}</span>
      {#if !start.project}
        <button class="btn" disabled={saving} onclick={() => void useAsDefault()}>{t('models.useAsDefault', { model: here?.name || here?.id || '' })}</button>
      {/if}
    </div>
  {/if}
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 40;
  }
  .picker {
    position: absolute;
    bottom: calc(100% + 8px);
    left: 0;
    width: 520px;
    max-width: calc(100vw - 40px);
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.5);
    z-index: 41;
    overflow: hidden;
  }
  /* A setting, not a model: its own band under the list, a switch at its end. */
  .band {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 14px;
    border-top: 1px solid var(--border);
    background: var(--bg-elev);
    cursor: pointer;
  }
  .band:hover {
    background: var(--bg-hover);
  }
  .band .txt {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1;
    min-width: 0;
  }
  .band .small {
    font-size: var(--fs-xs);
  }
  .band input {
    appearance: none;
    flex: none;
    position: relative;
    width: 30px;
    height: 17px;
    margin: 0;
    border-radius: 999px;
    background: var(--border);
    cursor: pointer;
    transition: background 0.15s;
  }
  .band input::after {
    content: '';
    position: absolute;
    top: 2px;
    left: 2px;
    width: 13px;
    height: 13px;
    border-radius: 50%;
    background: var(--text-dim);
    transition: transform 0.15s;
  }
  .band input:checked {
    background: var(--accent);
  }
  .band input:checked::after {
    transform: translateX(13px);
    background: var(--accent-ink, #fff);
  }
  .band input:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
  .band input:disabled,
  .band input[aria-disabled='true'] {
    opacity: 0.5;
    cursor: default;
  }
  /* Each advisor under its switch: a dot the colour of how it stands, its model, and its status. */
  .roster {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 0 14px 10px;
    background: var(--bg-elev);
    font-size: var(--fs-sm);
  }
  .adv-line {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 2px 8px;
  }
  .adv-line .dot {
    font-size: calc(8px * var(--ui-scale));
    color: var(--text-faint);
  }
  .adv-line .dot.running {
    color: var(--ok, #4ade80);
  }
  .adv-line .dot.error,
  .adv-line .dot.quota_exhausted,
  .adv-line .dot.no_model {
    color: var(--warn);
  }
  .adv-line .st {
    margin-left: auto;
    font-size: var(--fs-xs);
    color: var(--text-dim);
  }
  .adv-line .st.error,
  .adv-line .st.quota_exhausted,
  .adv-line .st.no_model {
    color: var(--warn);
  }
  .nomodel {
    align-items: center;
    justify-content: space-between;
  }
  /* As many lines as the names take, up to a few: the picker grows up from the composer. */
  .presets {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    max-height: calc(130px * var(--ui-scale));
    padding: 8px 12px;
    overflow-y: auto;
    border-bottom: 1px solid var(--border);
    font-size: var(--fs-xs);
  }
  .presets .faint {
    margin-right: 2px;
  }
  .preset {
    max-width: 100%;
    padding: 2px 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    color: var(--text-dim);
    overflow-wrap: anywhere;
    text-align: left;
  }
  .preset:hover {
    background: var(--hover-bg);
    color: var(--hover-fg);
  }
  .preset.on {
    border-color: var(--accent);
    background: var(--sel-bg);
    color: var(--text);
  }
  .preset[aria-disabled='true'] {
    opacity: 0.5;
    cursor: default;
  }
  .pick-head {
    display: flex;
    align-items: baseline;
    gap: 10px;
    padding: 8px 12px 0;
    font-size: var(--fs-sm);
  }
  .pick-head .link {
    color: var(--text-dim);
  }
  .pick-scope {
    padding: 4px 12px 0;
    font-size: var(--fs-xs);
    overflow-wrap: anywhere;
  }
  .warn {
    font-size: var(--fs-xs);
    color: var(--warn);
  }
  .start {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 8px 14px;
    border-top: 1px solid var(--border);
    font-size: var(--fs-xs);
  }
  .start .btn {
    flex: none;
    font-size: var(--fs-xs);
  }
  .login {
    margin-top: 8px;
  }
</style>
