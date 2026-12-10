<template>
  <div class="page mx-auto" style="max-width: 760px">
    <div class="d-flex align-center flex-wrap ga-2 mb-4">
      <PickerDialog
        icon="$addKeyword"
        :label="text.newKeyword"
        :title="text.newKeyword"
        :disabled="!newKeyword.trim()"
        @ok="create"
      >
        <v-text-field
          v-model="newKeyword"
          :placeholder="text.createNewKeywordLabel"
          prepend-inner-icon="$keyword"
          density="compact"
          hide-details
          autofocus
          @keyup.enter="newKeyword.trim() && create()"
        />
      </PickerDialog>
    </div>

    <!-- what a keyword links: the verses of the Bible or the notes of the user -->
    <p class="hint mb-4">{{ text.linkHint }}</p>
    <div class="d-flex align-center ga-3">
      <button type="button" class="mode" :class="{ 'mode--on': mode === 'verses' }" @click="mode = 'verses'">
        <v-icon icon="$verses" size="small" />{{ text.toggleButtonVerses }}
      </button>
      <v-switch
        v-model="mode"
        true-value="notes"
        false-value="verses"
        inset
        hide-details
        density="compact"
        color="secondary"
        base-color="secondary"
        class="flex-grow-0"
        :aria-label="`${text.toggleButtonVerses} / ${text.toggleButtonNotes}`"
      />
      <button type="button" class="mode" :class="{ 'mode--on': mode === 'notes' }" @click="mode = 'notes'">
        <v-icon icon="$notes" size="small" />{{ text.toggleButtonNotes }}
      </button>
    </div>

    <p class="hint mb-4">{{ text.switchHint }}</p>

    <!-- one keyword: its verses or its notes, in the place of the list; the arrow goes back -->
    <section v-if="current" class="keyword">
      <div class="keyword__head">
        <v-btn
          icon="mdi-arrow-left"
          variant="text"
          size="small"
          :aria-label="common.backToList"
          @click="openId = null"
        />
        <h3 class="keyword__title">#{{ current._id }}</h3>
        <span class="count">{{ countOf(current) }}</span>
        <v-spacer />
        <DeleteLinkedButton
          :id="current._id"
          :name="`#${current._id}`"
          field="keywords"
          :tooltip="text.deleteKeyword"
          @confirm="remove(current)"
        />
      </div>

      <template v-if="mode === 'verses'">
        <p v-if="!content.listOfVerses.length" class="hint">{{ common.nothing }}</p>
        <div v-for="verse in content.listOfVerses" :key="verse._id" class="d-flex align-start keyword-verse">
          <ButtonTooltip
            icon="$remove"
            color="delete"
            small
            class="delete-icon mr-2 mt-2"
            :text="text.removeFromListTooltip"
            @click="keywords.removeKeywordFromVerse(current._id, verse._id).then(load)"
          />
          <div class="verse-block flex-grow-1">
            <CopyVerseButton />
            <span v-html="verse.html" />
          </div>
        </div>
        <AddVerses :label="notesText.addVerses" class="mt-2" @add="addVerses(current._id, $event)" />
      </template>

      <template v-else>
        <Note v-for="note in keywordNotes" :key="note._id" :note="note" @removed="load" @changed="load" />
        <CreateNote :label="notesText.newNote" :keyword-id="current._id" @saved="load" />
      </template>
    </section>

    <!-- the keywords: a plain list; a click opens one -->
    <template v-else>
      <p v-if="!keywords.keywordList.length" class="hint">{{ common.noData }}</p>
      <ul class="keyword-list">
        <li v-for="keyword in sortedKeywords" :key="keyword._id">
          <button type="button" class="keyword-row" @click="openId = keyword._id">
            <span class="keyword-row__name">{{ keyword._id }}</span>
            <span class="count">{{ countOf(keyword) }}</span>
            <v-spacer />
            <v-icon icon="mdi-chevron-right" size="small" class="keyword-row__arrow" />
          </button>
        </li>
      </ul>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'

import CopyVerseButton from '@/components/CopyVerseButton.vue'
import ButtonTooltip from '@/components/ButtonTooltip.vue'
import DeleteLinkedButton from '@/components/DeleteLinkedButton.vue'
import CreateNote from '@/components/notes/CreateNote.vue'
import Note from '@/components/notes/Note.vue'
import AddVerses from '@/components/selectors/AddVerses.vue'
import PickerDialog from '@/components/selectors/PickerDialog.vue'
import { useContentStore } from '@/stores/content'
import { useKeywordsStore } from '@/stores/keywords'
import { useLanguageStore } from '@/stores/language'
import type { Keyword, Note as NoteRecord } from '@/types'

const content = useContentStore()
const keywords = useKeywordsStore()
const { common, keywords: text, notes: notesText } = storeToRefs(useLanguageStore())

const mode = ref<'verses' | 'notes'>('verses')
/** the keyword open now; none: the list */
const openId = ref<string | null>(null)
const keywordNotes = ref<NoteRecord[]>([])
const newKeyword = ref('')
/** how many notes each keyword marks */
const noteCounts = ref<Record<string, number>>({})

const sortedKeywords = computed(() => [...keywords.keywordList].sort((a, b) => a._id.localeCompare(b._id)))
const current = computed(() => keywords.keywordList.find((keyword) => keyword._id === openId.value) ?? null)

/** the number of what the switch shows: verses or notes */
const countOf = (keyword: Keyword) =>
  mode.value === 'verses' ? keyword.refs.length : (noteCounts.value[keyword._id] ?? 0)

const countNotes = async () => (noteCounts.value = await keywords.noteCounts())
onMounted(countNotes)

/** Loads the verses or notes of the open keyword */
async function load() {
  const keyword = current.value
  if (!keyword) return
  if (mode.value === 'verses') await content.getListOfVerses(keyword.refs)
  else {
    keywordNotes.value = await keywords.getKeywordNotes(keyword._id)
    await countNotes()
  }
}

watch([current, mode], load)

async function create() {
  const name = newKeyword.value.trim()
  await keywords.createKeyword(name)
  newKeyword.value = ''
  openId.value = name
}

async function addVerses(keyword: string, verseIds: string[]) {
  await keywords.addKeywordToVerses(keyword, verseIds)
  await load()
}

async function remove(keyword: Keyword) {
  openId.value = null
  await keywords.deleteKeyword(keyword)
  await countNotes()
}
</script>

<style scoped>
.hint {
  color: var(--app-text-muted);
  font-size: 14px;
  margin-bottom: 4px;
}

.mode {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 16px;
  color: var(--app-text-muted);
}

.mode--on {
  color: rgb(var(--v-theme-secondary));
  font-weight: 600;
}

.keyword-list {
  list-style: none;
  padding: 0;
}

.keyword-list li + li {
  border-top: solid 1px var(--app-border-light);
}

.keyword-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 12px 8px;
  font-size: 16px;
  text-align: left;
  border-radius: var(--app-radius);
}

.keyword-row:hover {
  background: rgba(var(--v-theme-secondary), 0.06);
}

.keyword-row__arrow {
  color: var(--app-text-muted);
}

.count {
  min-width: 24px;
  padding: 0 8px;
  border-radius: 12px;
  background: rgba(var(--v-theme-secondary), 0.12);
  color: rgb(var(--v-theme-secondary));
  font-size: 12px;
  line-height: 20px;
  text-align: center;
}

.keyword__head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 12px -8px;
}

.keyword__title {
  font-size: 18px;
  font-weight: 600;
}

.keyword-verse + .keyword-verse {
  margin-top: 8px;
}
</style>
