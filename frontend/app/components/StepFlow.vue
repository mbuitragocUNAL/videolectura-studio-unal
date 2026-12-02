<script setup lang="ts">
/**
 * Grabar → Montar → Renderizar, as the steps they are.
 *
 * The console's three scopes looked like three tabs of a menu, which says
 * nothing about order or about what is left: a classmate could not tell that
 * you record first, trim second and render last, nor which of the three was
 * already done. Each step carries its number (a check once it is done), a verb
 * for what you do there, and one line of where it stands.
 */
export interface Step {
  value: string
  label: string
  detail: string
  done: boolean
  icon: string
}

defineProps<{ steps: Step[]; current: string }>()
const emit = defineEmits<{ select: [value: string] }>()
</script>

<template>
  <nav aria-label="Pasos de la lectura" class="flex items-center">
    <template v-for="(s, i) in steps" :key="s.value">
      <UIcon v-if="i" name="i-lucide-chevron-right" class="size-3.5 mx-0.5 text-score-faint shrink-0" />
      <button
        type="button"
        class="group flex items-center gap-2 pl-1.5 pr-3 py-1 rounded-[6px] text-left transition-colors"
        :class="current === s.value
          ? 'bg-score-stave ring-1 ring-score-edge'
          : 'hover:bg-score-stave'"
        :aria-current="current === s.value ? 'step' : undefined"
        :title="`Paso ${i + 1}: ${s.label.toLowerCase()} · ${s.detail}`"
        @click="emit('select', s.value)"
      >
        <span
          class="size-[22px] shrink-0 rounded-full grid place-items-center text-[11px] font-semibold tabular"
          :class="current === s.value
            ? 'bg-[var(--ui-bg-inverted)] text-[var(--ui-text-inverted)]'
            : s.done
              ? 'bg-[var(--color-voice-glaucon)]/15 text-[var(--color-voice-glaucon)]'
              : 'ring-1 ring-score-edge text-score-dim group-hover:text-[var(--ui-text)]'"
        >
          <UIcon v-if="s.done && current !== s.value" name="i-lucide-check" class="size-3.5" />
          <template v-else>{{ i + 1 }}</template>
        </span>
        <span class="flex flex-col leading-[1.15]">
          <span
            class="text-[13px] font-semibold flex items-center gap-1"
            :class="current === s.value ? 'text-[var(--ui-text-highlighted)]' : 'text-score-dim group-hover:text-[var(--ui-text)]'"
          >
            <UIcon :name="s.icon" class="size-3.5" />{{ s.label }}
          </span>
          <span class="hidden lg:block text-[12px] tabular text-score-faint whitespace-nowrap">{{ s.detail }}</span>
        </span>
      </button>
    </template>
  </nav>
</template>
