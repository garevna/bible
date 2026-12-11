<template>
  <v-app-bar flat color="primary" class="bottom-border" :density="low ? 'compact' : 'default'">
    <div class="d-flex align-center ml-4">
      <img :src="logo" alt="" class="logo mr-3" :width="low ? 32 : 40" :height="low ? 38 : 48" />

      <span v-if="!short" class="font-weight-bold">{{ header.chirchTitle }}</span>
      <v-tooltip v-else :text="header.chirchTitle">
        <template #activator="{ props }">
          <span v-bind="props">{{ header.chirchTitleShort }}</span>
        </template>
      </v-tooltip>
    </div>

    <v-spacer />

    <v-tooltip v-if="!user.signed" :text="pages.search">
      <template #activator="{ props }">
        <v-btn
          v-bind="props"
          icon="$search"
          :aria-label="pages.search"
          size="small"
          @click="app.setPage(app.page === 'search' ? 'bible' : 'search')"
        />
      </template>
    </v-tooltip>

    <User />

    <!-- not while the session is being restored: the button would flash for a moment before the avatar -->
    <template v-if="!user.signed && !user.restoring">
      <v-tooltip :text="header.signIn">
        <template #activator="{ props }">
          <v-btn
            v-bind="props"
            icon="$signIn"
            size="small"
            :aria-label="header.signIn"
            @click="signIn = true"
          />
        </template>
      </v-tooltip>

      <!-- <v-tooltip :text="header.signUp">
        <template #activator="{ props }">
          <v-btn
            v-bind="props"
            icon="$signUp"
            size="small"
            :aria-label="header.signUp"
            @click="signUp = true"
          />
        </template>
      </v-tooltip> -->
    </template>

    <v-menu>
      <template #activator="{ props: menu }">
        <v-tooltip :text="common.langMenuTooltip">
          <template #activator="{ props: tooltip }">
            <v-btn
              v-bind="{ ...menu, ...tooltip }"
              icon
              size="default"
              class="ml-2 mr-2"
              :aria-label="common.langMenuTooltip"
            >
              <img :src="langIcon" alt="lang" width="28" height="24" style="border-radius: 50%" />
            </v-btn>
          </template>
        </v-tooltip>
      </template>

      <v-list density="compact" bg-color="homefone">
        <v-list-item
          v-for="item of langMenuItems"
          :key="item.value"
          :active="item.value === user.lang"
          @click="user.updateUserLang(item.value)"
        >
          <template #prepend>
            <img :src="item.icon" alt="" width="28" class="mr-3" />
          </template>
          <v-list-item-title>{{ item.text[user.lang] }}</v-list-item-title>
        </v-list-item>
      </v-list>
    </v-menu>

    <v-progress-linear :active="app.progress" indeterminate absolute location="bottom" color="warning" />

    <!-- the page of the Bible: the tab is the translation read, and chooses another -->
    <div v-if="onBible" class="view-title view-title--picker bg-primary" :class="{ 'view-title--low': low }">
      <TranslationPicker tab />
    </div>
    <h4 v-else class="view-title bg-primary" :class="{ 'view-title--low': low }">
      <!-- the icon of the page: the same as the button that opens it -->
      <v-icon v-if="icon" :icon="icon" size="small" class="view-title__icon" />
      {{ title }}
    </h4>
  </v-app-bar>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useDisplay } from 'vuetify'

import langFallbackIcon from '@/assets/lang.svg'
import logo from '@/assets/logo.png'
import TranslationPicker from '@/components/bible/TranslationPicker.vue'
import User from '@/components/user/User.vue'
// import ButtonTooltip from '@/components/ButtonTooltip.vue'
import { footerMenu, langMenuItems } from '@/configs'
import { useAppStore } from '@/stores/app'
import { useLanguageStore } from '@/stores/language'
import { useUserStore } from '@/stores/user'
import type { Page } from '@/types'

const signIn = defineModel<boolean>('signIn', { default: false })
// const signUp = defineModel<boolean>('signUp', { default: false })

const app = useAppStore()
const user = useUserStore()
const { common, header, pages } = storeToRefs(useLanguageStore())

const { height } = useDisplay()
/** a phone on its side: the header is lower, to leave room for the page */
const low = computed(() => height.value < 500)

const short = computed(() => app.viewportWidth < 600)

/** the Bible read: the footer says the page, the tab says the translation */
const onBible = computed(() => !app.page || app.page === 'bible')

const title = computed(() => {
  const page = (app.page ?? 'bible') as keyof typeof pages.value
  return pages.value[page] ?? ''
})

/** the icon of a page of the footer, or of a button of the header */
const PAGE_ICONS: Partial<Record<Page, string>> = {
  topic: '$topics',
  admin: 'mdi-shield-account-outline',
  messages: 'mdi-message-arrow-right',
  calendar: 'mdi-calendar-month-outline',
  posts: 'mdi-bullhorn-outline'
}
const icon = computed(() => {
  const page = (app.page ?? 'bible') as Page
  return PAGE_ICONS[page] ?? footerMenu.find((item) => item.value === page)?.icon ?? ''
})

const langIcon = computed(
  () => langMenuItems.find((item) => item.value === user.lang)?.icon ?? langFallbackIcon
)
</script>

<style scoped>
.logo {
  object-fit: contain;
}

.view-title {
  position: fixed;
  z-index: 45;
  left: 50%;
  transform: translate(-50%, 0);
  top: 40px;
  border-radius: var(--app-radius);
  max-width: 360px;
  min-width: 160px;
  padding: 16px 16px 8px;
  text-align: center;
}

/* narrow screens: the header is full of buttons, so the title hangs below it */
@media (max-width: 700px) {
  .view-title {
    top: 64px;
    min-width: 120px;
    padding: 4px 16px 6px;
    border-radius: 0 0 8px 8px;
    font-size: 14px;
  }
}

/* the lower header of a phone on its side (48px instead of 64px) */
.view-title.view-title--low {
  top: 48px;
  padding: 2px 16px 4px;
  border-radius: 0 0 8px 8px;
  font-size: 14px;
}

/* the tab of the translation: the button fills it, 40px high to be pressed easily */
.view-title.view-title--picker {
  padding: 8px 8px 0;
}

@media (max-width: 700px) {
  .view-title.view-title--picker {
    padding: 0 8px;
  }
}

.view-title.view-title--picker.view-title--low {
  padding: 0 8px;
}

.view-title__icon {
  margin: -2px 4px 0 0;
}

.bottom-border {
  border-bottom: solid 1px var(--app-surface) !important;
}

/* the buttons of the panel: big enough to see and to press */
.bottom-border :deep(.v-btn--icon .v-icon) {
  font-size: 26px;
}
</style>
