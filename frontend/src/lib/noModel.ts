/**
 * Whether omp's error says it has no model to start with: it ends before it is
 * ready, whatever its mode, with one of these on its stderr. Logging in to an
 * account (or setting an API key) is the way out.
 */
export function noModel(error: string): boolean {
  return /No default model selected|No models available/i.test(error)
}
