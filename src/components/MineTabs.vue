<template>
  <!-- «Моє»: the notes, the keywords and the topics of the user, one page each -->
  <v-tabs
    :model-value="current"
    hide-slider
    grow
    density="comfortable"
    selected-class="app-tab--active"
    class="mine-tabs mb-4"
  >
    <v-tab
      v-for="page of minePages"
      :key="page"
      :value="page"
      class="app-tab text-none"
      :prepend-icon="icons[page]"
      @click="app.setPage(page)"
    >
      {{ titles[page] }}
    </v-tab>
  </v-tabs>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'

import { minePages } from '@/configs'
import { useAppStore } from '@/stores/app'
import { useLanguageStore } from '@/stores/language'

const app = useAppStore()
const { pages } = storeToRefs(useLanguageStore())

const icons: Record<string, string> = { notes: '$notes', keywords: '$keywords', topics: '$topics' }
const titles = computed(() => pages.value as Record<string, string>)
// a topic opened from the list belongs to the topics
const current = computed(() => (app.page === 'topic' ? 'topics' : app.page))
</script>
