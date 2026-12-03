// The studio is a local tool: there is no server to render on, every byte of
// data comes from the Go API at runtime, and the built output is copied into
// the Go image so the binary stays the only thing that runs.
export default defineNuxtConfig({
  compatibilityDate: '2026-09-20',
  ssr: false,
  devtools: { enabled: false },

  modules: ['@nuxt/ui', '@vueuse/nuxt'],
  css: ['~/assets/css/main.css'],

  // The build lands in .output/public and is copied into the Go image; writing
  // outside the project would put it beyond Docker's build context.
  nitro: {
    devProxy: {
      // On the host the studio is on localhost; inside compose it answers to
      // its service name, so the target is configurable.
      '/api': { target: `${process.env.STUDIO_API ?? 'http://localhost:8100'}/api`, changeOrigin: true },
      '/assets': { target: `${process.env.STUDIO_API ?? 'http://localhost:8100'}/assets`, changeOrigin: true },
    },
  },

  // There is no server and there may be no internet: the icons must live in the
  // client bundle, not be fetched from Iconify at runtime.
  //
  // Drawn as inline SVG, not as CSS classes. In CSS mode an icon whose name
  // changes while its drawing is still loading (the section list's − turning
  // into ▶) files the old drawing under the new name, and from then on every
  // play button in the studio showed a dash.
  icon: {
    mode: 'svg',
    serverBundle: false,
    clientBundle: { scan: true, includeCustomCollections: true },
  },

  ui: {
    theme: { colors: ['primary', 'error', 'warning', 'success', 'neutral'] },
  },

  // Dark is the studio's own look and stays the default; the reader can pick
  // light or follow the system (ThemeMenu.vue), and the choice is remembered
  // in this browser. The presentation window paints its own white page and is
  // not affected.
  colorMode: {
    preference: 'dark',
    fallback: 'dark',
    storageKey: 'videolectura-tema',
  },

  app: {
    baseURL: '/',
    head: {
      title: 'Videolectura Studio UNAL',
      meta: [{ name: 'viewport', content: 'width=device-width, initial-scale=1' }],
    },
  },
})
