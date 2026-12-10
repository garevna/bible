<template>
  <!-- where the picture comes from: a file, a picture copied and pasted, or one dragged in -->
  <AppDialog v-model="open" :title="common.imageTitle" icon="mdi-image-plus" max-width="480">
    <div
      class="drop"
      :class="{ 'drop--over': over }"
      @dragover.prevent="over = true"
      @dragleave="over = false"
      @drop.prevent="dropped"
    >
      <v-icon icon="mdi-image-outline" size="40" color="secondary" />
      <p class="drop__hint">{{ common.imageHint }}</p>
      <div class="d-flex flex-wrap justify-center ga-2">
        <v-btn
          variant="flat"
          color="primary"
          class="text-none"
          prepend-icon="mdi-folder-image"
          @click="fromFile"
        >
          {{ common.imageFile }}
        </v-btn>
        <v-btn
          v-if="canRead"
          variant="tonal"
          color="buttons"
          class="text-none"
          prepend-icon="mdi-content-paste"
          @click="fromClipboard"
        >
          {{ common.imagePaste }}
        </v-btn>
      </div>
      <p v-if="note" class="drop__note">{{ note }}</p>
    </div>
  </AppDialog>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'

import AppDialog from '@/components/AppDialog.vue'
import { useLanguageStore } from '@/stores/language'
import { clipboardImage, imageOf, imageRequest, pickImageFile } from '@/utils/image'

const { common } = storeToRefs(useLanguageStore())

/** the browser reads the clipboard by a button (not every one does: Ctrl+V works everywhere) */
const canRead = typeof navigator !== 'undefined' && typeof navigator.clipboard?.read === 'function'

const over = ref(false)
const note = ref('')

/** open while a picture is asked; closed by the cross: nothing chosen */
const open = computed({
  get: () => imageRequest.value !== null,
  set: (value) => !value && imageRequest.value?.(null)
})
watch(open, () => {
  over.value = false
  note.value = ''
})

const give = (file: File | null) => file && imageRequest.value?.(file)

async function fromFile() {
  give(await pickImageFile())
}

async function fromClipboard() {
  note.value = ''
  try {
    const file = await clipboardImage()
    if (file) give(file)
    else note.value = common.value.imageNone
  } catch {
    // refused by the browser or by the user: the keys still paste
    note.value = common.value.imageDenied
  }
}

function dropped(event: DragEvent) {
  over.value = false
  const file = imageOf(event.dataTransfer?.files)
  if (file) give(file)
  else note.value = common.value.imageNone
}

/** Ctrl+V (or «Вставити» of the phone) while the window is open */
function pasted(event: ClipboardEvent) {
  if (!open.value) return
  const file = imageOf(event.clipboardData?.files)
  if (!file) return
  event.preventDefault()
  give(file)
}
window.addEventListener('paste', pasted)
onBeforeUnmount(() => window.removeEventListener('paste', pasted))
</script>

<style scoped>
.drop {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 24px 16px;
  border: dashed 2px var(--app-border);
  border-radius: var(--app-radius);
  text-align: center;
}

.drop--over {
  border-color: rgb(var(--v-theme-secondary));
  background: rgba(var(--v-theme-secondary), 0.06);
}

.drop__hint {
  color: var(--app-text-muted);
  font-size: 14px;
}

.drop__note {
  color: rgb(var(--v-theme-warning));
  font-size: 14px;
}
</style>
