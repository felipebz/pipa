// omp profiles: "" is the default profile.

/** Hue of a profile's badge: the same name always gets the same color. */
export function profileHue(name: string): number {
  // FNV-1a: tiny, and spreads similar names (work, work2) apart.
  let h = 0x811c9dc5
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0) % 360
}

/** The default profile and those in ~/.omp/profiles, as the Go side lists them. */
export interface Profile {
  name: string
  agentDir: string
}

/** Badges matter only once there is more than one profile to tell apart. */
export function showProfiles(profiles: Profile[]): boolean {
  return profiles.length > 1
}
