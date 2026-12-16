import { describe, expect, test } from 'vitest'
import { profileHue, showProfiles } from './profiles'

describe('profiles', () => {
  test('a name keeps its hue, and close names get different ones', () => {
    expect(profileHue('work')).toBe(profileHue('work'))
    expect(profileHue('work')).not.toBe(profileHue('work2'))
    expect(profileHue('work')).not.toBe(profileHue('personal'))
    for (const n of ['', 'work', 'personal', 'a.b-c_d']) {
      const h = profileHue(n)
      expect(Number.isInteger(h) && h >= 0 && h < 360).toBe(true)
    }
  })

  test('badges only when there is a profile besides the default', () => {
    expect(showProfiles([{ name: '', agentDir: '/a' }])).toBe(false)
    expect(showProfiles([{ name: '', agentDir: '/a' }, { name: 'work', agentDir: '/b' }])).toBe(true)
  })
})
