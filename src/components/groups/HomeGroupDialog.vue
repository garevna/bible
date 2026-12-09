<template>
  <AppDialog v-model="open" :title="text.myGroup" icon="mdi-home-account" max-width="620">
    <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mb-3">{{ error }}</v-alert>
    <v-progress-linear v-if="busy" indeterminate color="secondary" class="mb-2" />

    <!-- the request: what the user gives to join the group chosen -->
    <JoinGroupForm v-if="asking" :group="asking" @sent="asking = null" @cancel="asking = null" />

    <template v-else>
      <!-- the group of the user now; they leave it here -->
      <p class="label">{{ text.myGroupNow }}</p>
      <template v-if="current">
        <GroupRow :group="current" with-day @open="openGroup" />
        <div v-if="leaving" class="leave">
          <p>{{ text.leaveConfirm }}</p>
          <div class="d-flex ga-2 justify-end">
            <v-btn variant="text" class="text-none" @click="leaving = false">{{ common.cancel }}</v-btn>
            <v-btn color="delete" variant="tonal" class="text-none" :loading="busy" @click="leave">
              {{ text.leaveGroup }}
            </v-btn>
          </div>
        </div>
        <v-btn
          v-else
          variant="text"
          color="delete"
          size="small"
          class="text-none mb-3"
          prepend-icon="mdi-logout-variant"
          @click="leaving = true"
        >
          {{ text.leaveGroup }}
        </v-btn>
      </template>
      <p v-else class="muted mb-3">{{ text.myGroupNone }}</p>

      <!-- the request waiting for the leader -->
      <v-alert
        v-if="worker.groupRequest"
        type="info"
        variant="tonal"
        density="compact"
        icon="mdi-timer-sand"
        class="mb-3"
      >
        {{ format(text.requestWaiting, { group: requested ? groupTitle(requested) : '' }) }}
        <template #append>
          <v-btn variant="text" size="small" class="text-none" :disabled="busy" @click="withdraw">
            {{ text.withdraw }}
          </v-btn>
        </template>
      </v-alert>

      <!-- a leader keeps their own group here: the requests to join it first -->
      <v-btn
        v-for="group of led"
        :key="group.id"
        variant="tonal"
        color="buttons"
        class="text-none mb-3 me-2"
        prepend-icon="mdi-account-star-outline"
        @click="openGroup(group)"
      >
        {{ text.groupILead }}
        <v-badge
          v-if="group.requests?.length"
          :content="group.requests.length"
          color="warning"
          inline
          class="ms-1"
        />
      </v-btn>

      <!-- a group: by the day and the time, by the leader, or by the place -->
      <p class="label mt-2">{{ text.myGroupChange }}</p>
      <v-btn-toggle
        v-model="mode"
        mandatory
        divided
        density="compact"
        color="secondary"
        variant="outlined"
        class="mb-3 modes"
      >
        <v-btn value="time" class="text-none">{{ text.byTime }}</v-btn>
        <v-btn value="leader" class="text-none">{{ text.byLeader }}</v-btn>
        <v-btn value="place" class="text-none">{{ text.byPlace }}</v-btn>
      </v-btn-toggle>

      <div v-if="mode === 'time'" class="d-flex flex-wrap ga-2">
        <v-select
          v-model="weekday"
          :items="weekdayItems"
          :label="text.weekday"
          density="compact"
          hide-details
          class="field"
          @update:model-value="hour = null"
        />
        <v-select
          v-model="hour"
          :items="hourItems"
          :label="text.time"
          :disabled="weekday === null"
          density="compact"
          hide-details
          class="field"
        />
      </div>
      <v-autocomplete
        v-else-if="mode === 'leader'"
        v-model="leader"
        :items="leaders"
        :label="text.leader"
        prepend-inner-icon="$search"
        density="compact"
        hide-details
        clearable
      />
      <v-autocomplete
        v-else
        v-model="place"
        :items="places"
        :label="text.area"
        prepend-inner-icon="$search"
        density="compact"
        hide-details
        clearable
      />

      <!-- the groups found: one is chosen -->
      <v-radio-group v-if="found.length" v-model="chosen" hide-details class="mt-3">
        <v-radio v-for="group of found" :key="group.id" :value="group.id" color="secondary" class="choice">
          <template #label>
            <span class="choice__title">{{ groupTitle(group) }}</span>
            <span class="choice__facts">{{ factsOf(group) }}</span>
            <span v-if="group.description" class="choice__facts">{{ group.description }}</span>
          </template>
        </v-radio>
      </v-radio-group>
      <p v-if="chosenGroup && !chosenGroup.address" class="muted mt-2">{{ text.addressAfter }}</p>
    </template>

    <template v-if="!asking" #actions>
      <DialogButtons
        :confirm-text="text.askToJoin"
        :disabled="busy || !chosenGroup || chosenGroup.mine || chosen === worker.groupRequest?.groupId"
        @cancel="open = false"
        @confirm="asking = chosenGroup"
      />
    </template>

    <GroupDialog v-model="groupDialog" :group-id="openedId" />
  </AppDialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'

import AppDialog from '@/components/AppDialog.vue'
import DialogButtons from '@/components/DialogButtons.vue'
import GroupDialog from '@/components/groups/GroupDialog.vue'
import GroupRow from '@/components/groups/GroupRow.vue'
import JoinGroupForm from '@/components/groups/JoinGroupForm.vue'
import {
  groupTitle,
  hourOf,
  meetsText,
  useGroupsStore,
  WEEK,
  weekdayName,
  type HomeGroup
} from '@/stores/groups'
import { useLanguageStore } from '@/stores/language'
import { useUserStore } from '@/stores/user'
import { useWorkerStore, WorkerError } from '@/stores/worker'
import { localeOf } from '@/utils/dates'
import { format } from '@/utils/format'

/**
 * The home group of the user (anyone signed in): found by the day and the time, by the leader, or by
 * the place, and asked for with a few words about themselves; the leader accepts the request. The user
 * leaves their group here, and a leader keeps their own group from here too.
 */
const open = defineModel<boolean>({ default: false })

const worker = useWorkerStore()
const groups = useGroupsStore()
const user = useUserStore()
const { groups: text, common, publish } = storeToRefs(useLanguageStore())
const locale = computed(() => localeOf(user.lang))

const busy = ref(false)
const error = ref('')
const mode = ref<'time' | 'leader' | 'place'>('time')
const weekday = ref<number | null>(null)
const hour = ref<number | null>(null)
const leader = ref<string | null>(null)
const place = ref<string | null>(null)
const chosen = ref<string | null>(null)
/** the group the user asks to join: the form of the request is open */
const asking = ref<HomeGroup | null>(null)
const leaving = ref(false)

const groupDialog = ref(false)
const openedId = ref<string | null>(null)
function openGroup(group: HomeGroup) {
  openedId.value = group.id
  groupDialog.value = true
}

watch(open, async (value) => {
  if (!value) return
  error.value = ''
  chosen.value = null
  asking.value = null
  leaving.value = false
  busy.value = true
  try {
    await groups.load()
  } catch (cause) {
    error.value = reason(cause)
  } finally {
    busy.value = false
  }
})

const current = computed(
  () => groups.groups.find((group) => group.mine || group.id === worker.homeGroupId) ?? null
)
const requested = computed(
  () => groups.groups.find((group) => group.id === worker.groupRequest?.groupId) ?? null
)
/** the groups the user leads */
const led = computed(() => groups.groups.filter((group) => group.leaderUid && group.leaderUid === user.uid))
const chosenGroup = computed(() => groups.groups.find((group) => group.id === chosen.value) ?? null)

/** the place of a group as the user sees it: its address, or (a reader) its district */
const placeOf = (group: HomeGroup) => group.address || group.area

/** the days with groups, Monday first; the hours of the day chosen */
const weekdayItems = computed(() =>
  WEEK.filter((day) => groups.groups.some((group) => group.weekday === day)).map((day) => ({
    value: day,
    title: weekdayName(day, locale.value)
  }))
)
const hourItems = computed(() =>
  [...new Set(groups.groups.filter((group) => group.weekday === weekday.value).map(hourOf))]
    .filter((item): item is number => item !== null)
    .sort((a, b) => a - b)
    .map((item) => ({ value: item, title: `${item}:00` }))
)
const leaders = computed(() => [...new Set(groups.groups.map((group) => group.leaderName))].sort())
const places = computed(() => [...new Set(groups.groups.map(placeOf).filter(Boolean))].sort())

/** the groups of the day and the hour, of the leader, or at the place */
const found = computed(() => {
  if (mode.value === 'time')
    return weekday.value === null || hour.value === null
      ? []
      : groups.groups.filter((group) => group.weekday === weekday.value && hourOf(group) === hour.value)
  if (mode.value === 'leader')
    return leader.value ? groups.groups.filter((group) => group.leaderName === leader.value) : []
  return place.value ? groups.groups.filter((group) => placeOf(group) === place.value) : []
})
// one group found: chosen at once
watch(found, (list) => (chosen.value = list.length === 1 ? list[0]!.id : null))

const factsOf = (group: HomeGroup) =>
  [meetsText(group, locale.value, text.value.notSet), placeOf(group)].filter(Boolean).join(' · ')

const reason = (cause: unknown) =>
  cause instanceof WorkerError && cause.message !== 'unreachable' ? cause.message : publish.value.unreachable

async function run(action: () => Promise<unknown>) {
  busy.value = true
  error.value = ''
  try {
    await action()
  } catch (cause) {
    error.value = reason(cause)
  } finally {
    busy.value = false
  }
}

const withdraw = () => run(groups.withdraw)
const leave = () =>
  run(async () => {
    await groups.leave()
    leaving.value = false
  })
</script>

<style scoped>
.label {
  font-weight: 600;
  margin-bottom: 8px;
}

.muted {
  color: var(--app-text-muted);
  font-size: 14px;
}

.leave {
  margin: 8px 0 12px;
  padding: 12px;
  border-radius: 8px;
  background: rgba(var(--v-theme-delete), 0.08);
}

.modes {
  height: 40px !important;
  max-width: 100%;
  overflow-x: auto;
}

.field {
  flex: 1 1 180px;
}

.choice :deep(.v-label) {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  opacity: 1;
  padding: 4px 0;
}

.choice__title {
  font-weight: 600;
  color: var(--app-text);
}

.choice__facts {
  font-size: 13px;
  color: var(--app-text-muted);
}
</style>
