/**
 * What Whisper heard in each take, laid over the text the reader was reading.
 *
 * The render already transcribes every take to time the scroll and the
 * figures (preparar/alinear.py); the server matches those words to the text
 * (project.Alignment.Match) and Montar uses them to edit by words: see what
 * was said, click a word to go there, select words to cut them, and have the
 * slips pointed out.
 *
 * Whisper mishears names and rare words all the time («exige» for «exhibe»),
 * so a word that is not in the text is never a mistake by itself. Only two
 * patterns are trusted enough to raise: the same words said twice in a row (a
 * restart), and a stretch of the text with nothing said in its place.
 *
 * The analysis is pure and at module level, tested in test/useTranscripts.test.ts.
 */
import type { Cut } from './useStudio'
import type { Proposal } from './useTakeEditor'

export interface HeardWord {
  w: string
  /** Seconds into the take. */
  a: number
  b: number
  /** Runes into the text the take reads, or -1 when the word is not in it. */
  desde: number
  hasta: number
}

export interface Unheard { desde: number; hasta: number; texto: string }

export interface Transcript {
  /** What the take reads: the paragraph, with any caption read inside it. */
  texto: string
  palabras: HeardWord[]
  faltan: Unheard[]
}

/** A phrase said twice in a row: the first go is what wants cutting. */
export interface Restart {
  /** Seconds: from the abandoned go to just before the one that carries on. */
  from: number
  to: number
  /** The words repeated, as heard. */
  words: string
  /** Indices into palabras of the abandoned go, first and last. */
  first: number
  last: number
}

/** Text with nothing said where it belongs. */
export interface Skip {
  /** Seconds: where it would have been said. */
  at: number
  texto: string
  words: number
}

export function fold(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}]+/gu, '')
}

/** As forgiving as the server's match: Whisper's spelling of a rare word drifts. */
export function alike(a: string, b: string): boolean {
  if (a === b) return true
  if (a.length < 4 || b.length < 4) return false
  const n = Math.min(a.length, b.length, 5)
  return a.slice(0, n - 1) === b.slice(0, n - 1)
}

/**
 * The places where the reader started a phrase, stopped and said it again.
 *
 * The server's match takes one go as the text and leaves the other out, so a
 * restart is a run of words outside the text whose neighbours, just after or
 * just before, are the same words. Whichever go the match kept, the cut is
 * the same: from the first go to the start of the second, so what is left
 * reads straight through.
 */
export function findRestarts(t: Transcript): Restart[] {
  const ws = t.palabras
  const out: Restart[] = []
  for (let i = 0; i < ws.length; i++) {
    if (ws[i]!.desde >= 0) continue
    let j = i
    while (j + 1 < ws.length && ws[j + 1]!.desde < 0) j++
    const run = ws.slice(i, j + 1).map(w => fold(w.w))
    const k = run.length
    const score = (other: HeardWord[]) =>
      run.filter((w, n) => other[n] && w && alike(w, fold(other[n]!.w))).length
    // One word alone has to be the same word exactly («de de»); a longer run
    // may have one misheard in it.
    const enough = (s: number) => (k === 1 ? s === 1 && run[0]!.length >= 2 : s >= Math.ceil(k * 0.6))
    const after = ws.slice(j + 1, j + 1 + k)
    const before = ws.slice(Math.max(0, i - k), i)
    let first = -1
    let resume = -1
    if (after.length === k && enough(score(after))) { first = i; resume = j + 1 }
    else if (before.length === k && enough(score(before))) { first = i - k; resume = i }
    if (first >= 0) {
      const from = ws[first]!.a - 0.05
      const to = ws[resume]!.a - 0.08
      if (to - from >= 0.3) {
        out.push({
          from: Math.max(0, from), to, first, last: resume - 1,
          words: ws.slice(first, resume).map(w => w.w).join(' '),
        })
      }
    }
    i = j
  }
  return out
}

/**
 * Stretches of the text nobody said: five words or more, with less than half
 * as many unmatched words where they belong (more than that is Whisper
 * mishearing, not the reader skipping), not said somewhere else in the take
 * (a caption read at another point than the text expects), and with no time
 * to have said them in. That last test is what Whisper needs most: it often
 * hears nothing in a take's first seconds, which leaves the opening words
 * «missing» with three seconds of voice where they belong.
 */
export function findSkips(t: Transcript, duration?: number): Skip[] {
  const ws = t.palabras
  const extras = ws.filter(w => w.desde < 0).map(w => fold(w.w)).filter(Boolean)
  const out: Skip[] = []
  for (const f of t.faltan) {
    const toks = f.texto.split(/\s+/).map(fold).filter(Boolean)
    if (toks.length < 5) continue
    const elsewhere = toks.filter(x => extras.some(e => alike(x, e))).length
    if (elsewhere >= toks.length * 0.6) continue
    // The matched words either side of the gap, and what was heard between.
    let before = -1
    let after = ws.length
    ws.forEach((w, i) => {
      if (w.desde < 0) return
      if (w.hasta <= f.desde) before = i
      else if (w.desde >= f.hasta && after === ws.length) after = i
    })
    const between = ws.slice(before + 1, after).filter(w => w.desde < 0).length
    if (between >= toks.length * 0.5) continue
    // A fifth of a second a word is reading at 300 a minute: room for that
    // means the words were probably said and not heard.
    const gapFrom = before >= 0 ? ws[before]!.b : 0
    const gapTo = after < ws.length ? ws[after]!.a : (duration ?? gapFrom)
    if (gapTo - gapFrom >= toks.length * 0.2) continue
    out.push({ at: before >= 0 ? ws[before]!.b : 0, texto: f.texto.trim(), words: toks.length })
  }
  return out
}

/**
 * Words of the text that a cut takes out and that are not said again close by
 * outside the cuts. Cutting the first go of a restart removes the copy the
 * match placed in the text, but the second go still says it.
 */
export function cutWords(t: Transcript, cuts: Cut[]): HeardWord[] {
  const inCut = (w: HeardWord) => cuts.some(c => w.a >= c.from - 0.02 && w.b <= c.to + 0.02)
  const kept = t.palabras.filter(w => !inCut(w))
  return t.palabras.filter(w =>
    w.desde >= 0 && inCut(w)
    && !kept.some(k => k.desde < 0 && Math.abs(k.a - w.a) < 15 && alike(fold(k.w), fold(w.w))))
}

/** Whether a restart has already been dealt with by a cut. */
export function restartCut(r: Restart, cuts: Cut[]): boolean {
  return cuts.some(c => c.from <= r.from + 0.15 && c.to >= r.to - 0.15)
}

/**
 * How far into the text the reader is at a second of the take, as a fraction:
 * from the last word placed in the text that had started by then. Null before
 * the first one.
 */
export function progressAt(t: Transcript, seconds: number): number | null {
  const len = [...t.texto].length
  if (!len) return null
  let at: number | null = null
  for (const w of t.palabras) {
    if (w.a > seconds) break
    if (w.desde < 0) continue
    const into = w.b > w.a ? Math.min(1, (seconds - w.a) / (w.b - w.a)) : 1
    at = w.desde + into * (w.hasta - w.desde)
  }
  return at === null ? null : Math.min(1, at / len)
}

/** The restarts as cuts the editor can offer, next to the trace's and the silences. */
export function restartProposals(t: Transcript): Proposal[] {
  return findRestarts(t).map(r => ({
    from: r.from, to: r.to, kind: 'retake' as const,
    why: `dijiste «${r.words}» dos veces: esto quita la primera`,
  }))
}

/* ---------- the store ---------- */

export function useTranscripts() {
  const byId = useState<Record<string, Transcript>>('transcripts', () => ({}))
  /** Whether this studio has Whisper, and so can hear a take on request. */
  const available = useState<boolean>('transcripts-available', () => false)
  const loaded = useState<boolean>('transcripts-loaded', () => false)
  /** Takes being heard right now. */
  const hearing = useState<number[]>('transcripts-hearing', () => [])
  const error = useState<string | null>('transcripts-error', () => null)

  async function load() {
    try {
      const r = await $fetch<{ disponible: boolean; tomas: Record<string, Transcript> }>('/api/transcripts')
      byId.value = r.tomas ?? {}
      available.value = r.disponible
    } catch { /* an older server: no words, Montar works as before */ }
    loaded.value = true
  }

  function of(id: number | null | undefined): Transcript | null {
    return id == null ? null : byId.value[String(id)] ?? null
  }

  /** Hear one take now. Resolves, true if it worked, when Whisper is done: seconds. */
  async function hear(id: number): Promise<boolean> {
    if (hearing.value.includes(id)) return false
    hearing.value = [...hearing.value, id]
    error.value = null
    try {
      const t = await $fetch<Transcript>(`/api/takes/${id}/transcribe`, { method: 'POST' })
      byId.value = { ...byId.value, [String(id)]: t }
      return true
    } catch (e: unknown) {
      const data = (e as { data?: { error?: string } })?.data
      error.value = data?.error ?? 'No pude escuchar la toma.'
      return false
    } finally {
      hearing.value = hearing.value.filter(x => x !== id)
    }
  }

  return { byId, available, loaded, hearing, error, load, of, hear }
}
