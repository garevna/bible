<template>
  <div class="page mx-auto" style="max-width: 720px">
    <!-- the days with news, the last first -->
    <v-slide-group
      v-if="news.days.length"
      :model-value="news.day"
      mandatory
      show-arrows
      class="news-days mb-4"
      @update:model-value="(day: string | null) => day && news.open(day)"
    >
      <v-slide-group-item
        v-for="item of news.days"
        :key="item.day"
        v-slot="{ isSelected, toggle }"
        :value="item.day"
      >
        <v-chip
          :color="isSelected ? 'primary' : undefined"
          :variant="isSelected ? 'flat' : 'tonal'"
          size="large"
          class="ma-1"
          @click="toggle"
        >
          {{ dayName(item.day) }}
          <span class="news-days__count">{{ item.count }}</span>
        </v-chip>
      </v-slide-group-item>
    </v-slide-group>

    <!-- the home groups: find one, the request waits, the request accepted -->
    <GroupCard />

    <p v-if="news.offline" class="news-note">{{ text.offline }}</p>
    <p v-if="!news.days.length && !news.loading" class="news-note">{{ text.empty }}</p>

    <NewsCard
      v-for="item of news.items"
      :key="item.id"
      :item="item"
      :removable="worker.rights.publish"
      @remove="news.remove"
    />

    <!-- the older people: big buttons to the day before and after -->
    <div v-if="news.days.length > 1" class="d-flex ga-4 mt-2 mb-4">
      <v-btn
        v-if="older"
        variant="tonal"
        size="large"
        class="text-none"
        prepend-icon="mdi-chevron-left"
        @click="news.open(older)"
      >
        {{ text.previousDay }}
      </v-btn>
      <v-spacer />
      <v-btn
        v-if="newer"
        variant="tonal"
        size="large"
        class="text-none"
        append-icon="mdi-chevron-right"
        @click="news.open(newer)"
      >
        {{ text.nextDay }}
      </v-btn>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { storeToRefs } from 'pinia'

import GroupCard from '@/components/news/GroupCard.vue'
import NewsCard from '@/components/news/NewsCard.vue'
import { useLanguageStore } from '@/stores/language'
import { useNewsStore } from '@/stores/news'
import { useUserStore } from '@/stores/user'
import { useWorkerStore } from '@/stores/worker'
import { formatDay, localeOf, toISODateString } from '@/utils/dates'

const news = useNewsStore()
const user = useUserStore()
const worker = useWorkerStore()
const { news: text } = storeToRefs(useLanguageStore())

const index = computed(() => news.days.findIndex((item) => item.day === news.day))
/** the days are the last first: the one before is further in the list */
const older = computed(() => news.days[index.value + 1]?.day ?? null)
const newer = computed(() => (index.value > 0 ? news.days[index.value - 1]!.day : null))

/** «Сьогодні», «Вчора», or the weekday and the date */
function dayName(day: string) {
  const today = new Date()
  if (day === toISODateString(today)) return text.value.today
  today.setDate(today.getDate() - 1)
  if (day === toISODateString(today)) return text.value.yesterday
  return formatDay(day, localeOf(user.lang))
}

// the last day is seen: its news are not new any more
watch(
  () => news.onLastDay && news.items.length > 0,
  (seen) => seen && news.markRead(),
  { immediate: true }
)

// opened again: the news may have come meanwhile
onMounted(() => user.signed && news.load())
</script>

<style scoped>
.news-days__count {
  margin-left: 8px;
  opacity: 0.7;
  font-size: 13px;
}

.news-note {
  color: var(--app-text-muted);
  padding: 8px 0;
}
</style>
