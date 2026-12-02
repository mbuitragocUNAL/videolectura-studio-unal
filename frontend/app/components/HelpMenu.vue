<script setup lang="ts">
/**
 * «Ayuda»: the way out when something fails or someone has an idea. Classmates
 * mentioned problems to each other and to the professor, and none of it
 * reached the people who could fix it. Every screen carries this menu, and
 * the report it opens already says where it came from.
 */
import type { DropdownMenuItem } from '@nuxt/ui'
import { CORREO, GUIA, REPO, correoUrl, issueUrl } from '~/ayuda'

const props = defineProps<{ pantalla: string; aviso?: string | null }>()

const studio = useStudio()

const contexto = computed(() => {
  const L = studio.reading.value?.lectura
  return {
    pantalla: props.pantalla,
    lectura: L ? `${String(L.numero).padStart(2, '0')} ${L.titulo ?? ''}`.trim() : undefined,
    aviso: props.aviso ?? null,
  }
})

const items = computed<DropdownMenuItem[][]>(() => [
  [
    { label: '¿Algo falló o se te ocurre algo?', type: 'label' },
  ],
  [
    {
      label: 'Reportar un problema',
      icon: 'i-lucide-bug',
      to: issueUrl('problema', contexto.value),
      target: '_blank',
    },
    {
      label: 'Proponer una idea',
      icon: 'i-lucide-lightbulb',
      to: issueUrl('idea', contexto.value),
      target: '_blank',
    },
    ...(CORREO
      ? [{ label: 'Escribir un correo', icon: 'i-lucide-mail', to: correoUrl(contexto.value) }]
      : []),
  ],
  [
    { label: 'Guía en video', icon: 'i-lucide-circle-play', to: GUIA, target: '_blank' },
    { label: 'Paso a paso y preguntas', icon: 'i-lucide-book-open', to: `${REPO}#paso-a-paso`, target: '_blank' },
    { label: 'Problemas ya reportados', icon: 'i-lucide-list', to: `${REPO}/issues`, target: '_blank' },
  ],
])
</script>

<template>
  <UDropdownMenu :items="items" :content="{ align: 'end' }" :ui="{ content: 'w-60' }">
    <UButton variant="ghost" size="xs" icon="i-lucide-life-buoy" title="Ayuda: reportar un problema o proponer una idea">
      Ayuda
    </UButton>
  </UDropdownMenu>
</template>
