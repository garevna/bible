<template>
  <div class="page mx-auto" style="max-width: 960px">
    <!-- a translation read online has no full text to search in -->
    <v-alert v-if="content.remote" type="info" variant="tonal" density="compact" class="mb-4">
      {{ text.notOnline }}
    </v-alert>
    <v-text-field
      v-model="search.query"
      :disabled="content.remote"
      :placeholder="text.placeholder"
      :hint="text.hint"
      persistent-hint
      prepend-inner-icon="$search"
      variant="outlined"
      density="comfortable"
      clearable
      autofocus
    />

    <!-- where to look, and in which translation (the one read now) -->
    <div class="d-flex align-center flex-wrap ga-2 my-2">
      <v-chip-group v-model="search.scope" mandatory selected-class="text-secondary" class="flex-grow-1">
        <v-chip value="all" filter>{{ text.scopeAll }}</v-chip>
        <v-chip value="old" filter>{{ text.scopeOld }}</v-chip>
        <v-chip value="new" filter>{{ text.scopeNew }}</v-chip>
        <v-chip v-if="content.book" value="book" filter>{{ content.book.title }}</v-chip>
      </v-chip-group>
      <TranslationPicker />
    </div>

    <!-- the keywords of the user: all the verses marked with one, at once (no words to type) -->
    <v-autocomplete
      v-if="keywordItems.length"
      v-model="keyword"
      :items="keywordItems"
      :label="text.byKeyword"
      :hint="text.byKeywordHint"
      persistent-hint
      prepend-inner-icon="$keyword"
      variant="outlined"
      density="comfortable"
      clearable
      class="mb-4"
    />

    <template v-if="keyword">
      <p class="text-medium-emphasis mb-4">
        {{ text.found }}: <span class="found-count">{{ content.listOfVerses.length }}</span>
      </p>
      <div v-for="verse of content.listOfVerses" :key="verse._id" class="keyword-verse verse-block mb-2">
        <CopyVerseButton />
        <span v-html="verse.html" />
      </div>
    </template>

    <template v-else-if="search.query?.trim()">
      <p v-if="!search.words.some((word) => word.length >= 2)" class="text-medium-emphasis">
        {{ text.tooShort }}
      </p>
      <p v-else class="text-medium-emphasis mb-4">
        {{ text.found }}: <span class="found-count">{{ search.total }}</span>
      </p>
    </template>

    <div
      v-for="verse of keyword ? [] : search.results"
      :key="verse._id"
      class="result draggable-item mb-2"
      @click="content.gotoVerse(verse._id)"
    >
      <small class="link-to-verse mr-2">{{ reference(verse) }}</small>
      <span v-html="verse.html" />
    </div>

    <div v-if="search.hasMore && !keyword" class="text-center my-4">
      <v-btn variant="outlined" color="buttons" @click="search.showMore()">{{ text.showMore }}</v-btn>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'

import CopyVerseButton from '@/components/CopyVerseButton.vue'
import TranslationPicker from '@/components/bible/TranslationPicker.vue'
import { useContentStore } from '@/stores/content'
import { useKeywordsStore } from '@/stores/keywords'
import { useLanguageStore } from '@/stores/language'
import { useSearchStore } from '@/stores/search'
import { useUserStore } from '@/stores/user'
import type { Verse } from '@/types'

const content = useContentStore()
const search = useSearchStore()
const { search: text } = storeToRefs(useLanguageStore())
const keywords = useKeywordsStore()
const user = useUserStore()

/** the keyword chosen: its verses instead of the found ones */
const keyword = ref<string | null>(null)
const keywordItems = computed(() =>
  user.signed
    ? [...keywords.keywordList]
        .filter((item) => item.refs.length)
        .sort((a, b) => a._id.localeCompare(b._id))
        .map((item) => ({ value: item._id, title: `${item._id} (${item.refs.length})` }))
    : []
)
watch(
  () => user.signed,
  (signed) => signed && !keywords.keywordList.length && keywords.getFullList(),
  { immediate: true }
)
watch(keyword, (chosen) => {
  const refs = keywords.keywordList.find((item) => item._id === chosen)?.refs
  if (refs) content.getListOfVerses(refs)
})
/** words typed: the search by them again, not the keyword */
watch(
  () => search.query,
  (query) => query?.trim() && (keyword.value = null)
)

/** 'Від Матвія 1:2' */
function reference({ covenant, book, chapter, line }: Verse) {
  const title = content.books?.[covenant]?.[Number(book.slice(2))]?.title ?? ''
  return `${title} ${Number(chapter.slice(6)) + 1}:${line + 1}`
}

let timer: ReturnType<typeof setTimeout> | undefined

watch(
  () => [search.query, search.scope],
  () => {
    clearTimeout(timer)
    timer = setTimeout(() => search.search(), 300)
  },
  { immediate: true }
)
</script>

<style scoped>
.result {
  cursor: pointer;
}

.result :deep(mark) {
  background: var(--app-mark);
  color: inherit;
  padding: 0 1px;
  border-radius: 2px;
}
</style>
