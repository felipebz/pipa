import { describe, expect, test, vi } from 'vitest'
import { amountNote, byAccount, limitText, parseResetList, parseUsageReport, resetWhen, sameProvider, usageLimitOf } from './usage'
import { usageText as fixture } from './__fixtures__/usage'

vi.mock('./i18n.svelte', () => ({
  t: (key: string, p?: Record<string, unknown>) => (p ? `${key}(${Object.values(p).join(',')})` : key),
  i18n: { locale: 'en-GB' },
}))

describe('/usage report', () => {
  test('reads each provider, its limits with their share, window and reset, and the account in use', () => {
    const r = parseUsageReport(fixture('usage-multi.txt'))
    if (r.kind !== 'providers') throw new Error(r.kind)
    expect(r.age).toBe('3m')
    expect(r.providers.map((p) => p.name)).toEqual(['Anthropic', 'GitHub Copilot', 'Google AI Ultra'])
    const [claude, copilot, ultra] = r.providers
    expect(claude.models).toEqual(['anthropic/claude-opus-5', 'anthropic/claude-sonnet-5'])
    expect(claude.notes).toEqual(['Limits are shared with claude.ai.'])
    expect(claude.resets).toEqual([
      { account: 'first@example.test', text: '1 saved rate-limit reset — available', details: ['soonest expires in 12d (2026-12-30)'] },
    ])
    expect(claude.limits).toEqual([
      {
        title: 'Session',
        window: '5 hours',
        account: 'first@example.test',
        amount: '83.00% used (17.0% left)',
        fraction: 0.83,
        inUse: true,
        reset: { label: 'resets', left: '2h', ms: 2 * 3_600_000, unit: 'h' },
        models: [],
        notes: [],
      },
      {
        title: 'Weekly',
        window: '7 days',
        account: 'first@example.test',
        amount: '41.00% used (59.0% left)',
        fraction: 0.41,
        inUse: true,
        reset: { label: 'resets', left: '4d', ms: 4 * 86_400_000, unit: 'd' },
        models: [
          { name: 'claude-opus-5', percent: 70 },
          { name: 'claude-sonnet-5', percent: 30 },
        ],
        notes: [],
      },
      {
        title: 'Session',
        window: '5 hours',
        account: 'second@example.test (Team)',
        amount: '5.00% used (95.0% left)',
        fraction: 0.05,
        inUse: false,
        reset: { label: 'resets', left: '4h', ms: 4 * 3_600_000, unit: 'h' },
        models: [],
        notes: ['Extra usage on'],
      },
    ])
    // A provider's own word for the reset; amounts without a share draw no bar.
    expect(copilot.limits.map((l) => [l.title, l.amount, l.fraction, l.reset?.label, l.reset?.left])).toEqual([
      ['Premium requests', '120.00 requests used', undefined, 'renews', '9d'],
      ['Credits', '$12.50 left', undefined, undefined, undefined],
    ])
    // An allowance's bar has no percent: the share comes from its amount.
    expect(ultra.limits[0]).toMatchObject({ title: 'Allowance', window: undefined, amount: '37.5% used (62.5% remaining)', fraction: 0.375, inUse: false })
    expect(r.extra).toEqual(['Session spend', 'AI credits (reported): 4.2500'])
  })

  test('reads accounts that report no limits, and a spent limit', () => {
    const r = parseUsageReport(fixture('usage-no-limits.txt'))
    if (r.kind !== 'providers') throw new Error(r.kind)
    expect(r.age).toBe('30s')
    expect(r.providers.map((p) => [p.name, p.empty, p.limits.length])).toEqual([
      ['Anthropic', [], 1],
      ['Z.ai', ['first@example.test'], 0],
    ])
    expect(r.providers[0].limits[0]).toMatchObject({ account: 'second@example.test', fraction: 1, window: undefined, inUse: false, reset: { left: '40m' } })
  })

  test('without a provider that reports usage, says so: the session section has the tokens', () => {
    expect(parseUsageReport(fixture('usage-local.txt'))).toEqual({ kind: 'local' })
  })

  test('a format it does not know comes back whole, never as nothing', () => {
    const text = fixture('usage-unknown.txt')
    expect(parseUsageReport(text)).toEqual({ kind: 'raw', raw: text })
    expect(parseUsageReport('Google AI Ultra: Usage temporarily unavailable')).toEqual({ kind: 'raw', raw: 'Google AI Ultra: Usage temporarily unavailable' })
    // A limit cut short (no bar) is not a limit.
    const cut = '```\nUsage\n\nAnthropic\n- Session\n  first@example.test: 5.00% used (95.0% left)\n```'
    expect(parseUsageReport(cut)).toEqual({ kind: 'raw', raw: cut })
  })
})

describe('/usage reset listing', () => {
  test('gives each account its target, its counts and whether the session uses it', () => {
    expect(parseResetList(fixture('usage-resets.txt'))).toEqual([
      { label: 'first@example.test', provider: 'Anthropic', target: 'anthropic/3', saved: 1, usable: 1, detail: '1 saved, 1 usable now, expires 2026-12-30T00:00:00Z', active: true },
      { label: 'third@example.test', provider: 'OpenAI Codex', target: 'openai-codex/12', saved: 2, usable: 0, detail: '2 saved, 0 usable now (cooldown until 2026-12-19T08:00:00Z)', active: false },
      { label: 'second@example.test · Team', provider: 'Anthropic', target: 'anthropic/7', saved: 0, usable: 0, detail: '0 saved, 0 usable now', active: false },
    ])
  })

  test('is not read from anything else', () => {
    expect(parseResetList('No provider accounts found. Use /login to add one.')).toBeNull()
    expect(parseResetList('Saved rate-limit resets:\n- first@example.test: 1 saved')).toBeNull()
  })
})

test("a provider's limits by account, each named once; amounts that only repeat the percent left out", () => {
  const r = parseUsageReport(fixture('usage-multi.txt'))
  if (r.kind !== 'providers') throw new Error(r.kind)
  const [claude, copilot, ultra] = r.providers
  expect(byAccount(claude.limits).map((g) => [g.account, g.inUse, g.limits.map((l) => l.title)])).toEqual([
    ['first@example.test', true, ['Session', 'Weekly']],
    ['second@example.test (Team)', false, ['Session']],
  ])
  expect(claude.limits.map(amountNote)).toEqual([undefined, undefined, undefined])
  expect(ultra.limits.map(amountNote)).toEqual([undefined])
  expect(copilot.limits.map(amountNote)).toEqual(['120.00 requests used', '$12.50 left'])
})

test("a report's provider is found from the login list's name or id", () => {
  expect(sameProvider('Anthropic', { id: 'anthropic', name: 'Anthropic (Claude Pro/Max)' })).toBe(true)
  expect(sameProvider('OpenAI Codex', { id: 'openai-codex', name: 'ChatGPT Plus/Pro (Codex Subscription)' })).toBe(true)
  expect(sameProvider('Google AI Ultra', { id: 'google-ai-ultra', name: 'Sign in with Google (AI Ultra)' })).toBe(true)
  expect(sameProvider('Z.ai', { id: 'z-ai', name: 'Z.ai' })).toBe(true)
  expect(sameProvider('Anthropic', { id: 'openai-codex', name: 'ChatGPT Plus/Pro (Codex Subscription)' })).toBe(false)
  expect(sameProvider('Codex', { id: 'openai-codex', name: 'ChatGPT Plus/Pro (Codex Subscription)' })).toBe(false)
})

describe('limit state', () => {
  const now = new Date(2026, 11, 18, 12, 0)
  const at = (h: number, m: number) => new Date(2026, 11, 18, h, m).getTime() / 1000

  test('takes only the shapes get_state gives', () => {
    expect(usageLimitOf(undefined)).toBeNull()
    expect(usageLimitOf({ stage: 'low_priority' })).toBeNull()
    expect(usageLimitOf({ stage: 'other', resetsAtSec: 1 })).toBeNull()
    expect(usageLimitOf({ stage: 'low_priority', resetsAtSec: 5, allowanceLeftPercent: 62 })).toEqual({ stage: 'low_priority', resetsAtSec: 5, allowanceLeftPercent: 62 })
    expect(usageLimitOf({ stage: 'wrap_up', extraUsage: true })).toEqual({ stage: 'wrap_up', extraUsage: true, resetsAtSec: undefined })
  })

  test('says until when, in local time, and what is left', () => {
    expect(limitText({ stage: 'low_priority', resetsAtSec: at(15, 40), allowanceLeftPercent: 62 }, now)).toBe('usage.lowPriority(15:40) · usage.allowanceLeft(62)')
    expect(limitText({ stage: 'wrap_up', extraUsage: false, resetsAtSec: at(15, 40) }, now)).toBe('usage.wrapUpUntil(15:40)')
    expect(limitText({ stage: 'wrap_up', extraUsage: true }, now)).toBe('usage.wrapUp · usage.extraUsage')
  })

  test("a reset's local time: about the hour for hours, the day for days", () => {
    const at = new Date(2026, 11, 18, 12, 0).getTime()
    expect(resetWhen({ ms: 40 * 60_000, unit: 'm' }, at)).toBe('12:40')
    expect(resetWhen({ ms: 2 * 3_600_000, unit: 'h' }, at)).toBe('~14:00')
    expect(resetWhen({ ms: 14 * 3_600_000, unit: 'h' }, at)).toBe('~Sat 02:00')
    expect(resetWhen({ ms: 4 * 86_400_000, unit: 'd' }, at)).toBe('Tue 22 Dec')
  })
})
