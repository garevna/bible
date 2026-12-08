/// <reference types="node" />
// the test runs in Node (the SQLite of Node stands for D1); the worker itself knows no Node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { getUser, listUsers, touchUser, type UsersStore } from './users'
import { d1Users, deleteExpiredUserKeys, dualUsers, moveUsers, usersStore } from './userStore'

/** D1 over the SQLite of Node: the same SQL, the calls the stores use */
function sqliteD1(withTable = true): D1Database {
  const db = new DatabaseSync(':memory:')
  if (withTable) db.exec(readFileSync(join(import.meta.dirname, '../migrations/0016_user_store.sql'), 'utf8'))
  // D1 binds ?1 wherever it stands; the SQLite of Node takes the values in the order of the marks
  const prepared = (sql: string, params: unknown[]) => {
    const order: number[] = []
    const text = sql.replace(/\?(\d+)/g, (_, index) => (order.push(Number(index) - 1), '?'))
    const values = (order.length ? order.map((index) => params[index]) : params) as never[]
    return { query: db.prepare(text), values }
  }
  const statement = (sql: string, params: unknown[] = []) => ({
    bind: (...values: unknown[]) => statement(sql, values),
    first: async () => {
      const { query, values } = prepared(sql, params)
      return query.get(...values) ?? null
    },
    all: async () => {
      const { query, values } = prepared(sql, params)
      return { results: query.all(...values) }
    },
    run: async () => {
      const { query, values } = prepared(sql, params)
      query.run(...values)
      return { success: true }
    }
  })
  return { prepare: (sql: string) => statement(sql) } as unknown as D1Database
}

/** KV in memory: values, metadata and the time a key goes (s) */
function memoryKV(): UsersStore & {
  data: Map<string, { value: string; metadata?: unknown; expiration?: number }>
} {
  const data = new Map<string, { value: string; metadata?: unknown; expiration?: number }>()
  return {
    data,
    get: (async (name: string, type?: unknown) => {
      const item = data.get(name)
      if (!item) return null
      return type === 'json' ? JSON.parse(item.value) : item.value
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
        .map(([name, item]) => ({ name, metadata: item.metadata, expiration: item.expiration })),
      list_complete: true,
      cacheStatus: null
    })) as unknown as UsersStore['list']
  }
}

const reader = { uid: 'reader-uid', email: 'reader@example.com', emailVerified: true, name: 'Читач' }
const pastor = { uid: 'pastor-uid', email: 'pastor@example.com', emailVerified: true, name: 'Пастор' }

describe('the users in D1', () => {
  it('keeps texts and JSON, with the metadata', async () => {
    const store = d1Users(sqliteD1())
    await store.put('settings:leaders', JSON.stringify({ 'Молитовне служіння': ['a'] }))
    await store.put('settings:name', 'бот')

    expect(await store.get('settings:leaders', 'json')).toEqual({ 'Молитовне служіння': ['a'] })
    expect(await store.get('settings:name')).toBe('бот')
    expect(await store.get('settings:none')).toBeNull()

    await store.delete('settings:name')
    expect(await store.get('settings:name')).toBeNull()
  })

  it('serves the users as KV did: signed in, listed by the metadata, the last seen first', async () => {
    const store = d1Users(sqliteD1())
    await touchUser(store, reader, 1000)
    await touchUser(store, pastor, 2000)
    await store.put('settings:leaders', '{}')

    expect((await getUser(store, 'reader-uid'))?.name).toBe('Читач')
    expect((await listUsers(store, '')).map((user) => user.uid)).toEqual(['pastor-uid', 'reader-uid'])
  })

  it('lists by pages, after the last key of the previous one', async () => {
    const store = d1Users(sqliteD1())
    for (const name of ['user:a', 'user:b', 'user:c', 'settings:x'])
      await store.put(name, '1', { metadata: {} })

    const first = await store.list({ prefix: 'user:', limit: 2 })
    expect(first.keys.map((key) => key.name)).toEqual(['user:a', 'user:b'])
    expect(first.list_complete).toBe(false)

    const second = await store.list({
      prefix: 'user:',
      limit: 2,
      cursor: (first as { cursor: string }).cursor
    })
    expect(second.keys.map((key) => key.name)).toEqual(['user:c'])
    expect(second.list_complete).toBe(true)
  })

  it('forgets a key that lived its time, and the cron deletes it', async () => {
    const clock = { now: 1_000_000 }
    const db = sqliteD1()
    const store = d1Users(db, () => clock.now)
    await store.put('link:abc', 'reader-uid', { expirationTtl: 60 })
    expect(await store.get('link:abc')).toBe('reader-uid')

    clock.now += 61_000
    expect(await store.get('link:abc')).toBeNull()
    expect((await store.list({ prefix: 'link:' })).keys).toEqual([])

    await deleteExpiredUserKeys(db, clock.now)
    expect(await d1Users(db, () => 0).get('link:abc')).toBeNull()
  })
})

describe('the move from KV to D1', () => {
  it('while it goes: KV is read, both are written', async () => {
    const kv = memoryKV()
    const d1 = d1Users(sqliteD1())
    const store = dualUsers(kv, d1)

    await touchUser(store, reader, 1000)
    expect((await getUser(kv, 'reader-uid'))?.name).toBe('Читач')
    expect((await getUser(d1, 'reader-uid'))?.name).toBe('Читач')

    await store.delete('user:reader-uid')
    expect(await getUser(kv, 'reader-uid')).toBeNull()
    expect(await getUser(d1, 'reader-uid')).toBeNull()
  })

  it('copies the users, the settings and the keys that go by themselves, once', async () => {
    const kv = memoryKV()
    await touchUser(kv, reader, 1000)
    await touchUser(kv, pastor, 2000)
    await kv.put('settings:addresses', JSON.stringify({ Церква: { address: 'Харків' } }))
    kv.data.set('link:abc', { value: 'reader-uid', expiration: 4_000_000_000 })
    // a value written to D1 while the move went is replaced by the one of KV, which was read until then
    const db = sqliteD1()
    await d1Users(db).put('user:reader-uid', '{"stale":true}', { metadata: { stale: true } })

    expect(await moveUsers(kv, db, 5000)).toBe(4)
    const d1 = d1Users(db, () => 0)
    expect((await listUsers(d1, '')).map((user) => user.uid)).toEqual(['pastor-uid', 'reader-uid'])
    expect(await getUser(d1, 'reader-uid')).toEqual(await getUser(kv, 'reader-uid'))
    expect(await d1.get('settings:addresses', 'json')).toEqual({ Церква: { address: 'Харків' } })
    expect(await d1.get('link:abc')).toBe('reader-uid')

    // done: not copied again
    expect(await moveUsers(kv, db, 6000)).toBeNull()
  })

  it('the worker keeps to KV without the table, writes both before the move, uses D1 after it', async () => {
    const kv = memoryKV()

    // the migration not applied yet
    expect(await usersStore(kv, sqliteD1(false))).toBe(kv)
    expect(await moveUsers(kv, sqliteD1(false))).toBeNull()

    const db = sqliteD1()
    await touchUser(await usersStore(kv, db), reader, 1000)
    expect(await getUser(kv, 'reader-uid')).not.toBeNull()
    expect(await getUser(d1Users(db), 'reader-uid')).not.toBeNull()

    await moveUsers(kv, db)
    await touchUser(await usersStore(kv, db), pastor, 2000)
    expect(await getUser(kv, 'pastor-uid')).toBeNull()
    expect(await getUser(d1Users(db), 'pastor-uid')).not.toBeNull()
  })
})
