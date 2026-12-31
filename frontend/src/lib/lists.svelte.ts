import { errorText, svc } from './bridge'
import { setConversations } from './conversations.svelte'
import { showProfiles, type Profile } from './profiles'

/** The saved conversations, the recent folders and the omp profiles, as last read. */
export class Lists {
  sessions = $state<any[]>([])
  /** the last read of the conversations failed: the list is the one before, if any */
  error = $state('')
  recent = $state<{ host: string; dir: string; profile: string }[]>([])
  profiles = $state<Profile[]>([])

  /** More than the default profile to choose from. */
  get multiProfile(): boolean {
    return showProfiles(this.profiles)
  }

  /** Reads them all again. */
  async refresh() {
    try {
      this.sessions = (await svc.Sessions(200)) ?? []
      setConversations(this.sessions)
      this.error = ''
    } catch (e) {
      // The list read before stays: a failed read is not an empty list.
      this.error = errorText(e)
    }
    await this.refreshRecent()
    await this.refreshProfiles()
  }

  async refreshRecent() {
    try {
      this.recent = (await svc.RecentProjects()) ?? []
    } catch {
      this.recent = []
    }
  }

  async refreshProfiles() {
    try {
      this.profiles = (await svc.Profiles()) ?? []
    } catch {
      this.profiles = []
    }
  }

  async renameSession(s: any, title: string) {
    await svc.RenameSession(s.file, title)
    await this.refresh()
  }

  // A row stands for its family: the branches folded into it go too.
  /** Whether deleting a row moves it to the trash; false where the system has none and it goes for good. */
  canTrash(s: any): Promise<boolean> {
    return svc.SessionsTrashable([s.file, ...(s.family ?? [])])
  }

  /** Takes a row away: to the trash, or for good when the user was told there is none. */
  async deleteSession(s: any, permanent: boolean) {
    await svc.DeleteSessions([s.file, ...(s.family ?? [])], permanent)
    await this.refresh()
  }
}
