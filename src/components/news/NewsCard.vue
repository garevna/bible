<template>
  <!-- a post of the channel as it was published: its picture, title, texts and verses -->
  <article class="news-card">
    <StoredImage v-if="item.post.image" :src="item.post.image" class="news-card__image" />

    <h3 v-if="item.post.title" class="news-card__title">{{ item.post.title }}</h3>

    <template v-for="(part, index) of item.post.items" :key="index">
      <VerseQuote v-if="part.kind === 'verse'" :verse="part" />
      <template v-else>
        <p class="news-card__text">{{ part.text }}</p>
        <VerseQuote v-for="(quoted, line) of part.verses" :key="line" :verse="quoted" />
      </template>
    </template>

    <footer class="news-card__footer d-flex align-center ga-2">
      <span>{{ time }} · {{ format(text.author, { name: item.authorName }) }}</span>
      <v-spacer />
      <ConfirmButton v-if="removable" icon="$delete" :text="text.remove" @confirm="emit('remove', item)" />
    </footer>
  </article>
</template>

<script setup lang="ts">
import { computed, defineComponent, h } from 'vue'
import { storeToRefs } from 'pinia'

import ConfirmButton from '@/components/ConfirmButton.vue'
import StoredImage from '@/components/posts/StoredImage.vue'
import { useContentStore } from '@/stores/content'
import { useLanguageStore } from '@/stores/language'
import type { NewsItem } from '@/stores/news'
import { useUserStore } from '@/stores/user'
import { localeOf } from '@/utils/dates'
import { format } from '@/utils/format'
import type { VersePost } from '@/utils/topicPost'

const props = defineProps<{ item: NewsItem; removable?: boolean }>()
const emit = defineEmits<{ remove: [item: NewsItem] }>()

const user = useUserStore()
const content = useContentStore()
const { news: text } = storeToRefs(useLanguageStore())

const time = computed(() =>
  new Intl.DateTimeFormat(localeOf(user.lang), {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).format(new Date(props.item.publishedAt))
)

/** a verse: its reference opens it in the Bible (when the post knows which verse it is) */
const VerseQuote = defineComponent({
  props: { verse: { type: Object as () => VersePost, required: true } },
  setup(quote) {
    return () =>
      h('blockquote', { class: 'news-card__verse' }, [
        `${quote.verse.text} `,
        quote.verse.id
          ? h(
              'button',
              {
                type: 'button',
                class: 'news-card__ref',
                title: text.value.openVerse,
                onClick: () => content.gotoVerse(quote.verse.id!)
              },
              `(${quote.verse.ref})`
            )
          : h('small', { class: 'news-card__ref' }, `(${quote.verse.ref})`)
      ])
  }
})
</script>

<style scoped>
.news-card {
  border: solid 1px var(--app-border);
  border-radius: var(--app-radius);
  background: var(--app-surface);
  padding: 16px;
  margin-bottom: 16px;
  /* the older people of the church read it: a size easy to read */
  font-size: 17px;
  line-height: 1.5;
}

.news-card__image {
  margin: 0 auto 12px;
  max-height: 420px;
}

.news-card__title {
  font-size: 20px;
  margin-bottom: 8px;
}

.news-card__text {
  white-space: pre-wrap;
  margin: 8px 0;
}

.news-card :deep(.news-card__verse) {
  border-left: solid 4px rgb(var(--v-theme-secondary));
  background: rgb(var(--v-theme-secondary) / 8%);
  border-radius: 4px;
  padding: 8px 12px;
  margin: 8px 0;
}

.news-card :deep(.news-card__ref) {
  color: rgb(var(--v-theme-secondary));
  font-weight: 600;
  font-size: 15px;
}

.news-card :deep(button.news-card__ref) {
  text-decoration: underline;
}

.news-card__footer {
  margin-top: 12px;
  color: var(--app-text-muted);
  font-size: 14px;
}
</style>
