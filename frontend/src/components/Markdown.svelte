<script lang="ts">
  import { renderMarkdown, markdownClick } from '../lib/markdown'
  import { svc } from '../lib/bridge'

  let { text }: { text: string } = $props()
  const html = $derived(renderMarkdown(text ?? ''))
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="md selectable" onclick={(e) => markdownClick(e, (u) => svc.OpenURL(u))}>{@html html}</div>
