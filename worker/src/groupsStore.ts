import type { GroupMember, GroupRequest, HomeGroup } from './groups'

/** The home groups, their members and the requests to join them (D1: migrations/0018_home_groups.sql) */
export interface GroupsStore {
  /** the groups with their members */
  all(): Promise<HomeGroup[]>
  /** a new group, or its head and its fields changed (not its members) */
  put(group: HomeGroup): Promise<void>
  /**
   * the members as the leader keeps them: the ones typed in and left out go away; a user of the app
   * keeps their own name and birthday (the leader changes their note), and goes away only by removeMember
   * (a list kept open a while does not take away who joined meanwhile)
   */
  setMembers(groupId: string, members: GroupMember[]): Promise<void>
  removeMember(groupId: string, id: string): Promise<void>
  remove(id: string): Promise<void>
  /** the group of a user of the app */
  memberOf(uid: string): Promise<string | null>
  /** the user leaves their group */
  leave(uid: string): Promise<void>
  /** the user leaves their group, and their request goes away (a user taken off the list) */
  forget(uid: string): Promise<void>
  /** a request (the one before is replaced) */
  request(item: GroupRequest): Promise<void>
  requestOf(uid: string): Promise<GroupRequest | null>
  requests(): Promise<GroupRequest[]>
  dropRequest(uid: string): Promise<void>
  /** the request accepted: the user leaves the group they were in (and its notes) and joins the one asked */
  accept(uid: string, now: number): Promise<void>
  /** the requests waiting for a leader */
  waitingFor(leaderUid: string): Promise<number>
  /** the user leads a group */
  leads(uid: string): Promise<boolean>
}

interface GroupRow {
  id: string
  name: string
  leader_uid: string
  leader_name: string | null
  area: string
  address: string
  lat: number | null
  lng: number | null
  weekday: number | null
  time: string
  description: string
  meeting_note: string
}

interface MemberRow {
  group_id: string
  id: string
  uid: string | null
  name: string
  birthday: string | null
  phone: string | null
  about: string
  note: string
}

interface RequestRow {
  uid: string
  group_id: string
  name: string
  birthday: string | null
  phone: string | null
  about: string
  consent_at: number
  created_at: number
}

const toGroup = (row: GroupRow): HomeGroup => ({
  id: row.id,
  name: row.name,
  leaderUid: row.leader_uid,
  ...(row.leader_name ? { leaderName: row.leader_name } : {}),
  area: row.area,
  address: row.address,
  ...(row.lat !== null && row.lng !== null ? { lat: row.lat, lng: row.lng } : {}),
  weekday: row.weekday,
  time: row.time,
  description: row.description,
  members: [],
  meetingNote: row.meeting_note
})

const toMember = (row: MemberRow): GroupMember => ({
  id: row.id,
  name: row.name,
  birthday: row.birthday,
  note: row.note,
  ...(row.uid ? { uid: row.uid, phone: row.phone, about: row.about } : {})
})

const toRequest = (row: RequestRow): GroupRequest => ({
  uid: row.uid,
  groupId: row.group_id,
  name: row.name,
  birthday: row.birthday,
  phone: row.phone,
  about: row.about,
  consentAt: row.consent_at,
  createdAt: row.created_at
})

export function d1Groups(db: D1Database, clock: () => number = Date.now): GroupsStore {
  const leave = (uid: string) => db.prepare('DELETE FROM group_members WHERE uid = ?1').bind(uid)
  const dropRequest = (uid: string) => db.prepare('DELETE FROM group_requests WHERE uid = ?1').bind(uid)
  return {
    async all() {
      const groups = (
        await db.prepare('SELECT * FROM home_groups ORDER BY created_at, id').all<GroupRow>()
      ).results.map(toGroup)
      const members = (
        await db
          .prepare('SELECT * FROM group_members ORDER BY group_id, position, joined_at, id')
          .all<MemberRow>()
      ).results
      const byId = new Map(groups.map((group) => [group.id, group]))
      for (const row of members) byId.get(row.group_id)?.members.push(toMember(row))
      return groups
    },
    async put(group) {
      await db
        .prepare(
          `INSERT INTO home_groups (id, name, leader_uid, leader_name, area, address, lat, lng, weekday, time,
             description, meeting_note, created_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
           ON CONFLICT (id) DO UPDATE SET name = excluded.name, leader_uid = excluded.leader_uid,
             leader_name = excluded.leader_name, area = excluded.area, address = excluded.address,
             lat = excluded.lat, lng = excluded.lng, weekday = excluded.weekday, time = excluded.time,
             description = excluded.description, meeting_note = excluded.meeting_note`
        )
        .bind(
          group.id,
          group.name,
          group.leaderUid,
          group.leaderName ?? null,
          group.area,
          group.address,
          group.lat ?? null,
          group.lng ?? null,
          group.weekday,
          group.time,
          group.description,
          group.meetingNote,
          clock()
        )
        .run()
    },
    async setMembers(groupId, members) {
      const list = JSON.stringify(
        members.map(({ id, name, birthday, note }) => ({ id, name, birthday, note }))
      )
      await db.batch([
        db
          .prepare(
            `DELETE FROM group_members WHERE group_id = ?1 AND uid IS NULL
               AND id NOT IN (SELECT json_extract(value, '$.id') FROM json_each(?2))`
          )
          .bind(groupId, list),
        db
          .prepare(
            `INSERT INTO group_members (group_id, id, name, birthday, note, position, joined_at)
             SELECT ?1, json_extract(value, '$.id'), json_extract(value, '$.name'),
               json_extract(value, '$.birthday'), json_extract(value, '$.note'), key, ?3
             FROM json_each(?2) WHERE true
             ON CONFLICT (group_id, id) DO UPDATE SET note = excluded.note, position = excluded.position,
               name = CASE WHEN uid IS NULL THEN excluded.name ELSE name END,
               birthday = CASE WHEN uid IS NULL THEN excluded.birthday ELSE birthday END`
          )
          .bind(groupId, list, clock())
      ])
    },
    async removeMember(groupId, id) {
      await db.prepare('DELETE FROM group_members WHERE group_id = ?1 AND id = ?2').bind(groupId, id).run()
    },
    async remove(id) {
      await db.batch([
        db.prepare('DELETE FROM group_requests WHERE group_id = ?1').bind(id),
        db.prepare('DELETE FROM group_members WHERE group_id = ?1').bind(id),
        db.prepare('DELETE FROM home_groups WHERE id = ?1').bind(id)
      ])
    },
    async memberOf(uid) {
      const row = await db
        .prepare('SELECT group_id FROM group_members WHERE uid = ?1')
        .bind(uid)
        .first<{ group_id: string }>()
      return row?.group_id ?? null
    },
    async leave(uid) {
      await leave(uid).run()
    },
    async forget(uid) {
      await db.batch([leave(uid), dropRequest(uid)])
    },
    async request(item) {
      await db
        .prepare(
          `INSERT OR REPLACE INTO group_requests (uid, group_id, name, birthday, phone, about, consent_at,
             created_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
        )
        .bind(
          item.uid,
          item.groupId,
          item.name,
          item.birthday,
          item.phone,
          item.about,
          item.consentAt,
          item.createdAt
        )
        .run()
    },
    async requestOf(uid) {
      const row = await db
        .prepare('SELECT * FROM group_requests WHERE uid = ?1')
        .bind(uid)
        .first<RequestRow>()
      return row ? toRequest(row) : null
    },
    async requests() {
      return (
        await db.prepare('SELECT * FROM group_requests ORDER BY created_at').all<RequestRow>()
      ).results.map(toRequest)
    },
    async dropRequest(uid) {
      await dropRequest(uid).run()
    },
    async accept(uid, now) {
      await db.batch([
        leave(uid),
        db
          .prepare(
            `INSERT INTO group_members (group_id, id, uid, name, birthday, phone, about, position, joined_at)
             SELECT group_id, 'u-' || uid, uid, name, birthday, phone, about, 1000, ?2
             FROM group_requests WHERE uid = ?1`
          )
          .bind(uid, now),
        dropRequest(uid)
      ])
    },
    async waitingFor(leaderUid) {
      const row = await db
        .prepare(
          `SELECT count(*) AS n FROM group_requests r JOIN home_groups g ON g.id = r.group_id
           WHERE g.leader_uid = ?1`
        )
        .bind(leaderUid)
        .first<{ n: number }>()
      return row?.n ?? 0
    },
    async leads(uid) {
      return Boolean(
        await db.prepare('SELECT 1 AS yes FROM home_groups WHERE leader_uid = ?1 LIMIT 1').bind(uid).first()
      )
    }
  }
}
