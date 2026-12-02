<script setup lang="ts">
// How far the parse of a tab that is not drawn yet has got, in the middle of the empty editor area
// (P9.1-T63). `paneEditor.ts` decides when it shows.
const { percent } = defineProps<{ percent: number }>()
</script>

<template>
  <div
    data-testid="parse-progress"
    class="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 text-chrome text-muted-foreground"
  >
    <span aria-hidden="true">{{ percent }}%</span>
    <div
      class="bg-foreground/20 h-1 w-48 max-w-[60%] overflow-hidden rounded-full"
      role="progressbar"
      aria-label="Rendering"
      aria-valuemin="0"
      aria-valuemax="100"
      :aria-valuenow="percent"
    >
      <div
        class="bg-primary h-full"
        :style="{ width: `${percent}%` }"
      />
    </div>
  </div>
</template>
