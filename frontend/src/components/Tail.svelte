<script lang="ts">
  import { motion } from '../lib/motion.svelte'
</script>

<!-- The kite's tail flowing: the "working" indicator. Dashed even when still, with reduced motion. -->
<svg class={['tail', { loop: !motion.reduced }]} viewBox="0 0 48 10" width="40" height="9" aria-hidden="true">
  <path d="M1 5 Q 7 0 13 5 T 25 5 T 37 5 T 47 5" />
</svg>

<style>
  .tail {
    flex: none;
    overflow: visible;
  }
  path {
    fill: none;
    stroke: var(--running);
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-dasharray: 7 5;
  }
  /* In steps of 100 ms, as everything that loops (see pulse in style.css). */
  .loop path {
    animation: drift 0.9s steps(9) infinite;
  }
  @keyframes drift {
    to {
      stroke-dashoffset: -24;
    }
  }
</style>
