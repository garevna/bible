import type { UsersStore } from './users'

/**
 * The home groups of the church: each meets once a week at its place, and has a leader. The
 * administrators create a group and give it its leader; the leader keeps the rest: the day and the
 * time, the place on the map, a few words about the group, its members and the notes for the next
 * meeting. The people who may see the groups (all the servants, or the administrators only: a setting)
 * see the day, the place, the leader and the names of the members; the birthdays and the notes about
 * the members, and the notes for the meeting, are for the leader of the group and the supervisors.
 *
 * Anyone signed in asks to join a group (or to move to another): a few words about themselves, with
 * their consent that the leader and the pastors see them; the leader accepts the request or declines
 * it. Who leaves a group, or moves to another, takes their data away: the notes of the leader too.
 * The readers who are not in a group see its district or town, not its address.
 */
export interface GroupMember {
  id: string
  name: string
  /** 'YYYY-MM-DD', or '--MM-DD' when the year is not known; for the greetings */
  birthday: string | null
  /** e.g. needs help, moved from another city, does not walk far: the leader's */
  note: string
  /** a user of the app the leader accepted: their name and birthday are their own */
  uid?: string
  /** what they gave in their request */
  phone?: string | null
  about?: string
}

/** a user asks to join a group (one request at a time) */
export interface GroupRequest {
  uid: string
  groupId: string
  name: string
  birthday: string | null
  phone: string | null
  about: string
  consentAt: number
  createdAt: number
}

export interface HomeGroup {
  id: string
  /** optional: a group is known by its leader, its place and its people */
  name: string
  /** the leader, a user of the app (who keeps the group); '' only in a group made before that was required */
  leaderUid: string
  /** the full name of a leader typed in before the leader had to be a user of the app */
  leaderName?: string
  /** the district or the town: what everyone sees */
  area: string
  /** the place where the group meets, and its point on the map when it was chosen there */
  address: string
  lat?: number
  lng?: number
  /** 0 Sunday … 6 Saturday; null while not set */
  weekday: number | null
  /** 'HH:MM' */
  time: string
  description: string
  members: GroupMember[]
  /** the notes of the leader for the next meeting */
  meetingNote: string
}

/** who sees the groups besides their leaders and the supervisors */
export type GroupsVisibility = 'servants' | 'admins'

const VISIBILITY_KEY = 'settings:homeGroupsVisibility'

export const getGroupsVisibility = async (store: UsersStore): Promise<GroupsVisibility> =>
  (await store.get(VISIBILITY_KEY)) === 'admins' ? 'admins' : 'servants'

export const setGroupsVisibility = (store: UsersStore, visibility: GroupsVisibility) =>
  store.put(VISIBILITY_KEY, visibility)

/**
 * a group as others see it: the birthdays, the numbers and the notes stay with its leader; without
 * the names of the members, or without its address (for the readers who are not in it)
 */
export const publicGroup = (group: HomeGroup, members = true, address = true): HomeGroup => {
  const { lat, lng, ...rest } = group
  return {
    ...rest,
    ...(address ? (lat !== undefined && lng !== undefined ? { lat, lng } : {}) : { address: '' }),
    members: members ? group.members.map(({ id, name }) => ({ id, name, birthday: null, note: '' })) : [],
    meetingNote: ''
  }
}

const text = (value: unknown, max: number) =>
  typeof value === 'string' && value.length <= max ? value.trim() : null

const isTime = (value: unknown) => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
const isBirthday = (value: unknown) =>
  typeof value === 'string' && /^(\d{4}-|--)(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value)

function parseMembers(value: unknown): GroupMember[] | null {
  if (!Array.isArray(value) || value.length > 200) return null
  const members: GroupMember[] = []
  for (const item of value as Record<string, unknown>[]) {
    const name = text(item?.name, 120)
    const note = item?.note === undefined ? '' : text(item.note, 1000)
    const id = text(item?.id, 40)
    if (!name || note === null || !id) return null
    if (item.birthday !== null && item.birthday !== undefined && !isBirthday(item.birthday)) return null
    members.push({ id, name, birthday: (item.birthday as string | null | undefined) ?? null, note })
  }
  return members
}

/** what the leader of a group changes; null when it is not that */
export function parseLeaderChange(
  value: unknown
): Partial<Omit<HomeGroup, 'id' | 'name' | 'leaderUid'>> | null {
  if (!value || typeof value !== 'object') return null
  const body = value as Record<string, unknown>
  const change: Partial<HomeGroup> = {}
  if (body.area !== undefined) {
    const area = text(body.area, 120)
    if (area === null) return null
    change.area = area
  }
  if (body.address !== undefined) {
    const address = text(body.address, 200)
    if (address === null) return null
    change.address = address
  }
  if (body.lat !== undefined || body.lng !== undefined) {
    const point = [body.lat, body.lng]
    if (point.every((item) => item === null)) {
      change.lat = undefined
      change.lng = undefined
    } else if (
      typeof body.lat === 'number' &&
      typeof body.lng === 'number' &&
      Math.abs(body.lat) <= 90 &&
      Math.abs(body.lng) <= 180
    ) {
      change.lat = body.lat
      change.lng = body.lng
    } else return null
  }
  if (body.weekday !== undefined) {
    if (
      body.weekday !== null &&
      !(Number.isInteger(body.weekday) && (body.weekday as number) >= 0 && (body.weekday as number) <= 6)
    )
      return null
    change.weekday = body.weekday as number | null
  }
  if (body.time !== undefined) {
    if (body.time !== '' && !isTime(body.time)) return null
    change.time = body.time as string
  }
  if (body.description !== undefined) {
    const description = text(body.description, 2000)
    if (description === null) return null
    change.description = description
  }
  if (body.members !== undefined) {
    const members = parseMembers(body.members)
    if (!members) return null
    change.members = members
  }
  if (body.meetingNote !== undefined) {
    const note = text(body.meetingNote, 5000)
    if (note === null) return null
    change.meetingNote = note
  }
  return change
}

/** the name and the leader of a group, as the administrators give them; null when it is not that */
export interface GroupHead {
  name?: string
  leaderUid?: string
}

/**
 * the name and the leader of a group, as the administrators give them: the leader is a user of the
 * app (leaderUid; a leader who is not one cannot get the topics of the meetings); null when it is not that
 */
export function parseGroupHead(value: unknown): GroupHead | null {
  if (!value || typeof value !== 'object') return null
  const body = value as Record<string, unknown>
  const head: GroupHead = {}
  if (body.name !== undefined) {
    const name = text(body.name, 80)
    if (name === null) return null
    head.name = name
  }
  if (body.leaderUid !== undefined) {
    const uid = text(body.leaderUid, 200)
    if (uid === null) return null
    if (!uid) return null
    head.leaderUid = uid
  }
  return head
}

export const newGroup = (head: GroupHead): HomeGroup => ({
  id: `g-${crypto.randomUUID().slice(0, 8)}`,
  name: head.name ?? '',
  leaderUid: head.leaderUid ?? '',
  area: '',
  address: '',
  weekday: null,
  time: '',
  description: '',
  members: [],
  meetingNote: ''
})

/** what a user gives to join a group: a name, and (if they wish) the birthday, a number, a few words */
export type GroupRequestForm = Pick<GroupRequest, 'name' | 'birthday' | 'phone' | 'about'>

/**
 * the request to join a group, with the consent of the user (that the leader and the pastors see what
 * they gave); null when it is not that. The number is checked by the caller.
 */
export function parseGroupRequest(value: unknown): GroupRequestForm | null {
  if (!value || typeof value !== 'object') return null
  const body = value as Record<string, unknown>
  if (body.consent !== true) return null
  const name = text(body.name, 120)
  const about = body.about === undefined ? '' : text(body.about, 500)
  if (!name || about === null) return null
  const birthday = body.birthday ?? null
  if (birthday !== null && !isBirthday(birthday)) return null
  const phone = body.phone ?? null
  if (phone !== null && typeof phone !== 'string') return null
  return { name, birthday: birthday as string | null, phone: (phone as string | null) || null, about }
}
