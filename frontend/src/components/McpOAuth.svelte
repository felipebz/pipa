<script lang="ts">
  // The oauth client of an http or sse server whose app is already registered
  // with the provider: omp then does not register one itself. Written to the
  // server's entry in mcp.json; the secret as it is, which omp reads as it is.
  import { t } from '../lib/i18n.svelte'
  import type { OAuthForm } from '../lib/mcp'

  let { oauth = $bindable() }: { oauth: OAuthForm } = $props()
</script>

<div class="oauth">
  <label class="f">
    <span>{t('mcp.oauthClientId')}</span>
    <input class="in mono" bind:value={oauth.clientId} autocomplete="off" spellcheck="false" />
  </label>
  <div class="f">
    <label for="mcp-oauth-secret">{t('mcp.oauthClientSecret')}</label>
    <div class="pick">
      <input id="mcp-oauth-secret" class="in mono" type={oauth.show ? 'text' : 'password'} bind:value={oauth.clientSecret} autocomplete="off" spellcheck="false" />
      <button class="btn ghost" aria-pressed={oauth.show} onclick={() => (oauth.show = !oauth.show)}>{t(oauth.show ? 'mcp.pairHide' : 'mcp.pairShow')}</button>
    </div>
    <span class="faint hint">{t('mcp.oauthSecretNote')}</span>
  </div>
  <label class="f">
    <span>{t('mcp.oauthScope')}</span>
    <input class="in mono" bind:value={oauth.scope} placeholder={'read write'} autocomplete="off" spellcheck="false" />
  </label>
  <div class="two">
    <label class="f grow">
      <span>{t('mcp.oauthRedirectUri')}</span>
      <input class="in mono" bind:value={oauth.redirectUri} placeholder={'http://localhost:8765/callback'} autocomplete="off" spellcheck="false" />
    </label>
    <label class="f port">
      <span>{t('mcp.oauthCallbackPort')}</span>
      <input class="in mono" inputmode="numeric" bind:value={oauth.callbackPort} placeholder={'8765'} autocomplete="off" />
    </label>
  </div>
  <span class="faint hint">{t('mcp.oauthRedirectNote')}</span>
  <details class="more">
    <summary>{t('mcp.oauthMore')}</summary>
    <label class="f">
      <span>{t('mcp.oauthCallbackPath')}</span>
      <input class="in mono" bind:value={oauth.callbackPath} placeholder={'/callback'} autocomplete="off" spellcheck="false" />
    </label>
    <label class="f">
      <span>{t('mcp.oauthPrompt')}</span>
      <input class="in mono" bind:value={oauth.prompt} placeholder={'consent'} autocomplete="off" spellcheck="false" />
      <span class="faint hint">{t('mcp.oauthPromptNote')}</span>
    </label>
  </details>
</div>

<style>
  .oauth {
    display: flex;
    flex-direction: column;
    gap: 8px;
    font-size: var(--fs-sm);
    padding-top: 6px;
  }
  .f {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .two {
    display: flex;
    gap: 8px;
  }
  .grow {
    flex: 1;
    min-width: 0;
  }
  .port {
    flex: 0 0 110px;
  }
  .pick {
    display: flex;
    gap: 6px;
  }
  .pick .in {
    flex: 1;
    min-width: 0;
  }
  .in {
    background: var(--bg-elev);
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    color: var(--text);
    padding: 5px 8px;
  }
  .in:focus-visible {
    outline: 1px solid var(--focus-ring);
  }
  .hint {
    font-size: var(--fs-xs);
  }
  .more {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .more summary {
    cursor: pointer;
    color: var(--text-dim);
    margin-bottom: 6px;
  }
</style>
