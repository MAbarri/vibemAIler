// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  modules: [
    '@nuxt/eslint',
    '@nuxt/ui',
    'nuxt-auth-utils'
  ],

  devtools: {
    enabled: true
  },

  css: ['~/assets/css/main.css'],

  runtimeConfig: {
    adminUser: process.env.ADMIN_USER || 'admin',
    adminPass: process.env.ADMIN_PASS || 'admin',
    public: {
      // Base URL used to build open/click tracking links embedded in outgoing
      // emails. Must be the real publicly reachable URL once deployed (e.g.
      // https://dutchinfra.online) — defaults to localhost for local dev/testing.
      baseUrl: process.env.PUBLIC_BASE_URL || 'http://localhost:3000',
      // URL of the sibling IP Warmup app, linked to from the sidebar. See the
      // top-level README for how the two apps relate - independent
      // processes, not a merged codebase.
      otherAppUrl: process.env.OTHER_APP_URL || 'http://localhost:3000'
    }
  },

  compatibilityDate: '2026-06-30',

  eslint: {
    config: {
      stylistic: {
        commaDangle: 'never',
        braceStyle: '1tbs'
      }
    }
  }
})
