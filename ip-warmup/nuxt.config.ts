// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },
  modules: ['@nuxt/ui'],
  css: ['~/assets/css/main.css'],

  runtimeConfig: {
    public: {
      // URL of the sibling vibemAIler app (cold-email sender platform), linked
      // to from the sidebar. See the top-level README for how the two apps
      // relate - they're independent processes, not a merged codebase.
      otherAppUrl: process.env.OTHER_APP_URL || 'http://localhost:3001',
    },
  },
})
