<template>
  <!-- the request to join a group: what the user gives, why each is asked, and the consent -->
  <div class="join">
    <p class="join__title">{{ text.askTitle }}: {{ groupTitle(group) }}</p>
    <p v-if="worker.homeGroupId" class="muted">{{ text.moveHint }}</p>
    <v-alert v-if="error" type="error" variant="tonal" density="compact">{{ error }}</v-alert>

    <v-text-field
      v-model="name"
      :label="text.formName"
      :disabled="busy"
      maxlength="120"
      density="compact"
      hide-details
    />

    <div>
      <DateField
        v-model="birthday"
        :label="text.formBirthday"
        :disabled="busy"
        pick-year
        clearable
        density="compact"
        hide-details
      />
      <p class="hint">{{ text.formBirthdayWhy }}</p>
    </div>

    <div>
      <PhoneInput v-model="phone" v-model:valid="phoneValid" :disabled="busy" />
      <p class="hint">{{ text.formPhoneWhy }}</p>
    </div>

    <v-textarea
      v-model="about"
      :label="text.formAbout"
      :hint="text.formAboutHint"
      :disabled="busy"
      persistent-hint
      maxlength="500"
      rows="2"
      auto-grow
      density="compact"
    />

    <v-checkbox v-model="consent" :disabled="busy" color="secondary" density="compact" hide-details>
      <template #label>
        <span class="consent">{{ text.consent }}</span>
      </template>
    </v-checkbox>

    <div class="join__buttons">
      <v-btn variant="text" class="text-none" :disabled="busy" @click="emit('cancel')">
        {{ common.cancel }}
      </v-btn>
      <v-btn
        color="secondary"
        variant="flat"
        class="text-none"
        prepend-icon="mdi-send-outline"
        :loading="busy"
        :disabled="!ready"
        @click="send"
      >
        {{ text.sendRequest }}
      </v-btn>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { storeToRefs } from 'pinia'

import DateField from '@/components/DateField.vue'
import PhoneInput from '@/components/PhoneInput.vue'
import { groupTitle, useGroupsStore, type HomeGroup } from '@/stores/groups'
import { useLanguageStore } from '@/stores/language'
import { useUserStore } from '@/stores/user'
import { useWorkerStore, WorkerError } from '@/stores/worker'

/**
 * The request to join a home group (or to move to it): a name, and if the user wishes, the birthday,
 * a number and a few words; the leader and the pastors see them, with the consent of the user.
 */
const props = defineProps<{ group: HomeGroup }>()
const emit = defineEmits<{ sent: []; cancel: [] }>()

const groups = useGroupsStore()
const worker = useWorkerStore()
const user = useUserStore()
const { groups: text, common, publish } = storeToRefs(useLanguageStore())

const name = ref(user.displayName.includes('@') ? '' : user.displayName)
const birthday = ref<string | null>(null)
const phone = ref(worker.phone ?? '')
const phoneValid = ref(Boolean(worker.phone))
const about = ref('')
const consent = ref(false)
const busy = ref(false)
const error = ref('')

const ready = computed(
  () => !busy.value && consent.value && Boolean(name.value.trim()) && (!phone.value || phoneValid.value)
)

async function send() {
  busy.value = true
  error.value = ''
  try {
    await groups.ask(props.group.id, {
      name: name.value.trim(),
      birthday: birthday.value || null,
      phone: phone.value || null,
      about: about.value.trim()
    })
    emit('sent')
  } catch (cause) {
    error.value =
      cause instanceof WorkerError && cause.message !== 'unreachable'
        ? cause.message
        : publish.value.unreachable
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.join {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 12px;
}

.join__title {
  font-weight: 600;
}

.muted,
.hint {
  color: var(--app-text-muted);
  font-size: 13px;
}

.hint {
  margin-top: 4px;
}

.consent {
  font-size: 14px;
  line-height: 1.4;
  color: var(--app-text);
}

.join__buttons {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
