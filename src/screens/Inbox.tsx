import { useEffect, useMemo, useRef, useState } from 'react'
import { Jacket } from '../components/Jacket'
import { Segmented } from '../components/FormControls'
import { formatDate } from '../lib/dates'
import { GENRES } from '../lib/genres'
import { useLookup, useSeriesLookup } from '../import/lookup'
import { LookupLine } from '../components/LookupLine'
import { parseVolume } from '../lib/series'
import { suggestGenres, suggestTags } from '../metadata/suggest'
import { buildGroups, isClean, type InboxGroup } from '../lib/inbox'
import { ImportFormatError } from '../import/libby'
import { importGoodreads, setGoodreadsDismissed } from '../storage/goodreads'
import { GoodreadsFormatError } from '../import/goodreads'
import { GoodreadsRow } from './GoodreadsRow'
import { db, importLibby, resolveGroupWithReceipt, setDismissed, undoResolve, useGoodreads, useRecords, useWorksRaw, type ImportSummary, type ResolveReceipt, type ResolveInput } from '../storage'
import type { Format, GenreId, WorkSummary } from '../types'

const monthOf = (ms: number) => {
  const d = new Date(ms)
  return { y: d.getFullYear(), m: d.getMonth() + 1 }
}

const FORMATS: { id: Format; label: string }[] = [
  { id: 'ebook', label: 'Ebook' },
  { id: 'audiobook', label: 'Audiobook' },
  { id: 'print', label: 'Print' },
]

const asWork = (g: InboxGroup, coverUrl?: string): WorkSummary => ({
  id: 0, title: g.title, author: g.author, genres: [], tags: [], shelves: [], readingCount: 0, coverUrl: g.coverUrl ?? coverUrl,
})

const FORMS = [{ tag: 'light novel', label: 'Light novel' }, { tag: 'manga', label: 'Manga' }]

/** Rows drawn at a time. Hundreds of rows at once, each with a cover and a lookup, made the Inbox stall on open. */
const PAGE = 25
/** Actions that can be walked back after the fact. */
const UNDO_DEPTH = 10

/** Draws the next page of rows when it scrolls near, and offers a button when it cannot tell. */
function More({ left, onMore }: { left: number; onMore: () => void }) {
  const ref = useRef<HTMLLIElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const obs = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) onMore() }, { rootMargin: '600px' })
    obs.observe(el)
    return () => obs.disconnect()
  }, [onMore, left])
  return (
    <li ref={ref} className="ib-more">
      <button type="button" className="btn-quiet" onClick={onMore}>Show {Math.min(PAGE, left)} more · {left} left</button>
    </li>
  )
}

function GroupRow({ group, dismissed, onResolved, onDismissed }: { group: InboxGroup; dismissed: boolean; onResolved: (r: ResolveReceipt, what: string) => void; onDismissed: (title: string, undo: () => Promise<void>) => void }) {
  const newest = group.records[0]
  const [format, setFormat] = useState<Format>(newest.format ?? 'ebook')
  const [same, setSame] = useState<boolean | undefined>(group.match?.kind === 'fuzzy' ? undefined : true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const [genres, setGenres] = useState<GenreId[]>([])
  const [showDetails, setShowDetails] = useState(false)
  const [showMore, setShowMore] = useState(false)
  const [tags, setTags] = useState<string[]>([])
  const volume = parseVolume(group.title)
  const [seriesOn, setSeriesOn] = useState(false)

  const ids = group.records.map((r) => r.id!)
  const match = group.match
  const workId = match && same ? match.work.id : undefined
  const undecided = match?.kind === 'fuzzy' && same === undefined
  // A new Work will be created unless the reader says this is the same book as an existing one.
  const makesNewWork = workId === undefined
  const { ref, lookup, run: lookNow, mode } = useLookup(group.title, group.author, !dismissed && match?.kind !== 'exact')
  const hit = lookup.hit
  const suggestedTags = suggestTags(group.title, hit?.subjects)
  // Libby gives a manga and its light novel the same title, so AniList is only asked once the reader has chosen which this is.
  const form = tags.includes('light novel') ? 'novel' : tags.includes('manga') ? 'manga' : undefined
  const series = useSeriesLookup(group.title, form, !dismissed && makesNewWork && !hit)
  const seriesHit = series.lookup.hit
  const suggested = [...new Set([...(hit ? suggestGenres(hit.subjects) : []), ...(seriesHit ? suggestGenres(seriesHit.subjects) : [])])]
  const picked = [genres.length && `${genres.length} ${genres.length === 1 ? 'genre' : 'genres'}`, form && (form === 'novel' ? 'light novel' : 'manga'), seriesOn && 'series'].filter(Boolean)
  const formatLabel = FORMATS.find((f) => f.id === format)!.label
  const tail = makesNewWork ? (picked.length ? picked : suggested.length ? [`${suggested.length} genres suggested`] : ['genres, form, series']) : []
  const detailsLabel = `Details: ${[formatLabel, ...tail].join(', ')}`
  const details = makesNewWork
    ? { genres, tags, series: seriesOn ? volume : undefined, pageCount: hit?.pageCount, coverUrl: hit?.coverUrl, openLibrary: hit?.key, anilist: seriesHit?.key.replace('anilist:', ''), isbn: hit?.isbns }
    : undefined

  async function resolve(input: ResolveInput, what: string) {
    await run(async () => onResolved(await resolveGroupWithReceipt(input), what))
  }

  async function run(fn: () => Promise<unknown>) {
    setBusy(true)
    setError(undefined)
    try {
      await fn()
    } catch (e) {
      setBusy(false)
      setError(e instanceof Error ? e.message : 'That did not save. Nothing changed.')
    }
  }

    return (
    <li className="ib-row" ref={ref}>
      <Jacket work={{ ...asWork(group, hit?.coverUrl), genres }} size="mini" />
      <div className="ib-main">
        <h2 className="ib-title">{group.title}</h2>
        <p className="ib-author">{group.author || 'Author unknown'}</p>
        <p className="ib-loans">
          {group.records.length === 1
            ? <>Borrowed {formatDate(monthOf(newest.borrowedAt))} · {newest.libraryName}</>
            : <>{group.records.length} loans, latest {formatDate(monthOf(newest.borrowedAt))} · {newest.libraryName}</>}
        </p>

        {!dismissed && match?.kind === 'exact' && <p className="ib-match">Already in your library as <strong>{match.work.title}</strong>.</p>}
        {!dismissed && match?.kind === 'fuzzy' && (
          <div className="ib-match">
            <p>Is this the same as <strong>{match.work.title}</strong>{match.work.author ? ` by ${match.work.author}` : ''}?</p>
            <Segmented label={`Same book as ${match.work.title}`} value={same === undefined ? undefined : same ? 'same' : 'different'} options={[{ id: 'same', label: 'Same book' }, { id: 'different', label: 'Different book' }]} onChange={(v) => setSame(v === 'same')} />
          </div>
        )}

        {!dismissed && (
          <div className="ib-genres">
            {makesNewWork && <LookupLine lookup={lookup} mode={mode} run={lookNow} undecided={undecided} saves={[hit?.pageCount && 'page count', hit?.coverUrl && 'cover'].filter(Boolean).join(' and ') && `${[hit?.pageCount && 'page count', hit?.coverUrl && 'cover'].filter(Boolean).join(' and ')} ${[hit?.pageCount, hit?.coverUrl].filter(Boolean).length > 1 ? 'are' : 'is'}`} />}
            <button type="button" className="btn-link" aria-expanded={showDetails} onClick={() => setShowDetails(!showDetails)}>{detailsLabel}</button>
            {showDetails && (
              <div className="ib-details">
                <Segmented label={`Format for ${group.title}`} value={format} options={FORMATS} onChange={setFormat} />
                {makesNewWork && (
                  <>
                    <div className="genre-picks" role="group" aria-label={`Genres for ${group.title}`}>
                      {GENRES.map((g) => {
                        const on = genres.includes(g.id)
                        return (
                          <button key={g.id} type="button" className="genre-pick sm" aria-pressed={on} style={{ ['--ink-genre' as string]: g.ink }} onClick={() => setGenres(on ? genres.filter((x) => x !== g.id) : [...genres, g.id])}>
                            {g.label}{suggested.includes(g.id) && <span className="sug"> · suggested</span>}
                          </button>
                        )
                      })}
                    </div>
                    <div className="genre-picks" role="group" aria-label={`Form for ${group.title}`}>
                      {FORMS.map((f) => {
                        const on = tags.includes(f.tag)
                        return <button key={f.tag} type="button" className="genre-pick sm tag-pick" aria-pressed={on} onClick={() => setTags(on ? tags.filter((x) => x !== f.tag) : [...tags.filter((x) => x !== 'light novel' && x !== 'manga'), f.tag])}>{f.label}{suggestedTags.includes(f.tag) && <span className="sug"> · suggested</span>}</button>
                      })}
                    </div>
                    {volume && (
                      <div className="genre-picks" role="group" aria-label={`Series for ${group.title}`}>
                        <button type="button" className="genre-pick sm tag-pick" aria-pressed={seriesOn} onClick={() => setSeriesOn(!seriesOn)}>Series: {volume.name}<span className="sug"> · suggested</span></button>
                      </div>
                    )}
                    {form && series.mode === 'ask' && series.lookup.state === 'idle' && <button type="button" className="btn-link" onClick={series.run}>Look up genres on AniList</button>}
                    {form && series.mode !== 'off' && series.lookup.state !== 'idle' && (
                      <p className="ib-lookup">
                        {series.lookup.state === 'loading' && 'Checking AniList…'}
                        {series.lookup.state === 'done' && (seriesHit ? `Found this ${form === 'novel' ? 'light novel' : 'manga'} series on AniList. Its genres are suggested above.` : `No sure ${form === 'novel' ? 'light novel' : 'manga'} match on AniList, so nothing is suggested.`)}
                        {series.lookup.state === 'failed' && 'Could not reach AniList. You can set genres by hand.'}
                      </p>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {dismissed ? (
          <div className="ib-actions">
            <button type="button" className="btn-quiet" disabled={busy} onClick={() => run(() => setDismissed(ids, false))}>Restore to Inbox</button>
          </div>
        ) : (
          <>
            {undecided && <p className="ib-note">Say whether it is the same book first.</p>}
            <div className="ib-actions" role="group" aria-label={`Did you read ${group.title}?`}>
              <button type="button" className="btn-primary sm" disabled={busy || undecided} onClick={() => resolve({ recordIds: ids, resolution: { kind: 'finished', format }, workId, details }, 'finished')}>Finished it</button>
              <button type="button" className="btn-quiet" disabled={busy || undecided} onClick={() => resolve({ recordIds: ids, resolution: { kind: 'dnf', format }, workId, details }, 'marked did not finish')}>Did not finish</button>
              <button type="button" className="btn-link" aria-expanded={showMore} onClick={() => setShowMore(!showMore)}>{showMore ? 'Fewer' : 'More'}</button>
            </div>
            {showMore && (
              <div className="ib-actions ib-else" role="group" aria-label={`Not reading ${group.title}`}>
                <button type="button" className="btn-quiet" disabled={busy || undecided} onClick={() => resolve({ recordIds: ids, resolution: { kind: 'want' }, workId, details }, 'on Want to read')}>Want to read</button>
                {match && (
                  <button type="button" className="btn-quiet" disabled={busy || undecided || same === false} onClick={() => resolve({ recordIds: ids, resolution: { kind: 'link' }, workId }, 'linked')}>Just link loans</button>
                )}
                <button type="button" className="btn-link" disabled={busy} onClick={() => run(async () => { await setDismissed(ids, true); onDismissed(group.title, () => setDismissed(ids, false)) })}>Dismiss</button>
              </div>
            )}
          </>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
    </li>
  )
}

export function Inbox({ onOpenStats }: { onOpenStats: () => void }) {
  const pending = useRecords('pending')
  const dismissed = useRecords('dismissed')
  const works = useWorksRaw()
  const grPending = useGoodreads('pending')
  const grDismissed = useGoodreads('dismissed')
  const [grSummary, setGrSummary] = useState<string | undefined>()
  const [view, setView] = useState<'pending' | 'dismissed'>('pending')
  const [limit, setLimit] = useState(PAGE)
  const [summary, setSummary] = useState<ImportSummary | undefined>()
  const [error, setError] = useState<string | undefined>()
  const [note, setNote] = useState<string | undefined>()
  const [sorted, setSorted] = useState(0)
  const [importing, setImporting] = useState(false)
  // The last few actions, newest first, so a run of mis-taps can be walked back one at a time.
  const [undos, setUndos] = useState<{ text: string; run: () => Promise<void>; counts: number; kind?: string }[]>([])
  // What this sitting sorted, by outcome, for the recap when the Inbox clears.
  const [outcomes, setOutcomes] = useState<Record<string, number>>({})
  const [undoing, setUndoing] = useState(false)
  const [confirmBulk, setConfirmBulk] = useState(false)
  const listRef = useRef<HTMLUListElement>(null)
  const dockUndoRef = useRef<HTMLButtonElement>(null)
  // Which row the reader just acted on, so focus can land on the row that takes its place.
  const actedIdx = useRef<number | undefined>(undefined)
  const prevRows = useRef(0)
  const focusUndo = useRef(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const grFileRef = useRef<HTMLInputElement>(null)

  const pendingGroups = useMemo(() => buildGroups(pending ?? [], works), [pending, works])
  const dismissedGroups = useMemo(() => buildGroups(dismissed ?? [], works), [dismissed, works])
  const clean = pendingGroups.filter(isClean)
  const parts = [
    [outcomes.finished, 'finished'], [outcomes['marked did not finish'], 'did not finish'], [outcomes['on Want to read'], 'want to read'], [outcomes.linked, 'linked to books you had'], [outcomes.goodreads, 'from Goodreads'],
  ].filter(([n]) => n)
  const recapLine = parts.length === 1 && sorted > 1 ? `All ${sorted} ${parts[0][1]}.` : `${sorted} sorted${parts.length ? `: ${parts.map(([n, l]) => `${n} ${l}`).join(', ')}` : ''}.`
  const groups = view === 'pending' ? pendingGroups : dismissedGroups
  const rowCount = groups.length + ((view === 'pending' ? grPending : grDismissed)?.length ?? 0)

  // After a bulk dismiss there is no row left to take focus, so it goes to Undo once that appears.
  useEffect(() => {
    if (focusUndo.current && undos.length > 0) {
      focusUndo.current = false
      dockUndoRef.current?.focus()
    }
  }, [undos])

  // A row that is actioned leaves the list, which would drop keyboard focus to the page. Put it on the row that moves up.
  useEffect(() => {
    const idx = actedIdx.current
    if (idx !== undefined && rowCount < prevRows.current) {
      actedIdx.current = undefined
      const rows = listRef.current?.querySelectorAll<HTMLElement>(':scope > li.ib-row')
      const next = rows?.[Math.min(idx, rows.length - 1)]
      const target = next?.querySelector<HTMLElement>('.btn-primary:not(:disabled)') ?? next?.querySelector<HTMLElement>('button:not(:disabled)')
      ;(target ?? dockUndoRef.current)?.focus()
    }
    prevRows.current = rowCount
  }, [rowCount])

  async function onFile(file: File | undefined) {
    if (!file) return
    setImporting(true)
    setError(undefined)
    setSummary(undefined)
    setGrSummary(undefined)
    try {
      const json = JSON.parse(await file.text()) as unknown
      setSummary(await importLibby(json, file.name))
      setView('pending')
    } catch (e) {
      setError(
        e instanceof ImportFormatError
          ? e.message
          : e instanceof SyntaxError
            ? 'That file is not valid JSON. Libby exports the timeline as a .json file.'
            : 'The import failed and nothing was added.',
      )
    } finally {
      setImporting(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  /** Remembers an action so it can be undone; `counts` is how many books it added to the sitting's tally. */
  function remember(text: string, run: () => Promise<void>, counts = 0, kind?: string) {
    setNote(undefined)
    setError(undefined)
    setSummary(undefined)
    setGrSummary(undefined)
    setSorted((n) => n + counts)
    if (kind && counts) setOutcomes((o) => ({ ...o, [kind]: (o[kind] ?? 0) + counts }))
    setUndos((u) => [{ text, run, counts, kind }, ...u].slice(0, UNDO_DEPTH))
  }

  async function acceptClean() {
    const receipts: ResolveReceipt[] = []
    setError(undefined)
    try {
      for (const g of clean) {
        receipts.push(await resolveGroupWithReceipt({ recordIds: g.records.map((r) => r.id!), resolution: { kind: 'link' }, workId: g.match!.work.id }))
      }
    } catch {
      // Whatever was linked before the failure stays linked, so it stays undoable.
      setError(receipts.length ? `Only ${receipts.length} of ${clean.length} could be linked. The rest are still in your Inbox.` : 'That did not save. Nothing changed.')
    }
    if (!receipts.length) return
    remember(
      `Linked the loans for ${receipts.length} ${receipts.length === 1 ? 'book' : 'books'} you already had. Nothing was marked finished.`,
      async () => { for (const r of [...receipts].reverse()) await undoResolve(r) },
      receipts.length,
      'linked',
    )
  }

  /** Dismisses every row still waiting. Goodreads updates cannot be dismissed, so they stay. */
  async function dismissRest() {
    setConfirmBulk(false)
    setError(undefined)
    const ids = pendingGroups.flatMap((g) => g.records.map((r) => r.id!))
    const grIds = (grPending ?? []).filter((r) => !r.applied).map((r) => r.id!)
    try {
      await setDismissed(ids, true)
      await setGoodreadsDismissed(grIds, true, db)
    } catch {
      setError('That did not save. Nothing changed.')
      return
    }
    const n = pendingGroups.length + grIds.length
    focusUndo.current = true
    remember(`Dismissed ${n} ${n === 1 ? 'book' : 'books'}. They are in Dismissed if you want any back.`, async () => {
      await setDismissed(ids, false)
      await setGoodreadsDismissed(grIds, false, db)
    })
  }

  async function doUndo() {
    const [last, ...rest] = undos
    if (!last || undoing) return
    setUndoing(true)
    try {
      await last.run()
      setUndos(rest)
      setSorted((n) => Math.max(0, n - last.counts))
      if (last.kind && last.counts) setOutcomes((o) => ({ ...o, [last.kind!]: Math.max(0, (o[last.kind!] ?? 0) - last.counts) }))
      setNote(`Undone: ${last.text}`)
    } catch {
      setError('That did not undo. Nothing changed.')
    } finally {
      setUndoing(false)
    }
  }

  async function onGoodreads(file: File | undefined) {
    if (!file) return
    setImporting(true)
    setError(undefined)
    setSummary(undefined)
    setGrSummary(undefined)
    try {
      const s = await importGoodreads(await file.text(), file.name, db)
      const parts = [`${s.added} new`, s.updates ? `${s.updates} changed` : '', s.refreshed ? `${s.refreshed} waiting rows updated` : '', s.unchanged ? `${s.unchanged} unchanged` : '', s.keptYours ? `${s.keptYours} changed at Goodreads but left as you edited them` : ''].filter(Boolean)
      setGrSummary(`Found ${s.found} Goodreads books: ${parts.join(', ')}.${s.ignored ? ` ${s.ignored} rows were skipped.` : ''}`)
      setView('pending')
    } catch (e) {
      setError(e instanceof GoodreadsFormatError ? e.message : 'The import failed and nothing was added.')
    } finally {
      setImporting(false)
      if (grFileRef.current) grFileRef.current.value = ''
    }
  }

  return (
    <main className="library inbox">
      <div className="lib-head">
        <h1>Inbox</h1>
        <span className="sample-note">{pendingGroups.length + (grPending?.length ?? 0)} to review</span>
      </div>

      <div className="ib-bar">
        <label className="btn-primary file-btn">
          {importing ? 'Reading file…' : 'Import Libby export'}
          <input ref={fileRef} type="file" accept=".json,application/json" className="sr-only" disabled={importing} onChange={(e) => void onFile(e.target.files?.[0])} />
        </label>
        <label className="btn-quiet file-btn">
          Import Goodreads export
          <input ref={grFileRef} type="file" accept=".csv,text/csv" className="sr-only" disabled={importing} onChange={(e) => void onGoodreads(e.target.files?.[0])} />
        </label>
        {clean.length > 0 && view === 'pending' && (
          <button type="button" className="btn-quiet" onClick={() => void acceptClean()}>Link {clean.length} clean {clean.length === 1 ? 'match' : 'matches'}</button>
        )}
        {view === 'pending' && rowCount > 1 && !confirmBulk && (
          <button type="button" className="btn-quiet" onClick={() => setConfirmBulk(true)}>Dismiss the rest</button>
        )}
      </div>
      {confirmBulk && (
        <div className="confirm" role="alertdialog" aria-labelledby="bulk-c">
          <p id="bulk-c" className="confirm-title">Dismiss every book still waiting?</p>
          <p>They move to Dismissed, where you can bring any back, and you can undo this right away.</p>
          <div className="form-actions">
            <button type="button" className="btn-primary" autoFocus onClick={() => void dismissRest()}>Dismiss {rowCount}</button>
            <button type="button" className="btn-quiet" onClick={() => setConfirmBulk(false)}>Cancel</button>
          </div>
        </div>
      )}
      <p className="hint ib-help">Libby: open Timeline, then Actions, then Export timeline, and choose JSON. Only borrows are read. Goodreads: on goodreads.com choose My Books, then Import and export, then Export Library, and pick the .csv file.</p>

      {summary && (
        <p className="ib-summary" role="status">
          Found {summary.found} borrows: {summary.added} new{summary.alreadySeen > 0 ? `, ${summary.alreadySeen} already seen` : ''}
          {summary.ignored > 0 ? `. ${summary.ignored} other ${summary.ignored === 1 ? 'row was' : 'rows were'} skipped.` : '.'}
        </p>
      )}
      {grSummary && <p className="ib-summary" role="status">{grSummary}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}

      <div className="shelf-tabs" role="group" aria-label="Inbox view">
        <button type="button" className="shelf-tab" aria-pressed={view === 'pending'} onClick={() => { setView('pending'); setLimit(PAGE) }}>To review <span>{pendingGroups.length + (grPending?.length ?? 0)}</span></button>
        <button type="button" className="shelf-tab" aria-pressed={view === 'dismissed'} onClick={() => { setView('dismissed'); setLimit(PAGE) }}>Dismissed <span>{dismissedGroups.length + (grDismissed?.length ?? 0)}</span></button>
      </div>

      {pending === undefined ? (
        <p className="state" role="status">Opening your inbox…</p>
      ) : groups.length === 0 && (view === 'pending' ? grPending : grDismissed)?.length === 0 ? (
        <div className="state">
          <p className="state-title">{view === 'pending' ? 'Inbox is clear' : 'Nothing dismissed'}</p>
          {view === 'pending' && sorted > 0 ? (
            <>
              <p>{recapLine}</p>
              <p>{sorted === 1 ? 'It is' : 'They are'} in your Library now.</p>
              <button type="button" className="btn-quiet" onClick={onOpenStats}>See your reading in Stats</button>
            </>
          ) : (
            <p>{view === 'pending' ? 'Import a Libby or Goodreads export and its books will wait here for you to review.' : 'Dismissed borrows show up here so you can bring them back.'}</p>
          )}
        </div>
      ) : (
        <>
        {view === 'pending' && <p className="hint ib-help">Finished and Did not finish are dated the month you borrowed.</p>}
        <ul ref={listRef} className="ib-list" onClickCapture={(e) => {
          const t = e.target as HTMLElement
          const row = t.closest('li.ib-row')
          if (row && t.closest('.ib-actions') && t.closest('button') && !t.closest('[aria-expanded]')) actedIdx.current = [...(listRef.current?.children ?? [])].indexOf(row)
        }} aria-label={view === 'pending' ? 'Books to review' : 'Dismissed books'}>
          {(() => {
            const gr = (view === 'pending' ? grPending : grDismissed) ?? []
            const shownGr = gr.slice(0, limit)
            const shownGroups = groups.slice(0, Math.max(0, limit - shownGr.length))
            const left = gr.length + groups.length - shownGr.length - shownGroups.length
            return (
              <>
                {shownGr.map((r) => (
                  <GoodreadsRow key={`gr${r.id}-${JSON.stringify(r.seen)}`} rec={r} works={works} dismissed={view === 'dismissed'} onDone={(text, run) => remember(text, run, /^(Added|Linked)/.test(text) ? 1 : 0, 'goodreads')} />
                ))}
                {shownGroups.map((g) => <GroupRow key={g.key} group={g} dismissed={view === 'dismissed'} onResolved={(r, what) => remember(`Marked “${r.title}” ${what}.`, () => undoResolve(r), 1, what)} onDismissed={(title, run) => remember(`Dismissed “${title}”.`, run)} />)}
                {left > 0 && <More left={left} onMore={() => setLimit((l) => l + PAGE)} />}
              </>
            )
          })()}
        </ul>
        </>
      )}
      <div className="ib-live" role="status">
        {(undos.length > 0 || note) && (
          <div className="ib-dock">
            <p>{note ?? undos[0].text}</p>
            <span className="ib-tally">{pendingGroups.length + (grPending?.length ?? 0)} left{sorted > 0 && ` · ${sorted} sorted`}</span>
            {undos.length > 0 && (
              <button ref={dockUndoRef} type="button" className="btn-link inline" disabled={undoing} onClick={() => void doUndo()}>
                {note ? 'Undo earlier' : 'Undo'}{undos.length > 1 && <span className="sr-only"> ({undos.length} can be undone)</span>}
              </button>
            )}
          </div>
        )}
      </div>
    </main>
  )
}
