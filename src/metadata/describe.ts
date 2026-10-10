/** Descriptions arrive as HTML (AniList) or light markdown (Open Library); keep the words, drop the markup and credits. */
export function cleanDescription(raw: string): string {
  return raw
    .split(/\r?\n-{5,}/)[0]
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]*>/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\(?\s*Source:[^)\n]*\)?/gi, '')
    .replace(/[*_]{1,2}([^*_\n]+)[*_]{1,2}/g, '$1')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** One call: the Open Library work record, by the key a search hit or intake already gave us. */
export async function fetchOpenLibraryDescription(key: string, signal?: AbortSignal): Promise<string | undefined> {
  const res = await fetch(`https://openlibrary.org${key}.json`, { signal })
  if (!res.ok) throw new Error(`Open Library answered ${res.status}`)
  const json = (await res.json()) as { description?: string | { value?: string } }
  const raw = typeof json.description === 'string' ? json.description : json.description?.value
  return raw ? cleanDescription(raw) || undefined : undefined
}

/** One call: the AniList series, by its id. */
export async function fetchAniListDescription(id: string, signal?: AbortSignal): Promise<string | undefined> {
  const res = await fetch('https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query: 'query($id: Int) { Media(id: $id) { description(asHtml: false) } }', variables: { id: Number(id) } }),
    signal,
  })
  if (!res.ok) throw new Error(`AniList answered ${res.status}`)
  const json = (await res.json()) as { data?: { Media?: { description?: string | null } } }
  const raw = json.data?.Media?.description
  return raw ? cleanDescription(raw) || undefined : undefined
}
