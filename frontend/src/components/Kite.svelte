<script lang="ts">
  // flying: the "working" indicator, swaying on its line.
  let { size = 16, flying = false }: { size?: number; flying?: boolean } = $props()
</script>

<!-- Same drawing as the app icon (build/appicon.svg): tilted, two-tone sail. -->
<svg class="kite" class:flying width={size} height={size * 1.5} viewBox="0 0 16 24" aria-hidden="true">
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

  /* Pivots on the bridle, where the line would hold it. Uneven steps read as gusts of wind. */
  .flying {
    transform-origin: 50% 30%;
    animation: sway 2.2s ease-in-out infinite;
  }
  .flying .tail {
    transform-box: fill-box;
    transform-origin: 50% 0;
    animation: flutter 0.45s ease-in-out infinite alternate;
  }
  @keyframes sway {
    0%,
    100% {
      transform: translate(0, 0) rotate(-16deg);
    }
    22% {
      transform: translate(10%, -10%) rotate(6deg);
    }
    40% {
      transform: translate(14%, -4%) rotate(20deg);
    }
    55% {
      transform: translate(4%, -16%) rotate(2deg);
    }
    78% {
      transform: translate(-10%, -6%) rotate(-22deg);
    }
  }
  @keyframes flutter {
    from {
      transform: skewX(-28deg) scaleY(0.92);
    }
    to {
      transform: skewX(28deg) scaleY(1.06);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .flying,
    .flying .tail {
      animation: none;
    }
  }
</style>
