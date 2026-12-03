<script setup lang="ts">
/**
 * One frame of the video at a paragraph, built from what the render itself
 * uses: the typeset column (tipografia/ancha.png, or angosta.png when a figure
 * is fixed on the right), the line positions in tipografia.json, the reading
 * line at `lectura` of the frame's height, and the fixed figure fitted into
 * the same box on the right (internal/api/scroll.go).
 *
 * Without `progress` it is the paragraph as it starts (Grabar). With it, a
 * fraction of the paragraph's text, the line at that point sits on the
 * reading line, so Montar can show roughly what the video shows under the
 * playhead. Roughly: the render scrolls on Whisper's word times, this on the
 * take's trace.
 */
const props = defineProps<{ paragraph: number; progress?: number | null }>()

const studio = useStudio()

interface Column { archivo: string; x: number; ancho: number; alto: number; parrafos: Record<string, number[][]> }
interface Typeset { video: [number, number]; lectura: number; figura: { x0: number; margen: number }; columnas: Record<string, Column> }

const typeset = useState<Typeset | null>('typeset', () => null)
const missing = ref(false)
async function fetchTypeset() {
  try { typeset.value = await $fetch<Typeset>('/assets/tipografia.json'); missing.value = false } catch { missing.value = true }
}
onMounted(() => { if (!typeset.value) void fetchTypeset() })
// After «Guardar y preparar» the columns are new.
watch(() => studio.reading.value, () => void fetchTypeset())

const frame = useTemplateRef<HTMLElement>('frame')
const { width } = useElementSize(frame)

const para = computed(() => studio.paragraphs.value[props.paragraph])
const span = computed(() => {
  const p = para.value
  if (!p) return null
  return { first: studio.lines.value[p.from]?.n ?? 0, last: studio.lines.value[p.to]?.n ?? 0 }
})

/** A figure fixed on the right over this paragraph (2.f), if any. */
const fixed = computed(() => {
  const s = span.value
  if (!s) return null
  return studio.reading.value?.persistencias?.find(f => f.nDesde <= s.last && f.nHasta >= s.first) ?? null
})

const layout = computed(() => {
  const t = typeset.value
  const s = span.value
  if (!t || !s || !width.value) return null
  const col = t.columnas[fixed.value ? 'angosta' : 'ancha']
  if (!col) return null
  // The paragraph's lines; a paragraph the column does not list (a heading
  // set apart) uses the closest one before it.
  const keys = Object.keys(col.parrafos).map(Number).filter(n => n <= s.first).sort((a, b) => b - a)
  const lines = col.parrafos[String(keys[0] ?? s.first)] ?? []
  // Each typeset line is [character offset in the paragraph, y, height].
  let y = lines[0]?.[1] ?? 0
  if (props.progress != null && lines.length && para.value) {
    const at = Math.min(1, Math.max(0, props.progress)) * para.value.text.length
    for (const l of lines) if ((l[0] ?? 0) <= at) y = l[1] ?? y
  }
  const k = width.value / t.video[0]
  const reading = t.lectura * t.video[1]
  // As scroll.go does: the line's top on the reading line, but never above
  // the column's start or past its end.
  const scroll = Math.min(Math.max(y - reading, 0), Math.max(0, col.alto - t.video[1]))
  return {
    src: `/assets/${col.archivo}?v=${col.alto}`,
    left: col.x * k,
    top: -scroll * k,
    width: col.ancho * k,
    reading: reading * k,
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
  <div
    ref="frame"
    class="relative w-full aspect-video overflow-hidden rounded-[4px] bg-white border border-score-grid"
    data-ui
    :aria-label="`Así se verá el ¶${paragraph + 1} en el video`"
    role="img"
  >
    <template v-if="layout">
      <img :src="layout.src" alt="" class="absolute max-w-none select-none pointer-events-none transition-[top] duration-300"
           :style="{ left: `${layout.left}px`, top: `${layout.top}px`, width: `${layout.width}px` }">
      <img v-if="layout.figure" :src="layout.figure.src" alt=""
           class="absolute object-contain select-none pointer-events-none"
           :style="{ left: `${layout.figure.left}px`, top: `${layout.figure.top}px`, width: `${layout.figure.width}px`, height: `${layout.figure.height}px` }">
      <!-- The reading line: where the line being read stays in the video. -->
      <div class="absolute left-0 w-[8px] h-[3px] rounded-r-[2px] bg-[#e0a800]" :style="{ top: `${layout.reading - 1}px` }" />
    </template>
    <div v-else class="absolute inset-0 grid place-items-center text-[12px] text-score-dim px-4 text-center">
      {{ missing ? 'Esta lectura todavía no tiene el texto compuesto: prepárala para ver la vista previa.' : 'Cargando la vista previa…' }}
    </div>
  </div>
</template>
