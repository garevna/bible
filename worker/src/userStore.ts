/*
 * The users and the settings move from KV to D1. The free plan of KV writes 1000 keys a day: a few
 * hundred people a day already take that (each user is written when seen, every 12 hours), and the
 * home groups of the church will write much more. D1 writes 100 000 rows a day.
 *
 * The keys and the values stay the same ('user:<uid>', 'settings:…'), only the storage changes: the
 * worker gets the same interface (UsersStore), so the rest of the code does not know of the move.
 *
 * The move goes by itself, without stopping the app:
 *   1. the migration 0016 makes the table; until it is there, the worker keeps to KV;
 *   2. with the table, the worker reads KV and writes both (dual), so nothing written meanwhile is lost;
 *   3. the daily cron copies KV into D1 and marks the move done (MOVED);
 *   4. from then on, D1 only. KV stays untouched as a copy of the day of the move.
 * Back to KV: the previous version of the worker (what was changed since the move is not in KV).
 */
import type { UsersStore } from './users'

/** the key in D1 itself that marks the move done (the time of the move, ms) */
const MOVED = 'meta:moved'

/** rows copied by one statement: the list of KV gives up to 1000 keys, a statement takes a part of them */
const COPY_CHUNK = 200

type GetType = 'text' | 'json' | { type?: string } | undefined
type PutOptions = { metadata?: unknown; expirationTtl?: number; expiration?: number }
type ListOptions = { prefix?: string; cursor?: string; limit?: number }

const parsed = (text: string, type: GetType) =>
  type === 'json' || (typeof type === 'object' && type?.type === 'json') ? JSON.parse(text) : text

/** ms when the key goes, or null: for ever (KV takes seconds) */
function expiresAt(options: PutOptions | undefined, now: number) {
  if (options?.expirationTtl) return now + options.expirationTtl * 1000
  if (options?.expiration) return options.expiration * 1000
  return null
}

/** The store of the users in D1, as KV */
export function d1Users(db: D1Database, clock: () => number = Date.now): UsersStore {
  return {
    get: (async (key: string, type?: GetType) => {
      const row = await db
        .prepare('SELECT value FROM user_store WHERE key = ?1 AND (expires_at IS NULL OR expires_at > ?2)')
        .bind(key, clock())
        .first<{ value: string }>()
      return row ? parsed(row.value, type) : null
    }) as UsersStore['get'],

    put: (async (key: string, value: string, options?: PutOptions) => {
      await db
        .prepare(
          'INSERT OR REPLACE INTO user_store (key, value, metadata, expires_at) VALUES (?1, ?2, ?3, ?4)'
        )
        .bind(
          key,
          String(value),
          options?.metadata === undefined ? null : JSON.stringify(options.metadata),
          expiresAt(options, clock())
        )
        .run()
    }) as UsersStore['put'],

    delete: (async (key: string) => {
      await db.prepare('DELETE FROM user_store WHERE key = ?1').bind(key).run()
    }) as UsersStore['delete'],

    // the keys in their order, a page after the last key of the previous one (the cursor)
    list: (async ({ prefix = '', cursor = '', limit = 1000 }: ListOptions = {}) => {
      const { results } = await db
        .prepare(
          'SELECT key, metadata, expires_at FROM user_store WHERE substr(key, 1, length(?1)) = ?1 AND key > ?2 AND (expires_at IS NULL OR expires_at > ?3) ORDER BY key LIMIT ?4'
        )
        .bind(prefix, cursor, clock(), limit)
        .all<{ key: string; metadata: string | null; expires_at: number | null }>()
      const keys = results.map((row) => ({
        name: row.key,
        metadata: row.metadata === null ? undefined : JSON.parse(row.metadata),
        ...(row.expires_at ? { expiration: Math.floor(row.expires_at / 1000) } : {})
      }))
      const complete = results.length < limit
      return complete
        ? { keys, list_complete: true, cacheStatus: null }
        : { keys, list_complete: false, cursor: results.at(-1)!.key, cacheStatus: null }
    }) as unknown as UsersStore['list']
  }
}

/** While the move goes: KV is read, both are written */
export function dualUsers(kv: UsersStore, d1: UsersStore): UsersStore {
  // KV first: it is what is read until the move is done
  const both = async (write: (store: UsersStore) => Promise<unknown>) => {
    await write(kv)
    await write(d1).catch((error) => console.error('user store: D1 write failed', error))
  }
  return {
    get: kv.get.bind(kv),
    list: kv.list.bind(kv),
    put: ((key: string, value: string, options?: PutOptions) =>
      both((store) => store.put(key, value, options))) as UsersStore['put'],
    delete: ((key: string) => both((store) => store.delete(key))) as UsersStore['delete']
  }
}

/** the move is done (once seen, it stays so for the life of this instance of the worker) */
let movedSeen = false

/** null: the table is not there yet (the migration 0016 not applied) */
async function moved(db: D1Database): Promise<boolean | null> {
  try {
    const row = await db.prepare('SELECT 1 FROM user_store WHERE key = ?1').bind(MOVED).first()
    return Boolean(row)
  } catch {
    return null
  }
}

/** The store the worker uses now: KV, both while the move goes, or D1 */
export async function usersStore(kv: UsersStore, db: D1Database): Promise<UsersStore> {
  if (movedSeen) return d1Users(db)
  const state = await moved(db)
  if (state === null) return kv
  if (state) {
    movedSeen = true
    return d1Users(db)
  }
  return dualUsers(kv, d1Users(db))
}

/**
 * Copies KV into D1 and marks the move done; the number of keys copied, or null when it is done already
 * (or the table is not there). The record of a user is the metadata of its key as well, so the users need
 * no reads; the settings are read one by one (a few dozen).
 */
export async function moveUsers(kv: UsersStore, db: D1Database, now = Date.now()): Promise<number | null> {
  if ((await moved(db)) !== false) return null

  let copied = 0
  let cursor: string | undefined
  do {
    const page = await kv.list({ cursor })
    const rows: { k: string; v: string; m: string | null; e: number | null }[] = []
    for (const { name, metadata, expiration } of page.keys) {
      const value = name.startsWith('user:') && metadata ? JSON.stringify(metadata) : await kv.get(name)
      if (value === null) continue
      rows.push({
        k: name,
        v: value,
        m: metadata === undefined || metadata === null ? null : JSON.stringify(metadata),
        e: expiration ? expiration * 1000 : null
      })
    }
    // KV is what the worker has read until now: its values replace the ones of D1
    for (let start = 0; start < rows.length; start += COPY_CHUNK) {
      await db
        .prepare(
          `INSERT OR REPLACE INTO user_store (key, value, metadata, expires_at)
           SELECT json_extract(item.value, '$.k'), json_extract(item.value, '$.v'),
                  json_extract(item.value, '$.m'), json_extract(item.value, '$.e')
           FROM json_each(?1) AS item`
        )
        .bind(JSON.stringify(rows.slice(start, start + COPY_CHUNK)))
        .run()
    }
    copied += rows.length
    cursor = page.list_complete ? undefined : page.cursor
  } while (cursor)

  await db
    .prepare('INSERT OR REPLACE INTO user_store (key, value) VALUES (?1, ?2)')
    .bind(MOVED, String(now))
    .run()
  return copied
}

/** The keys that lived their time (the links of the service bot) go */
export async function deleteExpiredUserKeys(db: D1Database, now = Date.now()) {
  await db.prepare('DELETE FROM user_store WHERE expires_at <= ?1').bind(now).run()
}
