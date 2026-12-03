<script setup lang="ts">
/**
 * The console. Four scopes — reading, take, montage, render — are zoom levels
 * on one score rather than separate screens, so the mental model never changes
 * while you work.
 */
const studio = useStudio()
const transport = useTransport()
const { reading, error, takes, quotes, keptSeconds } = studio
const { state, connected, notice, countdown, nextQuote, playing, recording, paused, busy } = transport

type Scope = 'lectura' | 'montaje' | 'render'

// The scope lives in the URL so a surface can be linked to and reopened where
// you left it.
const route = useRoute()
const router = useRouter()
const scope = computed<Scope>({
  get: () => (['lectura', 'montaje', 'render'].includes(String(route.query.scope))
    ? route.query.scope as Scope
    : 'lectura'),
  set: v => router.replace({ query: { ...route.query, scope: v } }),
})
/** Where the last render stands, for the third step's line. */
interface RenderJob { state: 'queued' | 'running' | 'done' | 'failed'; progress: number; duration?: number }
const lastRender = ref<RenderJob | null>(null)
async function loadRender() {
  try {
    const jobs = await $fetch<RenderJob[]>('/api/renders')
    lastRender.value = jobs[0] ?? null   // the server lists the newest first
    if (!lastRender.value) {
      // Jobs do not survive a restart; a video already on disk still counts.
      const v = await $fetch<{ existe: boolean; duracion?: number }>('/api/video')
      if (v.existe) lastRender.value = { state: 'done', progress: 1, duration: v.duracion }
    }
  } catch { /* no renders yet, or no reading: the step just says so */ }
}
watch(() => route.query.scope, () => void loadRender())

/** Grabar → Montar → Renderizar: what each step is for, and where it stands. */
const steps = computed(() => {
  const P = studio.paragraphs.value
  const recordable = P.filter(p => !studio.quoteTails.value.has(p.index))
  const recorded = recordable.filter(p => studio.takeOfParagraph(p.index)).length
  const r = lastRender.value
  return [
    {
      value: 'lectura', label: 'Grabar', icon: 'i-lucide-mic',
      detail: `${recorded} de ${recordable.length} párrafos`,
      done: recordable.length > 0 && recorded === recordable.length,
    },
    {
      value: 'montaje', label: 'Montar', icon: 'i-lucide-scissors',
      detail: `opcional · ${clock(keptSeconds.value)}`,
      done: false,
    },
    {
      value: 'render', label: 'Renderizar', icon: 'i-lucide-clapperboard',
      detail: !r ? 'el video final, 1080p'
        : r.state === 'done' ? `listo · ${clock(r.duration ?? 0)}`
          : r.state === 'failed' ? 'falló: vuelve a intentarlo'
            : `renderizando · ${Math.round((r.progress ?? 0) * 100)} %`,
      done: r?.state === 'done',
    },
  ]
})

/** Clicking a take on the score is a request to edit it, not to seek. */
const montageTake = useState<number | null>('montage-take', () => null)
function editTake(id: number) {
  montageTake.value = id
  scope.value = 'montaje'
}

const now = ref(Date.now())

// Lifecycle hooks must be registered synchronously during setup: awaiting
// first loses the component instance, and Vue then fails the whole app's
// initialisation rather than just this hook.
let beat: ReturnType<typeof setInterval> | null = null

onMounted(() => {
  transport.connect()
  window.addEventListener('keydown', onKey)
  beat = setInterval(() => (now.value = Date.now()), 250)
  void studio.load().then(resume)
  void loadRender()
})

/**
 * Open where the reader left off, not at the first paragraph: after closing
 * the browser, or the next day, the console used to start over at ¶1 and the
 * way back was paging through every take already done.
 */
const resumed = ref(false)
function resume() {
  if (resumed.value || !studio.paragraphs.value.length) return
  resumed.value = true
  const next = studio.nextToRecord.value
  if (next > 0 && transport.paragraph.value === 0) {
    goToParagraph(next)
    notice.value = studio.takeOfParagraph(next)
      ? `Todos los párrafos tienen toma; quedas en el último (¶${next + 1}). Para repetir uno, elígelo y pulsa R.`
      : `Sigues en el ¶${next + 1}, el primero sin grabar. Re Pág vuelve al anterior.`
  }
}

onUnmounted(() => {
  if (beat) clearInterval(beat)
  window.removeEventListener('keydown', onKey)
  transport.disconnect()
})

/** Projected runtime of the whole reading at the current scroll speed. */
/** The first words of the paragraph about to be recorded, for the countdown. */
const firstWords = computed(() => {
  const text = studio.paragraphs.value[transport.paragraph.value]?.text ?? ''
  return text.split(/\s+/).slice(0, 8).join(' ')
})

const projected = computed(() => {
  const strip = reading.value?.altoTira ?? 0
  if (!strip || !state.value.speed) return 0
  // The strip is rendered at 1920 wide from a 1700 px master.
  return (strip * (1920 / 1700)) / state.value.speed
})

/**
 * The quote that N will sound: the one in the paragraph being recorded, not a
 * pointer walking the list. A paragraph is one turn, so the paragraph you
 * chose is the turn you meant.
 */
const upcoming = transport.currentQuote
const alreadyFired = computed(() =>
  !!upcoming.value && studio.firedQuotes.value.has(upcoming.value.clip),
)

/**
 * Move the strip by lines of the passage rather than by pixels.
 *
 * The arrows used to push 200 px of a 21 856 px strip — getting on for four
 * lines, which overshoots whatever you were aiming at, so placing the start of
 * a take meant nudging past it and running the scroll to creep back. A line is
 * the unit the reader is already in, and the studio knows where every one of
 * them sits.
 */
function stepLine(delta: number) {
  const all = studio.lines.value
  const here = studio.lineAt(state.value.f)
  if (!all.length || !here) {
    transport.nudge(delta * 200)
    return
  }
  const i = all.findIndex(l => l.n === here.n)
  const target = all[Math.min(all.length - 1, Math.max(0, i + delta))]
  if (target) transport.seek(target.f)
}

/**
 * Choose a paragraph and bring the page to it.
 *
 * The choice is what counts, and the scroll follows it. Working the other way
 * round — asking where the scroll is and calling that the paragraph — cannot
 * reach the first two: at the top of the strip the page has nowhere further to
 * go, the position clamps at four tenths of a screen in, and both of them are
 * already behind it.
 */
// The presentation shows, under the page, the captions read inside the chosen
// paragraph (2.d). Sent again when it connects, and when a caption gets a take
// of its own (L), which takes it out of the paragraph.
watch(
  () => [transport.paragraph.value, transport.connected.value, studio.inlineCaptions(transport.paragraph.value)] as const,
  ([index, connected]) => { if (connected) transport.showCaptions(studio.inlineCaptions(index)) },
  { immediate: true, deep: true },
)

// And how to follow the chosen paragraph while it is recorded: the page moves
// at your spoken pace and only while you talk (usePace, presentador.vue).
const pace = usePace()
watch(
  () => [transport.paragraph.value, transport.connected.value, pace.followVoice.value, pace.followOf(transport.paragraph.value)] as const,
  ([index, connected, on]) => { if (connected) transport.follow(on ? pace.followOf(index) : null) },
  { immediate: true, deep: true },
)

function goToParagraph(index: number) {
  const list = studio.paragraphs.value
  if (!list.length) return
  const chosen = Math.min(Math.max(index, 0), list.length - 1)
  const paragraph = list[chosen]!
  transport.paragraph.value = chosen
  // Choosing a paragraph is choosing to read it. Showing the lámina is a
  // separate act that sets this back afterwards, so clearing it here — the one
  // place the selection moves — keeps the two from fighting.
  transport.plate.value = false

  const span = state.value.viewport
  if (!span) {
    transport.seek(paragraph.f)
    return
  }
  // High enough that the whole paragraph is below the eye line when it fits,
  // never so high that there is no context above it.
  const height = paragraph.fEnd - paragraph.f
  const placement = Math.min(0.3, Math.max(0.08, 1 - height / span - 0.08))
  transport.seek(Math.max(0, paragraph.f + (state.value.anchor - placement) * span))
}

function stepParagraph(direction: 1 | -1) {
  goToParagraph(transport.paragraph.value + direction)
}

/** Choose a paragraph and roll on it. The seek is queued before the record. */
function recordParagraph(index: number) {
  goToParagraph(index)
  transport.startTake()
}

function onKey(e: KeyboardEvent) {
  if (e.target instanceof HTMLInputElement) return
  // While the pre-roll counts down nothing is settled yet: a second R here
  // would ask the presenter for a second take. Let only Escape through.
  if (countdown.value !== null && e.key !== 'Escape') { e.preventDefault(); return }
  // The montage binds the same keys to editing — space plays the take, the
  // arrows walk the playhead — so while it is on screen it owns them. Nothing
  // is recorded from the montage anyway.
  if (scope.value === 'montaje' && !busy.value) return
  switch (e.key) {
    case ' ': e.preventDefault(); transport.toggleRun(); break
    case 'n': case 'N': case 'Enter': e.preventDefault(); transport.playNext(); break
    case 'p': case 'P': transport.replayPrevious(); break
    case 'r': case 'R':
      if (paused.value) transport.resumeTake()
      else if (recording.value) transport.pauseTake()
      else recordParagraph(transport.paragraph.value)
      break
    case 's': case 'S': transport.stopTake(); break
    case 'd': case 'D': if (busy.value) transport.discardTake(); break
    case 'm': case 'M': transport.toggleMute(); break
    case 'l': case 'L': transport.togglePlate(); break
    case 'a': case 'A': transport.putArrow(state.value.plate ? null : 0.4); break
    case 'ArrowUp': e.preventDefault(); transport.setSpeed(state.value.speed + 1); break
    case 'ArrowDown': e.preventDefault(); transport.setSpeed(Math.max(1, state.value.speed - 1)); break
    case 'ArrowRight': e.preventDefault(); stepLine(e.shiftKey ? 10 : 1); break
    case 'ArrowLeft': e.preventDefault(); stepLine(e.shiftKey ? -10 : -1); break
    case 'PageDown': e.preventDefault(); stepParagraph(1); break
    case 'PageUp': e.preventDefault(); stepParagraph(-1); break
    case 'Escape':
      if (countdown.value !== null && countdown.value > 0) transport.cancelCountdown()
      else if (playing.value) transport.stopChain()
      break
  }
}
</script>

<template>
  <div class="h-screen flex flex-col overflow-hidden">
    <!-- The reading, its three steps, and what is happening right now. The
         counters that used to sit here (montado, proyección, citas) now live in
         the step they describe, and opening the presentation is part of the
         recording setup, so the bar fits a laptop and folds on a tablet. -->
    <header class="flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-3 border-b border-score-grid bg-score-bg z-20">
      <UButton to="/lecturas" variant="ghost" size="xs" icon="i-lucide-library" aria-label="Lecturas" title="Lecturas: cambiar, preparar o crear una" />
      <h1 class="text-[16px] font-semibold shrink-0" :title="reading?.lectura?.video">
        {{ (reading?.lectura?.video ?? '').split(' Lectura')[0] || 'ME01' }} · Lectura
        <span class="text-signal tabular">{{ String(reading?.lectura?.numero ?? 7).padStart(2, '0') }}</span>
      </h1>

      <StepFlow :steps="steps" :current="scope" @select="v => (scope = v as Scope)" />

      <div class="ml-auto flex items-center gap-3 shrink-0">
        <div v-if="busy && countdown === null" class="flex items-baseline gap-2" role="status">
          <span class="text-[20px] font-medium tabular" :class="paused ? 'text-warning' : 'text-[var(--color-voice-zenon)]'">
            {{ paused ? '⏸' : '●' }} {{ clock(state.recorded) }}
          </span>
          <span class="text-[12px] text-score-dim">{{ paused ? 'en pausa' : 'grabando' }}</span>
        </div>
        <HelpMenu pantalla="Grabar (consola)" :aviso="notice" />
        <ThemeMenu />
      </div>
    </header>

    <!-- The 3·2·1 before a take. It used to be a small number in the header,
         easy to miss: pressing R seemed to do nothing for three seconds. Now
         it takes the screen, says which paragraph and how it starts, and Esc
         calls it off before anything is recorded. -->
    <div
      v-if="countdown !== null"
      class="fixed inset-0 z-50 grid place-items-center bg-[var(--ui-bg)]/80 backdrop-blur-[2px]"
      role="alertdialog"
      aria-modal="true"
      aria-live="assertive"
      :aria-label="countdown > 0 ? `Empieza a grabar en ${countdown}` : 'Grabando'"
    >
      <div class="w-[min(560px,calc(100vw-32px))] rounded-xl border border-score-edge bg-score-stave px-8 py-7 text-center shadow-[0_20px_60px_rgba(0,0,0,.35)]">
        <div class="text-[13px] font-medium text-score-dim">
          {{ countdown > 0 ? `Grabando el ¶${transport.paragraph.value + 1} en` : 'Grabando' }}
        </div>
        <div :key="countdown" class="cuenta text-[120px] leading-none font-semibold tabular text-[var(--color-voice-zenon)] my-3">
          {{ countdown > 0 ? countdown : '●' }}
        </div>
        <p v-if="firstWords" class="font-serif text-[17px] leading-[1.45] text-highlighted">
          Empieza: «{{ firstWords }}…»
        </p>
        <p class="mt-4 text-[12px] text-score-dim">
          <template v-if="countdown > 0"><UKbd value="Esc" /> cancela; no se graba nada.</template>
          <template v-else>Lee ya. <UKbd value="S" /> termina la toma.</template>
        </p>
      </div>
    </div>

    <UAlert
      v-if="error"
      color="error"
      variant="subtle"
      title="No hay conexión con el estudio"
      :description="error"
      class="mx-5 mt-4"
    />
    <UAlert
      v-else-if="scope === 'lectura' && notice && notice.trim()"
      color="neutral"
      variant="subtle"
      :title="notice"
      class="mx-5 mt-4"
      close
      @update:open="notice = null"
    />

    <!-- Grabar shows the paragraph as the video will; the tracks only help
         once there is something to cut (Montar). -->
    <section v-if="scope === 'lectura'" class="px-5 pt-4">
      <VideoPreview :paragraph="transport.paragraph.value" />
    </section>
    <section v-else-if="scope === 'montaje'" class="px-5 pt-4">
      <ScoreSystem
        :head="state.f"
        :seconds="projected"
        @seek="transport.seek"
        @pick="editTake"
      />
    </section>

    <!-- The rail is the recording console: a microphone, the cue you are about
         to fire, the scroll speed. None of it applies once you are cutting, and
         the 328 px it costs are 328 px of waveform, which is precision. -->
    <section
      class="grid gap-5 px-5 pt-4 pb-5 flex-1 min-h-0"
      :class="scope === 'lectura' ? 'grid-cols-[1fr_328px]' : 'grid-cols-1'"
    >
      <ParagraphScript
        v-if="scope === 'lectura'"
        :selected="transport.paragraph.value"
        @select="goToParagraph"
        @record="recordParagraph"
      />
      <MontageScope v-else-if="scope === 'montaje'" />
      <RenderScope v-else />

      <aside v-if="scope === 'lectura'" class="flex flex-col gap-3 min-w-0 overflow-auto">
        <QuotePicker @select="goToParagraph" />

        <RecordPanel />

        <UButton
          v-if="upcoming || playing"
          block
          class="shrink-0 font-semibold"
          :class="upcoming && !playing && '!text-score-on'"
          :style="upcoming && !playing ? { background: studio.colourOf(upcoming.personaje) } : undefined"
          :color="playing ? 'neutral' : undefined"
          :variant="playing ? 'subtle' : 'solid'"
          :icon="playing ? 'i-lucide-square' : 'i-lucide-volume-2'"
          :disabled="!connected"
          @click="playing ? transport.stopChain() : transport.playNext()"
        >
          {{ playing ? 'Cortar la cita' : `Sonar la cita de ${upcoming?.personaje ?? ''}` }}
          <template #trailing><UKbd :value="playing ? 'Esc' : 'N'" /></template>
        </UButton>

        <!-- The rest of the transport, quieter than Grabar: you use the keys
             for these far more than the buttons, so each says its key. -->
        <div class="shrink-0 rounded-lg border border-score-grid bg-score-stave p-3">
          <div class="text-[12px] text-score-dim mb-2">Más controles (también con el teclado)</div>
          <div class="grid grid-cols-2 gap-1">
            <UButton variant="ghost" size="xs" icon="i-lucide-chevron-up" :disabled="!connected || !studio.paragraphs.value.length" @click="stepParagraph(-1)">
              Anterior<template #trailing><UKbd value="Re Pág" /></template>
            </UButton>
            <UButton variant="ghost" size="xs" icon="i-lucide-chevron-down" :disabled="!connected || !studio.paragraphs.value.length" @click="stepParagraph(1)">
              Siguiente<template #trailing><UKbd value="Av Pág" /></template>
            </UButton>
            <UButton variant="ghost" size="xs" :icon="state.running ? 'i-lucide-pause' : 'i-lucide-play'" :disabled="!connected" @click="transport.toggleRun()">
              {{ state.running ? 'Detener' : 'Correr' }}<template #trailing><UKbd value="espacio" /></template>
            </UButton>
            <UButton variant="ghost" size="xs" icon="i-lucide-rotate-ccw" :disabled="!connected" @click="transport.replayPrevious()">
              Repetir cita<template #trailing><UKbd value="P" /></template>
            </UButton>
            <UButton variant="ghost" size="xs" icon="i-lucide-image" :color="state.plate ? 'primary' : 'neutral'" :disabled="!connected" @click="transport.togglePlate()">
              Lámina<template #trailing><UKbd value="L" /></template>
            </UButton>
            <UButton variant="ghost" size="xs" icon="i-lucide-arrow-right" :disabled="!connected" @click="transport.putArrow(0.4)">
              Flecha<template #trailing><UKbd value="A" /></template>
            </UButton>
          </div>
        </div>

        <div class="shrink-0 rounded-lg border border-score-grid bg-score-stave p-3">
          <div class="text-[12px] text-score-dim mb-2">Ir a una sección</div>
          <div class="grid gap-1">
            <button
              v-for="(s, i) in studio.sections.value"
              :key="s.linea"
              class="flex items-center gap-1.5 text-left text-[12px] px-2 py-1 rounded-[4px] transition-colors"
              :class="state.f >= s.f && state.f < (studio.sections.value[i + 1]?.f ?? 1)
                ? 'bg-score-tint/[0.06] text-highlighted'
                : 'text-score-dim hover:bg-score-tint/[0.03] hover:text-highlighted'"
              :disabled="!connected"
              @click="transport.goToSection(i)"
            >
              <UIcon
                :name="state.f >= s.f && state.f < (studio.sections.value[i + 1]?.f ?? 1)
                  ? 'i-lucide-play' : 'i-lucide-minus'"
                class="size-3 shrink-0 opacity-60"
              />
              <span class="truncate">{{ s.titulo }}</span>
            </button>
          </div>
        </div>


      </aside>
    </section>
  </div>
</template>

<style scoped>
/* Each number lands with a small settle, so the change is seen, not read. */
.cuenta { animation: cuenta 0.35s cubic-bezier(0.2, 0.8, 0.2, 1); }
@keyframes cuenta {
  from { transform: scale(1.18); opacity: 0.4; }
  to { transform: scale(1); opacity: 1; }
}
@media (prefers-reduced-motion: reduce) { .cuenta { animation: none; } }
</style>
