<template>
  <AppDialog v-model="open" :title="text.plan" icon="mdi-format-list-numbered" max-width="720">
    <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mb-4">{{ error }}</v-alert>

    <!-- the usual plan, or the plan of this day only (a feast, guests) -->
    <v-btn-toggle
      v-if="serviceDay?.service.weekdays"
      v-model="scope"
      mandatory
      density="compact"
      color="secondary"
      variant="outlined"
      divided
      class="mb-2"
      @update:model-value="fill"
    >
      <v-btn value="usual" class="text-none">{{ text.usualPlan }}</v-btn>
      <v-btn value="day" class="text-none">{{ text.dayPlan }}</v-btn>
    </v-btn-toggle>
    <p v-if="serviceDay?.service.weekdays" class="hint mb-4">{{ text.planScopeHint }}</p>

    <div v-for="(item, index) of items" :key="index" class="plan-line">
      <TimeField
        v-model="item.time"
        :label="text.planTime"
        density="compact"
        hide-details
        clearable
        class="plan-line__time"
      />
      <v-text-field
        v-model="item.what"
        :label="text.planWhat"
        density="compact"
        hide-details
        class="plan-line__what"
      />
      <v-text-field
        v-model="item.who"
        :label="text.planWho"
        density="compact"
        hide-details
        class="plan-line__who"
      />
      <div class="plan-line__actions">
        <ButtonTooltip
          icon="mdi-arrow-up"
          :text="text.moveUp"
          :disabled="index === 0"
          @click="move(index, -1)"
        />
        <ButtonTooltip icon="$delete" :text="common.delete" color="delete" @click="items.splice(index, 1)" />
      </div>
    </div>
    <v-btn
      variant="text"
      color="secondary"
      prepend-icon="mdi-plus"
      class="text-none"
      @click="items.push({ time: '', what: '', who: '' })"
    >
      {{ text.addPlanLine }}
    </v-btn>

    <template #actions>
      <v-btn
        v-if="scope === 'day' && serviceDay?.ownPlan"
        variant="text"
        color="secondary"
        class="text-none mr-auto"
        @click="backToUsual"
      >
        {{ text.backToUsual }}
      </v-btn>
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
import ButtonTooltip from '@/components/ButtonTooltip.vue'
import DialogButtons from '@/components/DialogButtons.vue'
import TimeField from '@/components/TimeField.vue'
import { useLanguageStore } from '@/stores/language'
import { useScheduleStore, type PlanItem, type ServiceDay } from '@/stores/schedule'
import { WorkerError } from '@/stores/worker'
import { format } from '@/utils/format'

/** The plan of a service: the usual one, or the one of a day; its pastor makes it */
const open = defineModel<boolean>({ default: false })
const props = defineProps<{ serviceDay: ServiceDay | null }>()

const schedule = useScheduleStore()
const { calendar: text, common, publish } = storeToRefs(useLanguageStore())

const scope = ref<'usual' | 'day'>('usual')
const items = ref<PlanItem[]>([])
const busy = ref(false)
const error = ref('')

/** the lines of the plan chosen: of the day (else the usual ones), or the usual ones */
function fill() {
  const serviceDay = props.serviceDay
  if (!serviceDay) return
  const from = scope.value === 'day' && serviceDay.ownPlan ? serviceDay.plan : serviceDay.usual
  items.value = (from?.items ?? [{ time: serviceDay.service.time, what: '', who: '' }]).map((item) => ({
    ...item
  }))
}

watch(open, (value) => {
  if (!value || !props.serviceDay) return
  error.value = ''
  // a single service has one plan: of its day
  scope.value = props.serviceDay.ownPlan || !props.serviceDay.service.weekdays ? 'day' : 'usual'
  fill()
})

const move = (index: number, by: number) => {
  const [item] = items.value.splice(index, 1)
  items.value.splice(index + by, 0, item!)
}

const filled = computed(() => items.value.filter((item) => item.what.trim()))
const ready = computed(() => filled.value.length > 0)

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
    schedule.savePlan(
      props.serviceDay!.service.id,
      scope.value === 'day' ? props.serviceDay!.day : '',
      filled.value.map((item) => ({ time: item.time ?? '', what: item.what.trim(), who: item.who.trim() }))
    )
  )

/** the day takes the usual plan again */
const backToUsual = () =>
  run(() => schedule.savePlan(props.serviceDay!.service.id, props.serviceDay!.day, []))
</script>

<style scoped>
.plan-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 8px 0;
  border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}

.plan-line__time {
  flex: 0 0 120px;
}

.plan-line__what {
  flex: 2 1 200px;
}

.plan-line__who {
  flex: 1 1 160px;
}

.plan-line__actions {
  display: flex;
}

.hint {
  color: var(--app-text-muted);
  font-size: 14px;
}
</style>
