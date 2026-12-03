<script setup lang="ts">
/**
 * How long this paragraph should take, and how the page moves while you read
 * it. Both come from usePace.
 *
 * The rules allow 5 to 25 minutes (2.k). Pick a goal and each paragraph gets a
 * target from its words (the caption read inside it included) and its quote.
 * While you record it, the bar fills against that target: a metronome you can
 * see. It never ticks out loud, because a tick would be in the take.
 *
 * The text you read from used to scroll at a fixed speed you set by hand,
 * which no reader keeps: you slow down on a hard sentence and stop at every
 * full stop. Now it moves at your own spoken pace, measured from your takes,
 * and only while you are talking.
 */
const props = defineProps<{ paragraph: number }>()

const transport = useTransport()
const pace = usePace()
const { GOALS, goal, perWord, overall, voiceRate, measured, followVoice } = pace

const here = computed(() => pace.plan.value.find(p => p.index === props.paragraph) ?? null)
const goalHere = computed(() => (here.value ? pace.target(here.value) : 0))
const lastHere = computed(() => pace.kept(props.paragraph))

const live = computed(() =>
  (transport.recording.value || transport.paused.value) && transport.paragraph.value === props.paragraph
    ? transport.state.value.recorded
    : null)

/** What the bar shows: the take being recorded, or the one in use. */
const shown = computed(() => live.value ?? lastHere.value)
const scale = computed(() => Math.max(goalHere.value, shown.value ?? 0) * 1.15 || 1)
/** Within 15 % of the target is on pace. */
const tone = computed(() => {
  if (shown.value === null || !goalHere.value) return 'neutral'
  const r = shown.value / goalHere.value
  return r > 1.15 ? 'slow' : r < 0.85 && live.value === null ? 'fast' : 'ok'
})

const fmt = (s: number) => {
  const sec = Math.round(Math.abs(s))
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
}
</script>

<template>
  <section class="min-w-0">
    <div class="flex items-center gap-2 mb-2">
      <UIcon name="i-lucide-gauge" class="size-4 text-score-dim" />
      <h2 class="text-[14px] font-semibold text-highlighted">Ritmo</h2>
      <span class="ml-auto text-[12px] text-score-dim">meta</span>
      <USelect :model-value="goal" :items="GOALS" size="xs" class="w-[92px]" aria-label="Duración que buscas para la lectura"
               @update:model-value="v => pace.setGoal(Number(v))" />
    </div>

    <p v-if="!perWord" class="text-[13px] text-warning">
      Con las citas y las pausas de las figuras, {{ fmt(goal) }} no alcanza: elige una meta más larga.
    </p>
    <template v-else-if="here">
      <div class="flex items-baseline gap-1.5 text-[13px]">
        <span class="text-score-dim">Este párrafo</span>
        <b class="tabular text-highlighted">~{{ fmt(goalHere) }}</b>
        <span class="text-score-faint">· {{ here.words }} palabras<template v-if="here.quote"> + cita {{ fmt(here.quote) }}</template></span>
      </div>

      <!-- The bar: target as a tick, the take as a fill. -->
      <div class="relative h-[10px] mt-2 rounded-[3px] bg-score-grid overflow-hidden" role="img"
           :aria-label="`Meta ${fmt(goalHere)}${shown !== null ? `, toma ${fmt(shown)}` : ''}`">
        <div
          v-if="shown !== null"
          class="absolute inset-y-0 left-0 rounded-[3px]"
          :class="tone === 'slow' ? 'bg-[var(--color-voice-zenon)]' : tone === 'fast' ? 'bg-warning' : 'bg-[var(--color-voice-glaucon)]'"
          :style="{ width: `${Math.min(100, (shown / scale) * 100)}%` }"
        />
        <div class="absolute inset-y-[-2px] w-[2px] bg-[var(--ui-bg-inverted)]" :style="{ left: `${(goalHere / scale) * 100}%` }" />
      </div>
      <div class="mt-1 text-[12px] tabular">
        <span v-if="live !== null" :class="tone === 'slow' ? 'text-[var(--color-voice-zenon)]' : 'text-score-dim'">
          Grabando {{ fmt(live) }} de ~{{ fmt(goalHere) }}<template v-if="tone === 'slow'"> · ya pasaste la meta</template>
        </span>
        <span v-else-if="lastHere !== null && pace.incomplete(paragraph)" class="text-warning">
          La toma en uso dura {{ fmt(lastHere) }}: parece incompleta. Elige otra en Tomas o vuelve a grabarla.
        </span>
        <span v-else-if="lastHere !== null" class="text-score-dim">
          La toma en uso dura {{ fmt(lastHere) }}:
          <template v-if="tone === 'ok'">a buen ritmo.</template>
          <template v-else-if="tone === 'slow'">{{ fmt(lastHere - goalHere) }} más que la meta.</template>
          <template v-else>{{ fmt(goalHere - lastHere) }} menos que la meta.</template>
        </span>
        <span v-else class="text-score-faint">Sin toma todavía.</span>
      </div>

      <div v-if="overall.started" class="mt-3 pt-2 border-t border-score-grid text-[12px] text-score-dim leading-[1.5]">
        Lees a <b class="tabular text-highlighted">{{ overall.wpm }}</b> palabras/min; la meta pide
        <b class="tabular text-highlighted">{{ overall.goalWpm }}</b>.
        <template v-if="Math.abs(overall.ahead) >= 5">
          Vas {{ fmt(overall.ahead) }} {{ overall.ahead > 0 ? 'por debajo' : 'por encima' }} de la meta en lo grabado.
        </template>
        Así, la lectura quedaría en <b class="tabular text-highlighted">~{{ fmt(overall.landing) }}</b>.
      </div>
    </template>

    <!-- The reading mode (F): it follows your voice, not a speed you set. -->
    <div class="mt-3 pt-2 border-t border-score-grid">
      <USwitch
        v-model="followVoice"
        size="sm"
        label="El modo lectura sigue tu voz"
        :description="followVoice
          ? `Avanza mientras hablas, a ${Math.round(voiceRate * 60)} palabras por minuto de voz${measured ? ' (medido en tus tomas)' : ''}, y se detiene en tus pausas.`
          : 'Quieto: lo mueves tú con la rueda o el trackpad.'"
        :ui="{ label: 'text-[12px] text-highlighted font-medium', description: 'text-[12px] text-score-dim' }"
      />
    </div>
  </section>
</template>
