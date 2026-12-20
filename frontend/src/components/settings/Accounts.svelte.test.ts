// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

// The Go side of the Accounts section: an omp profile's providers and the
// login waiting for the test to finish it.
const go = vi.hoisted(() => {
  const calls: unknown[][] = []
  let ui: ((req: unknown) => void) | null = null
  let login: { resolve: () => void; reject: (e: Error) => void } | null = null
  const state = {
    alpha: [] as { credentialId: number; label: string; detail: string; type: string; active: boolean }[],
    /** omp ends before it is ready, with nothing to start a model with */
    noModel: false,
  }
  let loginExit: (run: number, code: number) => void = () => {}
  const svc = {
    Profiles: async () => [
      { name: '', agentDir: '/home/u/.omp/agent' },
      { name: 'work', agentDir: '/home/u/.omp/profiles/work/agent' },
    ],
    LoginProviders: async (profile: string) => {
      calls.push(['LoginProviders', profile])
      if (state.noModel) throw new Error('omp failed to start: exit status 1\nNo default model selected. Use /login, set an API key environment variable.')
      return [
        { id: 'alpha', name: 'Alpha', available: true, authenticated: state.alpha.length > 0 },
        { id: 'gamma', name: 'Gamma', available: false, authenticated: false },
      ]
    },
    LoginAccounts: async (profile: string, provider: string) => (provider === 'alpha' ? state.alpha : []),
    Login: (profile: string, provider: string) => {
      calls.push(['Login', profile, provider])
      return new Promise<void>((resolve, reject) => (login = { resolve, reject }))
    },
    LoginRespond: async (r: unknown) => void calls.push(['LoginRespond', r]),
    Logout: async (profile: string, provider: string, id: number) => {
      calls.push(['Logout', profile, provider, id])
      state.alpha = state.alpha.filter((a) => a.credentialId !== id)
      return { remainingSource: 'ALPHA_API_KEY', signOutError: '' }
    },
    CloseAccounts: async () => {
      calls.push(['CloseAccounts'])
      login?.reject(new Error('omp exited: exit status 1'))
      login = null
    },
    OpenURL: async (url: string) => void calls.push(['OpenURL', url]),
    StartLogin: async (profile: string) => (calls.push(['StartLogin', profile]), 5),
    StopLogin: async () => void calls.push(['StopLogin']),
    SendLoginInput: async () => {},
  }
  return {
    calls,
    svc,
    state,
    emit: (req: unknown) => ui?.(req),
    exitLogin: (run: number, code: number) => loginExit(run, code),
    onLoginExit: (fn: (run: number, code: number) => void) => ((loginExit = fn), () => {}),
    onAccountsUi: (fn: (req: unknown) => void) => ((ui = fn), () => (ui = null)),
    finish: (error?: string) => {
      if (error) login?.reject(new Error(error))
      else {
        state.alpha.push({ credentialId: 1, label: 'user@example.test', detail: 'Pro plan', type: 'oauth', active: true })
        login?.resolve()
      }
      login = null
    },
  }
})
vi.mock('../../lib/bridge', () => ({ svc: go.svc, errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)), onAccountsUi: go.onAccountsUi, onLoginOutput: () => () => {}, onLoginExit: go.onLoginExit }))

import Settings from '../Settings.svelte'
import { accounts } from '../../lib/accounts.svelte'
import { loginTerm } from '../../lib/loginTerm.svelte'
import { setLocale } from '../../lib/i18n.svelte'

let cmp: Record<string, unknown> | null = null
let changed: string[] = []
let offChanged = () => {}

beforeEach(async () => {
  go.calls.length = 0
  go.state.alpha = []
  go.state.noModel = false
  changed = []
  setLocale('en')
  offChanged = accounts.onCredentialsChanged((p) => changed.push(p))
  cmp = mount(Settings, { target: document.body, props: { info: {}, section: 'accounts', profile: 'work', onClose: () => {} } })
  await settle()
})

afterEach(() => {
  if (cmp) unmount(cmp)
  cmp = null
  offChanged()
  document.body.innerHTML = ''
})

async function settle() {
  for (let i = 0; i < 5; i++) {
    await tick()
    await new Promise((r) => setTimeout(r, 0))
  }
  flushSync()
}

const provider = (name: string) => [...document.querySelectorAll('.provider')].find((p) => p.querySelector('.name')?.textContent === name) as HTMLElement
const button = (root: ParentNode, label: string) => [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === label) as HTMLButtonElement
const notice = () => document.querySelector('.notice')?.textContent

test("the providers of the tab's profile, the unavailable ones disabled", () => {
  expect(go.calls[0]).toEqual(['LoginProviders', 'work'])
  expect((document.getElementById('acc-profile') as HTMLSelectElement).value).toBe('work')
  expect(provider('Alpha').textContent).toContain('Not connected')
  expect(button(provider('Alpha'), 'Log in').disabled).toBe(false)
  expect(provider('Gamma').textContent).toContain('Unavailable')
  expect(button(provider('Gamma'), 'Log in').disabled).toBe(true)
})

test('a login opens the link, asks for the code and lists the new account', async () => {
  button(provider('Alpha'), 'Log in').click()
  await settle()
  expect(go.calls.at(-1)).toEqual(['Login', 'work', 'alpha'])
  expect(document.querySelector('.login')?.textContent).toContain('Logging in to Alpha')

  go.emit({ type: 'extension_ui_request', id: 'u1', method: 'open_url', url: 'https://login.example.test/authorize', launchUrl: 'http://127.0.0.1:1455/start', instructions: 'Paste the code shown.' })
  go.emit({ type: 'extension_ui_request', id: 'u2', method: 'notify', message: 'Waiting for the browser…' })
  await settle()
  // The short loopback link opens, and is the one to copy.
  expect(go.calls.at(-1)).toEqual(['OpenURL', 'http://127.0.0.1:1455/start'])
  expect(document.querySelector('.url code')?.textContent).toBe('http://127.0.0.1:1455/start')
  expect(document.querySelector('.login')?.textContent).toContain('Paste the code shown.')
  expect(document.querySelector('.login')?.textContent).toContain('Waiting for the browser…')

  go.emit({ type: 'extension_ui_request', id: 'u3', method: 'input', title: 'Paste the authorization code', placeholder: 'code' })
  await settle()
  const field = document.getElementById('acc-input') as HTMLInputElement
  expect(document.querySelector('.input label')?.textContent).toBe('Paste the authorization code')
  field.value = 'code-123'
  field.dispatchEvent(new Event('input', { bubbles: true }))
  ;(document.querySelector('.input') as HTMLFormElement).requestSubmit()
  await settle()
  expect(go.calls.at(-1)).toEqual(['LoginRespond', { id: 'u3', value: 'code-123' }])

  go.finish()
  await settle()
  expect(document.querySelector('.login')).toBeNull()
  expect(notice()).toBe('Logged in to Alpha.')
  expect(provider('Alpha').textContent).toContain('Connected')
  expect(provider('Alpha').querySelector('.account')?.textContent).toContain('user@example.test')
  expect(changed).toEqual(['work'])
})

test("a failed login shows omp's message as it is", async () => {
  button(provider('Alpha'), 'Log in').click()
  await settle()
  go.finish("Provider 'alpha' requires secret input, which is not supported in RPC mode. Use the terminal UI to log in.")
  await settle()
  expect(notice()).toBe("Provider 'alpha' requires secret input, which is not supported in RPC mode. Use the terminal UI to log in.")
  expect(changed).toEqual([])
})

test('cancelling ends the process and says nothing of the failure it brings', async () => {
  button(provider('Alpha'), 'Log in').click()
  await settle()
  button(document.querySelector('.login')!, 'Cancel').click()
  await settle()
  expect(go.calls.at(-1)).toEqual(['CloseAccounts'])
  expect(document.querySelector('.login')).toBeNull()
  expect(notice()).toBeUndefined()
})

test('a logout says what still connects the provider', async () => {
  go.state.alpha = [{ credentialId: 7, label: 'user@example.test', detail: '', type: 'oauth', active: true }]
  await accounts.load()
  flushSync()
  button(provider('Alpha'), 'Log out').click()
  await settle()
  expect(go.calls.at(-2)).toEqual(['Logout', 'work', 'alpha', 7])
  expect(notice()).toBe('Alpha is still connected through ALPHA_API_KEY.')
  expect(changed).toEqual(['work'])
})

test("a connected provider of the tab's profile opens its usage in the tab; not one of another profile", async () => {
  unmount(cmp!)
  const shown: unknown[] = []
  cmp = mount(Settings, { target: document.body, props: { info: {}, section: 'accounts', profile: 'work', onUsage: (p: { id: string; name: string }) => shown.push(p), onClose: () => {} } })
  go.state.alpha = [{ credentialId: 7, label: 'user@example.test', detail: '', type: 'oauth', active: true }]
  await settle()
  expect(button(provider('Gamma'), 'Usage')).toBeUndefined()
  button(provider('Alpha'), 'Usage').click()
  expect(shown).toEqual([{ id: 'alpha', name: 'Alpha' }])

  const select = document.getElementById('acc-profile') as HTMLSelectElement
  select.value = ''
  select.dispatchEvent(new Event('change', { bubbles: true }))
  await settle()
  expect(button(provider('Alpha'), 'Usage')).toBeUndefined()
})

test('another profile lists its own providers; closing the dialog ends the process', async () => {
  const select = document.getElementById('acc-profile') as HTMLSelectElement
  select.value = ''
  select.dispatchEvent(new Event('change', { bubbles: true }))
  await settle()
  expect(go.calls.at(-1)).toEqual(['LoginProviders', ''])
  unmount(cmp!)
  cmp = null
  expect(go.calls.at(-1)).toEqual(['CloseAccounts'])
})

test('with no model to start omp with, the section shows its words and a login that reads the providers again once it ended well', async () => {
  go.state.noModel = true
  accounts.open('work')
  await settle()
  expect(document.querySelector('.notice.error')?.textContent).toContain('No default model selected. Use /login, set an API key environment variable.')
  expect(document.querySelector('.provider')).toBeNull()
  button(document.body, 'Log in to an account').click()
  await settle()
  expect(go.calls.at(-1)).toEqual(['StartLogin', 'work'])
  expect(loginTerm.open).toBe(true)

  go.state.noModel = false
  go.calls.length = 0
  go.exitLogin(5, 0)
  await settle()
  expect(loginTerm.open).toBe(false)
  expect(go.calls).toContainEqual(['LoginProviders', 'work'])
  expect(provider('Alpha')).toBeDefined()
})
