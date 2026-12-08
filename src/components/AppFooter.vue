<template>
  <v-bottom-navigation
    v-if="user.signed"
    :model-value="activeMenu"
    bg-color="primary"
    grow
    :height="low ? 40 : 56"
    class="app-footer"
  >
    <v-btn
      v-for="item of menu"
      :key="item.value"
      :value="item.value"
      :aria-label="title(item)"
      @click="open(item.value)"
    >
      <!-- «Новини»: how many are new -->
      <v-badge v-if="item.value === 'news' && news.unread" :content="news.unread" color="error" max="99">
        <v-icon>{{ item.icon }}</v-icon>
      </v-badge>
      <v-icon v-else>{{ item.icon }}</v-icon>
      <span v-if="!low">{{ title(item) }}</span>
    </v-btn>
  </v-bottom-navigation>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useDisplay } from 'vuetify'

import { footerMenu, minePages } from '@/configs'
import type { FooterMenuItem } from '@/configs/footerMenu'
import { useAppStore } from '@/stores/app'
import { useLanguageStore } from '@/stores/language'
import { useNewsStore } from '@/stores/news'
import { useUserStore } from '@/stores/user'
import type { Page } from '@/types'

const app = useAppStore()
const user = useUserStore()
const news = useNewsStore()
const { pages } = storeToRefs(useLanguageStore())

/** a phone on its side: icons only, to leave room for the page */
const { height } = useDisplay()
const low = computed(() => height.value < 500)

// pages without an icon (a topic, the dashboard, the keywords and the topics of «Моє») are opened from other places
const menu = footerMenu.filter((item) => item.icon && item.value === item.menu)

const activeMenu = computed(() => footerMenu.find((item) => item.value === app.page)?.menu ?? 'bible')

const title = (item: FooterMenuItem) =>
  (pages.value as Record<string, string>)[item.label ?? item.value] ?? ''

/** «Моє»: the one of its pages seen last */
function open(value: Page) {
  const last = localStorage.getItem('mine-page') as Page | null
  app.setPage(value === 'notes' && last && minePages.includes(last) ? last : value)
}
</script>

<style scoped>
/* five buttons fit a phone of 320px: no minimum width of 80px each, or the page gets wider than the screen */
.app-footer :deep(.v-bottom-navigation__content > .v-btn) {
  min-width: 0;
  padding: 0 4px;
}
</style>
