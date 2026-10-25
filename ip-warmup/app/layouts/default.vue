<script setup lang="ts">
import type { NavigationMenuItem } from '@nuxt/ui'

const route = useRoute()
const { public: { otherAppUrl } } = useRuntimeConfig()

const items = computed<NavigationMenuItem[]>(() => [
  { label: 'Dashboard', icon: 'i-lucide-layout-dashboard', to: '/', active: route.path === '/' },
  { label: 'IP Pool', icon: 'i-lucide-server', to: '/ip-pool', active: route.path.startsWith('/ip-pool') },
  { label: 'DNS Health', icon: 'i-lucide-shield-check', to: '/dns-health', active: route.path.startsWith('/dns-health') },
  { label: 'Campaigns', icon: 'i-lucide-mail', to: '/campaigns', active: route.path.startsWith('/campaigns') },
  { label: 'Recipient Lists', icon: 'i-lucide-users', to: '/recipient-lists', active: route.path.startsWith('/recipient-lists') },
  { label: 'Settings', icon: 'i-lucide-settings', to: '/settings', active: route.path.startsWith('/settings') },
])

// Sibling app (cold-email sender platform) - separate process/deploy, so this
// is a plain external link rather than a client-side route.
const otherAppItems: NavigationMenuItem[] = [
  { label: 'Open vibemAIler', icon: 'i-lucide-arrow-right-left', to: otherAppUrl, target: '_blank' },
]
</script>

<template>
  <UDashboardGroup>
    <UDashboardSidebar collapsible :ui="{ footer: 'border-t border-default' }">
      <template #header="{ collapsed }">
        <span v-if="!collapsed" class="font-semibold text-highlighted">IP Warmup</span>
        <UIcon v-else name="i-lucide-mail-warning" class="size-5 text-primary mx-auto" />
      </template>

      <template #default="{ collapsed }">
        <UNavigationMenu :collapsed="collapsed" :items="items" orientation="vertical" />
        <UNavigationMenu :collapsed="collapsed" :items="otherAppItems" orientation="vertical" class="mt-auto" />
      </template>

      <template #footer="{ collapsed }">
        <span v-if="!collapsed" class="text-xs text-muted">Phase 1: single-IP proof of concept</span>
      </template>
    </UDashboardSidebar>

    <NuxtPage />
  </UDashboardGroup>
</template>
