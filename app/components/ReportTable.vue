<script setup lang="ts">
// Generic report renderer: MaxBounty's various /reports/* endpoints each
// return a differently-shaped `report` array. Rather than hand-write a
// bespoke table per report type, this infers columns from the keys of the
// first row and stringifies anything that isn't a plain scalar (e.g. the
// occasional nested ip_location object on the conversions report).
import type { TableColumn } from '@nuxt/ui'

const props = defineProps<{
  rows: Record<string, unknown>[]
}>()

function displayValue(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

const columnKeys = computed(() => {
  const first = props.rows[0]
  return first ? Object.keys(first) : []
})

const columns = computed<TableColumn<Record<string, unknown>>[]>(() =>
  columnKeys.value.map(key => ({ accessorKey: key, header: key }))
)
</script>

<template>
  <UTable
    :data="rows"
    :columns="columns"
    class="border border-default rounded-lg"
  >
    <template
      v-for="key in columnKeys"
      :key="key"
      #[`${key}-cell`]="{ row }"
    >
      <span class="text-sm font-mono whitespace-nowrap">{{ displayValue(row.original[key]) }}</span>
    </template>
    <template #empty>
      <div class="text-center py-8 text-muted">
        No data for this range.
      </div>
    </template>
  </UTable>
</template>
