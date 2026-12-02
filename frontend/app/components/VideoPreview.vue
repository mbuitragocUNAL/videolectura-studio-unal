<script setup lang="ts">
/**
 * The chosen paragraph as the video will show it, while you record it.
 *
 * Built from what the render itself uses, not imitated: the typeset column
 * (tipografia/ancha.png, or angosta.png when a figure is fixed on the right),
 * the line positions in tipografia.json, the reading line at `lectura` of the
 * frame's height, and the fixed figure fitted into the same box on the right
 * (internal/api/scroll.go). It is a still of where the paragraph starts; the
 * scrolling with the voice only exists after the render.
 *
 * Beside it, in words, what the video does in this paragraph: a figure fixed
 * on the right, a first mention that shows the figure with its caption (read
 * the caption in this take), a quote to fire with N.
 */
const props = defineProps<{ paragraph: number }>()

const studio = useStudio()

interface Column { archivo: string; x: number; ancho: number; alto: number; parrafos: Record<string, number[][]> }
interface Typeset { video: [number, number]; lectura: number; figura: { x0: number; margen: number }; columnas: Record<string, Column> }

const typeset = useState<Typeset | null>('typeset', () => null)
const missing = ref(false)
onMounted(async () => {
  if (typeset.value) return
  try { typeset.value = await $fetch<Typeset>('/assets/tipografia.json') } catch { missing.value = true }
})
// After «Guardar y preparar» the columns are new.
watch(() => studio.reading.value, async () => {
  try { typeset.value = await $fetch<Typeset>('/assets/tipografia.json') } catch { missing.value = true }
})

const frame = useTemplateRef<HTMLElement>('frame')
const { width } = useElementSize(frame)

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

const layout = computed(() => {
  const t = typeset.value
  const s = span.value
  if (!t || !s || !width.value) return null
  const col = t.columnas[fixed.value ? 'angosta' : 'ancha']
  if (!col) return null
  // The paragraph's first line; a paragraph the column does not list (a
  // heading set apart) uses the closest one before it.
  const keys = Object.keys(col.parrafos).map(Number).filter(n => n <= s.first).sort((a, b) => b - a)
  const lines = col.parrafos[String(keys[0] ?? s.first)]
  const y = lines?.[0]?.[1] ?? 0
  const k = width.value / t.video[0]
  const reading = t.lectura * t.video[1]
  // As scroll.go does: the line's top on the reading line, but never above
  // the column's start or past its end.
  const scroll = Math.min(Math.max(y - reading, 0), Math.max(0, col.alto - t.video[1]))
  return {
    k,
    src: `/assets/${col.archivo}?v=${col.alto}`,
    left: col.x * k,
    top: -scroll * k,
    width: col.ancho * k,
    reading: t.lectura * t.video[1] * k,
    figure: fixed.value
      ? {
          src: `/assets/figuras/${fixed.value.figura}.png`,
          left: t.figura.x0 * k,
          top: t.figura.margen * k,
          width: (t.video[0] - t.figura.margen - t.figura.x0) * k,
          height: (t.video[1] - 2 * t.figura.margen) * k,
        }
      : null,
  }
})
</script>

<template>
  <div class="grid grid-cols-[minmax(320px,420px)_1fr] gap-4 items-start">
    <div>
      <div
        ref="frame"
        class="relative w-full aspect-video overflow-hidden rounded-[4px] bg-white border border-score-grid"
        data-ui
        :aria-label="`Así se verá el ¶${paragraph + 1} en el video`"
        role="img"
      >
        <template v-if="layout">
          <img :src="layout.src" alt="" class="absolute max-w-none select-none pointer-events-none"
               :style="{ left: `${layout.left}px`, top: `${layout.top}px`, width: `${layout.width}px` }">
          <img v-if="layout.figure" :src="layout.figure.src" alt=""
               class="absolute object-contain select-none pointer-events-none"
               :style="{ left: `${layout.figure.left}px`, top: `${layout.figure.top}px`, width: `${layout.figure.width}px`, height: `${layout.figure.height}px` }">
          <!-- The reading line: where the line you are reading stays in the video. -->
          <div class="absolute left-0 w-[8px] h-[3px] rounded-r-[2px] bg-[#e0a800]" :style="{ top: `${layout.reading - 1}px` }" />
        </template>
        <div v-else class="absolute inset-0 grid place-items-center text-[12px] text-score-dim px-4 text-center">
          {{ missing ? 'Esta lectura todavía no tiene el texto compuesto: prepárala para ver la vista previa.' : 'Cargando la vista previa…' }}
        </div>
      </div>
      <div class="text-[12px] text-score-dim mt-1.5">
        Así se verá el ¶{{ paragraph + 1 }} en el video, al empezar a leerlo.
      </div>
    </div>

    <div class="min-w-0">
      <h2 class="text-[14px] font-semibold text-highlighted mb-2">Qué pasa en este párrafo</h2>
      <ul class="grid gap-2 text-[13px]">
        <li v-if="fixed" class="flex items-start gap-2">
          <UIcon name="i-lucide-panel-right" class="size-4 shrink-0 mt-0.5 text-score-dim" />
          <span><b>{{ figName(fixed.figura) }}</b> queda fija a la derecha mientras lees este párrafo; el texto se hace más angosto (2.f).</span>
        </li>
        <li v-for="e in events" :key="`${e.figura}-${e.n}`" class="flex items-start gap-2">
          <UIcon :name="e.modo === 'pie' ? 'i-lucide-image' : 'i-lucide-repeat'" class="size-4 shrink-0 mt-0.5 text-score-dim" />
          <span v-if="e.modo === 'pie'">
            Primera mención de <b>{{ figName(e.figura) }}</b>: sigue hasta el final de la frase que la nombra y ahí lee el pie (y el texto que tenga la imagen). El video la muestra con su pie mientras lo lees (2.d). El pie va marcado en el párrafo y en la presentación.
          </span>
          <span v-else><b>{{ figName(e.figura) }}</b> otra vez: sale 2 s sin pie y vuelve con la flecha (2.e).</span>
          <img v-if="e.modo === 'pie'" :src="`/assets/figuras/${e.figura}-pie.png`" alt="" class="w-[72px] shrink-0 rounded-[2px] bg-white border border-score-grid">
        </li>
        <li v-if="quote" class="flex items-start gap-2">
          <UIcon name="i-lucide-volume-2" class="size-4 shrink-0 mt-0.5" :style="{ color: studio.colourOf(quote.personaje) }" />
          <span>Cita de <b>{{ quote.personaje }}</b>: cuando llegues, pulsa <b>N</b> y calla mientras suena (2.i).</span>
        </li>
        <li v-if="!fixed && !events.length && !quote" class="flex items-start gap-2 text-score-dim">
          <UIcon name="i-lucide-align-left" class="size-4 shrink-0 mt-0.5" />
          <span>Solo texto: la línea que lees queda a la altura de la marca del borde izquierdo y el texto corre con tu voz.</span>
        </li>
      </ul>
    </div>
  </div>
</template>
