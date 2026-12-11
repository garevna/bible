import { computed, shallowRef } from 'vue'
import { defineStore } from 'pinia'

import { useUserStore } from './user'
import { useWorkerStore } from './worker'

/** A marathon of prayer (see worker/src/marathons.ts): hour after hour, usually a day and a night */
export interface Marathon {
  id: string
  title: string
  /** the day it begins, and the hour 'HH:00' */
  day: string
  start: string
  hours: number
  /** the helpers of an hour */
  helpers: number
  note: string
  responsibleUid: string
  responsibleName: string
}

export type MarathonDraft = Omit<Marathon, 'id' | 'responsibleName'>

export type MarathonRole = 'pastor' | 'helper' | 'stream'

export interface HourRole {
  hour: number
  role: MarathonRole
  place: number
  uid: string
  name: string
  declined: boolean
}

/** Somebody who prays some hours, first to last (the numbers of the hours from the start) */
export interface Person {
  id: string
  name: string
  phone: string
  uid: string | null
  first: number
  last: number
  addedBy: string | null
}

export interface Stream {
  hour: number
  url: string
  byName: string
  postedAt: number
}

/** A marathon as the user sees it: the times of its hours, its roles, how many pray each hour */
export interface MarathonView extends Marathon {
  /** "22:00–23:00" of each hour */
  labels: string[]
  roles: HourRole[]
  streams: Stream[]
  counts: number[]
  /** how many signed up */
  total: number
  /** the hours the user signed up for */
  mine: Person[]
  /** the people the user may see with their phones: all of them for the organizers, the ones of
   * their hours for the pastors and helpers */
  people: Person[]
  /** the user organizes it */
  organizes: boolean
}

/** The marathon of the open form (no sign in) */
export interface OpenMarathon {
  id: string
  title: string
  day: string
  start: string
  hours: number
  note: string
  labels: string[]
}

/** The days a marathon goes over: from the day it begins, as many as its hours take */
export function daysOfMarathon(marathon: Pick<Marathon, 'day' | 'start' | 'hours'>): string[] {
  const begins = Number(marathon.start.slice(0, 2))
  const count = Math.ceil((begins + marathon.hours) / 24)
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(`${marathon.day}T12:00:00Z`)
    date.setUTCDate(date.getUTCDate() + index)
    return date.toISOString().slice(0, 10)
  })
}

/** The marathons of prayer: what the calendar shows, planning them, signing up */
export const useMarathonsStore = defineStore('marathons', () => {
  const worker = useWorkerStore()
  const user = useUserStore()

  const marathons = shallowRef<MarathonView[]>([])

  /** the marathons that go on a day */
  const onDay = (day: string) => marathons.value.filter((item) => daysOfMarathon(item).includes(day))

  /** the user may create marathons: the planners and the leaders */
  const canCreate = computed(() => worker.manages('schedule') || worker.leads.length > 0)

  /** the roles of the user that wait for them */
  const myRoles = (marathon: MarathonView) =>
    marathon.roles.filter((role) => role.uid === user.uid && !role.declined)

  async function load() {
    marathons.value =
      (await worker.request<{ marathons?: MarathonView[] }>('GET', '/marathons')).marathons ?? []
  }

  const path = (id: string) => `/marathons/${encodeURIComponent(id)}`

  async function save(draft: MarathonDraft, id?: string) {
    const { marathon } = await worker.request<{ marathon: Marathon }>(
      id ? 'PUT' : 'POST',
      id ? path(id) : '/marathons',
      draft
    )
    await load()
    return marathon
  }

  async function remove(id: string) {
    await worker.request('DELETE', path(id))
    await load()
  }

  /** an action, then the marathons again */
  async function act(method: 'POST' | 'PUT' | 'DELETE', url: string, body?: Record<string, unknown>) {
    const answer = await worker.request<Record<string, unknown>>(method, url, body)
    await load()
    return answer
  }

  /** gives a role of an hour (null takes it) */
  const setRole = (id: string, hour: number, role: MarathonRole, place: number, uid: string | null) =>
    act('PUT', `${path(id)}/roles`, { hour, role, place, uid })
  /** the user cannot take their role */
  const decline = (id: string, role: Pick<HourRole, 'hour' | 'role' | 'place'>) =>
    act('POST', `${path(id)}/decline`, { hour: role.hour, role: role.role, place: role.place })
  /** the user signs up (self), or an organizer writes somebody who called */
  const addPerson = (
    id: string,
    person: { name?: string; phone?: string; first: number; last: number },
    self: boolean
  ) => act('POST', `${path(id)}/people`, { ...person, self })
  const removePerson = (id: string, personId: string) =>
    act('DELETE', `${path(id)}/people/${encodeURIComponent(personId)}`)
  /** the link of the stream of an hour goes to the channel of the church */
  const postStream = (id: string, hour: number, url: string) =>
    act('POST', `${path(id)}/stream`, { hour, url })

  /** the open form: the marathon, and signing up, without the app */
  const openMarathon = async (id: string) =>
    (await worker.requestOpen<{ marathon: OpenMarathon }>('GET', `/public${path(id)}`)).marathon
  const signUpOpen = (
    id: string,
    person: { name: string; phone: string; first: number; last: number; website: string }
  ) => worker.requestOpen('POST', `/public${path(id)}/signup`, person)

  /** the link of the open form, to send around */
  const formLink = (id: string) => `${location.origin}${location.pathname}?marathon=${encodeURIComponent(id)}`

  return {
    marathons,
    onDay,
    canCreate,
    myRoles,
    load,
    save,
    remove,
    setRole,
    decline,
    addPerson,
    removePerson,
    postStream,
    openMarathon,
    signUpOpen,
    formLink
  }
})
