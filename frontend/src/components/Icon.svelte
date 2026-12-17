<script lang="ts">
  // Small stroke icons (Lucide-style paths), so the UI does not depend on emoji fonts.
  let { name, size = 15 }: { name: 'folder' | 'file' | 'edit' | 'panel' | 'plus' | 'paperclip' | 'trash'; size?: number } = $props()
  const paths: Record<string, string> = {
    folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
    file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5',
    edit: 'M12 20h9 M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
    panel: 'M3 5h18v14H3z M15 5v14',
    plus: 'M12 5v14 M5 12h14',
    paperclip: 'M21.4 11.1l-9.2 9.2a6 6 0 0 1-8.5-8.5l8.6-8.6a4 4 0 1 1 5.7 5.7l-8.6 8.6a2 2 0 0 1-2.8-2.8l8.5-8.5',
    trash: 'M3 6h18 M8 6V4h8v2 M6 6l1 14h10l1-14 M10 11v5 M14 11v5',
  }
</script>

<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  {#each paths[name].split(' M') as d, i (i)}
    <path d={i === 0 ? d : 'M' + d} />
  {/each}
</svg>
