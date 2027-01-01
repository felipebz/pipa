<script lang="ts">
  // Text with the files it names at a line (compiler errors, test failures)
  // as links to open them there; only those the Go side finds become links.
  // omp's own files (local://3.log) are links too, where omp says where they are.
  // urls: its web addresses are links as well; files: false for the files it names to be text.
  import { getContext } from 'svelte'
  import { conversationLinks, type ConversationLinks, type FoundPath } from '../lib/markdown'
  import { findFileRefs, findUrls, type FoundRef, type FoundUrl } from '../lib/filerefs'
  import { fileHint } from '../lib/open'
  import { findLocals, localFile, type FoundLocal } from '../lib/localFiles.svelte'

  let { text, urls = false, files: named = true }: { text: string; urls?: boolean; files?: boolean } = $props()
  const conversation = getContext<ConversationLinks | undefined>(conversationLinks)
  // Output can be long: the first references are enough to act on.
  const refs = $derived(conversation && named ? findFileRefs(text).slice(0, 200) : [])
  const locals = $derived(findLocals(text).slice(0, 200))
  const local = $derived(locals.length > 0 && !!conversation?.takesLocal?.())
  let files = $state.raw<Map<string, FoundPath>>(new Map())
  $effect(() => {
    const paths = refs.map((r) => r.path)
    if (!paths.length) return
    let stale = false
    void conversation!.existing(paths).then((found) => !stale && (files = found))
    return () => (stale = true)
  })
  const parts = $derived.by(() => {
    const out: (string | FoundRef | FoundUrl | FoundLocal)[] = []
    const found: (FoundRef | FoundUrl | FoundLocal)[] = refs.filter((r) => files.get(r.path)?.dir === false)
    if (urls) found.push(...findUrls(text).slice(0, 200))
    if (local) found.push(...locals)
    let at = 0
    for (const r of found.sort((a, b) => a.index - b.index)) {
      if (r.index < at) continue
      out.push(text.slice(at, r.index), r)
      at = r.index + r.length
    }
    out.push(text.slice(at))
    return out
  })
</script>

{#each parts as p, i (i)}{#if typeof p === 'string'}{p}{:else if 'url' in p}<a class="ref" href={p.url}>{p.url}</a>{:else if 'local' in p}<button class="ref" title={fileHint(localFile(p.local).file)} onclick={(e) => conversation!.openLocal!(p.local, e)}>{p.local}</button>{:else}<button class="ref" title={`${files.get(p.path)?.path}\n${fileHint(p.path)}`} onclick={(e) => conversation!.open(p.path, p, e, files.get(p.path)?.base)}>{text.slice(p.index, p.index + p.length)}</button>{/if}{/each}

<style>
  .ref {
    font: inherit;
    color: inherit;
    text-decoration: underline dotted;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .ref:hover {
    color: var(--hover-fg);
    text-decoration-style: solid;
  }
</style>
