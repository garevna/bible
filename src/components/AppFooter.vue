<template>
  <v-bottom-navigation
    v-if="user.signed"
    :model-value="activeMenu"
    bg-color="primary"
    grow
    :height="low ? 40 : 56"
    class="app-footer"
  >
    <template v-for="item of menu" :key="item.value">
      <!-- «Моє»: its three pages pop up above it -->
      <v-speed-dial
        v-if="item.label === 'mine'"
        v-model="mineOpen"
        location="top center"
        transition="slide-y-reverse-transition"
        content-class="mine-dial"
      >
        <template #activator="{ props: activator }">
          <v-btn v-bind="activator" :value="item.value" :aria-label="title(item)">
            <v-icon>{{ mineOpen ? 'mdi-close' : item.icon }}</v-icon>
            <span v-if="!low">{{ title(item) }}</span>
          </v-btn>
        </template>

        <v-btn
          v-for="page of minePages"
          :key="page"
          rounded="pill"
          size="large"
          elevation="4"
          :prepend-icon="mineIcons[page]"
          :class="['mine-button', 'text-none', { 'mine-button--open': isOpen(page) }]"
          @click="app.setPage(page)"
        >
          {{ pageTitle(page) }}
        </v-btn>
      </v-speed-dial>

      <v-btn v-else :value="item.value" :aria-label="title(item)" @click="app.setPage(item.value)">
        <!-- «Новини»: how many are new -->
        <v-badge v-if="item.value === 'news' && news.unread" :content="news.unread" color="error" max="99">
          <v-icon>{{ item.icon }}</v-icon>
        </v-badge>
        <v-icon v-else>{{ item.icon }}</v-icon>
        <span v-if="!low">{{ title(item) }}</span>
      </v-btn>
    </template>
  </v-bottom-navigation>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useDisplay } from 'vuetify'

import { footerMenu, minePages } from '@/configs'
import type { FooterMenuItem } from '@/configs/footerMenu'
import { useAppStore } from '@/stores/app'
import { useLanguageStore } from '@/stores/language'
import { useNewsStore } from '@/stores/news'
import { useUserStore } from '@/stores/user'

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

const pageTitle = (key: string) => (pages.value as Record<string, string>)[key] ?? ''
const title = (item: FooterMenuItem) => pageTitle(item.label ?? item.value)

/** the pages of «Моє» are shown above it */
const mineOpen = ref(false)
const mineIcons: Record<string, string> = { notes: '$notes', keywords: '$keywords', topics: '$topics' }
/** the page of «Моє» open now (a topic belongs to the topics): its button is lit */
const isOpen = (page: string) => app.page === page || (page === 'topics' && app.page === 'topic')
</script>

<style>
/* the menu of «Моє» is teleported out of the footer: only its buttons are seen, no panel behind them */
.mine-dial {
  background: transparent !important;
  box-shadow: none !important;
  align-items: center;
  gap: 8px;
}

/* the page open now */
.mine-dial .mine-button--open {
  background: rgb(var(--v-theme-primary)) !important;
  color: rgb(var(--v-theme-on-primary)) !important;
}
</style>

<style scoped>
/* five buttons fit a phone of 320px: no minimum width of 80px each, or the page gets wider than the screen */
.app-footer :deep(.v-bottom-navigation__content > .v-btn) {
  min-width: 0;
  padding: 0 4px;
}

/* the pages of «Моє»: one above the other, of one width, easy to hit */
.mine-button {
  min-width: 200px;
  justify-content: flex-start;
}
</style>
