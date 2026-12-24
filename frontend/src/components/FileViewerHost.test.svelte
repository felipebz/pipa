<script lang="ts">
  // The viewer as App shows it, for the tests.
  import { viewer } from '../lib/viewer.svelte'
  import FileViewer from './FileViewer.svelte'
</script>

{#if viewer.file}<FileViewer file={viewer.file} />{/if}
