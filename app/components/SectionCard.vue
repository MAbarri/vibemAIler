<script setup lang="ts">
defineProps<{
  title: string
}>()
</script>

<template>
  <UCard
    :ui="{
      header: 'py-2 px-4 sm:px-4 bg-primary/10 dark:bg-primary/15',
      body: 'p-4 sm:p-4'
    }"
  >
    <template #header>
      <div class="flex items-center justify-between gap-2">
        <span class="text-sm font-semibold">{{ title }}</span>
        <slot name="header-extra" />
      </div>
    </template>
    <slot />
  </UCard>
</template>
