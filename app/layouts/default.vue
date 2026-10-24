<script setup lang="ts">
const { user, clear } = useUserSession()
const route = useRoute()
const { public: { otherAppUrl } } = useRuntimeConfig()

const links = [
  { label: 'Dashboard', icon: 'i-lucide-layout-dashboard', to: '/' },
  { label: 'Lists', icon: 'i-lucide-list', to: '/lists' },
  { label: 'Senders', icon: 'i-lucide-mail-plus', to: '/senders' },
  { label: 'Proxies', icon: 'i-lucide-shuffle', to: '/proxies' },
  { label: 'MTA Servers', icon: 'i-lucide-server', to: '/mta-servers' },
  { label: 'Media', icon: 'i-lucide-image', to: '/media' },
  { label: 'Campaigns', icon: 'i-lucide-send', to: '/campaigns' },
  { label: 'Offers', icon: 'i-lucide-badge-percent', to: '/offers' },
  { label: 'Reports', icon: 'i-lucide-bar-chart-3', to: '/reports' },
  { label: 'Link Domains', icon: 'i-lucide-link', to: '/link-domains' },
  { label: 'Domains Transfer', icon: 'i-lucide-globe', to: '/domains' },
  { label: 'Settings', icon: 'i-lucide-settings', to: '/settings' }
]

async function logout() {
  await clear()
  await navigateTo('/login')
}
</script>

<template>
  <div class="min-h-screen flex">
    <aside class="w-56 shrink-0 border-r border-default flex flex-col p-4 gap-1">
      <div class="flex items-center gap-2 px-2 py-3 mb-2">
        <UIcon
          name="i-lucide-mail-check"
          class="size-6 text-primary"
        />
        <span class="font-semibold">vibemAIler</span>
      </div>

      <UButton
        v-for="link in links"
        :key="link.to"
        :to="link.to"
        :icon="link.icon"
        :label="link.label"
        :variant="route.path === link.to || (link.to !== '/' && route.path.startsWith(link.to)) ? 'soft' : 'ghost'"
        color="neutral"
        block
        class="justify-start"
      />

      <!-- Sibling app (IP warmup orchestration) - separate process/deploy -->
      <UButton
        :to="otherAppUrl"
        target="_blank"
        icon="i-lucide-arrow-right-left"
        label="Open IP Warmup"
        variant="ghost"
        color="neutral"
        block
        class="justify-start mt-auto"
      />

      <div class="mt-auto flex flex-col gap-2 pt-4">
        <UColorModeButton block />
        <div class="flex items-center justify-between px-2 text-sm text-muted">
          <span>{{ user?.username }}</span>
          <UButton
            icon="i-lucide-log-out"
            variant="ghost"
            color="neutral"
            size="xs"
            @click="logout"
          />
        </div>
      </div>
    </aside>

    <main class="flex-1 p-6 overflow-auto">
      <slot />
    </main>
  </div>
</template>
