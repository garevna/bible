<template>
  <section class="marathon">
    <header class="marathon__head">
      <v-icon icon="mdi-hands-pray" color="secondary" class="mt-1" />
      <div class="flex-grow-1 min-width-0">
        <div class="marathon__title">{{ marathon.title }}</div>
        <div class="details">
          <span>{{ period }}</span>
          <span>{{ text.responsible }}: {{ marathon.responsibleName }}</span>
        </div>
        <p class="details mt-1">
          {{ format(text.summary, { done: rolesTaken, all: rolesAll, people: peopleCount }) }}
        </p>
        <p v-if="marathon.note" class="note">{{ marathon.note }}</p>
      </div>
      <ButtonTooltip
        v-if="marathon.organizes"
        icon="mdi-pencil-outline"
        :text="text.editMarathon"
        color="secondary"
        @click="emit('edit', marathon)"
      />
    </header>

    <v-alert
      v-if="error"
      type="error"
      variant="tonal"
      density="compact"
      closable
      class="my-2"
      @click:close="error = ''"
    >
      {{ error }}
    </v-alert>

    <!-- the roles of the user: what and when, and "I can't" -->
    <div v-if="myRoles.length" class="block">
      <p class="block__title">{{ text.yourRoles }}</p>
      <div v-for="role of myRoles" :key="key(role)" class="line">
        <span class="line__time">{{ marathon.labels[role.hour] }}</span>
        <span class="flex-grow-1">{{ roleName(role.role) }}</span>
        <v-btn size="small" variant="tonal" color="delete" class="text-none" @click="decline(role)">
          {{ text.cannot }}
        </v-btn>
      </div>
    </div>

    <!-- signing up: the hours from one to another -->
    <div class="block">
      <div v-for="item of marathon.mine" :key="item.id" class="line">
        <v-icon icon="mdi-check-circle-outline" color="primary" size="small" />
        <span class="flex-grow-1">
          {{ text.mine }}: {{ marathon.labels[item.first]!.slice(0, 5) }}–{{
            marathon.labels[item.last]!.slice(6)
          }}
        </span>
        <v-btn size="small" variant="text" color="delete" class="text-none" @click="cancel(item.id)">
          {{ text.cancel }}
        </v-btn>
      </div>
      <div class="d-flex flex-wrap align-center ga-2">
        <v-select
          v-model="first"
          :items="hourItems"
          :label="text.from"
          density="compact"
          hide-details
          class="hour-field"
        />
        <v-select
          v-model="last"
          :items="hourItems.filter((item) => item.value >= first)"
          :label="text.to"
          density="compact"
          hide-details
          class="hour-field"
        />
        <v-btn
          variant="flat"
          color="primary"
          class="text-none"
          prepend-icon="mdi-hands-pray"
          :disabled="busy"
          @click="signUp"
        >
          {{ text.signUp }}
        </v-btn>
      </div>
    </div>

    <!-- the link of the open form, for the chats and the announcements -->
    <div v-if="marathon.organizes" class="block d-flex flex-wrap align-center ga-2">
      <span class="details flex-grow-1">{{ text.formLink }}</span>
      <v-btn
        size="small"
        variant="tonal"
        color="secondary"
        class="text-none"
        prepend-icon="mdi-link-variant"
        @click="copy(marathons.formLink(marathon.id))"
      >
        {{ text.copyLink }}
      </v-btn>
    </div>

    <v-btn
      variant="text"
      color="secondary"
      class="text-none px-0"
      :append-icon="showHours ? 'mdi-chevron-up' : 'mdi-chevron-down'"
      @click="showHours = !showHours"
    >
      {{ text.open }}
    </v-btn>

    <!-- the hours: their roles, how many pray, the people with their phones, the stream -->
    <ol v-if="showHours" class="hours">
      <li v-for="(label, hour) of marathon.labels" :key="hour" class="hour" :data-hour="hour">
        <div class="hour__row">
          <span class="hour__time">{{ label }}</span>
          <div class="hour__roles">
            <v-chip
              v-for="place of placesOf(hour)"
              :key="`${place.role}-${place.place}`"
              size="small"
              :variant="place.taken ? 'tonal' : 'outlined'"
              :color="place.taken ? (place.taken.declined ? 'delete' : 'secondary') : 'warning'"
              :data-role="place.role"
              @click="marathon.organizes && pick(hour, place.role, place.place)"
            >
              {{ roleName(place.role) }}:
              {{
                place.taken
                  ? `${place.taken.name}${place.taken.declined ? ` · ${text.declined}` : ''}`
                  : text.free
              }}
            </v-chip>
          </div>
          <v-btn
            size="small"
            variant="text"
            class="text-none hour__count"
            prepend-icon="mdi-account-multiple-outline"
            :disabled="!canSeePeople(hour)"
            @click="opened = opened === hour ? null : hour"
          >
            {{ marathon.counts[hour] }}
          </v-btn>
        </div>

        <!-- the stream of the hour: the link goes to the channel -->
        <div
          v-if="canStream(hour) && (streamOf(hour) || isNow(hour) || opened === hour)"
          class="hour__stream"
        >
          <a v-if="streamOf(hour)" :href="streamOf(hour)!.url" target="_blank" rel="noopener" class="details">
            <v-icon icon="mdi-youtube" size="small" />
            {{ format(text.streamPosted, { name: streamOf(hour)!.byName }) }}
          </a>
          <template v-else>
            <v-text-field
              v-model="streams[hour]"
              :label="text.streamUrl"
              density="compact"
              hide-details
              class="url-field"
            />
            <v-btn
              variant="tonal"
              color="secondary"
              class="text-none"
              :disabled="busy || !streams[hour]?.startsWith('https://')"
              @click="postStream(hour)"
            >
              {{ text.postStream }}
            </v-btn>
          </template>
        </div>

        <!-- the people of the hour, with their phones: for the Viber group -->
        <div v-if="opened === hour" class="hour__people">
          <p class="block__title">{{ text.people }}</p>
          <p v-if="!peopleOf(hour).length" class="details">{{ text.noPeople }}</p>
          <div v-for="(item, index) of peopleOf(hour)" :key="item.id" class="line">
            <span class="flex-grow-1">{{ index + 1 }}. {{ item.name }}</span>
            <a :href="`tel:${item.phone}`" class="phone">{{ item.phone }}</a>
            <ButtonTooltip
              v-if="marathon.organizes"
              icon="$delete"
              :text="text.cancel"
              color="delete"
              @click="cancel(item.id)"
            />
          </div>
          <v-btn
            v-if="peopleOf(hour).length"
            size="small"
            variant="tonal"
            color="secondary"
            class="text-none"
            prepend-icon="mdi-content-copy"
            @click="
              copy(
                peopleOf(hour)
                  .map((item) => item.phone)
                  .join('\n')
              )
            "
          >
            {{ text.copyPhones }}
          </v-btn>
          <!-- somebody who called -->
          <div v-if="marathon.organizes" class="d-flex flex-wrap align-center ga-2 mt-2">
            <v-text-field
              v-model="caller.name"
              :label="text.name"
              density="compact"
              hide-details
              class="name-field"
            />
            <v-text-field
              v-model="caller.phone"
              :label="text.phone"
              density="compact"
              hide-details
              class="phone-field"
            />
            <v-btn
              variant="tonal"
              color="secondary"
              class="text-none"
              prepend-icon="mdi-account-plus-outline"
              :disabled="busy || !caller.name.trim() || !caller.phone.trim()"
              @click="addCaller(hour)"
            >
              {{ text.addPerson }}
            </v-btn>
          </div>
        </div>
      </li>
    </ol>

    <!-- who takes a role of an hour -->
    <AppDialog v-model="picking" :title="pickTitle" icon="mdi-account-check-outline" max-width="440">
      <v-autocomplete
        v-model="chosen"
        :items="candidates"
        item-title="name"
        item-value="uid"
        :label="text.responsible"
        density="compact"
        autofocus
      />
      <template #actions>
        <v-btn
          v-if="pickedRole?.taken"
          variant="text"
          color="delete"
          class="text-none mr-auto"
          @click="give(null)"
        >
          {{ text.clear }}
        </v-btn>
        <DialogButtons
          :confirm-text="common.save"
          :disabled="busy || !chosen"
          @cancel="picking = false"
          @confirm="give(chosen)"
        />
      </template>
    </AppDialog>

    <v-snackbar v-model="copied" :timeout="2000" color="secondary">{{ text.copied }}</v-snackbar>
  </section>
</template>

<script setup lang="ts">
import { computed, reactive, ref, shallowRef } from 'vue'
import { storeToRefs } from 'pinia'

import AppDialog from '@/components/AppDialog.vue'
import ButtonTooltip from '@/components/ButtonTooltip.vue'
import DialogButtons from '@/components/DialogButtons.vue'
import { useLanguageStore } from '@/stores/language'
import { useMarathonsStore, type HourRole, type MarathonRole, type MarathonView } from '@/stores/marathons'
import { useScheduleStore } from '@/stores/schedule'
import { useUserStore } from '@/stores/user'
import { WorkerError } from '@/stores/worker'
import { format } from '@/utils/format'

/**
 * A marathon of prayer in the calendar: the roles of the user, signing up for some hours, and its
 * hours with their pastor, helpers and stream, how many pray, the people with their phones
 */
const props = defineProps<{ marathon: MarathonView }>()
const emit = defineEmits<{ edit: [marathon: MarathonView] }>()

const marathons = useMarathonsStore()
const schedule = useScheduleStore()
const user = useUserStore()
const { marathon: text, common, publish } = storeToRefs(useLanguageStore())

const busy = ref(false)
const error = ref('')
const showHours = ref(false)
/** the hour whose people are open */
const opened = ref<number | null>(null)

/** "12 грудня, 20:00 — 13 грудня, 20:00" */
const period = computed(() => {
  const locale = { ua: 'uk', ru: 'ru', en: 'en' }[user.lang]
  const date = (day: string) =>
    new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long' }).format(new Date(`${day}T12:00:00`))
  const { day, start, hours, labels } = props.marathon
  const end = new Date(`${day}T12:00:00`)
  end.setDate(end.getDate() + Math.floor((Number(start.slice(0, 2)) + hours) / 24))
  return format(text.value.hoursOf, {
    from: `${date(day)}, ${start}`,
    to: `${date(end.toISOString().slice(0, 10))}, ${labels.at(-1)!.slice(6)}`
  })
})

const roleName = (role: MarathonRole) => text.value[role]
const key = (role: Pick<HourRole, 'hour' | 'role' | 'place'>) => `${role.hour}-${role.role}-${role.place}`

/** the places of the roles of an hour: the pastor, the helpers, the stream; who took each */
const placesOf = (hour: number) =>
  [
    { role: 'pastor' as const, place: 0 },
    ...Array.from({ length: props.marathon.helpers }, (_, place) => ({ role: 'helper' as const, place })),
    { role: 'stream' as const, place: 0 }
  ].map((item) => ({
    ...item,
    taken: props.marathon.roles.find(
      (role) => role.hour === hour && role.role === item.role && role.place === item.place
    )
  }))

const rolesAll = computed(() => props.marathon.hours * (props.marathon.helpers + 2))
const rolesTaken = computed(() => props.marathon.roles.filter((role) => !role.declined).length)
/** how many signed up (a person of some hours once) */
const peopleCount = computed(() => props.marathon.total)
const myRoles = computed(() => marathons.myRoles(props.marathon))

const hourItems = computed(() => props.marathon.labels.map((label, value) => ({ title: label, value })))
const first = ref(0)
const last = ref(0)

const peopleOf = (hour: number) =>
  props.marathon.people.filter((item) => item.first <= hour && item.last >= hour)
/** the people of an hour: the organizers, and its pastor and helpers */
const canSeePeople = (hour: number) =>
  props.marathon.organizes ||
  props.marathon.roles.some((role) => role.hour === hour && role.uid === user.uid && !role.declined)
/** the stream of an hour: the organizers and the people of its roles post it */
const canStream = (hour: number) => canSeePeople(hour)
/** the hour goes on now, or begins within a quarter of an hour: its stream is posted then */
const isNow = (hour: number) => {
  const begins = new Date(`${props.marathon.day}T${props.marathon.start}:00`).getTime() + hour * 3_600_000
  return Date.now() >= begins - 15 * 60_000 && Date.now() < begins + 3_600_000
}
const streamOf = (hour: number) => props.marathon.streams.find((item) => item.hour === hour)
const streams = reactive<Record<number, string>>({})
const caller = reactive({ name: '', phone: '' })

async function run(action: () => Promise<unknown>) {
  busy.value = true
  error.value = ''
  try {
    await action()
    return true
  } catch (cause) {
    const reason =
      cause instanceof WorkerError && cause.message !== 'unreachable'
        ? cause.message
        : publish.value.unreachable
    error.value = format(text.value.failed, { name: reason })
    return false
  } finally {
    busy.value = false
  }
}

const signUp = () =>
  run(() => marathons.addPerson(props.marathon.id, { first: first.value, last: last.value }, true))
const cancel = (personId: string) => run(() => marathons.removePerson(props.marathon.id, personId))
const decline = (role: HourRole) => run(() => marathons.decline(props.marathon.id, role))

async function addCaller(hour: number) {
  const done = await run(() =>
    marathons.addPerson(
      props.marathon.id,
      { name: caller.name.trim(), phone: caller.phone.trim(), first: hour, last: hour },
      false
    )
  )
  if (done) Object.assign(caller, { name: '', phone: '' })
}

async function postStream(hour: number) {
  if (await run(() => marathons.postStream(props.marathon.id, hour, streams[hour]!.trim())))
    delete streams[hour]
}

/* ---------- the roles of the hours ---------- */

const picking = ref(false)
const pickedRole = shallowRef<{ hour: number; role: MarathonRole; place: number; taken?: HourRole } | null>(
  null
)
const chosen = ref<string | null>(null)
const pickTitle = computed(() =>
  pickedRole.value
    ? `${props.marathon.labels[pickedRole.value.hour]} · ${roleName(pickedRole.value.role)}`
    : ''
)
/** the pastors first for the role of the pastor */
const candidates = computed(() =>
  pickedRole.value?.role === 'pastor'
    ? [
        ...schedule.people.filter((person) => schedule.pastors.includes(person.uid)),
        ...schedule.people.filter((person) => !schedule.pastors.includes(person.uid))
      ]
    : schedule.people
)

function pick(hour: number, role: MarathonRole, place: number) {
  const taken = placesOf(hour).find((item) => item.role === role && item.place === place)?.taken
  pickedRole.value = { hour, role, place, taken }
  chosen.value = taken && !taken.declined ? taken.uid : null
  picking.value = true
  schedule.loadChoices().catch(() => undefined)
}

async function give(uid: string | null) {
  const { hour, role, place } = pickedRole.value!
  picking.value = false
  await run(() => marathons.setRole(props.marathon.id, hour, role, place, uid))
}

const copied = ref(false)
async function copy(value: string) {
  await navigator.clipboard.writeText(value)
  copied.value = true
}
</script>

<style scoped>
.marathon {
  border: 1px solid rgba(var(--v-theme-secondary), 0.4);
  border-radius: 12px;
  padding: 12px;
  margin-bottom: 16px;
}

.marathon__head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.marathon__title {
  font-size: 18px;
  font-weight: 600;
}

.details {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin: 0;
  font-size: 14px;
  color: var(--app-text-muted);
}

.note {
  margin: 4px 0 0;
  font-size: 14px;
}

.block {
  margin: 12px 0;
  padding: 8px 12px;
  border-radius: 8px;
  background: rgba(var(--v-theme-secondary), 0.06);
}

.block__title {
  margin: 0 0 4px;
  font-size: 14px;
  font-weight: 600;
}

.line {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 0;
  font-size: 14px;
}

.line__time {
  font-weight: 600;
  min-width: 96px;
}

.url-field {
  flex: 1 1 240px;
}

.name-field {
  flex: 1 1 200px;
}

.hour-field {
  flex: 0 1 160px;
}

.phone-field {
  flex: 1 1 160px;
}

.hours {
  list-style: none;
  margin: 0;
  padding: 0;
}

.hour {
  padding: 8px 0;
  border-top: 1px solid var(--app-border-light);
}

.hour__row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.hour__time {
  flex: 0 0 96px;
  font-size: 14px;
  font-weight: 600;
}

.hour__roles {
  flex: 1 1 auto;
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  min-width: 0;
}

.hour__count {
  flex: 0 0 auto;
}

.hour__stream,
.hour__people {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 8px 0 0 104px;
}

.hour__people {
  display: block;
  padding: 8px 12px;
  border-radius: 8px;
  background: rgba(var(--v-theme-secondary), 0.06);
}

.phone {
  font-size: 14px;
  color: rgb(var(--v-theme-secondary));
}

@media (max-width: 599px) {
  .hour__row {
    flex-wrap: wrap;
  }

  .hour__roles {
    order: 3;
    flex-basis: 100%;
  }

  .hour__stream,
  .hour__people {
    margin-left: 0;
  }
}
</style>
