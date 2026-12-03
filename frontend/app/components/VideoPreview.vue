<script setup lang="ts">
/**
 * The chosen paragraph as the video will show it, while you record it.
 *
 * The frame is ParagraphFrame, built from what the render itself uses. It is
 * a still of where the paragraph starts; the scrolling with the voice only
 * exists after the render.
 *
 * Beside it, in words, what the video does in this paragraph: a figure fixed
 * on the right, a first mention that shows the figure with its caption (read
 * the caption in this take), a quote to fire with N.
 */
const props = defineProps<{ paragraph: number }>()

const studio = useStudio()

const para = computed(() => studio.paragraphs.value[props.paragraph])
const span = computed(() => {
  const p = para.value
  if (!p) return null
  return { first: studio.lines.value[p.from]?.n ?? 0, last: studio.lines.value[p.to]?.n ?? 0 }
})

const figName = (id: string) => studio.figureName(id)

/** A figure fixed on the right over this paragraph (2.f), if any. */
const fixed = computed(() => {
  const s = span.value
  if (!s) return null
  return studio.reading.value?.persistencias?.find(f => f.nDesde <= s.last && f.nHasta >= s.first) ?? null
})

/** The figure events that land in this paragraph: first mention with its caption, or a repeat. */
const events = computed(() => {
  const s = span.value
  if (!s) return []
  return (studio.reading.value?.eventos ?? []).filter(e => e.n >= s.first && e.n <= s.last)
})

const quote = computed(() => studio.quoteOfParagraph(props.paragraph))
</script>

<template>
  <div class="grid grid-cols-[minmax(320px,420px)_1fr] gap-4 items-start">
    <div>
      <ParagraphFrame :paragraph="paragraph" />
      <div class="text-[12px] text-score-dim mt-1.5">
        Así se verá el ¶{{ paragraph + 1 }} en el video, al empezar a leerlo.
      </div>
    </div>

    <div class="min-w-0 grid gap-4 content-start">
      <!-- What the video does here, only when it does something beyond the text. -->
      <section v-if="fixed || events.length || quote">
        <h2 class="text-[14px] font-semibold text-highlighted mb-1.5">Qué pasa en este párrafo</h2>
        <ul class="grid gap-1.5 text-[13px]">
          <li v-if="fixed" class="flex items-start gap-2">
            <UIcon name="i-lucide-panel-right" class="size-4 shrink-0 mt-0.5 text-score-dim" />
            <span><b>{{ figName(fixed.figura) }}</b> queda fija a la derecha; el texto se hace más angosto (2.f).</span>
          </li>
          <li v-for="e in events" :key="`${e.figura}-${e.n}`" class="flex items-start gap-2">
            <UIcon :name="e.modo === 'pie' ? 'i-lucide-image' : 'i-lucide-repeat'" class="size-4 shrink-0 mt-0.5 text-score-dim" />
            <span v-if="e.modo === 'pie'">
              Primera mención de <b>{{ figName(e.figura) }}</b>: al terminar la frase que la nombra, lee el pie; el video la muestra con su pie mientras tanto (2.d).
            </span>
            <span v-else><b>{{ figName(e.figura) }}</b> otra vez: sale 2 s sin pie y vuelve con la flecha (2.e).</span>
          </li>
          <li v-if="quote" class="flex items-start gap-2">
            <UIcon name="i-lucide-volume-2" class="size-4 shrink-0 mt-0.5" :style="{ color: studio.colourOf(quote.personaje) }" />
            <span>Cita de <b>{{ quote.personaje }}</b>: cuando llegues, pulsa <b>N</b> y calla mientras suena (2.i).</span>
          </li>
        </ul>
      </section>

      <div class="grid grid-cols-2 gap-6">
        <PacePanel :paragraph="paragraph" />
        <TakeHistory :paragraph="paragraph" />
      </div>
    </div>
  </div>
</template>
