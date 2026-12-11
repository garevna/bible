<template>
  <AppDialog
    v-model="open"
    :title="service ? text.editService : text.addService"
    icon="mdi-church"
    max-width="640"
  >
    <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mb-4">{{ error }}</v-alert>
    <p class="hint mb-4">{{ text.serviceHint }}</p>

    <v-text-field v-model="draft.title" :label="text.serviceTitle" density="compact" class="mb-2" />
    <v-combobox
      v-model="draft.location"
      :items="schedule.locations"
      :label="text.location"
      density="compact"
      class="mb-2"
    />

    <!-- once on a date (a feast), or every week -->
    <v-btn-toggle
      v-model="kind"
      mandatory
      density="compact"
      color="secondary"
      variant="outlined"
      divided
      class="mb-4"
    >
      <v-btn value="repeated" class="text-none">{{ text.repeated }}</v-btn>
      <v-btn value="single" class="text-none">{{ text.single }}</v-btn>
    </v-btn-toggle>

    <div v-if="kind === 'repeated'" class="mb-2">
      <p class="label">{{ text.weekdays }}</p>
      <v-chip-group v-model="weekdays" multiple column selected-class="text-secondary">
        <v-chip v-for="item of weekdayItems" :key="item.value" :value="item.value" filter variant="outlined">
          {{ item.title }}
        </v-chip>
      </v-chip-group>
    </div>
    <div class="d-flex flex-wrap ga-2">
      <DateField
        v-if="kind === 'single'"
        :model-value="day"
        :label="text.day"
        density="compact"
        class="field"
        @update:model-value="(value: string | null) => (day = value ?? '')"
      />
      <TimeField v-model="draft.time" :label="text.serviceStart" density="compact" class="field" />
      <DateField
        v-if="kind === 'repeated'"
        v-model="until"
        :label="text.until"
        density="compact"
        clearable
        class="field"
      />
    </div>

    <v-select
      v-model="draft.pastorUid"
      :items="pastorItems"
      item-title="name"
      item-value="uid"
      :label="text.servicePastor"
      :no-data-text="text.noPastors"
      density="compact"
      class="mb-2"
    />

    <!-- all who serve gather before it: to pray together and hear the word -->
    <p class="section">{{ text.gathering }}</p>
    <v-select v-model="draft.gatherBefore" :items="gatherItems" density="compact" hide-details class="mb-2" />
    <template v-if="draft.gatherBefore">
      <v-text-field v-model="draft.gatherNote" :label="text.gatherNote" density="compact" class="mb-1" />
      <p class="hint">{{ text.gatheringHint }}</p>
    </template>

    <template #actions>
      <ConfirmButton
        v-if="service"
        icon="$delete"
        :text="text.removeService"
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
import TimeField from '@/components/TimeField.vue'
import { useLanguageStore } from '@/stores/language'
import { useScheduleStore, type Service, type ServiceDraft } from '@/stores/schedule'
import { useUserStore } from '@/stores/user'
import { WorkerError } from '@/stores/worker'
import { format } from '@/utils/format'

/** A new service of the church at a place, or a change of one */
const open = defineModel<boolean>({ default: false })
const props = defineProps<{ service?: Service | null; startDay?: string | null }>()

const schedule = useScheduleStore()
const user = useUserStore()
const { calendar: text, common, publish } = storeToRefs(useLanguageStore())

const empty = (): ServiceDraft => ({
  title: '',
  location: '',
  day: null,
  weekdays: null,
  time: '10:00',
  until: null,
  pastorUid: '',
  gatherBefore: 0,
  gatherNote: ''
})

const draft = ref<ServiceDraft>(empty())
const kind = ref<'single' | 'repeated'>('repeated')
const day = ref('')
const until = ref<string | null>(null)
const weekdays = ref<number[]>([])
const busy = ref(false)
const error = ref('')

const pastorItems = computed(() => schedule.people.filter((person) => schedule.pastors.includes(person.uid)))

/** "за 1 год 30 хв до початку" */
const durationOf = (minutes: number) => {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return [hours && `${hours} ${text.value.hoursShort}`, rest && `${rest} ${text.value.minutesShort}`]
    .filter(Boolean)
    .join(' ')
}
const gatherItems = computed(() => [
  { value: 0, title: text.value.noGathering },
  ...[15, 30, 45, 60, 90, 120].map((value) => ({
    value,
    title: format(text.value.before, { time: durationOf(value) })
  }))
])

/** Monday first, as in the calendars of the church */
const weekdayItems = computed(() => {
  const locale = { ua: 'uk', ru: 'ru', en: 'en' }[user.lang]
  const name = new Intl.DateTimeFormat(locale, { weekday: 'short' })
  return [1, 2, 3, 4, 5, 6, 0].map((value) => ({
    value,
    title: name.format(new Date(2024, 0, value === 0 ? 7 : value))
  }))
})

watch(open, async (value) => {
  if (!value) return
  error.value = ''
  const service = props.service
  draft.value = service ? { ...service } : empty()
  kind.value = service?.day ? 'single' : 'repeated'
  day.value = service?.day ?? props.startDay ?? schedule.today
  until.value = service?.until ?? null
  // a new one: the weekday of the chosen day
  weekdays.value = service?.weekdays
    ? [...service.weekdays]
    : [new Date(`${day.value || schedule.today}T12:00:00`).getDay()]
  await schedule.loadChoices().catch(() => undefined)
  // the user, when a pastor
  if (!draft.value.pastorUid)
    draft.value.pastorUid = pastorItems.value.find((person) => person.uid === user.uid)?.uid ?? ''
})

const ready = computed(
  () =>
    Boolean(draft.value.title.trim() && draft.value.time && draft.value.pastorUid) &&
    (kind.value === 'single' ? Boolean(day.value) : weekdays.value.length > 0)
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
  run(() =>
    schedule.saveService(
      {
        ...draft.value,
        title: draft.value.title.trim(),
        location: draft.value.location ?? '',
        day: kind.value === 'single' ? day.value : null,
        weekdays: kind.value === 'repeated' ? weekdays.value : null,
        until: kind.value === 'repeated' ? until.value || null : null,
        gatherNote: draft.value.gatherBefore ? draft.value.gatherNote.trim() : ''
      },
      props.service?.id
    )
  )

const remove = () => run(() => schedule.deleteService(props.service!.id))
</script>

<style scoped>
.field {
  flex: 1 1 160px;
  max-width: 220px;
}

.hint {
  color: var(--app-text-muted);
  font-size: 14px;
}

.label {
  color: var(--app-text-muted);
  font-size: 14px;
  margin: 0;
}

.section {
  font-size: 16px;
  font-weight: 600;
  margin: 8px 0;
}
</style>
