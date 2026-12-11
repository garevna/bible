<template>
  <AppDialog
    v-model="open"
    :title="marathon ? text.editMarathon : text.addMarathon"
    icon="mdi-hands-pray"
    max-width="600"
  >
    <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mb-4">{{ error }}</v-alert>
    <p class="hint mb-4">{{ text.hint }}</p>

    <v-text-field v-model="draft.title" :label="text.title" density="compact" class="mb-2" />
    <div class="d-flex flex-wrap ga-2">
      <DateField
        :model-value="draft.day"
        :label="text.day"
        density="compact"
        class="field"
        @update:model-value="(value: string | null) => (draft.day = value ?? '')"
      />
      <v-select
        v-model="draft.start"
        :items="startItems"
        :label="text.start"
        density="compact"
        class="field"
      />
      <v-text-field
        v-model.number="draft.hours"
        :label="text.hours"
        type="number"
        min="1"
        max="72"
        density="compact"
        class="field"
      />
      <v-text-field
        v-model.number="draft.helpers"
        :label="text.helpers"
        type="number"
        min="0"
        max="5"
        density="compact"
        class="field"
      />
    </div>
    <v-autocomplete
      v-model="draft.responsibleUid"
      :items="schedule.people"
      item-title="name"
      item-value="uid"
      :label="text.responsible"
      density="compact"
      class="mb-2"
    />
    <v-textarea v-model="draft.note" :label="text.note" rows="2" auto-grow density="compact" />

    <template #actions>
      <ConfirmButton
        v-if="marathon"
        icon="$delete"
        :text="text.removeMarathon"
        class="mr-auto"
        @confirm="remove"
      />
      <DialogButtons
        :confirm-text="common.save"
        :disabled="busy || !ready"
        @cancel="open = false"
        @confirm="save"
      />
    </template>
  </AppDialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'

import AppDialog from '@/components/AppDialog.vue'
import ConfirmButton from '@/components/ConfirmButton.vue'
import DateField from '@/components/DateField.vue'
import DialogButtons from '@/components/DialogButtons.vue'
import { useLanguageStore } from '@/stores/language'
import { useMarathonsStore, type Marathon, type MarathonDraft } from '@/stores/marathons'
import { useScheduleStore } from '@/stores/schedule'
import { useUserStore } from '@/stores/user'
import { WorkerError } from '@/stores/worker'
import { format } from '@/utils/format'

/** A new marathon of prayer, or a change of one */
const open = defineModel<boolean>({ default: false })
const props = defineProps<{ marathon?: Marathon | null; startDay?: string | null }>()
const emit = defineEmits<{ saved: [marathon: Marathon] }>()

const marathons = useMarathonsStore()
const schedule = useScheduleStore()
const user = useUserStore()
const { marathon: text, common, publish } = storeToRefs(useLanguageStore())

const draft = ref<MarathonDraft>({
  title: '',
  day: '',
  start: '20:00',
  hours: 24,
  helpers: 1,
  note: '',
  responsibleUid: ''
})
const busy = ref(false)
const error = ref('')

/** it begins at a full hour */
const startItems = Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, '0')}:00`)

watch(open, (value) => {
  if (!value) return
  error.value = ''
  const marathon = props.marathon
  draft.value = marathon
    ? { ...marathon }
    : {
        title: text.value.defaultTitle,
        day: props.startDay ?? schedule.today,
        start: '20:00',
        hours: 24,
        helpers: 1,
        note: '',
        responsibleUid: user.uid ?? ''
      }
  schedule.loadChoices().catch(() => undefined)
})

const ready = computed(
  () =>
    Boolean(draft.value.title.trim() && draft.value.day && draft.value.responsibleUid) &&
    Number(draft.value.hours) >= 1 &&
    Number(draft.value.hours) <= 72 &&
    Number(draft.value.helpers) >= 0 &&
    Number(draft.value.helpers) <= 5
)

async function run(action: () => Promise<unknown>) {
  busy.value = true
  error.value = ''
  try {
    await action()
    open.value = false
  } catch (cause) {
    const reason =
      cause instanceof WorkerError && cause.message !== 'unreachable'
        ? cause.message
        : publish.value.unreachable
    error.value = format(text.value.failed, { name: reason })
  } finally {
    busy.value = false
  }
}

const save = () =>
  run(async () => {
    const saved = await marathons.save(
      {
        ...draft.value,
        title: draft.value.title.trim(),
        note: draft.value.note.trim(),
        hours: Number(draft.value.hours),
        helpers: Number(draft.value.helpers)
      },
      props.marathon?.id
    )
    emit('saved', saved)
  })

const remove = () => run(() => marathons.remove(props.marathon!.id))
</script>

<style scoped>
.field {
  flex: 1 1 160px;
}

.hint {
  color: var(--app-text-muted);
  font-size: 14px;
}
</style>
