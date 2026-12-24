import { createSubscriber } from 'svelte/reactivity'

// One timer for everything that reads the time, from the first effect that does to the last.
const subscribe = createSubscriber((update) => {
  const timer = setInterval(update, 1000)
  return () => clearInterval(timer)
})

/** The time now; what shows it on screen reads it again each second. */
export function now(): number {
  subscribe()
  return Date.now()
}
