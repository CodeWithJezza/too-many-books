import { useState } from 'react'
import { Jacket } from '../components/Jacket'
import { Icon } from '../components/Icon'
import { Stars } from '../components/Stars'
import { formatDate, precisionNote } from '../lib/dates'
import { genre, inkOf } from '../lib/genres'
import { findDescription, type FoundDescription } from '../metadata/findDescription'
import { useLookupMode } from '../settings'
import { LookupOffError, saveDescription, useWorkDetail } from '../storage'
import type { Format, ReadingStatus, Work } from '../types'

const FORMAT: Record<Format, string> = { ebook: 'Ebook', audiobook: 'Audiobook', print: 'Print' }
const STATUS: Record<ReadingStatus, string> = { reading: 'Reading now', finished: 'Finished', dnf: 'Did not finish' }

const SHORT = 300

/** Text cut to a short blurb, with a toggle for the rest. */
function Blurb({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const long = text.length > SHORT
  return (
    <>
      <p className="desc-text">{long && !open ? `${text.slice(0, SHORT).replace(/\s+\S*$/, '')}…` : text}</p>
      {long && <button type="button" className="btn-link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Show less' : 'Read more'}</button>}
    </>
  )
}

/** A saved description, or an on-demand way to find one. Nothing is fetched until the reader asks, and nothing is kept until they save. */
function Description({ work }: { work: Work & { id: number } }) {
  const [state, setState] = useState<{ kind: 'idle' } | { kind: 'loading' } | { kind: 'found'; result: FoundDescription } | { kind: 'none'; tried: string } | { kind: 'error'; message: string }>({ kind: 'idle' })
  const [saving, setSaving] = useState(false)
  const lookups = useLookupMode()
  const text = work.description

  async function look() {
    setState({ kind: 'loading' })
    try {
      const result = await findDescription(work)
      setState(result.text ? { kind: 'found', result } : { kind: 'none', tried: work.tags.includes('manga') || work.tags.includes('light novel') ? 'AniList' : 'Open Library' })
    } catch (e) {
      setState({ kind: 'error', message: e instanceof LookupOffError ? 'Online lookups are off.' : 'Could not reach the catalog. Try again, or type one in Edit.' })
    }
  }

  async function keep(result: FoundDescription) {
    setSaving(true)
    try {
      await saveDescription(work.id, result.text!, result.found)
      setState({ kind: 'idle' })
    } catch {
      setState({ kind: 'error', message: 'That did not save. Nothing changed.' })
    } finally {
      setSaving(false)
    }
  }

  if (text) {
    return (
      <section aria-labelledby="desc-h" className="work-desc">
        <h3 id="desc-h" className="section-head">Description</h3>
        <Blurb text={text} />
      </section>
    )
  }
  // With lookups off there is nothing to offer, so the section is absent rather than a dead end.
  if (lookups === 'off') return null
  return (
    <section aria-labelledby="desc-h" className="work-desc">
      <h3 id="desc-h" className="section-head">Description</h3>
      {state.kind === 'found' ? (
        <>
          <Blurb text={state.result.text!} />
          <p className="hint">From {state.result.from}. It is only a suggestion until you keep it.</p>
          <div className="form-actions">
            <button type="button" className="btn-primary sm" disabled={saving} onClick={() => void keep(state.result)}>Keep this</button>
            <button type="button" className="btn-quiet" onClick={() => setState({ kind: 'idle' })}>Not this</button>
          </div>
        </>
      ) : (
        <div className="desc-find" role="status">
          {state.kind === 'loading' && <p className="hint">Looking…</p>}
          {state.kind === 'none' && <p className="hint">{state.tried} has no description for this one. You can type one in Edit.</p>}
          {state.kind === 'error' && <p className="hint">{state.message}</p>}
          {state.kind !== 'loading' && <button type="button" className="btn-link" onClick={() => void look()}>{state.kind === 'idle' ? 'Find a description' : 'Try again'}</button>}
        </div>
      )}
    </section>
  )
}

export function WorkPanel({ id, onClose, onEdit, onOpenSeries }: { id?: number; onClose: () => void; onEdit: (id: number) => void; onOpenSeries: (name: string) => void }) {
  const work = useWorkDetail(id)

  return (
    <aside className="panel" aria-label="Work details">
      <button type="button" className="panel-close" onClick={onClose} aria-label="Close details">
        <Icon name="back" />
        <span>Library</span>
      </button>
      {work === undefined || work === null ? (
        <div className="panel-empty">
          <p className="panel-empty-title">Pick a book</p>
          <p>Its readings, loans and tags open here.</p>
        </div>
      ) : (
        <div className="panel-body" key={work.id} style={{ ['--ink-genre' as string]: inkOf(work.genres) }}>
          <header className="work-head">
            <Jacket work={work} size="panel" />
            <div>
              <h2>{work.title}</h2>
              <p className="work-author">{work.author}</p>
              <p className="work-meta">
                {work.series && <button type="button" className="btn-link inline" onClick={() => onOpenSeries(work.series!.name)}>{work.series.name} #{work.series.position}</button>}
                {work.series && work.pageCount ? ' · ' : ''}
                {work.pageCount ? `${work.pageCount} pages` : ''}
              </p>
              <button type="button" className="btn-quiet edit-btn" onClick={() => onEdit(work.id)}>Edit</button>
            </div>
          </header>

          <ul className="chips-static" aria-label="Genres and tags">
            {work.genres.map((g) => (
              <li key={g} className="chip-genre" style={{ ['--ink-genre' as string]: genre(g).ink }}>{genre(g).label}</li>
            ))}
            {work.tags.map((t) => <li key={t} className="chip-tag">{t}</li>)}
            {work.synthetic && <li className="chip-tag">Sample book · invented data</li>}
            {work.shelves.includes('want') && <li className="chip-tag">On Want to read</li>}
          </ul>

          <Description work={work} />

          <section aria-labelledby="readings-h">
            <h3 id="readings-h" className="section-head">Readings <span>{work.readings.length}</span></h3>
            {work.readings.length === 0 && <p className="none">No readings yet.</p>}
            <ol className="rows">
              {[...work.readings].reverse().map((r) => (
                <li key={r.id} className="row">
                  <div className="row-main">
                    <span className="row-title">{FORMAT[r.format]} · {STATUS[r.status]}</span>
                    {r.status !== 'reading' && r.status !== 'finished' && <span className="row-tag">DNF</span>}
                    <Stars value={r.rating} />
                  </div>
                  <div className="row-sub">
                    {r.status === 'reading'
                      ? <>Started {formatDate(r.start)}</>
                      : <>
                          {r.status === 'dnf' ? 'Stopped ' : ''}{formatDate(r.finish)}
                          {precisionNote(r.finish) && <em> ({precisionNote(r.finish)})</em>}
                          {r.start && <> · started {formatDate(r.start)}</>}
                        </>}
                  </div>
                  {r.review && <p className="row-review">{r.review}</p>}
                </li>
              ))}
            </ol>
          </section>

          {work.loans.length > 0 && (
            <section aria-labelledby="loans-h">
              <h3 id="loans-h" className="section-head">Loans <span>{work.loans.length}</span></h3>
              <ol className="rows">
                {work.loans.map((l) => (
                  <li key={l.id} className="row">
                    <div className="row-main"><span className="row-title">{l.source === 'libby' ? 'Libby' : 'Library'}{l.format ? ` · ${FORMAT[l.format]}` : ""}</span></div>
                    <div className="row-sub">Borrowed {l.borrowed ? formatDate(l.borrowed) : 'date unknown'}{l.library ? ` · ${l.library}` : ''}</div>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>
      )}
    </aside>
  )
}
