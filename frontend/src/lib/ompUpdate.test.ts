import { afterEach, beforeEach, expect, test, vi } from 'vitest'

// The Go side: what StartOmpUpdates answers, and the status events it sends.
const go = vi.hoisted(() => {
  const state = { emit: (_: unknown) => {}, start: null as unknown }
  const svc = {
    StartOmpUpdates: vi.fn(async () => state.start),
    CheckOmpUpdate: vi.fn(async () => {}),
    InstallOmpUpdate: vi.fn(async () => {}),
  }
  return { state, svc }
})
vi.mock('./bridge', () => ({
  svc: go.svc,
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
  onOmpUpdate: (fn: (s: unknown) => void) => {
    go.state.emit = fn
    return () => (go.state.emit = () => {})
  },
}))

import { ompUpdates, UPDATED_NOTICE_MS } from './ompUpdate.svelte'

const idle = { disabled: false, running: '', target: '', last: null }
const at = 1_800_000_000_000
const check = { ...idle, running: 'check' }
const installing = (version: string) => ({ ...idle, running: 'update', target: version })
const ended = (last: object) => ({ ...idle, last: { at, ...last } })

beforeEach(() => {
  vi.clearAllMocks()
  go.state.start = idle
  ompUpdates.status = idle
  ompUpdates.notice = null
  ompUpdates.error = ''
})

afterEach(() => {
  ompUpdates.stop()
  vi.useRealTimers()
})

test('update.auto on: the notice follows the install the check at start began, and the tabs hear of the new version', async () => {
  vi.useFakeTimers()
  const updated: string[] = []
  const off = ompUpdates.onUpdated((v) => updated.push(v))
  await ompUpdates.start('19.8.0')
  expect(go.svc.StartOmpUpdates).toHaveBeenCalledOnce()

  go.state.emit(check)
  expect(ompUpdates.notice).toBeNull()
  go.state.emit(installing('19.8.2'))
  expect(ompUpdates.notice).toEqual({ kind: 'updating', version: '19.8.2' })
  go.state.emit(ended({ result: 'updated', version: '19.8.2' }))
  expect(ompUpdates.notice).toEqual({ kind: 'updated', version: '19.8.2' })
  expect(updated).toEqual(['19.8.2'])

  vi.advanceTimersByTime(UPDATED_NOTICE_MS)
  expect(ompUpdates.notice).toBeNull()
  off()
})

test('update.auto off: the check offers the version, and the notice installs it and says how it failed', async () => {
  await ompUpdates.start('19.8.0')
  go.state.emit(check)
  go.state.emit(ended({ result: 'available', version: '19.8.2' }))
  expect(ompUpdates.notice).toEqual({ kind: 'available', version: '19.8.2' })

  await ompUpdates.install(true)
  expect(go.svc.InstallOmpUpdate).toHaveBeenCalledOnce()
  go.state.emit(installing('19.8.2'))
  go.state.emit(ended({ result: 'failed', message: 'Update failed: EACCES: permission denied' }))
  expect(ompUpdates.notice).toEqual({ kind: 'failed', message: 'Update failed: EACCES: permission denied' })
})

test('a failure nobody asked for stays out of sight: the About section has it', async () => {
  await ompUpdates.start('19.8.0')
  go.state.emit(check)
  go.state.emit(ended({ result: 'failed', message: 'Failed to check for updates: offline' }))
  expect(ompUpdates.notice).toBeNull()

  // An install update.auto began, too.
  go.state.emit(installing('19.8.2'))
  go.state.emit(ended({ result: 'failed', message: 'Update failed: EACCES' }))
  expect(ompUpdates.notice).toBeNull()
  expect(ompUpdates.status.last?.message).toBe('Update failed: EACCES')

  // As does a check that found nothing.
  await ompUpdates.check()
  go.state.emit(check)
  go.state.emit(ended({ result: 'current' }))
  expect(ompUpdates.notice).toBeNull()
})

test('a version an earlier check found is offered at start while omp is older', async () => {
  go.state.start = ended({ result: 'available', version: '19.8.2' })
  await ompUpdates.start('19.8.0')
  expect(ompUpdates.notice).toEqual({ kind: 'available', version: '19.8.2' })

  ompUpdates.dismiss()
  // Installed since, another way.
  await ompUpdates.start('19.8.2')
  expect(ompUpdates.notice).toBeNull()
})

test('an event before StartOmpUpdates answers wins over its answer', async () => {
  go.svc.StartOmpUpdates.mockImplementationOnce(async () => {
    go.state.emit(check)
    return idle
  })
  await ompUpdates.start('19.8.0')
  expect(ompUpdates.status.running).toBe('check')
})

test('an install the Go side refuses says so in the notice that asked for it', async () => {
  go.svc.InstallOmpUpdate.mockRejectedValueOnce(new Error('an omp update is running'))
  await ompUpdates.install(true)
  expect(ompUpdates.notice).toEqual({ kind: 'failed', message: 'an omp update is running' })
  expect(ompUpdates.error).toBe('an omp update is running')
})
