/**
 * «¿Qué sigo?»: the one thing to do next, from what the studio already knows.
 *
 * No model and no guessing: the same signals the steps show (paragraphs
 * without a take, Montar's flags, whether the video is current, the review
 * list, the description) read in the order the work goes. A step that blocks
 * the delivery comes first; a flag worth a listen but not blocking (a slow
 * take, a phrase said twice) is mentioned and does not hold the line back.
 *
 * Pure and at module level, tested in test/useNextStep.test.ts.
 */

export interface NextStepInput {
  /** Paragraphs (0-based) still without a take, in order. */
  missing: number[]
  /** Takes in the video with Montar flags, in the order they play. */
  flagged: { takeId: number; paragraph: number; flags: { label: string; severe: boolean }[] }[]
  /** The video on disk; null when there is none. actual is false when the takes moved on. */
  video: { actual?: boolean; cambios?: { tomas: number; preparacion: boolean } } | null
  /** A render in progress, 0 to 1. */
  rendering: number | null
  /** Review list ticks for the current video, done of total. */
  review: { done: number; total: number }
  /** The saved description, and how many [brackets] are left in it; null when not saved. */
  description: { blanks: number } | null
}

export type NextAction =
  | { kind: 'record'; paragraph: number }
  | { kind: 'take'; takeId: number }
  | { kind: 'scope'; scope: 'render' }

export interface NextStep {
  /** What to do, as an instruction. */
  text: string
  /** Why, or what else is worth knowing, in a few words. */
  detail?: string
  action?: NextAction
  /** The button's words. */
  label?: string
  /** Nothing left in the studio. */
  done?: boolean
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)

export function nextStep(s: NextStepInput): NextStep {
  if (s.rendering !== null) {
    return {
      text: `Renderizando, ${Math.round(s.rendering * 100)} %.`,
      detail: 'Puedes seguir usando el estudio mientras tanto.',
    }
  }

  if (s.missing.length) {
    const p = s.missing[0]!
    return {
      text: `Graba el ¶${p + 1}.`,
      detail: s.missing.length > 1 ? `Faltan ${s.missing.length} párrafos por grabar.` : 'Es el último que falta.',
      action: { kind: 'record', paragraph: p },
      label: 'Grabarlo',
    }
  }

  const severe = s.flagged.filter(x => x.flags.some(f => f.severe))
  if (severe.length) {
    const x = severe[0]!
    const what = x.flags.filter(f => f.severe).map(f => f.label).join(', ')
    return {
      text: `Revisa el ¶${x.paragraph + 1} en Montar: ${what}.`,
      detail: severe.length > 1
        ? `${severe.length} tomas tienen algo que se oiría en el video.`
        : 'Es lo único que se oiría mal en el video.',
      action: { kind: 'take', takeId: x.takeId },
      label: 'Abrir en Montar',
    }
  }

  const minor = s.flagged.length
  const minorNote = minor
    ? `Antes, si quieres, oye ${minor === 1 ? 'la toma marcada' : `las ${minor} tomas marcadas`} en Montar.`
    : undefined

  if (!s.video) {
    return {
      text: 'Renderiza el video.',
      detail: minorNote ?? 'Todos los párrafos tienen toma.',
      action: { kind: 'scope', scope: 'render' },
      label: 'Ir a Renderizar',
    }
  }
  if (s.video.actual === false) {
    const c = s.video.cambios
    const why = c?.tomas
      ? `Desde el último render ${c.tomas === 1 ? 'cambió 1 toma' : `cambiaron ${c.tomas} tomas`}.`
      : c?.preparacion ? 'Desde el último render cambió la preparación.' : 'El video quedó desactualizado.'
    return {
      text: 'Vuelve a renderizar.',
      detail: minorNote ? `${why} ${minorNote}` : why,
      action: { kind: 'scope', scope: 'render' },
      label: 'Ir a Renderizar',
    }
  }

  if (s.review.done < s.review.total) {
    return {
      text: 'Mira el video y marca la lista de revisión.',
      detail: `Llevas ${s.review.done} de ${s.review.total}.`,
      action: { kind: 'scope', scope: 'render' },
      label: 'Ir al video',
    }
  }

  if (!s.description || s.description.blanks > 0) {
    return {
      text: 'Completa la descripción para YouTube.',
      detail: s.description
        ? `${plural(s.description.blanks, 'Queda', 'Quedan')} ${s.description.blanks} ${plural(s.description.blanks, 'espacio', 'espacios')} entre corchetes.`
        : 'El estudio la escribe; tú pones lo que solo sabes tú y la guardas.',
      action: { kind: 'scope', scope: 'render' },
      label: 'Ir a Entregar',
    }
  }

  return {
    text: 'Listo para entregar.',
    detail: 'Súbelo a YouTube (no para niños) y responde el correo «Ganador y elegibles…» solo al profesor.',
    done: true,
  }
}

/* ---------- the review ticks, shared ---------- */

/** RenderReview keeps the ticks per video in this browser; the line reads them too. */
export function useReviewTicks() {
  return useState<Record<string, boolean[]>>('review-ticks', () => ({}))
}

/** The ticks saved in this browser for a video, by its modification time. */
export function loadTicks(modified: string, total: number): boolean[] {
  try {
    const saved = JSON.parse(localStorage.getItem(`videolectura-revision:${modified}`) ?? '[]') as boolean[]
    return Array.from({ length: total }, (_, i) => !!saved[i])
  } catch { return Array.from({ length: total }, () => false) }
}

/** How many review checks there are (RenderReview's list). */
export const REVIEW_CHECKS = 7
