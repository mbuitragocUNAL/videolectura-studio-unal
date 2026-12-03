<script setup lang="ts">
/**
 * How long this paragraph should take, for the whole reading to land on the
 * length you are aiming for.
 *
 * The rules allow 5 to 25 minutes (2.k). Pick a goal and the time left after
 * the quotes (their clips play inside the takes) and the figure holds (the
 * render adds them in silence) is shared out by words, so a paragraph's target
 * is its words, the caption read inside it included, at that pace. While you
 * record it, the bar fills against that target: a metronome you can see. It
 * never ticks out loud, because a tick would be in the take.
 */
const props = defineProps<{ paragraph: number }>()

const studio = useStudio()
const transport = useTransport()

const GOALS = [10, 15, 20, 25].map(m => ({ label: `${m} min`, value: m * 60 }))
const key = computed(() => `videolectura-meta-${studio.reading.value?.lectura?.numero ?? 'x'}`)
const goal = ref(20 * 60)
// Per-viewer convenience: the goal lives in this browser, and the panel works
// without it (private windows, blocked storage).
watch(key, (k) => {
  try {
    const saved = Number(localStorage.getItem(k))
    goal.value = GOALS.some(g => g.value === saved) ? saved : 20 * 60
  } catch { /* the default stands */ }
}, { immediate: true })
watch(goal, (v) => { try { localStorage.setItem(key.value, String(v)) } catch { /* not kept */ } })

const words = (text: string) => (text.match(/\S+/g) ?? []).length

/** Per recordable paragraph: words spoken (caption included) and quote seconds. */
const plan = computed(() => {
  const tails = studio.quoteTails.value
  return studio.paragraphs.value
    .filter(p => !tails.has(p.index))
    .map(p => ({
      index: p.index,
      words: words(p.text) + studio.inlineCaptions(p.index).reduce((s, c) => s + words(c.pie), 0),
      quote: studio.quoteOfParagraph(p.index)?.dur ?? 0,
    }))
})

const holds = computed(() =>
  (studio.reading.value?.eventos?.length ?? 0) * (studio.reading.value?.pantalla?.segundosFigura ?? 3))

/** Seconds per word the goal asks for. */
const perWord = computed(() => {
  const totalWords = plan.value.reduce((s, p) => s + p.words, 0)
  const quotes = plan.value.reduce((s, p) => s + p.quote, 0)
  const free = goal.value - holds.value - quotes
  return totalWords && free > 0 ? free / totalWords : 0
})

const target = (p: { words: number; quote: number }) => p.words * perWord.value + p.quote

function kept(index: number) {
  const t = studio.takeOfParagraph(index)
  if (!t) return null
  return Math.max(0, t.duration - (t.cuts ?? []).reduce((s, c) => s + (c.to - c.from), 0))
}

const here = computed(() => plan.value.find(p => p.index === props.paragraph) ?? null)
const goalHere = computed(() => (here.value ? target(here.value) : 0))
const lastHere = computed(() => kept(props.paragraph))

const live = computed(() =>
  (transport.recording.value || transport.paused.value) && transport.paragraph.value === props.paragraph
    ? transport.state.value.recorded
    : null)

/** What the bar shows: the take being recorded, or the one in use. */
const shown = computed(() => live.value ?? lastHere.value)
const scale = computed(() => Math.max(goalHere.value, shown.value ?? 0) * 1.15 || 1)
/** Within 15 % of the target is on pace. */
const tone = computed(() => {
  if (shown.value === null || !goalHere.value) return 'neutral'
  const r = shown.value / goalHere.value
  return r > 1.15 ? 'slow' : r < 0.85 && live.value === null ? 'fast' : 'ok'
})

/** The whole reading: what is recorded against its share of the goal, and where it lands. */
const overall = computed(() => {
  let done = 0
  let doneGoal = 0
  let doneWords = 0
  let doneQuotes = 0
  let rest = 0
  for (const p of plan.value) {
    const k = kept(p.index)
    if (k === null) { rest += target(p); continue }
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

const fmt = (s: number) => {
  const sec = Math.round(Math.abs(s))
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
}
</script>

<template>
  <section class="min-w-0">
    <div class="flex items-center gap-2 mb-2">
      <UIcon name="i-lucide-gauge" class="size-4 text-score-dim" />
      <h2 class="text-[14px] font-semibold text-highlighted">Ritmo</h2>
      <span class="ml-auto text-[12px] text-score-dim">meta</span>
      <USelect v-model="goal" :items="GOALS" size="xs" class="w-[92px]" aria-label="Duración que buscas para la lectura" />
    </div>

    <p v-if="!perWord" class="text-[13px] text-warning">
      Con las citas y las pausas de las figuras, {{ fmt(goal) }} no alcanza: elige una meta más larga.
    </p>
    <template v-else-if="here">
      <div class="flex items-baseline gap-1.5 text-[13px]">
        <span class="text-score-dim">Este párrafo</span>
        <b class="tabular text-highlighted">~{{ fmt(goalHere) }}</b>
        <span class="text-score-faint">· {{ here.words }} palabras<template v-if="here.quote"> + cita {{ fmt(here.quote) }}</template></span>
      </div>

      <!-- The bar: target as a tick, the take as a fill. -->
      <div class="relative h-[10px] mt-2 rounded-[3px] bg-score-grid overflow-hidden" role="img"
           :aria-label="`Meta ${fmt(goalHere)}${shown !== null ? `, toma ${fmt(shown)}` : ''}`">
        <div
          v-if="shown !== null"
          class="absolute inset-y-0 left-0 rounded-[3px]"
          :class="tone === 'slow' ? 'bg-[var(--color-voice-zenon)]' : tone === 'fast' ? 'bg-warning' : 'bg-[var(--color-voice-glaucon)]'"
          :style="{ width: `${Math.min(100, (shown / scale) * 100)}%` }"
        />
        <div class="absolute inset-y-[-2px] w-[2px] bg-[var(--ui-bg-inverted)]" :style="{ left: `${(goalHere / scale) * 100}%` }" />
      </div>
      <div class="mt-1 text-[12px] tabular">
        <span v-if="live !== null" :class="tone === 'slow' ? 'text-[var(--color-voice-zenon)]' : 'text-score-dim'">
          Grabando {{ fmt(live) }} de ~{{ fmt(goalHere) }}<template v-if="tone === 'slow'"> · ya pasaste la meta</template>
        </span>
        <span v-else-if="lastHere !== null" class="text-score-dim">
          La toma en uso dura {{ fmt(lastHere) }}:
          <template v-if="tone === 'ok'">a buen ritmo.</template>
          <template v-else-if="tone === 'slow'">{{ fmt(lastHere - goalHere) }} más que la meta.</template>
          <template v-else>{{ fmt(goalHere - lastHere) }} menos que la meta.</template>
        </span>
        <span v-else class="text-score-faint">Sin toma todavía.</span>
      </div>

      <div v-if="overall.started" class="mt-3 pt-2 border-t border-score-grid text-[12px] text-score-dim leading-[1.5]">
        Lees a <b class="tabular text-highlighted">{{ overall.wpm }}</b> palabras/min; la meta pide
        <b class="tabular text-highlighted">{{ overall.goalWpm }}</b>.
        <template v-if="Math.abs(overall.ahead) >= 5">
          Vas {{ fmt(overall.ahead) }} {{ overall.ahead > 0 ? 'por debajo' : 'por encima' }} de la meta en lo grabado.
        </template>
        Así, la lectura quedaría en <b class="tabular text-highlighted">~{{ fmt(overall.landing) }}</b>.
      </div>
    </template>
  </section>
</template>
