<template>
  <AppDialog v-model="open" :title="text.formTitle" icon="mdi-hands-pray" max-width="520">
    <p v-if="missing" class="mb-0">{{ text.notFound }}</p>

    <template v-else-if="marathon">
      <p class="marathon-title">{{ marathon.title }}</p>
      <p v-if="marathon.note" class="hint">{{ marathon.note }}</p>

      <v-alert v-if="sent" type="success" variant="tonal" class="mb-2">{{ text.formSent }}</v-alert>
      <template v-else>
        <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mb-4">
          {{ error }}
        </v-alert>
        <v-text-field v-model="name" :label="text.name" autocomplete="name" density="compact" class="mb-2" />
        <v-text-field
          v-model="phone"
          :label="text.phone"
          type="tel"
          autocomplete="tel"
          placeholder="067 123 45 67"
          density="compact"
          class="mb-2"
        />
        <p class="label">{{ text.formHours }}</p>
        <div class="d-flex flex-wrap ga-2">
          <v-select v-model="first" :items="hourItems" :label="text.from" density="compact" class="field" />
          <v-select
            v-model="last"
            :items="hourItems.filter((item) => item.value >= first)"
            :label="text.to"
            density="compact"
            class="field"
          />
        </div>
        <!-- people do not see it: a robot fills it -->
        <input v-model="website" class="trap" tabindex="-1" autocomplete="off" aria-hidden="true" />
      </template>
    </template>

    <v-progress-linear v-else indeterminate color="secondary" />

    <template #actions>
      <DialogButtons
        v-if="marathon && !sent"
        :confirm-text="text.formSend"
        :disabled="busy || name.trim().length < 2 || !phone.trim()"
        @cancel="open = false"
        @confirm="send"
      />
      <v-btn v-else variant="text" class="text-none" @click="open = false">{{ common.close }}</v-btn>
    </template>
  </AppDialog>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { storeToRefs } from 'pinia'

import AppDialog from '@/components/AppDialog.vue'
import DialogButtons from '@/components/DialogButtons.vue'
import { useLanguageStore } from '@/stores/language'
import { useMarathonsStore, type OpenMarathon } from '@/stores/marathons'
import { WorkerError } from '@/stores/worker'

/**
 * The open form of a marathon of prayer: the link "…?marathon=<id>" opens it over the app, for anyone,
 * signed in or not; a name, a phone and the hours
 */
const marathons = useMarathonsStore()
const { marathon: text, common, publish } = storeToRefs(useLanguageStore())

const id = new URLSearchParams(location.search).get('marathon')
const open = ref(false)
const marathon = shallowRef<OpenMarathon | null>(null)
const missing = ref(false)
const name = ref('')
const phone = ref('')
const website = ref('')
const first = ref(0)
const last = ref(0)
const busy = ref(false)
const error = ref('')
const sent = ref(false)

const hourItems = computed(() => marathon.value?.labels.map((title, value) => ({ title, value })) ?? [])

onMounted(async () => {
  if (!id) return
  open.value = true
  try {
    marathon.value = await marathons.openMarathon(id)
  } catch {
    missing.value = true
  }
})

// closed: the address is the app's again
watch(open, (value) => {
  if (value || !id) return
  const url = new URL(location.href)
  url.searchParams.delete('marathon')
  history.replaceState(history.state, '', url)
})

async function send() {
  busy.value = true
  error.value = ''
  try {
    await marathons.signUpOpen(id!, {
      name: name.value.trim(),
      phone: phone.value.trim(),
      first: first.value,
      last: last.value,
      website: website.value
    })
    sent.value = true
  } catch (cause) {
    const reason = cause instanceof WorkerError ? cause.message : ''
    error.value =
      reason === 'bad-request'
        ? text.value.badPhone
        : reason === 'unreachable'
          ? publish.value.unreachable
          : text.value.notFound
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.marathon-title {
  font-size: 18px;
  font-weight: 600;
  margin: 0 0 4px;
}

.hint,
.label {
  color: var(--app-text-muted);
  font-size: 14px;
}

.label {
  margin: 0 0 8px;
}

.field {
  flex: 1 1 160px;
}

/* the field for the robots: out of sight */
.trap {
  position: absolute;
  left: -10000px;
  width: 1px;
  height: 1px;
  opacity: 0;
}
</style>
