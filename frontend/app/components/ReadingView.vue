<script setup lang="ts">
/**
 * The paragraph you are recording, full screen, in large type: the page you
 * read from.
 *
 * It replaces the presentation window, which showed the scanned book page.
 * This shows the text the video is made of instead, with what the book keeps
 * elsewhere put where you need it: the caption of a figure named for the
 * first time sits at the end of the sentence that names it, with the figure,
 * so you read straight on (2.d); the quote says which key fires it.
 *
 * While you record, it moves with your voice. Every word carries its place in
 * what you say (captions included), and `said` (useTransport: words spoken so
 * far, advancing only while the microphone hears you) brings that word up to
 * the eye line, never above where the paragraph started. A paragraph that
 * fits on screen does not move at all.
 *
 * The same component is the second-screen mirror (/presentador), fed over a
 * channel instead of by props from the console.
 */
const props = defineProps<{
  paragraph: number
  said: number
  phase: 'idle' | 'armed' | 'recording' | 'paused'
  recorded: number
  plate: boolean
  figure: string
  followVoice: boolean
  /** The second-screen copy: no hints about keys, nothing to close. */
  mirror?: boolean
}>()
const emit = defineEmits<{ close: [] }>()

const studio = useStudio()

const words = (text: string) => text.match(/\S+/g) ?? []

/** Previous, current and next paragraph; the current one cut into words, captions in place. */
const current = computed(() => {
  const p = studio.paragraphs.value[props.paragraph]
  if (!p) return null
  const pieces: ({ kind: 'words'; list: { w: string; i: number }[] } | { kind: 'caption'; nombre: string; figura: string; list: { w: string; i: number }[] })[] = []
  let i = 0
  let from = 0
  const take = (text: string) => words(text).map(w => ({ w, i: i++ }))
  for (const c of studio.inlineCaptions(props.paragraph)) {
    pieces.push({ kind: 'words', list: take(p.text.slice(from, c.at)) })
    pieces.push({ kind: 'caption', nombre: c.nombre, figura: c.figura, list: take(c.pie) })
    from = c.at
  }
  pieces.push({ kind: 'words', list: take(p.text.slice(from)) })
  return { pieces, total: i }
})
const before = computed(() => studio.paragraphs.value[props.paragraph - 1]?.text ?? '')
const after = computed(() => studio.paragraphs.value[props.paragraph + 1]?.text ?? '')
const quote = computed(() => studio.quoteOfParagraph(props.paragraph))
const label = computed(() => studio.speakerLabel(props.paragraph))
const fixed = computed(() => {
  const p = studio.paragraphs.value[props.paragraph]
  if (!p) return []
  const first = studio.lines.value[p.from]?.n ?? 0
  const last = studio.lines.value[p.to]?.n ?? 0
  return [...new Set((studio.reading.value?.persistencias ?? [])
    .filter(f => f.nDesde <= last && f.nHasta >= first)
    .map(f => studio.figureName(f.figura)))]
})
const plateCaption = computed(() =>
  studio.reading.value?.figuras?.find(f => f.id === props.figure)?.pie ?? '')

/* ---------- following the voice ---------- */

const scroller = useTemplateRef<HTMLElement>('scroller')
const here = useTemplateRef<HTMLElement>('here')

/** Put the paragraph's start a fifth of the way down: what was just read is above, what comes is below. */
async function place(smooth: boolean) {
  await nextTick()
  const s = scroller.value
  const h = here.value
  if (!s || !h) return
  s.scrollTo({ top: Math.max(0, h.offsetTop - s.clientHeight * 0.2), behavior: smooth ? 'smooth' : 'auto' })
}
watch(() => props.paragraph, () => place(true))
watch(() => props.plate, () => place(false))
onMounted(() => place(false))

let floor = 0
watch(() => props.phase, (now, was) => {
  if (now === 'recording' && was !== 'paused') floor = scroller.value?.scrollTop ?? 0
})

let raf = 0
let last = 0
function loop(t: number) {
  const s = scroller.value
  if (s && props.followVoice && (props.phase === 'recording' || props.phase === 'paused') && current.value) {
    const i = Math.min(current.value.total - 1, Math.floor(props.said))
    const word = s.querySelector<HTMLElement>(`[data-w="${i}"]`)
    if (word) {
      const target = Math.max(floor, word.offsetTop - s.clientHeight * 0.4)
      const dt = last ? Math.min(0.1, (t - last) / 1000) : 0
      if (Math.abs(target - s.scrollTop) > 0.5) s.scrollTop += (target - s.scrollTop) * Math.min(1, dt * 5)
    }
  }
  last = t
  raf = requestAnimationFrame(loop)
}
onMounted(() => { raf = requestAnimationFrame(loop) })
onUnmounted(() => cancelAnimationFrame(raf))

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
</script>

<template>
  <div class="fixed inset-0 z-40 flex flex-col bg-[var(--ui-bg)] text-highlighted" role="dialog" aria-modal="true" aria-label="Modo lectura">
    <!-- status: where you are and what the keys do -->
    <div class="shrink-0 flex items-center gap-4 px-6 h-12 border-b border-score-grid text-[13px]">
      <span class="tabular text-score-dim">¶{{ paragraph + 1 }} de {{ studio.paragraphs.value.length }}</span>
      <span v-if="phase === 'recording'" class="flex items-center gap-1.5 font-semibold text-[var(--color-voice-zenon)] tabular">
        <span class="size-2 rounded-full bg-[var(--color-voice-zenon)] animate-pulse" />Grabando {{ fmt(recorded) }}
      </span>
      <span v-else-if="phase === 'paused'" class="font-semibold text-warning tabular">En pausa · {{ fmt(recorded) }}</span>
      <span v-else-if="!mirror" class="text-score-dim">
        {{ phase === 'armed' ? 'Listo para grabar' : 'Abre el micrófono en el panel para grabar' }}
      </span>
      <span v-if="!mirror" class="ml-auto flex items-center gap-3 text-score-dim">
        <template v-if="phase === 'recording' || phase === 'paused'">
          <span><UKbd value="S" /> termina</span><span><UKbd value="R" /> {{ phase === 'paused' ? 'sigue' : 'pausa' }}</span>
          <span v-if="quote"><UKbd value="N" /> cita</span>
        </template>
        <template v-else>
          <span><UKbd value="R" /> graba</span><span><UKbd value="Av Pág" /> <UKbd value="Re Pág" /> párrafo</span>
        </template>
        <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-minimize-2" :disabled="phase === 'recording' || phase === 'paused'" @click="emit('close')">
          Salir <UKbd value="Esc" />
        </UButton>
      </span>
    </div>

    <!-- The figure whole with its caption, to read the caption as a take of its own (L). -->
    <div v-if="plate" class="flex-1 min-h-0 grid place-items-center gap-6 p-8 overflow-auto">
      <img :src="figure ? `/assets/figuras/${figure}-pie.png` : '/assets/paginas/laminaF-446.png'" alt=""
           class="max-h-[60vh] max-w-full rounded-[4px] bg-white">
      <p v-if="plateCaption" class="max-w-[38em] font-serif text-[clamp(22px,2.4vw,34px)] leading-[1.5] text-center">{{ plateCaption }}</p>
    </div>

    <div v-else ref="scroller" class="relative flex-1 min-h-0 overflow-y-auto">
      <div class="mx-auto max-w-[34em] px-6 py-[30vh] font-serif text-[clamp(24px,2.5vw,38px)] leading-[1.55]">
        <p v-if="before" class="text-score-faint mb-[1.2em] line-clamp-4">{{ before }}</p>

        <div ref="here">
          <div v-if="quote || (label) || fixed.length" class="flex flex-wrap gap-2 mb-3 font-sans text-[15px]">
            <span v-if="quote" class="inline-flex items-center gap-1.5 font-semibold px-2 py-0.5 rounded-[5px] text-score-on"
                  :style="{ background: studio.colourOf(quote.personaje) }">
              <UIcon name="i-lucide-volume-2" class="size-4" /> N · cita de {{ quote.personaje }}
            </span>
            <span v-if="label" class="font-semibold px-2 py-0.5 rounded-[5px] bg-[var(--color-voice-zenon)] text-score-on">di «{{ label }}.» y luego N</span>
            <span v-for="n in fixed" :key="n" class="font-semibold px-2 py-0.5 rounded-[5px] border border-[var(--color-voice-whitehead)] text-[var(--color-voice-whitehead)]">{{ n }} fija a la derecha</span>
          </div>

          <p v-if="current">
            <template v-for="(piece, k) in current.pieces" :key="k">
              <template v-if="piece.kind === 'words'">
                <span v-for="w in piece.list" :key="w.i" :data-w="w.i">{{ `${w.w} ` }}</span>
              </template>
              <span v-else class="block my-[0.6em] pl-[0.7em] border-l-[5px] border-[var(--color-voice-whitehead)] italic">
                <span class="not-italic flex items-center gap-3 mb-2 font-sans text-[15px] font-semibold text-[var(--color-voice-whitehead)]">
                  <img :src="`/assets/figuras/${piece.figura}-pie.png`" alt="" class="h-[110px] w-auto rounded-[3px] bg-white border border-score-grid">
                  Aquí lee el pie de la {{ piece.nombre }}
                </span>
                <span v-for="w in piece.list" :key="w.i" :data-w="w.i">{{ `${w.w} ` }}</span>
              </span>
            </template>
          </p>
        </div>

        <p v-if="after" class="text-score-faint mt-[1.2em] line-clamp-4">{{ after }}</p>
      </div>
    </div>
  </div>
</template>
