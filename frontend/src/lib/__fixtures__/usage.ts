// /usage texts made by omp's own renderUsageReports and reset listing
// (slash-commands/helpers/usage-report.ts, reset-usage.ts), run on reports
// with placeholder accounts; usage-unknown.txt is a format omp does not write.
const files = import.meta.glob('./usage/*.txt', { query: '?raw', import: 'default', eager: true }) as Record<string, string>

export function usageText(name: string): string {
  const text = files[`./usage/${name}`]
  if (text === undefined) throw new Error(`no fixture ${name}`)
  return text
}
