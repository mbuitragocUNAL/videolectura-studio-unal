<script setup lang="ts">
/**
 * Step 3: render the video, watch it, and hand it over.
 *
 * The screen answers «¿está listo, y es este el video que entrego?». It used
 * to answer it wrongly in three ways: it called a video «Listo» after the
 * takes had moved on from it, its checklist was a shorter copy of what Montar
 * flags, and the bar sat at 0 % through the minutes Whisper takes on a first
 * render. Now the server records what each render was made of (final.json)
 * and says when that no longer matches; the checklist is Montar's (useMontage
 * flags), one click from the take; the length is the server's estimate of the
 * finished video, pauses already shortened; and the bar covers every stage.
 *
 * Below the action: the video itself with the guide's review list
 * (RenderReview), and what the delivery asks for besides it (DeliveryKit).
 *
 * ffmpeg reports its own progress, which the studio streams as server-sent
 * events, so this never polls and never opens a modal; the job runs while the
 * rest of the console stays usable, and a reload reattaches to it.
 */
import { REPO, issueUrl } from '~/ayuda'

const studio = useStudio()
const transport = useTransport()
const montage = useMontage()
const transcripts = useTranscripts()
const { flagged, missing } = montage

interface Job {
  id: string
  state: 'queued' | 'running' | 'done' | 'failed'
  progress: number
  step: string
  error?: string
  duration?: number
}
interface Chapter { at: number; titulo: string }
interface Video {
  existe: boolean
  modificado?: string
  duracion?: number
  /** Whether it is what the takes would make now; absent when unknown. */
  actual?: boolean
  cambios?: { tomas: number; preparacion: boolean }
  capitulos?: Chapter[]
}

const job = ref<Job | null>(null)
// Shared with the header, so «¿Qué sigo?» and the step follow the render live.
const sharedJob = useState<Job | null>('render-job', () => null)
watch(job, (j) => { sharedJob.value = j }, { deep: true })
const starting = ref(false)
let stream: EventSource | null = null

const video = ref<Video | null>(null)
async function loadVideo() {
  try { video.value = await $fetch<Video>('/api/video') } catch { video.value = null }
}

/** The next video's length and chapters, pauses shortened as the render will. */
const estimate = ref<{ segundos: number; capitulos: Chapter[] } | null>(null)
const estimating = ref(false)
async function loadEstimate() {
  estimating.value = true
  try { estimate.value = await $fetch('/api/render/estimado') } catch { estimate.value = null } finally { estimating.value = false }
}

// Takes and cuts change in the other steps (and in another tab): what the
// estimate and the video's freshness depend on.
const takesKey = computed(() => JSON.stringify(studio.takes.value.map(t => [t.id, t.cuts, t.cues, t.elegida])))
watchDebounced(takesKey, () => { void loadEstimate(); void loadVideo() }, { debounce: 800 })

onMounted(async () => {
  void loadVideo()
  void loadEstimate()
  if (!transcripts.loaded.value) void transcripts.load()
  try {
    const jobs = await $fetch<Job[]>('/api/renders')
    const latest = jobs?.[0]
    if (!latest) return
    job.value = latest
    if (latest.state === 'queued' || latest.state === 'running') watchJob(latest.id)
  } catch {
    // No reachable server or no renders yet: nothing to reattach to.
  }
})

onUnmounted(() => stream?.close())

async function start() {
  starting.value = true
  try {
    const started = await $fetch<Job>('/api/renders', { method: 'POST' })
    job.value = started
    watchJob(started.id)
  } catch (e: any) {
    job.value = {
      id: '', state: 'failed', progress: 0, step: '',
      error: e?.data?.error ?? e?.message ?? 'no pude arrancar el render',
    }
  } finally {
    starting.value = false
  }
}

function watchJob(id: string) {
  stream?.close()
  stream = new EventSource(`/api/renders/${id}/events`)
  stream.onmessage = (e) => {
    job.value = JSON.parse(e.data)
    if (job.value?.state === 'done' || job.value?.state === 'failed') {
      stream?.close()
      void loadVideo()
      // The render heard the takes Whisper had not: Montar can use them now.
      void transcripts.load()
    }
  }
  stream.onerror = () => stream?.close()
}

const running = computed(() => job.value?.state === 'queued' || job.value?.state === 'running')
/** Until the reading and its takes are in, nothing here is true yet. */
const ready = computed(() => !!studio.reading.value && studio.paragraphs.value.length > 0)

/* ---------- what goes into the video ---------- */

const recordable = computed(() =>
  studio.paragraphs.value.filter(p => !studio.quoteTails.value.has(p.index)))
const quotesFired = computed(() => studio.firedQuotes.value.size)
const quotesTotal = computed(() => studio.quotes.value.length)
const length = computed(() => estimate.value?.segundos ?? null)
const tooShort = computed(() => length.value !== null && length.value > 0 && length.value < 5 * 60)
const tooLong = computed(() => length.value !== null && length.value > 25 * 60)
const severe = computed(() => flagged.value.filter(x => x.flags.some(f => f.severe)))
const toReview = computed(() => missing.value.length + flagged.value.length)

/** Takes in the video Whisper has not heard: the render hears them first. */
const unheard = computed(() => montage.ordered.value.filter(t => !t.plate && !transcripts.of(t.id)))
/** About 0.4 s of Whisper per second of voice on a laptop's CPU, in the container. */
const hearingMinutes = computed(() =>
  Math.max(1, Math.round(unheard.value.reduce((s, t) => s + t.duration, 0) * 0.4 / 60)))

const route = useRoute()
const router = useRouter()
function goToParagraph(index: number) {
  transport.paragraph.value = index
  void router.replace({ query: { ...route.query, scope: 'lectura' } })
}
const montageTake = useState<number | null>('montage-take', () => null)
function goToTake(id: number) {
  montageTake.value = id
  void router.replace({ query: { ...route.query, scope: 'montaje' } })
}

/* ---------- the video on disk ---------- */

const hasVideo = computed(() => !!video.value?.existe)
const stale = computed(() => hasVideo.value && video.value?.actual === false)
const staleText = computed(() => {
  const c = video.value?.cambios
  if (!c) return ''
  const parts: string[] = []
  if (c.tomas) parts.push(c.tomas === 1 ? 'cambió 1 toma' : `cambiaron ${c.tomas} tomas`)
  if (c.preparacion) parts.push('cambió la preparación (texto, figuras, voces o música)')
  return parts.length ? `Desde este render ${parts.join(' y ')}.` : ''
})
const renderedOn = computed(() => {
  const m = video.value?.modificado
  return m ? new Date(m).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''
})

/** The chapters of the video the description is for: the rendered one when it is current. */
const chapters = computed<Chapter[]>(() =>
  (hasVideo.value && !stale.value && video.value?.capitulos?.length ? video.value.capitulos : estimate.value?.capitulos) ?? [])
const finalDuration = computed(() =>
  (hasVideo.value && !stale.value ? video.value?.duracion : estimate.value?.segundos) ?? null)

const reportUrl = computed(() => issueUrl('problema', {
  pantalla: 'Renderizar', aviso: job.value?.error ?? null,
  lectura: studio.reading.value?.lectura ? `${String(studio.reading.value.lectura.numero).padStart(2, '0')} ${studio.reading.value.lectura.titulo ?? ''}` : undefined,
}))
</script>

<template>
  <div class="flex flex-col gap-4 min-h-0 overflow-auto">
    <div>
      <h2 class="text-[20px] font-semibold">Renderizar el video</h2>
      <p class="text-[14px] text-score-dim mt-1">
        Une las tomas en uso con las figuras, las citas y la música en un video 1080p; aquí lo miras y preparas la entrega.
      </p>
    </div>

    <div v-if="!ready" class="rounded-lg border border-score-grid bg-score-stave p-6 text-[14px] text-score-dim flex items-center gap-2">
      <UIcon name="i-lucide-loader-circle" class="size-4 animate-spin" /> Cargando la lectura…
    </div>

    <template v-else>
      <!-- What goes into the video: one container split by rules. -->
      <div class="grid grid-cols-2 md:grid-cols-4 rounded-lg border border-score-grid bg-score-stave divide-x divide-score-grid">
        <div class="p-4">
          <div class="text-[12px] text-score-dim">Párrafos grabados</div>
          <div class="text-[20px] font-medium tabular mt-1">{{ recordable.length - missing.length }}<span class="text-[14px] text-score-dim"> de {{ recordable.length }}</span></div>
        </div>
        <div class="p-4" title="Las tomas en uso con sus cortes, menos las pausas largas que el render acorta: lo que durará el video.">
          <div class="text-[12px] text-score-dim">El video durará</div>
          <div class="text-[20px] font-medium tabular mt-1" :class="(tooLong || tooShort) && 'text-warning'">
            <template v-if="length !== null">~{{ clock(length) }}</template>
            <span v-else class="text-[14px] text-score-faint">calculando…</span>
          </div>
        </div>
        <div class="p-4">
          <div class="text-[12px] text-score-dim">Citas que suenan</div>
          <div class="text-[20px] font-medium tabular mt-1">
            <template v-if="quotesTotal">{{ quotesFired }}<span class="text-[14px] text-score-dim"> de {{ quotesTotal }}</span></template>
            <span v-else class="text-[14px] text-score-dim">sin citas</span>
          </div>
        </div>
        <div class="p-4">
          <div class="text-[12px] text-score-dim">Por revisar</div>
          <div class="text-[20px] font-medium tabular mt-1" :class="severe.length || missing.length ? 'text-[var(--color-voice-zenon)]' : ''">{{ toReview }}</div>
        </div>
      </div>

      <div class="grid md:grid-cols-[minmax(0,1fr)_400px] gap-4 items-start">
        <!-- Before rendering: Montar's own list, one click from each take. -->
        <div class="rounded-lg border border-score-grid bg-score-stave p-4">
          <h3 class="text-[16px] font-semibold mb-3">
            {{ toReview || tooLong || tooShort ? 'Antes de renderizar' : 'Todo listo para renderizar' }}
          </h3>
          <ul class="grid gap-2.5 text-[14px]">
            <li class="flex items-start gap-2.5">
              <UIcon :name="missing.length ? 'i-lucide-circle-alert' : 'i-lucide-check'" class="size-4 shrink-0 mt-0.5"
                     :class="missing.length ? 'text-[var(--color-voice-zenon)]' : 'text-[var(--color-voice-glaucon)]'" />
              <span v-if="missing.length" class="flex-1">
                Faltan {{ missing.length }} {{ missing.length === 1 ? 'párrafo' : 'párrafos' }} por grabar (el primero es el ¶{{ missing[0]!.index + 1 }}).
              </span>
              <span v-else class="flex-1 text-score-dim">Los {{ recordable.length }} párrafos tienen toma.</span>
              <UButton v-if="missing.length" size="xs" variant="ghost" trailing-icon="i-lucide-arrow-right" @click="goToParagraph(missing[0]!.index)">Ir a grabarlo</UButton>
            </li>
            <li class="flex items-start gap-2.5">
              <UIcon :name="tooLong || tooShort ? 'i-lucide-circle-alert' : 'i-lucide-check'" class="size-4 shrink-0 mt-0.5"
                     :class="tooLong || tooShort ? 'text-warning' : 'text-[var(--color-voice-glaucon)]'" />
              <span v-if="length === null" class="flex-1 text-score-dim">Calculando cuánto durará el video…</span>
              <span v-else-if="tooLong || tooShort" class="flex-1">El video durará unos {{ clock(length) }}: los lineamientos piden entre 5 y 25 minutos.</span>
              <span v-else class="flex-1 text-score-dim">El video durará unos {{ clock(length) }}, dentro de los 5 a 25 minutos.</span>
            </li>
            <li v-if="!flagged.length" class="flex items-start gap-2.5">
              <UIcon name="i-lucide-check" class="size-4 shrink-0 mt-0.5 text-[var(--color-voice-glaucon)]" />
              <span class="flex-1 text-score-dim">Ninguna toma del video tiene algo que revisar en Montar.</span>
            </li>
          </ul>

          <!-- The same flags Montar shows, worst first. -->
          <ul v-if="flagged.length" class="mt-3 grid gap-0.5 max-h-[260px] overflow-y-auto rounded-[4px] border border-score-grid">
            <li v-for="x in [...severe, ...flagged.filter(f => !severe.includes(f))]" :key="x.take.id">
              <button
                class="w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-[13px] hover:bg-score-tint/[0.05]"
                :title="x.flags.map(f => f.detail).join('\n')"
                @click="goToTake(x.take.id)"
              >
                <span class="tabular font-semibold text-highlighted w-[34px] shrink-0">¶{{ x.take.paragraph + 1 }}</span>
                <span class="flex flex-wrap gap-1">
                  <span
                    v-for="f in x.flags"
                    :key="f.kind"
                    class="px-1.5 rounded-[3px] text-[12px] font-semibold text-score-on"
                    :class="f.severe ? 'bg-[var(--color-voice-zenon)]' : 'bg-warning'"
                  >{{ f.label }}</span>
                </span>
                <span class="ml-auto shrink-0 text-[12px] text-score-dim">Ver en Montar →</span>
              </button>
            </li>
          </ul>

          <p v-if="unheard.length && transcripts.available.value" class="mt-3 text-[12px] text-score-dim">
            <UIcon name="i-lucide-text-quote" class="size-3.5 align-[-2px]" />
            El render escuchará primero {{ unheard.length === 1 ? '1 toma' : `${unheard.length} tomas` }} con Whisper
            (unos {{ hearingMinutes }} min más). Si las escuchas antes en Montar, ves también sus repeticiones y saltos.
          </p>
          <p v-if="toReview" class="text-[12px] text-score-dim mt-3">
            Puedes renderizar igual para ver cómo va; el video se rehace cuando quieras.
          </p>
        </div>

        <!-- The action, its progress, and the result. -->
        <div class="rounded-lg border border-score-grid bg-score-stave p-4 grid gap-3">
          <UAlert
            v-if="stale && !running"
            color="warning"
            variant="subtle"
            icon="i-lucide-history"
            title="El video está desactualizado"
            :description="`${staleText} Vuelve a renderizar para que el video tenga los cambios.`"
          />
          <UButton
            block
            size="lg"
            color="neutral"
            variant="solid"
            icon="i-lucide-clapperboard"
            :loading="starting || running"
            :disabled="!montage.ordered.value.length || running"
            @click="start"
          >{{ hasVideo ? 'Volver a renderizar' : 'Renderizar video' }}</UButton>

          <template v-if="job && running">
            <UProgress :model-value="job.progress * 100" color="neutral" size="sm" />
            <p class="text-[12px] text-score-dim tabular">
              {{ job.step || 'en cola' }} · {{ (job.progress * 100).toFixed(0) }} %. Puedes seguir usando el estudio mientras tanto.
            </p>
          </template>

          <template v-else-if="job?.state === 'failed'">
            <UAlert color="error" variant="subtle" title="El render falló" :description="job.error" />
            <p class="text-[12px] text-score-dim">
              Vuelve a intentarlo; si falla otra vez,
              <a :href="reportUrl" target="_blank" class="text-highlighted underline underline-offset-2">repórtalo</a>
              con ese mensaje.
            </p>
          </template>

          <template v-if="hasVideo && !running">
            <div class="flex items-center gap-2 text-[14px]">
              <UIcon :name="stale ? 'i-lucide-history' : 'i-lucide-check'" class="size-4" :class="stale ? 'text-warning' : 'text-[var(--color-voice-glaucon)]'" />
              <span>
                final.mp4, {{ clock(video?.duracion ?? 0) }}
                <span class="text-score-dim">· renderizado el {{ renderedOn }}</span>
              </span>
            </div>
            <UButton to="/api/video/final.mp4" external download block variant="subtle" icon="i-lucide-download">
              Descargar el video
            </UButton>
            <p class="text-[12px] text-score-dim">
              También queda en la carpeta de la lectura, en <code class="text-[12px]">estudio/output/final.mp4</code>.
            </p>
          </template>

          <p v-else-if="!montage.ordered.value.length" class="text-[12px] text-score-dim">
            Todavía no hay tomas: graba al menos un párrafo en el paso 1.
          </p>
          <p v-else-if="!running && job?.state !== 'failed'" class="text-[12px] text-score-dim">
            Tarda unos minutos. Al terminar aparece aquí para mirarlo y descargarlo.
          </p>
        </div>
      </div>

      <RenderReview v-if="hasVideo && video?.modificado" :modified="video.modificado" :chapters="video.capitulos ?? []" />

      <DeliveryKit :chapters="chapters" :duration="finalDuration" />

      <p class="text-[12px] text-score-faint">
        ¿Algo no salió como esperabas? <a :href="`${REPO}/blob/main/docs/5-montar-y-renderizar.md`" target="_blank" class="underline underline-offset-2 hover:text-highlighted">Montar y renderizar</a> explica cada paso.
      </p>
    </template>
  </div>
</template>
