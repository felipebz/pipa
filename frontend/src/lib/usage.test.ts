import { afterEach, describe, expect, test, vi } from 'vitest'
import { amountNote, byAccount, limitText, parseResetList, parseUsageReport, resetBlocked, resetSummary, resetWhen, sameProvider, usageLimitOf } from './usage'
import { usageText as fixture } from './__fixtures__/usage'

vi.mock('./i18n.svelte', () => ({
  t: (key: string, p?: Record<string, unknown>) => (p ? `${key}(${Object.values(p).join(',')})` : key),
  tn: (key: string, n: number) => `${key}(${n})`,
  i18n: { locale: 'en-GB' },
}))

afterEach(() => {
  vi.useRealTimers()
})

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

describe("a line about an account: omp's purchased credits", () => {
  const first = 'first@example.test · plan: plus'
  const second = 'second@example.test · plan: pro'
  const read = (text: string) => {
    const r = parseUsageReport(text)
    if (r.kind !== 'providers') throw new Error(r.kind)
    return r.providers
  }
  /** each account with its lines, its limits' shares, and whether it has none */
  const accounts = (text: string) => read(text).map((p) => [p.name, byAccount(p).map((g) => [g.account, g.info, g.limits.map((l) => l.fraction), g.empty])])

  test.each([
    ['a balance not in use', 'balance', ['1,234.5 credits'], [0.12, 0.3], false],
    ['credits paying for requests', 'paying', ['12.5 credits · paying for requests'], [1, 0.6], false],
    ['the limit spent and no credits', 'spent', ['0 credits'], [1, 0.6], false],
    ['with saved resets', 'resets', ['12.5 credits · paying for requests'], [1, 0.6], false],
    ['an account without limits', 'nolimits', ['12.5 credits'], [], true],
  ])('%s: with its account, once, and the limits as they were', (_name, file, info, limits, empty) => {
    const text = fixture(`usage-credits-${file}.txt`)
    expect(accounts(text)).toEqual([['OpenAI Codex', [[first, info, limits, empty]]]])
    expect(read(text)[0].resets.map((r) => [r.account, r.details.length])).toEqual(file === 'resets' ? [[first, 1]] : [])
  })

  test('two Codex accounts keep each their own, and the other provider is read', () => {
    expect(accounts(fixture('usage-credits-multi.txt'))).toEqual([
      ['Anthropic', [['first@example.test', [], [0.83, 0.41], false]]],
      [
        'OpenAI Codex',
        [
          [first, ['12.5 credits · paying for requests'], [1, 0.6], false],
          [second, ['40 credits'], [0.05, 0.3], false],
        ],
      ],
    ])
  })

  test('the report of omp 19.8.15 is the same but for those lines', () => {
    const now = read(fixture('usage-credits-multi.txt'))
    expect(read(fixture('usage-codex-19.8.15.txt'))).toEqual(now.map((p) => ({ ...p, info: [] })))
  })

  const report = (...lines: string[]) => ['```', 'Usage', '', 'OpenAI Codex', ...lines, '```'].join('\n')
  const limit = ['- 5 hours', `  ${first}: 5.00% used (95.0% left)`, '  [█░░░] 5%']

  test('any other line of the kind is kept, wherever it comes; without a limit of that name, under its own', () => {
    expect(accounts(report(`- ${first}: something new: soon`, ...limit, '- third@example.test · plan: pro: 3 credits', '', 'Z.ai', '- account: no limits reported'))).toEqual([
      [
        'OpenAI Codex',
        [
          [first, ['something new: soon'], [0.05], false],
          ['third@example.test · plan: pro', ['3 credits'], [], false],
        ],
      ],
      ['Z.ai', [['account', [], [], true]]],
    ])
  })

  test.each([
    ['nothing below, and no account in it', ['- 5 hours', ...limit]],
    ['nothing below, as the last line', [...limit, '- 5 hours']],
    ['its account and no bar', ['- Spend: monthly', `  ${first}: 5.00% used (95.0% left)`, ...limit]],
    ['its bar and no account', ['- Spend: monthly', '  [█░░░] 5%', ...limit]],
  ])('a limit cut short still gives the text as it came: %s', (_name, lines) => {
    const text = report(...lines)
    expect(parseUsageReport(text)).toEqual({ kind: 'raw', raw: text })
  })
})

describe('/usage reset listing', () => {
  test('gives each account its target, its counts and whether the session uses it; an older omp lists no resets', () => {
    expect(parseResetList(fixture('usage-resets.txt'))).toEqual([
      { label: 'first@example.test', provider: 'Anthropic', target: 'anthropic/3', saved: 1, usable: 1, detail: '1 saved, 1 usable now, expires 2026-12-30T00:00:00Z', active: true, credits: [] },
      { label: 'third@example.test', provider: 'OpenAI Codex', target: 'openai-codex/12', saved: 2, usable: 0, detail: '2 saved, 0 usable now (cooldown until 2026-12-19T08:00:00Z)', reason: 'cooldown until 2026-12-19T08:00:00Z', active: false, credits: [] },
      { label: 'second@example.test · Team', provider: 'Anthropic', target: 'anthropic/7', saved: 0, usable: 0, detail: '0 saved, 0 usable now', active: false, credits: [] },
    ])
  })

  test('gives the resets of each account: what each clears, whether it is usable and offered next, how many and until when', () => {
    const list = parseResetList(fixture('usage-resets-credits.txt'))!
    expect(list.map((a) => [a.target, a.usable, a.reason])).toEqual([
      ['anthropic/5', 1, undefined],
      ['openai-codex/12', 2, undefined],
      ['anthropic/7', 0, 'blocked by Claude weekly'],
      ['stencil/9', 0, undefined],
    ])
    expect(list.map((a) => a.credits)).toEqual([
      [
        { id: 'Launch-2610-Fable', title: 'Fable reset', clears: 'Claude Fable weekly', usable: true, next: true, expires: '2026-12-30T00:00:00Z' },
        { id: 'full-2612', title: 'Full reset', clears: 'Claude 5h + Claude weekly', usable: false, reason: 'unavailable, Launch-2610-Fable is offered first', next: false, left: 2 },
      ],
      // Codex does not say what a reset clears; the second has no title either.
      [
        { id: 'RateLimitResetCredit_a1B2', title: 'One free rate limit reset', usable: true, next: false, expires: '2027-01-10T08:00:00Z' },
        { id: 'RateLimitResetCredit_c3D4', usable: false, reason: 'redeemed', next: false },
      ],
      [{ id: 'full-2612', title: 'Full reset', clears: 'Claude 5h + Claude weekly', usable: false, reason: 'unavailable', next: true }],
      [],
    ])
  })

  test('a title with the separators of the line in it stays the title', () => {
    const line = '    x-1 “Full · usable now” · clears · all” · clears Claude 5h · not usable now (paused) · 0 left · expires soon'
    expect(parseResetList(`Saved rate-limit resets:\n- a@example.test [Anthropic · anthropic/5]: 1 saved, 0 usable now\n${line}`)![0].credits).toEqual([
      { id: 'x-1', title: 'Full · usable now” · clears · all', clears: 'Claude 5h', usable: false, reason: 'paused', next: false, left: 0, expires: 'soon' },
    ])
  })

  test.each([
    ['first', 0, '    Launch-2610-Fable “Fable reset” · spendable'],
    ['last', 1, '    full-2612: Full reset'],
    ['not indented', 1, 'full-2612 “Full reset” · usable now'],
  ])('a reset line it does not know, %s: that account goes without resets, the others keep theirs', (_name, at, line) => {
    const lines = fixture('usage-resets-credits.txt').split('\n')
    lines[2 + at] = line
    const list = parseResetList(lines.join('\n'))!
    expect(list.map((a) => a.credits.length)).toEqual([0, 2, 1, 0])
    expect(list[0]).toMatchObject({ label: 'first@example.test', target: 'anthropic/5', saved: 3, usable: 1, active: true })
  })

  test('a reset is spent only when omp would: usable, on an account with one to spend, and offered next on Claude', () => {
    const [claude, codex, blocked] = parseResetList(fixture('usage-resets-credits.txt'))!
    expect(claude.credits.map((c) => resetBlocked(claude, c))).toEqual([null, 'unavailable, Launch-2610-Fable is offered first'])
    expect(codex.credits.map((c) => resetBlocked(codex, c))).toEqual([null, 'redeemed'])
    // "unavailable" is all its line says: the account's line has the reason.
    expect(resetBlocked(blocked, blocked.credits[0])).toBe('blocked by Claude weekly')
    // Usable by its own line, on an account in cooldown.
    expect(resetBlocked({ ...codex, usable: 0, reason: 'cooldown until 2026-12-23T08:00:00Z' }, codex.credits[0])).toBe('cooldown until 2026-12-23T08:00:00Z')
    // omp gives no reason: the panel's own words.
    expect(resetBlocked({ ...codex, usable: 0 }, codex.credits[0])).toBe('usage.notUsable')
    expect(resetBlocked(claude, { ...claude.credits[0], next: false })).toBe('usage.notOffered')
  })

  test("an account's summary is in the app's words, with omp's reason; a line it does not know stays as it came", () => {
    // On the day it expires, only the time is given.
    vi.useFakeTimers({ now: new Date(2026, 11, 18, 12, 0) })
    const [first, third, second] = parseResetList(fixture('usage-resets.txt'))!
    expect(resetSummary(first)).toMatch(/^usage\.saved\(1\), usage\.usable\(1\), usage\.expires\((29|30) Dec.*\)$/)
    expect(resetSummary(third)).toBe('usage.saved(2), usage.noneUsable (cooldown until 2026-12-19T08:00:00Z)')
    expect(resetSummary(second)).toBe('usage.noneSaved')
    expect(resetSummary(parseResetList(fixture('usage-resets-credits.txt'))![3])).toBe('usage.resetsFailed(network error)')
    expect(resetSummary({ ...first, detail: '1 saved, 1 usable now, 2 more next week' })).toBe('1 saved, 1 usable now, 2 more next week')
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
  expect(byAccount(claude).map((g) => [g.account, g.inUse, g.limits.map((l) => l.title)])).toEqual([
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
