<template>
  <!-- in a .verse-block: copies its text with the reference (book, chapter, verse) -->
  <v-btn
    :icon="copied ? 'mdi-check' : 'mdi-content-copy'"
    :color="copied ? 'primary' : undefined"
    variant="text"
    size="x-small"
    class="verse-copy"
    :aria-label="copied ? common.copied : common.copyVerse"
    :title="copied ? common.copied : common.copyVerse"
    @click.stop="copy"
  />
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { storeToRefs } from 'pinia'

import { useLanguageStore } from '@/stores/language'

const { common } = storeToRefs(useLanguageStore())

const copied = ref(false)

/** the text of the block it is in, as the user sees it: the verse, then its reference */
async function copy(event: MouseEvent) {
  const block = (event.currentTarget as HTMLElement).closest('.verse-block')
  if (!block) return
  const clone = block.cloneNode(true) as HTMLElement
  clone.querySelectorAll('.verse-copy').forEach((button) => button.remove())
  const text = (clone.textContent ?? '').replace(/\s+/g, ' ').trim()
  try {
    await navigator.clipboard.writeText(text)
    copied.value = true
    setTimeout(() => (copied.value = false), 2000)
  } catch {
    // the browser refused: nothing copied, the icon stays as it was
  }
}
</script>
