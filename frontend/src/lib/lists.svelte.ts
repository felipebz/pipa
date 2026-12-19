import { errorText, svc } from './bridge'
import { showProfiles, type Profile } from './profiles'

/** The saved conversations, the recent folders and the omp profiles, as last read. */
export class Lists {
  sessions = $state<any[]>([])
  /** the last read of the conversations failed: the list is the one before, if any */
  error = $state('')
  recent = $state<{ dir: string; profile: string }[]>([])
  profiles = $state<Profile[]>([])

  /** More than the default profile to choose from. */
  get multiProfile(): boolean {
    return showProfiles(this.profiles)
  }

  /** Reads them all again. */
  async refresh() {
    try {
      this.sessions = (await svc.Sessions(200)) ?? []
      this.error = ''
    } catch (e) {
      // The list read before stays: a failed read is not an empty list.
      this.error = errorText(e)
    }
    try {
      this.recent = (await svc.RecentProjects()) ?? []
    } catch {
      this.recent = []
    }
    await this.refreshProfiles()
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
  async deleteSession(s: any) {
    await svc.DeleteSessions([s.file, ...(s.family ?? [])])
    await this.refresh()
  }
}
