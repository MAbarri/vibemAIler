<script setup lang="ts">
const { data } = await useFetch('/api/dashboard/stats')
</script>

<template>
  <div class="flex flex-col gap-6">
    <h1 class="text-2xl font-semibold">
      Dashboard
    </h1>

    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <UCard>
        <template #header>
          <span class="text-sm text-muted">Lists</span>
        </template>
        <div class="text-2xl font-semibold">
          {{ data?.listsCount ?? 0 }}
        </div>
        <div class="text-sm text-muted">
          {{ data?.recipientsCount ?? 0 }} total recipients
        </div>
      </UCard>

      <UCard>
        <template #header>
          <span class="text-sm text-muted">Sender lists</span>
        </template>
        <div class="text-2xl font-semibold">
          {{ data?.senderListsCount ?? 0 }}
        </div>
        <div class="text-sm text-muted">
          {{ data?.credentialsCount ?? 0 }} credentials
          ({{ data?.bannedCredentialsCount ?? 0 }} banned)
        </div>
      </UCard>

      <UCard>
        <template #header>
          <span class="text-sm text-muted">Campaigns</span>
        </template>
        <div class="text-2xl font-semibold">
          {{ data?.campaignsCount ?? 0 }}
        </div>
        <div class="text-sm text-muted">
          {{ data?.runningCampaignsCount ?? 0 }} running
        </div>
      </UCard>

      <UCard>
        <template #header>
          <span class="text-sm text-muted">Emails sent</span>
        </template>
        <div class="text-2xl font-semibold">
          {{ data?.totalSentCount ?? 0 }}
        </div>
        <div class="text-sm text-muted">
          across all campaigns
        </div>
      </UCard>
    </div>
  </div>
</template>
