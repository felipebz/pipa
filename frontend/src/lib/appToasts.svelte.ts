// Notices that belong to the window, not to a tab: what a conversation of the
// list did (an export), where no tab may be on show to carry a toast.
export interface AppToast {
  id: number
  level: 'info' | 'error'
  text: string
  actions: { label: string; run: () => void }[]
}

let seq = 0

class AppToasts {
  list = $state<AppToast[]>([])

  push(level: AppToast['level'], text: string, actions: AppToast['actions'] = []) {
    const toast = { id: ++seq, level, text, actions }
    this.list.push(toast)
    // Longer when there is something to click.
    setTimeout(() => this.dismiss(toast.id), level === 'error' || actions.length ? 9000 : 5000)
  }

  dismiss(id: number) {
    this.list = this.list.filter((t) => t.id !== id)
  }
}

export const appToasts = new AppToasts()
