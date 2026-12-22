/** p, or null once ms have passed: an omp that hangs answers nothing. */
export function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ms)))
  return Promise.race([p, late]).finally(() => clearTimeout(timer))
}
