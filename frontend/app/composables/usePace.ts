/**
 * The reading's pace: the goal, each paragraph's share of it, and how fast you
 * actually read, measured from your own takes.
 *
 * Two different speeds come out of this, for two different jobs:
 *
 *  - the goal's pace (seconds per word) gives each paragraph a target, so the
 *    whole reading lands on the length you picked (PacePanel);
 *  - your voice's pace (words per second *spoken*, pauses left out) drives the
 *    presentation while you record: the page moves while you talk and stops
 *    when you pause, at the rate you really read (presentador.vue, «follow»).
 *
 * The second is measured on the same microphone samples the presentation uses
 * to move the page (Take.levels, 20 per second), with the same threshold, so
 * the speed it learns is the speed it plays back.
 *
 * That threshold follows the microphone. A fixed one (0.02) read a quiet
 * microphone's softer syllables as silence: lectura 29, recorded at a fifth of
 * lectura 22's level, came out at 425 words per minute of voice, and the page
 * would have run away from the reader. Each take now sets its own: 15 % of
 * its loud end (90th percentile), never below the room's hiss.
 */

/** Voice threshold before any take has measured the microphone. */
export const VOICE_RMS = 0.01
/** Plausible words per second of voice (90 to 270 per minute), whatever the measurement says. */
const RATE_RANGE = [1.5, 4.5] as const
/** Words per spoken second before any take exists to measure: about 160 per minute of voice. */
const DEFAULT_RATE = 2.7

const GOAL_MINUTES = [10, 15, 20, 25]

const words = (text: string) => (text.match(/\S+/g) ?? []).length

export const usePace = () => {
  const studio = useStudio()

  const goal = useState('pace-goal', () => 20 * 60)
  const goalKey = computed(() => `videolectura-meta-${studio.reading.value?.lectura?.numero ?? 'x'}`)
  // Per-viewer convenience: the goal lives in this browser, and everything
  // works without it (private windows, blocked storage).
  const loaded = useState('pace-goal-key', () => '')
  watch(goalKey, (k) => {
    if (loaded.value === k) return
    loaded.value = k
    try {
      const saved = Number(localStorage.getItem(k))
      goal.value = GOAL_MINUTES.includes(saved / 60) ? saved : 20 * 60
    } catch { /* the default stands */ }
  }, { immediate: true })
  function setGoal(v: number) {
    goal.value = v
    try { localStorage.setItem(goalKey.value, String(v)) } catch { /* not kept */ }
  }

  /** Per recordable paragraph: words spoken (captions read inside included), and its quote. */
  const plan = computed(() => {
    const tails = studio.quoteTails.value
    return studio.paragraphs.value
      .filter(p => !tails.has(p.index))
      .map((p) => {
        const quote = studio.quoteOfParagraph(p.index)
        const captions = studio.inlineCaptions(p.index)
        return {
          index: p.index,
          words: words(p.text) + captions.reduce((s, c) => s + words(c.pie), 0),
          quote: quote?.dur ?? 0,
          quoteWords: quote ? words(quote.texto) : 0,
        }
      })
  })

  const holds = computed(() =>
    (studio.reading.value?.eventos?.length ?? 0) * (studio.reading.value?.pantalla?.segundosFigura ?? 3))

  /** Seconds per word the goal asks for; 0 when the goal cannot hold the quotes and holds. */
  const perWord = computed(() => {
    const total = plan.value.reduce((s, p) => s + p.words, 0)
    const quotes = plan.value.reduce((s, p) => s + p.quote, 0)
    const free = goal.value - holds.value - quotes
    return total && free > 0 ? free / total : 0
  })

  const target = (p: { words: number; quote: number }) => p.words * perWord.value + p.quote
  const targetOf = (index: number) => {
    const p = plan.value.find(x => x.index === index)
    return p ? target(p) : 0
  }

  /**
   * A take far too short for its words (faster than 400 per minute) is not a
   * reading of the paragraph: a false start, a take stopped at once. It still
   * is what the video uses, so Ritmo says so, but it would make nonsense of
   * the overall pace.
   */
  function incomplete(index: number) {
    const p = plan.value.find(x => x.index === index)
    const k = kept(index)
    if (!p || k === null || p.words < 8) return false
    return ((p.words - p.quoteWords) / Math.max(0.1, k - p.quote)) * 60 > 400
  }

  function kept(index: number) {
    const t = studio.takeOfParagraph(index)
    if (!t) return null
    return Math.max(0, t.duration - (t.cuts ?? []).reduce((s, c) => s + (c.to - c.from), 0))
  }

  /** A take's voice threshold: 15 % of its loud end, above the hiss; null for a take with no speech in it. */
  function thresholdOf(levels: { r: number }[]) {
    const r = levels.map(l => l.r).sort((a, b) => a - b)
    const at = (q: number) => r[Math.min(r.length - 1, Math.floor(r.length * q))] ?? 0
    if (at(0.9) < 0.012) return null
    return Math.max(0.15 * at(0.9), 1.5 * at(0.1), 0.003)
  }

  /** Your voice: words per second spoken and the threshold it was measured at, over the takes in use. */
  const voice = computed(() => {
    let said = 0
    let voiced = 0
    const thresholds: number[] = []
    for (const p of plan.value) {
      const t = studio.takeOfParagraph(p.index)
      const L = t?.levels
      if (!t || !L || L.length < 20 || t.cuts?.length) continue
      const th = thresholdOf(L)
      if (th === null) continue
      let v = 0
      for (let i = 1; i < L.length; i++) {
        if (L[i]!.r > th) v += L[i]!.t - L[i - 1]!.t
      }
      if (v < 2) continue
      said += Math.max(0, p.words - p.quoteWords)
      voiced += v
      thresholds.push(th)
    }
    thresholds.sort((a, b) => a - b)
    const threshold = thresholds.length ? thresholds[Math.floor(thresholds.length / 2)]! : VOICE_RMS
    const rate = voiced >= 20
      ? Math.min(RATE_RANGE[1], Math.max(RATE_RANGE[0], said / voiced))
      : DEFAULT_RATE
    return { rate, threshold, measured: voiced >= 20 }
  })
  const voiceRate = computed(() => voice.value.rate)
  const measured = computed(() => voice.value.measured)

  /** The whole reading: what is recorded against its share of the goal, and where it lands. */
  const overall = computed(() => {
    let done = 0
    let doneGoal = 0
    let doneWords = 0
    let doneQuotes = 0
    let rest = 0
    for (const p of plan.value) {
      const k = kept(p.index)
      if (k === null || incomplete(p.index)) { rest += target(p); continue }
      done += k
      doneGoal += target(p)
      doneWords += p.words
      doneQuotes += p.quote
    }
    const speaking = done - doneQuotes
    return {
      ahead: doneGoal - done,
      landing: done + rest + holds.value,
      wpm: speaking > 0 ? Math.round((doneWords / speaking) * 60) : 0,
      goalWpm: perWord.value ? Math.round(60 / perWord.value) : 0,
      started: done > 0,
    }
  })

  /**
   * What the presentation needs to follow a paragraph: where it runs in the
   * strip, how many words it holds, where captions are read (the page waits
   * while you read them, they are not on it there), and your rate.
   */
  function followOf(index: number) {
    const p = studio.paragraphs.value[index]
    if (!p) return null
    const pageWords = words(p.text)
    const pauses = studio.inlineCaptions(index).map(c => ({
      at: words(p.text.slice(0, c.at)),
      length: words(c.pie),
    }))
    return { from: p.f, to: p.fEnd, pageWords, pauses, rate: voice.value.rate, threshold: voice.value.threshold }
  }

  /** Whether the presentation's page follows your voice while you record. */
  const followVoice = useState('pace-follow-voice', () => true)

  return {
    followVoice,
    GOALS: GOAL_MINUTES.map(m => ({ label: `${m} min`, value: m * 60 })),
    goal, setGoal, plan, perWord, target, targetOf, kept, incomplete, overall, voiceRate, measured, followOf,
  }
}
