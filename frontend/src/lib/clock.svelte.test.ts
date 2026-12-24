// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { flushSync } from 'svelte'
import { now } from './clock.svelte'

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 })
})
afterEach(() => {
  vi.useRealTimers()
})

const pass = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms)
  flushSync()
}

test('two times on screen share one timer, which moves both and stops with the last of them', async () => {
  const first: number[] = []
  const second: number[] = []
  const stopFirst = $effect.root(() => {
    $effect(() => void first.push(now()))
  })
  const stopSecond = $effect.root(() => {
    $effect(() => void second.push(now()))
  })
  await pass(0)
  expect(vi.getTimerCount()).toBe(1)
  await pass(1000)
  expect([first.at(-1), second.at(-1)]).toEqual([1_001_000, 1_001_000])
  stopFirst()
  await pass(1000)
  expect([first.at(-1), second.at(-1)]).toEqual([1_001_000, 1_002_000])
  stopSecond()
  await pass(0)
  expect(vi.getTimerCount()).toBe(0)
})

test('reading the time outside the screen starts no timer', async () => {
  expect(now()).toBe(1_000_000)
  await pass(0)
  expect(vi.getTimerCount()).toBe(0)
})
