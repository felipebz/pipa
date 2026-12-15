<script lang="ts">
  // Small stroke icons (Lucide-style paths), so the UI does not depend on emoji fonts.
  let { name, size = 15 }: { name: 'folder' | 'edit' | 'panel' | 'plus'; size?: number } = $props()
  const paths: Record<string, string> = {
    folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
    edit: 'M12 20h9 M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
    panel: 'M3 5h18v14H3z M15 5v14',
    plus: 'M12 5v14 M5 12h14',
  }
</script>

<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  {#each paths[name].split(' M') as d, i (i)}
    <path d={i === 0 ? d : 'M' + d} />
  {/each}
</svg>
