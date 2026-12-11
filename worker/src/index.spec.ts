import { memoryTopics } from './groupTopics'
import { newGroup } from './groups'
import { d1Groups } from './groupsStore'
import { memoryPictures, type Picture } from './pictures'
import { memoryPosts } from './posts'
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose'
import { describe, expect, it, vi } from 'vitest'

import { isOwner, verifyIdToken, type AuthUser } from './auth'
import { handle, type Env } from './index'
import { memoryStore as memoryMessages } from './messages'
import { memoryNews } from './news'
import { memorySchedule } from './schedule'
import { d1Marathons, remindMarathons } from './marathons'
import { remindGatherings } from './scheduleRoutes'
import type { ServiceBot } from './serviceBot'
import { sqliteD1 } from './sqliteD1'
import { webhookSecret } from './serviceBot'
import type { UserView, UsersStore } from './users'

/** the answers of the worker in these tests */
interface Answer {
  users: UserView[]
  user: UserView
  [name: string]: unknown
}

/** KV in memory: values with their metadata */
function memoryStore(): UsersStore {
  const data = new Map<string, { value: string; metadata: unknown }>()
  return {
    // as KV: the text, or with 'json' the parsed value
    get: (async (name: string, type?: unknown) => {
      const item = data.get(name)
      if (!item) return null
      return type === 'json' || (type as { type?: string })?.type === 'json'
        ? JSON.parse(item.value)
        : item.value
    }) as UsersStore['get'],
    put: (async (name: string, value: string, options?: { metadata?: unknown }) => {
      data.set(name, { value, metadata: options?.metadata })
    }) as UsersStore['put'],
    delete: (async (name: string) => {
      data.delete(name)
    }) as UsersStore['delete'],
    list: (async ({ prefix = '' } = {}) => ({
      keys: [...data]
        .filter(([name]) => name.startsWith(prefix))
        .map(([name, item]) => ({ name, metadata: item.metadata })),
      list_complete: true,
      cacheStatus: null
    })) as unknown as UsersStore['list']
  }
}

const users: Record<string, AuthUser> = {
  owner: { uid: 'owner-uid', email: 'owner@example.com', emailVerified: true, name: 'Ірина' },
  pastor: { uid: 'pastor-uid', email: 'pastor@example.com', emailVerified: false, name: null },
  reader: { uid: 'reader-uid', email: 'reader@example.com', emailVerified: true, name: 'Читач' },
  musician: { uid: 'musician-uid', email: 'music@example.com', emailVerified: true, name: 'Музикант' },
  leader: { uid: 'leader-uid', email: 'leader@example.com', emailVerified: true, name: 'Лідер' },
  // claims the email of the owner, but it is not verified
  impostor: { uid: 'impostor-uid', email: 'owner@example.com', emailVerified: false, name: null }
}

function setup() {
  const messages = memoryMessages()
  const schedule = memorySchedule()
  const posts = memoryPosts()
  const topics = memoryTopics()
  // the archive of the pictures: where a picture is used, and the pictures kept before it
  const used: Record<string, number> = {}
  const older: Picture[] = []
  const pictures = memoryPictures(used, older)
  const news = memoryNews()
  const clock = { now: Date.now() }
  // the home groups in the tables of D1 (the SQLite of Node)
  const groups = d1Groups(sqliteD1(['0016_user_store.sql', '0018_home_groups.sql']), () => clock.now)
  const marathons = d1Marathons(sqliteD1(['0020_marathons.sql']))
  const env: Env = {
    TELEGRAM_BOT_TOKEN: 'TOKEN',
    TELEGRAM_CHAT_ID: '@test_channel',
    FIREBASE_PROJECT_ID: 'bible-test',
    OWNERS: 'Owner@Example.com',
    ALLOWED_ORIGINS: 'https://garevna.github.io',
    USERS: memoryStore(),
    // the messages are kept in memory (Deps.messages)
    DB: undefined as unknown as D1Database
  }
  const fetcher = vi.fn(async (_url: unknown, _init?: RequestInit) => new Response('{"ok":true}'))
  const verify = async (token: string) => {
    if (!users[token]) throw new Error('bad token')
    return users[token]
  }
  const call = async (method: string, path: string, token?: string, body?: unknown) => {
    const response = await handle(
      new Request(`https://worker.test${path}`, {
        method,
        headers: {
          origin: 'https://garevna.github.io',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(body ? { 'content-type': 'application/json' } : {})
        },
        body: body ? JSON.stringify(body) : undefined
      }),
      env,
      {
        verify,
        fetcher: fetcher as unknown as typeof fetch,
        messages,
        schedule,
        posts,
        topics,
        pictures,
        news,
        groups,
        marathons,
        now: () => clock.now
      }
    )
    const answer = (await response.json().catch(() => null)) as Answer
    return { status: response.status, body: answer, headers: response.headers }
  }
  return { call, fetcher, env, clock, messages, schedule, posts, used, older, news, groups, marathons }
}

const topic = { title: 'Тема', items: [{ kind: 'verse', text: 'Вірш', ref: 'Від Матвія 1:1' }] }

/**
 * The pastor: an administrator with the rights of the publisher of the old version (publishes, writes
 * to anyone, approves and invites everywhere), without the functions of an administrator
 */
async function makePublisher(call: ReturnType<typeof setup>['call']) {
  const roles = (await call('GET', '/admin/settings', 'owner')).body.roles as { id: string }[]
  await call('PUT', '/admin/roles', 'owner', {
    roles: roles.map((role) => (role.id === 'admin' ? { ...role, manage: [] } : role))
  })
  await call('PUT', '/admin/users/pastor-uid', 'owner', { role: 'admin' })
}

/** a role of a ministry: no rights but the ones given */
const ministryRole = (id: string, rights: Record<string, boolean> = {}, uids: string[] = []) => ({
  id,
  name: id,
  lead: false,
  deputy: false,
  invite: false,
  approve: false,
  publish: false,
  approvePosts: false,
  send: false,
  ...rights,
  uids
})

describe('worker', () => {
  it('answers the preflight request of the app only', async () => {
    const { call, env } = setup()
    const response = await call('OPTIONS', '/admin/users/x')
    expect(response.status).toBe(204)
    expect(response.headers.get('access-control-allow-origin')).toBe('https://garevna.github.io')
    expect(response.headers.get('access-control-allow-methods')).toContain('PUT')

    const other = await handle(
      new Request('https://worker.test/me', { method: 'OPTIONS', headers: { origin: 'https://evil.test' } }),
      env
    )
    expect(other.headers.get('access-control-allow-origin')).toBeNull()
  })

  it('needs a valid token', async () => {
    const { call } = setup()
    expect((await call('GET', '/me')).status).toBe(401)
    expect((await call('GET', '/me', 'forged')).status).toBe(401)
  })

  it('the owner is an admin; a new user is a reader; an unverified email is not the owner', async () => {
    const { call } = setup()
    expect((await call('GET', '/me', 'owner')).body).toMatchObject({
      role: 'owner',
      telegram: true,
      canSend: true
    })
    expect((await call('GET', '/me', 'reader')).body).toMatchObject({ role: 'reader' })
    expect((await call('GET', '/me', 'impostor')).body).toMatchObject({ role: 'reader' })
  })

  it('an administrator names a user; signing in keeps that name; empty gives the account name back', async () => {
    const { call } = setup()
    await call('GET', '/me', 'owner')
    await call('GET', '/me', 'pastor')
    const named = await call('PUT', '/admin/users/pastor-uid', 'owner', { name: 'Пастор Петро' })
    expect(named.body.user).toMatchObject({ name: 'Пастор Петро', nameSet: true })
    // the next request of the pastor does not take it back
    await call('GET', '/me', 'pastor')
    const users = (await call('GET', '/admin/users', 'owner')).body.users
    expect(users.find((item) => item.uid === 'pastor-uid')).toMatchObject({ name: 'Пастор Петро' })
    expect((await call('PUT', '/admin/users/pastor-uid', 'owner', { name: 'x'.repeat(81) })).status).toBe(400)

    await call('PUT', '/admin/users/pastor-uid', 'owner', { name: '' })
    await call('GET', '/me', 'pastor')
    const again = (await call('GET', '/admin/users', 'owner')).body.users
    // the account of the pastor has no name: the email is shown
    expect(again.find((item) => item.uid === 'pastor-uid')).toMatchObject({ name: null, nameSet: false })
  })

  it('an admin gives roles to the users who signed in; the new admin can give roles too', async () => {
    const { call } = setup()
    await call('GET', '/me', 'owner')
    await call('GET', '/me', 'pastor')
    await call('GET', '/me', 'reader')

    expect((await call('GET', '/admin/users', 'pastor')).status).toBe(403)

    const list = await call('GET', '/admin/users', 'owner')
    // the owners are not listed
    expect(list.body.users.map((user) => [user.uid, user.role]).sort()).toEqual([
      ['pastor-uid', 'reader'],
      ['reader-uid', 'reader']
    ])

    const given = await call('PUT', '/admin/users/pastor-uid', 'owner', { role: 'admin' })
    expect(given.body.user).toMatchObject({ uid: 'pastor-uid', role: 'admin', updatedBy: 'Ірина' })
    expect((await call('GET', '/me', 'pastor')).body).toMatchObject({ role: 'admin' })

    expect((await call('PUT', '/admin/users/reader-uid', 'pastor', { role: 'servant' })).status).toBe(200)
    expect((await call('GET', '/me', 'reader')).body).toMatchObject({ role: 'servant' })
    // only a supervisor makes a supervisor
    expect((await call('PUT', '/admin/users/reader-uid', 'pastor', { role: 'supervisor' })).status).toBe(403)
    expect((await call('PUT', '/admin/users/reader-uid', 'owner', { role: 'supervisor' })).status).toBe(200)
    expect((await call('PUT', '/admin/users/reader-uid', 'pastor', { role: 'reader' })).status).toBe(403)
    expect((await call('DELETE', '/admin/users/reader-uid', 'pastor')).status).toBe(403)
  })

  it('nobody changes the owner or their own role; unknown users and roles are rejected', async () => {
    const { call } = setup()
    await call('GET', '/me', 'owner')
    await call('GET', '/me', 'pastor')
    await call('PUT', '/admin/users/pastor-uid', 'owner', { role: 'admin' })

    expect(await call('PUT', '/admin/users/owner-uid', 'pastor', { role: 'reader' })).toMatchObject({
      status: 409,
      body: { error: 'owner' }
    })
    expect(await call('DELETE', '/admin/users/owner-uid', 'pastor')).toMatchObject({ status: 409 })
    expect(await call('PUT', '/admin/users/pastor-uid', 'pastor', { role: 'reader' })).toMatchObject({
      status: 409,
      body: { error: 'self' }
    })
    expect((await call('PUT', '/admin/users/nobody', 'owner', { role: 'admin' })).status).toBe(404)
    expect((await call('PUT', '/admin/users/pastor-uid', 'owner', { role: 'god' })).status).toBe(400)
  })

  it('a temporary admin is taken off the list and comes back as a reader', async () => {
    const { call } = setup()
    await call('GET', '/me', 'owner')
    await call('GET', '/me', 'pastor')
    await call('PUT', '/admin/users/pastor-uid', 'owner', { role: 'admin' })

    expect(await call('DELETE', '/admin/users/pastor-uid', 'owner')).toMatchObject({ status: 200 })
    const list = await call('GET', '/admin/users', 'owner')
    expect(list.body.users).toEqual([])
    expect((await call('GET', '/me', 'pastor')).body).toMatchObject({ role: 'reader' })
  })

  it('lets publishers and admins preview and publish, not readers', async () => {
    const { call, fetcher } = setup()
    await call('GET', '/me', 'owner')
    await call('GET', '/me', 'reader')
    expect((await call('POST', '/telegram/publish', 'reader', topic)).status).toBe(403)
    expect(fetcher).not.toHaveBeenCalled()

    // a servant who publishes: a role of a ministry
    await call('PUT', '/admin/users/reader-uid', 'owner', { role: 'servant' })
    await call('PUT', '/admin/directories/ministries', 'owner', { items: ['Публікації в каналі'] })
    await call('PUT', '/admin/ministry-roles', 'owner', {
      ministryRoles: {
        'Публікації в каналі': [ministryRole('r-publisher', { publish: true }, ['reader-uid'])]
      }
    })
    expect((await call('POST', '/telegram/preview', 'reader', topic)).body).toEqual({
      messages: ['<b>Тема</b>\n\n<blockquote>Вірш\n<i>Від Матвія 1:1</i></blockquote>'],
      caption: null
    })
    expect(fetcher).not.toHaveBeenCalled()
    // and the title of the channel, for the app to say where the post went (the fake has none: its id)
    expect((await call('POST', '/telegram/publish', 'reader', topic)).body).toEqual({
      sent: 1,
      channel: '@test_channel'
    })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('a topic with a picture goes as a photo with the title, then the texts without it', async () => {
    const { call, fetcher } = setup()
    // a JPEG header is enough: Telegram is faked
    const withImage = { ...topic, image: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==' }

    expect((await call('POST', '/telegram/preview', 'owner', withImage)).body).toEqual({
      messages: ['<blockquote>Вірш\n<i>Від Матвія 1:1</i></blockquote>'],
      caption: '<b>Тема</b>'
    })
    expect((await call('POST', '/telegram/publish', 'owner', withImage)).body).toMatchObject({ sent: 2 })

    const [photo, message] = fetcher.mock.calls as unknown as [string, RequestInit][]
    expect(photo![0]).toMatch(/\/sendPhoto$/)
    const form = photo![1].body as FormData
    expect(form.get('caption')).toBe('<b>Тема</b>')
    expect(form.get('photo')).toBeInstanceOf(Blob)
    expect(message![0]).toMatch(/\/sendMessage$/)

    const notImage = { ...topic, image: 'data:text/html;base64,PHNjcmlwdD4=' }
    expect((await call('POST', '/telegram/publish', 'owner', notImage)).status).toBe(400)
  })

  it('rejects a body that is not a topic and unknown routes', async () => {
    const { call } = setup()
    expect((await call('POST', '/telegram/publish', 'owner', { title: '' })).status).toBe(400)
    expect((await call('GET', '/telegram/publish', 'owner')).status).toBe(404)
  })

  it('passes the error of Telegram to the app', async () => {
    const { call, fetcher } = setup()
    fetcher.mockResolvedValueOnce(
      new Response('{"description":"Forbidden: bot is not a member"}', { status: 403 })
    )
    expect(await call('POST', '/telegram/publish', 'owner', topic)).toMatchObject({
      status: 502,
      body: { error: 'telegram', message: 'Forbidden: bot is not a member' }
    })
  })
})

describe('roles kept by the administrators', () => {
  const role = (id: string, change: Record<string, unknown> = {}) => ({
    id,
    name: id,
    publish: false,
    send: false,
    sendToRoles: [],
    sendToPeople: false,
    messageDays: 1,
    manage: [],
    ...change
  })

  it('four statuses: the supervisor has every right, the reader none; the others are kept', async () => {
    const { call } = setup()
    for (const user of ['owner', 'pastor', 'musician']) await call('GET', '/me', user)
    const defaults = (await call('GET', '/admin/settings', 'owner')).body.roles as { id: string }[]
    expect(defaults.map((item) => item.id)).toEqual(['supervisor', 'admin', 'servant', 'reader'])

    // an administrator of people: gives the statuses, does not change the statuses themselves
    const roles = [
      role('reader', { publish: true }),
      role('servant'),
      role('admin', { name: 'Координатор', manage: ['users'] }),
      role('supervisor', { manage: [] }),
      role('bishop', { manage: ['roles'] })
    ]
    const saved = (await call('PUT', '/admin/roles', 'owner', { roles })).body.roles as {
      id: string
      name: string
      publish: boolean
      manage: string[]
    }[]
    // the four of them only, in their order; the reader without rights, the supervisor with all
    expect(saved.map((item) => item.id)).toEqual(['supervisor', 'admin', 'servant', 'reader'])
    expect(saved[0]!.manage).toHaveLength(5)
    expect(saved[3]!.publish).toBe(false)
    await call('PUT', '/admin/users/pastor-uid', 'owner', { role: 'admin' })

    expect((await call('GET', '/me', 'pastor')).body).toMatchObject({
      role: 'admin',
      roleName: 'Координатор',
      rights: { manage: ['users'] }
    })
    expect((await call('GET', '/admin/users', 'pastor')).status).toBe(200)
    expect((await call('PUT', '/admin/users/musician-uid', 'pastor', { role: 'servant' })).status).toBe(200)
    expect((await call('PUT', '/admin/roles', 'pastor', { roles })).status).toBe(403)
    expect((await call('PUT', '/admin/directories/locations', 'pastor', { items: ['Церква'] })).status).toBe(
      403
    )
    // no status that is not one of the four
    expect((await call('PUT', '/admin/users/musician-uid', 'pastor', { role: 'bishop' })).status).toBe(400)
  })

  it('a supervisor adds a status of their own; an administrator changes its rights, not the list', async () => {
    const { call } = setup()
    for (const user of ['owner', 'pastor', 'musician']) await call('GET', '/me', user)
    const roles = (await call('GET', '/admin/settings', 'owner')).body.roles as { id: string }[]
    const publisher = role('status-publisher', { name: 'Публікатор', publish: true })
    const saved = (await call('PUT', '/admin/roles', 'owner', { roles: [...roles, publisher] })).body
      .roles as {
      id: string
    }[]
    // between the administrator and the servant
    expect(saved.map((item) => item.id)).toEqual([
      'supervisor',
      'admin',
      'status-publisher',
      'servant',
      'reader'
    ])
    await call('PUT', '/admin/users/musician-uid', 'owner', { role: 'status-publisher' })
    expect((await call('GET', '/me', 'musician')).body).toMatchObject({
      role: 'status-publisher',
      roleName: 'Публікатор',
      rights: { publish: true },
      canReceive: true
    })

    // an administrator with the statuses changes its rights, but adds or removes none
    await call('PUT', '/admin/users/pastor-uid', 'owner', { role: 'admin' })
    const list = (await call('GET', '/admin/settings', 'pastor')).body.roles as {
      id: string
      send: boolean
    }[]
    expect(
      (
        await call('PUT', '/admin/roles', 'pastor', {
          roles: list.map((item) => (item.id === 'status-publisher' ? { ...item, send: true } : item))
        })
      ).status
    ).toBe(200)
    expect(
      (
        await call('PUT', '/admin/roles', 'pastor', {
          roles: list.filter((item) => item.id !== 'status-publisher')
        })
      ).status
    ).toBe(403)
    expect(
      (await call('PUT', '/admin/roles', 'pastor', { roles: [...list, role('status-new')] })).status
    ).toBe(403)

    // removed by the supervisor: its people serve
    await call('PUT', '/admin/roles', 'owner', {
      roles: list.filter((item) => item.id !== 'status-publisher')
    })
    expect((await call('GET', '/me', 'musician')).body).toMatchObject({
      rights: { publish: false },
      canReceive: true
    })
  })

  it('a role of the old version is a servant', async () => {
    const { call, env } = setup()
    await call('GET', '/me', 'pastor')
    const record = JSON.parse((await env.USERS.get('user:pastor-uid'))!)
    await env.USERS.put('user:pastor-uid', JSON.stringify({ ...record, role: 'publisher' }))
    expect((await call('GET', '/me', 'pastor')).body).toMatchObject({ role: 'servant', canReceive: true })
  })

  it('whom a status writes to, and how long its messages are kept', async () => {
    const { call, clock } = setup()
    for (const user of ['owner', 'pastor', 'musician', 'leader']) await call('GET', '/me', user)
    const roles = [
      role('reader'),
      role('servant'),
      role('admin', { send: true, sendToRoles: ['supervisor'], messageDays: 3 }),
      role('supervisor')
    ]
    await call('PUT', '/admin/roles', 'owner', { roles })
    await call('PUT', '/admin/users/pastor-uid', 'owner', { role: 'admin' })
    await call('PUT', '/admin/users/musician-uid', 'owner', { role: 'servant' })
    await call('PUT', '/admin/users/leader-uid', 'owner', { role: 'supervisor' })

    const answer = (await call('GET', '/messages/recipients', 'pastor')).body
    expect((answer.people as { uid: string }[]).map((person) => person.uid)).toEqual(['leader-uid'])
    expect(answer.roles).toEqual([{ id: 'supervisor', name: 'supervisor' }])
    expect((await call('POST', '/messages', 'pastor', { to: ['musician-uid'], text: 'Ні' })).status).toBe(400)

    expect(
      (await call('POST', '/messages', 'pastor', { roles: ['supervisor'], text: 'Супервайзерам' })).body
    ).toEqual({ sent: 1 })
    clock.now += 2 * 24 * 60 * 60 * 1000
    expect((await call('GET', '/messages', 'leader')).body.messages).toHaveLength(1)
    clock.now += 2 * 24 * 60 * 60 * 1000
    expect((await call('GET', '/messages', 'leader')).body.messages).toHaveLength(0)

    // a servant without a role that writes writes to nobody
    expect((await call('POST', '/messages', 'musician', { to: ['leader-uid'], text: 'Привіт' })).status).toBe(
      403
    )
  })

  it('the roles of a ministry: the leaders lead it, a role writes to its people and invites', async () => {
    const { call } = setup()
    for (const user of ['owner', 'pastor', 'musician', 'leader', 'reader']) await call('GET', '/me', user)
    await call('PUT', '/admin/directories/ministries', 'owner', { items: ['Музичне служіння', 'Інше'] })
    for (const uid of ['pastor-uid', 'leader-uid'])
      await call('PUT', `/admin/users/${uid}`, 'owner', { role: 'servant' })
    await call('PUT', '/admin/users/musician-uid', 'owner', { ministries: ['Музичне служіння'] })
    await call('PUT', '/admin/users/reader-uid', 'owner', { ministries: ['Інше'] })

    const saved = await call('PUT', '/admin/ministry-roles', 'owner', {
      ministryRoles: {
        'Музичне служіння': [
          ministryRole('r-lead', { lead: true }, ['pastor-uid']),
          ministryRole('r-worship', { send: true, invite: true }, ['leader-uid'])
        ]
      }
    })
    expect(saved.body.leaders).toEqual({ 'Музичне служіння': ['pastor-uid'] })
    // an unknown ministry, a bad role
    expect(
      (await call('PUT', '/admin/ministry-roles', 'owner', { ministryRoles: { Невідоме: [] } })).status
    ).toBe(400)
    expect(
      (
        await call('PUT', '/admin/ministry-roles', 'owner', {
          ministryRoles: { Інше: [{ id: 'bad id', name: '' }] }
        })
      ).status
    ).toBe(400)
    expect((await call('PUT', '/admin/ministry-roles', 'pastor', { ministryRoles: {} })).status).toBe(403)

    expect((await call('GET', '/me', 'pastor')).body).toMatchObject({
      leads: ['Музичне служіння'],
      ministryRoles: { 'Музичне служіння': ['r-lead'] },
      rights: { invite: ['Музичне служіння'], approveIn: ['Музичне служіння'] }
    })
    expect((await call('GET', '/me', 'leader')).body).toMatchObject({
      leads: [],
      rights: {
        send: true,
        invite: ['Музичне служіння'],
        approveIn: [],
        sendToMinistries: ['Музичне служіння']
      }
    })
    // the people of the ministry: its members and the people of its roles, not the others
    const answer = (await call('GET', '/messages/recipients', 'leader')).body
    expect((answer.people as { uid: string }[]).map((person) => person.uid).sort()).toEqual([
      'musician-uid',
      'pastor-uid'
    ])
    expect(answer.ministries).toEqual(['Музичне служіння'])
    expect(
      (
        await call('POST', '/messages', 'leader', {
          ministries: ['Музичне служіння', 'Інше'],
          text: 'Репетиція'
        })
      ).body
    ).toEqual({ sent: 2 })

    // the leaders keep up when the ministry is renamed
    await call('PUT', '/admin/directories/ministries/rename', 'owner', {
      from: 'Музичне служіння',
      to: 'Прославлення'
    })
    expect((await call('GET', '/me', 'pastor')).body).toMatchObject({ leads: ['Прославлення'] })
  })

  it('a leader gives the roles of the ministry, not its leaders; the administrators give the leaders', async () => {
    const { call } = setup()
    for (const user of ['owner', 'pastor', 'musician', 'leader']) await call('GET', '/me', user)
    await call('PUT', '/admin/directories/ministries', 'owner', { items: ['Музичне служіння', 'Інше'] })
    for (const uid of ['pastor-uid', 'leader-uid', 'musician-uid'])
      await call('PUT', `/admin/users/${uid}`, 'owner', { role: 'servant' })
    await call('PUT', '/admin/ministry-roles', 'owner', {
      ministryRoles: {
        'Музичне служіння': [ministryRole('r-lead', { lead: true }, ['pastor-uid'])],
        Інше: [ministryRole('r-lead', { lead: true }, ['leader-uid'])]
      }
    })

    // the leader sees the roles of their own ministry only
    expect((await call('GET', '/ministry-roles', 'pastor')).body.ministryRoles).toEqual({
      'Музичне служіння': [ministryRole('r-lead', { lead: true }, ['pastor-uid'])]
    })
    expect((await call('GET', '/ministry-roles', 'musician')).status).toBe(403)

    // a new role with a musician; the leader's own role and a new leader are not theirs to give
    const changed = await call('PUT', `/ministry-roles/${encodeURIComponent('Музичне служіння')}`, 'pastor', {
      roles: [
        ministryRole('r-lead', { lead: true }, ['musician-uid']),
        ministryRole('r-music', { lead: true, invite: true }, ['musician-uid'])
      ]
    })
    expect(changed.body.roles).toEqual([
      ministryRole('r-lead', { lead: true }, ['pastor-uid']),
      ministryRole('r-music', { invite: true }, ['musician-uid'])
    ])
    expect((await call('GET', '/me', 'musician')).body).toMatchObject({
      leads: [],
      rights: { invite: ['Музичне служіння'] }
    })
    // not another ministry
    expect(
      (await call('PUT', `/ministry-roles/${encodeURIComponent('Інше')}`, 'pastor', { roles: [] })).status
    ).toBe(403)
    // an administrator gives the leaders there too
    const given = await call('PUT', `/ministry-roles/${encodeURIComponent('Інше')}`, 'owner', {
      roles: [ministryRole('r-lead', { lead: true }, ['musician-uid'])]
    })
    expect(given.body.leaders).toMatchObject({ Інше: ['musician-uid'] })
  })

  it('the leaders of the old version are the role "Лідер служіння"', async () => {
    const { call, env } = setup()
    await call('GET', '/me', 'pastor')
    await call('PUT', '/admin/directories/ministries', 'owner', { items: ['Молитовне служіння'] })
    await env.USERS.put('settings:leaders', JSON.stringify({ 'Молитовне служіння': ['pastor-uid'] }))
    const settings = (await call('GET', '/admin/settings', 'owner')).body
    expect(settings.ministryRoles).toMatchObject({
      'Молитовне служіння': [{ name: 'Лідер служіння', lead: true, uids: ['pastor-uid'] }]
    })
    expect(settings.leaders).toEqual({ 'Молитовне служіння': ['pastor-uid'] })
  })
})

describe('the posts of the channel', () => {
  const note = { title: 'Слово на тиждень', items: [{ kind: 'note', text: 'Бог є любов', verses: [] }] }

  /** the pastor approves (a status of their own), the leader publishes (a role of the channel), the musician writes */
  async function church() {
    const context = setup()
    const { call } = context
    for (const user of ['owner', 'pastor', 'musician', 'leader', 'reader']) await call('GET', '/me', user)
    const roles = (await call('GET', '/admin/settings', 'owner')).body.roles as { id: string }[]
    await call('PUT', '/admin/roles', 'owner', {
      roles: [
        ...roles,
        {
          id: 'status-pastor',
          name: 'Пастор',
          publish: false,
          approvePosts: true,
          send: false,
          sendToRoles: [],
          sendToPeople: false,
          messageDays: 1,
          manage: []
        }
      ]
    })
    await call('PUT', '/admin/users/pastor-uid', 'owner', { role: 'status-pastor' })
    for (const uid of ['musician-uid', 'leader-uid'])
      await call('PUT', `/admin/users/${uid}`, 'owner', { role: 'servant' })
    await call('PUT', '/admin/directories/ministries', 'owner', { items: ['Канал ХХЦ'] })
    await call('PUT', '/admin/ministry-roles', 'owner', {
      ministryRoles: { 'Канал ХХЦ': [ministryRole('r-lead', { lead: true, publish: true }, ['leader-uid'])] }
    })
    return context
  }

  it('sent, approved by the pastor, published by the administrator of the channel', async () => {
    const { call, fetcher, messages, clock } = await church()
    const told = async (uid: string, words: string) =>
      (await messages.forUser(uid, clock.now)).some(
        (message) => message.toUid === uid && message.text.includes(words)
      )

    // a servant who does not decide asks a pastor; a reader sends nothing
    expect((await call('POST', '/posts', 'reader', { kind: 'note', post: note })).status).toBe(403)
    expect((await call('POST', '/posts', 'musician', { kind: 'note', post: note })).body).toEqual({
      error: 'approval-needed'
    })
    expect(
      (await call('POST', '/posts', 'musician', { kind: 'note', post: note, approverUid: 'leader-uid' }))
        .status
    ).toBe(400)
    const sent = await call('POST', '/posts', 'musician', {
      kind: 'note',
      post: note,
      approverUid: 'pastor-uid'
    })
    const id = (sent.body.submission as { id: string }).id
    expect(sent.body.submission).toMatchObject({
      status: 'pending',
      approverName: 'pastor@example.com',
      title: 'Слово на тиждень'
    })
    expect(await told('pastor-uid', 'просить затвердити публікацію «Слово на тиждень»')).toBe(true)
    // the notice shows what is to approve
    expect(
      (await messages.forUser('pastor-uid', clock.now)).find((message) => message.text.includes('просить'))
        ?.attachment
    ).toEqual({ kind: 'note', post: { ...note, title: 'Слово на тиждень' } })

    // the queue of the channel shows it, waiting; it is not published before the approval
    const queue = (await call('GET', '/posts', 'leader')).body
    expect(queue).toMatchObject({ canPublish: true, canApprove: false })
    // the people come by their last visit: the same moment here, in any order
    expect((queue.approvers as { uid: string }[]).map((person) => person.uid).sort()).toEqual([
      'owner-uid',
      'pastor-uid'
    ])
    expect(queue.submissions).toMatchObject([{ id, status: 'pending' }])
    expect((await call('POST', `/posts/${id}/publish`, 'leader', {})).body).toEqual({ error: 'not-approved' })

    // only its approver approves
    expect((await call('POST', `/posts/${id}/approve`, 'leader', {})).status).toBe(403)
    expect((await call('POST', `/posts/${id}/approve`, 'pastor', {})).body.submission).toMatchObject({
      status: 'approved'
    })
    expect(await told('musician-uid', 'затверджено')).toBe(true)
    expect(await told('leader-uid', 'Затверджено для каналу')).toBe(true)

    // the administrator of the channel adds a picture and publishes it
    expect((await call('POST', `/posts/${id}/publish`, 'musician', {})).status).toBe(403)
    fetcher.mockClear()
    const published = await call('POST', `/posts/${id}/publish`, 'leader', {
      image: 'data:image/jpeg;base64,/9j/4AAQSkZJRg=='
    })
    expect(published.body.submission).toMatchObject({ status: 'published', publishedBy: 'Лідер' })
    const methods = fetcher.mock.calls.map(([url]) => String(url).split('/').at(-1))
    expect(methods).toEqual(expect.arrayContaining(['sendPhoto', 'sendMessage']))
    expect(await told('musician-uid', 'опубліковано в каналі')).toBe(true)
  })

  it('«Новини»: what went to the channel, by days, for everyone who signed in, with its picture', async () => {
    const { call, fetcher, clock, news } = await church()
    // Telegram: the photo sent comes back with the id of its file; the file is given by it
    fetcher.mockImplementation(async (url: unknown) => {
      const method = String(url).split('/').at(-1)
      if (method === 'sendPhoto')
        return new Response(
          JSON.stringify({
            ok: true,
            result: { message_id: 7, photo: [{ file_id: 'small-id' }, { file_id: 'photo-file-id' }] }
          })
        )
      if (method === 'getFile')
        return new Response(JSON.stringify({ ok: true, result: { file_path: 'photos/1.jpg' } }))
      if (String(url).includes('/file/bot'))
        return new Response('JPEG', { headers: { 'content-type': 'image/jpeg' } })
      return new Response('{"ok":true}')
    })

    // nothing yet; guests do not read them
    expect((await call('GET', '/news', 'reader')).body).toEqual({ days: [], latestAt: null, unread: null })
    expect((await call('GET', '/news')).status).toBe(401)

    // a post sent, approved and published with a picture of the device
    const sent = await call('POST', '/posts', 'musician', {
      kind: 'note',
      post: note,
      approverUid: 'pastor-uid'
    })
    const id = (sent.body.submission as { id: string }).id
    await call('POST', `/posts/${id}/approve`, 'pastor', {})
    clock.now = Date.parse('2026-12-08T10:00:00Z')
    await call('POST', `/posts/${id}/publish`, 'leader', { image: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==' })
    // a topic published straight from the Topics page, a day later
    clock.now = Date.parse('2026-12-09T08:00:00Z')
    await call('POST', '/telegram/publish', 'leader', topic)

    const list = (await call('GET', '/news?since=' + Date.parse('2026-12-08T12:00:00Z'), 'reader')).body
    expect(list).toEqual({
      days: [
        { day: '2026-12-09', count: 1 },
        { day: '2026-12-08', count: 1 }
      ],
      latestAt: Date.parse('2026-12-09T08:00:00Z'),
      unread: 1
    })
    const [first] = (await call('GET', '/news/2026-12-08', 'reader')).body.items as {
      id: string
      post: { image?: string; items: unknown[] }
    }[]
    // a copy of the post as it went, the picture as Telegram keeps it (not the bytes of the device)
    expect(first).toMatchObject({
      kind: 'note',
      title: 'Слово на тиждень',
      authorName: 'Музикант',
      publishedBy: 'Лідер'
    })
    expect(first!.post).toEqual({ ...note, image: 'tg:photo-file-id' })
    expect((await call('GET', '/news/2026-12-09', 'reader')).body.items).toMatchObject([
      { kind: 'topic', title: 'Тема', post: topic }
    ])

    // its picture: for a reader too; another picture is the servants' only
    const picture = await call('GET', '/files/tg%3Aphoto-file-id', 'reader')
    expect(picture.status).toBe(200)
    expect(picture.headers.get('cache-control')).toContain('immutable')
    expect((await call('GET', '/files/tg%3Aother-id', 'reader')).status).toBe(403)
    expect((await call('GET', '/files/tg%3Aother-id', 'musician')).status).toBe(200)

    // the ones who publish take one out (the channel keeps it)
    expect((await call('DELETE', `/news/${first!.id}`, 'reader')).status).toBe(403)
    expect((await call('DELETE', `/news/${first!.id}`, 'leader')).body).toEqual({ removed: first!.id })
    expect(news.items.map((item) => item.day)).toEqual(['2026-12-09'])
    expect((await call('DELETE', `/news/${first!.id}`, 'leader')).status).toBe(404)
  })

  it('the archive of the pictures: what is known of them; removed from the channel too', async () => {
    const { call, fetcher, used, older, clock } = await church()
    fetcher.mockImplementation(async (url: unknown) => {
      const method = String(url).split('/').at(-1)
      if (method === 'getUpdates')
        return new Response(
          JSON.stringify({
            ok: true,
            result: [{ channel_post: { chat: { id: -100555, type: 'channel', title: 'ХХЦ — файли' } } }]
          })
        )
      if (method === 'sendPhoto')
        return new Response(
          JSON.stringify({ ok: true, result: { message_id: 77, photo: [{ file_id: 'kept-id-00001' }] } })
        )
      return new Response('{"ok":true}')
    })
    await call('POST', '/posts/storage', 'leader', {})
    const jpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRg=='
    clock.now = Date.UTC(2026, 10, 5, 12)
    expect(
      (await call('POST', '/posts/upload', 'musician', { image: jpeg, title: 'Заставка' })).body
    ).toEqual({
      image: 'tg:kept-id-00001'
    })
    const list = (await call('GET', '/pictures', 'musician')).body
    expect(list).toEqual({
      pictures: [
        {
          id: 'tg:kept-id-00001',
          messageId: 77,
          title: 'Заставка',
          uid: 'musician-uid',
          name: 'Музикант',
          createdAt: clock.now,
          removable: true
        }
      ],
      canImport: false
    })
    // by the day it was kept, and by its title or keeper
    const day = Date.UTC(2026, 10, 5)
    expect((await call('GET', `/pictures?from=${day + 86_400_000}`, 'musician')).body.pictures).toEqual([])
    expect(
      (await call('GET', `/pictures?from=${day}&to=${day + 86_400_000}`, 'musician')).body.pictures
    ).toHaveLength(1)
    expect((await call('GET', '/pictures?q=заставка', 'musician')).body.pictures).toHaveLength(1)
    expect((await call('GET', '/pictures?q=інше', 'musician')).body.pictures).toEqual([])
    expect((await call('GET', '/pictures', 'reader')).status).toBe(403)

    // the pictures kept before the archive: the publishers bring them in (they stay in the channel)
    older.push({ id: 'tg:older-id-0001', messageId: null, title: '', uid: '', name: '', createdAt: 1 })
    expect((await call('POST', '/pictures/import', 'musician')).status).toBe(403)
    expect((await call('POST', '/pictures/import', 'leader')).body).toEqual({ added: 1 })
    expect((await call('POST', '/pictures/import', 'leader')).body).toEqual({ added: 0 })

    // removed: not by another; in use, asked again; the message of the channel goes too
    const path = `/pictures/${encodeURIComponent('tg:kept-id-00001')}`
    expect((await call('DELETE', path, 'pastor')).status).toBe(403)
    used['tg:kept-id-00001'] = 2
    expect((await call('DELETE', path, 'musician')).body).toEqual({ error: 'in-use', uses: 2 })
    expect((await call('DELETE', `${path}?force=1`, 'musician')).body).toEqual({
      removed: 'tg:kept-id-00001',
      channel: true
    })
    const deleted = fetcher.mock.calls.find(([url]) => String(url).endsWith('/deleteMessage'))!
    expect(JSON.parse(String(deleted[1]!.body))).toEqual({ chat_id: '-100555', message_id: 77 })
    // a picture kept before: from the archive only
    expect(
      (await call('DELETE', `/pictures/${encodeURIComponent('tg:older-id-0001')}`, 'leader')).body
    ).toEqual({ removed: 'tg:older-id-0001', channel: false })
    expect((await call('GET', '/pictures', 'leader')).body.pictures).toEqual([])
  })

  it('a picture asked by a task: kept in the private channel of Telegram, approved, published with a post', async () => {
    const { call, fetcher, env, messages, schedule, posts, clock } = await church()
    // Telegram: the private channel among the updates, the file of a picture sent, the file asked for
    fetcher.mockImplementation(async (url: unknown) => {
      const method = String(url).split('/').at(-1)
      if (method === 'getUpdates')
        return new Response(
          JSON.stringify({
            ok: true,
            result: [{ channel_post: { chat: { id: -100555, type: 'channel', title: 'ХХЦ — файли' } } }]
          })
        )
      if (method === 'sendPhoto')
        return new Response(
          JSON.stringify({
            ok: true,
            result: { photo: [{ file_id: 'small-id-0001' }, { file_id: 'large-id-0001' }] }
          })
        )
      if (method === 'getFile')
        return new Response(JSON.stringify({ ok: true, result: { file_path: 'photos/1.jpg' } }))
      if (String(url).includes('/file/bot'))
        return new Response('JPEG', { headers: { 'content-type': 'image/jpeg' } })
      return new Response('{"ok":true}')
    })
    const jpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRg=='
    // no private channel yet: no picture is kept
    expect((await call('POST', '/posts/upload', 'musician', { image: jpeg })).body).toEqual({
      error: 'no-storage'
    })
    expect((await call('POST', '/posts/storage', 'musician', {})).status).toBe(403)
    expect((await call('POST', '/posts/storage', 'leader', {})).body).toEqual({
      storage: { title: 'ХХЦ — файли' }
    })
    expect((await call('GET', '/posts', 'musician')).body.storage).toEqual({ title: 'ХХЦ — файли' })

    // the pastor asks the musician for a picture; the musician uploads it and sends it for the task
    const task = await call('POST', '/post-tasks', 'pastor', {
      assigneeUid: 'musician-uid',
      text: 'Картинка до анонсу',
      approverUid: 'pastor-uid',
      kind: 'image'
    })
    const taskId = (task.body.task as { id: string; kind: string }).id
    expect(task.body.task).toMatchObject({ kind: 'image' })
    const uploaded = await call('POST', '/posts/upload', 'musician', { image: jpeg })
    expect(uploaded.body).toEqual({ image: 'tg:large-id-0001' })
    const picture = await call('POST', '/posts', 'musician', {
      kind: 'image',
      post: { title: 'Картинка до анонсу', items: [], image: 'tg:large-id-0001' },
      taskId
    })
    const pictureId = (picture.body.submission as { id: string }).id
    expect(picture.body.submission).toMatchObject({ kind: 'image', status: 'pending' })
    await call('POST', `/posts/${pictureId}/approve`, 'pastor', {})

    // the servants see it through the worker
    const file = await handle(
      new Request('https://worker.test/files/tg%3Alarge-id-0001', {
        headers: { origin: 'https://garevna.github.io', authorization: 'Bearer musician' }
      }),
      env,
      {
        verify: async (token: string) => users[token]!,
        fetcher: fetcher as unknown as typeof fetch,
        messages,
        schedule,
        posts,
        now: () => clock.now
      }
    )
    expect(file.headers.get('content-type')).toBe('image/jpeg')
    expect(await file.text()).toBe('JPEG')

    // the pastor's post is published with the approved picture: sent by its id, not again
    const own = await call('POST', '/posts', 'pastor', { kind: 'note', post: note })
    const ownId = (own.body.submission as { id: string }).id
    fetcher.mockClear()
    const published = await call('POST', `/posts/${ownId}/publish`, 'leader', { imageFrom: pictureId })
    expect(published.body.submission).toMatchObject({
      status: 'published',
      post: { image: 'tg:large-id-0001' }
    })
    const photo = fetcher.mock.calls.find(([url]) => String(url).endsWith('/sendPhoto'))!
    expect(JSON.parse(String(photo[1]!.body))).toMatchObject({ photo: 'large-id-0001' })
    expect((await call('GET', '/posts', 'leader')).body.submissions).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: pictureId, status: 'published' })])
    )
  })

  it('a task answered by a reply to its message, with a picture: it goes for the approval', async () => {
    const { call, messages, clock, posts } = await church()
    const task = await call('POST', '/post-tasks', 'pastor', {
      assigneeUid: 'musician-uid',
      text: 'Заставка до анонсу',
      approverUid: 'pastor-uid'
    })
    const taskId = (task.body.task as { id: string }).id
    // the message of the task asks to be answered in the app
    const asked = (await messages.forUser('musician-uid', clock.now)).find(
      (message) => message.toUid === 'musician-uid'
    )!
    expect(asked.asks).toEqual([{ eventId: taskId, day: '', uid: 'musician-uid', as: 'task' }])

    // a picture of the device stays out of a message; one kept in Telegram goes
    const picture = { kind: 'image', post: { title: '', items: [], image: 'tg:file-id-00001' } }
    expect(
      (
        await call('POST', '/messages', 'musician', {
          replyTo: asked.id,
          text: 'Готово',
          attachment: {
            kind: 'image',
            post: { title: '', items: [], image: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==' }
          }
        })
      ).status
    ).toBe(400)
    const reply = await call('POST', '/messages', 'musician', {
      replyTo: asked.id,
      text: 'Готово',
      attachment: picture
    })
    expect(reply.body).toMatchObject({
      sent: 1,
      submission: {
        kind: 'image',
        status: 'pending',
        approverUid: 'pastor-uid',
        title: 'Заставка до анонсу',
        taskId
      }
    })
    expect((await posts.task(taskId))!.status).toBe('done')
    // the pastor sees the picture in the reply too
    const got = (await messages.forUser('pastor-uid', clock.now)).find(
      (message) => message.text === 'Готово'
    )!
    expect(got.attachment).toMatchObject({ kind: 'image', post: { image: 'tg:file-id-00001' } })
  })

  it('a pastor needs no approval of their own; returned with a word; a task says who approves', async () => {
    const { call, messages, clock } = await church()
    const own = await call('POST', '/posts', 'pastor', { kind: 'note', post: note })
    expect(own.body.submission).toMatchObject({ status: 'approved', approverUid: null })

    // the administrator of the channel returns it with a word to its author
    const id = (own.body.submission as { id: string }).id
    expect(
      (await call('POST', `/posts/${id}/return`, 'leader', { comment: 'Додайте вірш' })).body.submission
    ).toMatchObject({ status: 'returned', comment: 'Додайте вірш' })
    expect(
      (await messages.forUser('pastor-uid', clock.now)).some((message) =>
        message.text.includes('Додайте вірш')
      )
    ).toBe(true)

    // the pastor asks the musician to prepare one, approved by the pastor
    expect(
      (await call('POST', '/post-tasks', 'musician', { assigneeUid: 'leader-uid', text: 'x' })).status
    ).toBe(403)
    const task = await call('POST', '/post-tasks', 'pastor', {
      assigneeUid: 'musician-uid',
      text: 'Анонс молодіжної зустрічі',
      approverUid: 'pastor-uid',
      due: '2099-12-31'
    })
    expect(task.body.task).toMatchObject({ due: '2099-12-31' })
    expect(
      (await messages.forUser('musician-uid', clock.now)).some((message) =>
        message.text.includes('Термін: до 31 грудня 2099 р.')
      )
    ).toBe(true)
    // the last day is not in the past
    expect(
      (
        await call('POST', '/post-tasks', 'pastor', {
          assigneeUid: 'musician-uid',
          text: 'x',
          due: '2000-01-01'
        })
      ).status
    ).toBe(400)
    const taskId = (task.body.task as { id: string }).id
    expect((await call('GET', '/posts', 'musician')).body.tasks).toMatchObject([
      { id: taskId, status: 'open' }
    ])
    const answer = await call('POST', '/posts', 'musician', { kind: 'note', post: note, taskId })
    expect(answer.body.submission).toMatchObject({ status: 'pending', approverUid: 'pastor-uid', taskId })
    expect((await call('GET', '/posts', 'musician')).body.tasks).toMatchObject([
      { id: taskId, status: 'done' }
    ])
  })

  it('a task answered goes to the one who asked, not to every publisher of the channel', async () => {
    const { call, messages, clock } = await church()
    const task = await call('POST', '/post-tasks', 'pastor', {
      assigneeUid: 'musician-uid',
      text: 'Картинка до Різдва',
      kind: 'image'
    })
    const taskId = (task.body.task as { id: string }).id
    const answer = await call('POST', '/posts', 'musician', {
      kind: 'image',
      post: { title: '', items: [], image: 'tg:file-id-00002' },
      taskId
    })
    expect(answer.body.submission).toMatchObject({ status: 'approved', title: 'Картинка до Різдва', taskId })
    const told = async (uid: string) =>
      (await messages.forUser(uid, clock.now)).filter(
        (message) => message.toUid === uid && message.text.includes('Картинка до Різдва')
      )
    expect(await told('pastor-uid')).toMatchObject([
      { attachment: { kind: 'image', post: { image: 'tg:file-id-00002' } } }
    ])
    expect(await told('leader-uid')).toEqual([])
  })
})

describe('a reader asks for the status of a servant', () => {
  it('a new user is offered once to ask for it, not again', async () => {
    const { call } = setup()
    expect((await call('GET', '/me', 'reader')).body).toMatchObject({ offerStatus: true })
    expect((await call('PUT', '/me', 'reader', { offered: true })).body).toEqual({ offerStatus: false })
    expect((await call('GET', '/me', 'reader')).body).toMatchObject({ offerStatus: false })
  })

  it('the people who give the statuses are told; the status given answers the request', async () => {
    const { call, messages, clock } = setup()
    for (const user of ['owner', 'pastor', 'musician', 'reader']) await call('GET', '/me', user)
    // the pastor gives the statuses, the musician does not
    await call('PUT', '/admin/users/pastor-uid', 'owner', { role: 'admin' })
    await call('PUT', '/admin/users/musician-uid', 'owner', { role: 'servant' })

    const asked = await call('POST', '/status-request', 'reader', { note: 'Музичне служіння' })
    expect(asked.body.statusRequestAt).toEqual(expect.any(Number))
    expect((await call('GET', '/me', 'reader')).body).toMatchObject({
      statusRequestAt: asked.body.statusRequestAt
    })
    const told = async (uid: string) =>
      (await messages.forUser(uid, clock.now)).filter((message) =>
        message.text.includes('просить статус служителя')
      )
    expect(await told('owner-uid')).toHaveLength(1)
    expect((await told('pastor-uid'))[0]!.text).toContain('Музичне служіння')
    expect(await told('musician-uid')).toHaveLength(0)
    // asked again: nobody is told twice
    await call('POST', '/status-request', 'reader', {})
    expect(await told('pastor-uid')).toHaveLength(1)
    // a servant does not ask
    expect((await call('POST', '/status-request', 'musician', {})).status).toBe(409)

    // the administrators see the request; the status given answers it, and the reader is told
    const users = (await call('GET', '/admin/users', 'pastor')).body.users as {
      uid: string
      statusRequest?: unknown
    }[]
    expect(users.find((user) => user.uid === 'reader-uid')!.statusRequest).toMatchObject({
      note: 'Музичне служіння'
    })
    await call('PUT', '/admin/users/reader-uid', 'pastor', { role: 'servant' })
    expect((await call('GET', '/me', 'reader')).body).toMatchObject({
      role: 'servant',
      statusRequestAt: null
    })
    const toReader = (await messages.forUser('reader-uid', clock.now)).filter(
      (message) => message.toUid === 'reader-uid'
    )
    expect(toReader[0]!.text).toContain('Вам надано статус «Служитель»')
    // the app greets them with the status once
    expect((await call('GET', '/me', 'reader')).body).toMatchObject({
      statusGranted: 'Служитель',
      serviceChannel: null
    })
    expect((await call('PUT', '/me', 'reader', { greeted: true })).body).toEqual({ statusGranted: null })
    expect((await call('GET', '/me', 'reader')).body).toMatchObject({ statusGranted: null })
  })
})

describe('the resources of the ministries', () => {
  it('the kinds of materials: kept by the planners of the schedule', async () => {
    const { call } = setup()
    for (const user of ['owner', 'pastor']) await call('GET', '/me', user)
    const defaults = (await call('GET', '/admin/settings', 'owner')).body.materialKinds as {
      name: string
      group: string
    }[]
    expect(defaults.filter((kind) => kind.group === 'participants').map((kind) => kind.name)).toEqual([
      'Пам’ятка служіння (буклет)',
      'Путівник по служінню (програма зустрічі)'
    ])
    const kinds = [{ id: 'k-plan', name: 'План служіння', group: 'team' }]
    expect((await call('PUT', '/admin/material-kinds', 'pastor', { kinds })).status).toBe(403)
    expect(
      (await call('PUT', '/admin/material-kinds', 'owner', { kinds: [...kinds, ...kinds] })).status
    ).toBe(400)
    expect((await call('PUT', '/admin/material-kinds', 'owner', { kinds })).body).toEqual({ kinds })
    expect((await call('GET', '/schedule', 'owner')).body.materialKinds).toEqual(kinds)
  })

  it('the title of a video of YouTube comes by itself', async () => {
    const { call, fetcher } = setup()
    await call('GET', '/me', 'owner')
    fetcher.mockImplementation(async (url: unknown) =>
      String(url).startsWith('https://www.youtube.com/oembed')
        ? new Response(JSON.stringify({ title: 'Недільне служіння', author_name: 'ХХЦ' }))
        : new Response('{}', { status: 404 })
    )
    expect(
      (
        await call(
          'GET',
          `/youtube?url=${encodeURIComponent('https://www.youtube.com/watch?v=dQw4w9WgXcQ')}`,
          'owner'
        )
      ).body
    ).toEqual({ title: 'Недільне служіння', author: 'ХХЦ' })
    expect(
      (await call('GET', `/youtube?url=${encodeURIComponent('https://example.com/x')}`, 'owner')).status
    ).toBe(400)
  })
})

describe('deputies of the leaders', () => {
  const CHANNEL = 'Канал ХХЦ'

  async function church() {
    const context = setup()
    const { call, clock } = context
    clock.now = Date.parse('2026-10-12T06:00:00Z')
    for (const user of ['owner', 'pastor', 'musician', 'leader', 'reader']) await call('GET', '/me', user)
    for (const uid of ['pastor-uid', 'leader-uid', 'musician-uid'])
      await call('PUT', `/admin/users/${uid}`, 'owner', { role: 'servant' })
    await call('PUT', '/admin/directories/ministries', 'owner', { items: [CHANNEL] })
    await call('PUT', '/admin/ministry-roles', 'owner', {
      ministryRoles: {
        [CHANNEL]: [
          ministryRole('r-lead', { lead: true }, ['pastor-uid']),
          ministryRole('r-deputy', { deputy: true }, ['leader-uid'])
        ]
      }
    })
    return context
  }

  it('the leader hands the duties over; nothing changes until the deputy accepts; they go back', async () => {
    const { call, messages, clock } = await church()
    // to a deputy only, by the leader (or an administrator)
    expect(
      (await call('POST', '/handover', 'pastor', { ministry: CHANNEL, toUid: 'musician-uid' })).status
    ).toBe(400)
    expect(
      (await call('POST', '/handover', 'musician', { ministry: CHANNEL, toUid: 'leader-uid' })).status
    ).toBe(403)
    expect(
      (
        await call('POST', '/handover', 'pastor', {
          ministry: CHANNEL,
          toUid: 'leader-uid',
          until: '2026-10-01'
        })
      ).status
    ).toBe(400)

    const asked = await call('POST', '/handover', 'pastor', { ministry: CHANNEL, toUid: 'leader-uid' })
    expect(asked.body.handover).toMatchObject({
      fromUid: 'pastor-uid',
      toUid: 'leader-uid',
      status: 'pending'
    })
    expect((await call('GET', '/me', 'leader')).body).toMatchObject({
      leads: [],
      handovers: [{ ministry: CHANNEL, status: 'pending', fromUid: 'pastor-uid' }]
    })
    expect((await messages.forUser('leader-uid', clock.now))[0]!.text).toContain(
      "Прохання прийняти обов'язки"
    )

    // only the deputy asked answers
    expect(
      (await call('POST', '/handover/answer', 'musician', { ministry: CHANNEL, answer: 'accept' })).status
    ).toBe(404)
    await call('POST', '/handover/answer', 'leader', { ministry: CHANNEL, answer: 'accept' })
    expect((await call('GET', '/me', 'leader')).body).toMatchObject({
      leads: [CHANNEL],
      rights: { invite: [CHANNEL], approveIn: [CHANNEL] }
    })
    expect(
      (await messages.forUser('pastor-uid', clock.now)).some((message) =>
        message.text.includes('прийняв(ла)')
      )
    ).toBe(true)
    // the leader keeps leading
    expect((await call('GET', '/me', 'pastor')).body).toMatchObject({ leads: [CHANNEL] })

    // the deputy gives the duties back
    expect((await call('DELETE', '/handover', 'musician', { ministry: CHANNEL })).status).toBe(403)
    expect((await call('DELETE', '/handover', 'leader', { ministry: CHANNEL })).body).toEqual({
      removed: CHANNEL
    })
    expect((await call('GET', '/me', 'leader')).body).toMatchObject({ leads: [], handovers: [] })
  })

  it('an administrator hands over for a leader who cannot; a last day ends it; a declined one is gone', async () => {
    const { call, clock } = await church()
    await call('POST', '/handover', 'owner', { ministry: CHANNEL, toUid: 'leader-uid', until: '2026-10-14' })
    await call('POST', '/handover/answer', 'leader', { ministry: CHANNEL, answer: 'decline' })
    expect((await call('GET', '/me', 'leader')).body).toMatchObject({ leads: [], handovers: [] })

    const asked = await call('POST', '/handover', 'owner', {
      ministry: CHANNEL,
      toUid: 'leader-uid',
      until: '2026-10-14'
    })
    // the duties are the leader's, asked by the administrator
    expect(asked.body.handover).toMatchObject({ fromUid: 'pastor-uid', byUid: 'owner-uid' })
    await call('POST', '/handover/answer', 'leader', { ministry: CHANNEL, answer: 'accept' })
    expect((await call('GET', '/admin/settings', 'owner')).body.leaders).toEqual({
      [CHANNEL]: ['pastor-uid', 'leader-uid']
    })
    clock.now = Date.parse('2026-10-15T06:00:00Z')
    expect((await call('GET', '/me', 'leader')).body).toMatchObject({ leads: [] })
  })

  it('the deputies are given by the administrators, not by the leader', async () => {
    const { call } = await church()
    const changed = await call('PUT', `/ministry-roles/${encodeURIComponent(CHANNEL)}`, 'pastor', {
      roles: [
        ministryRole('r-lead', { lead: true }, ['pastor-uid']),
        ministryRole('r-deputy', { deputy: true }, ['musician-uid']),
        ministryRole('r-new', { deputy: true }, ['musician-uid'])
      ]
    })
    expect(changed.body.roles).toEqual([
      ministryRole('r-lead', { lead: true }, ['pastor-uid']),
      ministryRole('r-deputy', { deputy: true }, ['leader-uid']),
      ministryRole('r-new', {}, ['musician-uid'])
    ])
  })
})

describe('home groups', () => {
  async function church() {
    const context = setup()
    const { call } = context
    for (const user of ['owner', 'pastor', 'musician', 'leader', 'reader']) await call('GET', '/me', user)
    for (const uid of ['pastor-uid', 'leader-uid', 'musician-uid'])
      await call('PUT', `/admin/users/${uid}`, 'owner', { role: 'servant' })
    return context
  }

  it('an administrator creates a group and gives its leader; the leader keeps the rest', async () => {
    const { call } = await church()
    expect(
      (await call('POST', '/groups', 'pastor', { name: 'Салтівка', leaderUid: 'leader-uid' })).status
    ).toBe(403)
    expect((await call('POST', '/groups', 'owner', { name: 'Салтівка', leaderUid: 'nobody' })).status).toBe(
      400
    )
    const created = await call('POST', '/groups', 'owner', { name: 'Салтівка', leaderUid: 'leader-uid' })
    const id = (created.body.group as { id: string }).id
    expect(created.body.group).toMatchObject({ name: 'Салтівка', leaderName: 'Лідер', weekday: null })

    const path = `/groups/${id}`
    const members = [
      { id: 'm1', name: 'Ганна', birthday: '1950-03-08', note: 'Переселенка, потрібна допомога' },
      { id: 'm2', name: 'Петро', birthday: '--12-01', note: '' }
    ]
    const changed = await call('PUT', path, 'leader', {
      weekday: 3,
      time: '18:30',
      address: 'вул. Героїв Праці, 10',
      lat: 50.03,
      lng: 36.33,
      description: 'Біля метро',
      members,
      meetingNote: 'Тема: молитва'
    })
    expect(changed.body.group).toMatchObject({ weekday: 3, time: '18:30', members, own: true })
    // the leader does not rename the group or give it to another
    expect((await call('PUT', path, 'leader', { name: 'Інша' })).status).toBe(403)
    expect((await call('PUT', path, 'leader', { leaderUid: 'pastor-uid' })).status).toBe(403)
    expect((await call('PUT', path, 'leader', { weekday: 7 })).status).toBe(400)
    expect(
      (await call('PUT', path, 'leader', { members: [{ id: 'm3', name: 'Х', birthday: '31.12' }] })).status
    ).toBe(400)
    // another servant changes nothing
    expect((await call('PUT', path, 'musician', { time: '19:00' })).status).toBe(403)

    // the others see the day, the place and the names; the birthdays and the notes stay with the leader
    const seen = (await call('GET', '/groups', 'musician')).body.groups as Record<string, unknown>[]
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({
      weekday: 3,
      address: 'вул. Героїв Праці, 10',
      leaderName: 'Лідер',
      meetingNote: '',
      own: false,
      members: [
        { name: 'Ганна', birthday: null, note: '' },
        { name: 'Петро', birthday: null, note: '' }
      ]
    })
    // the supervisors see it whole
    expect(
      ((await call('GET', '/groups', 'owner')).body.groups as { members: unknown }[])[0]!.members
    ).toEqual(members)
    // an administrator who is not a supervisor does not change the members
    await call('PUT', '/admin/users/pastor-uid', 'owner', { role: 'admin' })
    expect((await call('PUT', path, 'pastor', { members: [] })).status).toBe(403)
    expect((await call('PUT', path, 'pastor', { leaderUid: 'musician-uid' })).body.group).toMatchObject({
      leaderName: 'Музикант'
    })
    expect((await call('DELETE', path, 'musician')).status).toBe(403)
    expect((await call('DELETE', path, 'pastor')).body).toEqual({ removed: id })
  })

  it('anyone asks to join a group; its leader accepts; a move leaves the notes behind', async () => {
    const { call } = await church()
    const inbox = async (token: string) =>
      ((await call('GET', '/messages', token)).body.messages as { text: string }[]).map((item) => item.text)
    const place = {
      area: 'Салтівка',
      address: 'вул. Сонячна, 1',
      lat: 50,
      lng: 36.3,
      weekday: 3,
      time: '18:30'
    }
    const a = (await call('POST', '/groups', 'owner', { leaderUid: 'leader-uid', ...place })).body.group as {
      id: string
    }
    const b = (await call('POST', '/groups', 'owner', { leaderUid: 'musician-uid' })).body.group as {
      id: string
    }

    // a reader sees when the groups meet, the district and the leader: not the address, not the people
    const seen = (await call('GET', '/groups', 'reader')).body.groups as Record<string, unknown>[]
    expect(seen).toHaveLength(2)
    const seenA = seen.find((group) => group.id === a.id)
    expect(seenA).toMatchObject({
      area: 'Салтівка',
      address: '',
      weekday: 3,
      leaderName: 'Лідер',
      mine: false
    })
    expect(seenA).not.toHaveProperty('lat')

    // the request: with the consent, and a number that is a number
    const form = {
      name: 'Ганна Петрівна',
      birthday: '1950-03-08',
      phone: '+380501112233',
      about: 'Переселенка'
    }
    const ask = (token: string, id: string, body: object) =>
      call('POST', `/groups/${id}/request`, token, body)
    expect((await ask('reader', a.id, form)).status).toBe(400)
    expect((await ask('reader', a.id, { ...form, consent: true, phone: '050' })).status).toBe(400)
    expect((await ask('reader', 'g-nothing', { ...form, consent: true })).status).toBe(404)
    expect((await ask('reader', a.id, { ...form, consent: true })).body).toMatchObject({
      request: { groupId: a.id }
    })
    expect((await call('GET', '/me', 'reader')).body).toMatchObject({
      homeGroupId: null,
      groupRequest: { groupId: a.id }
    })
    // the leader is told, and sees the request in the group
    expect((await call('GET', '/me', 'leader')).body).toMatchObject({ groupRequests: 1, groups: true })
    expect((await inbox('leader')).join()).toContain('Ганна Петрівна просить прийняти')
    const led = ((await call('GET', '/groups', 'leader')).body.groups as Record<string, unknown>[]).find(
      (group) => group.id === a.id
    )
    expect(led).toMatchObject({ own: true, requests: [{ uid: 'reader-uid', ...form }] })
    // the people of the group do not see it; another leader does not accept it
    expect(
      (await call('POST', `/groups/${a.id}/requests/reader-uid`, 'musician', { accept: true })).status
    ).toBe(403)
    const accepted = await call('POST', `/groups/${a.id}/requests/reader-uid`, 'leader', { accept: true })
    expect(accepted.body.group).toMatchObject({
      requests: [],
      members: [{ uid: 'reader-uid', name: 'Ганна Петрівна', phone: '+380501112233', about: 'Переселенка' }]
    })
    expect((await call('GET', '/me', 'reader')).body).toMatchObject({ homeGroupId: a.id, groupRequest: null })
    expect((await call('GET', '/me', 'leader')).body).toMatchObject({ groupRequests: 0 })
    // a member sees the address of their group and the names in it
    const mine = ((await call('GET', '/groups', 'reader')).body.groups as Record<string, unknown>[]).find(
      (group) => group.mine
    )
    expect(mine).toMatchObject({
      id: a.id,
      address: 'вул. Сонячна, 1',
      lat: 50,
      members: [{ name: 'Ганна Петрівна', birthday: null, note: '' }]
    })
    expect((await ask('reader', a.id, { ...form, consent: true })).status).toBe(409)

    // the leader writes a note; she moves to another group: the note does not go with her
    const member = (accepted.body.group as { members: { id: string }[] }).members[0]!
    await call('PUT', `/groups/${a.id}`, 'leader', { members: [{ ...member, note: 'Потрібна допомога' }] })
    await ask('reader', b.id, { ...form, consent: true })
    expect((await call('GET', '/me', 'reader')).body).toMatchObject({ homeGroupId: a.id })
    await call('POST', `/groups/${b.id}/requests/reader-uid`, 'musician', { accept: true })
    const all = (await call('GET', '/groups', 'owner')).body.groups as { id: string; members: unknown[] }[]
    expect(all.find((group) => group.id === a.id)!.members).toEqual([])
    expect(all.find((group) => group.id === b.id)!.members).toEqual([
      expect.objectContaining({ uid: 'reader-uid', note: '' })
    ])

    // a group is joined by a request; she leaves it herself
    expect((await call('PUT', '/me', 'reader', { homeGroupId: a.id })).status).toBe(409)
    expect((await call('PUT', '/me', 'reader', { homeGroupId: null })).body).toEqual({ homeGroupId: null })
    expect((await call('GET', '/me', 'reader')).body).toMatchObject({ homeGroupId: null })

    // a request taken back, a request declined: they go away
    await ask('reader', a.id, { ...form, consent: true })
    expect((await call('DELETE', '/group-request', 'reader')).body).toEqual({ request: null })
    expect((await call('GET', '/me', 'reader')).body).toMatchObject({ groupRequest: null })
    await ask('reader', a.id, { ...form, consent: true })
    await call('POST', `/groups/${a.id}/requests/reader-uid`, 'leader', { accept: false })
    expect((await call('GET', '/me', 'reader')).body).toMatchObject({ homeGroupId: null, groupRequest: null })

    // a user taken off the list: their request goes with them
    await ask('reader', a.id, { ...form, consent: true })
    await call('DELETE', '/admin/users/reader-uid', 'owner')
    expect((await call('GET', '/me', 'leader')).body).toMatchObject({ groupRequests: 0 })
  })

  it('a group with its day, time and place; its leader a user of the app, not a name', async () => {
    const { call, groups } = await church()
    const created = await call('POST', '/groups', 'owner', {
      leaderUid: 'musician-uid',
      weekday: 4,
      time: '19:00',
      address: 'вул. Сумська, 1',
      lat: 50,
      lng: 36.2
    })
    expect(created.body.group).toMatchObject({
      leaderUid: 'musician-uid',
      leaderName: 'Музикант',
      unregistered: false,
      weekday: 4,
      time: '19:00',
      address: 'вул. Сумська, 1',
      own: true
    })
    // a name typed in is not a leader
    expect(
      (await call('POST', '/groups', 'owner', { leaderUid: '', leaderName: 'Петренко Петро', weekday: 1 }))
        .status
    ).toBe(400)
    expect((await call('POST', '/groups', 'owner', { leaderUid: 'nobody' })).status).toBe(400)
    // a group made before, with a name typed in: the administrators see its leader is to be chosen
    const id = 'g-old'
    await groups.put({ ...newGroup({}), id, leaderUid: '', leaderName: 'Петренко Петро Петрович' })
    expect((await call('GET', '/groups', 'owner')).body.groups).toContainEqual(
      expect.objectContaining({ id, leaderName: 'Петренко Петро Петрович', unregistered: true })
    )
    expect((await call('PUT', `/groups/${id}`, 'owner', { leaderUid: '' })).status).toBe(400)
    // then a user of the app leads it
    expect(
      (await call('PUT', `/groups/${id}`, 'owner', { leaderUid: 'leader-uid' })).body.group
    ).toMatchObject({
      leaderUid: 'leader-uid',
      leaderName: 'Лідер'
    })
    expect((await call('GET', '/groups', 'leader')).body.groups).toContainEqual(
      expect.objectContaining({ id, own: true, unregistered: false })
    )
  })

  it('the topics of the meetings: prepared by the ministry, approved by the pastor, sent to the leaders', async () => {
    const { call } = await church()
    const inbox = async (token: string) =>
      ((await call('GET', '/messages', token)).body.messages as { text: string }[]).map((item) => item.text)
    // the ministry of the groups, its leader; a pastor
    await call('PUT', '/admin/directories/ministries', 'owner', { items: ['Домашні групи'] })
    await call('PUT', `/ministry-roles/${encodeURIComponent('Домашні групи')}`, 'owner', {
      roles: [ministryRole('r-lead', { lead: true }, ['musician-uid'])]
    })
    const roles = (await call('GET', '/admin/settings', 'owner')).body.roles as { id: string }[]
    await call('PUT', '/admin/roles', 'owner', {
      roles: [
        ...roles,
        {
          id: 'status-pastor',
          name: 'Пастор',
          publish: false,
          send: false,
          sendToRoles: [],
          sendToPeople: false,
          messageDays: 1,
          manage: [],
          approveMaterials: true
        }
      ]
    })
    await call('PUT', '/admin/users/pastor-uid', 'owner', { role: 'status-pastor' })
    const settings = { ministry: 'Домашні групи', approverUid: 'pastor-uid' }
    expect((await call('PUT', '/group-topics/settings', 'musician', settings)).status).toBe(403)
    expect((await call('PUT', '/group-topics/settings', 'owner', settings)).body.settings).toEqual(settings)
    const group = (await call('POST', '/groups', 'owner', { leaderUid: 'leader-uid' })).body.group as {
      id: string
    }

    // the leader of the ministry writes a topic: it waits for the pastor, who is told
    const draft = {
      title: 'Молитва',
      day: '2026-11-12',
      post: { items: [{ kind: 'note', text: 'Мт 6:9-13', verses: [] }] },
      video: 'https://youtu.be/abcdefgh'
    }
    expect((await call('POST', '/group-topics', 'reader', draft)).status).toBe(403)
    expect(
      (await call('POST', '/group-topics', 'musician', { ...draft, video: 'https://x.test' })).status
    ).toBe(400)
    const topic = (await call('POST', '/group-topics', 'musician', draft)).body.topic as { id: string }
    expect(topic).toMatchObject({ title: 'Молитва', status: 'pending', recommended: false, name: 'Музикант' })
    expect(await inbox('pastor')).toContainEqual(expect.stringContaining('на затвердження: «Молитва»'))
    const path = `/group-topics/${topic.id}`
    // not sent before it is approved; the leader of a group does not see it yet
    expect((await call('POST', `${path}/send`, 'musician', { groups: [group.id] })).status).toBe(409)
    expect((await call('GET', '/group-topics', 'leader')).body.topics).toEqual([])

    // returned with a word, changed, approved
    expect((await call('POST', `${path}/review`, 'musician', { approve: true })).status).toBe(403)
    expect((await call('POST', `${path}/review`, 'pastor', { approve: false })).status).toBe(400)
    expect(
      (await call('POST', `${path}/review`, 'pastor', { approve: false, note: 'Додайте питання' })).body.topic
    ).toMatchObject({ status: 'returned', reviewNote: 'Додайте питання' })
    expect(await inbox('musician')).toContainEqual(expect.stringContaining('Додайте питання'))
    expect(
      (await call('PUT', path, 'musician', { ...draft, title: 'Молитва Господня' })).body.topic
    ).toMatchObject({ status: 'pending', title: 'Молитва Господня' })
    expect((await call('POST', `${path}/review`, 'pastor', { approve: true })).body.topic).toMatchObject({
      status: 'approved',
      reviewedBy: 'pastor@example.com'
    })

    // sent to the leader of the group, who sees it and marks it done
    expect((await call('POST', `${path}/send`, 'pastor', { groups: [group.id] })).status).toBe(403)
    expect((await call('POST', `${path}/send`, 'musician', { groups: [group.id] })).body.topic).toMatchObject(
      {
        sentTo: [group.id]
      }
    )
    expect(await inbox('leader')).toContainEqual(expect.stringContaining('🏠 Тема зустрічі домашньої групи'))
    const seen = (await call('GET', '/group-topics', 'leader')).body
    expect(seen).toMatchObject({ topics: [{ id: topic.id }], led: [group.id], may: { prepare: false } })
    expect((await call('PUT', `${path}/mark`, 'musician', { group: group.id, done: true })).status).toBe(403)
    const done = (await call('PUT', `${path}/mark`, 'leader', { group: group.id, done: true })).body
      .topic as {
      done: Record<string, number>
    }
    expect(Object.keys(done.done)).toEqual([group.id])

    // the pastor's own topic: a recommendation, approved; the ministry is told
    expect(
      (await call('POST', '/group-topics', 'pastor', { title: 'Прощення', post: { items: [] } })).body.topic
    ).toMatchObject({ recommended: true, status: 'approved' })
    expect(await inbox('musician')).toContainEqual(expect.stringContaining('Рекомендація пастора'))
    // a reader sees none
    expect((await call('GET', '/group-topics', 'reader')).body.topics).toEqual([])
  })

  it('who sees the groups: the servants or the administrators only; a reader, to choose one', async () => {
    const { call } = await church()
    await call('POST', '/groups', 'owner', { name: 'Центр', leaderUid: 'leader-uid' })
    expect((await call('GET', '/groups', 'musician')).body.groups).toHaveLength(1)
    expect((await call('GET', '/me', 'musician')).body).toMatchObject({ groups: true })
    // a reader chooses their group: when and the district, without the address and the people
    expect((await call('GET', '/groups', 'reader')).body.groups).toEqual([
      expect.objectContaining({ name: 'Центр', address: '', members: [], own: false, mine: false })
    ])
    expect((await call('GET', '/me', 'reader')).body).toMatchObject({ groups: false })

    expect((await call('PUT', '/groups-visibility', 'musician', { visibility: 'admins' })).status).toBe(403)
    expect((await call('PUT', '/groups-visibility', 'owner', { visibility: 'everyone' })).status).toBe(400)
    await call('PUT', '/groups-visibility', 'owner', { visibility: 'admins' })
    // a servant still chooses their own group: the groups come without their people
    await call(
      'PUT',
      `/groups/${((await call('GET', '/groups', 'owner')).body.groups as { id: string }[])[0]!.id}`,
      'leader',
      {
        members: [{ id: 'm1', name: 'Ганна', birthday: null, note: '' }]
      }
    )
    expect((await call('GET', '/groups', 'musician')).body.groups).toMatchObject([
      { name: 'Центр', members: [] }
    ])
    expect((await call('GET', '/me', 'musician')).body).toMatchObject({ groups: false })
    // the leader sees their own group
    expect((await call('GET', '/groups', 'leader')).body).toMatchObject({
      groups: [{ name: 'Центр', own: true }],
      visibility: 'admins',
      manage: false
    })
  })
})

describe('the schedule of ministries', () => {
  // Monday, 2026-10-12, 09:00 in Kyiv
  const MONDAY = Date.parse('2026-10-12T06:00:00Z')

  async function church() {
    const context = setup()
    const { call, clock } = context
    clock.now = MONDAY
    for (const user of ['owner', 'pastor', 'musician', 'leader', 'reader']) await call('GET', '/me', user)
    await makePublisher(call)
    await call('PUT', '/admin/users/musician-uid', 'owner', { ministries: ['Музичне служіння'] })
    await call('PUT', '/admin/users/leader-uid', 'owner', { ministries: ['Молитовне служіння'] })
    return context
  }

  const prayer = {
    ministry: 'Молитовне служіння',
    title: 'Ранкова молитва',
    location: 'Онлайн',
    weekdays: [1, 2, 3, 4, 5, 6],
    time: '06:45',
    responsibleUid: 'pastor-uid'
  }

  it('the morning prayer: planned by the schedule role, every day but Sunday', async () => {
    const { call } = await church()
    expect((await call('POST', '/schedule/events', 'pastor', prayer)).status).toBe(403)
    const created = await call('POST', '/schedule/events', 'owner', prayer)
    expect(created.body.event).toMatchObject({ responsibleName: 'pastor@example.com', mode: 'invite' })

    const { body } = await call('GET', '/schedule?from=2026-10-12&to=2026-10-19', 'leader')
    // Monday 09:00: the prayer of 06:45 today is over and gone
    expect((body.days as { day: string }[]).map((item) => item.day)).toEqual([
      '2026-10-13',
      '2026-10-14',
      '2026-10-15',
      '2026-10-16',
      '2026-10-17',
      '2026-10-19'
    ])
    // readers see the open events for everyone only
    expect((await call('GET', '/schedule', 'reader')).body.days).toEqual([])
    expect((await call('POST', '/schedule/team', 'reader', {})).status).toBe(403)
  })

  it('the backup agrees when invited; when the main one cannot, the backup leads', async () => {
    const { call } = await church()
    const eventId = ((await call('POST', '/schedule/events', 'owner', prayer)).body.event as { id: string })
      .id
    const day = '2026-10-13'

    // the responsible person invites, with a backup
    expect(
      (
        await call('POST', '/schedule/team', 'pastor', {
          eventId,
          day,
          uid: 'musician-uid',
          backupUid: 'leader-uid'
        })
      ).status
    ).toBe(200)
    expect(((await call('GET', '/messages', 'musician')).body.messages as unknown[])[0]).toMatchObject({
      text: expect.stringContaining('Запрошення на служіння')
    })

    await call('POST', '/schedule/answer', 'leader', {
      eventId,
      day,
      uid: 'musician-uid',
      as: 'backup',
      answer: 'confirm'
    })
    const declined = await call('POST', '/schedule/answer', 'musician', {
      eventId,
      day,
      uid: 'musician-uid',
      as: 'main',
      answer: 'decline',
      reason: 'захворів'
    })
    expect(declined.body).toEqual({ answered: true, replacedBy: 'leader-uid' })

    const team = (await call('GET', `/schedule?from=${day}&to=${day}`, 'leader')).body.participants as {
      uid: string
      status: string
    }[]
    expect(team.map(({ uid, status }) => [uid, status]).sort()).toEqual([
      ['leader-uid', 'confirmed'],
      ['musician-uid', 'declined']
    ])
    const toPastor = (await call('GET', '/messages', 'pastor')).body.messages as { text: string }[]
    expect(toPastor.map((message) => message.text)).toContainEqual(
      expect.stringContaining('Причина: захворів')
    )
    // only the invited one answers for themselves
    expect(
      (
        await call('POST', '/schedule/answer', 'pastor', {
          eventId,
          day,
          uid: 'leader-uid',
          as: 'main',
          answer: 'decline'
        })
      ).status
    ).toBe(403)
  })

  it('nobody left: an emergency to the responsible person and the planners', async () => {
    const { call } = await church()
    // the leader plans the schedule too: a supervisor
    await call('PUT', '/admin/users/leader-uid', 'owner', { role: 'supervisor' })
    await call('PUT', '/admin/users/musician-uid', 'owner', { role: 'servant' })
    const eventId = (
      (await call('POST', '/schedule/events', 'leader', { ...prayer, weekdays: null, day: '2026-10-14' }))
        .body.event as { id: string }
    ).id

    await call('POST', '/schedule/team', 'leader', { eventId, day: '2026-10-14', uid: 'musician-uid' })
    const answer = await call('POST', '/schedule/answer', 'musician', {
      eventId,
      day: '2026-10-14',
      uid: 'musician-uid',
      as: 'main',
      answer: 'decline'
    })
    expect(answer.body).toEqual({ answered: true, emergency: true })
    for (const user of ['pastor', 'leader']) {
      const texts = ((await call('GET', '/messages', user)).body.messages as { text: string }[]).map(
        (m) => m.text
      )
      expect(texts).toContainEqual(expect.stringContaining('ТЕРМІНОВО'))
    }
  })

  it('an open event: the members of its ministry apply, the responsible person takes them', async () => {
    const { call } = await church()
    const eventId = (
      (
        await call('POST', '/schedule/events', 'owner', {
          ministry: 'Музичне служіння',
          title: 'Неділя',
          day: '2026-10-18',
          time: '10:00',
          mode: 'open',
          needed: 3,
          responsibleUid: 'pastor-uid'
        })
      ).body.event as { id: string }
    ).id
    const day = '2026-10-18'

    expect((await call('POST', '/schedule/apply', 'leader', { eventId, day })).status).toBe(403)
    expect((await call('POST', '/schedule/apply', 'musician', { eventId, day })).status).toBe(200)
    expect((await call('POST', '/schedule/apply', 'musician', { eventId, day })).status).toBe(409)
    expect(
      (await call('POST', '/schedule/approve', 'pastor', { eventId, day, uid: 'musician-uid' })).status
    ).toBe(200)
    const [participant] = (await call('GET', `/schedule?from=${day}&to=${day}`, 'musician')).body
      .participants as {
      status: string
    }[]
    expect(participant).toMatchObject({ status: 'confirmed' })

    // no past days, no days the event does not have
    expect((await call('POST', '/schedule/apply', 'musician', { eventId, day: '2026-10-19' })).status).toBe(
      404
    )
  })

  it('the responsible person who applies serves at once; an approved person goes back to the applications', async () => {
    const { call } = await church()
    const event = { ministry: 'Музичне служіння', day: '2026-10-18', time: '10:00', mode: 'open' }
    const eventId = (
      (await call('POST', '/schedule/events', 'owner', { ...event, responsibleUid: 'pastor-uid' })).body
        .event as { id: string }
    ).id
    const day = '2026-10-18'
    expect(
      (await call('POST', '/schedule/apply', 'pastor', { eventId, day })).body.participant
    ).toMatchObject({
      status: 'confirmed'
    })
    await call('POST', '/schedule/apply', 'musician', { eventId, day })
    await call('POST', '/schedule/approve', 'pastor', { eventId, day, uid: 'musician-uid' })
    expect(
      (await call('POST', '/schedule/unapprove', 'musician', { eventId, day, uid: 'musician-uid' })).status
    ).toBe(403)
    await call('POST', '/schedule/unapprove', 'pastor', { eventId, day, uid: 'musician-uid' })
    const team = (await call('GET', `/schedule?from=${day}&to=${day}`, 'pastor')).body.participants as {
      uid: string
      status: string
    }[]
    expect(team.map(({ uid, status }) => [uid, status]).sort()).toEqual([
      ['musician-uid', 'applied'],
      ['pastor-uid', 'confirmed']
    ])
  })

  it('a type with fixed roles: the roles are given one by one, materials are sent for a role', async () => {
    const { call } = await church()
    const types = (await call('GET', '/schedule', 'owner')).body.types as { id: string; slots: unknown[] }[]
    const communion = types.find((type) => type.id === 'communion')!
    const created = await call('POST', '/schedule/events', 'owner', {
      typeId: 'communion',
      ministry: 'Пасторське служіння',
      day: '2026-10-18',
      time: '11:00',
      needed: 1,
      // a type with fixed roles keeps its own
      slots: [{ name: 'Хтось', count: 9, materials: false, hint: '' }],
      responsibleUid: 'pastor-uid'
    })
    const event = created.body.event as { id: string; slots: unknown[]; needed: number }
    expect(event.slots).toEqual(communion.slots)
    expect(event.needed).toBe(6)
    const eventId = event.id
    const day = '2026-10-18'

    for (const uid of ['musician-uid', 'leader-uid']) {
      await call('POST', '/schedule/team', 'pastor', { eventId, day, uid })
    }
    const role = (uid: string, name: string | null, token = 'pastor') =>
      call('POST', '/schedule/role', token, { eventId, day, uid, role: name })
    expect((await role('musician-uid', 'Пастор', 'leader')).status).toBe(403)
    expect((await role('musician-uid', 'Пастор')).status).toBe(200)
    // one pastor: taken, until it is freed
    expect((await role('leader-uid', 'Пастор')).status).toBe(409)
    expect((await role('leader-uid', 'Диякон')).status).toBe(400)
    const toMusician = (await call('GET', '/messages', 'musician')).body.messages as { text: string }[]
    expect(toMusician.map((message) => message.text)).toContainEqual(
      expect.stringContaining(
        'Підготуйте, будь ласка: Конспект проповіді (тези проповіді), Слово (конспект Слова).'
      )
    )

    // the person of the role sends notes; another member cannot, the responsible person can
    const post = { title: '', items: [{ kind: 'note', text: 'Хліб і вино', verses: [] }] }
    const material = { eventId, day, role: 'Пастор', kind: 'note', post }
    expect((await call('POST', '/schedule/materials', 'leader', material)).status).toBe(403)
    expect((await call('POST', '/schedule/materials', 'musician', material)).body.material).toMatchObject({
      role: 'Пастор',
      title: 'Хліб і вино'
    })
    await call('POST', '/schedule/materials', 'pastor', {
      ...material,
      post: { ...post, title: 'Від пастора' }
    })
    // the responsible person sees all; the person of the role their own and what was sent for it
    const listOf = async (token: string) =>
      (await call('GET', `/schedule?from=${day}&to=${day}`, token)).body.materials as {
        name: string
        post?: unknown
      }[]
    const list = await listOf('pastor')
    expect(list.map((item) => item.name)).toEqual(['Музикант', 'pastor@example.com'])
    expect(list[0]).not.toHaveProperty('post')
    expect((await listOf('musician')).map((item) => item.name)).toEqual(['Музикант', 'pastor@example.com'])
    // another member of the team, without the role: none of them
    expect(await listOf('leader')).toEqual([])
    const fullOf = async (token: string) =>
      (await call('GET', `/schedule/materials?eventId=${eventId}&day=${day}`, token)).body.materials as {
        id: string
        post: unknown
      }[]
    expect(await fullOf('leader')).toEqual([])
    const full = await fullOf('pastor')
    expect(full[0]!.post).toEqual(post)

    // changed by its author or the responsible person; not by the person of the role, if not theirs
    const [own, sent] = full as { id: string }[]
    const changed = { title: '', items: [{ kind: 'note', text: 'Хліб і вино: Лука 22', verses: [] }] }
    expect((await call('PUT', `/schedule/materials/${sent!.id}`, 'musician', { post: changed })).status).toBe(
      403
    )
    expect((await call('DELETE', `/schedule/materials/${sent!.id}`, 'musician', {})).status).toBe(403)
    expect((await call('PUT', `/schedule/materials/${own!.id}`, 'leader', { post: changed })).status).toBe(
      403
    )
    expect(
      (await call('PUT', `/schedule/materials/${own!.id}`, 'musician', { post: changed })).body.material
    ).toMatchObject({ title: 'Хліб і вино: Лука 22' })
    expect((await call('PUT', `/schedule/materials/${own!.id}`, 'pastor', { post: changed })).status).toBe(
      200
    )

    // a kind ready: marked by the person of the role (a material of the kind marks it by itself)
    const marksOf = async () =>
      (await call('GET', `/schedule?from=${day}&to=${day}`, 'pastor')).body.marks as { resource: string }[]
    expect((await marksOf()).map((mark) => mark.resource)).toEqual([''])
    const mark = { eventId, day, role: 'Пастор', resource: 'k-sermon', done: true }
    expect((await call('PUT', '/schedule/marks', 'leader', mark)).status).toBe(403)
    expect(
      (await call('PUT', '/schedule/marks', 'musician', { ...mark, resource: 'k-nothing' })).status
    ).toBe(400)
    expect((await call('PUT', '/schedule/marks', 'musician', mark)).body.mark).toMatchObject({
      resource: 'k-sermon'
    })
    expect((await marksOf()).map((item) => item.resource).sort()).toEqual(['', 'k-sermon'])
    await call('PUT', '/schedule/marks', 'musician', { ...mark, done: false })
    expect((await marksOf()).map((item) => item.resource)).toEqual([''])

    // a picture kept in Telegram; not a picture of the device
    const picture = { eventId, day, role: 'Пастор', kind: 'image', resource: 'k-sermon', title: 'Заставка' }
    expect(
      (await call('POST', '/schedule/materials', 'musician', { ...picture, url: 'tg:file-id-00001' })).body
        .material
    ).toMatchObject({ kind: 'image', url: 'tg:file-id-00001', title: 'Заставка' })
    expect(
      (
        await call('POST', '/schedule/materials', 'musician', {
          ...picture,
          url: 'data:image/png;base64,AAAA'
        })
      ).status
    ).toBe(400)

    // a video of YouTube, of a kind of the resources; not another link, not an unknown kind
    const video = { eventId, day, role: 'Пастор', kind: 'video', resource: 'k-word', title: 'Слово' }
    expect(
      (
        await call('POST', '/schedule/materials', 'musician', {
          ...video,
          url: 'https://youtu.be/dQw4w9WgXcQ'
        })
      ).body.material
    ).toMatchObject({
      kind: 'video',
      resource: 'k-word',
      url: 'https://youtu.be/dQw4w9WgXcQ',
      title: 'Слово'
    })
    expect(
      (await call('POST', '/schedule/materials', 'musician', { ...video, url: 'https://vimeo.com/123456' }))
        .status
    ).toBe(400)
    expect(
      (
        await call('POST', '/schedule/materials', 'musician', {
          ...video,
          url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          resource: 'k-nothing'
        })
      ).status
    ).toBe(400)
    expect((await call('GET', '/messages', 'pastor')).body.messages as { text: string }[]).toContainEqual(
      expect.objectContaining({ text: expect.stringContaining('підготував(ла) «Слово (конспект Слова)»') })
    )

    // the pastor is freed and given to another
    await role('musician-uid', null)
    expect((await role('leader-uid', 'Пастор')).status).toBe(200)
  })

  it('invitations to some days go in one message; a role invites to its own ministries only', async () => {
    const { call } = await church()
    const eventId = ((await call('POST', '/schedule/events', 'owner', prayer)).body.event as { id: string })
      .id
    const days = ['2026-10-13', '2026-10-14']
    const invited = await call('POST', '/schedule/invitations', 'owner', {
      eventId,
      days,
      uids: ['musician-uid', 'leader-uid']
    })
    expect(invited.body).toEqual({ invited: 4 })
    // again: nobody twice
    expect(
      (await call('POST', '/schedule/invitations', 'owner', { eventId, days, uids: ['musician-uid'] })).body
    ).toEqual({ invited: 0 })
    const toMusician = (await call('GET', '/messages', 'musician')).body.messages as { text: string }[]
    expect(toMusician).toHaveLength(1)
    expect(toMusician[0]!.text).toContain('2026-10-13, 2026-10-14')
    // the message has the days to answer by its buttons in the app
    expect((toMusician[0] as unknown as { asks: unknown[] }).asks).toEqual([
      { eventId, day: '2026-10-13', uid: 'musician-uid', as: 'main' },
      { eventId, day: '2026-10-14', uid: 'musician-uid', as: 'main' }
    ])
    // not a day of the event (Sunday)
    expect(
      (
        await call('POST', '/schedule/invitations', 'owner', {
          eventId,
          days: ['2026-10-18'],
          uids: ['leader-uid']
        })
      ).status
    ).toBe(404)

    // a servant whose role invites to the music ministry only
    const roles = (await call('GET', '/admin/settings', 'owner')).body.roles as {
      id: string
      invite: string[]
    }[]
    expect(roles.find((role) => role.id === 'admin')!.invite).toEqual(['*'])
    await call('PUT', '/admin/roles', 'owner', {
      roles: roles.map((role) => (role.id === 'servant' ? { ...role, invite: ['Музичне служіння'] } : role))
    })
    const invite = (token: string) =>
      call('POST', '/schedule/invitations', token, { eventId, days: ['2026-10-15'], uids: ['musician-uid'] })
    expect((await invite('leader')).status).toBe(403)
    const music = (
      (
        await call('POST', '/schedule/events', 'owner', {
          ...prayer,
          ministry: 'Музичне служіння',
          responsibleUid: 'owner-uid'
        })
      ).body.event as { id: string }
    ).id
    expect(
      (
        await call('POST', '/schedule/invitations', 'leader', {
          eventId: music,
          days: ['2026-10-15'],
          uids: ['musician-uid']
        })
      ).body
    ).toEqual({ invited: 1 })
  })

  it('a location or a ministry renamed: the events, the people, the leaders and the addresses keep up', async () => {
    const { call } = await church()
    const eventId = ((await call('POST', '/schedule/events', 'owner', prayer)).body.event as { id: string })
      .id
    await call('PUT', '/admin/addresses', 'owner', { addresses: { Онлайн: 'Zoom' } })
    await call('PUT', '/admin/ministry-roles', 'owner', {
      ministryRoles: { 'Молитовне служіння': [ministryRole('r-lead', { lead: true }, ['leader-uid'])] }
    })

    const location = await call('PUT', '/admin/directories/locations/rename', 'owner', {
      from: 'Онлайн',
      to: 'Онлайн (Zoom)'
    })
    expect(location.body.items).toEqual(['Церква', 'Онлайн (Zoom)'])
    const ministry = await call('PUT', '/admin/directories/ministries/rename', 'owner', {
      from: 'Молитовне служіння',
      to: 'Служіння молитви'
    })
    expect(ministry.body.items).toContain('Служіння молитви')

    const { body } = await call('GET', '/schedule?from=2026-10-13&to=2026-10-13', 'leader')
    expect(
      (body.events as { id: string; location: string; ministry: string }[]).find(
        (item) => item.id === eventId
      )
    ).toMatchObject({ location: 'Онлайн (Zoom)', ministry: 'Служіння молитви' })
    expect(body.addresses).toEqual({ 'Онлайн (Zoom)': { address: 'Zoom' } })
    expect(body.leaders).toEqual({ 'Служіння молитви': ['leader-uid'] })
    expect((await call('GET', '/me', 'leader')).body.ministries).toEqual(['Служіння молитви'])

    // a name that is there already, or a name that is not
    expect(
      (
        await call('PUT', '/admin/directories/locations/rename', 'owner', {
          from: 'Церква',
          to: 'Онлайн (Zoom)'
        })
      ).status
    ).toBe(409)
    expect(
      (await call('PUT', '/admin/directories/locations/rename', 'owner', { from: 'Невідома', to: 'Х' }))
        .status
    ).toBe(400)
    expect(
      (await call('PUT', '/admin/directories/locations/rename', 'pastor', { from: 'Церква', to: 'Храм' }))
        .status
    ).toBe(403)
  })

  it('the addresses of the locations: kept by the administrators, given with the schedule', async () => {
    const { call } = await church()
    expect(
      (await call('PUT', '/admin/addresses', 'pastor', { addresses: { Церква: 'Харків' } })).status
    ).toBe(403)
    expect(
      (await call('PUT', '/admin/addresses', 'owner', { addresses: { Невідома: 'Харків' } })).status
    ).toBe(400)
    const saved = await call('PUT', '/admin/addresses', 'owner', {
      addresses: { Церква: { address: ' Харків, вул. Сумська, 1 ', lat: 49.99, lng: 36.23 }, Онлайн: '' }
    })
    const place = { address: 'Харків, вул. Сумська, 1', lat: 49.99, lng: 36.23 }
    expect(saved.body).toEqual({ addresses: { Церква: place } })
    expect((await call('GET', '/schedule', 'leader')).body.addresses).toEqual({ Церква: place })
    expect((await call('GET', '/ministries', 'leader')).body.addresses).toEqual({ Церква: place })
    // a plain text is an address; a point is both coordinates
    expect(
      (await call('PUT', '/admin/addresses', 'owner', { addresses: { Церква: 'Харків' } })).body
    ).toEqual({
      addresses: { Церква: { address: 'Харків' } }
    })
    expect(
      (
        await call('PUT', '/admin/addresses', 'owner', {
          addresses: { Церква: { address: 'Харків', lat: 50 } }
        })
      ).status
    ).toBe(400)
  })

  it('a leader of a ministry plans its events, not the events of another ministry', async () => {
    const { call } = await church()
    // the leader (a servant) leads the prayer ministry
    expect(
      (
        await call('PUT', '/admin/ministry-roles', 'owner', {
          ministryRoles: { 'Молитовне служіння': [ministryRole('r-lead', { lead: true }, ['leader-uid'])] }
        })
      ).status
    ).toBe(200)
    expect(
      (
        await call('PUT', '/admin/ministry-roles', 'owner', {
          ministryRoles: { Невідоме: [ministryRole('r-lead', { lead: true }, ['leader-uid'])] }
        })
      ).status
    ).toBe(400)
    expect((await call('GET', '/me', 'leader')).body.leads).toEqual(['Молитовне служіння'])

    const created = await call('POST', '/schedule/events', 'leader', {
      ...prayer,
      responsibleUid: 'leader-uid'
    })
    expect(created.status).toBe(200)
    const eventId = (created.body.event as { id: string }).id
    // another ministry: no
    expect(
      (await call('POST', '/schedule/events', 'leader', { ...prayer, ministry: 'Музичне служіння' })).status
    ).toBe(403)
    // the events of the ministry: invitations and the change of a day
    expect(
      (
        await call('POST', '/schedule/invitations', 'leader', {
          eventId,
          days: ['2026-10-13'],
          uids: ['musician-uid']
        })
      ).status
    ).toBe(200)
    expect(
      (await call('PUT', '/schedule/days', 'musician', { eventId, day: '2026-10-13', cancelled: true }))
        .status
    ).toBe(403)
  })

  it('the time of a weekday; a day changed or cancelled, and the team is told', async () => {
    const { call } = await church()
    // Monday to Friday at 06:45, Saturday at 08:00
    const eventId = (
      (await call('POST', '/schedule/events', 'owner', { ...prayer, times: { 6: '08:00' } })).body.event as {
        id: string
        times: unknown
      }
    ).id
    const { body } = await call('GET', '/schedule?from=2026-10-16&to=2026-10-17', 'leader')
    expect((body.events as { times: unknown }[])[0]!.times).toEqual({ 6: '08:00' })

    await call('POST', '/schedule/invitations', 'owner', {
      eventId,
      days: ['2026-10-17'],
      uids: ['musician-uid']
    })
    // Saturday: another place, then cancelled
    const moved = await call('PUT', '/schedule/days', 'owner', {
      eventId,
      day: '2026-10-17',
      time: '09:00',
      location: 'Церква',
      note: 'Цього разу офлайн'
    })
    expect(moved.body.change).toMatchObject({ time: '09:00', location: 'Церква', cancelled: false })
    const told = (await call('GET', '/messages', 'musician')).body.messages as { text: string }[]
    expect(told.map((message) => message.text)).toContainEqual(
      expect.stringContaining('Зміни: Молитовне служіння: Ранкова молитва — 2026-10-17 09:00, Церква')
    )
    await call('PUT', '/schedule/days', 'owner', { eventId, day: '2026-10-17', cancelled: true })
    const cancelled = (await call('GET', '/messages', 'musician')).body.messages as { text: string }[]
    expect(cancelled.map((message) => message.text)).toContainEqual(expect.stringContaining('Скасовано'))
    // a cancelled day takes no answers
    expect(
      (
        await call('POST', '/schedule/answer', 'musician', {
          eventId,
          day: '2026-10-17',
          uid: 'musician-uid',
          as: 'main',
          answer: 'confirm'
        })
      ).status
    ).toBe(409)
    // all empty: the day is as the event again
    expect(
      (await call('PUT', '/schedule/days', 'owner', { eventId, day: '2026-10-17' })).body.change
    ).toBeNull()
  })

  it('a day with roles of its own (a feast): the roles given there, the people counted by them', async () => {
    const { call } = await church()
    const eventId = (
      (
        await call('POST', '/schedule/events', 'owner', {
          ...prayer,
          slots: [{ name: 'Ведучий', count: 1, materials: false, hint: '' }]
        })
      ).body.event as { id: string }
    ).id
    const day = '2026-10-17'
    const feast = await call('PUT', '/schedule/days', 'owner', {
      eventId,
      day,
      slots: [
        { name: 'Ведучий', count: 1, materials: false, kinds: [], hint: '' },
        { name: 'Гість', count: 4, materials: false, kinds: [], hint: '' }
      ]
    })
    // as many people as the places of the roles
    expect(feast.body.change).toMatchObject({
      needed: 5,
      slots: [{ name: 'Ведучий' }, { name: 'Гість', count: 4 }]
    })
    const { body } = await call('GET', '/schedule?from=2026-10-17&to=2026-10-17', 'leader')
    expect((body.changes as { slots: unknown[] }[])[0]!.slots).toHaveLength(2)

    await call('POST', '/schedule/team', 'owner', { eventId, day, uid: 'musician-uid' })
    const role = (name: string, at = day) =>
      call('POST', '/schedule/role', 'owner', { eventId, day: at, uid: 'musician-uid', role: name })
    // the role of the day only
    expect((await role('Гість')).status).toBe(200)
    await call('POST', '/schedule/team', 'owner', { eventId, day: '2026-10-16', uid: 'musician-uid' })
    expect((await role('Гість', '2026-10-16')).status).toBe(400)

    // no roles of its own: as the event again
    expect((await call('PUT', '/schedule/days', 'owner', { eventId, day, slots: [] })).body.change).toBeNull()
  })

  it('the materials of an event approved by its pastor; a pastor away forwards the approval', async () => {
    const { call } = await church()
    // the pastors: a status that approves the materials of the services
    const roles = (await call('GET', '/admin/settings', 'owner')).body.roles as { id: string }[]
    const pastorStatus = {
      id: 'status-pastor',
      name: 'Пастор',
      publish: false,
      send: false,
      sendToRoles: [],
      sendToPeople: false,
      messageDays: 1,
      manage: [],
      approveMaterials: true
    }
    await call('PUT', '/admin/roles', 'owner', { roles: [...roles, pastorStatus] })
    for (const uid of ['pastor-uid', 'leader-uid'])
      await call('PUT', `/admin/users/${uid}`, 'owner', { role: 'status-pastor' })
    expect((await call('GET', '/me', 'pastor')).body.rights).toMatchObject({ approveMaterials: true })
    expect(((await call('GET', '/schedule/people', 'owner')).body.pastors as string[]).sort()).toEqual([
      'leader-uid',
      'owner-uid',
      'pastor-uid'
    ])

    const slots = [{ name: 'Ведучий', count: 1, materials: true, kinds: ['k-word'], hint: '' }]
    // the pastor of the event is one of the pastors
    expect(
      (await call('POST', '/schedule/events', 'owner', { ...prayer, slots, approverUid: 'musician-uid' }))
        .status
    ).toBe(400)
    const event = (
      await call('POST', '/schedule/events', 'owner', { ...prayer, slots, approverUid: 'pastor-uid' })
    ).body.event as { id: string; approverName: string }
    expect(event.approverName).toBe('pastor@example.com')
    const eventId = event.id
    const day = '2026-10-17'
    await call('POST', '/schedule/team', 'owner', { eventId, day, uid: 'musician-uid', role: 'Ведучий' })
    const inbox = async (token: string) =>
      ((await call('GET', '/messages', token)).body.messages as { text: string }[]).map((item) => item.text)

    // a material waits for the pastor, who is told; no kind is ticked by hand
    const note = { title: '', items: [{ kind: 'note', text: 'План молитви', verses: [] }] }
    const sent = (
      await call('POST', '/schedule/materials', 'musician', {
        eventId,
        day,
        role: 'Ведучий',
        kind: 'note',
        resource: 'k-word',
        post: note
      })
    ).body.material as { id: string; status: string }
    expect(sent.status).toBe('pending')
    expect(await inbox('pastor')).toContainEqual(
      expect.stringContaining('На затвердження (новий): «План молитви»')
    )
    expect(
      (
        await call('PUT', '/schedule/marks', 'musician', {
          eventId,
          day,
          role: 'Ведучий',
          resource: 'k-word',
          done: true
        })
      ).status
    ).toBe(409)

    // returned with a word (not without one); not by the author
    const review = (token: string, decision: Record<string, unknown>) =>
      call('POST', `/schedule/materials/${sent.id}/review`, token, decision)
    expect((await review('musician', { approve: true })).status).toBe(403)
    expect((await review('pastor', { approve: false })).status).toBe(400)
    expect((await review('pastor', { approve: false, note: 'Додайте вірші' })).body.material).toMatchObject({
      status: 'returned',
      reviewNote: 'Додайте вірші'
    })
    expect(await inbox('musician')).toContainEqual(expect.stringContaining('Повернуто на доопрацювання'))
    // changed by its author: it waits again
    const changed = { ...note, items: [{ kind: 'note', text: 'План молитви: Пс 23', verses: [] }] }
    expect(
      (await call('PUT', `/schedule/materials/${sent.id}`, 'musician', { post: changed })).body.material
    ).toMatchObject({ status: 'pending', reviewNote: null })

    // the pastor away: another pastor approves meanwhile, and is told so
    expect((await call('PUT', '/approval-forward', 'musician', { toUids: ['leader-uid'] })).status).toBe(403)
    expect((await call('PUT', '/approval-forward', 'pastor', { toUids: ['musician-uid'] })).status).toBe(400)
    const forward = await call('PUT', '/approval-forward', 'pastor', {
      toUids: ['leader-uid'],
      until: '2026-10-30'
    })
    expect(forward.body.forward).toMatchObject({ toUids: ['leader-uid'], until: '2026-10-30' })
    expect(await inbox('leader')).toContainEqual(
      expect.stringContaining('доручає вам затвердження матеріалів служінь')
    )
    const schedule = (await call('GET', `/schedule?from=${day}&to=${day}`, 'leader')).body
    expect((schedule.events as { approvers: string[] }[])[0]!.approvers).toEqual(['pastor-uid', 'leader-uid'])
    // the one standing in sees the materials, and approves them
    expect((schedule.materials as { id: string }[]).map((item) => item.id)).toEqual([sent.id])
    expect((await review('leader', { approve: true })).body.material).toMatchObject({ status: 'approved' })

    // back: the one standing in is told, and approves no more
    await call('DELETE', '/approval-forward', 'pastor')
    expect(await inbox('leader')).toContainEqual(expect.stringContaining('повернувся(лася)'))
    expect((await review('leader', { approve: true })).status).toBe(403)
  })

  it('a guest is written by name; who applies is the choice of the event', async () => {
    const { call } = await church()
    const open = (applicants: string) =>
      call('POST', '/schedule/events', 'owner', {
        ...prayer,
        title: applicants,
        mode: 'open',
        applicants,
        responsibleUid: 'owner-uid'
      }).then((answer) => (answer.body.event as { id: string }).id)
    const day = '2026-10-13'

    const ministry = await open('ministry')
    expect((await call('POST', '/schedule/apply', 'musician', { eventId: ministry, day })).status).toBe(403)
    const servants = await open('servants')
    expect((await call('POST', '/schedule/apply', 'musician', { eventId: servants, day })).status).toBe(200)
    expect((await call('POST', '/schedule/apply', 'reader', { eventId: servants, day })).status).toBe(403)
    const everyone = await open('everyone')
    expect((await call('POST', '/schedule/apply', 'reader', { eventId: everyone, day })).status).toBe(200)
    // the reader sees that event, no other
    const seen = (await call('GET', `/schedule?from=${day}&to=${day}`, 'reader')).body.events as {
      id: string
    }[]
    expect(seen.map((event) => event.id)).toEqual([everyone])

    const guest = await call('POST', '/schedule/guest', 'owner', {
      eventId: ministry,
      day,
      name: 'Пастор Іван, Київ'
    })
    expect(guest.body.participant).toMatchObject({ name: 'Пастор Іван, Київ', status: 'confirmed' })
    expect(
      (await call('POST', '/schedule/guest', 'musician', { eventId: ministry, day, name: 'Хтось' })).status
    ).toBe(403)
  })

  it('a service at a place: its pastor makes the plan; the teams of the ministries take its days and place', async () => {
    const { call, schedule, messages } = await church()
    // the pastors: a status that approves the materials of the services
    const roles = (await call('GET', '/admin/settings', 'owner')).body.roles as { id: string }[]
    const pastorStatus = {
      id: 'status-pastor',
      name: 'Пастор',
      publish: false,
      send: false,
      sendToRoles: [],
      sendToPeople: false,
      messageDays: 1,
      manage: [],
      approveMaterials: true
    }
    await call('PUT', '/admin/roles', 'owner', { roles: [...roles, pastorStatus] })
    await call('PUT', '/admin/users/pastor-uid', 'owner', { role: 'status-pastor' })
    const sunday = {
      title: 'Недільне богослужіння',
      location: 'Центр',
      weekdays: [0],
      time: '10:00',
      pastorUid: 'pastor-uid',
      gatherBefore: 60,
      gatherNote: 'спільна молитва й настанови'
    }
    // a minister does not plan the services; the pastor of a service is one of the pastors
    expect((await call('POST', '/schedule/services', 'musician', sunday)).status).toBe(403)
    expect(
      (await call('POST', '/schedule/services', 'owner', { ...sunday, pastorUid: 'musician-uid' })).status
    ).toBe(400)
    const service = (await call('POST', '/schedule/services', 'owner', sunday)).body.service as { id: string }

    // the team of a ministry: the days and the place of the service, half an hour earlier
    const team = (
      await call('POST', '/schedule/events', 'owner', {
        ...prayer,
        title: 'Порядок',
        location: '',
        serviceId: service.id,
        serviceOffset: 30
      })
    ).body.event as { id: string }
    expect(team).toMatchObject({ weekdays: [0], day: null, time: '09:30', location: 'Центр' })
    // the decoration of a feast: one day of the service only
    const feast = (
      await call('POST', '/schedule/events', 'owner', {
        ...prayer,
        title: 'Прикраса залу',
        day: '2026-10-18',
        serviceId: service.id,
        serviceOffset: 120
      })
    ).body.event
    expect(feast).toMatchObject({ day: '2026-10-18', weekdays: null, time: '08:00' })

    // the plan: the pastor of the service makes it, the usual one and the one of a day
    const items = [
      { time: '10:00', what: 'Прославлення', who: 'Група прославлення' },
      { time: '10:40', what: 'Проповідь', who: 'Пастор' }
    ]
    const plan = (day: string, list: unknown[]) => ({ serviceId: service.id, day, items: list })
    expect((await call('PUT', '/schedule/plans', 'musician', plan('', items))).status).toBe(403)
    expect((await call('PUT', '/schedule/plans', 'pastor', plan('', items))).body.plan).toMatchObject({
      items
    })
    expect((await call('PUT', '/schedule/plans', 'pastor', plan('2026-10-17', items))).status).toBe(400)
    await call('PUT', '/schedule/plans', 'pastor', plan('2026-10-18', items.slice(1)))

    // all who serve see the service and its plans
    const { body } = await call('GET', '/schedule?from=2026-10-12&to=2026-10-19', 'musician')
    expect(body.services).toMatchObject([{ title: 'Недільне богослужіння', gatherBefore: 60 }])
    expect(body.serviceDays).toEqual([{ serviceId: service.id, day: '2026-10-18' }])
    expect(body.plans).toHaveLength(2)
    expect((await call('GET', '/schedule', 'reader')).body.services).toEqual([])

    // the service moves: its teams keep up
    await call('PUT', `/schedule/services/${service.id}`, 'pastor', {
      ...sunday,
      time: '11:00',
      location: 'Лівий берег'
    })
    expect(await schedule.event(team.id)).toMatchObject({ time: '10:30', location: 'Лівий берег' })

    // an invitation tells when all who serve gather
    await call('POST', '/schedule/team', 'owner', {
      eventId: team.id,
      day: '2026-10-18',
      uid: 'musician-uid'
    })
    const texts = ((await call('GET', '/messages', 'musician')).body.messages as { text: string }[]).map(
      (m) => m.text
    )
    expect(texts).toContainEqual(expect.stringContaining('Збір усіх служителів о 10:00 — спільна молитва'))

    // the evening before: everyone of the teams of the day is told, from the pastor
    const told = await remindGatherings(
      {
        schedule,
        messages,
        bot: { send: vi.fn(), broadcast: vi.fn() } as unknown as ServiceBot,
        servants: [],
        now: Date.parse('2026-10-17T15:00:00Z')
      },
      '2026-10-18'
    )
    expect(told).toBe(1)
    const reminder = (
      (await call('GET', '/messages', 'musician')).body.messages as { text: string; fromUid: string }[]
    ).find((m) => m.text.startsWith('🙏 Недільне богослужіння'))
    expect(reminder).toMatchObject({ fromUid: 'pastor-uid' })
    expect(reminder?.text).toContain('Збір усіх служителів о 10:00')

    // the service goes: its teams stay, events of their own
    await call('DELETE', `/schedule/services/${service.id}`, 'pastor')
    expect(await schedule.event(team.id)).toMatchObject({ serviceId: null, time: '10:30' })
  })

  it('administrators keep the types of events and the settings of the calendar', async () => {
    const { call } = await church()
    const calendar = { redDays: 1, orangeDays: 3, filters: ['ministry', 'mine'] }
    expect((await call('PUT', '/admin/calendar', 'pastor', { calendar })).status).toBe(403)
    expect((await call('PUT', '/admin/calendar', 'owner', { calendar })).body).toEqual({ calendar })
    const eventTypes = [{ id: 'prayer', name: 'Молитва', ministry: null, roles: 'none', slots: [] }]
    expect((await call('PUT', '/admin/event-types', 'owner', { eventTypes })).body).toEqual({ eventTypes })
    const { body } = await call('GET', '/schedule', 'leader')
    expect(body).toMatchObject({ calendar, types: eventTypes })
  })
})

describe('types of notes and topics', () => {
  it('everyone who signed in reads them; administrators change them', async () => {
    const { call } = setup()
    await call('GET', '/me', 'owner')
    const { body } = await call('GET', '/types', 'reader')
    expect((body.types as { id: string }[]).map((type) => type.id)).toEqual([
      'news',
      'announcement',
      'sermon',
      'prayer',
      'internal'
    ])

    const types = [
      {
        id: 'sermon',
        name: ' Проповідь ',
        color: '#6A1B9A',
        publish: 'author',
        send: true,
        days: null,
        deleteAfterPublish: false,
        authorSetsTerm: false
      }
    ]
    expect((await call('PUT', '/admin/types', 'reader', { types })).status).toBe(403)
    expect((await call('PUT', '/admin/types', 'owner', { types })).body).toEqual({
      types: [{ ...types[0], name: 'Проповідь' }]
    })
    expect(((await call('GET', '/types', 'reader')).body.types as unknown[]).length).toBe(1)

    // no types, two with one id, a wrong color or term are refused
    for (const bad of [
      [],
      [types[0], types[0]],
      [{ ...types[0], color: 'red' }],
      [{ ...types[0], days: 0 }]
    ]) {
      expect((await call('PUT', '/admin/types', 'owner', { types: bad })).status).toBe(400)
    }
  })
})

describe('messages between ministers', () => {
  /** the owner makes the pastor a publisher and puts two people into ministries */
  async function church() {
    const context = setup()
    const { call } = context
    for (const user of ['owner', 'pastor', 'reader', 'musician', 'leader']) await call('GET', '/me', user)
    await makePublisher(call)
    await call('PUT', '/admin/users/musician-uid', 'owner', { ministries: ['Музичне служіння'] })
    await call('PUT', '/admin/users/leader-uid', 'owner', { ministries: ['Лідер домашньої групи'] })
    return context
  }

  const note = {
    kind: 'note',
    post: {
      title: '',
      items: [
        {
          kind: 'note',
          text: 'Пісні на неділю',
          verses: [{ text: 'Хваліте', ref: 'Пс 150:1', id: 'ohienko:0.018.149.000' }]
        }
      ],
      image: 'data:image/jpeg;base64,/9j/4AAQSkZJRg=='
    }
  }

  it('ministries: a list kept by the administrators, given to users', async () => {
    const { call } = await church()
    expect((await call('GET', '/me', 'musician')).body).toMatchObject({
      role: 'servant',
      ministries: ['Музичне служіння'],
      canSend: false,
      canReceive: true
    })
    expect((await call('GET', '/me', 'reader')).body).toMatchObject({ canSend: false, canReceive: false })

    expect((await call('PUT', '/admin/directories/ministries', 'pastor', { items: ['x'] })).status).toBe(403)
    expect(
      (await call('PUT', '/admin/directories/ministries', 'owner', { items: [' Хор ', 'Хор', 'Діти'] })).body
    ).toEqual({ items: ['Хор', 'Діти'] })
    expect((await call('GET', '/ministries', 'musician')).body).toMatchObject({ ministries: ['Хор', 'Діти'] })
    expect((await call('PUT', '/admin/directories/ministries', 'owner', { items: [''] })).status).toBe(400)
  })

  it('the pastor writes to a ministry; the note goes without its picture; read marks', async () => {
    const { call } = await church()
    const recipients = await call('GET', '/messages/recipients', 'pastor')
    expect((recipients.body.people as { uid: string }[]).map((person) => person.uid).sort()).toEqual([
      'leader-uid',
      'musician-uid'
    ])

    expect(
      (
        await call('POST', '/messages', 'pastor', {
          ministries: ['Музичне служіння'],
          text: 'На неділю',
          attachment: note
        })
      ).body
    ).toEqual({ sent: 1 })

    const inbox = await call('GET', '/messages', 'musician')
    expect(inbox.body.unread).toBe(1)
    const [message] = inbox.body.messages as { id: string; fromName: string; attachment: { post: object } }[]
    expect(message).toMatchObject({ fromName: 'pastor@example.com', text: 'На неділю' })
    expect(message!.attachment.post).not.toHaveProperty('image')

    await call('POST', `/messages/${message!.id}/read`, 'musician')
    expect((await call('GET', '/messages', 'musician')).body.unread).toBe(0)
    // the leader got nothing; the pastor sees the sent message
    expect((await call('GET', '/messages', 'leader')).body.messages).toEqual([])
    expect((await call('GET', '/messages', 'pastor')).body.messages).toHaveLength(1)
  })

  it('a member of a ministry only answers; a reader neither writes nor reads', async () => {
    const { call } = await church()
    expect(
      (await call('POST', '/messages', 'musician', { to: ['pastor-uid'], text: 'Питання' })).status
    ).toBe(403)
    expect((await call('GET', '/messages', 'reader')).status).toBe(403)
    expect((await call('POST', '/messages', 'pastor', { to: ['reader-uid'], text: 'Привіт' })).status).toBe(
      400
    )

    await call('POST', '/messages', 'pastor', { to: ['musician-uid', 'leader-uid'], text: 'Нарада' })
    const [toMusician] = (await call('GET', '/messages', 'musician')).body.messages as { id: string }[]
    const [toLeader] = (await call('GET', '/messages', 'leader')).body.messages as { id: string }[]

    expect(
      (
        await call('POST', '/messages', 'musician', {
          replyTo: toMusician!.id,
          to: ['leader-uid'],
          text: 'Буду'
        })
      ).body
    ).toEqual({ sent: 1 })
    const answers = (await call('GET', '/messages', 'pastor')).body.messages as {
      toUid: string
      fromUid: string
    }[]
    expect(answers.filter((m) => m.toUid === 'pastor-uid').map((m) => m.fromUid)).toEqual(['musician-uid'])
    // not to a message of someone else
    expect((await call('POST', '/messages', 'musician', { replyTo: toLeader!.id, text: 'Ні' })).status).toBe(
      403
    )
  })

  it('ministers are asked for a mobile number; they or an administrator give it', async () => {
    const { call } = await church()
    expect((await call('GET', '/me', 'musician')).body).toMatchObject({ phone: null, needsPhone: true })
    expect((await call('GET', '/me', 'reader')).body).toMatchObject({ needsPhone: false })

    expect((await call('PUT', '/me', 'musician', { phone: '050 123' })).status).toBe(400)
    expect((await call('PUT', '/me', 'musician', { phone: '+380501234567' })).body).toEqual({
      phone: '+380501234567'
    })
    expect((await call('GET', '/me', 'musician')).body).toMatchObject({ needsPhone: false })

    expect((await call('PUT', '/admin/users/leader-uid', 'owner', { phone: '+380671112233' })).status).toBe(
      200
    )
    const people = (await call('GET', '/messages/recipients', 'pastor')).body.people as {
      uid: string
      phone: string | null
    }[]
    expect(people.map(({ uid, phone }) => [uid, phone]).sort()).toEqual([
      ['leader-uid', '+380671112233'],
      ['musician-uid', '+380501234567']
    ])

    expect((await call('PUT', '/me', 'musician', { phone: null })).body).toEqual({ phone: null })
  })

  it('the translations that need a permission: administrators and some ministries see them', async () => {
    const { call } = await church()
    expect((await call('GET', '/me', 'owner')).body.allTranslations).toBe(true)
    expect((await call('GET', '/me', 'reader')).body.allTranslations).toBe(false)
    expect((await call('GET', '/me', 'leader')).body.allTranslations).toBe(false)
    expect(
      (await call('PUT', '/admin/translation-ministries', 'owner', { ministries: ['Лідер домашньої групи'] }))
        .body
    ).toEqual({ ministries: ['Лідер домашньої групи'] })
    expect((await call('GET', '/me', 'leader')).body.allTranslations).toBe(true)
    expect(
      (await call('PUT', '/admin/translation-ministries', 'owner', { ministries: ['Невідоме'] })).status
    ).toBe(400)
    expect((await call('PUT', '/admin/translation-ministries', 'leader', { ministries: [] })).status).toBe(
      403
    )
  })

  it('a person deletes a message for themself only; the other side keeps it', async () => {
    const { call } = await church()
    await call('POST', '/messages', 'pastor', { to: ['musician-uid', 'leader-uid'], text: 'Сьогодні' })
    const [toMusician] = (await call('GET', '/messages', 'musician')).body.messages as { id: string }[]
    const [toLeader] = (await call('GET', '/messages', 'leader')).body.messages as { id: string }[]
    // the musician cannot touch the message of the leader
    await call('DELETE', '/messages', 'musician', { ids: [toMusician!.id, toLeader!.id] })
    expect((await call('GET', '/messages', 'musician')).body.messages).toEqual([])
    expect((await call('GET', '/messages', 'leader')).body.messages).toHaveLength(1)
    // the pastor still has both sent
    expect((await call('GET', '/messages', 'pastor')).body.messages).toHaveLength(2)
    // the pastor deletes the sent ones: the leader keeps the one they got
    await call('DELETE', '/messages', 'pastor', { ids: [toMusician!.id, toLeader!.id] })
    expect((await call('GET', '/messages', 'pastor')).body.messages).toEqual([])
    expect((await call('GET', '/messages', 'leader')).body.messages).toHaveLength(1)
    expect((await call('DELETE', '/messages', 'leader', { ids: [] })).status).toBe(400)
  })

  it('messages live for a day; a person sends at most 100 in an hour', async () => {
    const { call, clock } = await church()
    await call('POST', '/messages', 'pastor', { to: ['musician-uid'], text: 'Сьогодні' })
    clock.now += 25 * 60 * 60 * 1000
    expect((await call('GET', '/messages', 'musician')).body.messages).toEqual([])

    for (let index = 0; index < 50; index++) {
      await call('POST', '/messages', 'pastor', { to: ['musician-uid', 'leader-uid'], text: `№${index}` })
    }
    expect((await call('POST', '/messages', 'pastor', { to: ['musician-uid'], text: 'ще' })).status).toBe(429)
  })
})

/** a request of the service bot to the Telegram API, as the tests read it */
interface Sent {
  chat_id?: number | string
  text: string
  reply_markup?: { inline_keyboard?: { text: string; callback_data: string }[][]; [name: string]: unknown }
  [name: string]: unknown
}

describe('the service bot', () => {
  const DAY = '2026-10-13'

  async function linked() {
    const context = setup()
    const { call, fetcher, env, clock, messages, schedule } = context
    clock.now = Date.parse('2026-10-12T06:00:00Z')
    env.SERVICE_BOT_TOKEN = 'SVC'
    env.SERVICE_CHAT_ID = '-100777'
    fetcher.mockImplementation(async (url: unknown) =>
      String(url).endsWith('/getMe')
        ? new Response('{"ok":true,"result":{"username":"kcc_service_bot"}}')
        : new Response('{"ok":true}')
    )
    for (const user of ['owner', 'pastor', 'leader', 'reader']) await call('GET', '/me', user)
    await makePublisher(call)
    await call('PUT', '/admin/users/leader-uid', 'owner', { ministries: ['Молитовне служіння'] })

    const secret = await webhookSecret('SVC')
    const webhook = (update: unknown, header = secret) =>
      handle(
        new Request('https://worker.test/telegram/webhook', {
          method: 'POST',
          headers: { 'x-telegram-bot-api-secret-token': header, 'content-type': 'application/json' },
          body: JSON.stringify(update)
        }),
        env,
        {
          verify: async () => {
            throw new Error('no token')
          },
          fetcher: fetcher as unknown as typeof fetch,
          messages,
          schedule,
          now: () => clock.now
        }
      )
    /** what the bot sent with a method of the Telegram API */
    const sent = (method: string) =>
      fetcher.mock.calls
        .filter(([url]) => String(url).endsWith(`/bot${'SVC'}/${method}`))
        .map(([, init]) => JSON.parse(String(init?.body)) as Sent)

    const link = (await call('POST', '/telegram/link', 'leader')).body.url as string
    expect(link).toMatch(/^https:\/\/t\.me\/kcc_service_bot\?start=[0-9a-f]{32}$/)
    expect(sent('setWebhook')[0]).toMatchObject({
      url: 'https://worker.test/telegram/webhook',
      secret_token: secret
    })
    const start = (token: string) =>
      webhook({ message: { chat: { id: 555, type: 'private' }, text: `/start ${token}` } })
    await start(link.split('start=')[1]!)
    return { ...context, webhook, sent, start, link }
  }

  it('a deputy accepts the duties of a leader by the button in Telegram', async () => {
    const { call, webhook, sent } = await linked()
    await call('PUT', '/admin/directories/ministries', 'owner', { items: ['Канал ХХЦ'] })
    await call('PUT', '/admin/ministry-roles', 'owner', {
      ministryRoles: {
        'Канал ХХЦ': [
          ministryRole('r-lead', { lead: true }, ['pastor-uid']),
          ministryRole('r-deputy', { deputy: true }, ['leader-uid'])
        ]
      }
    })
    await call('POST', '/handover', 'pastor', { ministry: 'Канал ХХЦ', toUid: 'leader-uid' })
    const asked = sent('sendMessage').find(
      (body) => body.chat_id === 555 && body.reply_markup?.inline_keyboard
    )!
    expect(asked.text).toContain('Канал ХХЦ')
    const buttons = asked.reply_markup!.inline_keyboard![0]!
    expect(buttons.map((button) => button.text)).toEqual(['✅ Приймаю', '❌ Не можу'])

    await webhook({
      callback_query: {
        id: 'cb-handover',
        data: buttons[0]!.callback_data,
        from: { id: 555 },
        message: { chat: { id: 555 }, message_id: 7, text: asked.text, reply_markup: asked.reply_markup }
      }
    })
    expect((await call('GET', '/me', 'leader')).body).toMatchObject({ leads: ['Канал ХХЦ'] })
    expect(sent('editMessageText').at(-1)!.text).toContain("Обов'язки прийнято")
  })

  it('a minister links Telegram by Start in the bot; the link works once; readers have no bot', async () => {
    const { call, sent, start, link, webhook } = await linked()
    expect(sent('sendMessage').at(-1)).toMatchObject({
      chat_id: 555,
      text: expect.stringContaining('Готово, Лідер')
    })
    expect((await call('GET', '/me', 'leader')).body).toMatchObject({
      serviceBot: true,
      telegramLinked: true
    })
    expect((await call('GET', '/me', 'reader')).body).toMatchObject({ serviceBot: false })
    expect((await call('POST', '/telegram/link', 'reader')).status).toBe(403)

    await start(link.split('start=')[1]!)
    expect(sent('sendMessage').at(-1)!.text).toContain('Посилання застаріло')
    // Telegram's secret header, nothing else
    expect(
      (await webhook({ message: { chat: { id: 1, type: 'private' }, text: '/stop' } }, 'wrong')).status
    ).toBe(403)

    await webhook({ message: { chat: { id: 555, type: 'private' }, text: '/stop' } })
    expect((await call('GET', '/me', 'leader')).body).toMatchObject({ telegramLinked: false })
  })

  it('a minister links by the number of their own Telegram account, the one of the app', async () => {
    const { call, sent, webhook } = await linked()
    await call('GET', '/me', 'musician')
    await call('PUT', '/admin/users/musician-uid', 'owner', {
      ministries: ['Музичне служіння'],
      phone: '+380501112233'
    })
    const contact = (phone: string, userId = 900, from = 900) =>
      webhook({
        message: {
          chat: { id: from, type: 'private' },
          from: { id: from },
          contact: { phone_number: phone, user_id: userId }
        }
      })

    // the first message: the button that shares the number
    await webhook({ message: { chat: { id: 900, type: 'private' }, from: { id: 900 }, text: '/start' } })
    expect(sent('sendMessage').at(-1)!.reply_markup).toMatchObject({
      keyboard: [[{ request_contact: true }]]
    })
    // somebody else's contact is not taken; an unknown number is not either
    await contact('380501112233', 1)
    expect(sent('sendMessage').at(-1)!.text).toContain('власний номер')
    await contact('380999999999')
    expect(sent('sendMessage').at(-1)!.text).toContain('не знайдено')

    await contact('380501112233')
    expect(sent('sendMessage').at(-1)!.text).toContain('Готово, Музикант')
    expect((await call('GET', '/me', 'musician')).body).toMatchObject({ telegramLinked: true })
    await webhook({ message: { chat: { id: 900, type: 'private' }, from: { id: 900 }, text: '/me' } })
    expect(sent('sendMessage').at(-1)!.text).toContain('Ви підключені як: Музикант (+380501112233)')
  })

  it('an invitation comes with buttons; a button answers it; messages come too', async () => {
    const { call, sent, webhook } = await linked()
    const eventId = (
      (
        await call('POST', '/schedule/events', 'owner', {
          ministry: 'Молитовне служіння',
          title: 'Ранкова молитва',
          weekdays: [1, 2, 3, 4, 5, 6],
          time: '06:45',
          responsibleUid: 'pastor-uid'
        })
      ).body.event as { id: string }
    ).id
    await call('POST', '/schedule/invitations', 'owner', {
      eventId,
      days: [DAY, '2026-10-14'],
      uids: ['leader-uid']
    })
    const invitation = sent('sendMessage').find(
      (body) => body.chat_id === 555 && body.reply_markup?.inline_keyboard
    )!
    // the event, its days in words and its time in bold
    expect(invitation.parse_mode).toBe('HTML')
    expect(invitation.text).toMatch(/^🙏🏻 Запрошення взяти участь у служінні\n_+\n<b>/)
    expect(invitation.text).toContain('<b>13 жовтня 2026 р., 14 жовтня 2026 р.</b>\n<b>06:45</b>')
    // the service channel: the same, with whom it is for, and buttons of its own
    const post = sent('sendMessage').find(
      (body) => body.chat_id === '-100777' && body.reply_markup?.inline_keyboard
    )!
    // whom it is for first, then the message
    expect(post.text).toMatch(/^👤 Кому: Лідер\n\n🙏🏻 Запрошення взяти участь у служінні/)
    expect(post.reply_markup!.inline_keyboard!).toHaveLength(2)
    // a row for each day
    const rows = invitation.reply_markup!.inline_keyboard!
    expect(rows.map((row) => row.map((button) => button.text))).toEqual([
      ['✅ 13.10: Підтвердити', '❌ 13.10: Не можу'],
      ['✅ 14.10: Підтвердити', '❌ 14.10: Не можу']
    ])

    await webhook({
      callback_query: {
        id: 'cb1',
        data: rows[0]![0]!.callback_data,
        from: { id: 555 },
        message: { chat: { id: 555 }, message_id: 7, text: invitation.text }
      }
    })
    expect(sent('answerCallbackQuery').at(-1)).toEqual({
      callback_query_id: 'cb1',
      text: '✅ Підтверджено. Дякуємо!'
    })
    // the answered day goes from the buttons, the other stays
    expect(sent('editMessageText').at(-1)).toMatchObject({
      chat_id: 555,
      message_id: 7,
      text: expect.stringContaining('✅ 13.10: підтверджено')
    })
    const team = (await call('GET', `/schedule?from=${DAY}&to=${DAY}`, 'leader')).body.participants as {
      status: string
    }[]
    expect(team).toMatchObject([{ status: 'confirmed' }])

    // a button of a private chat does not answer in another chat
    await webhook({
      callback_query: {
        id: 'cb2',
        data: rows[1]![0]!.callback_data,
        from: { id: 555 },
        message: { chat: { id: 556 }, message_id: 8 }
      }
    })
    expect(sent('answerCallbackQuery').at(-1)).toMatchObject({
      callback_query_id: 'cb2',
      text: 'Це запрошення вже неактуальне'
    })

    // in the channel: somebody who did not link Telegram, the invited one who did
    const channelRows = post.reply_markup!.inline_keyboard!
    const inChannel = (id: string, data: string, from: number) =>
      webhook({
        callback_query: {
          id,
          data,
          from: { id: from },
          message: { chat: { id: -100777 }, message_id: 9, text: post.text, reply_markup: post.reply_markup }
        }
      })
    await inChannel('cb3', channelRows[1]![1]!.callback_data, 999)
    expect(sent('answerCallbackQuery').at(-1)!.text).toContain('Спершу підключіть Telegram')
    await inChannel('cb4', channelRows[1]![1]!.callback_data, 555)
    expect(sent('editMessageText').at(-1)).toMatchObject({
      chat_id: -100777,
      text: expect.stringContaining('❌ 14.10: Лідер не може'),
      reply_markup: { inline_keyboard: [channelRows[0]] }
    })
    // nobody left: an emergency, in the channel too
    expect(
      sent('sendMessage').some((body) => body.chat_id === '-100777' && body.text.includes('ТЕРМІНОВО'))
    ).toBe(true)

    // a message between ministers goes in private only, not to the channel
    const posts = sent('sendMessage').filter((body) => body.chat_id === '-100777').length
    await call('POST', '/messages', 'pastor', { to: ['leader-uid'], text: 'Привіт' })
    expect(sent('sendMessage').filter((body) => body.chat_id === '-100777')).toHaveLength(posts)
    expect(sent('sendMessage').at(-1)).toMatchObject({
      chat_id: 555,
      text: expect.stringContaining('Привіт')
    })
  })

  it('a new open event calls for applications in the channel; its ministry applies by the button', async () => {
    const { call, sent, webhook, start } = await linked()
    // the pastor (who approves) and a musician (another ministry) link Telegram too
    await call('GET', '/me', 'musician')
    await call('PUT', '/admin/users/musician-uid', 'owner', { ministries: ['Музичне служіння'] })
    for (const [token, chat] of [
      ['pastor', 777],
      ['musician', 888]
    ] as const) {
      const url = (await call('POST', '/telegram/link', token)).body.url as string
      await webhook({
        message: { chat: { id: chat, type: 'private' }, text: `/start ${url.split('start=')[1]}` }
      })
    }
    void start

    const created = await call('POST', '/schedule/events', 'owner', {
      ministry: 'Молитовне служіння',
      title: 'Вечірня молитва',
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      time: '19:00',
      mode: 'open',
      responsibleUid: 'owner-uid'
    })
    const eventId = (created.body.event as { id: string }).id
    const call_ = sent('sendMessage').find(
      (body) => body.chat_id === '-100777' && body.text.includes('Набір')
    )!
    // today (Monday 09:00) and the six days after it
    const rows = call_.reply_markup!.inline_keyboard!
    expect(rows).toHaveLength(7)
    expect(rows[0]![0]!.text).toBe('🙋 12.10: Подати заявку')

    const press = (id: string, from: number) =>
      webhook({
        callback_query: {
          id,
          data: rows[1]![0]!.callback_data,
          from: { id: from },
          message: {
            chat: { id: -100777 },
            message_id: 11,
            text: call_.text,
            reply_markup: call_.reply_markup
          }
        }
      })
    await press('a1', 888)
    expect(sent('answerCallbackQuery').at(-1)!.text).toBe('Заявки приймаються від учасників цього служіння')
    // the one who approves joins at once
    await press('a0', 777)
    expect(sent('answerCallbackQuery').at(-1)!.text).toBe('✅ Ви в команді')
    await press('a2', 555)
    expect(sent('editMessageText').at(-1)).toMatchObject({
      text: expect.stringContaining('🙋 13.10: Лідер — заявка'),
      // the button stays for the others
      reply_markup: { inline_keyboard: rows }
    })
    await press('a3', 555)
    expect(sent('answerCallbackQuery').at(-1)!.text).toBe('Ви вже в команді цього дня')
    const team = (await call('GET', '/schedule?from=2026-10-13&to=2026-10-13', 'owner')).body
      .participants as {
      uid: string
      status: string
    }[]
    expect(team.map(({ uid, status }) => [uid, status]).sort()).toEqual([
      ['leader-uid', 'applied'],
      ['pastor-uid', 'confirmed']
    ])

    // again, by hand, for one day
    expect(
      (await call('POST', '/schedule/announce', 'owner', { eventId, days: ['2026-10-15'] })).body
    ).toEqual({
      announced: 1,
      // the app shows where it went and what it said
      posted: { channel: '-100777', texts: [expect.stringContaining('<b>15 жовтня 2026 р.</b>')] }
    })
    expect((await call('POST', '/schedule/announce', 'leader', { eventId })).status).toBe(403)
  })
})

describe('translations read online', () => {
  /** the YouVersion Platform, as it answers for the New Russian Translation */
  function online() {
    const context = setup()
    context.env.YOUR_VERSION_API_KEY = 'YV'
    const asked: string[] = []
    context.fetcher.mockImplementation(async (url: unknown, init?: RequestInit) => {
      asked.push(String(url))
      expect((init?.headers as Record<string, string>)['X-YVP-App-Key']).toBe('YV')
      const path = String(url).replace('https://api.youversion.com/v1/bibles/', '')
      if (path === '143')
        return Response.json({
          title: 'New Russian Translation',
          localized_title: 'Новый русский перевод',
          copyright: '© Biblica',
          language_tag: 'ru'
        })
      if (path === '143/books')
        return Response.json({
          data: [
            {
              id: 'GEN',
              title: 'Бытие',
              canon: 'old_testament',
              chapters: [{ id: '1', verses: [{ id: '1' }, { id: '2' }] }]
            },
            {
              id: 'MAT',
              title: 'От Матфея',
              canon: 'new_testament',
              chapters: [
                { id: '1', verses: [{ id: '1' }] },
                { id: '2', verses: [] }
              ]
            }
          ]
        })
      if (path === '143/passages/MAT.1?format=html')
        return Response.json({
          content:
            '<div><span class="yv-v" v="1"></span><span class="yv-vlbl">1</span>Родословие Иисуса Христа</div>'
        })
      return new Response('{}', { status: 403 })
    })
    return { ...context, asked }
  }

  it('the books, then a chapter: no token is needed, the key stays on the worker', async () => {
    const { call, asked } = online()
    const books = await call('GET', '/bible/nrt/books')
    expect(books.body).toEqual({
      title: 'Новый русский перевод',
      copyright: '© Biblica',
      covenants: [
        { title: 'Ветхий Завет', books: [{ code: 'GEN', title: 'Бытие', chapters: [2] }] },
        { title: 'Новый Завет', books: [{ code: 'MAT', title: 'От Матфея', chapters: [1, 0] }] }
      ]
    })
    expect(books.headers.get('access-control-allow-origin')).toBe('https://garevna.github.io')
    expect((await call('GET', '/bible/nrt/1/0/0')).body).toEqual({ verses: ['Родословие Иисуса Христа'] })
    expect(asked.some((url) => url.includes('MAT.1?format=html'))).toBe(true)
    // a chapter that is not there, a translation that is not online
    expect((await call('GET', '/bible/nrt/1/0/5')).status).toBe(404)
    expect((await call('GET', '/bible/kjv/books')).status).toBe(404)
  })

  it('without the key there is no translation online', async () => {
    const { call, env } = online()
    env.YOUR_VERSION_API_KEY = undefined
    expect((await call('GET', '/bible/nrt/books')).status).toBe(404)
  })
})

describe('Firebase ID tokens', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' }] })
  const sign = (claims: Record<string, unknown>, project = 'bible-test') =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(`https://securetoken.google.com/${project}`)
      .setAudience(project)
      .setSubject('user-1')
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(privateKey)

  it('gives the user of a valid token', async () => {
    expect(
      await verifyIdToken(await sign({ email: 'a@b.c', email_verified: true, name: 'A' }), 'bible-test', keys)
    ).toEqual({
      uid: 'user-1',
      email: 'a@b.c',
      emailVerified: true,
      name: 'A'
    })
  })

  it('rejects a token of another project', async () => {
    await expect(verifyIdToken(await sign({}, 'other'), 'bible-test', keys)).rejects.toThrow()
  })

  it('owners: by user id (case sensitive) or by a verified email', () => {
    expect(isOwner({ uid: 'x', email: 'a@b.c', emailVerified: false }, 'a@b.c')).toBe(false)
    expect(isOwner({ uid: 'x', email: 'A@B.c', emailVerified: true }, 'a@b.c')).toBe(true)
    expect(isOwner({ uid: 'Pastor-UID', email: null, emailVerified: false }, 'pastor-uid')).toBe(false)
    expect(isOwner({ uid: 'pastor-uid', email: null, emailVerified: false }, 'pastor-uid')).toBe(true)
  })
})

describe('a marathon of prayer', () => {
  // Monday, 2026-10-12, 09:00 in Kyiv
  const MONDAY = Date.parse('2026-10-12T06:00:00Z')
  const marathon = {
    title: 'Молитовний марафон',
    day: '2026-10-14',
    start: '20:00',
    hours: 24,
    helpers: 1,
    note: 'За Україну',
    responsibleUid: 'leader-uid'
  }

  async function church() {
    const context = setup()
    const { call, clock } = context
    clock.now = MONDAY
    for (const user of ['owner', 'pastor', 'musician', 'leader', 'reader']) await call('GET', '/me', user)
    await call('PUT', '/admin/users/leader-uid', 'owner', { role: 'servant' })
    await call('PUT', '/admin/users/musician-uid', 'owner', { role: 'servant' })
    await call('PUT', '/admin/users/pastor-uid', 'owner', { role: 'servant' })
    return context
  }

  it('the hours, their roles, and the people of an hour: by the open form, in the app, by phone', async () => {
    const { call, fetcher, clock, marathons, messages } = await church()
    expect((await call('POST', '/marathons', 'musician', marathon)).status).toBe(403)
    const made = (await call('POST', '/marathons', 'owner', marathon)).body.marathon as { id: string }
    const path = `/marathons/${made.id}`

    // the open form: no sign in, the hours by their times
    const open = await call('GET', `/public${path}`)
    expect(open.body.marathon).toMatchObject({ title: 'Молитовний марафон', note: 'За Україну' })
    expect((open.body.marathon as { labels: string[] }).labels.slice(3, 6)).toEqual([
      '23:00–00:00',
      '00:00–01:00',
      '01:00–02:00'
    ])
    const form = { name: 'Ганна Петрівна', phone: '067 123 45 67', first: 3, last: 4 }
    expect((await call('POST', `/public${path}/signup`, undefined, form)).body).toEqual({ ok: true })
    // pressed twice: once; a robot fills the field people do not see
    await call('POST', `/public${path}/signup`, undefined, form)
    await call('POST', `/public${path}/signup`, undefined, { ...form, phone: '0501112233', website: 'x' })
    expect((await call('POST', `/public${path}/signup`, undefined, { ...form, phone: '12' })).status).toBe(
      400
    )

    // in the app: the reader signs up themself; the organizer writes somebody who called
    await call('POST', `${path}/people`, 'reader', { phone: '+380501234567', first: 3, last: 3 })
    await call('POST', `${path}/people`, 'leader', {
      name: 'Іван',
      phone: '+380931112233',
      first: 4,
      last: 4
    })

    // the roles of the hour 23:00: the pastor, the helper, the stream
    expect(
      (await call('PUT', `${path}/roles`, 'musician', { hour: 3, role: 'pastor', uid: 'pastor-uid' })).status
    ).toBe(403)
    await call('PUT', `${path}/roles`, 'leader', { hour: 3, role: 'pastor', place: 0, uid: 'pastor-uid' })
    await call('PUT', `${path}/roles`, 'leader', { hour: 3, role: 'helper', place: 0, uid: 'musician-uid' })
    expect(
      (await call('PUT', `${path}/roles`, 'leader', { hour: 3, role: 'helper', place: 1, uid: 'owner-uid' }))
        .status
    ).toBe(400)
    const told = ((await call('GET', '/messages', 'pastor')).body.messages as { text: string }[])[0]!.text
    expect(told).toContain('ведучий пастор — Молитовний марафон, 14 жовтня, 23:00–00:00')

    // the organizer sees everyone with their phones; the helper the people of their hour; the reader only themself
    const seen = async (token: string) =>
      (
        (await call('GET', '/marathons', token)).body.marathons as {
          counts: number[]
          people: { name: string; phone: string }[]
          mine: unknown[]
        }[]
      )[0]!
    const organizer = await seen('leader')
    expect(organizer.counts.slice(2, 6)).toEqual([0, 2, 2, 0])
    expect(organizer.people.map((item) => item.phone)).toEqual([
      '+380671234567',
      '+380501234567',
      '+380931112233'
    ])
    expect((await seen('musician')).people.map((item) => item.name)).toEqual(['Ганна Петрівна', 'Читач'])
    const reader = await seen('reader')
    expect(reader.people).toEqual([])
    expect(reader.mine).toHaveLength(1)

    // the helper cannot: the responsible person is told
    await call('POST', `${path}/decline`, 'musician', { hour: 3, role: 'helper', place: 0 })
    expect(
      ((await call('GET', '/messages', 'leader')).body.messages as { text: string }[]).map((m) => m.text)
    ).toContainEqual(expect.stringContaining('не може: помічник'))
    await call('PUT', `${path}/roles`, 'leader', { hour: 3, role: 'helper', place: 0, uid: 'musician-uid' })

    // half an hour before 23:00: the helper gets the people with their phones
    clock.now = Date.parse('2026-10-14T19:30:00Z')
    await remindMarathons({
      store: marathons,
      messages,
      bot: { send: vi.fn(), broadcast: vi.fn() } as unknown as ServiceBot,
      servants: [],
      now: clock.now
    })
    const helper = ((await call('GET', '/messages', 'musician')).body.messages as { text: string }[]).map(
      (m) => m.text
    )
    expect(helper).toContainEqual(expect.stringContaining('Створіть групу у Viber'))
    expect(helper.find((m) => m.includes('Viber'))).toContain('1. Ганна Петрівна — +380671234567')

    // the stream of the hour: its pastor puts the link in the channel
    fetcher.mockClear()
    expect(
      (await call('POST', `${path}/stream`, 'reader', { hour: 3, url: 'https://youtu.be/live1' })).status
    ).toBe(403)
    const stream = await call('POST', `${path}/stream`, 'pastor', { hour: 3, url: 'https://youtu.be/live1' })
    expect(stream.body.stream).toMatchObject({ url: 'https://youtu.be/live1' })
    const sent = JSON.parse(fetcher.mock.calls.at(-1)![1]!.body as string) as {
      chat_id: string
      text: string
    }
    expect(sent.chat_id).toBe('@test_channel')
    expect(sent.text).toContain('молитву веде pastor@example.com')
    expect(sent.text).toContain('https://youtu.be/live1')

    // over: the form is closed
    clock.now = Date.parse('2026-10-15T18:00:00Z')
    expect((await call('GET', `/public${path}`)).status).toBe(404)
  })
})
