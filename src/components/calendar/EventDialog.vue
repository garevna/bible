<template>
  <AppDialog
    v-model="open"
    :title="event ? text.editEvent : service ? text.addTeam : text.addEvent"
    icon="mdi-calendar-plus"
    max-width="680"
  >
    <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mb-4">{{ error }}</v-alert>

    <!-- what: at a service of the church (a team of a ministry), or an event of its own -->
    <p class="section">{{ text.sectionWhat }}</p>
    <v-select
      v-if="schedule.services.length || draft.serviceId"
      v-model="draft.serviceId"
      :items="serviceItems"
      :label="text.serviceField"
      density="compact"
      class="mb-2"
    />
    <!-- the type gives the ministry and the roles of the people -->
    <v-select
      v-model="draft.typeId"
      :items="typeItems"
      :label="text.eventType"
      density="compact"
      class="mb-2"
      @update:model-value="chooseType"
    />
    <v-select
      v-model="draft.ministry"
      :items="ministryItems"
      :label="text.ministry"
      density="compact"
      class="mb-2"
    />
    <v-text-field
      v-model="draft.title"
      :label="text.eventTitle"
      :placeholder="type?.name"
      density="compact"
      class="mb-2"
    />

    <p class="section">{{ text.sectionWhen }}</p>
    <!-- a team at a service: the days, the place and the time are the service's -->
    <template v-if="service">
      <p class="hint mb-2">{{ serviceLine }}</p>
      <v-select
        v-model="draft.serviceOffset"
        :items="offsetItems"
        :label="text.teamStart"
        density="compact"
        class="mb-2"
      />
      <template v-if="service.weekdays">
        <v-btn-toggle
          v-model="teamDays"
          mandatory
          density="compact"
          color="secondary"
          variant="outlined"
          divided
          class="mb-2"
        >
          <v-btn value="all" class="text-none">{{ text.allDates }}</v-btn>
          <v-btn value="one" class="text-none">{{ text.oneDate }}</v-btn>
        </v-btn-toggle>
        <DateField
          v-if="teamDays === 'one'"
          :model-value="day"
          :label="text.day"
          density="compact"
          class="field"
          @update:model-value="(value: string | null) => (day = value ?? '')"
        />
      </template>
    </template>

    <!-- once on a date, or on days of the week (e.g. the morning prayer: every day but Sunday) -->
    <template v-else>
      <v-btn-toggle
        v-model="kind"
        mandatory
        density="compact"
        color="secondary"
        variant="outlined"
        divided
        class="mb-4"
      >
        <v-btn value="single" class="text-none">{{ text.single }}</v-btn>
        <v-btn value="repeated" class="text-none">{{ text.repeated }}</v-btn>
      </v-btn-toggle>

      <div class="d-flex flex-wrap ga-2">
        <DateField
          v-if="kind === 'single'"
          :model-value="day"
          :label="text.day"
          density="compact"
          class="field"
          @update:model-value="(value: string | null) => (day = value ?? '')"
        />
        <TimeField
          v-model="draft.time"
          :label="hourly ? text.hourlyFrom : text.time"
          density="compact"
          class="field"
        />
        <!-- a marathon: to this time -->
        <TimeField v-if="hourly" v-model="hourlyTo" :label="text.hourlyTo" density="compact" class="field" />
        <DateField
          v-if="kind === 'repeated'"
          v-model="until"
          :label="text.until"
          density="compact"
          clearable
          class="field"
        />
      </div>
      <!-- a marathon (e.g. of prayer): every hour a role of its own, with its people -->
      <!-- the hours of an event made so before the marathons had their own place -->
      <template v-if="canHourly && madeHourly">
        <v-switch
          :model-value="hourly"
          inset
          :label="text.hourly"
          color="secondary"
          density="compact"
          hide-details
          @update:model-value="setHourly"
        />
        <div v-if="hourly" class="d-flex flex-wrap align-center ga-2 mb-2">
          <v-text-field
            v-model.number="perHour"
            :label="text.perHour"
            type="number"
            min="1"
            max="50"
            density="compact"
            hide-details
            class="field"
          />
          <p class="hint flex-grow-1 mb-0">{{ text.hourlyHint }}</p>
        </div>
      </template>

      <div v-if="kind === 'repeated'" class="mb-4">
        <p class="label">{{ text.weekdays }}</p>
        <v-chip-group v-model="weekdays" multiple column selected-class="text-secondary">
          <v-chip
            v-for="item of weekdayItems"
            :key="item.value"
            :value="item.value"
            filter
            variant="outlined"
          >
            {{ item.title }}
          </v-chip>
        </v-chip-group>
        <!-- e.g. the morning prayer: 06:45 on weekdays, 08:00 on Saturday -->
        <v-switch
          v-if="!hourly"
          v-model="perDay"
          inset
          :label="text.timePerDay"
          color="secondary"
          density="compact"
          hide-details
          class="mt-1"
        />
        <div v-if="perDay && !hourly" class="d-flex flex-wrap ga-2 mt-1">
          <TimeField
            v-for="item of weekdayItems.filter((weekday) => weekdays.includes(weekday.value))"
            :key="item.value"
            v-model="times[item.value]"
            :label="item.title"
            :placeholder="draft.time"
            density="compact"
            hide-details
            class="day-time"
          />
        </div>
      </div>

      <v-combobox
        v-model="draft.location"
        :items="schedule.locations"
        :label="text.location"
        density="compact"
        class="mb-2"
      />
    </template>

    <p class="section">{{ text.sectionWho }}</p>
    <v-autocomplete
      v-model="draft.responsibleUid"
      :items="schedule.people"
      item-title="name"
      item-value="uid"
      :label="text.responsible"
      density="compact"
      class="mb-2"
    />
    <v-autocomplete
      v-model="draft.deputyUid"
      :items="schedule.people.filter((person) => person.uid !== draft.responsibleUid)"
      item-title="name"
      item-value="uid"
      :label="text.deputy"
      density="compact"
      clearable
      class="mb-2"
    />

    <!-- the roles: the type's own, the event's own, or just how many people -->
    <template v-if="type?.roles === 'fixed'">
      <p class="label">{{ text.eventSlots }}</p>
      <div class="d-flex flex-wrap ga-1 mb-4">
        <v-chip v-for="slot of type.slots" :key="slot.name" size="small" variant="tonal" color="secondary">
          {{ slot.count > 1 ? `${slot.name} ×${slot.count}` : slot.name }}
          <v-icon v-if="slot.materials" icon="mdi-file-document-edit-outline" size="small" class="ml-1" />
        </v-chip>
      </div>
    </template>
    <!-- the hours of a marathon: made of the times -->
    <template v-else-if="hourly">
      <p class="label">{{ text.eventSlots }}</p>
      <div class="d-flex flex-wrap ga-1 mb-4">
        <v-chip v-for="slot of draft.slots" :key="slot.name" size="small" variant="tonal" color="secondary">
          {{ slot.count > 1 ? `${slot.name} ×${slot.count}` : slot.name }}
        </v-chip>
      </div>
    </template>
    <template v-else-if="type?.roles === 'dynamic' || (!type && draft.slots.length)">
      <p class="label">{{ text.eventSlots }}</p>
      <SlotsEditor v-model="draft.slots" class="mb-4" />
    </template>
    <v-text-field
      v-else
      v-model.number="draft.needed"
      :label="text.needed"
      type="number"
      min="1"
      max="100"
      density="compact"
      class="field mb-2"
    />

    <p class="section">{{ text.sectionPeople }}</p>
    <v-radio-group v-model="draft.mode" density="compact" hide-details class="mb-2">
      <v-radio value="invite" :label="text.modeInvite" color="secondary" />
      <v-radio value="open" :label="text.modeOpen" color="secondary" />
    </v-radio-group>
    <!-- an open event: who may apply -->
    <v-select
      v-if="draft.mode === 'open'"
      v-model="draft.applicants"
      :items="applicantItems"
      :label="text.whoApplies"
      density="compact"
      class="mb-2 ml-8"
    />
    <div v-else class="mb-2" />

    <!-- the materials of the event approved by a pastor before they count -->
    <p class="section">{{ text.sectionApproval }}</p>
    <v-switch
      :model-value="needsApproval"
      inset
      :label="text.needsApproval"
      color="secondary"
      density="compact"
      hide-details
      @update:model-value="setApproval"
    />
    <template v-if="needsApproval">
      <v-select
        v-if="pastorItems.length"
        v-model="draft.approverUid"
        :items="pastorItems"
        item-title="name"
        item-value="uid"
        :label="text.approverField"
        density="compact"
        class="mt-2"
      />
      <p v-else class="hint mt-1">{{ text.noPastors }}</p>
    </template>

    <!-- a description: hidden until asked for -->
    <v-textarea
      v-if="describing"
      v-model="draft.description"
      :label="text.description"
      rows="2"
      auto-grow
      density="compact"
      class="mt-4"
    />
    <v-btn
      v-else
      variant="text"
      color="secondary"
      prepend-icon="mdi-plus"
      class="text-none mt-2"
      @click="describing = true"
    >
      {{ text.addDescription }}
    </v-btn>

    <template #actions>
      <ConfirmButton v-if="event" icon="$delete" :text="text.removeEvent" class="mr-auto" @confirm="remove" />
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
import DateField from '@/components/DateField.vue'
import TimeField from '@/components/TimeField.vue'
import ConfirmButton from '@/components/ConfirmButton.vue'
import DialogButtons from '@/components/DialogButtons.vue'
import SlotsEditor from '@/components/calendar/SlotsEditor.vue'
import { useLanguageStore } from '@/stores/language'
import {
  earlier,
  useScheduleStore,
  type EventDraft,
  type ScheduleEvent,
  type Service
} from '@/stores/schedule'
import { useUserStore } from '@/stores/user'
import { WorkerError } from '@/stores/worker'
import { format } from '@/utils/format'
import { hourlyOf, hourlySlots } from '@/utils/hourly'

/** A new event, or a change of one (event); a new one is passed on for its invitations */
const open = defineModel<boolean>({ default: false })
/** ministry: the ministry of a new event, when it is chosen already (the directory of the ministries) */
/** forService: the service of a new team (its button in the calendar) */
const props = defineProps<{
  event?: ScheduleEvent | null
  ministry?: string | null
  forService?: Service | null
}>()
const emit = defineEmits<{ created: [event: ScheduleEvent] }>()

const schedule = useScheduleStore()
const user = useUserStore()
const { calendar: text, common, publish } = storeToRefs(useLanguageStore())

const empty = (): EventDraft => ({
  typeId: null,
  ministry: props.ministry ?? '',
  title: '',
  description: '',
  location: '',
  day: null,
  weekdays: null,
  time: '10:00',
  until: null,
  needed: 1,
  times: null,
  slots: [],
  mode: 'invite',
  applicants: 'ministry',
  responsibleUid: user.uid ?? '',
  deputyUid: null,
  approverUid: null,
  serviceId: props.forService?.id ?? null,
  serviceOffset: 0
})

const draft = ref<EventDraft>(empty())
const kind = ref<'single' | 'repeated'>('single')
const day = ref('')
const until = ref<string | null>(null)
const weekdays = ref<number[]>([])
const busy = ref(false)
const error = ref('')
/** the description is shown: asked for, or there is one */
const describing = ref(false)

/** the service of the team, when it is one */
const service = computed(() => schedule.services.find((item) => item.id === draft.value.serviceId) ?? null)
/** a team of a repeated service: all its days, or one */
const teamDays = ref<'all' | 'one'>('all')
const serviceItems = computed(() => [
  { title: text.value.ownEvent, value: null },
  ...schedule.services.map((item) => ({
    title: `${item.title} — ${item.time}${item.location ? `, ${item.location}` : ''}`,
    value: item.id
  }))
])
/** "Неділя, 10:00 · Центр": when and where the service is */
const serviceLine = computed(() => {
  const chosen = service.value
  if (!chosen) return ''
  const when =
    chosen.day ??
    weekdayItems.value
      .filter((item) => chosen.weekdays?.includes(item.value))
      .map((item) => item.title)
      .join(', ')
  return [when, chosen.time, chosen.location].filter(Boolean).join(' · ')
})
/** with the service, or so much earlier: "09:30 (за 30 хв)" */
const offsetItems = computed(() => {
  const time = service.value?.time ?? '10:00'
  const duration = (minutes: number) =>
    [
      Math.floor(minutes / 60) && `${Math.floor(minutes / 60)} ${text.value.hoursShort}`,
      minutes % 60 && `${minutes % 60} ${text.value.minutesShort}`
    ]
      .filter(Boolean)
      .join(' ')
  return [
    { value: 0, title: `${time} — ${text.value.withStart}` },
    ...[15, 30, 45, 60, 90, 120, 180, 240].map((value) => ({
      value,
      title: `${earlier(time, value)} — ${format(text.value.before, { time: duration(value) })}`
    }))
  ]
})

/** a different time on some weekdays, and those times by the weekday */
const perDay = ref(false)
const times = ref<Record<string, string>>({})

/** the materials approved by a pastor: the switch, and the pastors to choose from */
const needsApproval = ref(false)
const pastorItems = computed(() => schedule.people.filter((person) => schedule.pastors.includes(person.uid)))
function setApproval(on: boolean | null) {
  needsApproval.value = Boolean(on)
  // the user, when a pastor; otherwise the first of them
  draft.value.approverUid = on
    ? ((pastorItems.value.find((person) => person.uid === user.uid) ?? pastorItems.value[0])?.uid ?? null)
    : null
}

/** a marathon: every hour from the time of the event to this one, so many people an hour */
const hourly = ref(false)
/** the event was made with hours (a marathon is made apart now: «Додати марафон») */
const madeHourly = ref(false)
const hourlyTo = ref('')
const perHour = ref(1)

/** the ministries the user plans (a leader plans their own); a changed event keeps its own */
const ministryItems = computed(() => {
  const own = schedule.ministries.filter((ministry) => schedule.plans(ministry))
  const current = props.event?.ministry
  return current && !own.includes(current) ? [current, ...own] : own
})

const applicantItems = computed(() => [
  { value: 'ministry', title: text.value.applicantsMinistry },
  { value: 'servants', title: text.value.applicantsServants },
  { value: 'everyone', title: text.value.applicantsEveryone }
])

const typeItems = computed(() => [
  { title: text.value.noType, value: null },
  ...schedule.types.map((item) => ({ title: item.name, value: item.id }))
])
const type = computed(() => schedule.typeOf(draft.value))
/** a type of its own roles or of none has no hours */
const canHourly = computed(() => type.value?.roles !== 'fixed' && type.value?.roles !== 'none')

// the hours of a marathon are its roles, made of its times
watch([() => draft.value.time, hourlyTo, perHour], () => {
  if (hourly.value) draft.value.slots = hourlySlots(draft.value.time, hourlyTo.value, perHour.value)
})
/** the switch of the marathon: the hours, or the roles of the type again */
function setHourly(on: boolean | null) {
  hourly.value = Boolean(on)
  if (hourly.value) draft.value.slots = hourlySlots(draft.value.time, hourlyTo.value, perHour.value)
  else chooseType()
}

/** a type gives its ministry, and a type whose roles are given to each event suggests its own */
function chooseType() {
  const chosen = type.value
  if (chosen?.ministry) draft.value.ministry = chosen.ministry
  draft.value.slots = chosen?.roles === 'dynamic' ? chosen.slots.map((slot) => ({ ...slot })) : []
}

/** Monday first, as in the calendars of the church */
const weekdayItems = computed(() => {
  const locale = { ua: 'uk', ru: 'ru', en: 'en' }[user.lang]
  const name = new Intl.DateTimeFormat(locale, { weekday: 'short' })
  // 2024-01-01 was a Monday
  return [1, 2, 3, 4, 5, 6, 0].map((value) => ({
    value,
    title: name.format(new Date(2024, 0, value === 0 ? 7 : value))
  }))
})

/** the day a new event is planned for: the one chosen in the calendar */
const startDay = defineModel<string | null>('day', { default: null })

watch(open, (value) => {
  if (!value) return
  error.value = ''
  const event = props.event
  draft.value = event ? { ...event, slots: event.slots.map((slot) => ({ ...slot })) } : empty()
  describing.value = Boolean(event?.description)
  teamDays.value = event?.serviceId && event.day ? 'one' : 'all'
  kind.value = event?.weekdays ? 'repeated' : 'single'
  day.value = event?.day ?? (event ? '' : (startDay.value ?? schedule.today))
  until.value = event?.until ?? null
  weekdays.value = event?.weekdays ? [...event.weekdays] : []
  needsApproval.value = Boolean(event?.approverUid)
  perDay.value = Boolean(event?.times)
  times.value = { ...event?.times }
  const hours = event ? hourlyOf(event.slots) : null
  hourly.value = Boolean(hours)
  madeHourly.value = Boolean(hours)
  hourlyTo.value = hours?.to ?? ''
  perHour.value = hours?.perHour ?? 1
  schedule.loadChoices().catch(() => undefined)
})

const ready = computed(
  () =>
    Boolean(draft.value.ministry && draft.value.responsibleUid) &&
    (service.value
      ? teamDays.value === 'all' || !service.value.weekdays || Boolean(day.value)
      : Boolean(draft.value.time) &&
        (kind.value === 'single' ? Boolean(day.value) : weekdays.value.length > 0)) &&
    (!hourly.value || draft.value.slots.length > 0) &&
    (!needsApproval.value || Boolean(draft.value.approverUid)) &&
    draft.value.slots.every((slot) => slot.name.trim() && Number(slot.count) >= 1)
)

async function run(action: () => Promise<void>) {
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
    // a team at a service: the worker gives it the days, the place and the time of the service
    const team = service.value
      ? {
          day: service.value.weekdays && teamDays.value === 'one' ? day.value : null,
          weekdays: null,
          time: service.value.time,
          times: null,
          until: null,
          location: service.value.location
        }
      : { serviceOffset: 0 }
    const saved = await schedule.saveEvent(
      {
        ...draft.value,
        location: draft.value.location ?? '',
        day: kind.value === 'single' ? day.value : null,
        weekdays: kind.value === 'repeated' ? weekdays.value : null,
        // the times of the weekdays: an empty one is the time of the event
        times:
          kind.value === 'repeated' && perDay.value && !hourly.value
            ? Object.fromEntries(weekdays.value.map((day) => [day, times.value[day] || draft.value.time]))
            : null,
        until: kind.value === 'repeated' ? until.value || null : null,
        needed: Number(draft.value.needed) || 1,
        slots: draft.value.slots.map((slot) => ({
          ...slot,
          name: slot.name.trim(),
          count: Math.min(50, Math.max(1, Number(slot.count) || 1)),
          // the kinds say what it prepares; the words of before are not kept
          hint: ''
        })),
        ...team
      },
      props.event?.id
    )
    if (!props.event) emit('created', saved)
  })

const remove = () => run(() => schedule.deleteEvent(props.event!.id))
</script>

<style scoped>
.field {
  flex: 1 1 160px;
  max-width: 220px;
}

.day-time {
  flex: 0 1 140px;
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
  margin: 16px 0 8px;
}

.section:first-of-type {
  margin-top: 0;
}
</style>
