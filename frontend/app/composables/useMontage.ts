/**
 * The montage as it will be delivered: every take in the order the passage
 * runs, with its cuts already taken out.
 *
 * The render is the truth, but the render is minutes away. This is the same
 * arithmetic the Go side does — OrderedTakes over KeptSpans — done in the
 * browser so the assembled reading can be watched now, at the point where a
 * splice is still cheap to fix.
 */
import type { Take } from './useStudio'
import { preferred } from './useStudio'
import { keptSpans, removedBy } from './useTakeEditor'
import { cutWords, findRestarts, findSkips, restartCut } from './useTranscripts'

/** One stretch of one take, placed on the finished video's clock. */
export interface Segment {
  takeId: number
  label: string
  paragraph: number
  /** Seconds within the take's own recording. */
  from: number
  to: number
  /** Second of the finished video this stretch begins at. */
  startsAt: number
}

/** A quotation of a few words for a flag, cut at a word. */
function short(text: string, max = 48): string {
  const t = text.trim()
  if (t.length <= max) return t
  const at = t.lastIndexOf(' ', max)
  return `${t.slice(0, at > 20 ? at : max)}…`
}

/** Something about a take worth a look before the render. */
export interface Flag {
  kind: 'satura' | 'incompleta' | 'lenta' | 'rapida' | 'cita' | 'nombre' | 'repite' | 'salta' | 'corta'
  /** Short, for a chip. */
  label: string
  /** What it means, for a title. */
  detail: string
  /** Loud: it will be heard in the video as it is. */
  severe: boolean
}

export const useMontage = () => {
  const studio = useStudio()
  const transcripts = useTranscripts()

  /**
   * Takes in the order the passage runs, not the order they were recorded.
   * A paragraph read again after a stumble gets a later id but belongs where
   * its text is; this mirrors the server so the preview cannot disagree with
   * the render.
   */
  const ordered = computed<Take[]>(() => {
    // One take per slot — the newest — and nothing that has been cut away
    // entirely. The same rules the server applies, so the preview and the
    // render cannot disagree about what the video contains.
    //
    // A slot is a paragraph *and* whether it is the lámina, not the paragraph
    // alone. Keyed on the paragraph by itself, the plate and the reading of
    // the paragraph that announces it collided, the plate won on id, and the
    // reading vanished from the preview while the render kept both.
    const newest = new Map<string, Take>()
    for (const take of studio.takes.value) {
      // And which figure: a paragraph can name two.
      const slot = `${take.paragraph}:${take.plate ? `lamina:${take.figure ?? ''}` : 'lectura'}`
      const seen = newest.get(slot)
      // The take the reader chose («Usar esta»), else the newest: the rule
      // the render uses (session.go, preferred). Picking the newest here
      // alone made the preview play a take the video does not use, and
      // «borrarlas» delete the one it does.
      if (!seen || preferred(take, seen)) newest.set(slot, take)
    }
    return [...newest.values()]
      .filter(t => t.duration - removedBy(t.cuts ?? []) > 0)
      .sort((a, b) => {
        if (a.paragraph !== b.paragraph) return a.paragraph - b.paragraph
        // The plate follows the paragraph that announces it.
        if (a.plate !== b.plate) return a.plate ? 1 : -1
        if (a.from !== b.from) return a.from - b.from
        return a.id - b.id
      })
  })

  /** Takes kept on disk but left out of the video, so they can be cleaned up. */
  const superseded = computed(() => {
    const used = new Set(ordered.value.map(t => t.id))
    return studio.takes.value.filter(t => !used.has(t.id))
  })

  const segments = computed<Segment[]>(() => {
    const out: Segment[] = []
    let clock = 0
    for (const take of ordered.value) {
      for (const span of keptSpans(take.cuts ?? [], take.duration)) {
        out.push({
          takeId: take.id,
          label: take.label,
          paragraph: take.paragraph,
          from: span.from,
          to: span.to,
          startsAt: clock,
        })
        clock += span.to - span.from
      }
    }
    return out
  })

  const total = computed(() =>
    segments.value.reduce((s, x) => s + (x.to - x.from), 0),
  )

  /** The segment playing at a second of the finished video. */
  function segmentAt(seconds: number): Segment | null {
    const list = segments.value
    if (!list.length) return null
    let lo = 0
    let hi = list.length - 1
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2)
      if (list[mid]!.startsAt <= seconds) lo = mid
      else hi = mid - 1
    }
    return list[lo]!
  }

  /** Where in its own take a second of the finished video lands. */
  function sourceTime(seconds: number) {
    const segment = segmentAt(seconds)
    if (!segment) return null
    return { segment, at: segment.from + (seconds - segment.startsAt) }
  }

  /**
   * Paragraphs with no take. The one number that says whether the reading is
   * finished, and the list that says what is left.
   *
   * The tail paragraphs of a quote are not counted: they are the same clip
   * continuing, already covered by the take of the paragraph it starts in.
   */
  const missing = computed(() =>
    studio.paragraphs.value.filter(
      p => !studio.quoteTails.value.has(p.index) && !studio.takeOfParagraph(p.index),
    ),
  )

  /** Second of the finished video a second of a take lands on; null for a take the video leaves out. */
  function montageTime(takeId: number, seconds: number): number | null {
    let last: Segment | null = null
    for (const s of segments.value) {
      if (s.takeId !== takeId) continue
      // Inside a cut: where the video resumes.
      if (seconds < s.from) return s.startsAt
      if (seconds <= s.to) return s.startsAt + (seconds - s.from)
      last = s
    }
    return last ? last.startsAt + (last.to - last.from) : null
  }

  /** Where a paragraph with no take would sit, so the gap can be drawn. */
  const gaps = computed(() => missing.value.map((p) => {
    const after = segments.value.find(s => s.paragraph > p.index)
    return { paragraph: p.index, at: after ? after.startsAt : total.value }
  }))

  /*
   * What is worth a look before the render, take by take. Every one of these
   * used to be visible only in Grabar, one paragraph at a time, or not at all.
   *
   * The pace is judged against the reader's own: a take much slower than
   * their median likely holds a long pause or a sentence read twice, which is
   * exactly what Montar is for. Against the goal it would flag everything the
   * day the goal is set too short.
   */
  const pace = usePace()

  const speechRate = (take: Take) => {
    const p = pace.plan.value.find(x => x.index === take.paragraph)
    if (!p || take.plate || p.words < 8) return null
    const kept = take.duration - removedBy(take.cuts ?? [])
    return (p.words - p.quoteWords) / Math.max(0.1, kept - p.quote)
  }

  const medianRate = computed(() => {
    const rates = ordered.value
      .map(speechRate)
      .filter((r): r is number => r !== null && r * 60 <= 400)
      .sort((a, b) => a - b)
    return rates.length >= 5 ? rates[Math.floor(rates.length / 2)]! : null
  })

  function flagsOf(take: Take): Flag[] {
    const out: Flag[] = []
    if (take.clips) {
      out.push({
        kind: 'satura', label: 'satura', severe: true,
        detail: `El micrófono saturó ${take.clips} ${take.clips === 1 ? 'vez' : 'veces'}: se oye como un chasquido.`,
      })
    }
    const rate = speechRate(take)
    const median = medianRate.value
    if (rate !== null && rate * 60 > 400) {
      out.push({
        kind: 'incompleta', label: 'incompleta', severe: true,
        detail: `Dura demasiado poco para sus palabras (${Math.round(rate * 60)} por minuto): parece cortada.`,
      })
    }
    else if (rate !== null && median) {
      if (rate < median * 0.65) {
        out.push({
          kind: 'lenta', label: 'lenta', severe: false,
          detail: 'Mucho más lenta que tus otras tomas: quizá una pausa larga o una frase leída dos veces.',
        })
      }
      else if (rate > median * 1.5) {
        out.push({
          kind: 'rapida', label: 'rápida', severe: false,
          detail: 'Mucho más rápida que tus otras tomas: revisa que no falte una frase.',
        })
      }
    }
    if (!take.plate) {
      const quote = studio.quoteOfParagraph(take.paragraph)
      if (quote && !(take.cues ?? []).some(c => c.quote === quote.clip)) {
        out.push({
          kind: 'cita', label: 'sin cita', severe: true,
          detail: `La cita de ${quote.personaje} no sonó en esta toma (N): el video la dejaría muda.`,
        })
      }
      else if (quote && studio.speakerLabel(take.paragraph) && !studio.saysTheName(take, quote.clip)) {
        out.push({
          kind: 'nombre', label: 'sin nombre', severe: false,
          detail: `No se oye «${quote.personaje}.» antes de la cita.`,
        })
      }
    }
    // What Whisper heard, for the takes it has: only patterns it is
    // trustworthy on (useTranscripts).
    const heard = take.plate ? null : transcripts.of(take.id)
    if (heard) {
      const cuts = take.cuts ?? []
      const skips = findSkips(heard, take.duration)
      if (skips.length) {
        const words = skips.reduce((n, x) => n + x.words, 0)
        out.push({
          kind: 'salta', label: 'salta texto', severe: true,
          detail: `No se oye «${short(skips[0]!.texto)}»${skips.length > 1 ? ` ni ${skips.length - 1} tramo(s) más` : ''} (${words} palabras) y no hubo tiempo de decirlo: ¿te lo saltaste?`,
        })
      }
      const restarts = findRestarts(heard).filter(r => !restartCut(r, cuts))
      if (restarts.length) {
        out.push({
          kind: 'repite', label: 'repite', severe: false,
          detail: `Dices «${short(restarts[0]!.words)}» dos veces${restarts.length > 1 ? `, y ${restarts.length - 1} repetición(es) más` : ''}: en sus palabras está el botón para cortarlo.`,
        })
      }
      const lost = cutWords(heard, cuts)
      if (lost.length >= 3) {
        out.push({
          kind: 'corta', label: 'corte con texto', severe: false,
          detail: `Un corte quita «${short(lost.map(w => w.w).join(' '))}», que no se dice en otra parte de la toma.`,
        })
      }
    }
    return out
  }

  /** The takes in the video with something to look at, in the order they play. */
  const flagged = computed(() =>
    ordered.value.map(take => ({ take, flags: flagsOf(take) })).filter(x => x.flags.length))

  const flagsById = computed(() => new Map(flagged.value.map(x => [x.take.id, x.flags])))

  return {
    ordered, superseded, segments, total, segmentAt, sourceTime, missing,
    montageTime, gaps, flagsOf, flagged, flagsById,
  }
}
