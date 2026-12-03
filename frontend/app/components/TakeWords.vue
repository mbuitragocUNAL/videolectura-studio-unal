<script setup lang="ts">
/**
 * A take as the words Whisper heard, to edit by words.
 *
 * Each word sits where it was said: click one to play from there, drag across
 * several (or click one and Mayús-click another) to select them, and the
 * editor's X cuts the selection as it would one made on the waveform. What
 * the cuts already remove is struck through; the word being heard is lit.
 *
 * Words not in the text are underlined, because they are usually Whisper
 * mishearing a name and only sometimes a slip. A phrase said twice is marked
 * with what to cut, and text nobody said appears where it belongs, in red
 * when there was no time to say it and grey when Whisper just did not hear it.
 */
import type { Cut } from '~/composables/useStudio'
import type { Span } from '~/composables/useTakeEditor'
import type { Restart, Skip, Transcript } from '~/composables/useTranscripts'

const props = defineProps<{
  transcript: Transcript
  time: number
  cuts: Cut[]
  selection: Span | null
  restarts: Restart[]
  skips: Skip[]
}>()
const emit = defineEmits<{
  seek: [seconds: number]
  select: [span: Span | null]
  cut: [span: Span]
}>()

const words = computed(() => props.transcript.palabras)

/** The missing stretches, each before the first word that comes after it in the text. */
const gapsBefore = computed(() => {
  const at = new Map<number, { texto: string; skipped: boolean }[]>()
  const tail: { texto: string; skipped: boolean }[] = []
  for (const f of props.transcript.faltan) {
    const i = words.value.findIndex(w => w.desde >= f.hasta)
    const gap = { texto: f.texto.trim(), skipped: props.skips.some(s => s.texto === f.texto.trim()) }
    if (!gap.texto) continue
    if (i < 0) tail.push(gap)
    else at.set(i, [...(at.get(i) ?? []), gap])
  }
  return { at, tail }
})

const restartOf = (i: number) => props.restarts.find(r => i >= r.first && i <= r.last) ?? null

const inCut = (i: number) => {
  const w = words.value[i]!
  const mid = (w.a + w.b) / 2
  return props.cuts.some(c => mid >= c.from && mid <= c.to)
}
const inSelection = (i: number) => {
  const s = props.selection
  if (!s) return false
  const w = words.value[i]!
  return w.a >= s.from - 0.02 && w.b <= s.to + 0.02
}
/** The word under the head: the last that has started, while it lasts or until the next. */
const current = computed(() => {
  let found = -1
  for (let i = 0; i < words.value.length; i++) {
    if (words.value[i]!.a <= props.time + 0.01) found = i
    else break
  }
  if (found < 0) return -1
  const w = words.value[found]!
  const next = words.value[found + 1]
  return props.time <= Math.max(w.b, next ? Math.min(next.a, w.b + 0.6) : w.b + 0.6) ? found : -1
})

/* ---------- selecting by words ---------- */

let anchor: number | null = null
let dragged = false
const dragging = ref(false)

function spanOf(a: number, b: number): Span {
  const [i, j] = a <= b ? [a, b] : [b, a]
  return { from: Math.max(0, words.value[i]!.a - 0.03), to: words.value[j]!.b + 0.03 }
}

function down(i: number, e: MouseEvent) {
  if (e.button !== 0) return
  e.preventDefault()
  if (e.shiftKey && anchor !== null) {
    emit('select', spanOf(anchor, i))
    return
  }
  anchor = i
  dragged = false
  dragging.value = true
}
function over(i: number) {
  if (!dragging.value || anchor === null) return
  if (i !== anchor) dragged = true
  if (dragged) emit('select', spanOf(anchor, i))
}
useEventListener(window, 'mouseup', () => {
  if (!dragging.value) return
  dragging.value = false
  if (!dragged && anchor !== null) {
    emit('select', null)
    emit('seek', words.value[anchor]!.a)
  }
})

/* ---------- following the head ---------- */

const box = useTemplateRef<HTMLElement>('box')
watch(current, async (i) => {
  if (i < 0 || dragging.value) return
  await nextTick()
  const el = box.value
  const w = el?.querySelector<HTMLElement>(`[data-i="${i}"]`)
  if (!el || !w) return
  // Inside the box only: scrollIntoView would move the whole page too.
  const top = w.offsetTop - el.offsetTop
  if (top < el.scrollTop + 4 || top + w.offsetHeight > el.scrollTop + el.clientHeight - 4) {
    el.scrollTo({ top: Math.max(0, top - el.clientHeight / 3), behavior: 'smooth' })
  }
})

const restartTitle = (r: Restart) => `Dijiste «${r.words}» dos veces. Clic en «cortar» para quitar la primera.`
</script>

<template>
  <div class="flex flex-col gap-1 min-h-0">
    <div
      ref="box"
      class="relative max-h-[104px] overflow-y-auto rounded-[3px] border border-score-grid bg-score-stave px-2.5 py-1.5 text-[13px] leading-[1.75] select-none"
      :class="dragging ? 'cursor-col-resize' : 'cursor-pointer'"
      role="group"
      aria-label="Las palabras de la toma: clic para ir, arrastra para seleccionar"
    >
      <span v-if="!words.length" class="text-score-faint">
        Whisper no entendió ninguna palabra en esta toma: puede ser ruido, silencio o el micrófono equivocado. Escúchala.
      </span>
      <template v-for="(w, i) in words" :key="i">
        <template v-for="(g, k) in gapsBefore.at.get(i) ?? []" :key="`g${i}-${k}`">
          <span
            class="italic mx-0.5"
            :class="g.skipped ? 'text-[var(--color-voice-zenon)]' : 'text-score-faint'"
            :title="g.skipped ? 'Esto no se oye en la toma y no hubo tiempo de decirlo: ¿te lo saltaste?' : 'Whisper no oyó esto aquí; puede que sí lo dijeras.'"
          >⟨{{ g.texto }}⟩</span>{{ ' ' }}
        </template>
        <button
          v-if="restartOf(i) && restartOf(i)!.first === i"
          type="button"
          class="mr-1 px-1 rounded-[3px] text-[11px] font-semibold leading-[16px] bg-warning text-score-on align-[1px]"
          :title="restartTitle(restartOf(i)!)"
          @mousedown.stop
          @click.stop="emit('cut', { from: restartOf(i)!.from, to: restartOf(i)!.to })"
        >cortar</button>
        <span
          :data-i="i"
          class="rounded-[2px] px-[1px] transition-colors"
          :class="[
            i === current ? 'bg-signal text-score-on' : inSelection(i) ? 'bg-score-tint/15 text-highlighted' : '',
            inCut(i) ? 'line-through text-score-faint' : i === current ? '' : 'text-highlighted',
            w.desde < 0 && !restartOf(i) ? 'underline decoration-dotted decoration-score-faint underline-offset-[3px]' : '',
            restartOf(i) && i !== current ? 'bg-warning/20' : '',
          ]"
          :title="w.desde < 0 && !restartOf(i) ? 'No está en el texto: Whisper pudo oír mal, o es un desliz' : `${w.a.toFixed(2)} s`"
          @mousedown="down(i, $event)"
          @mouseenter="over(i)"
        >{{ w.w }}</span>{{ ' ' }}
      </template>
      <span
        v-for="(g, k) in (words.length ? gapsBefore.tail : [])"
        :key="`t${k}`"
        class="italic"
        :class="g.skipped ? 'text-[var(--color-voice-zenon)]' : 'text-score-faint'"
        :title="g.skipped ? 'Esto no se oye al final de la toma: ¿se cortó antes de tiempo?' : 'Whisper no oyó esto; puede que sí lo dijeras.'"
      >⟨{{ g.texto }}⟩ </span>
    </div>
  </div>
</template>
