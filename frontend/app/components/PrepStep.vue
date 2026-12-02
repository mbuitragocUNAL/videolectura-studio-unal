<script setup lang="ts">
/**
 * One step of Preparar, as a row that opens and closes.
 *
 * The seven steps used to be one long column: to reach the quotes you scrolled
 * past the book, the pages and every figure. Closed, a step is one line that
 * says how it stands (its summary, and a check, a warning or its number), so
 * the column reads as a list of what is done and what is left.
 */
const props = defineProps<{
  n: number
  title: string
  summary: string
  /** hecho: complete · atencion: something needs the reader · pendiente: not done · opcional */
  state: 'hecho' | 'atencion' | 'pendiente' | 'opcional'
}>()
const open = defineModel<boolean>('open', { default: false })
const id = `paso-${props.n}`
</script>

<template>
  <section class="border-b border-score-grid last:border-b-0">
    <button
      type="button"
      class="w-full flex items-start gap-2.5 py-2.5 text-left group"
      :aria-expanded="open"
      :aria-controls="id"
      @click="open = !open"
    >
      <span
        class="size-[22px] shrink-0 mt-px rounded-full grid place-items-center text-[11px] font-semibold tabular"
        :class="state === 'hecho'
          ? 'bg-[var(--color-voice-glaucon)]/15 text-[var(--color-voice-glaucon)]'
          : state === 'atencion'
            ? 'bg-[var(--ui-warning)]/15 text-warning'
            : 'border border-score-edge text-score-dim'"
      >
        <UIcon v-if="state === 'hecho'" name="i-lucide-check" class="size-3.5" />
        <UIcon v-else-if="state === 'atencion'" name="i-lucide-circle-alert" class="size-3.5" />
        <template v-else>{{ n }}</template>
      </span>
      <span class="flex-1 min-w-0">
        <span class="flex items-center gap-1.5 text-[14px] font-semibold text-highlighted">
          {{ title }}
          <span v-if="state === 'opcional'" class="text-[12px] font-normal text-score-dim">opcional</span>
        </span>
        <span
          v-if="!open && summary"
          class="block text-[12px] truncate mt-0.5"
          :class="state === 'atencion' ? 'text-warning' : 'text-score-dim'"
        >{{ summary }}</span>
      </span>
      <UIcon
        name="i-lucide-chevron-down"
        class="size-4 shrink-0 mt-1 text-score-dim transition-transform group-hover:text-highlighted"
        :class="open && 'rotate-180'"
      />
    </button>
    <div v-show="open" :id="id" class="pb-4 pl-[32px]">
      <slot />
    </div>
  </section>
</template>
