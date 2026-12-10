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
      <!-- «Моє», «Служіння»: their pages pop up above them (one page alone opens at once) -->
      <v-speed-dial
        v-if="item.label && (dials[item.label]?.length ?? 0) > 1"
        :model-value="opened === item.label"
        location="top center"
        transition="slide-y-reverse-transition"
        content-class="footer-dial"
        @update:model-value="(value: boolean) => (opened = value ? item.label! : null)"
      >
        <template #activator="{ props: activator }">
          <v-btn v-bind="activator" :value="item.value" :aria-label="title(item)">
            <v-icon v-if="opened === item.label">mdi-close</v-icon>
            <v-badge v-else-if="countOf(item.label)" :content="countOf(item.label)" color="error" max="99">
              <v-icon>{{ item.icon }}</v-icon>
            </v-badge>
            <v-icon v-else>{{ item.icon }}</v-icon>
            <span v-if="!low">{{ title(item) }}</span>
          </v-btn>
        </template>

        <v-btn
          v-for="page of dials[item.label]"
          :key="page"
          rounded="pill"
          size="large"
          elevation="4"
          :prepend-icon="pageIcons[page]"
          :class="['dial-button', 'text-none', { 'dial-button--open': isOpen(page) }]"
          @click="app.setPage(page)"
        >
          {{ pageTitle(page) }}
          <template v-if="counts[page]" #append>
            <v-badge :content="counts[page]" color="error" inline max="99" />
          </template>
        </v-btn>
      </v-speed-dial>

      <v-btn v-else :value="item.value" :aria-label="title(item)" @click="app.setPage(firstOf(item))">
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

import { footerMenu, minePages, servicePages } from '@/configs'
import type { FooterMenuItem } from '@/configs/footerMenu'
import { useAppStore } from '@/stores/app'
import { useLanguageStore } from '@/stores/language'
import { useNewsStore } from '@/stores/news'
import { usePostsStore } from '@/stores/posts'
import { useUserStore } from '@/stores/user'
import { useWorkerStore } from '@/stores/worker'
import type { Page } from '@/types'

const app = useAppStore()
const user = useUserStore()
const news = useNewsStore()
const posts = usePostsStore()
const worker = useWorkerStore()
const { pages } = storeToRefs(useLanguageStore())

/** a phone on its side: icons only, to leave room for the page */
const { height } = useDisplay()
const low = computed(() => height.value < 500)

/** «Служіння»: the pages of the servants the user may open */
const service = computed(() =>
  servicePages.filter((page) =>
    page === 'calendar' ? worker.calendar : page === 'admin' ? worker.hasDashboard : worker.canReceive
  )
)

/** the buttons whose pages pop up above them */
const dials = computed<Record<string, Page[]>>(() => ({ mine: minePages, service: service.value }))

// pages without an icon (a topic, the pages of «Моє» and «Служіння») are opened from the pop-ups;
// «Служіння» is there for the servants only
const menu = computed(() =>
  footerMenu.filter(
    (item) => item.icon && item.value === item.menu && (!item.servants || service.value.length > 0)
  )
)

const activeMenu = computed(() => footerMenu.find((item) => item.value === app.page)?.menu ?? 'bible')

const pageTitle = (key: string) => (pages.value as Record<string, string>)[key] ?? ''
const title = (item: FooterMenuItem) => pageTitle(item.label ?? item.value)

/** the page a button opens: the only page of its pop-up, or its own */
const firstOf = (item: FooterMenuItem) => (item.label && dials.value[item.label]?.[0]) || item.value

/** the pop-up open now: «mine», «service», or none */
const opened = ref<string | null>(null)

const pageIcons: Record<string, string> = {
  notes: '$notes',
  keywords: '$keywords',
  topics: '$topics',
  calendar: 'mdi-calendar-month-outline',
  messages: 'mdi-message-arrow-right',
  posts: 'mdi-bullhorn-outline',
  admin: 'mdi-shield-account-outline'
}

/** what waits for the user on a page of «Служіння»: the unread messages, the posts */
const counts = computed<Record<string, number>>(() => ({
  messages: worker.canReceive ? worker.unread : 0,
  posts: worker.canReceive ? posts.waiting : 0
}))
/** on the button: all that waits on its pages */
const countOf = (label: string) =>
  (dials.value[label] ?? []).reduce((sum, page) => sum + (counts.value[page] ?? 0), 0)

/** the page open now (a topic belongs to the topics): its button is lit */
const isOpen = (page: string) => app.page === page || (page === 'topics' && app.page === 'topic')
</script>

<style>
/* the pop-ups are teleported out of the footer: only their buttons are seen, no panel behind them */
.footer-dial {
  background: transparent !important;
  box-shadow: none !important;
  align-items: center;
  gap: 8px;
}

/* the page open now */
.footer-dial .dial-button--open {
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

/* the pages of a pop-up: one above the other, of one width, easy to hit */
.dial-button {
  min-width: 220px;
  justify-content: flex-start;
}
</style>
