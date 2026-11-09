// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },
  modules: ['@nuxt/ui', 'nuxt-auth-utils'],
  css: ['~/assets/css/main.css'],

  runtimeConfig: {
    // Operator login (server/api/auth/login.post.ts) - the entire API had no
    // authentication at all until this was added, and it was found being
    // actively probed directly against the origin server (bypassing
    // Cloudflare) by an outside party who read/wrote campaigns, created a
    // fake IP pool entry, and overwrote real integration settings. Mirrors
    // the same nuxt-auth-utils pattern vibemAIler already uses.
    adminUser: process.env.ADMIN_USER || 'admin',
    adminPass: process.env.ADMIN_PASS || 'admin',
    public: {
      // This app's own public URL (warmup.amazonhomepicks.com in
      // production) - used to build one-click unsubscribe links
      // (server/lib/mailer.ts) and the PowerMTA log ingestion callback URL.
      baseUrl: process.env.PUBLIC_BASE_URL || 'http://localhost:3000',
      // URL of the sibling vibemAIler app (cold-email sender platform), linked
      // to from the sidebar. See the top-level README for how the two apps
      // relate - they're independent processes, not a merged codebase.
      otherAppUrl: process.env.OTHER_APP_URL || 'http://localhost:3001',
    },
  },
})
