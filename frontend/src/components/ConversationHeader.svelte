<script lang="ts">
  // The conversation's header: its name, state and folder, and its actions. What
  // has no room goes to "⋯", first to last in headOrder; each action shows the
  // same as a chip and as a menu item.
  import { keyNames } from '../lib/mac'
  import type { Snippet } from 'svelte'
  import type { TabState } from '../lib/tab.svelte'
  import type { Room } from '../lib/room.svelte'
  import { errorText, svc } from '../lib/bridge'
  import { t, tn } from '../lib/i18n.svelte'
  import { motion } from '../lib/motion.svelte'
  import { shortPath } from '../lib/paths'
  import { prefs, setPrefs } from '../lib/prefs.svelte'
  import { limitText } from '../lib/usage'
  import { layer } from '../lib/layers'
  import { focusSideQuestion } from '../lib/focus'
  import { menuKeys } from '../lib/menuKeys'
  import { shed } from '../lib/fit'
  import StatusDot from './StatusDot.svelte'
  import ProfileBadge from './ProfileBadge.svelte'
  import Icon from './Icon.svelte'
  import ApprovalMenu from './ApprovalMenu.svelte'
  import DirsMenu from './DirsMenu.svelte'

  let {
    tab,
    room,
    home,
    multiProfile,
    sidebarButton,
    onOpenTree,
    onWorktree,
    onRemoveWorktree,
    onProfileChanged,
  }: {
    tab: TabState
    room: Room
    /** the home folder, shown as ~ */
    home: string
    multiProfile: boolean
    /** the sidebar's button, shown here while the sidebar is away */
    sidebarButton: Snippet<[boolean]>
    onOpenTree: () => void
    /** asks for the worktree the conversation moves to */
    onWorktree: () => void
    /** asks before the worktree the conversation is in goes */
    onRemoveWorktree: () => void
    /** the tab's profile's approval mode changed: its other tabs read it again */
    onProfileChanged: () => void
  } = $props()

  /**
   * What leaves the conversation's header for "⋯" when it has no room, first
   * to last. What says which work this is (its name, folder, state and
   * approval mode) never leaves; the panels with something in them go last.
   */
  type HeadItem = 'newSession' | 'tree' | 'pins' | 'btw' | 'changes' | 'subagents' | 'bell' | 'statuses'
  const changesCount = $derived(tab.changes.count)
  /** A tab on another machine has no changes panel: its repository is there. */
  const hasChanges = $derived(!tab.host)
  /** the panel of pinned messages has its button only while there are some */
  const pinned = $derived(tab.pins.length)
  const headOrder = $derived.by<HeadItem[]>(() => {
    const subs = tab.subagents.list.length
    const statuses = !!tab.usage.limit || Object.keys(tab.statuses).length > 0
    return [
      'newSession',
      'tree',
      'btw',
      ...(changesCount || !hasChanges ? [] : (['changes'] as const)),
      ...(subs ? [] : (['subagents'] as const)),
      'bell',
      ...(statuses ? (['statuses'] as const) : []),
      ...(pinned ? (['pins'] as const) : []),
      ...(changesCount && hasChanges ? (['changes'] as const) : []),
      ...(subs ? (['subagents'] as const) : []),
    ]
  })
  let headOutN = $state(0)
  const headOut = $derived(new Set(headOrder.slice(0, headOutN)))
  let headEl = $state<HTMLElement>()
  let titlesEl = $state<HTMLElement>()
  let headMore = $state(false)
  /** How much the header lacks: what goes past its edge, and what its name, state and folder are cut below their least. */
  const headExcess = () =>
    Math.max(0, (headEl?.scrollWidth ?? 0) - (headEl?.clientWidth ?? 0)) + Math.max(0, (titlesEl?.scrollWidth ?? 0) - (titlesEl?.clientWidth ?? 0))
  /** the folder's path, cut in its middle: the folder's own name always shows */
  const headPath = $derived.by(() => {
    const p = shortPath(tab.cwd, home)
    const cut = p.replace(/[\\/]+$/, '').search(/[^\\/]+$/)
    return cut > 0 ? { dir: p.slice(0, cut), name: p.slice(cut) } : { dir: '', name: p }
  })

  /** What runs behind an action, as a chip shows it (a pulse as it grows, by `key`) and as its menu item does. */
  type Count = { n: number | string; kind: 'count' | 'faint'; pulse: boolean; key?: unknown }
  /** An action that shows as a chip, or as an item of "⋯". */
  type Action = {
    label: string
    hint: string
    run: () => void
    /** its panel shows */
    on?: boolean
    /** its menu item names it apart from its count and key */
    counted?: boolean
    count?: Count | null
    kbd?: string
  }
  const panelOn = (p: 'pins' | 'btw' | 'changes' | 'subagents') => room.panelShown && tab.side === p
  const actions = $derived<Record<'newSession' | 'tree' | 'pins' | 'btw' | 'changes' | 'subagents', Action>>({
    newSession: { label: t('app.newSession'), hint: t('app.newSessionHint'), run: () => tab.newSession() },
    tree: { label: t('tree.open'), hint: t('tree.openHint'), run: onOpenTree },
    pins: {
      label: t('pins.title'),
      hint: t('pins.hint'),
      run: () => room.togglePanel('pins'),
      on: panelOn('pins'),
      counted: true,
      count: { n: pinned, kind: 'faint', pulse: false },
    },
    btw: {
      label: t('btw.chip'),
      hint: t('btw.hint'),
      run: () => (room.togglePanel('btw'), focusSideQuestion()),
      on: panelOn('btw'),
      counted: true,
      count: tab.btwRunning ? { n: '…', kind: 'count', pulse: false } : null,
      kbd: '/btw',
    },
    changes: {
      label: t('changes.title'),
      hint: t('changes.hint'),
      run: () => room.togglePanel('changes'),
      on: panelOn('changes'),
      counted: true,
      count: changesCount ? { n: changesCount, kind: 'faint', pulse: true, key: changesCount } : null,
    },
    subagents: {
      label: t('app.subagents'),
      hint: t('app.subagentsHint'),
      run: () => room.togglePanel('subagents'),
      on: panelOn('subagents'),
      counted: true,
      count: tab.subagents.running
        ? { n: tab.subagents.running, kind: 'count', pulse: true, key: tab.subagents.list.length }
        : tab.subagents.list.length
          ? { n: tab.subagents.list.length, kind: 'faint', pulse: true, key: tab.subagents.list.length }
          : null,
      kbd: keyNames('Ctrl+J'),
    },
  })

  const toggleNotify = () => void setPrefs({ notify: { ...prefs.notify, enabled: !prefs.notify.enabled } })

  /** the menu of the conversation's folders: the tab it is open for, and where */
  let dirsAt = $state<{ tab: string; x: number; y: number } | null>(null)
  /** With folders added, "+N" has the way to add one; without, it is an item of "⋯". */
  const addInMenu = $derived(!tab.host && tab.dirs.offered && !tab.dirs.extra.length)

  function openDirs(e: MouseEvent) {
    const at = (e.currentTarget as HTMLElement).getBoundingClientRect()
    dirsAt = { tab: tab.id, x: at.left, y: at.bottom + 6 }
  }

  async function addDir() {
    const to = tab
    dirsAt = null
    try {
      const dir = await svc.PickFolder(t('dirs.pick'))
      if (dir) await to.dirs.add(dir)
    } catch (e) {
      to.toast('error', errorText(e))
    }
  }
</script>

{#snippet chip(a: Action)}
  <button class={['chip', { on: a.on }]} onclick={a.run} title={a.hint}
    >{a.label}{#if a.count}{#if a.count.pulse}{#key a.count.key}<span class={[a.count.kind, { pulse: !motion.reduced }]}>{a.count.n}</span>{/key}{:else}<span class={a.count.kind}>{a.count.n}</span>{/if}{/if}</button
  >
{/snippet}

{#snippet item(a: Action)}
  <button class="item" role="menuitem" title={a.hint} onclick={() => ((headMore = false), a.run())}
    >{#if a.counted}<span>{a.label}</span>{#if a.count}<span class={a.count.kind}>{a.count.n}</span>{/if}{#if a.kbd}<kbd>{a.kbd}</kbd>{/if}{:else}{a.label}{/if}</button
  >
{/snippet}

<header class="head" bind:this={headEl} {@attach shed({ max: () => headOrder.length, set: (n) => (headOutN = n), excess: headExcess })}>
  {#if !room.sidebarShown}{@render sidebarButton(false)}{/if}
  {#if multiProfile || tab.profile}<ProfileBadge name={tab.profile} />{/if}
  <div class="titles" bind:this={titlesEl}>
    <div class="title-row">
      <span class="title ellipsis" title={tab.label} style:--title-min="{Math.min(tab.label.length, 8)}ch">{tab.label}</span>
      {#if tab.phase !== 'idle'}
        <span class="phase" role="status"
          ><StatusDot state={tab.phase} named />{t(`phase.${tab.phase}`)}{#if tab.phase === 'needsYou' && tab.subagents.running}<span class="faint">
              · {tn('phase.subagents', tab.subagents.running)}</span
            >{/if}</span
        >
      {/if}
    </div>
    <div class="path faint mono" title={tab.host ? `${tab.host}:${tab.cwd}` : tab.cwd}>
      {#if tab.host}<span class="name">{tab.host}:</span>{/if}{#if headPath.dir}<span class="dir ellipsis">{headPath.dir}</span>{/if}<span class="name">{headPath.name}</span>{#if tab.accounts}<span class="lent ellipsis" title={t('lent.hint', { host: tab.host })}>· {t('lent.badge')}</span>{/if}
      {#if tab.dirs.extra.length}
        <button class={['dirs', { on: dirsAt?.tab === tab.id }]} title={tn('dirs.more', tab.dirs.extra.length)} aria-label={tn('dirs.more', tab.dirs.extra.length)} aria-haspopup="menu" aria-expanded={dirsAt?.tab === tab.id} onclick={openDirs}>+{tab.dirs.extra.length}</button>
      {/if}
    </div>
  </div>
  <span class="spacer"></span>
  {#if !headOut.has('statuses')}
    {#each Object.entries(tab.statuses) as [k, v] (k)}
      <span class="status faint ellipsis" title={k}>{v}</span>
    {/each}
    {#if tab.usage.limit}
      {const limit = $derived(limitText(tab.usage.limit))}
      <button class="chip limit ellipsis" onclick={() => room.openPanel('usage')} title={limit}>{limit}</button>
    {/if}
  {/if}
  {#if !headOut.has('tree')}{@render chip(actions.tree)}{/if}
  {#if !headOut.has('newSession')}{@render chip(actions.newSession)}{/if}
  {#if (!headOut.has('tree') || !headOut.has('newSession')) && ((pinned && !headOut.has('pins')) || !headOut.has('btw') || !headOut.has('changes') || !headOut.has('subagents'))}<span class="sep" aria-hidden="true"></span>{/if}
  <!-- Activity shows in the chips (a count, a short pulse as it grows); a panel opens only when asked. -->
  {#if pinned && !headOut.has('pins')}{@render chip(actions.pins)}{/if}
  {#if !headOut.has('btw')}{@render chip(actions.btw)}{/if}
  {#if hasChanges && !headOut.has('changes')}{@render chip(actions.changes)}{/if}
  {#if !headOut.has('subagents')}{@render chip(actions.subagents)}{/if}
  {#key tab.id}
    <ApprovalMenu {tab} {onProfileChanged} />
  {/key}
  {#if !headOut.has('bell')}
    <button
      class="chip"
      aria-pressed={prefs.notify.enabled}
      aria-label={t('notify.toggle')}
      title={t(prefs.notify.enabled ? 'notify.turnOff' : 'notify.turnOn')}
      onclick={toggleNotify}
    >
      <Icon name={prefs.notify.enabled ? 'bell' : 'bellOff'} />
    </button>
  {/if}
  {#if headOut.size || tab.mcp.available() || tab.plugins.available() || addInMenu || tab.worktreeOffered || tab.worktreeRemovable}
    <div class="pop">
      <button class={['chip', { on: headMore }]} onclick={() => (headMore = !headMore)} title={t('app.more')} aria-label={t('app.more')} aria-haspopup="menu" aria-expanded={headMore}>⋯</button>
      {#if headMore}
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
        <div class="backdrop" onclick={() => (headMore = false)}></div>
        <div class="hmenu" role="menu" tabindex="-1" {@attach layer(() => (headMore = false))} {@attach menuKeys}>
          {#each headOrder.filter((x) => headOut.has(x)) as id (id)}
            {#if id === 'bell'}
              <button class="item" role="menuitemcheckbox" aria-checked={prefs.notify.enabled} onclick={() => ((headMore = false), toggleNotify())}>
                <Icon name={prefs.notify.enabled ? 'bell' : 'bellOff'} size={13} /><span>{t(prefs.notify.enabled ? 'notify.turnOff' : 'notify.turnOn')}</span>
              </button>
            {:else if id === 'statuses'}
              {#each Object.entries(tab.statuses) as [k, v] (k)}
                <div class="item faint" title={k}>{v}</div>
              {/each}
              {#if tab.usage.limit}
                <button class="item limit" role="menuitem" onclick={() => ((headMore = false), room.openPanel('usage'))}>{limitText(tab.usage.limit)}</button>
              {/if}
            {:else}
              {@render item(actions[id])}
            {/if}
          {/each}
          {#if addInMenu}
            <div title={tab.dirs.block}>
              <button class="item" role="menuitem" disabled={tab.dirs.block !== null || tab.dirs.changing} title={tab.dirs.block ?? t('dirs.addHint')} onclick={() => ((headMore = false), void addDir())}>{t('dirs.add')}</button>
            </div>
          {/if}
          {#if tab.worktreeOffered}
            <button class="item" role="menuitem" title={t('worktree.moveHint')} onclick={() => ((headMore = false), onWorktree())}>{t('worktree.move')}</button>
          {/if}
          {#if tab.worktreeRemovable}
            <button class="item" role="menuitem" title={t('removal.hint')} onclick={() => ((headMore = false), onRemoveWorktree())}>{t('removal.open')}</button>
          {/if}
          {#if tab.mcp.available()}
            <button class="item" role="menuitem" title={t('mcp.hint')} onclick={() => ((headMore = false), tab.mcp.show())}>{t('mcp.title')}</button>
          {/if}
          {#if tab.plugins.available()}
            <button class="item" role="menuitem" title={t('plugins.hint')} onclick={() => ((headMore = false), tab.plugins.show())}>{t('plugins.title')}</button>
          {/if}
        </div>
      {/if}
    </div>
  {/if}
  {#if dirsAt && dirsAt.tab === tab.id}<DirsMenu {tab} {home} at={dirsAt} onAdd={() => void addDir()} onClose={() => (dirsAt = null)} />{/if}
</header>

<style>
  .head {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 44px;
    padding: 0 10px 0 20px;
    border-bottom: 1px solid var(--border-soft);
    flex: none;
  }
  .titles {
    /* it gives way; below its content's least (a few letters of the name, the state, the folder's own name) things go to "⋯" instead */
    min-width: 0;
    flex: 0 1 auto;
    overflow: hidden;
    line-height: 1.2;
  }
  /* What stays in the header keeps its size; the name and the path give way, and the rest goes to "⋯". */
  .head > :global(*:not(.titles):not(.spacer):not(.status):not(.limit)) {
    flex: none;
  }
  .pop {
    position: relative;
  }
  /* between the actions and the panels: quieter than a button, shorter than one */
  .sep {
    width: 1px;
    height: 16px;
    background: var(--border);
    margin: 0 2px;
  }
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 40;
  }
  .hmenu {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    min-width: 200px;
    padding: 4px;
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.5);
    z-index: 41;
  }
  .hmenu:focus {
    outline: none;
  }
  .hmenu .item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    text-align: left;
    padding: 5px 10px;
    border-radius: var(--radius);
    white-space: nowrap;
  }
  .hmenu .item kbd {
    margin-left: auto;
    padding-left: 16px;
    font-size: var(--fs-xs);
    color: var(--text-faint);
  }
  .hmenu .item.limit {
    color: var(--warn);
  }
  .hmenu .item:hover:not(:disabled) {
    background: var(--hover-bg);
  }
  .hmenu .item:disabled {
    color: var(--disabled-fg);
    cursor: default;
  }
  .title {
    font-weight: 600;
  }
  .title-row {
    display: flex;
    align-items: baseline;
    min-width: 0;
  }
  /* the name gives way down to a few letters (all of a short one) */
  .title-row .title {
    min-width: min(6em, var(--title-min));
    flex: 0 1 auto;
  }
  .phase {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    margin-left: 10px;
    font-weight: 400;
    font-size: var(--fs-xs);
    color: var(--text-dim);
  }
  .path {
    display: flex;
    min-width: 0;
    font-size: var(--fs-xs);
    white-space: nowrap;
  }
  /* the middle of the path gives way; its end, the folder's own name, does not */
  .path .dir {
    min-width: 1.5em;
    flex: 0 1 auto;
  }
  .path .name {
    flex: none;
  }
  /* Whose accounts a tab on another machine uses: goes before the path does. */
  .path .lent {
    flex: 0 1000 auto;
    min-width: 0;
    margin-left: 6px;
  }
  /* The folders added to the conversation, after its own. */
  .path .dirs {
    flex: none;
    margin-left: 6px;
    padding: 0 5px;
    font-size: inherit;
    line-height: inherit;
    color: var(--text-dim);
    background: var(--hover-bg);
    border-radius: var(--radius);
  }
  .path .dirs:hover,
  .path .dirs.on {
    color: var(--sel-fg);
    background: var(--sel-bg);
  }
  .spacer {
    flex: 1;
  }
  .status {
    font-size: var(--fs-xs);
    max-width: 220px;
    min-width: 3em;
  }
  .chip.limit {
    max-width: 280px;
    font-size: var(--fs-xs);
    color: var(--warn);
  }
  .chip.on {
    color: var(--sel-fg);
    background: var(--sel-bg);
  }
  /* What runs behind a chip (subagents, a side question): teal, the colour of things that run. */
  .count {
    font-size: var(--fs-xs);
    color: var(--accent-ink);
    background: var(--running);
    border-radius: var(--radius);
    padding: 0 5px;
    font-weight: 700;
  }
  /* A count that grows draws the eye once (not with reduced motion); the panel stays as the user left it. */
  .pulse {
    animation: pulse 0.9s ease-out;
  }
  @keyframes pulse {
    0% {
      box-shadow: 0 0 0 0 color-mix(in srgb, var(--running) 70%, transparent);
    }
    100% {
      box-shadow: 0 0 0 6px transparent;
    }
  }
</style>
