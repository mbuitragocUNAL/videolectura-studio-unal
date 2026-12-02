<script setup lang="ts">
/**
 * Step 3: render the video.
 *
 * The screen answers one question, «¿está listo para renderizar, y dónde queda
 * el video?»: what goes into it (the takes in use, not every take ever
 * recorded), what still needs doing before it is worth rendering, the one
 * action, its progress, and where the finished file is and what comes next.
 *
 * ffmpeg reports its own progress, which the studio streams as server-sent
 * events, so this never polls and never opens a modal; the job runs while the
 * rest of the console stays usable, and a reload reattaches to it.
 */
import { REPO, issueUrl } from '~/ayuda'

const studio = useStudio()
const transport = useTransport()
const { keptSeconds, inUse } = studio

interface Job {
  id: string
  state: 'queued' | 'running' | 'done' | 'failed'
  progress: number
  step: string
  error?: string
  duration?: number
}

const job = ref<Job | null>(null)
const starting = ref(false)
let stream: EventSource | null = null

/** The video already on disk, from this session or an earlier one. */
const lastVideo = ref<{ existe: boolean; modificado?: string; duracion?: number } | null>(null)
async function loadLastVideo() {
  try { lastVideo.value = await $fetch('/api/video') } catch { lastVideo.value = null }
}

onMounted(async () => {
  void loadLastVideo()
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
      void loadLastVideo()
    }
  }
  stream.onerror = () => stream?.close()
}

const running = computed(() => job.value?.state === 'queued' || job.value?.state === 'running')

/* ---------- what goes into the video ---------- */

const recordable = computed(() =>
  studio.paragraphs.value.filter(p => !studio.quoteTails.value.has(p.index)))
const missing = computed(() => recordable.value.filter(p => !studio.takeOfParagraph(p.index)))
const used = computed(() => inUse.value.filter(t => !(t.duration > 0 && (t.cuts ?? []).reduce((s, c) => s + (c.to - c.from), 0) >= t.duration)))
const clipped = computed(() => used.value.filter(t => (t.clips ?? 0) > 0))
const cuts = computed(() => used.value.reduce((s, t) => s + (t.cuts?.length ?? 0), 0))
const quotesFired = computed(() => studio.firedQuotes.value.size)
const quotesTotal = computed(() => studio.quotes.value.length)
const minutes = computed(() => keptSeconds.value / 60)
const tooShort = computed(() => keptSeconds.value > 0 && minutes.value < 5)
const tooLong = computed(() => minutes.value > 25)

/** What to fix before rendering, each with where to go. Empty when ready. */
const checks = computed(() => {
  const out: { ok: boolean; text: string; go?: () => void; goLabel?: string }[] = []
  out.push(missing.value.length
    ? {
        ok: false,
        text: `Faltan ${missing.value.length} ${missing.value.length === 1 ? 'párrafo' : 'párrafos'} por grabar (el primero es el ¶${missing.value[0]!.index + 1}).`,
        go: () => goToParagraph(missing.value[0]!.index), goLabel: 'Ir a grabarlo',
      }
    : { ok: true, text: `Los ${recordable.value.length} párrafos tienen toma.` })
  out.push(tooLong.value || tooShort.value
    ? { ok: false, text: `Las tomas suman ${clock(keptSeconds.value)}: los lineamientos piden entre 5 y 25 minutos (el render quita las pausas largas, así que el video sale algo más corto).` }
    : { ok: true, text: `Las tomas suman ${clock(keptSeconds.value)}, dentro de los 5 a 25 minutos.` })
  if (quotesTotal.value) {
    out.push(quotesFired.value < quotesTotal.value
      ? { ok: false, text: `Suenan ${quotesFired.value} de ${quotesTotal.value} citas: falta pulsar N en alguna.` }
      : { ok: true, text: quotesTotal.value === 1 ? 'Suena la cita.' : `Suenan las ${quotesTotal.value} citas.` })
  }
  if (studio.turnsToRedo.value.length) {
    out.push({ ok: false, text: `${studio.turnsToRedo.value.length} turnos no dicen el nombre de quien habla antes de la cita.` })
  }
  if (clipped.value.length) {
    const t = clipped.value[0]!
    out.push({
      ok: false,
      text: `${clipped.value.length} ${clipped.value.length === 1 ? 'toma satura' : 'tomas saturan'} (suenan rasgadas), como la del ¶${t.paragraph + 1}.`,
      go: () => goToParagraph(t.paragraph), goLabel: 'Ir a repetirla',
    })
  }
  return out
})
const pending = computed(() => checks.value.filter(c => !c.ok).length)

const scope = useRoute()
const router = useRouter()
function goToParagraph(index: number) {
  transport.paragraph.value = index
  void router.replace({ query: { ...scope.query, scope: 'lectura' } })
}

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
        Une las tomas en uso con las figuras, las citas y la música en un video 1080p, listo para subir.
      </p>
    </div>

    <!-- What goes into the video: one container split by rules. -->
    <div class="grid grid-cols-2 md:grid-cols-4 rounded-lg border border-score-grid bg-score-stave divide-x divide-score-grid">
      <div class="p-4">
        <div class="text-[12px] text-score-dim">Párrafos grabados</div>
        <div class="text-[20px] font-medium tabular mt-1">{{ recordable.length - missing.length }}<span class="text-[14px] text-score-dim"> de {{ recordable.length }}</span></div>
      </div>
      <div class="p-4">
        <div class="text-[12px] text-score-dim">Las tomas suman</div>
        <div class="text-[20px] font-medium tabular mt-1" :class="(tooLong || tooShort) && 'text-warning'">{{ clock(keptSeconds) }}</div>
      </div>
      <div class="p-4">
        <div class="text-[12px] text-score-dim">Citas que suenan</div>
        <div class="text-[20px] font-medium tabular mt-1">{{ quotesFired }}<span class="text-[14px] text-score-dim"> de {{ quotesTotal }}</span></div>
      </div>
      <div class="p-4">
        <div class="text-[12px] text-score-dim">Cortes del montaje</div>
        <div class="text-[20px] font-medium tabular mt-1">{{ cuts }}</div>
      </div>
    </div>

    <div class="grid md:grid-cols-[1fr_400px] gap-4 items-start">
      <!-- Before rendering: what is fine and what is not, each with where to go. -->
      <div class="rounded-lg border border-score-grid bg-score-stave p-4">
        <h3 class="text-[16px] font-semibold mb-3">
          {{ pending ? `Antes de renderizar: ${pending} ${pending === 1 ? 'cosa' : 'cosas'} por revisar` : 'Todo listo para renderizar' }}
        </h3>
        <ul class="grid gap-2.5">
          <li v-for="(c, i) in checks" :key="i" class="flex items-start gap-2.5 text-[14px]">
            <UIcon
              :name="c.ok ? 'i-lucide-check' : 'i-lucide-circle-alert'"
              class="size-4 shrink-0 mt-0.5"
              :class="c.ok ? 'text-[var(--color-voice-glaucon)]' : 'text-warning'"
            />
            <span class="flex-1" :class="c.ok ? 'text-score-dim' : ''">{{ c.text }}</span>
            <UButton v-if="c.go" size="xs" variant="ghost" trailing-icon="i-lucide-arrow-right" @click="c.go">{{ c.goLabel }}</UButton>
          </li>
        </ul>
        <p v-if="pending" class="text-[12px] text-score-dim mt-3">
          Puedes renderizar igual para ver cómo va; el video se rehace cuando quieras.
        </p>
      </div>

      <!-- The action, its progress, and the result. -->
      <div class="rounded-lg border border-score-grid bg-score-stave p-4 grid gap-3">
        <UButton
          block
          size="lg"
          color="neutral"
          variant="solid"
          icon="i-lucide-clapperboard"
          :loading="starting || running"
          :disabled="!used.length || running"
          @click="start"
        >{{ job?.state === 'done' || lastVideo?.existe ? 'Volver a renderizar' : 'Renderizar video' }}</UButton>

        <template v-if="job && running">
          <UProgress :model-value="job.progress * 100" color="neutral" size="sm" />
          <p class="text-[12px] text-score-dim tabular">
            {{ job.step || 'en cola' }} · {{ (job.progress * 100).toFixed(0) }} %. Puedes seguir usando el estudio mientras tanto.
          </p>
        </template>

        <template v-else-if="job?.state === 'done' || (!job && lastVideo?.existe)">
          <div class="flex items-center gap-2 text-[14px]">
            <UIcon name="i-lucide-check" class="size-4 text-[var(--color-voice-glaucon)]" />
            <span>
              Listo: final.mp4, {{ clock(job?.duration ?? lastVideo?.duracion ?? 0) }}
              <span v-if="!job && lastVideo?.modificado" class="text-score-dim">
                · renderizado el {{ new Date(lastVideo.modificado).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) }}
              </span>
            </span>
          </div>
          <UButton to="/api/video/final.mp4" external download block variant="subtle" icon="i-lucide-download">
            Descargar el video
          </UButton>
          <p class="text-[12px] text-score-dim">
            También queda en la carpeta de la lectura, en <code class="text-[12px]">estudio/output/final.mp4</code>.
            Lo que sigue es subirlo a YouTube y escribirle al profesor:
            <a :href="`${REPO}/blob/main/docs/6-entregar.md`" target="_blank" class="text-highlighted underline underline-offset-2">cómo entregar</a>.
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

        <p v-else-if="!used.length" class="text-[12px] text-score-dim">
          Todavía no hay tomas: graba al menos un párrafo en el paso 1.
        </p>
        <p v-else class="text-[12px] text-score-dim">
          Tarda unos minutos. Al terminar aparece aquí para descargarlo.
        </p>
      </div>
    </div>

    <!-- What comes after: the delivery, in the course's own terms (4.3, 2.m). -->
    <div class="rounded-lg border border-score-grid bg-score-stave p-4">
      <h3 class="text-[16px] font-semibold mb-3">Después de renderizar: entregar</h3>
      <ol class="grid md:grid-cols-3 gap-4 text-[14px] list-decimal list-inside marker:text-score-dim">
        <li>
          Súbelo a YouTube como
          <b class="text-highlighted">{{ studio.reading.value?.lectura?.video || 'ME0Z Lectura XX Título' }}</b>:
          video estándar, 1080p, no dirigido a niños.
        </li>
        <li>En la descripción, el libro y las páginas, y los créditos de la voz sintética y de la música.</li>
        <li>Responde el correo «Ganador y elegibles…» solo al profesor, con el enlace, dentro del plazo.</li>
      </ol>
      <a :href="`${REPO}/blob/main/docs/6-entregar.md`" target="_blank" class="inline-block mt-3 text-[12px] text-score-dim underline underline-offset-2 hover:text-highlighted">
        La entrega paso a paso
      </a>
    </div>
  </div>
</template>
