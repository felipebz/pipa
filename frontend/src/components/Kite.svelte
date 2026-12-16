<script lang="ts">
  let { size = 16 }: { size?: number } = $props()
</script>

<!-- Same drawing as the app icon (build/appicon.svg): tilted, two-tone sail. -->
<svg class="kite" width={size} height={size * 1.5} viewBox="0 0 16 24" aria-hidden="true">
  <g transform="rotate(-18 8 12)">
    <path class="sail" d="M8 1 L14 6.5 L8 15 L2 6.5 Z" />
    <path class="shade" d="M8 1 L14 6.5 L8 6.5 Z M8 15 L2 6.5 L8 6.5 Z" />
    <path class="spar" d="M8 1 V15 M2 6.5 H14" />
    <path class="tail" d="M8 15 q -3 2 0 4 t 0 4" />
  </g>
</svg>

<style>
  .kite {
    flex: none;
    overflow: visible;
  }
  .sail {
    fill: var(--accent);
  }
  .shade {
    fill: var(--accent-deep);
  }
  .spar {
    stroke: var(--accent-ink);
    stroke-width: 0.8;
  }
  .tail {
    fill: none;
    stroke: var(--accent-2);
    stroke-width: 1.2;
    stroke-linecap: round;
  }
</style>
