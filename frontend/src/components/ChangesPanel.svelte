<script lang="ts">
  import { untrack } from 'svelte'
  import type { TabState } from '../lib/tab.svelte'
  import { t, tn } from '../lib/i18n.svelte'
  import { svc, errorText } from '../lib/bridge'
  import { DIFF_CHANGED } from '../lib/changes.svelte'
  import { counts, groupByFolder, inRepo, parseUnified, type ChangedFile, type FileGroup } from '../lib/changes'
  import { firstChange, highlightDiff, newLineAt, type DiffLine } from '../lib/tools'
  import { openFile } from '../lib/open'
  import { langForPath } from '../lib/markdown'
  import { fit, shed } from '../lib/fit'
  import Icon from './Icon.svelte'

  let { tab, onClose }: { tab: TabState; onClose: () => void } = $props()

  /**
   * A row of the list: a file git reports, or, outside git, one the agent
   * changed (agent). touched: a tool call of the agent names it; tool: what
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
  // Outside git the cards are all there is: each file the agent changed, with their diffs added up.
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
  /**
   * The list's sections: one per repository with files listed under a folder
   * of several (its folder, branch and count, folders relative to it), then
   * the agent's edits outside them; else one, unnamed.
   */
  interface Section {
    key: string
    repo?: { dir: string; branch: string; error?: string; untrusted?: string[] | null }
    outside?: boolean
    count: number
    groups: FileGroup<Row>[]
  }
  const sections = $derived.by<Section[]>(() => {
    if (!nested) return [{ key: '', count: rows.length, groups: groupByFolder(rows) }]
    const out: Section[] = []
    for (const r of tab.changes.status?.repos ?? []) {
      const files = gitRows.filter((f) => f.repo === r.dir)
      if (!files.length && !r.error && !r.untrusted?.length) continue
      const groups = groupByFolder(files).map((g) => ({ ...g, dir: g.dir === r.dir ? '' : g.dir.slice(r.dir.length + 1) }))
      out.push({ key: `repo:${r.dir}`, repo: { dir: r.dir, branch: r.branch, error: r.error, untrusted: r.untrusted }, count: files.length, groups })
    }
    if (agentRows.length) out.push({ key: 'outside', outside: true, count: agentRows.length, groups: groupByFolder(agentRows) })
    return out
  })
  /** the sections folded away, by key; all start open */
  let folded = $state<Record<string, boolean>>({})
  /** with the filter on: the files that changed during a reply outside any tool, apart */
  const others = $derived(repo ? tab.changes.during.map(row) : [])
  const otherGroups = $derived(groupByFolder(others))
  /** what the list's patch copies: the git files listed, and the others only when chosen; a repository inside one has no patch */
  const toCopy = $derived([...gitRows, ...(tab.changes.showDuring && tab.changes.copyDuring ? others : [])].filter((r) => !r.nested))

  /** the file whose diff is open; the tab keeps it */
  let selected = $state<string | null>(untrack(() => tab.view.changesFile))
  $effect(() => {
    tab.view.changesFile = selected
  })
  const current = $derived(rows.find((r) => r.path === selected) ?? others.find((r) => r.path === selected))
  // The diff read last, with the file it is of: until the selected file's
  // arrives, the previous one is not shown under its name.
  let loaded = $state<{ path: string; lines: DiffLine[]; binary?: boolean; tooLarge?: boolean; crlf?: boolean; error?: string; nested?: boolean; print?: string } | null>(null)
  const diff = $derived(loaded && loaded.path === selected ? loaded : null)
  const html = $derived(diff ? highlightDiff(diff.lines, langForPath(diff.path)) : [])
  let confirming = $state<string | null>(null)
  let reverting = $state(false)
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
    openFile(repo && !current?.agent ? tab.changes.status!.root : tab.cwd, path, { line }, e, (m) => tab.toast('error', m))
  }

  /** what failed last, shown in the panel by what it was about; cleared by the next try */
  let failed = $state<{ path: string | null; text: string } | null>(null)
  /** the copy button that just copied, for a moment */
  let copied = $state<string | null>(null)

  /** Copies a patch of these files, for `git apply`; the list's are what it shows. Says so once it is on the clipboard. */
  async function copyPatch(files: ChangedFile[], key: string) {
    failed = null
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
  let sideTight = $state(false)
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
  const hint = (tight: boolean, label: string, text: string) => (tight ? (text ? `${label}. ${text}` : label) : text)
</script>

<aside class="panel" class:wide={!!current}>
  <div class="side">
    <header use:fit={(v) => (sideTight = v)}>
      <span class="ttl">{t('changes.title')}</span>
      {#if tab.changes.count}<span class="faint small">{tab.changes.count}</span>{/if}
      <span class="spacer"></span>
      {#if repo && toCopy.length}
        <button class="btn ghost small" class:icon={sideTight} onclick={() => copyPatch(toCopy, 'list')} title={hint(sideTight, listLabel, t('changes.copyAllHint'))} aria-label={listLabel}>
          {#if sideTight}<Icon name={copied === 'list' ? 'check' : 'copy'} size={14} />{:else}{listLabel}{/if}
        </button>
      {/if}
      <button class="btn ghost" onclick={onClose} title={t('changes.closePanel')} aria-label={t('changes.closePanel')}>✕</button>
    </header>
    {#snippet untrustedNote(repoDir: string, commands: string[])}
      <div class="note untrusted small" role="status">
        <p>{t('changes.untrusted')}</p>
        <ul class="mono">
          {#each commands as c (c)}<li class="ellipsis" title={c}>{c}</li>{/each}
        </ul>
        <button class="btn small" onclick={() => void trust(repoDir, commands)} title={t('changes.trustHint')}>{t('changes.trust')}</button>
      </div>
    {/snippet}
    {#if repo}
      <label class="filter small" title={t('changes.touchedOnlyHint')}>
        <input type="checkbox" bind:checked={tab.changes.touchedOnly} />
        {t('changes.touchedOnly')}
      </label>
      {#if marked}
        <p class="legend faint small">
          <span><span class="agent">●</span> {t('changes.legendTouched')}</span>
          <span><span class="by-tool">◐</span> {t('changes.legendTool')}</span>
          <span><span class="during">◌</span> {t('changes.legendDuring')}</span>
        </p>
      {/if}
      {#if !nested && tab.changes.status?.untrusted?.length}{@render untrustedNote('', tab.changes.status.untrusted)}{/if}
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
        <button class="file" class:on={f.path === selected} onclick={() => open(f.path)} title={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}>
          <span class="st {f.status}" title={t(`changes.status.${f.status}`)}>{STATUS[f.status]}</span>
          <span class="fname mono ellipsis" class:gone={f.status === 'deleted'}>{name(f.path)}{f.nested ? '/' : ''}</span>
          {#if f.during}<span class="during" title={t('changes.during')}>◌</span>
          {:else if f.tool}<span class="by-tool" title={t('changes.byTool', { tool: f.tool })}>◐</span>
          {:else if f.touched && repo && !f.agent}<span class="agent" title={t('changes.touched')}>●</span>{/if}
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
          <div class="group" class:outside={s.outside}>
            <button
              class="section"
              aria-expanded={!folded[s.key]}
              onclick={() => (folded[s.key] = !folded[s.key])}
              title={s.repo ? (s.repo.branch ? `${s.repo.dir} · ${s.repo.branch}` : s.repo.dir) : t('changes.outsideHint')}
            >
              <span class="chev">{folded[s.key] ? '▸' : '▾'}</span>
              <span class="kind"><Icon name={s.repo ? 'branch' : 'file'} size={13} /></span>
              <span class="sname ellipsis" class:mono={!!s.repo}>{s.repo ? s.repo.dir : t('changes.outside')}</span>
              {#if s.repo?.branch}<span class="branch mono small ellipsis">{s.repo.branch}</span>{/if}
              <span class="spacer"></span>
              {#if s.count}<span class="count small">{s.count}</span>{/if}
            </button>
            {#if !folded[s.key]}
              <div class="group-body">
                {#if s.repo?.error}<p class="note err small" role="alert">{t('changes.repoError', { error: s.repo.error })}</p>{/if}
                {#if s.repo?.untrusted?.length}{@render untrustedNote(s.repo.dir, s.repo.untrusted)}{/if}
                {#each s.groups as g (g.dir)}
                  {#if g.dir}<div class="dir faint mono ellipsis" title={g.dir}>{g.dir}/</div>{/if}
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
          {tab.changes.showDuring ? '▾' : '▸'} {tn('changes.others', others.length)}
        </button>
        {#if tab.changes.showDuring}
          <div class="others-group">
            <label class="filter small" title={t('changes.copyDuringHint')}>
              <input type="checkbox" bind:checked={tab.changes.copyDuring} />
              {t('changes.copyDuring')}
            </label>
            {#each otherGroups as g (g.dir)}
              {#if g.dir}<div class="dir faint mono ellipsis" title={g.dir}>{g.dir}/</div>{/if}
              {#each g.files as f (f.path)}{@render fileRow(f)}{/each}
            {/each}
          </div>
        {/if}
      {/if}
    </div>
  </div>

  {#if current}
    <section class="view">
      {#key current.path}
        <header>
          <div
            class="head-row"
            bind:this={headRow}
            use:shed={{ max: () => (hasNotes ? 2 : 1), set: (n) => (shedding = { path: current.path, n }), excess: headExcess }}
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
              <button class="btn ghost small" class:icon={viewTight} onclick={() => copyPatch([current], 'file')} title={hint(viewTight, fileLabel, t('changes.copyHint'))} aria-label={fileLabel}>
                {#if viewTight}<Icon name={copied === 'file' ? 'check' : 'copy'} size={14} />{:else}{fileLabel}{/if}
              </button>
              <button
                class="btn ghost small"
                class:icon={viewTight}
                disabled={!canRevert}
                onclick={() => (confirming = current.path)}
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
      {#if confirming === current.path}
        <div class="confirm" role="alertdialog">
          <span class="confirm-text">
            {current.status === 'untracked' || current.status === 'added' ? t('changes.confirmTrash', { path: current.path }) : t('changes.confirmRevert', { path: current.path })}
            {#if current.status !== 'untracked' && current.status !== 'added' && current.status !== 'deleted'}{' '}{t('changes.confirmKeep')}{/if}
            {#if current.tool && !current.touched}<span class="confirm-note">{t('changes.revertNoteTool', { tool: current.tool })}</span>
            {:else if current.during}<span class="confirm-note">{t('changes.revertNoteDuring')}</span>{/if}
          </span>
          <span class="spacer"></span>
          <button class="btn" onclick={() => (confirming = null)}>{t('changes.cancel')}</button>
          <button class="btn danger" disabled={reverting || !canRevert || !diff?.print} onclick={() => revert(current.path, diff?.print ?? '')}>{t('changes.revert')}</button>
        </div>
      {/if}
      {#if failed?.path === current.path}<p class="note err small" role="alert">{failed.text}</p>{/if}
      <div class="body">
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
            {#each diff.lines as l, i (i)}
              <div class="dl" class:a={l.kind === '+'} class:d={l.kind === '-'} class:h={l.kind === '@'}>
                {#if l.num && current.status !== 'deleted' && newLineAt(diff.lines, i)}
                  <button class="ln open" title={t('editor.openLine')} onclick={(e) => openInEditor(current.path, newLineAt(diff!.lines, i), e)}>{l.num}</button>
                {:else}
                  <span class="ln">{l.num}</span>
                {/if}<span class="sg">{l.kind === ' ' || l.kind === '@' ? '' : l.kind}</span><span class="tx hljs">{@html html[i]}</span>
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
    background: var(--bg-elev);
    min-height: 0;
  }
  .side {
    width: clamp(220px, 18vw, 300px);
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .panel.wide .side {
    border-right: 1px solid var(--border-soft);
  }
  .view {
    width: clamp(320px, 34vw, 760px);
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
  /* the question takes what room the buttons leave, a long path broken anywhere */
  .confirm-text {
    flex: 1 1 16em;
    min-width: 0;
    overflow-wrap: anywhere;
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
  .section {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    min-width: 0;
    text-align: left;
    padding: 6px 8px;
    background: var(--bg-elev2);
    font-weight: 600;
  }
  .section[aria-expanded='true'] {
    border-bottom: 1px solid var(--border-soft);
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
  .agent {
    color: var(--text-dim);
    font-size: calc(8px * var(--ui-scale));
  }
  .by-tool {
    color: var(--text-dim);
    font-size: var(--fs-xs);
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
    font-size: var(--fs-xs);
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
  /* narrow, the buttons go under the question */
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
