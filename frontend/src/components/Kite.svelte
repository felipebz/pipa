<script lang="ts">
  import { motion } from '../lib/motion.svelte'
  import flyingKite from '../assets/kite-flying.svg'

  // flying: the "working" indicator, swaying on its line unless the system asks for
  // reduced motion. Always the kite's own orange: the state shows in the marks beside it.
  let { size = 16, flying = false }: { size?: number; flying?: boolean } = $props()
</script>

<!-- The app icon's drawing (build/appicon.svg): a tilted sail split in two tones and a folded
     two-tone ribbon for a tail. No spars: at the sizes the app draws it, they blur the sail into
     a smudge. The ribbon is drawn first, so the sail covers where it is tied. -->
{#if flying && !motion.reduced}
  <!-- An image, not this drawing animated by the page: WebKitGTK draws much of the window again, at
       the screen's rate, for a transform that moves in the page. It has 5 units of room on each side. -->
  <img
    class="kite flying loop"
    src={flyingKite}
    style:width="{(size * 26) / 16}px"
    style:height="{(size * 34) / 16}px"
    style:margin="{(size * -5) / 16}px"
    alt=""
    draggable="false"
  />
{:else}
  <svg class={['kite', { flying }]} width={size} height={size * 1.5} viewBox="0 0 16 24" aria-hidden="true">
    <g transform="rotate(-14 8 12)">
      <path class="fold" d="M8.26 14.82 C8.09 16.56 6.13 18.32 6.36 19.15 L5.1 18.22 C4.78 17.22 7.02 16.53 7.79 14.82 Z" />
      <path class="fold" d="M8.52 19.96 C8.92 21.5 6.41 22.32 5.56 23.72 L6.77 23.33 L7.18 24.04 C7.69 22.78 10.34 21.9 10.04 20.72 Z" />
      <path class="ribbon" d="M5.11 17.86 C5.44 17.06 9.94 19.26 10.05 20.78 Q10.11 21.1 9.74 21.57 C9.27 20.67 4.65 19.72 5.11 17.86 Z" />
      <path class="sail" d="M8 0.5 L14.5 6.5 L8 15.5 L1.5 6.5 Z" />
      <path class="shade" d="M8 0.5 L14.5 6.5 L8 15.5 Z" />
    </g>
  </svg>
{/if}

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
</style>
