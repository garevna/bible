import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'

import type { TopicPost } from '@/utils/topicPost'

import { useUserStore } from './user'
import { useWorkerStore } from './worker'

/** A post of the channel as it was published (see worker/src/news.ts) */
export interface NewsItem {
  id: string
  kind: 'note' | 'topic' | 'image'
  title: string
  post: TopicPost
  authorName: string
  publishedBy: string
  publishedAt: number
  /** 'YYYY-MM-DD', the day of Kyiv */
  day: string
}

export interface NewsDay {
  day: string
  count: number
}

/** when the user last saw the news on this device (ms) */
const READ_KEY = 'news-read-at'
/** the days and the news last seen: shown at once, and without the network */
const CACHE_KEY = 'news-cache'
/** the days kept with their news */
const CACHED_DAYS = 7

interface Cache {
  days: NewsDay[]
  items: Record<string, NewsItem[]>
}

function readCache(): Cache {
  try {
    const cache = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null') as Cache | null
    return cache?.days && cache.items ? cache : { days: [], items: {} }
  } catch {
    return { days: [], items: {} }
  }
}

function writeCache(cache: Cache) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(cache))
  } catch {
    // full: the news come from the network next time
  }
}

/** «Новини»: the posts of the channel by days; the new ones counted for the badge */
export const useNewsStore = defineStore('news', () => {
  const worker = useWorkerStore()
  const user = useUserStore()

  const cache = readCache()
  const days = ref<NewsDay[]>(cache.days)
  /** the day shown */
  const day = ref<string | null>(cache.days[0]?.day ?? null)
  const items = ref<NewsItem[]>(day.value ? (cache.items[day.value] ?? []) : [])
  const unread = ref(0)
  const loading = ref(false)
  /** the worker did not answer: what was kept is shown */
  const offline = ref(false)
  const latestAt = ref<number | null>(null)

  const readAt = () => Number(localStorage.getItem(READ_KEY) || 0)

  /** the last load: the page opened right after signing in does not ask again */
  let loadedAt = 0
  let loaded: Promise<void> = Promise.resolve()

  /** the days with news, and how many are new; the last day's news at once */
  function load(force = false) {
    if (!user.signed || (!force && Date.now() - loadedAt < 60_000)) return loaded
    loadedAt = Date.now()
    loaded = fetchDays()
    return loaded
  }

  /** resolved once the news asked last came (or failed) */
  const whenLoaded = () => loaded

  async function fetchDays() {
    loading.value = true
    try {
      const since = readAt()
      const answer = await worker.request<{
        days: NewsDay[]
        latestAt: number | null
        unread: number | null
      }>('GET', `/news${since ? `?since=${since}` : ''}`)
      days.value = answer.days
      latestAt.value = answer.latestAt
      // the first visit: the news of the last day are the new ones
      unread.value = since ? (answer.unread ?? 0) : (answer.days[0]?.count ?? 0)
      offline.value = false
      if (!day.value || !days.value.some((item) => item.day === day.value))
        day.value = days.value[0]?.day ?? null
      if (day.value) await open(day.value)
    } catch {
      offline.value = true
    } finally {
      loading.value = false
    }
  }

  /** The news of a day: kept ones at once, then the ones of the worker */
  async function open(value: string) {
    day.value = value
    const kept = readCache().items[value]
    if (kept) items.value = kept
    try {
      const answer = await worker.request<{ items: NewsItem[] }>('GET', `/news/${value}`)
      if (day.value !== value) return
      items.value = answer.items
      offline.value = false
      keep(value, answer.items)
    } catch {
      offline.value = true
      if (!kept) items.value = []
    }
  }

  /** the days and the news of the last days, kept on the device */
  function keep(value: string, list: NewsItem[]) {
    const cached = readCache()
    const recent = days.value.slice(0, CACHED_DAYS).map((item) => item.day)
    const kept = Object.fromEntries(
      Object.entries({ ...cached.items, [value]: list }).filter(([key]) => recent.includes(key))
    )
    writeCache({ days: days.value, items: kept })
  }

  /** The user saw the last news: none are new */
  function markRead() {
    const at = latestAt.value ?? Date.now()
    localStorage.setItem(READ_KEY, String(at))
    unread.value = 0
  }

  /** A post taken out of the news (the ones who publish; the channel keeps it) */
  async function remove(item: NewsItem) {
    await worker.request('DELETE', `/news/${item.id}`)
    items.value = items.value.filter((other) => other.id !== item.id)
    days.value = days.value
      .map((other) => (other.day === item.day ? { ...other, count: other.count - 1 } : other))
      .filter((other) => other.count > 0)
    keep(item.day, items.value)
  }

  /** the last day is shown: its news are read */
  const onLastDay = computed(() => Boolean(day.value) && day.value === days.value[0]?.day)

  // a user who signs in sees their badge; one who signs out leaves nothing
  watch(
    () => user.uid,
    (uid) => {
      if (uid) load(true)
      else unread.value = 0
    },
    { immediate: true }
  )

  return { days, day, items, unread, loading, offline, onLastDay, load, whenLoaded, open, markRead, remove }
})
