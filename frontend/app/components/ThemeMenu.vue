<script setup lang="ts">
/**
 * Claro, oscuro o el del sistema. The studio was dark only, and anyone who
 * found it hard to read had no way to change it.
 */
import type { DropdownMenuItem } from '@nuxt/ui'

const mode = useColorMode()

const OPCIONES = [
  { value: 'system', label: 'Como el sistema', icon: 'i-lucide-monitor' },
  { value: 'light', label: 'Claro', icon: 'i-lucide-sun' },
  { value: 'dark', label: 'Oscuro', icon: 'i-lucide-moon' },
] as const

const actual = computed(() => OPCIONES.find(o => o.value === mode.preference) ?? OPCIONES[2])

const items = computed<DropdownMenuItem[][]>(() => [
  [{ label: 'Apariencia', type: 'label' }],
  OPCIONES.map(o => ({
    label: o.label,
    icon: o.icon,
    type: 'checkbox' as const,
    checked: mode.preference === o.value,
    onUpdateChecked: () => { mode.preference = o.value },
  })),
])
</script>

<template>
  <UDropdownMenu :items="items" :content="{ align: 'end' }" :ui="{ content: 'w-48' }">
    <UButton
      variant="ghost"
      size="xs"
      :icon="actual.icon"
      :aria-label="`Apariencia: ${actual.label.toLowerCase()}`"
      :title="`Apariencia: ${actual.label.toLowerCase()}`"
    />
  </UDropdownMenu>
</template>
