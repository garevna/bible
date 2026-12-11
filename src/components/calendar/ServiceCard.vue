<template>
  <section class="service">
    <header class="service__head">
      <div class="time">{{ service.time }}</div>
      <div class="flex-grow-1 min-width-0">
        <div class="service__title">{{ service.title }}</div>
        <div class="details">
          <LocationLink v-if="service.location" :location="service.location" />
          <span>{{ text.pastorOf }}: {{ service.pastorName }}</span>
        </div>
        <!-- all who serve gather before it -->
        <p v-if="serviceDay.gathering" class="gathering">
          <v-icon icon="mdi-hands-pray" size="small" color="secondary" />
          {{ format(text.gatheringAt, { time: serviceDay.gathering }) }}
          <template v-if="service.gatherNote"> — {{ service.gatherNote }}</template>
        </p>
      </div>
      <ButtonTooltip
        v-if="schedule.leadsService(service)"
        icon="mdi-pencil-outline"
        :text="text.editService"
        color="secondary"
        @click="emit('edit', service)"
      />
    </header>

    <!-- the plan: everyone who serves sees it, the pastor of the place makes it -->
    <div class="plan">
      <div class="d-flex align-center ga-2">
        <p class="plan__title">
          {{ text.plan }}
          <v-chip v-if="serviceDay.ownPlan" size="x-small" color="secondary" variant="tonal" class="ml-1">
            {{ text.dayPlan }}
          </v-chip>
        </p>
        <v-spacer />
        <v-btn
          v-if="schedule.leadsService(service)"
          size="small"
          variant="text"
          color="secondary"
          class="text-none"
          prepend-icon="mdi-format-list-numbered"
          @click="emit('plan', serviceDay)"
        >
          {{ serviceDay.plan ? text.editPlan : text.makePlan }}
        </v-btn>
      </div>
      <ol v-if="serviceDay.plan" class="plan__lines">
        <li v-for="(item, index) of serviceDay.plan.items" :key="index" class="plan__line">
          <span class="plan__time">{{ item.time }}</span>
          <span class="plan__body">
            <span class="plan__what">{{ item.what }}</span>
            <span v-if="item.who" class="plan__who">{{ item.who }}</span>
          </span>
        </li>
      </ol>
      <p v-else class="hint">{{ text.noPlan }}</p>
    </div>

    <!-- the teams of the ministries at it -->
    <div class="teams">
      <slot />
      <p v-if="!serviceDay.teams.length" class="hint">{{ text.noTeams }}</p>
      <v-btn
        v-if="schedule.canCreate"
        size="small"
        variant="tonal"
        color="buttons"
        class="text-none"
        prepend-icon="mdi-account-multiple-plus-outline"
        @click="emit('team', service)"
      >
        {{ text.addTeam }}
      </v-btn>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'

import ButtonTooltip from '@/components/ButtonTooltip.vue'
import LocationLink from '@/components/calendar/LocationLink.vue'
import { useLanguageStore } from '@/stores/language'
import { useScheduleStore, type Service, type ServiceDay } from '@/stores/schedule'
import { format } from '@/utils/format'

/** A day of a service: when and where, the gathering, the plan, and the teams of the ministries (the slot) */
const props = defineProps<{ serviceDay: ServiceDay }>()
const emit = defineEmits<{ edit: [service: Service]; plan: [day: ServiceDay]; team: [service: Service] }>()

const schedule = useScheduleStore()
const { calendar: text } = storeToRefs(useLanguageStore())

const service = computed(() => props.serviceDay.service)
</script>

<style scoped>
.service {
  border: 1px solid rgba(var(--v-theme-secondary), 0.4);
  border-radius: 12px;
  padding: 12px;
  margin-bottom: 16px;
}

.service__head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.time {
  font-size: 18px;
  font-weight: 600;
  color: rgb(var(--v-theme-secondary));
  min-width: 48px;
}

.service__title {
  font-size: 18px;
  font-weight: 600;
}

.details {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  font-size: 14px;
  color: var(--app-text-muted);
}

.gathering {
  margin: 4px 0 0;
  font-size: 14px;
}

.plan {
  margin: 12px 0;
  padding: 8px 12px;
  border-radius: 8px;
  background: rgba(var(--v-theme-secondary), 0.06);
}

.plan__title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

.plan__lines {
  list-style: none;
  margin: 4px 0 0;
  padding: 0;
}

.plan__line {
  display: flex;
  gap: 12px;
  padding: 4px 0;
  font-size: 14px;
}

.plan__time {
  flex: 0 0 48px;
  font-weight: 600;
}

/* what, and who leads it: on the right, or below on a phone */
.plan__body {
  flex: 1 1 auto;
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0 12px;
  min-width: 0;
}

.plan__who {
  color: var(--app-text-muted);
}

.teams {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
}

.teams > :deep(.occurrence) {
  align-self: stretch;
}

.hint {
  color: var(--app-text-muted);
  font-size: 14px;
  margin: 0;
}
</style>
