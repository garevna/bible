import { computed, ref } from 'vue'
import { defineStore } from 'pinia'

import { footerMenu, minePages } from '@/configs'
import type { Page } from '@/types'

import { useContentStore } from './content'
import { useKeywordsStore } from './keywords'
import { useNotesStore } from './notes'
import { useTopicsStore } from './topics'
import { useUserStore } from './user'

export const useAppStore = defineStore('app', () => {
  const viewportWidth = ref(window.innerWidth)
  const viewportHeight = ref(window.innerHeight)

  const page = ref<Page | null>(null)

  /** number of running operations; the progress bar is shown while it is above zero */
  const pending = ref(0)
  const progress = computed(() => pending.value > 0)

  const currentView = computed(() => footerMenu.find((item) => item.value === page.value)?.component ?? null)

  function changeViewport() {
    viewportWidth.value = window.innerWidth
    viewportHeight.value = window.innerHeight
  }

  /** Runs an async operation with the progress bar on; errors are logged, and rethrown on request */
  async function withProgress<T>(
    operation: () => Promise<T>,
    { rethrow = false } = {}
  ): Promise<T | undefined> {
    pending.value++
    try {
      return await operation()
    } catch (error) {
      if (rethrow) throw error
      console.error(error)
      return undefined
    } finally {
      pending.value--
    }
  }

  function switchPage(value: Page) {
    page.value = value
  }

  async function initPage(value: Page) {
    switch (value) {
      case 'topic':
        await useTopicsStore().initTopic()
        break
      case 'topics':
        await useTopicsStore().getTopics()
        break
      case 'notes':
        await useNotesStore().init()
        break
      case 'keywords':
        await useKeywordsStore().getFullList()
        break
    }
    switchPage(value)
  }

  async function setPage(value: Page) {
    localStorage.setItem('page', value)
    // «Моє» opens the one of its pages seen last
    if (minePages.includes(value)) localStorage.setItem('mine-page', value)
    await initPage(value)
  }

  async function init() {
    const user = useUserStore()
    const content = useContentStore()

    // The Bible is in IndexedDB and is shown without waiting for the network. Signing in goes on
    // meanwhile: it asks the servers of Firebase, which took seconds on a slow connection and
    // longer offline, while the screen stayed empty.
    user.restoreSettings()
    const signingIn = user.initUser().catch((error) => console.error(error))

    content.initOptions()
    const translation = user.translation
    await content.initContent()

    // Someone signed in on this device: «Новини» first (the ones kept on the device at once, the new
    // ones once signed in). A guest: the Bible.
    await initPage(user.signedBefore() ? 'news' : 'bible')

    await signingIn

    // the profile keeps the translation chosen on another device
    if (user.translation !== translation) await content.initContent()
    // signed out meanwhile (on another device, or the session ended): the Bible
    if (!user.signed && page.value !== 'bible') await initPage('bible')
    // the highlights of the signed in user, and the text of another translation
    else if (user.signed || user.translation !== translation) await content.getChapterContent()
  }

  return {
    viewportWidth,
    viewportHeight,
    page,
    progress,
    currentView,
    changeViewport,
    withProgress,
    switchPage,
    initPage,
    setPage,
    init
  }
})
