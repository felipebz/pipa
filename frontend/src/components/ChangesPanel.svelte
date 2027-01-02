<script lang="ts">
  import { untrack, type Snippet } from 'svelte'
  import type { TabState } from '../lib/tab.svelte'
  import { t, tn } from '../lib/i18n.svelte'
  import { svc, errorText } from '../lib/bridge'
  import { DIFF_CHANGED } from '../lib/changes.svelte'
  import { counts, groupByFolder, inRepo, parseUnified, type ChangedFile, type FileGroup } from '../lib/changes'
  import { firstChange, highlightDiff, newLineAt, type DiffLine } from '../lib/tools'
  import { openFile } from '../lib/open'
  import { langForPath } from '../lib/markdown'
  import { shed } from '../lib/fit'
  import { shortPath } from '../lib/paths'
  import { keepPlace } from '../lib/place'
  import { layer } from '../lib/layers'
  import Icon from './Icon.svelte'
  import Caret from './Caret.svelte'

  let { tab, home = '', listWidth, diffWidth, onClose }: { tab: TabState; home?: string; listWidth: number; diffWidth: number; onClose: () => void } = $props()

  /**
   * A row of the list: a file git reports, or, outside its repositories, one
   * the agent changed (agent). touched: a tool call of the agent names it; tool: what
   * ran while it changed, "" for none; during: it changed during a reply while
   * none of the agent's tools ran, which may have been someone else.
   */
  interface Row extends ChangedFile {
    touched: boolean
    tool: string
    during: boolean
    agent: boolean
  }

  const repo = $derived(!!tab.changes.status?.repo)
  const nested = $derived(!!tab.changes.status?.nested)
  const cwd = $derived(tab.cwd.replace(/\\/g, '/').replace(/\/+$/, ''))
  // The agent's own edits of files git does not tell of, their diffs added up: outside git they are all there is.
  const cardDiffs = $derived(tab.changes.agentFiles)
  const agentRows = $derived<Row[]>(
    [...(cardDiffs ?? [])].map(([abs, lines]) => ({
      path: abs.startsWith(cwd + '/') ? abs.slice(cwd.length + 1) : abs,
      status: 'modified',
      staged: false,
      unstaged: true,
      binary: false,
      stamp: '',
      touched: true,
      tool: '',
      during: false,
      agent: true,
      ...counts(lines),
    })),
  )
  const gitRows = $derived(repo ? tab.changes.shown.map(row) : [])
  const rows = $derived([...gitRows, ...agentRows])
  function row(f: ChangedFile): Row {
    const touched = tab.changes.touched.has(f.path)
    const tool = touched ? '' : (tab.changes.toolWritten.get(f.path) ?? '')
    return { ...f, touched, tool, during: !touched && !tool && tab.changes.replyWritten.has(f.path), agent: false }
  }
  /** the repositories out of the tab's folder, by key: those of folders added to the conversation */
  const apart = $derived(new Set((tab.changes.status?.repos ?? []).filter((r) => r.outside).map((r) => r.dir)))
  /**
   * The list's sections: with other repositories than the tab's own, one per
   * repository with files listed (its folder, branch and count, folders
   * relative to it), else the tab's own files unnamed; then the agent's edits
   * outside them all.
   */
  interface Section {
    key: string
    /** dir: the repository as Go takes it; parent and name: its folder as shown, name the part that stays; path: the whole of it */
    repo?: { dir: string; parent: string; name: string; path: string; branch: string; error?: string; untrusted?: string[] | null }
    /** what its own patch copies, for one out of the tab's folder */
    copy?: Row[]
    outside?: boolean
    count: number
    groups: FileGroup<Row>[]
  }
  const sections = $derived.by<Section[]>(() => {
    const status = tab.changes.status
    if (!status || !repo) return [{ key: '', count: rows.length, groups: groupByFolder(rows) }]
    const out: Section[] = []
    for (const r of status.repos ?? []) {
      const files = gitRows.filter((f) => f.repo === r.dir)
      if (!files.length && !r.error && !r.untrusted?.length) continue
      const groups = groupByFolder(files).map((g) => ({ ...g, dir: g.dir === r.dir ? '' : g.dir.slice(r.dir.length + 1) }))
      out.push({
        key: `repo:${r.dir}`,
        repo: { ...(r.outside ? shownAs(r.dir) : { parent: '', name: r.dir, path: r.dir }), dir: r.dir, branch: r.branch, error: r.error, untrusted: r.untrusted },
        copy: r.outside ? copyable.filter((f) => f.repo === r.dir) : undefined,
        count: files.length,
        groups,
      })
    }
    if (!nested) {
      const files = gitRows.filter((f) => !f.repo)
      const own = { count: files.length, groups: groupByFolder(files) }
      if (!out.length) out.push({ key: '', ...own })
      else if (files.length || status.untrusted?.length) {
        out.unshift({ key: 'own', repo: { ...shownAs(status.root.replace(/\\/g, '/')), dir: '', branch: status.branch ?? '', untrusted: status.untrusted }, ...own })
      }
    }
    if (agentRows.length) out.push({ key: 'outside', outside: true, count: agentRows.length, groups: groupByFolder(agentRows) })
    return out
  })
  function shownAs(path: string) {
    const short = shortPath(path, home)
    const cut = short.lastIndexOf('/') + 1
    return { parent: short.slice(0, cut), name: short.slice(cut), path }
  }
  /** the sections folded away, by key; all start open */
  let folded = $state<Record<string, boolean>>({})
  /** with the filter on: the files that changed during a reply outside any tool, apart */
  const others = $derived(repo ? tab.changes.during.map(row) : [])
  const otherGroups = $derived(groupByFolder(others))
  /** the git files a patch can have: those listed, and the others only when chosen; a repository inside one has no patch */
  const copyable = $derived([...gitRows, ...(tab.changes.showDuring && tab.changes.copyDuring ? others : [])].filter((r) => !r.nested))
  /** what the list's patch copies: it applies from the tab's folder, so not the repositories out of it, which have their own */
  const toCopy = $derived(copyable.filter((r) => !r.repo || !apart.has(r.repo)))

  /** the file whose diff is open; the tab keeps it */
  let selected = $state<string | null>(untrack(() => tab.changesFile))
  $effect(() => {
    tab.changesFile = selected
  })
  const current = $derived(rows.find((r) => r.path === selected) ?? others.find((r) => r.path === selected))
  // The diff read last, with the file it is of: until the selected file's
  // arrives, the previous one is not shown under its name.
  let loaded = $state<{ path: string; lines: DiffLine[]; binary?: boolean; tooLarge?: boolean; crlf?: boolean; error?: string; nested?: boolean; print?: string } | null>(null)
  const diff = $derived(loaded && loaded.path === selected ? loaded : null)
  /** its lines are on screen: not a binary, a diff too large, one not read yet */
  const diffShown = $derived(!!diff && !diff.error && !diff.binary && !diff.tooLarge && diff.lines.length > 0)
  const html = $derived(diff ? highlightDiff(diff.lines, langForPath(diff.path)) : [])
  /** The diff in pieces that skip layout off screen: at once, one of thousands of lines takes 0.1 s, again at each step of a border dragged. */
  const CHUNK = 100
  const chunks = $derived(diff ? Array.from({ length: Math.ceil(diff.lines.length / CHUNK) }, (_, c) => diff.lines.slice(c * CHUNK, (c + 1) * CHUNK)) : [])
  /** a guess of how many lines on screen a piece takes: about 50 characters fit in one */
  const height = (lines: DiffLine[]) => lines.reduce((n, l) => n + Math.max(1, Math.ceil(l.text.length / 50)), 0)
  /** what waits for a yes: a file to revert, or a commit of what this conversation changed */
  let confirming = $state.raw<{ revert: string } | { commit: TabState['transcript'] } | null>(null)
  const asksCommit = $derived(!!confirming && 'commit' in confirming)
  const asksRevert = $derived(confirming && 'revert' in confirming ? confirming.revert : null)
  // A commit that cannot be asked for any more, or that another conversation would get, is not waited for.
  $effect(() => {
    if (confirming && 'commit' in confirming && !(tab.commitOffered && tab.canCommit && confirming.commit === tab.transcript)) confirming = null
  })
  let reverting = $state(false)
  /** The confirmation is a layer: Esc cancels, and the focus goes back to what opened it. It starts on Cancel, so Enter undoes nothing. */
  function confirmation(el: HTMLElement) {
    const off = layer(() => (confirming = null))(el)
    el.querySelector('button')!.focus()
    return off
  }
  // Counts the times the diff is asked for again: a revert the file's change refused.
  let reread = $state(0)
  // Any file can be reverted: the confirmation sits over its diff, which is what decides, not who wrote it.
  const canRevert = $derived(repo && !current?.agent && !current?.nested && !tab.working && !tab.blocked)

  // The diff follows the file and each new read of the repository; a file
  // that has no changes any more closes.
  $effect(() => {
    const path = selected
    void tab.changes.status
    void reread
    if (!path) return
    if (!current) {
      selected = null
      return
    }
    if (current.nested) {
      loaded = { path, lines: [], nested: true }
      return
    }
    if (current.agent) {
      const abs = path.startsWith('/') || /^[A-Za-z]:\//.test(path) ? path : `${cwd}/${path}`
      loaded = { path, lines: cardDiffs?.get(abs) ?? [] }
      return
    }
    let stale = false
    const f = inRepo(current)
    svc
      .FileDiff(tab.id, f.repo, f.path)
      .then((d) => {
        if (stale) return
        loaded = { path, lines: d.text ? parseUnified(d.text) : [], binary: d.binary, tooLarge: d.tooLarge, crlf: d.text.includes('\r\n'), print: d.print }
      })
      .catch((e) => !stale && (loaded = { path, lines: [], error: errorText(e) }))
    return () => (stale = true)
  })

  function open(path: string) {
    confirming = null
    selected = selected === path ? null : path
  }

  function openInEditor(path: string, line: number | undefined, e: MouseEvent) {
    openFile(tab, repo && !current?.agent ? tab.changes.status!.root : tab.cwd, path, { line }, e, (m) => tab.toast('error', m))
  }

  /** what failed last, shown in the panel by what it was about; cleared by the next try */
  let failed = $state<{ path: string | null; text: string } | null>(null)
  /** the copy button that just copied, for a moment */
  let copied = $state<string | null>(null)

  /** Copies a patch of these files, for `git apply`; the list's are what it shows. Says so once it is on the clipboard. */
  async function copyPatch(files: ChangedFile[], key: string) {
    failed = null
    if (asksCommit) confirming = null
    const byRepo = new Map<string, string[]>()
    for (const f of files.map(inRepo)) {
      const paths = byRepo.get(f.repo)
      if (paths) paths.push(f.path)
      else byRepo.set(f.repo, [f.path])
    }
    try {
      await svc.CopyPatch(
        tab.id,
        [...byRepo].map(([repo, paths]) => ({ repo, paths })),
      )
      copied = key
      setTimeout(() => copied === key && (copied = null), 1500)
    } catch (e) {
      failed = { path: key === 'file' ? files[0].path : null, text: t('changes.patchFailed', { error: errorText(e) }) }
    }
  }

  async function revert(path: string, print: string) {
    reverting = true
    failed = null
    const error = await tab.changes.revert(path, print)
    reverting = false
    if (error === DIFF_CHANGED) {
      // Not undone: what is on screen is not what the file holds. The diff is read again, and the confirmation stays.
      failed = { path, text: t('changes.revertStale') }
      reread++
      return
    }
    if (error) failed = { path, text: error }
    else selected = null
    confirming = null
  }

  function commit() {
    if (!asksCommit) return
    confirming = null
    void tab.commit()
  }

  /** Lets git run what the repository's config names, as listed; the tab's repository is "". */
  async function trust(repoDir: string, commands: string[]) {
    failed = null
    const error = await tab.changes.trust(repoDir, commands)
    if (error) failed = { path: null, text: error }
  }

  const STATUS: Record<ChangedFile['status'], string> = { modified: 'M', added: 'A', deleted: 'D', renamed: 'R', untracked: 'U' }
  const name = (p: string) => p.slice(p.lastIndexOf('/') + 1)
  const folder = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf('/')))
  /** any row with a mark: the legend says what each one means */
  const marked = $derived(repo && [...rows, ...others].some((r) => r.touched || r.tool || r.during))

  /** where the open file's change came from, when no tool call names it: what ran, or the reply */
  const origin = $derived(!current || current.touched ? null : current.tool ? t('changes.byTool', { tool: current.tool }) : current.during ? t('changes.duringShort') : null)
  const originHint = $derived(current?.during && !current.tool ? t('changes.during') : (origin ?? ''))
  /** the open file's stage, beside its name */
  const stage = $derived(!current?.staged ? null : current.unstaged ? t('changes.partlyStaged') : t('changes.staged'))

  // Too narrow for the headers' labels: their buttons show icons, with the label as their name and in their hint.
  // The list's header gives way in steps: the copy button first, whose label is the long one, then Commit.
  let sideN = $state(0)
  const copyOffered = $derived(repo && toCopy.length > 0)
  const sideSteps = $derived(Number(copyOffered) + Number(tab.commitOffered))
  const copyTight = $derived(sideN >= 1)
  const sideTight = $derived(sideSteps > 0 && sideN >= sideSteps)
  /** Starts over when a button comes or goes: the widths measured with the others no longer hold. */
  const shedSide = (steps: number) => {
    sideN = 0
    return shed({ max: () => steps, set: (n) => (sideN = n) })
  }
  // The open file's header gives way in steps: first its notes (stage, origin) go to a line of
  // their own under the name, then the buttons show icons. Counted per file, as the header is.
  let shedding = $state({ path: '', n: 0 })
  const shedN = $derived(current && shedding.path === current.path ? shedding.n : 0)
  const hasNotes = $derived(!!(origin || stage))
  const notesBelow = $derived(hasNotes && shedN >= 1)
  const viewTight = $derived(shedN >= (hasNotes ? 2 : 1))
  let headRow = $state<HTMLElement>()
  let baseEl = $state<HTMLElement>()
  let dirEl = $state<HTMLElement>()
  /** how much wider an element would have to be to show all it holds */
  const over = (e: HTMLElement | undefined) => (e ? Math.max(0, e.scrollWidth - e.clientWidth) : 0)
  /**
   * A cut file name counts as no room, which brings the icons; while the notes
   * share the row, a cut folder does too, which sends them under it.
   */
  const headExcess = () => over(headRow) + over(baseEl) + (shedN === 0 && hasNotes ? over(dirEl) : 0)
  const listLabel = $derived(copied === 'list' ? t('changes.copied') : tn('changes.copyListed', toCopy.length))
  const fileLabel = $derived(copied === 'file' ? t('changes.copied') : t('changes.copyFilePatch'))
  const fileCopyHint = $derived(current?.repo && apart.has(current.repo) ? t('changes.copyFileRepoHint', { dir: current.repo }) : t('changes.copyHint'))
  const hint = (tight: boolean, label: string, text: string) => (tight ? (text ? `${label}. ${text}` : label) : text)
</script>

{#snippet confirm(id: string, text: Snippet, yes: { label: string; danger?: boolean; off?: boolean; run: () => void })}
  <div class="confirm" role="alertdialog" aria-labelledby={id} {@attach confirmation}>
    <span class="confirm-text" {id}>{@render text()}</span>
    <span class="confirm-acts">
      <button class="btn" onclick={() => (confirming = null)}>{t('changes.cancel')}</button>
      <button class={['btn', yes.danger ? 'danger' : 'primary']} disabled={yes.off} onclick={yes.run}>{yes.label}</button>
    </span>
  </div>
{/snippet}

<aside class={['panel', { wide: !!current }]} tabindex="-1">
  <div class="side" style:width="{listWidth}px">
    <header class={{ tight: sideTight }} {@attach (node) => shedSide(sideSteps)(node)}>
      <span class="ttl ellipsis">{t('changes.title')}</span>
      {#if tab.changes.count}<span class="faint small">{tab.changes.count}</span>{/if}
      <span class="spacer"></span>
      {#if tab.commitOffered}
        <button class={['btn ghost small', { icon: sideTight }]} disabled={!tab.canCommit} onclick={() => (confirming = { commit: tab.transcript })} title={hint(sideTight, t('changes.commit'), t('changes.commitHint'))} aria-label={t('changes.commit')}>
          {#if sideTight}<Icon name="commit" size={14} />{:else}{t('changes.commit')}{/if}
        </button>
      {/if}
      {#if copyOffered}
        <button class={['btn ghost small', { icon: copyTight }]} onclick={() => copyPatch(toCopy, 'list')} title={hint(copyTight, listLabel, t(apart.size ? 'changes.copyOwnHint' : 'changes.copyAllHint'))} aria-label={listLabel}>
          {#if copyTight}<Icon name={copied === 'list' ? 'check' : 'copy'} size={14} />{:else}{listLabel}{/if}
        </button>
      {/if}
      <button class={['btn ghost', { icon: sideTight }]} onclick={onClose} title={t('changes.closePanel')} aria-label={t('changes.closePanel')}>✕</button>
    </header>
    {#if asksCommit}
      {#snippet commitText()}{t('changes.confirmCommit')}{/snippet}
      {@render confirm('confirm-commit', commitText, { label: t('changes.commitYes'), run: commit })}
    {/if}
    {#snippet untrustedNote(repoDir: string, commands: string[])}
      <div class="note untrusted small" role="status">
        <p>{t('changes.untrusted')}</p>
        <ul class="mono">
          {#each commands as c (c)}<li class="ellipsis" title={c}>{c}</li>{/each}
        </ul>
        <button class="btn small" onclick={() => void trust(repoDir, commands)} title={t('changes.trustHint')}>{t('changes.trust')}</button>
      </div>
    {/snippet}
    <!-- Where a change came from. Drawn, not written: no font of the app has all three signs, and each system has its own. -->
    {#snippet mark(from: 'agent' | 'by-tool' | 'during', title?: string)}
      <span class="from {from}" {title} role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
        <svg viewBox="0 0 10 10">
          <circle cx="5" cy="5" r={from === 'agent' ? 3 : 4} />
          {#if from === 'by-tool'}<path d="M5 1a4 4 0 0 0 0 8z" />{/if}
        </svg>
      </span>
    {/snippet}
    {#if repo}
      <label class="filter small" title={t('changes.touchedOnlyHint')}>
        <input type="checkbox" bind:checked={tab.changes.touchedOnly} />
        {t('changes.touchedOnly')}
      </label>
      {#if marked}
        <p class="legend faint small">
          <span>{@render mark('agent')}{t('changes.legendTouched')}</span>
          <span>{@render mark('by-tool')}{t('changes.legendTool')}</span>
          <span>{@render mark('during')}{t('changes.legendDuring')}</span>
        </p>
      {/if}
      {#if !nested && !sections[0]?.repo && tab.changes.status?.untrusted?.length}{@render untrustedNote('', tab.changes.status.untrusted)}{/if}
    {:else if tab.changes.status?.gitError}
      <div class="note git-error small" role="alert">
        <span>{t('changes.noGit')}</span>
        <button class="link" onclick={() => void tab.changes.read()}>{t('changes.retry')}</button>
        <details>
          <summary class="faint">{t('changes.details')}</summary>
          <pre class="mono selectable">{tab.changes.status.gitError}</pre>
        </details>
      </div>
    {:else if tab.changes.status}
      <p class="note faint small">{t('changes.noRepo')}</p>
    {/if}
    {#if failed && !failed.path}<p class="note err small" role="alert">{failed.text}</p>{/if}
    <div class="list">
      {#if !tab.changes.status}
        <p class="empty faint">{t('changes.loading')}</p>
      {:else if !sections.some((s) => s.count || s.repo?.error)}
        <p class="empty faint">
          {repo && tab.changes.touchedOnly && tab.changes.status.files.length ? tn('changes.noneTouched', tab.changes.status.files.length) : t('changes.none')}
        </p>
      {/if}
      {#snippet fileRow(f: Row)}
        <button class={['file', { on: f.path === selected }]} onclick={() => open(f.path)} title={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}>
          <span class="st {f.status}" title={t(`changes.status.${f.status}`)}>{STATUS[f.status]}</span>
          <span class={['fname mono ellipsis', { gone: f.status === 'deleted' }]}>{name(f.path)}{f.nested ? '/' : ''}</span>
          {#if f.during}{@render mark('during', t('changes.during'))}
          {:else if f.tool}{@render mark('by-tool', t('changes.byTool', { tool: f.tool }))}
          {:else if f.touched && repo && !f.agent}{@render mark('agent', t('changes.touched'))}{/if}
          <span class="spacer"></span>
          {#if f.nested}
            <span class="faint small" title={t('changes.innerRepoNote')}>{t('changes.innerRepo')}</span>
          {:else if f.binary}
            <span class="faint small">{t('changes.binary')}</span>
          {:else}
            {#if f.added}<span class="plus mono small">+{f.added}</span>{/if}
            {#if f.deleted}<span class="minus mono small">−{f.deleted}</span>{/if}
          {/if}
        </button>
      {/snippet}
      {#each sections as s (s.key)}
        {#if s.repo || s.outside}
          <div class={['group', { outside: s.outside }]}>
            <div class={['section-row', { open: !folded[s.key] }]}>
              <button
                class="section"
                aria-expanded={!folded[s.key]}
                onclick={() => (folded[s.key] = !folded[s.key])}
                title={s.repo ? (s.repo.branch ? `${s.repo.path} · ${s.repo.branch}` : s.repo.path) : t('changes.outsideHint')}
              >
                <span class="chev"><Caret to={folded[s.key] ? 'right' : 'down'} /></span>
                <span class="kind"><Icon name={s.repo ? 'branch' : 'file'} size={13} /></span>
                {#if s.repo?.parent}<span class="sdir mono ellipsis">{s.repo.parent}</span>{/if}
                <span class={['sname ellipsis', { mono: !!s.repo }]}>{s.repo ? s.repo.name : t('changes.outside')}</span>
                {#if s.repo?.branch}<span class="branch mono small ellipsis">{s.repo.branch}</span>{/if}
                <span class="spacer"></span>
                {#if s.count}<span class="count small">{s.count}</span>{/if}
              </button>
              {#if s.repo && s.copy?.length}
                {const files = $derived(s.copy)}
                {const label = $derived(copied === s.key ? t('changes.copied') : tn('changes.copyListed', files.length))}
                <button class="btn ghost small icon" onclick={() => copyPatch(files, s.key)} title={hint(true, label, t('changes.copyRepoHint', { dir: s.repo.path }))} aria-label={label}>
                  <Icon name={copied === s.key ? 'check' : 'copy'} size={14} />
                </button>
              {/if}
            </div>
            {#if !folded[s.key]}
              <div class="group-body">
                {#if s.repo?.error}<p class="note err small" role="alert">{t('changes.repoError', { error: s.repo.error })}</p>{/if}
                {#if s.repo?.untrusted?.length}{@render untrustedNote(s.repo.dir, s.repo.untrusted)}{/if}
                {#each s.groups as g (g.dir)}
                  {#if g.dir}<div class="dir faint mono ellipsis" title={g.dir}>{shortPath(g.dir, home)}/</div>{/if}
                  {#each g.files as f (f.path)}{@render fileRow(f)}{/each}
                {/each}
              </div>
            {/if}
          </div>
        {:else}
          {#each s.groups as g (g.dir)}
            {#if g.dir}<div class="dir faint mono ellipsis" title={g.dir}>{g.dir}/</div>{/if}
            {#each g.files as f (f.path)}{@render fileRow(f)}{/each}
          {/each}
        {/if}
      {/each}
      {#if others.length}
        <button class="link others small" aria-expanded={tab.changes.showDuring} onclick={() => (tab.changes.showDuring = !tab.changes.showDuring)} title={t('changes.during')}>
          <Caret to={tab.changes.showDuring ? 'down' : 'right'} /> {tn('changes.others', others.length)}
        </button>
        {#if tab.changes.showDuring}
          <div class="others-group">
            <label class="filter small" title={t('changes.copyDuringHint')}>
              <input type="checkbox" bind:checked={tab.changes.copyDuring} />
              {t('changes.copyDuring')}
            </label>
            {#each otherGroups as g (g.dir)}
              {#if g.dir}<div class="dir faint mono ellipsis" title={g.dir}>{shortPath(g.dir, home)}/</div>{/if}
              {#each g.files as f (f.path)}{@render fileRow(f)}{/each}
            {/each}
          </div>
        {/if}
      {/if}
    </div>
  </div>

  {#if current}
    <section class="view" style:width="{diffWidth}px">
      {#key current.path}
        <header>
          <div
            class="head-row"
            bind:this={headRow}
            {@attach shed({ max: () => (hasNotes ? 2 : 1), set: (n) => (shedding = { path: current.path, n }), excess: headExcess })}
          >
            <button
              class="link mono path"
              onclick={(e) => openInEditor(current.path, diff ? firstChange(diff.lines) : undefined, e)}
              title={`${current.path}\n${t('changes.openHint')}`}
              aria-label={current.path}
              disabled={current.status === 'deleted' || current.nested}
            >
              {#if folder(current.path)}<span class="folder" bind:this={dirEl}>{folder(current.path)}/</span>{/if}<span class="base" bind:this={baseEl}>{name(current.path)}</span>
            </button>
            {#if !notesBelow}
              {#if stage}<span class="state faint small">{stage}</span>{/if}
              {#if origin}<span class="origin faint small" title={originHint}>{origin}</span>{/if}
            {/if}
            <span class="spacer"></span>
            {#if repo && !current.agent && !current.nested}
              <button class={['btn ghost small', { icon: viewTight }]} onclick={() => copyPatch([current], 'file')} title={hint(viewTight, fileLabel, fileCopyHint)} aria-label={fileLabel}>
                {#if viewTight}<Icon name={copied === 'file' ? 'check' : 'copy'} size={14} />{:else}{fileLabel}{/if}
              </button>
              <button
                class={['btn ghost small', { icon: viewTight }]}
                disabled={!canRevert}
                onclick={() => (confirming = { revert: current.path })}
                title={hint(viewTight, t('changes.revert'), tab.working ? t('changes.busy') : '')}
                aria-label={t('changes.revert')}
              >
                {#if viewTight}<Icon name="undo" size={14} />{:else}{t('changes.revert')}{/if}
              </button>
            {/if}
            <button class="btn ghost" onclick={() => (selected = null)} title={t('changes.closeDiff')} aria-label={t('changes.closeDiff')}>✕</button>
          </div>
          {#if notesBelow}
            <div class="notes faint small">
              {#if stage}<span class="state">{stage}</span>{/if}
              {#if origin}<span class="origin" title={originHint}>{origin}</span>{/if}
            </div>
          {/if}
        </header>
      {/key}
      {#if asksRevert === current.path}
        {#snippet revertText()}
            {#if current.status === 'untracked' || current.status === 'added'}{t(diffShown ? 'changes.confirmTrash' : 'changes.confirmTrashUnseen', { path: current.path })}{:else}{t(diffShown ? 'changes.confirmRevert' : 'changes.confirmRevertUnseen', { path: current.path })}{/if}
            {#if current.status !== 'untracked' && current.status !== 'added' && current.status !== 'deleted'}{' '}{t('changes.confirmKeep')}{/if}
            {#if current.tool && !current.touched}<span class="confirm-note">{t('changes.revertNoteTool', { tool: current.tool })}</span>
            {:else if current.during}<span class="confirm-note">{t('changes.revertNoteDuring')}</span>{/if}
        {/snippet}
        {@render confirm('confirm-revert', revertText, { label: t('changes.revert'), danger: true, off: reverting || !canRevert || !diff?.print, run: () => void revert(current.path, diff?.print ?? '') })}
      {/if}
      {#if failed?.path === current.path}<p class="note err small" role="alert">{failed.text}</p>{/if}
      <div class="body" {@attach keepPlace}>
        {#if !diff}
          <p class="empty faint loading">{t('changes.loading')}</p>
        {:else if diff.error}
          <p class="empty err">{diff.error}</p>
        {:else if diff.nested}
          <p class="empty faint">{t('changes.innerRepoNote')}</p>
        {:else if diff.binary}
          <p class="empty faint">{t('changes.binaryNote')}</p>
        {:else if diff.tooLarge}
          <p class="empty faint">{t('changes.tooLarge')}</p>
        {:else if !diff.lines.length}
          <p class="empty faint">{t('changes.noDiff')}</p>
        {:else}
          {#if diff.crlf}<p class="note faint small">{t('changes.crlf')}</p>{/if}
          <div class="diff mono">
            {#each chunks as lines, c (c)}
              <div class="chunk" style:--rows={height(lines)}>
                {#each lines as l, n (n)}
                  {const i = $derived(c * CHUNK + n)}
                  <div class={['dl', { a: l.kind === '+', d: l.kind === '-', h: l.kind === '@' }]}>
                    {#if l.num && current.status !== 'deleted' && newLineAt(diff.lines, i)}
                      <button class="ln open" title={t('editor.openLine')} onclick={(e) => openInEditor(current.path, newLineAt(diff!.lines, i), e)}>{l.num}</button>
                    {:else}
                      <span class="ln">{l.num}</span>
                    {/if}<span class="sg">{l.kind === ' ' || l.kind === '@' ? '' : l.kind}</span><span class="tx hljs">{@html html[i]}</span>
                  </div>
                {/each}
              </div>
            {/each}
          </div>
        {/if}
      </div>
    </section>
  {/if}
</aside>

<style>
  .panel {
    flex: none;
    display: flex;
    border-left: 1px solid var(--border-soft);
    background: var(--bg-side);
    min-height: 0;
  }
  .side {
    flex: none;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .panel.wide .side {
    border-right: 1px solid var(--border-soft);
  }
  .view {
    flex: none;
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
  }
  header {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 44px;
    padding: 0 8px 0 14px;
    border-bottom: 1px solid var(--border-soft);
    flex: none;
    min-width: 0;
    /* never over the next pane: past its icons, a header clips */
    overflow: hidden;
  }
  header > .btn,
  header > .ttl,
  .head-row > .btn {
    flex: none;
  }
  /* the list's, with icons for labels: in the narrowest list at a large interface size, the title gives way last */
  header.tight {
    gap: 2px;
  }
  header.tight > .ttl {
    flex: 0 1 auto;
    min-width: 0;
  }
  /* the open file's header: its row, and under it the notes when the row has no room for them */
  .view > header {
    flex-direction: column;
    align-items: stretch;
    height: auto;
    min-height: 44px;
    padding: 0;
    gap: 0;
  }
  .head-row {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 44px;
    padding: 0 8px 0 14px;
    min-width: 0;
    overflow: hidden;
  }
  /* the open file's path gives way first, its folder before its name, down to a few letters */
  .view .path {
    display: flex;
    flex: 0 1 auto;
    min-width: 6em;
    overflow: hidden;
    white-space: nowrap;
  }
  .path .folder {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* the name keeps its width while the folder has some left; past that it is cut with an ellipsis */
  .path .base {
    flex: none;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* never broken word by word: whole beside the name, or a line of its own under it */
  .origin,
  .state {
    flex: none;
    white-space: nowrap;
  }
  .notes {
    display: flex;
    gap: 8px;
    padding: 0 14px 8px;
    min-width: 0;
    overflow: hidden;
  }
  .notes .origin {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 10px;
    margin: 0;
    padding: 4px 14px 2px;
  }
  .legend > span {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  /* the question takes what room the buttons leave, a long path broken anywhere */
  .confirm-text {
    flex: 1 1 16em;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .confirm-acts {
    display: flex;
    flex: none;
    gap: 8px;
    margin-left: auto;
  }
  .confirm-note {
    display: block;
    color: var(--text-dim);
  }
  .ttl {
    font-weight: 600;
  }
  .spacer {
    flex: 1;
  }
  .small {
    font-size: var(--fs-xs);
  }
  .filter {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 14px 2px;
    color: var(--text-dim);
  }
  .note {
    margin: 0;
    padding: 8px 14px 2px;
  }
  .note.err,
  .git-error {
    color: var(--warn);
    white-space: pre-wrap;
  }
  .git-error pre {
    white-space: pre-wrap;
    margin: 4px 0 0;
    color: var(--text-dim);
  }
  .untrusted {
    margin: 8px 14px 4px;
    padding: 8px 10px;
    border: 1px solid color-mix(in srgb, var(--warn) 45%, transparent);
    border-radius: 6px;
    color: var(--text-dim);
  }
  .untrusted p {
    margin: 0 0 4px;
  }
  .untrusted ul {
    margin: 0 0 8px;
    padding: 0;
    list-style: none;
    color: var(--warn);
  }
  .link {
    color: var(--text);
    text-decoration: underline;
    margin-left: 6px;
  }
  .list {
    overflow-y: auto;
    padding: 6px;
    flex: 1;
  }
  .empty {
    padding: 18px 10px;
    font-size: var(--fs-sm);
    margin: 0;
  }
  /* A diff that comes in a moment flashes no loading note. */
  .loading {
    animation: appear 0s 0.2s both;
  }
  @keyframes appear {
    from {
      visibility: hidden;
    }
    to {
      visibility: visible;
    }
  }
  .err {
    color: var(--err);
  }
  .dir {
    font-size: var(--fs-xs);
    padding: 8px 8px 2px;
  }
  .group {
    border: 1px solid var(--border-soft);
    border-radius: var(--radius);
    margin-bottom: 8px;
    overflow: hidden;
  }
  .file + .group {
    margin-top: 8px;
  }
  .section-row {
    display: flex;
    align-items: center;
    background: var(--bg-elev2);
  }
  .section-row.open {
    border-bottom: 1px solid var(--border-soft);
  }
  .section-row .btn {
    flex: none;
  }
  .section {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1;
    min-width: 0;
    text-align: left;
    padding: 6px 8px;
    font-weight: 600;
  }
  .section:hover {
    background: var(--bg-hover);
  }
  .chev {
    width: 10px;
    flex: none;
    font-size: var(--fs-xs);
    color: var(--text-dim);
  }
  .kind {
    display: inline-flex;
    flex: none;
    color: var(--accent-2);
  }
  .outside .kind {
    color: var(--text-dim);
  }
  /* the folder a repository is in has only the room its name and branch leave: a shrinking one would cut them a little too */
  .sdir {
    font-size: var(--fs-sm);
    font-weight: 400;
    color: var(--text-dim);
    flex: 1000 1 0;
    min-width: 0;
    max-width: max-content;
    margin-right: -6px;
  }
  .sname {
    font-size: var(--fs-sm);
    min-width: 0;
  }
  .branch {
    font-weight: 400;
    min-width: 0;
    flex: 0 1 auto;
    color: var(--text-dim);
  }
  .count {
    flex: none;
    font-weight: 400;
    color: var(--text-dim);
  }
  .group-body {
    padding: 2px 0 4px;
  }
  .file {
    display: flex;
    align-items: center;
    gap: 7px;
    width: 100%;
    text-align: left;
    padding: 4px 8px;
    border-radius: var(--radius);
    min-width: 0;
  }
  .file:hover {
    background: var(--hover-bg);
  }
  .file.on {
    background: var(--accent-soft);
  }
  .st {
    width: 12px;
    flex: none;
    font-size: var(--fs-xs);
    font-weight: 600;
    color: var(--warn);
  }
  .st.added,
  .st.untracked {
    color: var(--ok);
  }
  .st.deleted {
    color: var(--err);
  }
  .st.renamed {
    color: var(--text-dim);
  }
  .fname {
    font-size: var(--fs-sm);
    min-width: 0;
  }
  .gone {
    text-decoration: line-through;
    color: var(--text-dim);
  }
  .from {
    display: inline-flex;
    flex: none;
    color: var(--text-dim);
  }
  .from svg {
    width: calc(10px * var(--ui-scale));
    height: calc(10px * var(--ui-scale));
    fill: currentColor;
  }
  .by-tool circle,
  .during circle {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.2;
  }
  /* eight dashes around */
  .during circle {
    stroke-dasharray: 1.571;
  }
  .others {
    display: block;
    margin: 8px 0 2px;
    color: var(--text-dim);
  }
  .others-group {
    border-left: 2px solid var(--border);
    padding-left: 6px;
  }
  .btn.icon {
    padding: 0 6px;
  }
  .during {
    color: var(--warn);
  }
  .plus {
    color: var(--ok);
  }
  .minus {
    color: var(--err);
  }
  .link {
    min-width: 0;
    font-size: var(--fs-sm);
    text-align: left;
  }
  .link:not(:disabled):hover {
    text-decoration: underline;
    color: var(--hover-fg);
  }
  /* narrow, the buttons go together under the question */
  .confirm {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 8px 14px;
    border-bottom: 1px solid var(--border-soft);
    background: var(--hover-bg);
    font-size: var(--fs-sm);
  }
  .body {
    overflow: auto;
    flex: 1;
  }
  .diff {
    padding: 6px 0;
    font-size: var(--fs-sm);
    line-height: 1.55;
  }
  .chunk {
    content-visibility: auto;
    contain-intrinsic-size: auto calc(var(--rows) * 1.55em);
  }
  .dl {
    display: flex;
    white-space: pre;
  }
  .dl.a {
    background: var(--add);
  }
  .dl.d {
    background: var(--del);
  }
  .dl.h {
    color: var(--text-faint);
    margin-top: 4px;
  }
  .ln {
    width: 44px;
    text-align: right;
    padding-right: 8px;
    color: var(--text-faint);
    flex: none;
  }
  .ln.open {
    font: inherit;
    cursor: pointer;
  }
  .ln.open:hover {
    color: var(--hover-fg);
    text-decoration: underline;
  }
  .sg {
    width: 14px;
    flex: none;
    color: var(--text-faint);
  }
  .dl.a .sg {
    color: var(--ok);
  }
  .dl.d .sg {
    color: var(--err);
  }
  .tx {
    white-space: pre-wrap;
    word-break: break-word;
    padding-right: 10px;
  }
</style>
