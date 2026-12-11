<template>
  <!-- one item opened in the place of its list: the arrow back, its name, its count, its actions on the right -->
  <div class="detail-head">
    <v-btn
      icon="mdi-arrow-left"
      variant="text"
      size="small"
      :aria-label="common.backToList"
      @click="emit('back')"
    />
    <h3 class="detail-head__title">{{ title }}</h3>
    <slot name="after-title" />
    <v-spacer />
    <slot name="actions" />
  </div>
</template>

<script setup lang="ts">
import { storeToRefs } from 'pinia'

import { useLanguageStore } from '@/stores/language'

defineProps<{ title: string }>()
const emit = defineEmits<{ back: [] }>()

const { common } = storeToRefs(useLanguageStore())
</script>

<style scoped>
.detail-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 12px -8px;
}

.detail-head__title {
  font-size: 18px;
  font-weight: 600;
  min-width: 0;
}
</style>
