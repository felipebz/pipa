// The settings' Accounts section: a profile's OAuth providers, logging in and
// out. The Go side runs a short-lived omp for it (no tab, no session), which
// ends when the dialog closes or a login is cancelled.
import { errorText, onAccountsUi, svc } from './bridge'
import type { LoginAccount, LoginProvider } from '../../bindings/github.com/felipebz/pipa/internal/agent'
import { t } from './i18n.svelte'

export interface ProviderRow extends LoginProvider {
  accounts: LoginAccount[]
}

/** A login in progress and the steps omp sent for it. */
export interface LoginFlow {
  provider: string
  name: string
  /** the page to sign in at: the short loopback link when omp gives one */
  url?: string
  /** the browser could not be opened: the link must be copied */
  openFailed?: boolean
  instructions?: string
  progress?: string
  /** omp waits for this answer: the code or address the provider shows */
  input?: { id: string; title: string; placeholder?: string }
}

export interface Notice {
  level: 'info' | 'warning' | 'error'
  text: string
}

type Listener = (profile: string) => void

/** The extension_ui_request frames a login sends. */
interface LoginStep {
  id: string
  method: string
  url?: string
  launchUrl?: string
  instructions?: string
  message?: string
  title?: string
  placeholder?: string
}

class AccountsState {
  profile = $state('')
  providers = $state<ProviderRow[]>([])
  loading = $state(false)
  /** the list could not be read */
  error = $state('')
  login = $state<LoginFlow | null>(null)
  /** what the last login or logout has to say */
  notice = $state<Notice | null>(null)
  /** the credential being logged out */
  leaving = $state<number | null>(null)
  private seq = 0
  /** counts logins: one cancelled or replaced has nothing more to say */
  private loginSeq = 0
  private readonly listeners = new Set<Listener>()
  private off: (() => void) | null = null

  /** Shows profile's providers; the omp behind them starts on the first call. */
  open(profile: string) {
    this.off ??= onAccountsUi((req) => this.step(req))
    this.profile = profile
    void this.load()
  }

  /** Ends the omp process, and a login in progress with it. */
  close() {
    if (!this.off) return
    this.off()
    this.off = null
    this.seq++
    this.loginSeq++
    this.login = null
    this.notice = null
    this.providers = []
    void svc.CloseAccounts()
  }

  async setProfile(profile: string) {
    if (profile === this.profile) return
    if (this.login) await this.cancel()
    this.profile = profile
    this.providers = []
    this.notice = null
    await this.load()
  }

  /** Called after a login or logout changed a profile's credentials. */
  onCredentialsChanged(fn: Listener): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  async load() {
    const mine = ++this.seq
    const profile = this.profile
    this.loading = true
    try {
      const list = (await svc.LoginProviders(profile)) ?? []
      const rows = await Promise.all(
        list.map(async (p) => ({ ...p, accounts: p.authenticated ? ((await svc.LoginAccounts(profile, p.id)) ?? []) : [] })),
      )
      if (mine !== this.seq) return
      // omp lists a hundred of them: the connected ones first, the unavailable last.
      const rank = (p: LoginProvider) => (p.authenticated ? 0 : p.available ? 1 : 2)
      this.providers = rows.toSorted((a, b) => rank(a) - rank(b))
      this.error = ''
    } catch (e) {
      if (mine === this.seq) this.error = errorText(e)
    } finally {
      if (mine === this.seq) this.loading = false
    }
  }

  async start(p: LoginProvider) {
    if (this.login) return
    const profile = this.profile
    const mine = ++this.loginSeq
    this.notice = null
    this.login = { provider: p.id, name: p.name }
    try {
      await svc.Login(profile, p.id)
      if (mine !== this.loginSeq) return
      this.notice = { level: 'info', text: t('accounts.loggedIn', { provider: p.name }) }
      this.changed(profile)
    } catch (e) {
      if (mine === this.loginSeq) this.notice = { level: 'error', text: errorText(e) }
    } finally {
      if (mine === this.loginSeq) this.login = null
    }
  }

  /** A step of the login running, as omp sent it. */
  private step(req: LoginStep) {
    const login = this.login
    if (!login) return
    switch (req.method) {
      case 'open_url':
        login.url = req.launchUrl || req.url || undefined
        login.instructions = req.instructions || undefined
        this.openLink()
        break
      case 'notify':
        login.progress = req.message
        break
      case 'input':
        login.input = { id: req.id, title: req.title ?? '', placeholder: req.placeholder || undefined }
        break
    }
  }

  /** Opens the login's link in the browser; when it cannot, the link is to be copied. */
  openLink() {
    const login = this.login
    if (!login?.url) return
    svc.OpenURL(login.url).then(
      () => (login.openFailed = false),
      () => (login.openFailed = true),
    )
  }

  async answer(value: string) {
    const input = this.login?.input
    if (!input) return
    this.login!.input = undefined
    try {
      await svc.LoginRespond({ id: input.id, value })
    } catch (e) {
      this.notice = { level: 'error', text: errorText(e) }
    }
  }

  async cancel() {
    if (!this.login) return
    this.loginSeq++
    this.login = null
    await svc.CloseAccounts()
  }

  async logout(p: ProviderRow, a: LoginAccount) {
    const profile = this.profile
    this.leaving = a.credentialId
    this.notice = null
    try {
      const r = await svc.Logout(profile, p.id, a.credentialId)
      if (r.remainingSource) this.notice = { level: 'warning', text: t('accounts.stillConnected', { provider: p.name, source: r.remainingSource }) }
      else this.notice = { level: 'info', text: t('accounts.loggedOut', { provider: p.name, account: a.label }) }
      if (r.signOutError) this.notice = { level: 'warning', text: `${this.notice.text} ${t('accounts.signOutFailed', { error: r.signOutError })}` }
      this.changed(profile)
    } catch (e) {
      this.notice = { level: 'error', text: errorText(e) }
    } finally {
      this.leaving = null
    }
  }

  private changed(profile: string) {
    for (const fn of this.listeners) fn(profile)
    if (profile === this.profile) void this.load()
  }
}

export const accounts = new AccountsState()
