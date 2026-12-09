<template>
  <!-- the home groups in «Новини»: find one, the request waits, the request accepted -->
  <v-card v-if="state" variant="tonal" color="secondary" rounded="lg" class="group-card mb-4">
    <div class="group-card__body">
      <v-icon :icon="icons[state]" size="28" class="group-card__icon" />
      <div class="group-card__text">
        <p v-if="state === 'find'" class="group-card__title">{{ text.cardFindTitle }}</p>
        <p>{{ words[state] }}</p>
      </div>
    </div>
    <div v-if="state !== 'waiting'" class="group-card__buttons">
      <v-btn variant="text" class="text-none" @click="later">{{ text.cardLater }}</v-btn>
      <v-btn color="secondary" variant="flat" class="text-none" @click="openGroup">
        {{ state === 'find' ? text.cardFindButton : text.cardOpen }}
      </v-btn>
    </div>
  </v-card>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'

import { useLanguageStore } from '@/stores/language'
import { useWorkerStore } from '@/stores/worker'

/**
 * The home groups for the signed in: an invitation to find one (put off for a month by «Не зараз»),
 * the request waiting for the leader, and once the request is accepted, the news of it.
 */
const ASKED_KEY = 'group-asked'
const LATER_KEY = 'group-hint-later'
const MONTH = 30 * 24 * 60 * 60 * 1000

const worker = useWorkerStore()
const { groups: text } = storeToRefs(useLanguageStore())

const asked = ref(localStorage.getItem(ASKED_KEY))
const laterAt = ref(Number(localStorage.getItem(LATER_KEY)) || 0)

// the group asked for is remembered: when the user is in it, the app tells them
watch(
  () => worker.groupRequest?.groupId,
  (groupId) => {
    if (!groupId) return
    asked.value = groupId
    localStorage.setItem(ASKED_KEY, groupId)
  },
  { immediate: true }
)

const state = computed<'find' | 'waiting' | 'joined' | null>(() => {
  if (!worker.known) return null
  if (worker.homeGroupId) return asked.value === worker.homeGroupId ? 'joined' : null
  if (worker.groupRequest) return 'waiting'
  return Date.now() - laterAt.value > MONTH ? 'find' : null
})

const icons = { find: 'mdi-home-heart', waiting: 'mdi-timer-sand', joined: 'mdi-home-account' }
const words = computed(() => ({
  find: text.value.cardFind,
  waiting: text.value.cardWaiting,
  joined: text.value.cardJoined
}))

function later() {
  if (state.value === 'joined') return forgetAsked()
  laterAt.value = Date.now()
  localStorage.setItem(LATER_KEY, String(laterAt.value))
}

function forgetAsked() {
  asked.value = null
  localStorage.removeItem(ASKED_KEY)
}

function openGroup() {
  if (state.value === 'joined') forgetAsked()
  worker.homeGroupOpen = true
}
</script>

<style scoped>
.group-card {
  padding: 16px;
}

.group-card__body {
  display: flex;
  gap: 12px;
  align-items: flex-start;
}

.group-card__icon {
  flex: none;
}

.group-card__text {
  font-size: 16px;
  line-height: 1.4;
  color: var(--app-text);
}

.group-card__title {
  font-weight: 600;
  margin-bottom: 4px;
}

.group-card__buttons {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 12px;
}
</style>
