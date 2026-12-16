// Thin typed layer over the Go service bindings.
import { Events } from '@wailsio/runtime'
import { OmpService } from '../../bindings/github.com/felipebz/pipa'

export type Json = any

export const svc = OmpService

export function call(tab: string, command: string, params: Record<string, Json> = {}): Promise<Json> {
  return OmpService.Call(tab, command, params) as Promise<Json>
}

export function respond(tab: string, response: Record<string, Json>): Promise<void> {
  return OmpService.Respond(tab, response) as Promise<void>
}

export function onFrames(fn: (tab: string, frames: Json[]) => void): () => void {
  return Events.On('omp:frames', (ev: any) => fn(ev.data.tab, ev.data.frames))
}

export function onClosed(fn: (tab: string, reason: string) => void): () => void {
  return Events.On('omp:closed', (ev: any) => fn(ev.data.tab, ev.data.reason))
}

export function onRestarting(fn: (tab: string, attempt: number, max: number, reason: string) => void): () => void {
  return Events.On('omp:restarting', (ev) => fn(ev.data.tab, ev.data.attempt, ev.data.max, ev.data.reason))
}

export function onRestarted(fn: (tab: string, state: unknown, newSession: boolean) => void): () => void {
  return Events.On('omp:restarted', (ev) => fn(ev.data.tab, ev.data.state, ev.data.newSession))
}

export function errorText(e: unknown): string {
  if (e instanceof Error) return e.message
  if (typeof e === 'string') return e
  try {
    return JSON.stringify(e)
  } catch {
    return String(e)
  }
}
