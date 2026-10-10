import { describe, expect, it } from 'vitest'
import { cleanDescription } from './describe'

describe('cleanDescription', () => {
  it('drops AniList HTML and the source credit', () => {
    expect(cleanDescription('A boy &amp; his sword.<br><br>More here.<br>(Source: Kodansha)')).toBe('A boy & his sword.\n\nMore here.')
  })
  it('cuts Open Library extras after the rule and unwraps links', () => {
    expect(cleanDescription('A **great** [novel](https://x.org) of ships.\r\n\r\n----------\r\nAlso contained in: Box set')).toBe('A great novel of ships.')
  })
})
