<script lang="ts">
  // The triangle of what opens and folds. Drawn, like the icons: no font of the app has all three to its size.
  let { to = 'down' }: { to?: 'down' | 'right' | 'up' } = $props()
  const shapes = { down: 'M0 1.5h10L5 10z', right: 'M1 0v10L9.5 5z', up: 'M0 10h10L5 1.5z' }
</script>

<svg viewBox="0 0 10 10" aria-hidden="true"><path d={shapes[to]} /></svg>

<style>
  svg {
    width: 0.55em;
    height: 0.55em;
    margin: 0 0.1em;
    flex: none;
    fill: currentColor;
  }
</style>
