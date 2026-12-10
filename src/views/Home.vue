<template>
  <div class="page mx-auto" style="max-width: 1008px">
    <!-- two items: the testament on the left, the translation on the right -->
    <div class="bible-row d-flex align-center justify-space-between ga-2 my-2">
      <div class="d-flex align-center">
        <v-btn
          variant="text"
          :disabled="content.covenantIndex !== 0"
          class="px-2"
          @click="content.resetBook()"
        >
          <small>{{ covenantLabels[0] }}</small>
        </v-btn>
        <v-switch
          :model-value="content.covenantIndex === 1"
          color="buttons"
          base-color="buttons"
          hide-details
          inset
          density="compact"
          class="flex-grow-0 mx-2"
          @update:model-value="content.switchCovenant()"
        />
        <v-btn
          variant="text"
          :disabled="content.covenantIndex !== 1"
          class="px-2"
          @click="content.resetBook()"
        >
          <small>{{ covenantLabels[1] }}</small>
        </v-btn>
      </div>
      <TranslationPicker />
    </div>

    <Book v-if="content.bookIndex !== null" />

    <div v-else-if="covenantBooks.length" class="pa-4">
      <h5 class="mb-4">{{ covenantTitles[content.covenantIndex] }}</h5>
      <v-divider class="mb-5" />

      <template v-for="(book, num) in covenantBooks" :key="book._id">
        <p class="book-menu-item mb-1" @click="content.selectBook(num)">
          <v-icon size="small" color="buttons" class="mr-1">$book</v-icon>
          {{ book.title }}
        </p>
        <v-divider v-if="book.div" class="my-3" />
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'

import { useDisplay } from 'vuetify'

import Book from '@/components/bible/Book.vue'
import TranslationPicker from '@/components/bible/TranslationPicker.vue'
import { useContentStore } from '@/stores/content'
import { useLanguageStore } from '@/stores/language'

const content = useContentStore()
const { common } = storeToRefs(useLanguageStore())

/** titles from the translation file, or the UI language ones until the file is loaded */
const covenantTitles = computed(() =>
  content.covenantNames.length === 2 ? content.covenantNames : common.value.covenantNames
)

/** a phone: «Старий» and «Новий», so the translation fits in the same row */
const { xs } = useDisplay()
const covenantLabels = computed(() =>
  xs.value ? covenantTitles.value.map((title) => title.split(' ')[0]) : covenantTitles.value
)

const covenantBooks = computed(() => content.books?.[content.covenantIndex] ?? [])
</script>

<style scoped>
/* as wide as the book below it: the edges of the rows in one line */
.bible-row {
  max-width: 960px;
  margin-left: auto;
  margin-right: auto;
}

.book-menu-item {
  cursor: pointer;
  width: max-content;
  padding: 0 8px;
  border-radius: 4px;
}

.book-menu-item:hover {
  background: rgb(var(--v-theme-secondary) / 25%);
  color: rgb(var(--v-theme-secondary));
}
</style>
