import { bestHit, bestSeriesHit } from '../import/lookup'
import { lookupQuery, seriesQuery } from '../lib/match'
import { getLookupMode } from '../settings'
import { LookupOffError, searchMetadata, searchSeries } from '../storage'
import type { Work } from '../types'
import { fetchAniListDescription, fetchOpenLibraryDescription } from './describe'

export interface FoundDescription {
  text?: string
  from?: 'Open Library' | 'AniList'
  /** Catalog ids learned along the way, kept when the reader saves so the next lookup is one call. */
  found: { openLibrary?: string; anilist?: string }
}

/**
 * Looks for a description, only when asked. A Work that intake or Add already matched to a catalog
 * (its stored id) costs one call; otherwise a search comes first, then one call for the text.
 * Manga and light novels go to AniList, everything else to Open Library.
 */
export async function findDescription(work: Work, signal?: AbortSignal): Promise<FoundDescription> {
  if (getLookupMode() === 'off') throw new LookupOffError('Online lookups are off')
  const found: FoundDescription['found'] = {}
  const form = work.tags.includes('light novel') ? 'novel' : work.tags.includes('manga') ? 'manga' : undefined
  if (form) {
    let id = work.externalIds?.anilist?.[0]
    if (!id) {
      const hit = bestSeriesHit(await searchSeries(seriesQuery(work.title), signal), work.title, form)
      id = hit?.key.replace('anilist:', '')
    }
    if (id) {
      found.anilist = id
      const text = await fetchAniListDescription(id, signal)
      if (text) return { text, from: 'AniList', found }
    }
  }
  let key = work.externalIds?.openLibrary?.[0]
  if (!key && !form) key = bestHit(await searchMetadata(lookupQuery(work.title, work.author), signal), work.title, work.author)?.key
  if (key) {
    found.openLibrary = key
    const text = await fetchOpenLibraryDescription(key, signal)
    if (text) return { text, from: 'Open Library', found }
  }
  return { found }
}
