<script lang="ts">
  // One of omp's on/off settings, kept in the config of a profile: off limits
  // until read, and omp's own words when it cannot read or write it.
  import { onMount } from 'svelte'
  import { errorText } from '../../lib/bridge'
  import Row from './Row.svelte'

  let { id, label, description, read, write }: { id: string; label: string; description: string; read: () => Promise<boolean>; write: (on: boolean) => Promise<void> } = $props()

  /** null until read */
  let value = $state<boolean | null>(null)
  let error = $state('')

  onMount(() => {
    read().then(
      (on) => (value = on),
      (e) => (error = errorText(e)),
    )
  })

  async function set(on: boolean) {
    error = ''
    value = on
    try {
      await write(on)
    } catch (e) {
      error = errorText(e)
      value = !on
    }
  }
</script>

<Row {id} {label} {description}>
  {#snippet extra()}
    {#if error}<p class="error">{error}</p>{/if}
  {/snippet}
  <input {id} type="checkbox" checked={value ?? false} disabled={value === null} onchange={(e) => void set(e.currentTarget.checked)} />
</Row>

<style>
  .error {
    margin: 4px 0 0;
    color: var(--err);
    font-size: var(--fs-sm);
  }
</style>
