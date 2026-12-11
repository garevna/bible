<template>
  <!-- the translation read now: the flag of its language and its short name; a click lists them by language -->
  <v-menu :location="tab ? 'bottom center' : 'bottom end'">
    <template #activator="{ props: menu }">
      <v-btn
        v-bind="menu"
        :variant="tab ? 'text' : 'tonal'"
        :color="tab ? 'white' : 'buttons'"
        :height="tab ? 40 : undefined"
        class="text-none translation-picker"
        :class="{ 'translation-picker--tab': tab }"
        :aria-label="`${header.translationMenu}: ${current?.text[user.lang] ?? ''}`"
        :title="current?.text[user.lang]"
      >
        <img v-if="flagOf(current?.lang)" :src="flagOf(current?.lang)" alt="" class="flag mr-2" />
        {{ current?.short }}
        <v-icon icon="mdi-chevron-down" end />
      </v-btn>
    </template>

    <v-list density="compact" bg-color="homefone" class="translation-list" max-width="360">
      <template v-for="group of groups" :key="group.lang">
        <v-list-subheader class="d-flex align-center">
          <img :src="group.icon" alt="" class="flag mr-2" />{{ group.title }}
        </v-list-subheader>
        <v-list-item
          v-for="item of group.items"
          :key="item.value"
          :active="item.value === user.translation"
          :title="item.text[user.lang]"
          @click="content.switchTranslation(item.value)"
        >
          <!-- free to use, or a warning: permission is needed -->
          <template #prepend>
            <v-tooltip
              :text="
                item.rights ? item.rights[user.lang] : (item.notice?.[user.lang] ?? header.translationFree)
              "
              location="start"
              max-width="400"
            >
              <template #activator="{ props: tooltip }">
                <v-icon
                  v-bind="tooltip"
                  :icon="item.rights ? 'mdi-file-document-alert-outline' : 'mdi-file-document-check-outline'"
                  :color="item.rights ? 'warning' : 'primary'"
                  :class="item.rights ? 'translation-rights--warning' : 'translation-rights--free'"
                />
              </template>
            </v-tooltip>
          </template>
        </v-list-item>
      </template>
    </v-list>
  </v-menu>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'

import { useTranslations } from '@/composables/useTranslations'
import { langMenuItems } from '@/configs'
import { useContentStore } from '@/stores/content'
import { useLanguageStore } from '@/stores/language'
import { useUserStore } from '@/stores/user'
import type { Lang } from '@/types'

/**
 * The translation of the Bible: in the green tab of the page of the Bible (tab), and in the search
 */
defineProps<{ tab?: boolean }>()

const content = useContentStore()
const user = useUserStore()
const { header } = storeToRefs(useLanguageStore())
/** the translations the user may read */
const { translations } = useTranslations()

const current = computed(() => translations.value.find((item) => item.value === user.translation))

const flagOf = (lang?: Lang) => langMenuItems.find((item) => item.value === lang)?.icon

/** the translations by the language of their text, in the order of the languages of the app */
const groups = computed(() =>
  langMenuItems
    .map((lang) => ({
      lang: lang.value,
      icon: lang.icon,
      title: lang.text[user.lang].charAt(0).toUpperCase() + lang.text[user.lang].slice(1),
      items: translations.value.filter((item) => item.lang === lang.value)
    }))
    .filter((group) => group.items.length)
)
</script>

<style scoped>
/* the full name of the translation, on two lines if it is long */
.translation-list :deep(.v-list-item-title) {
  white-space: normal;
}

.translation-list :deep(.v-list-item__spacer) {
  width: 12px !important;
}

.translation-picker--tab {
  font-size: 16px;
  font-weight: 700;
  letter-spacing: normal;
}

.flag {
  width: 24px;
  height: 16px;
  object-fit: cover;
  border-radius: 4px;
}
</style>
