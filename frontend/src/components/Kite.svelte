<script lang="ts">
  import { motion } from '../lib/motion.svelte'

  // flying: the "working" indicator, swaying on its line unless the system asks for
  // reduced motion. Always the kite's own orange: the state shows in the marks beside it.
  // icon: the app icon's drawing (build/appicon.svg), folded ribbon for a tail; for the logo.
  let { size = 16, flying = false, icon = false }: { size?: number; flying?: boolean; icon?: boolean } = $props()
</script>

<!-- A tilted sail split in two tones, and its tail. No spars: at the sizes the app draws
     it, they blur the sail into a smudge. -->
<svg class="kite" class:flying class:loop={flying && !motion.reduced} width={size} height={size * 1.5} viewBox="0 0 16 24" aria-hidden="true">
  <g transform="rotate(-14 8 12)">
    {#if icon}
      <!-- Same paths as build/appicon.svg; drawn first, so the sail covers the knot. -->
      <path class="fold" d="M8.26 14.82 C8.09 16.56 6.13 18.32 6.36 19.15 L5.1 18.22 C4.78 17.22 7.02 16.53 7.79 14.82 Z" />
      <path class="fold" d="M8.52 19.96 C8.92 21.5 6.41 22.32 5.56 23.72 L6.77 23.33 L7.18 24.04 C7.69 22.78 10.34 21.9 10.04 20.72 Z" />
      <path class="ribbon" d="M5.11 17.86 C5.44 17.06 9.94 19.26 10.05 20.78 Q10.11 21.1 9.74 21.57 C9.27 20.67 4.65 19.72 5.11 17.86 Z" />
    {/if}
    <path class="sail" d="M8 0.5 L14.5 6.5 L8 15.5 L1.5 6.5 Z" />
    <path class="shade" d="M8 0.5 L14.5 6.5 L8 15.5 Z" />
    {#if !icon}<path class="tail" d="M8 15.5 q -3 2 0 4 t 0 4" />{/if}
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
  .ribbon {
    fill: var(--accent-2);
  }
  .fold {
    fill: #27968b;
  }
  .tail {
    fill: none;
    stroke: var(--accent-2);
    stroke-width: 2;
    stroke-linecap: round;
  }

  /* Pivots on the bridle, where the line would hold it. Uneven steps read as gusts of wind. */
  .loop {
    transform-origin: 50% 30%;
    animation: sway 2.2s ease-in-out infinite;
  }
  .loop .tail {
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
</style>
