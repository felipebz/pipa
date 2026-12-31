<script lang="ts">
  // The model of each kind of subagent, in the tab's profile: the one set here
  // or the one of its definition. Which kinds there are only an omp says, and
  // it takes seconds to start: they are asked for as the section opens.
  import { onMount } from 'svelte'
  import { errorText, svc } from '../../lib/bridge'
  import { t } from '../../lib/i18n.svelte'
  import { findModels, followed, joinRole, roleText, selectorOf, splitRole, switchRoles, type ModelRow, type RoleChoice } from '../../lib/modelRoles'
  import type { AgentKind, AgentModels, ModelInfo } from '../../../bindings/github.com/felipebz/pipa/internal/agent'
  import ModelChoice from './ModelChoice.svelte'

  let {
    profile,
    tabId,
    models,
    roles,
    preset,
    onSection,
  }: {
    profile: string
    tabId: string
    models: ModelInfo[]
    roles: RoleChoice[]
    /** a model preset is on */
    preset: boolean
    onSection?: (id: string) => void
  } = $props()

  let kinds = $state.raw<AgentKind[]>([])
  let set = $state.raw<AgentModels | null>(null)
  let loading = $state(true)
  let errors = $state.raw<string[]>([])
  /** the kinds are known: a configured agent that is not one of them is told */
  let listed = $state(false)
  let busy = $state(false)
  /** the agent whose list of models is open */
  let picking = $state<string | null>(null)
  let query = $state('')
  /** what the last change left to say, at its agent */
  let note = $state.raw<{ agent: string; text: string; bad?: boolean } | null>(null)

  const values = $derived<Record<string, unknown>>(set?.profile ?? {})
  const project = $derived<Record<string, unknown>>(set?.project ?? {})

  /** A value as it shows: a role with its model, one model of the list, or its text. */
  function read(value: unknown) {
    const role = followed(value)
    if (role) return { role, model: roles.find((r) => r.role === role.role)?.model }
    return { one: splitRole(value, models), text: roleText(value) }
  }
  function named(value: unknown): string {
    const v = read(value)
    return v.role ? t('agentModels.role', { role: joinRole(v.role.role, v.role.level) }) : (v.one?.model.name ?? v.text)
  }

  const lines = $derived.by(() => {
    const known = new Set(kinds.map((k) => k.name))
    const more = [...new Set([...Object.keys(values), ...Object.keys(project)])].filter((n) => !known.has(n) && (roleText(values[n]) || roleText(project[n]))).sort()
    return [...kinds, ...more.map((name): Partial<AgentKind> & { name: string } => ({ name }))].map((k) => {
      const own = values[k.name]
      const text = roleText(own)
      const value = text ? own : k.model?.length === 1 ? k.model[0] : k.model
      const now = read(value)
      // An agent defined to follow the default role runs on the conversation's model, whatever that role has.
      if (!text && now.role?.role === 'default') now.model = undefined
      return { ...k, own, text, now, unlisted: listed && !known.has(k.name), over: roleText(project[k.name]) && named(project[k.name]) }
    })
  })

  // What is in use comes first, then the roles, then the models.
  const list = $derived.by(() => {
    const now = picking === null ? undefined : lines.find((l) => l.name === picking)?.now
    if (!now) return { rows: [], recent: 0 }
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    const ofRoles = roles
      .filter((r) => words.every((w) => `@${r.role} ${r.model?.name ?? ''} ${r.model?.selector ?? ''}`.toLowerCase().includes(w)))
      .map(({ role, model }): ModelRow => {
        const [provider = '', ...id] = model?.selector.split('/') ?? []
        return { provider, id: id.join('/'), role, current: now.role?.role === role }
      })
    const ofModels = findModels(
      models.filter((m) => m.kind === 'chat'),
      query,
    ).map((m): ModelRow => ({ provider: m.provider, id: m.id, name: m.name, current: now.one?.model.selector === m.selector }))
    const top = [...ofModels.filter((r) => r.current), ...ofRoles.filter((r) => r.current), ...ofRoles.filter((r) => !r.current)]
    return { rows: [...top, ...ofModels.filter((r) => !r.current)], recent: query.trim() ? 0 : top.length }
  })

  const load = async () => (set = await svc.AgentModels(tabId, profile))
  const failed = (e: unknown) => (errors = [...new Set([...errors, errorText(e)])])

  onMount(async () => {
    await Promise.all([
      load().catch(failed),
      svc
        .ListAgents(tabId, profile)
        .then((l) => {
          kinds = l ?? []
          listed = true
        })
        .catch(failed),
    ])
    loading = false
  })

  async function save(agent: string, value: string, lost = '') {
    busy = true
    try {
      await svc.SetAgentModels('', profile, { [agent]: value })
      const fixed = preset && value && !followed(value) ? t('agentModels.fixed') : ''
      note = { agent, text: [lost, fixed].filter(Boolean).join(' ') }
      await load()
    } catch (e) {
      note = { agent, text: errorText(e), bad: true }
    } finally {
      busy = false
    }
  }

  function pick(agent: string, row: ModelRow) {
    picking = null
    if (row.role) {
      if (followed(values[agent])?.role !== row.role) void save(agent, `@${row.role}`)
      return
    }
    const model = models.find((m) => m.selector === selectorOf(row))
    if (!model || splitRole(values[agent], models)?.model.selector === model.selector) return
    const { values: next, lost } = switchRoles(values, [agent], model, models)
    void save(agent, next[agent], lost.length ? t('agentModels.lost', { model: model.name, level: lost[0].level }) : '')
  }

  function toggle(agent: string) {
    query = ''
    picking = picking === agent ? null : agent
  }
</script>

<section aria-labelledby="agent-models">
  <h3 id="agent-models">{t('agentModels.title')}</h3>
  <p class="faint intro">{t('agentModels.intro')}</p>
  {#each errors as error (error)}<p class="problem" role="alert">{error}</p>{/each}
  {#if loading}
    <p class="faint" role="status">{t('agentModels.loading')}</p>
  {:else if set}
    {#each lines as l (l.name)}
      {const raw = $derived(!!l.text && !l.now.role && !l.now.one)}
      <div class="agent" data-agent={l.name} data-line>
        <div class="head">
          <span class="name">{l.name}</span>
          {#if l.unlisted}<span class="faint small">{t(tabId ? 'agentModels.notHere' : 'agentModels.notInProfile')}</span>{/if}
          {#if l.text}
            <span class="acts faint small">
              {#if raw && onSection}<button class="link" onclick={() => onSection('omp')}>{t('roles.editInOmp')}</button>{/if}
              <button class="link" disabled={busy} title={t('agentModels.removeHint')} onclick={() => void save(l.name, '')}>{t('agentModels.remove')}</button>
            </span>
          {/if}
        </div>
        {#if l.description}<div class="about faint small" title={l.description}>{l.description}</div>{/if}
        {#if raw}
          <!-- Not one model of the catalog nor a role: a list, a pattern, a model that is gone. It is edited as text. -->
          <div class="mono small raw">{l.text}</div>
        {:else}
          {const one = $derived(l.text ? l.now.one : null)}
          <ModelChoice
            label={t('roles.model', { role: l.name })}
            levelLabel={t('roles.level', { role: l.name })}
            levelDefault={t('agentModels.level')}
            model={one?.model}
            level={one?.level}
            levels={one ? (one.model.thinking ?? []) : undefined}
            disabled={busy}
            open={picking === l.name}
            bind:query
            rows={list.rows}
            recent={list.recent}
            placeholder={t('agentModels.search')}
            onToggle={() => toggle(l.name)}
            onPick={(row) => pick(l.name, row)}
            onLevel={(level) => one && void save(l.name, joinRole(one.model.selector, level))}
          >
            {#snippet other()}
              <!-- Faint while it is the definition's, not a choice made here. -->
              {#if l.now.role}
                <span class={{ faint: !l.text }}>{t('agentModels.role', { role: joinRole(l.now.role.role, l.now.role.level) })}</span>
                {#if l.now.model}<span class="faint mono small">{l.now.model.selector}</span>{/if}
              {:else if l.now.one}
                <span class="faint">{l.now.one.model.name}</span>
                <span class="faint mono small">{joinRole(l.now.one.model.selector, l.now.one.level)}</span>
              {:else}
                <span class={['faint', { mono: l.now.text }]}>{l.now.text || t(l.unlisted || !listed ? 'roles.unset' : 'agentModels.none')}</span>
              {/if}
            {/snippet}
          </ModelChoice>
        {/if}
        {#if l.over}<div class="small warn">{t('roles.project', { model: l.over })}</div>{/if}
        {#if note?.agent === l.name && note.text}<div class={['small', { problem: note.bad }]} role={note.bad ? 'alert' : 'status'}>{note.text}</div>{/if}
      </div>
    {/each}
  {/if}
</section>

<style>
  h3 {
    margin: 28px 0 6px;
    font-size: var(--fs-md);
    font-weight: 600;
  }
  .intro {
    margin: 0 0 6px;
    font-size: var(--fs-sm);
    line-height: 1.45;
  }
  .agent {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 12px 0;
    border-bottom: 1px solid var(--border-soft);
  }
  .agent:last-of-type {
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
  .about {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
    overflow-wrap: anywhere;
    line-height: 1.45;
  }
  .raw {
    overflow-wrap: anywhere;
  }
  .warn {
    color: var(--warn);
  }
  .problem {
    margin: 0;
    color: var(--err);
    white-space: pre-wrap;
  }
</style>
