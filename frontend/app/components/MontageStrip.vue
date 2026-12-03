<script setup lang="ts">
/**
 * The finished reading as one row of takes: the timeline of Montar.
 *
 * It used to be a second player above the take editor, with its own video and
 * its own playhead, under the score's tracks, which were a third timeline of
 * the same takes. Now there is one player (MontageScope) and this is where it
 * is: the head is the editor's, put on the finished video's clock. A click
 * opens the take under the pointer at that point; there is nothing to
 * double-click.
 *
 * Each block carries what is worth a look (useMontage flags), and a paragraph
 * not recorded yet is a red tick where it would go.
 */
const props = defineProps<{ takeId: number | null; time: number }>()
const emit = defineEmits<{ pick: [takeId: number, at: number] }>()

const studio = useStudio()
const montage = useMontage()
const { segments, total, missing, superseded, gaps, flagsById } = montage

const purging = ref(false)
/** Deleting erases the audio for good, so the link asks once before it does. */
const confirmingPurge = ref(false)

/** Clear out the takes the video is not using, once you are happy with it. */
async function purge() {
  purging.value = true
  try {
    for (const take of [...superseded.value]) await studio.deleteTake(take.id)
  } finally { purging.value = false; confirmingPurge.value = false }
}

const bar = useTemplateRef<HTMLElement>('bar')

/** Where the editor's head is, on the finished video's clock. */
const head = computed(() => (props.takeId === null ? null : montage.montageTime(props.takeId, props.time)))

/** One block per take, so the reading reads as a row of paragraphs. */
const blocks = computed(() => {
  const byTake = new Map<number, { takeId: number; label: string; from: number; to: number }>()
  for (const s of segments.value) {
    const seen = byTake.get(s.takeId)
    const end = s.startsAt + (s.to - s.from)
    if (seen) seen.to = end
    else byTake.set(s.takeId, { takeId: s.takeId, label: s.label, from: s.startsAt, to: end })
  }
  return [...byTake.values()]
})

/* ---------- the window ---------- */

/**
 * Fifty takes across a thousand pixels is twenty pixels each, which is not a
 * thing you can aim at. The bar shows a window of the finished video and the
 * wheel narrows it, in the same grammar as the take's waveform.
 */
const view = ref({ from: 0, to: 1 })
const span = computed(() => Math.max(view.value.to - view.value.from, 1e-6))
const zoomed = computed(() => span.value < total.value - 1e-6)

const { width: barWidth } = useElementSize(bar)

function setView(from: number, to: number) {
  const whole = Math.max(total.value, 1e-6)
  const width = Math.min(Math.max(to - from, 1.5), whole)
  const start = Math.min(Math.max(from, 0), whole - width)
  view.value = { from: Math.max(0, start), to: Math.min(whole, start + width) }
}

/**
 * Whether the window is where the viewer put it. Without this the bar opened
 * zoomed to a second and a half: the first run of the watch below happens
 * while the takes are still loading and the total is zero, and from then on
 * the window looked deliberately narrowed and was never widened again.
 */
const chosenView = ref(false)

function fitBar() {
  chosenView.value = false
  setView(0, Math.max(total.value, 1e-6))
}

watch(total, () => { if (!chosenView.value) setView(0, Math.max(total.value, 1e-6)) }, { immediate: true })

const pct = (seconds: number) => ((seconds - view.value.from) / span.value) * 100
const widthPct = (seconds: number) => (seconds / span.value) * 100

function secondsAt(clientX: number) {
  const el = bar.value
  if (!el) return 0
  const rect = el.getBoundingClientRect()
  const local = (clientX - rect.left) / Math.max(rect.width, 1)
  return Math.min(total.value, Math.max(0, view.value.from + local * span.value))
}

let panning: { clientX: number; from: number } | null = null

function onBar(e: MouseEvent) {
  if (e.shiftKey || e.button === 1) {
    panning = { clientX: e.clientX, from: view.value.from }
    chosenView.value = true
    e.preventDefault()
    return
  }
  if (!total.value) return
  const found = montage.sourceTime(secondsAt(e.clientX))
  if (found) emit('pick', found.segment.takeId, found.at)
}

function onBarWheel(e: WheelEvent) {
  e.preventDefault()
  chosenView.value = true
  if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
    const step = (e.deltaX / Math.max(barWidth.value, 1)) * span.value
    setView(view.value.from + step, view.value.to + step)
    return
  }
  const anchor = secondsAt(e.clientX)
  const held = (anchor - view.value.from) / span.value
  const next = span.value * (e.deltaY > 0 ? 1.25 : 1 / 1.25)
  setView(anchor - held * next, anchor - held * next + next)
}

useEventListener(window, 'mouseup', () => { panning = null })
useEventListener(window, 'mousemove', (e: MouseEvent) => {
  if (!panning) return
  const moved = (e.clientX - panning.clientX) / Math.max(barWidth.value, 1)
  setView(panning.from - moved * span.value, panning.from - moved * span.value + span.value)
})

/** Keep the head in the window while it moves, unless it is being panned. */
watch(head, (t) => {
  if (t === null || !zoomed.value || panning) return
  if (t >= view.value.from + span.value * 0.05 && t <= view.value.to - span.value * 0.05) return
  setView(t - span.value / 2, t + span.value / 2)
})

/** Only what the window can show, so fifty blocks are not all laid out at once. */
const visibleBlocks = computed(() =>
  blocks.value.filter(b => b.to >= view.value.from && b.from <= view.value.to),
)

const overBudget = computed(() => total.value > 25 * 60)
const missingList = computed(() => missing.value.map(p => `¶${p.index + 1}`).join(', '))
</script>

<template>
  <div class="flex flex-col gap-1.5 min-h-0">
    <div class="flex items-baseline gap-2 text-[12px] text-score-dim">
      <UIcon name="i-lucide-clapperboard" class="size-3.5 self-center" />
      <span class="font-semibold text-highlighted">Montaje</span>
      <span class="tabular">
        {{ blocks.length }} {{ blocks.length === 1 ? 'toma' : 'tomas' }} · {{ clock(total) }}
      </span>
      <span v-if="overBudget" class="tabular text-warning">se pasa de 25 min</span>
      <span v-if="missing.length" class="text-[var(--color-voice-zenon)]" :title="missingList">
        · {{ missing.length === 1 ? 'falta 1 párrafo' : `faltan ${missing.length} párrafos` }} por grabar
      </span>
      <span v-if="zoomed" class="tabular text-score-faint">· viendo {{ clock(view.from) }}–{{ clock(view.to) }}</span>
      <UButton
        v-if="zoomed"
        size="xs"
        variant="link"
        color="neutral"
        class="p-0"
        @click="fitBar()"
      >ver todo</UButton>

      <!-- Re-reading a paragraph leaves the earlier attempt on disk and out of
           the video. Saying so beats letting the folder quietly fill up. -->
      <span v-if="superseded.length && confirmingPurge" class="ml-auto flex items-center gap-1.5">
        <span class="text-[var(--color-voice-zenon)]">¿Borrar {{ superseded.length }} {{ superseded.length === 1 ? 'toma' : 'tomas' }} que el video no usa? Su audio se pierde.</span>
        <UButton size="xs" color="error" variant="soft" :loading="purging" @click="purge">Borrar</UButton>
        <UButton size="xs" color="neutral" variant="ghost" :disabled="purging" @click="confirmingPurge = false">No</UButton>
      </span>
      <button
        v-else-if="superseded.length"
        class="ml-auto hover:text-highlighted underline underline-offset-2"
        :disabled="purging"
        :title="superseded.map(t => t.label).join('\n')"
        @click="confirmingPurge = true"
      >{{ superseded.length }}
        {{ superseded.length === 1 ? 'toma que el video no usa' : 'tomas que el video no usa' }} · borrarlas</button>
    </div>

    <!-- the assembled reading, one block per take -->
    <div
      ref="bar"
      class="relative h-[44px] rounded-[3px] border border-score-grid bg-score-bg overflow-hidden cursor-pointer"
      role="group"
      aria-label="El montaje: clic en una toma para abrirla"
      @mousedown="onBar"
      @wheel="onBarWheel"
    >
      <div
        v-for="b in visibleBlocks"
        :key="b.takeId"
        class="absolute top-[3px] bottom-[3px] rounded-[2px] border overflow-hidden"
        :class="takeId === b.takeId
          ? 'bg-[color-mix(in_oklab,var(--color-signal)_16%,var(--color-score-block))] border-signal'
          : 'bg-score-block border-score-block-edge hover:border-score-faint'"
        :style="{ left: `${pct(b.from)}%`, width: `${Math.max(widthPct(b.to - b.from), 0.4)}%` }"
        :title="[`${b.label} · ${clock(b.to - b.from)}`, ...(flagsById.get(b.takeId) ?? []).map(f => f.detail)].join('\n')"
      >
        <!-- what is worth a look: red if it will be heard as it is -->
        <div
          v-if="flagsById.get(b.takeId)"
          class="absolute inset-x-0 top-0 h-[3px]"
          :class="flagsById.get(b.takeId)!.some(f => f.severe) ? 'bg-[var(--color-voice-zenon)]' : 'bg-warning'"
        />
        <span
          v-if="widthPct(b.to - b.from) > 2.5"
          class="absolute inset-x-1 top-[6px] text-[11px] tabular truncate pointer-events-none"
          :class="takeId === b.takeId ? 'text-highlighted' : 'text-score-dim'"
        >{{ b.label }}</span>
      </div>

      <div
        v-for="g in gaps"
        :key="`gap${g.paragraph}`"
        class="absolute inset-y-0 w-[2px] -ml-px bg-[var(--color-voice-zenon)] pointer-events-none"
        :style="{ left: `${pct(g.at)}%` }"
        :title="`¶${g.paragraph + 1} sin grabar`"
      />

      <div
        v-if="head !== null"
        class="absolute inset-y-0 w-px bg-signal pointer-events-none"
        :style="{ left: `${pct(head)}%` }"
      />

      <div
        v-if="!blocks.length"
        class="absolute inset-0 grid place-items-center text-[11px] text-score-faint"
      >Todavía no hay nada montado.</div>
    </div>
  </div>
</template>
