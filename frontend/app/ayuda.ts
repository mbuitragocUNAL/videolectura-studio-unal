/**
 * Where people go when something fails or they have an idea. The console's
 * help menu (HelpMenu.vue) builds its links from here.
 */
export const REPO = 'https://github.com/mbuitragocUNAL/videolectura-studio-unal'

/**
 * The address the menu offers for writing instead of opening an issue, for
 * whoever has no GitHub account. Empty hides that option. It is published to
 * everyone who clones the repository.
 */
export const CORREO = 'mbuitragoc@unal.edu.co'

export const GUIA = 'https://youtu.be/NcUtmzC_DAw'

/** «Chrome 142 · macOS»: enough to reproduce, without the whole user agent. */
export function navegador(): string {
  if (typeof navigator === 'undefined') return ''
  const ua = navigator.userAgent
  const nav = /Edg\/(\d+)/.exec(ua)?.[1] ? `Edge ${/Edg\/(\d+)/.exec(ua)![1]}`
    : /Firefox\/(\d+)/.exec(ua) ? `Firefox ${/Firefox\/(\d+)/.exec(ua)![1]}`
      : /Chrome\/(\d+)/.exec(ua) ? `Chrome ${/Chrome\/(\d+)/.exec(ua)![1]}`
        : /Version\/(\d+).*Safari/.exec(ua) ? `Safari ${/Version\/(\d+)/.exec(ua)![1]}`
          : 'otro navegador'
  const so = /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows'
    : /Android/.test(ua) ? 'Android' : /Linux/.test(ua) ? 'Linux' : 'otro sistema'
  return `${nav} · ${so}`
}

export interface Contexto {
  pantalla: string
  lectura?: string
  aviso?: string | null
}

/** A new GitHub issue from one of the forms in .github/ISSUE_TEMPLATE, prefilled. */
export function issueUrl(plantilla: 'problema' | 'idea', c: Contexto): string {
  const q = new URLSearchParams({ template: `${plantilla}.yml` })
  q.set('pantalla', c.pantalla)
  if (c.lectura) q.set('lectura', c.lectura)
  q.set('navegador', navegador())
  if (plantilla === 'problema' && c.aviso) q.set('aviso', c.aviso)
  return `${REPO}/issues/new?${q}`
}

export function correoUrl(c: Contexto): string {
  if (!CORREO) return ''
  const cuerpo = [
    'Cuéntanos qué pasó o qué se te ocurre:', '', '',
    '---',
    `Pantalla: ${c.pantalla}`,
    c.lectura ? `Lectura: ${c.lectura}` : '',
    `Navegador: ${navegador()}`,
    c.aviso ? `Último aviso: ${c.aviso}` : '',
  ].join('\n')
  return `mailto:${CORREO}?subject=${encodeURIComponent('Videolectura Studio')}&body=${encodeURIComponent(cuerpo)}`
}
