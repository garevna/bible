<template>
  <span v-if="user.signed" class="d-flex align-center">
    <!--
      the avatar opens the menu of the user: the number, Telegram, the photo, signing out
      (the calendar, the messages and the rest of the servants: «Служіння» at the bottom); there is no profile page
    -->
    <v-menu location="bottom end">
      <template #activator="{ props: menu }">
        <v-tooltip :text="user.displayName">
          <template #activator="{ props: tooltip }">
            <button
              v-bind="{ ...menu, ...tooltip }"
              type="button"
              class="avatar-button mr-2"
              :aria-label="user.displayName"
            >
              <!-- a minister without a mobile number, or a leader with requests to join their group: a mark -->
              <v-badge :model-value="worker.needsPhone || worker.groupRequests > 0" dot color="warning">
                <v-avatar size="36" color="secondary" class="user-avatar">
                  <!-- Google photos are not shown to pages that send a referrer -->
                  <img
                    v-if="user.avatar && !broken"
                    :src="user.avatar"
                    alt=""
                    referrerpolicy="no-referrer"
                    class="avatar-image"
                    @error="broken = true"
                  />
                  <span v-else class="initials">{{ user.initials }}</span>
                </v-avatar>
              </v-badge>
            </button>
          </template>
        </v-tooltip>
      </template>

      <v-list density="compact" bg-color="homefone" min-width="220">
        <v-list-item :title="user.displayName" :subtitle="user.userName ? (user.email ?? '') : ''" />
        <v-divider />
        <!-- the calendar, the messages and the posts of the servants: «Служіння» at the bottom -->
        <!-- the app on the home screen of the phone, until it is there -->
        <v-list-item
          v-if="!installed"
          :prepend-icon="phone ? 'mdi-cellphone-arrow-down' : 'mdi-monitor-arrow-down'"
          :title="phone ? header.installTitle : header.installTitleDesktop"
          @click="installDialog = true"
        />
        <!-- a reader asks for the status of a servant -->
        <v-list-item
          v-if="worker.calendar && worker.role === READER"
          prepend-icon="mdi-account-arrow-up-outline"
          :title="header.requestTitle"
          :subtitle="worker.statusRequestAt ? header.requestWaiting : ''"
          @click="worker.statusRequestOpen = true"
        />
        <!-- the home group of the user (anyone); a leader: the requests to join their group -->
        <v-list-item
          prepend-icon="mdi-home-account"
          :title="groupsText.myGroup"
          @click="worker.homeGroupOpen = true"
        >
          <template v-if="worker.groupRequests" #append>
            <v-badge :content="worker.groupRequests" color="warning" inline />
          </template>
        </v-list-item>
        <!-- a pastor away: the approvals go to other pastors -->
        <v-list-item
          v-if="worker.rights.approveMaterials"
          prepend-icon="mdi-account-switch-outline"
          :title="header.forwardMenu"
          @click="forwardDialog = true"
        />
        <v-list-item
          v-if="worker.canReceive"
          prepend-icon="mdi-cellphone"
          :title="header.myPhone"
          :subtitle="worker.phone ?? ''"
          :base-color="worker.needsPhone ? 'warning' : undefined"
          @click="phoneDialog = true"
        />
        <!-- the service bot: invitations with buttons and the messages in private in Telegram -->
        <template v-if="worker.serviceBot">
          <v-list-item
            v-if="worker.telegramLinked"
            prepend-icon="mdi-send-check-outline"
            :title="header.telegramLinked"
            :subtitle="header.telegramUnlink"
            base-color="secondary"
            @click="worker.unlinkTelegram()"
          />
          <v-list-item
            v-else
            prepend-icon="mdi-send-outline"
            :title="header.telegramLink"
            :subtitle="header.telegramLinkHint"
            @click="linkTelegram"
          />
        </template>
        <v-list-item prepend-icon="mdi-image-edit" :title="header.changePhoto" @click="uploadPhoto" />
        <v-divider />
        <v-list-item prepend-icon="$signOut" :title="header.signOut" @click="user.signOut()" />
      </v-list>
    </v-menu>

    <v-snackbar v-model="failed" color="error" timeout="4000">{{ header.photoFailed }}</v-snackbar>
    <v-snackbar v-model="telegramNote" :color="telegramFailed ? 'error' : 'secondary'" timeout="6000">
      {{ telegramFailed ? header.telegramFailed : header.telegramStart }}
    </v-snackbar>

    <PhoneDialog v-model="phoneDialog" :number="worker.phone" :submit="worker.setMyPhone" />
    <HomeGroupDialog v-model="worker.homeGroupOpen" />
    <ForwardDialog v-model="forwardDialog" />
    <InstallDialog v-model="installDialog" />

    <!-- unread messages: seen at once (the messages are in «Служіння» at the bottom) -->
    <v-tooltip v-if="worker.unread > 0 && app.page !== 'messages'" :text="messagesText.title">
      <template #activator="{ props: tooltip }">
        <v-btn v-bind="tooltip" icon :aria-label="messagesText.title" @click="app.setPage('messages')">
          <v-badge :content="worker.unread" color="warning" floating>
            <v-icon icon="mdi-message-arrow-right" size="26" />
          </v-badge>
        </v-btn>
      </template>
    </v-tooltip>
  </span>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { storeToRefs } from 'pinia'

import PhoneDialog from '@/components/PhoneDialog.vue'
import HomeGroupDialog from '@/components/groups/HomeGroupDialog.vue'
import ForwardDialog from '@/components/user/ForwardDialog.vue'
import InstallDialog from '@/components/user/InstallDialog.vue'
import { usePostsStore } from '@/stores/posts'
import { installed, onPhone } from '@/utils/install'
import { useAppStore } from '@/stores/app'
import { useLanguageStore } from '@/stores/language'
import { useUserStore } from '@/stores/user'
import { READER, useWorkerStore } from '@/stores/worker'
import { pickImageFile, resizeImage } from '@/utils/image'

const app = useAppStore()
const user = useUserStore()
const worker = useWorkerStore()
const { groups: groupsText, header, messages: messagesText } = storeToRefs(useLanguageStore())

/** the photo could not be loaded: show the initials instead */
const broken = ref(false)
watch(
  () => user.avatar,
  () => (broken.value = false)
)

const failed = ref(false)

/** a minister without a mobile number is asked for it once a session, the mark on the avatar stays */
const phoneDialog = ref(false)
const forwardDialog = ref(false)
const installDialog = ref(false)
/** a phone: the app goes onto its home screen; a computer: into its own window */
const phone = onPhone()

/** the posts of the channel: what waits for the user (to approve, to publish, to prepare) */
const posts = usePostsStore()
watch(
  () => worker.canReceive,
  (serves) => serves && posts.load().catch(() => undefined),
  { immediate: true }
)
let asked = false
watch(
  () => worker.needsPhone,
  (needed) => {
    if (!needed || asked) return
    asked = true
    phoneDialog.value = true
  },
  { immediate: true }
)

/**
 * Telegram is linked in the bot: a new tab opens it with a one-time link (opened at once, so the browser
 * does not block it); back in the app, the worker says whether it is linked
 */
const telegramNote = ref(false)
const telegramFailed = ref(false)
async function linkTelegram() {
  const tab = window.open('', '_blank')
  telegramFailed.value = false
  try {
    const url = await worker.telegramLink()
    if (tab) tab.location.href = url
    else window.location.href = url
    window.addEventListener('focus', () => worker.loadRole(), { once: true })
  } catch {
    tab?.close()
    telegramFailed.value = true
  }
  telegramNote.value = true
}

/** a small square photo goes into the profile, so it loads fast and offline too */
async function uploadPhoto() {
  const file = await pickImageFile()
  if (!file) return
  try {
    await user.updateUserAvatar(await resizeImage(file, { size: 128, square: true }))
  } catch {
    failed.value = true
  }
}
</script>

<style scoped>
.user-avatar {
  border: solid 2px #fffc;
}

.avatar-button {
  border-radius: 50%;
  cursor: pointer;
}

.avatar-image {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.initials {
  font-size: 14px;
  font-weight: 600;
  color: var(--app-on-primary);
}
</style>
