import type { MessagesStore } from './messages'
import { atLocal, localDay, localTime } from './schedule'
import type { ServiceBot } from './serviceBot'
import { escape } from './telegram'
import type { UserRecord, UserView } from './users'

/**
 * A marathon of prayer: hour after hour, usually a day and a night. Each hour has its pastor (on the
 * stream at the start of the hour), the helpers who gather the people of the hour in a group call
 * (Viber) and call them, and the one who puts the link of the stream in the channel of the church.
 * Anyone signs up for some hours: by the open form (no app), in the app, or by phone to an organizer.
 *
 *   GET    /public/marathons/:id         what the form shows (no sign in)
 *   POST   /public/marathons/:id/signup  { name, phone, first, last }: the form (no sign in)
 *   GET    /marathons                    the coming marathons; the people with their phones: the
 *                                        organizers, and the helpers and pastors of their hours
 *   POST   /marathons                    a new one                       schedule, the leaders
 *   PUT    /marathons/:id                changes it                      schedule, its responsible person
 *   DELETE /marathons/:id                removes it                      schedule, its responsible person
 *   PUT    /marathons/:id/roles          { hour, role, place, uid }: gives a role of an hour (uid null takes it)
 *   POST   /marathons/:id/decline        { hour, role, place }: the person of the role cannot
 *   POST   /marathons/:id/people         { name?, phone?, first, last }: the user signs up; an organizer
 *                                        writes somebody (a phone call)
 *   DELETE /marathons/:id/people/:pid    the organizers, or the person themself
 *   POST   /marathons/:id/stream         { hour, url }: the link of the stream goes to the channel
 *                                        the organizers and the people of the roles of the hour
 */

export interface Marathon {
  id: string
  title: string
  day: string
  /** 'HH:00' */
  start: string
  hours: number
  /** the helpers of an hour */
  helpers: number
  note: string
  responsibleUid: string
  responsibleName: string
  createdBy: string
  createdAt: number
}

export const ROLES = ['pastor', 'helper', 'stream'] as const
export type MarathonRole = (typeof ROLES)[number]

/** A role of an hour given to somebody */
export interface HourRole {
  marathonId: string
  hour: number
  role: MarathonRole
  place: number
  uid: string
  name: string
  declined: boolean
  updatedAt: number
}

/** Somebody who prays some hours (first to last, the numbers of the hours from the start) */
export interface Person {
  id: string
  marathonId: string
  name: string
  phone: string
  uid: string | null
  first: number
  last: number
  /** an organizer wrote them; null: they signed up themselves */
  addedBy: string | null
  createdAt: number
}

/** The link of the stream of an hour, put in the channel */
export interface Stream {
  marathonId: string
  hour: number
  url: string
  byName: string
  postedAt: number
}

const HOUR = 60 * 60 * 1000
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** the moment an hour of the marathon begins */
export const hourStart = (marathon: Pick<Marathon, 'day' | 'start'>, hour: number) =>
  atLocal(marathon.day, marathon.start) + hour * HOUR

/** "22:00–23:00" */
export const hourLabel = (marathon: Pick<Marathon, 'day' | 'start'>, hour: number) =>
  `${localTime(hourStart(marathon, hour))}–${localTime(hourStart(marathon, hour + 1))}`

export const hourLabels = (marathon: Pick<Marathon, 'day' | 'start' | 'hours'>) =>
  Array.from({ length: marathon.hours }, (_, hour) => hourLabel(marathon, hour))

const isOver = (marathon: Pick<Marathon, 'day' | 'start' | 'hours'>, now: number) =>
  hourStart(marathon, marathon.hours) <= now

const text = (value: unknown, max: number) =>
  typeof value === 'string' && value.trim().length <= max ? value.trim() : null

/** The body of a new or changed marathon; null when it is not one */
export function parseMarathon(body: unknown) {
  const draft = (body ?? {}) as Record<string, unknown>
  const title = text(draft.title, 120)
  const note = text(draft.note ?? '', 500)
  const responsibleUid = text(draft.responsibleUid, 200)
  const day = typeof draft.day === 'string' && DAY.test(draft.day) ? draft.day : null
  const start =
    typeof draft.start === 'string' && /^([01]\d|2[0-3]):00$/.test(draft.start) ? draft.start : null
  const hours = Number(draft.hours)
  const helpers = Number(draft.helpers ?? 1)
  if (!title || note === null || !responsibleUid || !day || !start) return null
  if (!Number.isInteger(hours) || hours < 1 || hours > 72) return null
  if (!Number.isInteger(helpers) || helpers < 0 || helpers > 5) return null
  return { title, note, responsibleUid, day, start, hours, helpers }
}

/**
 * '+380671234567' of what people write: "067 123 45 67", "+38 (067) 123-45-67", "380671234567";
 * null when it is not a number
 */
export function normalPhone(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const digits = value.replace(/[\s()\-.]/g, '')
  const plain = digits.startsWith('+') ? digits.slice(1) : digits
  if (!/^\d+$/.test(plain)) return null
  const full = /^0\d{9}$/.test(plain) ? `38${plain}` : plain
  return /^[1-9]\d{7,14}$/.test(full) ? `+${full}` : null
}

/** The body of somebody who signs up: a name, a phone, the hours; null when it is not one */
export function parsePerson(body: unknown, marathon: Pick<Marathon, 'hours'>) {
  const draft = (body ?? {}) as Record<string, unknown>
  const name = text(draft.name, 80)
  const phone = normalPhone(draft.phone)
  const first = Number(draft.first)
  const last = Number(draft.last)
  if (!name || name.length < 2 || !phone) return null
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 0 || last < first) return null
  if (last >= marathon.hours) return null
  return { name, phone, first, last }
}

/* ---------- the store ---------- */

export interface MarathonsStore {
  /** the marathons that begin on the day or later */
  list(fromDay: string): Promise<Marathon[]>
  get(id: string): Promise<Marathon | null>
  put(marathon: Marathon): Promise<void>
  /** the marathon goes, with its roles, people and streams */
  delete(id: string): Promise<void>
  roles(ids: string[]): Promise<HourRole[]>
  putRole(role: HourRole): Promise<void>
  deleteRole(marathonId: string, hour: number, role: MarathonRole, place: number): Promise<void>
  people(ids: string[]): Promise<Person[]>
  putPerson(person: Person): Promise<void>
  deletePerson(id: string): Promise<void>
  streams(ids: string[]): Promise<Stream[]>
  putStream(stream: Stream): Promise<void>
  /** the marathons that began before the day go, with the phones of their people */
  deleteOld(beforeDay: string): Promise<void>
}

interface MarathonRow {
  id: string
  title: string
  day: string
  start: string
  hours: number
  helpers: number
  note: string
  responsible_uid: string
  responsible_name: string
  created_by: string
  created_at: number
}

const marathonOf = (row: MarathonRow): Marathon => ({
  id: row.id,
  title: row.title,
  day: row.day,
  start: row.start,
  hours: row.hours,
  helpers: row.helpers,
  note: row.note,
  responsibleUid: row.responsible_uid,
  responsibleName: row.responsible_name,
  createdBy: row.created_by,
  createdAt: row.created_at
})

const placeholders = (ids: string[]) => ids.map(() => '?').join(', ')

export function d1Marathons(db: D1Database): MarathonsStore {
  const some = async <T>(sql: string, ids: string[]) =>
    ids.length
      ? (
          await db
            .prepare(sql.replace('(?)', `(${placeholders(ids)})`))
            .bind(...ids)
            .all<T>()
        ).results
      : []
  return {
    async list(fromDay) {
      const { results } = await db
        .prepare('SELECT * FROM marathons WHERE day >= ? ORDER BY day, start')
        .bind(fromDay)
        .all<MarathonRow>()
      return results.map(marathonOf)
    },
    async get(id) {
      const row = await db.prepare('SELECT * FROM marathons WHERE id = ?').bind(id).first<MarathonRow>()
      return row ? marathonOf(row) : null
    },
    async put(m) {
      await db
        .prepare(
          'INSERT OR REPLACE INTO marathons (id, title, day, start, hours, helpers, note, responsible_uid, responsible_name, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .bind(
          m.id,
          m.title,
          m.day,
          m.start,
          m.hours,
          m.helpers,
          m.note,
          m.responsibleUid,
          m.responsibleName,
          m.createdBy,
          m.createdAt
        )
        .run()
    },
    async delete(id) {
      await db.batch(
        ['marathon_roles', 'marathon_people', 'marathon_streams']
          .map((table) => db.prepare(`DELETE FROM ${table} WHERE marathon_id = ?`).bind(id))
          .concat(db.prepare('DELETE FROM marathons WHERE id = ?').bind(id))
      )
    },
    async roles(ids) {
      const rows = await some<{
        marathon_id: string
        hour: number
        role: MarathonRole
        place: number
        uid: string
        name: string
        declined: number
        updated_at: number
      }>('SELECT * FROM marathon_roles WHERE marathon_id IN (?)', ids)
      return rows.map((row) => ({
        marathonId: row.marathon_id,
        hour: row.hour,
        role: row.role,
        place: row.place,
        uid: row.uid,
        name: row.name,
        declined: Boolean(row.declined),
        updatedAt: row.updated_at
      }))
    },
    async putRole(r) {
      await db
        .prepare(
          'INSERT OR REPLACE INTO marathon_roles (marathon_id, hour, role, place, uid, name, declined, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .bind(r.marathonId, r.hour, r.role, r.place, r.uid, r.name, r.declined ? 1 : 0, r.updatedAt)
        .run()
    },
    async deleteRole(marathonId, hour, role, place) {
      await db
        .prepare('DELETE FROM marathon_roles WHERE marathon_id = ? AND hour = ? AND role = ? AND place = ?')
        .bind(marathonId, hour, role, place)
        .run()
    },
    async people(ids) {
      const rows = await some<{
        id: string
        marathon_id: string
        name: string
        phone: string
        uid: string | null
        first: number
        last: number
        added_by: string | null
        created_at: number
      }>('SELECT * FROM marathon_people WHERE marathon_id IN (?) ORDER BY created_at', ids)
      return rows.map((row) => ({
        id: row.id,
        marathonId: row.marathon_id,
        name: row.name,
        phone: row.phone,
        uid: row.uid,
        first: row.first,
        last: row.last,
        addedBy: row.added_by,
        createdAt: row.created_at
      }))
    },
    async putPerson(p) {
      await db
        .prepare(
          'INSERT OR REPLACE INTO marathon_people (id, marathon_id, name, phone, uid, first, last, added_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .bind(p.id, p.marathonId, p.name, p.phone, p.uid, p.first, p.last, p.addedBy, p.createdAt)
        .run()
    },
    async deletePerson(id) {
      await db.prepare('DELETE FROM marathon_people WHERE id = ?').bind(id).run()
    },
    async streams(ids) {
      const rows = await some<{
        marathon_id: string
        hour: number
        url: string
        by_name: string
        posted_at: number
      }>('SELECT * FROM marathon_streams WHERE marathon_id IN (?)', ids)
      return rows.map((row) => ({
        marathonId: row.marathon_id,
        hour: row.hour,
        url: row.url,
        byName: row.by_name,
        postedAt: row.posted_at
      }))
    },
    async putStream(s) {
      await db
        .prepare(
          'INSERT OR REPLACE INTO marathon_streams (marathon_id, hour, url, by_name, posted_at) VALUES (?, ?, ?, ?, ?)'
        )
        .bind(s.marathonId, s.hour, s.url, s.byName, s.postedAt)
        .run()
    },
    async deleteOld(beforeDay) {
      const old = (
        await db.prepare('SELECT id FROM marathons WHERE day < ?').bind(beforeDay).all<{ id: string }>()
      ).results
      for (const { id } of old) await this.delete(id)
    }
  }
}

/* ---------- the routes ---------- */

export interface MarathonContext {
  /** null: the open form, nobody signed in */
  me: UserRecord | null
  /** the user plans the schedule */
  plans: boolean
  /** the user leads a ministry: may create a marathon */
  leads: boolean
  servants: UserView[]
  store: MarathonsStore
  messages: MessagesStore
  bot: ServiceBot
  /** a message in the channel of the church (HTML) */
  postToChannel: (html: string) => Promise<void>
  now: number
}

const nameOf = (user: Pick<UserRecord, 'name' | 'email' | 'uid'>) => user.name ?? user.email ?? user.uid

const ROLE_NAMES: Record<MarathonRole, string> = {
  pastor: 'ведучий пастор',
  helper: 'помічник (група у Viber і дзвінок)',
  stream: 'посилання на ефір у каналі'
}

/** a message in the app and in Telegram, from somebody (the guests and the form have no app) */
async function tell(
  context: Pick<MarathonContext, 'messages' | 'bot' | 'servants' | 'now'>,
  from: { uid: string; name: string },
  uids: (string | null | undefined)[],
  message: string,
  expiresAt: number,
  /** the sender is told too (a reminder in their name, when they have a role) */
  andSender = false
) {
  const to = [
    ...new Set(uids.filter((uid): uid is string => Boolean(uid) && (andSender || uid !== from.uid)))
  ]
  if (!to.length) return 0
  const toName = (uid: string) => {
    const user = context.servants.find((one) => one.uid === uid)
    return user ? nameOf(user) : uid
  }
  await context.messages.insert(
    to.map((uid) => ({
      id: crypto.randomUUID(),
      fromUid: from.uid,
      fromName: from.name,
      toUid: uid,
      toName: toName(uid),
      text: message,
      attachment: null,
      replyTo: null,
      asks: null,
      createdAt: context.now,
      expiresAt: Math.max(expiresAt, context.now + HOUR),
      readAt: null
    }))
  )
  await Promise.all(to.map((uid) => context.bot.send(uid, escape(message))))
  return to.length
}

/** "Молитовний марафон, 12 грудня" */
const dayWords = (day: string) =>
  new Intl.DateTimeFormat('uk', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
    new Date(`${day}T12:00:00Z`)
  )

/** The open form: what it shows, and the signing up; nobody signed in */
export async function handlePublicMarathon(
  request: Request,
  context: Pick<MarathonContext, 'store' | 'now'>,
  json: (body: unknown, status?: number) => Response
) {
  const { pathname } = new URL(request.url)
  const [, , , id, action] = pathname.split('/')
  const marathon = id ? await context.store.get(decodeURIComponent(id)) : null
  if (!marathon || isOver(marathon, context.now)) return json({ error: 'not-found' }, 404)
  if (request.method === 'GET' && !action)
    return json({
      marathon: {
        id: marathon.id,
        title: marathon.title,
        day: marathon.day,
        start: marathon.start,
        hours: marathon.hours,
        note: marathon.note,
        labels: hourLabels(marathon)
      }
    })
  if (request.method !== 'POST' || action !== 'signup') return json({ error: 'not-found' }, 404)
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
  // a field people do not see: whatever fills it is a robot, and is let go quietly
  if (body.website) return json({ ok: true })
  const person = parsePerson(body, marathon)
  if (!person) return json({ error: 'bad-request' }, 400)
  const people = await context.store.people([marathon.id])
  if (people.length >= 3000) return json({ error: 'full' }, 409)
  // the same again (pressed twice): once
  const same = people.some(
    (item) => item.phone === person.phone && item.first === person.first && item.last === person.last
  )
  if (!same)
    await context.store.putPerson({
      id: crypto.randomUUID(),
      marathonId: marathon.id,
      ...person,
      uid: null,
      addedBy: null,
      createdAt: context.now
    })
  return json({ ok: true })
}

export async function handleMarathons(
  request: Request,
  context: MarathonContext,
  json: (body: unknown, status?: number) => Response
): Promise<Response> {
  const { store, plans, now } = context
  const me = context.me!
  const { pathname } = new URL(request.url)
  const route = `${request.method} ${pathname}`
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
  const servant = (uid: unknown) =>
    typeof uid === 'string' ? context.servants.find((user) => user.uid === uid) : undefined
  /** the organizers of a marathon: the planners, its responsible person */
  const organizes = (marathon: Marathon) => plans || me.uid === marathon.responsibleUid
  const from = { uid: me.uid, name: nameOf(me) }

  if (route === 'GET /marathons') {
    const today = localDay(now)
    // a marathon goes on up to three days: the ones begun before today may still go on
    const yesterdays = localDay(now - 3 * 24 * HOUR)
    const marathons = (await store.list(yesterdays)).filter((item) => !isOver(item, now))
    const ids = marathons.map((item) => item.id)
    const [roles, people, streams] = await Promise.all([
      store.roles(ids),
      store.people(ids),
      store.streams(ids)
    ])
    return json({
      today,
      marathons: marathons.map((marathon) => {
        const own = (list: { marathonId: string }[]) => list.filter((item) => item.marathonId === marathon.id)
        const ownRoles = own(roles) as HourRole[]
        const ownPeople = own(people) as Person[]
        // the hours where the user has a role: they see the people of those hours
        const myHours = new Set(
          ownRoles.filter((role) => role.uid === me.uid && !role.declined).map((role) => role.hour)
        )
        const all = organizes(marathon)
        return {
          ...marathon,
          labels: hourLabels(marathon),
          roles: ownRoles,
          streams: own(streams),
          counts: Array.from(
            { length: marathon.hours },
            (_, hour) => ownPeople.filter((item) => item.first <= hour && item.last >= hour).length
          ),
          total: ownPeople.length,
          mine: ownPeople.filter((item) => item.uid === me.uid),
          people: all
            ? ownPeople
            : ownPeople.filter((item) =>
                [...myHours].some((hour) => item.first <= hour && item.last >= hour)
              ),
          organizes: all
        }
      })
    })
  }

  const [, , id, action, personId] = pathname.split('/')
  if (route === 'POST /marathons' || (id && !action && request.method === 'PUT')) {
    const old = id ? await store.get(decodeURIComponent(id)) : null
    if (id && !old) return json({ error: 'not-found' }, 404)
    if (old ? !organizes(old) : !plans && !context.leads) return json({ error: 'forbidden' }, 403)
    const draft = parseMarathon(body)
    if (!draft) return json({ error: 'bad-request' }, 400)
    const responsible = servant(draft.responsibleUid) ?? (draft.responsibleUid === me.uid ? me : undefined)
    if (!responsible) return json({ error: 'unknown-person' }, 400)
    const marathon: Marathon = {
      ...draft,
      id: old?.id ?? crypto.randomUUID(),
      responsibleName: nameOf(responsible),
      createdBy: old?.createdBy ?? me.uid,
      createdAt: old?.createdAt ?? now
    }
    await store.put(marathon)
    return json({ marathon })
  }

  const marathon = id ? await store.get(decodeURIComponent(id)) : null
  if (!marathon) return json({ error: 'not-found' }, 404)
  const label = (hour: number) =>
    `${marathon.title}, ${dayWords(localDay(hourStart(marathon, hour)))}, ${hourLabel(marathon, hour)}`

  if (!action && request.method === 'DELETE') {
    if (!organizes(marathon)) return json({ error: 'forbidden' }, 403)
    await store.delete(marathon.id)
    return json({ removed: marathon.id })
  }

  const hour = Number(body.hour)
  const validHour = Number.isInteger(hour) && hour >= 0 && hour < marathon.hours
  const role = body.role as MarathonRole
  const place = Number(body.place ?? 0)
  const validRole =
    ROLES.includes(role) &&
    Number.isInteger(place) &&
    place >= 0 &&
    place < (role === 'helper' ? Math.max(1, marathon.helpers) : 1)

  if (route === `PUT /marathons/${id}/roles`) {
    if (!organizes(marathon)) return json({ error: 'forbidden' }, 403)
    if (!validHour || !validRole) return json({ error: 'bad-request' }, 400)
    if (body.uid === null) {
      await store.deleteRole(marathon.id, hour, role, place)
      return json({ role: null })
    }
    const person = servant(body.uid) ?? (body.uid === me.uid ? me : undefined)
    if (!person) return json({ error: 'unknown-person' }, 400)
    const given: HourRole = {
      marathonId: marathon.id,
      hour,
      role,
      place,
      uid: person.uid,
      name: nameOf(person),
      declined: false,
      updatedAt: now
    }
    await store.putRole(given)
    await tell(
      context,
      from,
      [person.uid],
      `🙏 Вас призначено: ${ROLE_NAMES[role]} — ${label(hour)}. Якщо не можете, натисніть «Не можу» у календарі служінь.`,
      hourStart(marathon, hour)
    )
    return json({ role: given })
  }

  if (route === `POST /marathons/${id}/decline`) {
    if (!validHour || !validRole) return json({ error: 'bad-request' }, 400)
    const own = (await store.roles([marathon.id])).find(
      (item) => item.hour === hour && item.role === role && item.place === place && item.uid === me.uid
    )
    if (!own) return json({ error: 'not-found' }, 404)
    await store.putRole({ ...own, declined: true, updatedAt: now })
    await tell(
      context,
      from,
      [marathon.responsibleUid],
      `⚠️ ${nameOf(me)} не може: ${ROLE_NAMES[role]} — ${label(hour)}. Потрібна заміна.`,
      hourStart(marathon, hour)
    )
    return json({ declined: true })
  }

  if (route === `POST /marathons/${id}/people`) {
    if (isOver(marathon, now)) return json({ error: 'over' }, 409)
    const organizer = organizes(marathon)
    // the user signs up themself (their name and phone, unless they give others); an organizer writes anybody
    const self = !organizer || body.self === true
    const person = parsePerson(
      self ? { ...body, name: body.name || nameOf(me), phone: body.phone || me.phone } : body,
      marathon
    )
    if (!person) return json({ error: 'bad-request' }, 400)
    const added: Person = {
      id: crypto.randomUUID(),
      marathonId: marathon.id,
      ...person,
      uid: self ? me.uid : null,
      addedBy: self ? null : me.uid,
      createdAt: now
    }
    await store.putPerson(added)
    return json({ person: added })
  }

  if (action === 'people' && personId && request.method === 'DELETE') {
    const person = (await store.people([marathon.id])).find(
      (item) => item.id === decodeURIComponent(personId)
    )
    if (!person) return json({ error: 'not-found' }, 404)
    if (!organizes(marathon) && person.uid !== me.uid) return json({ error: 'forbidden' }, 403)
    await store.deletePerson(person.id)
    return json({ removed: person.id })
  }

  if (route === `POST /marathons/${id}/stream`) {
    if (!validHour) return json({ error: 'bad-request' }, 400)
    const roles = await store.roles([marathon.id])
    const ofHour = roles.filter((item) => item.hour === hour && !item.declined)
    if (!organizes(marathon) && !ofHour.some((item) => item.uid === me.uid))
      return json({ error: 'forbidden' }, 403)
    const url = typeof body.url === 'string' ? body.url.trim() : ''
    if (!/^https:\/\/\S{4,300}$/.test(url)) return json({ error: 'bad-request' }, 400)
    const pastor = ofHour.find((item) => item.role === 'pastor')
    await context.postToChannel(
      [
        `🙏 <b>${escape(marathon.title)}</b>`,
        `${escape(hourLabel(marathon, hour))}${pastor ? ` — молитву веде ${escape(pastor.name)}` : ''}`,
        '',
        `▶️ ${escape(url)}`
      ].join('\n')
    )
    const stream: Stream = { marathonId: marathon.id, hour, url, byName: nameOf(me), postedAt: now }
    await store.putStream(stream)
    return json({ stream })
  }

  return json({ error: 'not-found' }, 404)
}

/**
 * Half an hour before an hour of a marathon: its helpers get the people of the hour with their phones
 * (to make the group call), its pastor and the one of the stream a word; the people who sign up in the
 * app (or whose phone is the one of a minister) are told the call is coming, at the first of their hours
 */
export async function remindMarathons(
  context: Pick<MarathonContext, 'store' | 'messages' | 'bot' | 'servants' | 'now'>
) {
  const { store, servants, now } = context
  const marathons = (await store.list(localDay(now - 3 * 24 * HOUR))).filter((item) => !isOver(item, now))
  let told = 0
  for (const marathon of marathons) {
    // the hour that begins within the coming 45 minutes
    const hour = Array.from({ length: marathon.hours }, (_, index) => index).find((index) => {
      const left = hourStart(marathon, index) - now
      return left > 0 && left <= 45 * 60 * 1000
    })
    if (hour === undefined) continue
    const [roles, people] = await Promise.all([store.roles([marathon.id]), store.people([marathon.id])])
    const ofHour = roles.filter((item) => item.hour === hour && !item.declined)
    const praying = people.filter((item) => item.first <= hour && item.last >= hour)
    const begins = hourStart(marathon, hour)
    const time = localTime(begins)
    const from = { uid: marathon.responsibleUid, name: marathon.responsibleName }
    const pastor = ofHour.find((item) => item.role === 'pastor')
    const list = praying.map((item, index) => `${index + 1}. ${item.name} — ${item.phone}`).join('\n')
    const heading = `🙏 ${marathon.title}: о ${time} — ${hourLabel(marathon, hour)}${pastor ? `, веде ${pastor.name}` : ''}.`
    told += await tell(
      context,
      from,
      ofHour.filter((item) => item.role === 'helper').map((item) => item.uid),
      `${heading} Створіть групу у Viber і почніть дзвінок. Записалися: ${praying.length}.${list ? `\n${list}` : ''}`,
      begins + HOUR,
      true
    )
    told += await tell(
      context,
      from,
      ofHour.filter((item) => item.role !== 'helper').map((item) => item.uid),
      `${heading} Записалися: ${praying.length}.${ofHour.some((item) => item.role === 'stream') ? ' Коли ефір почнеться, опублікуйте посилання в каналі з календаря служінь.' : ''}`,
      begins + HOUR,
      true
    )
    // the people in the app, at the first of their hours
    const digits = (phone: string | undefined) => phone?.replace(/\D/g, '').slice(-9)
    const appUids = praying
      .filter((item) => item.first === hour)
      .map(
        (item) =>
          item.uid ?? servants.find((user) => user.phone && digits(user.phone) === digits(item.phone))?.uid
      )
    told += await tell(
      context,
      from,
      appUids,
      `🙏 О ${time} — ваша година молитви: ${marathon.title}. Вам зателефонують у Viber.`,
      begins + HOUR,
      true
    )
  }
  return told
}
