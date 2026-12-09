import { ref } from 'vue'
import { defineStore } from 'pinia'

import { useUserStore } from '@/stores/user'
import { useWorkerStore } from '@/stores/worker'

/** A member of a home group: the birthday and the note are seen by the leader only (see worker/src/groups.ts) */
export interface GroupMember {
  id: string
  name: string
  /** 'YYYY-MM-DD', or '--MM-DD' without the year */
  birthday: string | null
  /** the leader's */
  note: string
  /** a user of the app the leader accepted: their name and birthday are their own */
  uid?: string
  /** what they gave in their request (the leader sees it) */
  phone?: string | null
  about?: string
}

/** what a user gives to join a group */
export interface GroupRequestForm {
  name: string
  /** 'YYYY-MM-DD', or '--MM-DD' without the year */
  birthday: string | null
  phone: string | null
  about: string
}

/** a request to join a group, as its leader sees it */
export interface GroupRequest extends GroupRequestForm {
  uid: string
  groupId: string
  createdAt: number
}

/** A home group: it meets once a week at its place; its leader keeps it */
export interface HomeGroup {
  id: string
  name: string
  /** a user of the app (who keeps the group); '' in a group made before that was required */
  leaderUid: string
  leaderName: string
  /** its leader is not a user of the app (yet): the administrators choose one */
  unregistered?: boolean
  /** the district or the town: what everyone sees */
  area: string
  /** for the servants and the members (a reader who is not in the group gets '') */
  address: string
  lat?: number
  lng?: number
  /** 0 Sunday … 6 Saturday */
  weekday: number | null
  time: string
  description: string
  members: GroupMember[]
  meetingNote: string
  /** the user sees it whole: its leader, or a supervisor */
  own: boolean
  /** the user is in it */
  mine?: boolean
  /** the requests to join it: for its leader */
  requests?: GroupRequest[]
}

export type GroupsVisibility = 'servants' | 'admins'

/** the days of the week, Monday first (0 is Sunday) */
export const WEEK = [1, 2, 3, 4, 5, 6, 0]

/** "понеділок" (or "пн") of 0 Sunday … 6 Saturday */
export const weekdayName = (day: number, locale: string, style: 'long' | 'short' = 'long') =>
  // 2024-01-07 was a Sunday
  new Intl.DateTimeFormat(locale, { weekday: style }).format(new Date(2024, 0, 7 + day))

/** a group is known by its leader; its name, when it has one */
export const groupTitle = (group: Pick<HomeGroup, 'name' | 'leaderName'>) =>
  group.name ? `${group.name} · ${group.leaderName}` : group.leaderName

/** "понеділок, 18:30", or the words for no day */
export const meetsText = (group: Pick<HomeGroup, 'weekday' | 'time'>, locale: string, notSet: string) =>
  group.weekday === null
    ? notSet
    : `${weekdayName(group.weekday, locale)}${group.time ? `, ${group.time}` : ''}`

/** the hour a group meets at: 18 of '18:30' */
export const hourOf = (group: Pick<HomeGroup, 'time'>) => (group.time ? Number(group.time.slice(0, 2)) : null)

/** what the leader of a group changes */
export type GroupChange = Partial<
  Pick<
    HomeGroup,
    | 'area'
    | 'address'
    | 'weekday'
    | 'time'
    | 'description'
    | 'members'
    | 'meetingNote'
    | 'name'
    | 'leaderUid'
    | 'leaderName'
  >
> & {
  /** null: the point on the map is taken away */
  lat?: number | null
  lng?: number | null
}

export const useGroupsStore = defineStore('groups', () => {
  const worker = useWorkerStore()
  const user = useUserStore()

  const groups = ref<HomeGroup[]>([])
  const visibility = ref<GroupsVisibility>('servants')
  /** the user creates the groups and gives their leaders */
  const manage = ref(false)
  const loaded = ref(false)

  async function load() {
    const answer = await worker.request<{
      groups: HomeGroup[]
      visibility: GroupsVisibility
      manage: boolean
    }>('GET', '/groups')
    groups.value = answer.groups
    visibility.value = answer.visibility
    manage.value = answer.manage
    loaded.value = true
    // the group of the user (a request accepted meanwhile), and the requests waiting for them as a leader
    const mine = answer.groups.find((group) => group.mine)
    worker.homeGroupId = mine?.id ?? null
    if (mine && worker.groupRequest?.groupId === mine.id) worker.groupRequest = null
    worker.groupRequests = answer.groups
      .filter((group) => group.leaderUid && group.leaderUid === user.uid)
      .reduce((sum, group) => sum + (group.requests?.length ?? 0), 0)
  }

  const put = (group: HomeGroup) => {
    groups.value = groups.value.some((item) => item.id === group.id)
      ? groups.value.map((item) => (item.id === group.id ? group : item))
      : [...groups.value, group]
    return group
  }

  /** a new group: its leader (a user of the app, or a name), the day, the time and the place */
  const create = async (fields: GroupChange) =>
    put((await worker.request<{ group: HomeGroup }>('POST', '/groups', fields)).group)

  const update = async (id: string, change: GroupChange) =>
    put(
      (await worker.request<{ group: HomeGroup }>('PUT', `/groups/${encodeURIComponent(id)}`, change)).group
    )

  async function remove(id: string) {
    await worker.request('DELETE', `/groups/${encodeURIComponent(id)}`)
    groups.value = groups.value.filter((item) => item.id !== id)
  }

  async function setVisibility(value: GroupsVisibility) {
    visibility.value = (
      await worker.request<{ visibility: GroupsVisibility }>('PUT', '/groups-visibility', {
        visibility: value
      })
    ).visibility
  }

  /** the user asks to join a group (or to move to it) */
  async function ask(groupId: string, form: GroupRequestForm) {
    const { request } = await worker.request<{ request: { groupId: string; at: number } }>(
      'POST',
      `/groups/${encodeURIComponent(groupId)}/request`,
      { ...form, consent: true }
    )
    worker.groupRequest = request
  }

  /** the user takes their request back */
  async function withdraw() {
    await worker.request('DELETE', '/group-request')
    worker.groupRequest = null
  }

  /** the user leaves their group */
  async function leave() {
    await worker.leaveHomeGroup()
    groups.value = groups.value.map((group) => (group.mine ? { ...group, mine: false } : group))
  }

  /** the leader accepts a request, or declines it */
  async function answer(groupId: string, uid: string, accept: boolean) {
    put(
      (
        await worker.request<{ group: HomeGroup }>(
          'POST',
          `/groups/${encodeURIComponent(groupId)}/requests/${encodeURIComponent(uid)}`,
          { accept }
        )
      ).group
    )
    worker.groupRequests = Math.max(0, worker.groupRequests - 1)
  }

  /** the leader takes a member (who joined by a request) out of the group */
  const removeMember = async (groupId: string, memberId: string) =>
    put(
      (
        await worker.request<{ group: HomeGroup }>(
          'DELETE',
          `/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(memberId)}`
        )
      ).group
    )

  /** the groups that meet on a day ('YYYY-MM-DD'), by their time */
  const meetingOn = (day: string) => {
    const weekday = new Date(`${day}T12:00:00`).getDay()
    return groups.value
      .filter((group) => group.weekday === weekday)
      .sort((a, b) => a.time.localeCompare(b.time))
  }

  return {
    groups,
    visibility,
    manage,
    loaded,
    load,
    create,
    update,
    remove,
    setVisibility,
    meetingOn,
    ask,
    withdraw,
    leave,
    answer,
    removeMember
  }
})
