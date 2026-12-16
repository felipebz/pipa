<!-- The kite's tail flowing: the "working" indicator. -->
<svg class="tail" viewBox="0 0 48 10" width="40" height="9" aria-hidden="true">
  <path d="M1 5 Q 7 0 13 5 T 25 5 T 37 5 T 47 5" />
</svg>

<style>
  .tail {
    flex: none;
    overflow: visible;
  }
  path {
    fill: none;
    stroke: var(--accent-2);
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-dasharray: 7 5;
    animation: drift 0.9s linear infinite;
  }
  @keyframes drift {
    to {
      stroke-dashoffset: -24;
    }
  }
</style>
