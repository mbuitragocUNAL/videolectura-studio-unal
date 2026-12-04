<script setup lang="ts">
/**
 * «¿Qué sigo?»: one line under the header with the next thing to do and a
 * button that goes there. The rules are useNextStep's; this only gathers
 * what they read (Montar's flags, the video, the review list, the saved
 * description) and follows the button.
 */
const props = defineProps<{
  video: { existe: boolean; actual?: boolean; cambios?: { tomas: number; preparacion: boolean }; modificado?: string } | null
  rendering: number | null
}>()

const studio = useStudio()
const transport = useTransport()
const montage = useMontage()
const transcripts = useTranscripts()
const route = useRoute()
const router = useRouter()

onMounted(() => { if (!transcripts.loaded.value) void transcripts.load() })

/* ---------- the description, saved or not ---------- */

// DeliveryKit writes this when it saves, so the line follows without a reload.
const savedDescription = useState<string | null | undefined>('descripcion-guardada', () => undefined)
async function loadDescription() {
  try {
    const r = await $fetch<{ existe: boolean; texto?: string }>('/api/entrega/descripcion')
    savedDescription.value = r.existe ? r.texto ?? '' : null
  } catch { savedDescription.value = null }
}
watch(() => route.query.scope, () => void loadDescription(), { immediate: true })

/* ---------- the review list of the current video ---------- */

const ticks = useReviewTicks()
const review = computed(() => {
  const m = props.video?.modificado
  if (!m) return { done: 0, total: REVIEW_CHECKS }
  if (!ticks.value[m]) ticks.value = { ...ticks.value, [m]: loadTicks(m, REVIEW_CHECKS) }
  return { done: (ticks.value[m] ?? []).filter(Boolean).length, total: REVIEW_CHECKS }
})

const step = computed<NextStep | null>(() => {
  if (!studio.reading.value || !studio.paragraphs.value.length || !transcripts.loaded.value) return null
  return nextStep({
    missing: montage.missing.value.map(p => p.index),
    flagged: montage.flagged.value.map(x => ({ takeId: x.take.id, paragraph: x.take.paragraph, flags: x.flags })),
    video: props.video?.existe ? props.video : null,
    rendering: props.rendering,
    review: review.value,
    description: savedDescription.value == null ? null : { blanks: blanks(savedDescription.value).length },
  })
})

const montageTake = useState<number | null>('montage-take', () => null)
function go(a: NextAction) {
  if (a.kind === 'record') {
    transport.paragraph.value = a.paragraph
    void router.replace({ query: { ...route.query, scope: 'lectura' } })
  } else if (a.kind === 'take') {
    montageTake.value = a.takeId
    void router.replace({ query: { ...route.query, scope: 'montaje' } })
  } else {
    void router.replace({ query: { ...route.query, scope: a.scope } })
  }
}

/** The button is pointless when it would take you where you already are. */
const here = computed(() => {
  const a = step.value?.action
  if (!a) return true
  const scope = route.query.scope ?? 'lectura'
  if (a.kind === 'scope') return scope === a.scope
  if (a.kind === 'take') return scope === 'montaje' && montageTake.value === a.takeId
  return scope === 'lectura' && transport.paragraph.value === a.paragraph
})
</script>

<template>
  <div
    v-if="step"
    class="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-1.5 border-b border-score-grid bg-score-stave text-[13px]"
    role="status"
    aria-label="Qué sigue"
  >
    <span class="flex items-center gap-1.5 font-semibold" :class="step.done ? 'text-[var(--color-voice-glaucon)]' : 'text-signal'">
      <UIcon :name="step.done ? 'i-lucide-check' : 'i-lucide-signpost'" class="size-4" />
      {{ step.done ? 'Listo' : 'Sigue' }}
    </span>
    <span class="text-highlighted">{{ step.text }}</span>
    <span v-if="step.detail" class="text-score-dim">{{ step.detail }}</span>
    <UButton
      v-if="step.action && step.label && !here"
      class="ml-auto"
      size="xs"
      color="neutral"
      variant="outline"
      trailing-icon="i-lucide-arrow-right"
      @click="go(step.action)"
    >{{ step.label }}</UButton>
  </div>
</template>
