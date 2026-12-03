<script setup lang="ts">
import type { Cut } from '~/composables/useStudio'
import type { Proposal, Span } from '~/composables/useTakeEditor'
import { keptSpans } from '~/composables/useTakeEditor'
import { findRestarts, findSkips, progressAt, restartCut, restartProposals } from '~/composables/useTranscripts'

/**
 * The montage scope: the same score pulled back far enough to see the takes as
 * material rather than as position.
 *
 * Three things make a cut decidable here. You can **hear** it — the player
 * skips what is cut, so playback is the montage and not the raw take. You can
 * **see** it — the window zooms to a quarter second, which is where a stumble
 * actually lives. And you can **read** it — the scroll trace names the line of
 * the passage under the playhead, so a cut is "from line 67 to 71" rather than
 * a pair of timestamps nobody can check.
 *
 * A cut that would swallow a quote is refused, because that quote has nowhere
 * else to live — unless the same quote sounds again later, which is what
 * happens when a passage was read twice.
 *
 * There is one player and one timeline. The strip above (MontageStrip) is the
 * finished reading; a click there opens that take here at that point, and
 * playing runs on from take to take the way the video will. The picture is the
 * frame the video shows (ParagraphFrame), not the old screen capture, which
 * takes since the single window no longer have. Montar opens on the first
 * take worth a look (useMontage flags) and ↑ ↓ walk the takes.
 */
const emit = defineEmits<{ record: [paragraph: number] }>()
const studio = useStudio()
const { takes } = studio

// Shared, so clicking a take on the score jumps straight into editing it.
const selectedId = useState<number | null>('montage-take', () => null)
const selected = computed(() => takes.value.find(t => t.id === selectedId.value) ?? null)

const montage = useMontage()
const { flagged, missing } = montage
const transcripts = useTranscripts()

// Open on the first take worth a look, else the first in the video: landing
// on one that has been superseded or cut away to nothing is a puzzling thing
// to open on. Once a take is open it stays open between visits.
watchEffect(() => {
  if (takes.value.some(t => t.id === selectedId.value) || !takes.value.length) return
  // The words' flags count too: wait for them, or Montar opens on ¶1.
  if (!transcripts.loaded.value) return
  selectedId.value = flagged.value[0]?.take.id ?? montage.ordered.value[0]?.id ?? takes.value[0]!.id
})

const inVideo = computed(() => montage.ordered.value.some(t => t.id === selectedId.value))
const flagsHere = computed(() => (selected.value ? montage.flagsOf(selected.value) : []))

/* ---------- the words ---------- */

// What Whisper heard (useTranscripts): edit by words, find the line under the
// head from the words rather than the trace, and offer to cut a restart.
onMounted(() => { if (!transcripts.loaded.value) void transcripts.load() })
const words = computed(() => transcripts.of(selected.value?.id))
const wordProposals = computed(() => (words.value ? restartProposals(words.value) : []))
const hearingThis = computed(() => !!selected.value && transcripts.hearing.value.includes(selected.value.id))

/** Takes in the video with no words yet, which the reader can have heard in one go. */
const unheard = computed(() => montage.ordered.value.filter(t => !t.plate && !transcripts.of(t.id)))
const hearingAll = ref<{ done: number; of: number } | null>(null)
/** Takes Whisper could not do in the last «Escucharlas», so the reader is told. */
const failedAll = ref<string[]>([])
async function hearAll() {
  const list = [...unheard.value]
  hearingAll.value = { done: 0, of: list.length }
  failedAll.value = []
  try {
    for (const t of list) {
      if (!hearingAll.value) break
      if (!(await transcripts.hear(t.id))) failedAll.value = [...failedAll.value, `¶${t.paragraph + 1}`]
      if (hearingAll.value) hearingAll.value = { done: hearingAll.value.done + 1, of: list.length }
    }
  } finally { hearingAll.value = null }
}

const editor = useTakeEditor(selected, wordProposals)
const { view, selection, endangered, proposals, duration } = editor

const busy = ref(false)

/* ---------- cuts ---------- */

/**
 * While an edge is being dragged the cut moves locally: a PATCH per mouse
 * event would be a hundred round trips to say one thing. The draft is
 * committed when the mouse comes up.
 */
const draft = ref<Cut[] | null>(null)
const cuts = computed<Cut[]>(() => draft.value ?? selected.value?.cuts ?? [])

const restarts = computed(() => (words.value ? findRestarts(words.value).filter(r => !restartCut(r, cuts.value)) : []))
const skips = computed(() => (words.value && selected.value ? findSkips(words.value, selected.value.duration) : []))

async function writeCuts(next: Cut[]) {
  const t = selected.value
  if (!t) return
  busy.value = true
  try {
    await studio.patchTake(t.id, { cuts: mergeCuts(next) })
    draft.value = null
  } finally { busy.value = false }
}

function cutSpan(span: Span) {
  void writeCuts([...cuts.value, { from: span.from, to: span.to }])
  selection.value = null
}

/** Assigning a destructured ref from the template is a trap worth not laying. */
function onSelect(span: Span | null) {
  selection.value = span
}

function applySelection() {
  const sel = selection.value
  if (!sel || endangered.value.length) return
  cutSpan(sel)
}

function onRecut(index: number, span: Span) {
  const next = [...cuts.value]
  next[index] = { from: span.from, to: span.to }
  draft.value = next
}

function onUncut(index: number) {
  void writeCuts(cuts.value.filter((_, i) => i !== index))
}

function undoLast() {
  if (!cuts.value.length) return
  void writeCuts(cuts.value.slice(0, -1))
}

// Committing on mouseup rather than on every move is the whole point of the
// draft, so the listener lives here and not in the track.
useEventListener(window, 'mouseup', () => {
  if (draft.value) void writeCuts(draft.value)
})

/* ---------- the quotes, heard where they will land ---------- */

/*
The take's microphone track is silent where a quote plays: the clip sounds
through the headphones and ffmpeg mixes it in at render time. Previewing the
take therefore plays a hole, which is no use at all when what you are judging
is the gap between saying the character's name and the quote starting.

So the preview sounds the clips itself, at the instant each cue sits at. What
you hear is then what the render will produce.
*/
const clips = new Map<string, HTMLAudioElement>()

function clipAudio(id: string) {
  let audio = clips.get(id)
  if (!audio) {
    audio = new Audio(`/assets/audio/tts/${id}.mp3`)
    audio.preload = 'auto'
    clips.set(id, audio)
  }
  return audio
}

/** Cues already sounded in this pass, so a clip fires once per playthrough. */
let sounded = new Set<string>()

function hushClips() {
  clips.forEach((a) => { a.pause(); a.currentTime = 0 })
  sounded = new Set()
}

/** Sound any cue the playhead has just passed, and arm the ones ahead of it. */
function soundCuesAt(seconds: number) {
  for (const cue of selected.value?.cues ?? []) {
    const started = seconds >= cue.at && seconds < cue.at + 0.35
    if (started && !sounded.has(cue.quote)) {
      sounded.add(cue.quote)
      const audio = clipAudio(cue.quote)
      audio.currentTime = 0
      void audio.play().catch(() => {})
    }
    if (seconds < cue.at) sounded.delete(cue.quote)
  }
}

onUnmounted(hushClips)

/* ---------- the player ---------- */

const player = useTemplateRef<HTMLVideoElement>('player')
const time = ref(0)
const playing = ref(false)
const mediaUrl = computed(() => (selected.value ? `/api/takes/${selected.value.id}/media` : ''))

/** Where to put the head, and whether to play, once the next take's file has opened. */
let pending: { at: number; play: boolean } | null = null

watch(selectedId, () => {
  hushClips()
  time.value = pending?.at ?? 0
  playing.value = false
  selection.value = null
  draft.value = null
  confirmingDiscard.value = false
})

/** Where the take's part of the video starts and ends: its cuts can trim both. */
const keptEdges = computed(() => {
  const t = selected.value
  const spans = t ? keptSpans(t.cuts ?? [], t.duration) : []
  return { first: spans[0]?.from ?? 0, last: spans.at(-1)?.to ?? (t?.duration ?? 0) }
})

/**
 * Open a take, at a second of it (by default where its kept part starts), and
 * play from there if asked. Setting currentTime on a video that has not opened
 * its file yet is silently dropped, so a new take waits for loadedmetadata.
 */
function openTake(id: number, at?: number, play = false) {
  const take = takes.value.find(t => t.id === id)
  if (!take) return
  const start = at ?? keptSpans(take.cuts ?? [], take.duration)[0]?.from ?? 0
  if (id === selectedId.value) {
    seek(start)
    editor.reveal(start)
    if (play) startPlaying()
    return
  }
  pending = { at: start, play }
  selectedId.value = id
}

function onLoaded() {
  const v = player.value
  if (!v || !pending) return
  const { at, play } = pending
  pending = null
  v.currentTime = at
  time.value = at
  editor.reveal(at)
  if (play) startPlaying()
}

/** The take before or after this one in the video; with `flaggedOnly`, the next one worth a look. */
function neighbour(direction: 1 | -1, flaggedOnly = false) {
  const t = selected.value
  const all = montage.ordered.value
  const list = flaggedOnly ? flagged.value.map(x => x.take) : all
  if (!list.length) return null
  if (!t) return list[0]!
  const rank = (x: { id: number }) => all.findIndex(y => y.id === x.id)
  let here = rank(t)
  if (here < 0) {
    // A take the video leaves out sits just before the first take after its paragraph.
    const after = all.findIndex(y => y.paragraph > t.paragraph || (y.paragraph === t.paragraph && y.plate && !t.plate))
    here = (after < 0 ? all.length : after) - 0.5
  }
  return direction > 0
    ? list.find(x => rank(x) > here) ?? null
    : [...list].reverse().find(x => rank(x) < here) ?? null
}

function step(direction: 1 | -1, flaggedOnly = false) {
  const next = neighbour(direction, flaggedOnly)
  if (next) openTake(next.id, undefined, playing.value)
}

/**
 * Playback is of the montage, not the recording: when the head walks into a
 * cut it steps over it, and at the end of the take's part it carries on into
 * the next take, the way the video will. Hearing the splice is the only way
 * to know whether it lands, and the render is too slow a way to ask.
 *
 * A take the video leaves out just stops at its end.
 */
function carryOn() {
  // Already on the way to the next take: the frame loop sees the old one
  // still playing until the new file opens.
  if (pending) return
  player.value?.pause()
  const next = inVideo.value ? neighbour(1) : null
  if (next) openTake(next.id, undefined, true)
  else stopPlaying()
}

let frame = 0
function follow() {
  const v = player.value
  if (v && !v.paused) {
    const jump = editor.skipCuts(v.currentTime)
    if (v.currentTime >= keptEdges.value.last - 0.02 || (jump !== null && jump >= keptEdges.value.last - 0.02)) {
      carryOn()
    }
    else {
      if (jump !== null) v.currentTime = jump
      time.value = v.currentTime
      soundCuesAt(time.value)
      editor.reveal(time.value)
    }
  }
  frame = requestAnimationFrame(follow)
}
onMounted(() => { frame = requestAnimationFrame(follow) })
onUnmounted(() => cancelAnimationFrame(frame))

function seek(seconds: number) {
  time.value = seconds
  hushClips()
  const v = player.value
  if (v) v.currentTime = seconds
}

function startPlaying() {
  const v = player.value
  if (!v) return
  if (v.currentTime >= keptEdges.value.last - 0.05) v.currentTime = keptEdges.value.first
  void v.play()
  playing.value = true
}

function stopPlaying() {
  player.value?.pause()
  hushClips()
  playing.value = false
}

function togglePlay() {
  if (player.value?.paused ?? true) startPlaying()
  else stopPlaying()
}

function nudgeHead(seconds: number) {
  seek(Math.min(duration.value, Math.max(0, time.value + seconds)))
}

/* ---------- where we are in the passage ---------- */

/** The line of the book under the playhead, and the two around it. */
/**
 * Where the take was in the passage at a second of it, from its trace, or
 * null when the trace cannot be believed: some takes from the old
 * presentation window recorded a trace stuck at the top of the book, which
 * would name line 1 for a reading of ¶23.
 */
function placeAt(seconds: number): number | null {
  const t = selected.value
  if (!t) return null
  // The words first: Whisper's times are what the render scrolls on.
  const w = words.value
  const para = studio.paragraphs.value[t.paragraph]
  if (w && para && !t.plate) {
    const g = progressAt(w, seconds)
    return para.f + (g ?? 0) * (para.fEnd - para.f)
  }
  const f = studio.positionAt(t, seconds)
  if (f === null) return null
  const p = studio.paragraphAt(f)
  return p && Math.abs(p.index - t.paragraph) <= 1 ? f : null
}

const context = computed(() => {
  const t = selected.value
  if (!t) return null
  const f = placeAt(time.value)
  if (f === null) return null
  const here = studio.lineAt(f)
  if (!here) return null
  const all = studio.lines.value
  const i = all.findIndex(l => l.n === here.n)
  return {
    previous: all[i - 1]?.t ?? '',
    here: here,
    next: all[i + 1]?.t ?? '',
  }
})

function linesOf(span: Span) {
  const a = placeAt(span.from)
  const b = placeAt(span.to)
  if (a === null || b === null) return null
  const first = studio.lineAt(a)
  const last = studio.lineAt(b)
  return first && last ? { first, last } : null
}

const selectionLines = computed(() => (selection.value ? linesOf(selection.value) : null))

/**
 * The paragraph the frame shows, and how far into it the head is, from the
 * trace. A take without one shows its paragraph as it starts.
 */
const frameAt = computed(() => {
  const t = selected.value
  if (!t) return null
  const f = placeAt(time.value)
  const p = f === null ? null : studio.paragraphAt(f)
  if (!p || f === null) return { paragraph: t.paragraph, progress: null }
  return { paragraph: p.index, progress: (f - p.f) / Math.max(1e-9, p.fEnd - p.f) }
})

/** A plate take shows its figure whole, as the video does. */
const plateImage = computed(() => {
  const t = selected.value
  if (!t?.plate) return null
  return t.figure ? `/assets/figuras/${t.figure}-pie.png` : '/assets/paginas/laminaF-446.png'
})

/** The take, said the way Grabar says it. */
const when = (iso: string) => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const time = d.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  return new Date().toDateString() === d.toDateString()
    ? `hoy ${time}`
    : `${d.toLocaleDateString('es-CO', { day: 'numeric', month: 'short' }).replace('.', '')} ${time}`
}

/** Picking a paragraph by name, for when its block is a sliver on the strip. */
const jump = ref<number | undefined>(undefined)
const jumpItems = computed(() => montage.ordered.value.map(t => ({ label: t.label, id: t.id })))
watch(jump, (id) => {
  if (id === undefined) return
  openTake(id)
  jump.value = undefined
})

/* ---------- proposals ---------- */

const focus = ref<Proposal | null>(null)

watch(proposals, (list) => {
  if (focus.value && !list.includes(focus.value)) focus.value = null
})

function look(p: Proposal) {
  focus.value = p
  editor.zoomToSpan(p)
  seek(Math.max(0, p.from - 0.5))
}

function accept(p: Proposal) {
  cutSpan(p)
  focus.value = null
}

function acceptAll(kind: Proposal['kind']) {
  const batch = proposals.value.filter(p => p.kind === kind)
  if (!batch.length) return
  void writeCuts([...cuts.value, ...batch.map(p => ({ from: p.from, to: p.to }))])
}

/* ---------- keyboard ---------- */
/* The montage owns the keys while it is on screen; index.vue stands back. */

function onKey(e: KeyboardEvent) {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
  const fine = e.shiftKey ? 0.1 : 1
  switch (e.key) {
    case ' ': e.preventDefault(); togglePlay(); break
    case 'ArrowRight': e.preventDefault(); nudgeHead(fine); break
    case 'ArrowLeft': e.preventDefault(); nudgeHead(-fine); break
    case 'i': case 'I':
      selection.value = { from: time.value, to: Math.max(selection.value?.to ?? time.value, time.value) }
      break
    case 'o': case 'O':
      selection.value = { from: Math.min(selection.value?.from ?? time.value, time.value), to: time.value }
      break
    case 'x': case 'X': case 'Backspace': case 'Delete':
      e.preventDefault(); applySelection(); break
    case 'z': case 'Z': undoLast(); break
    case 'e': case 'E': if (selection.value) editor.zoomToSpan(selection.value); break
    case 'f': case 'F': editor.fit(); break
    case '+': case '=': editor.zoomAround(time.value, 1 / 1.6); break
    case '-': case '_': editor.zoomAround(time.value, 1.6); break
    case 'ArrowDown': e.preventDefault(); step(1, e.shiftKey); break
    case 'ArrowUp': e.preventDefault(); step(-1, e.shiftKey); break
    case 'Escape': selection.value = null; focus.value = null; confirmingDiscard.value = false; break
    case 'Tab': {
      e.preventDefault()
      const list = proposals.value
      if (!list.length) break
      const i = focus.value ? list.indexOf(focus.value) : -1
      look(list[(i + 1) % list.length]!)
      break
    }
    case 'Enter': if (focus.value) accept(focus.value); break
  }
}
useEventListener(window, 'keydown', onKey)

/* ---------- the takes ---------- */

/** Discarding erases the take's audio, so the button asks once before it does. */
const confirmingDiscard = ref(false)

async function discard() {
  const t = selected.value
  if (!t) return
  const after = neighbour(1)
  busy.value = true
  try {
    stopPlaying()
    await studio.deleteTake(t.id)
    // Another take of the same paragraph may now be the one the video uses.
    const same = montage.ordered.value.find(x => x.paragraph === t.paragraph && x.plate === t.plate)
    const next = same ?? after ?? montage.ordered.value.at(-1) ?? null
    if (next) openTake(next.id)
    else selectedId.value = null
  } finally { busy.value = false; confirmingDiscard.value = false }
}

/* ---------- the overview ---------- */

/** The whole take at a glance, with the zoomed window marked on it. */
const overview = useTemplateRef<HTMLElement>('overview')
function overviewClick(e: MouseEvent) {
  const el = overview.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const seconds = ((e.clientX - rect.left) / rect.width) * duration.value
  const span = view.value.to - view.value.from
  editor.clampView(seconds - span / 2, seconds + span / 2)
  seek(seconds)
}
const pctOf = (s: number) => (s / duration.value) * 100

const montageHead = computed(() => (selected.value ? montage.montageTime(selected.value.id, time.value) : null))

const noDuration = computed(() => !!selected.value && selected.value.duration <= 0)
</script>

<template>
  <div class="flex flex-col gap-3 min-h-0 overflow-hidden">
    <div v-if="!takes.length" class="grid place-items-center flex-1 text-sm text-score-faint">
      No hay tomas todavía. Graba la primera desde Grabar.
    </div>

    <template v-else>
      <!-- The one timeline: the finished reading, and the way into any take in it. -->
      <MontageStrip :take-id="selectedId" :time="time" @pick="(id, at) => openTake(id, at, playing)" />

      <div v-if="selected" class="flex-1 min-h-0 grid grid-cols-[minmax(0,1fr)_250px] xl:grid-cols-[minmax(0,1fr)_300px] gap-3 xl:gap-4">
        <!-- the editing surface -->
        <div class="flex flex-col gap-2 min-h-0">
          <UAlert
            v-if="noDuration"
            color="error"
            variant="subtle"
            title="Esta toma no tiene duración"
            description="El archivo llegó sin metadatos y el servidor no pudo medirlo. Reinicia el estudio para que lo repare."
          />

          <!-- the take: what the video shows at the head, which take it is, what to look at -->
          <!-- In a narrow window the header goes under the frame rather than into a sliver beside it. -->
          <div class="flex flex-wrap gap-x-4 gap-y-2 shrink-0">
            <div class="w-[220px] xl:w-[300px] shrink-0">
              <img
                v-if="plateImage"
                :src="plateImage"
                alt=""
                class="w-full aspect-video object-contain rounded-[4px] bg-white border border-score-grid"
              >
              <ParagraphFrame v-else-if="frameAt" :paragraph="frameAt.paragraph" :progress="frameAt.progress" />
            </div>

            <div class="flex-1 min-w-[300px] flex flex-col gap-2">
              <div class="flex items-center gap-1.5">
                <UButton
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  icon="i-lucide-chevron-up"
                  aria-label="La toma anterior"
                  title="La toma anterior (↑)"
                  :disabled="!neighbour(-1)"
                  @click="step(-1)"
                />
                <UButton
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  icon="i-lucide-chevron-down"
                  aria-label="La toma siguiente"
                  title="La toma siguiente (↓)"
                  :disabled="!neighbour(1)"
                  @click="step(1)"
                />
                <h2 class="text-[15px] font-semibold text-highlighted truncate" :title="selected.label">{{ selected.label }}</h2>
                <USelectMenu
                  v-model="jump"
                  :items="jumpItems"
                  label-key="label"
                  value-key="id"
                  size="xs"
                  placeholder="Ir a un párrafo…"
                  class="ml-auto w-[180px] shrink-0"
                  :search-input="{ placeholder: 'buscar ¶…' }"
                />
              </div>

              <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-score-dim">
                <span>Toma de {{ when(selected.recordedAt) }}</span>
                <span v-if="cuts.length" class="tabular">{{ clock(editor.kept.value) }} tras los cortes, de {{ clock(selected.duration) }}</span>
                <span v-else class="tabular">dura {{ clock(selected.duration) }}</span>
                <span v-if="montageHead !== null" class="tabular">
                  en el video {{ clock(montageHead) }} de {{ clock(montage.total.value) }}
                </span>
                <template v-else>
                  <span class="font-semibold text-warning">El video no usa esta toma</span>
                  <UButton
                    v-if="!selected.plate && editor.kept.value > 0"
                    size="xs"
                    color="neutral"
                    variant="outline"
                    :disabled="busy"
                    @click="studio.chooseTake(selected.id)"
                  >Usar esta</UButton>
                </template>
              </div>

              <ul v-if="flagsHere.length" class="grid gap-0.5 text-[12px]">
                <li v-for="f in flagsHere" :key="f.kind" class="flex items-start gap-1.5">
                  <span
                    class="shrink-0 font-semibold px-1.5 rounded-[3px] text-score-on"
                    :class="f.severe ? 'bg-[var(--color-voice-zenon)]' : 'bg-warning'"
                  >{{ f.label }}</span>
                  <span class="text-score-dim">{{ f.detail }}</span>
                </li>
              </ul>

              <!-- the line under the head, in the coordinates the reader thinks in -->
              <div class="rounded-[4px] border border-score-grid bg-score-stave px-3 py-2">
                <template v-if="context">
                  <p class="text-[12px] text-score-faint truncate">{{ context.previous.trim() || '·' }}</p>
                  <p class="text-[14px] text-highlighted leading-snug my-0.5">
                    <span class="text-signal tabular text-[11px] mr-2">{{ context.here.n }}</span>
                    {{ context.here.t.trim() || '—' }}
                  </p>
                  <p class="text-[12px] text-score-faint truncate">{{ context.next.trim() || '·' }}</p>
                </template>
                <p v-else class="text-[12px] text-score-faint">
                  Esta toma no guardó por dónde ibas en el texto, así que no puedo decirte
                  qué línea estás oyendo. Escúchala con Whisper (abajo) y lo sabré por las palabras.
                </p>
              </div>
            </div>
          </div>

          <!-- the take as words: click to go, drag to select, X cuts -->
          <TakeWords
            v-if="words && !selected.plate"
            :transcript="words"
            :time="time"
            :cuts="cuts"
            :selection="selection"
            :restarts="restarts"
            :skips="skips"
            class="shrink-0"
            @seek="seek"
            @select="onSelect"
            @cut="cutSpan"
          />
          <div
            v-else-if="!selected.plate && transcripts.loaded.value"
            class="shrink-0 flex items-center gap-2 rounded-[3px] border border-dashed border-score-edge px-2.5 py-1.5 text-[12px] text-score-dim"
          >
            <UIcon name="i-lucide-text-quote" class="size-4 shrink-0" />
            <template v-if="hearingThis">
              <UIcon name="i-lucide-loader-circle" class="size-3.5 animate-spin" />
              Escuchando la toma con Whisper: tarda unos segundos por minuto de voz.
            </template>
            <template v-else-if="transcripts.available.value">
              <span>Todavía no sé qué palabras dijiste en esta toma.</span>
              <UButton size="xs" color="neutral" variant="outline" @click="transcripts.hear(selected.id)">Escucharla con Whisper</UButton>
              <span class="text-score-faint">Así puedes editarla por palabras.</span>
            </template>
            <span v-else>Este estudio no tiene Whisper: las palabras de cada toma llegan cuando renderizas.</span>
            <span v-if="transcripts.error.value" class="ml-auto text-[var(--color-voice-zenon)]">{{ transcripts.error.value }}</span>
          </div>

          <!-- The whole take, with the window marked: a map for when the
               waveform below is zoomed in. Unzoomed it would be an empty bar
               repeating the waveform, so it only shows then. -->
          <div
            v-show="editor.zoomed.value"
            ref="overview"
            class="relative h-[24px] shrink-0 rounded-[3px] border border-score-grid bg-score-track cursor-pointer overflow-hidden"
            title="Toda la toma; el recuadro es lo que ves abajo. Clic para ir ahí."
            @mousedown="overviewClick"
          >
            <div
              v-for="(c, i) in cuts"
              :key="i"
              class="absolute inset-y-0 bg-[var(--color-voice-zenon)]/35"
              :style="{ left: `${pctOf(c.from)}%`, width: `${pctOf(c.to - c.from)}%` }"
            />
            <div
              v-for="(p, i) in proposals"
              :key="`p${i}`"
              class="absolute inset-y-0 border-x border-dashed border-[var(--color-voice-socrates)]/60 bg-[var(--color-voice-socrates)]/15"
              :style="{ left: `${pctOf(p.from)}%`, width: `${pctOf(p.to - p.from)}%` }"
            />
            <div
              v-for="c in (selected.cues ?? [])"
              :key="c.quote"
              class="absolute inset-y-0 w-px"
              :style="{ left: `${pctOf(c.at)}%`, background: studio.colourOf(studio.quoteById(c.quote)?.personaje ?? '') }"
            />
            <div
              class="absolute inset-y-0 border-x-2 border-signal bg-signal/10"
              :style="{ left: `${pctOf(view.from)}%`, width: `${pctOf(view.to - view.from)}%` }"
            />
            <div class="absolute inset-y-0 w-px bg-signal" :style="{ left: `${pctOf(time)}%` }" />
          </div>

          <!-- the window itself -->
          <div class="flex-1 min-h-[104px]">
            <TakeTrack
              :take="selected"
              :cuts="cuts"
              :view="view"
              :time="time"
              :selection="selection"
              :proposals="proposals"
              :focus="focus"
              @seek="seek"
              @select="onSelect"
              @view="s => editor.clampView(s.from, s.to)"
              @recut="onRecut"
              @uncut="onUncut"
              @take-proposal="accept"
            />
          </div>

          <!-- transport -->
          <div class="shrink-0 flex items-center gap-1.5">
            <UButton
              size="xs"
              :icon="playing ? 'i-lucide-pause' : 'i-lucide-play'"
              variant="subtle"
              :aria-label="playing ? 'Pausa' : 'Reproducir'"
              title="Reproduce y sigue con la toma siguiente, como el video (Espacio)"
              @click="togglePlay"
            />
            <span class="tabular text-[12px] text-highlighted">{{ clock(time) }}</span>
            <span class="tabular text-[11px] text-score-faint">/ {{ clock(selected.duration) }}</span>

            <UButton
              size="xs"
              variant="subtle"
              icon="i-lucide-scissors"
              class="ml-2"
              :disabled="!selection || !!endangered.length || busy"
              @click="applySelection"
            >Cortar<template #trailing><UKbd value="X" /></template></UButton>
            <UButton
              size="xs"
              variant="ghost"
              icon="i-lucide-undo-2"
              :disabled="!cuts.length || busy"
              @click="undoLast"
            >Deshacer<template #trailing><UKbd value="Z" /></template></UButton>

            <template v-if="confirmingDiscard">
              <span class="ml-2 text-[12px] text-[var(--color-voice-zenon)]">¿Descartar la toma entera? Su audio se pierde.</span>
              <UButton size="xs" color="error" variant="soft" :loading="busy" @click="discard">Descartar</UButton>
              <UButton size="xs" color="neutral" variant="ghost" :disabled="busy" @click="confirmingDiscard = false">No</UButton>
            </template>
            <UButton
              v-else
              size="xs"
              variant="ghost"
              icon="i-lucide-trash-2"
              class="!text-[var(--color-voice-zenon)]"
              :disabled="busy || !selected"
              title="Descartar esta toma entera"
              @click="confirmingDiscard = true"
            >Descartar</UButton>

            <div class="ml-auto flex items-center gap-1">
              <UButton size="xs" variant="ghost" icon="i-lucide-zoom-out" aria-label="Alejar" @click="editor.zoomAround(time, 1.6)" />
              <UButton size="xs" variant="ghost" icon="i-lucide-zoom-in" aria-label="Acercar" @click="editor.zoomAround(time, 1 / 1.6)" />
              <UButton
                size="xs"
                variant="ghost"
                :disabled="!selection"
                @click="selection && editor.zoomToSpan(selection)"
              >Selección<template #trailing><UKbd value="E" /></template></UButton>
              <UButton size="xs" variant="ghost" :disabled="!editor.zoomed.value" @click="editor.fit()">
                Todo<template #trailing><UKbd value="F" /></template>
              </UButton>
            </div>
          </div>

          <!-- what the selection means, in the coordinates the reader thinks in -->
          <div class="shrink-0 h-[16px] text-[12px]">
            <span
              v-if="endangered.length"
              class="flex items-center gap-1.5 text-[var(--color-voice-zenon)]"
            >
              <UIcon name="i-lucide-triangle-alert" class="size-3.5 shrink-0" />
              El corte se tragaría {{ endangered.length }} cita(s) que no vuelven a sonar: muévelo.
            </span>
            <span v-else-if="selectionLines && selection" class="text-score-dim">
              <b class="text-highlighted tabular">{{ (selection.to - selection.from).toFixed(2) }} s</b>
              · quita de la línea
              <b class="text-highlighted tabular">{{ selectionLines.first.n }}</b>
              a la <b class="text-highlighted tabular">{{ selectionLines.last.n }}</b>
              <span class="text-score-faint"> · «{{ selectionLines.first.t.trim().slice(0, 52) }}…»</span>
            </span>
            <span v-else class="text-score-faint">
              Arrastra sobre la onda para seleccionar · <b>I</b>/<b>O</b> marcan entrada y salida ·
              <b>Espacio</b> reproduce y sigue a la toma siguiente · <b>↑</b> <b>↓</b> otra toma
              (con <b>Mayús</b>, la siguiente por revisar).
            </span>
          </div>
        </div>

        <!-- what to look at, and this take's cuts and alternatives -->
        <div class="flex flex-col gap-3 min-h-0 overflow-auto pr-0.5">
          <section class="rounded-lg border border-score-grid bg-score-stave p-2.5">
            <div class="flex items-center gap-1.5 mb-2">
              <UIcon name="i-lucide-list-checks" class="size-4 text-score-dim" />
              <h2 class="text-[14px] font-semibold text-highlighted">Revisar</h2>
              <span class="ml-auto tabular text-[12px] text-score-dim">{{ flagged.length + missing.length }}</span>
            </div>

            <p v-if="!flagged.length && !missing.length" class="text-[12px] text-score-faint">
              Nada que revisar: todos los párrafos están grabados y ninguna toma satura,
              se ve incompleta, se aleja de tu ritmo ni le falta su cita.
            </p>

            <ul v-else class="grid gap-0.5 max-h-[220px] overflow-y-auto">
              <li v-for="p in missing" :key="`m${p.index}`">
                <button
                  class="w-full flex items-center gap-2 rounded-[4px] px-2 py-1 text-left text-[12px] hover:bg-score-tint/[0.05]"
                  :title="`Ir a Grabar en el ¶${p.index + 1}`"
                  @click="emit('record', p.index)"
                >
                  <span class="tabular font-semibold text-highlighted w-[34px] shrink-0">¶{{ p.index + 1 }}</span>
                  <span class="text-[var(--color-voice-zenon)]">sin grabar</span>
                  <span class="ml-auto text-score-dim">Grabar →</span>
                </button>
              </li>
              <li v-for="x in flagged" :key="x.take.id">
                <button
                  class="w-full flex items-center gap-2 rounded-[4px] px-2 py-1 text-left text-[12px]"
                  :class="x.take.id === selectedId ? 'bg-score-tint/[0.09]' : 'hover:bg-score-tint/[0.05]'"
                  :title="x.flags.map(f => f.detail).join('\n')"
                  @click="openTake(x.take.id)"
                >
                  <span class="tabular font-semibold text-highlighted w-[34px] shrink-0">¶{{ x.take.paragraph + 1 }}</span>
                  <span class="flex flex-wrap gap-1">
                    <span
                      v-for="f in x.flags"
                      :key="f.kind"
                      class="px-1.5 rounded-[3px] font-semibold text-score-on"
                      :class="f.severe ? 'bg-[var(--color-voice-zenon)]' : 'bg-warning'"
                    >{{ f.label }}</span>
                  </span>
                </button>
              </li>
            </ul>

            <!-- Repeats and skipped text only show for takes Whisper heard. -->
            <div
              v-if="transcripts.available.value && (unheard.length || hearingAll)"
              class="mt-2 pt-2 border-t border-score-grid flex items-center gap-2 text-[12px] text-score-dim"
            >
              <template v-if="hearingAll">
                <UIcon name="i-lucide-loader-circle" class="size-3.5 animate-spin shrink-0" />
                <span class="tabular">Escuchando {{ hearingAll.done + 1 }} de {{ hearingAll.of }}…</span>
                <UButton size="xs" color="neutral" variant="ghost" class="ml-auto" @click="hearingAll = null">Parar</UButton>
              </template>
              <template v-else>
                <span>
                  {{ unheard.length === 1 ? '1 toma del video' : `${unheard.length} tomas del video` }} sin escuchar:
                  sus repeticiones y saltos no aparecen aquí.
                </span>
                <UButton size="xs" color="neutral" variant="outline" class="ml-auto shrink-0" @click="hearAll">Escucharlas</UButton>
              </template>
            </div>
            <p v-if="failedAll.length && !hearingAll" class="mt-1 text-[12px] text-[var(--color-voice-zenon)]">
              Whisper no pudo con {{ failedAll.length === 1 ? 'la toma del' : `${failedAll.length} tomas:` }} {{ failedAll.join(', ') }}.
              El registro del estudio dice por qué; el render las ubicará por estimación.
            </p>
          </section>

          <section class="rounded-lg border border-score-grid bg-score-stave p-2.5">
            <div class="flex items-center gap-1.5 mb-2">
              <UIcon name="i-lucide-scissors" class="size-4 text-score-dim" />
              <h2 class="text-[14px] font-semibold text-highlighted">Cortes</h2>
              <span class="ml-auto tabular text-[12px] text-score-dim">−{{ clock(editor.removed.value) }}</span>
            </div>

            <p v-if="!cuts.length" class="text-[12px] text-score-faint">
              Esta toma entera va al montaje.
            </p>

            <div v-else class="grid gap-1">
              <div
                v-for="(c, i) in cuts"
                :key="i"
                class="group flex items-center gap-1.5 rounded-[4px] px-2 py-1 hover:bg-score-tint/[0.04]"
              >
                <button
                  class="flex-1 text-left tabular text-[12px] text-score-dim hover:text-highlighted"
                  @click="editor.zoomToSpan(c); seek(Math.max(0, c.from - 0.5))"
                >
                  {{ clock(c.from) }} → {{ clock(c.to) }}
                  <span class="text-highlighted ml-1">−{{ (c.to - c.from).toFixed(1) }} s</span>
                </button>
                <UButton
                  size="xs"
                  variant="ghost"
                  icon="i-lucide-x"
                  class="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                  aria-label="Quitar este corte"
                  :disabled="busy"
                  @click="onUncut(i)"
                />
              </div>
            </div>

            <div class="flex items-baseline justify-between mt-2 pt-2 border-t border-score-grid">
              <span class="text-[12px] text-score-dim">Neto</span>
              <span class="tabular text-[13px] text-highlighted">{{ clock(editor.kept.value) }}</span>
            </div>
          </section>

          <!-- Proposals only when there are any: a panel that mostly says
               «nothing» is space the takes could use. -->
          <section v-if="proposals.length" class="rounded-lg border border-score-grid bg-score-stave p-2.5">
            <div class="flex items-center gap-1.5 mb-2">
              <UIcon name="i-lucide-wand-sparkles" class="size-4 text-score-dim" />
              <h2 class="text-[14px] font-semibold text-highlighted">Propuestas</h2>
              <span class="ml-auto tabular text-[12px] text-score-dim">{{ proposals.length }}</span>
            </div>

            <div class="grid gap-1">
              <button
                v-for="(p, i) in proposals"
                :key="i"
                class="text-left rounded-[4px] px-2 py-1.5 transition-colors"
                :class="focus === p ? 'bg-score-tint/[0.08]' : 'hover:bg-score-tint/[0.04]'"
                @click="look(p)"
                @dblclick="accept(p)"
              >
                <div class="flex items-center gap-1.5">
                  <span
                    class="w-1.5 h-1.5 rounded-full shrink-0"
                    :style="{ background: p.kind === 'retake' ? 'var(--color-voice-socrates)' : 'var(--color-score-dim)' }"
                  />
                  <span class="text-[12px] text-highlighted">
                    {{ p.kind === 'retake' ? 'relectura' : 'silencio' }}
                  </span>
                  <span class="ml-auto tabular text-[12px] text-score-dim">
                    −{{ (p.to - p.from).toFixed(1) }} s
                  </span>
                </div>
                <div class="text-[11px] text-score-faint mt-0.5 tabular">
                  {{ clock(p.from) }} → {{ clock(p.to) }}
                </div>
              </button>

              <div class="flex gap-1 mt-1">
                <UButton
                  v-if="proposals.some(p => p.kind === 'retake')"
                  size="xs"
                  variant="subtle"
                  block
                  :disabled="busy"
                  @click="acceptAll('retake')"
                >Todas las relecturas</UButton>
                <UButton
                  v-if="proposals.some(p => p.kind === 'silence')"
                  size="xs"
                  variant="ghost"
                  block
                  :disabled="busy"
                  @click="acceptAll('silence')"
                >Los silencios</UButton>
              </div>
            </div>
          </section>

          <section v-if="!selected.plate" class="rounded-lg border border-score-grid bg-score-stave p-2.5">
            <TakeHistory :paragraph="selected.paragraph" />
          </section>
        </div>
      </div>

      <!-- The sound only: the picture is the frame above. -->
      <video
        ref="player"
        :src="mediaUrl"
        class="hidden"
        preload="auto"
        @loadedmetadata="onLoaded"
        @pause="playing = false"
        @play="playing = true"
        @ended="carryOn"
      />
    </template>
  </div>
</template>
