import type { TopicPost } from './post'

/**
 * «Новини»: the posts of the Telegram channel, kept in the app for the people of the church. Each is a
 * copy of the post as it was published; the picture stays in Telegram (its 'tg:' id).
 */
export interface NewsItem {
  id: string
  kind: 'note' | 'topic' | 'image'
  title: string
  post: TopicPost
  authorName: string
  publishedBy: string
  publishedAt: number
  /** the day of Kyiv: 'YYYY-MM-DD' */
  day: string
}

/** a day with news, and how many */
export interface NewsDay {
  day: string
  count: number
}

export interface NewsStore {
  add(item: NewsItem): Promise<void>
  /** the days with news, the last first (up to a limit) */
  days(limit: number): Promise<NewsDay[]>
  /** the news of a day, the first published first */
  ofDay(day: string): Promise<NewsItem[]>
  /** when the last one was published (null: none yet) */
  latest(): Promise<number | null>
  /** how many were published after a time (ms) */
  countSince(at: number): Promise<number>
  get(id: string): Promise<NewsItem | null>
  remove(id: string): Promise<void>
  /** a picture of the news: the readers may see it */
  hasImage(image: string): Promise<boolean>
}

interface Row {
  id: string
  kind: string
  title: string
  post: string
  author_name: string
  published_by: string
  published_at: number
  day: string
}

const itemOf = (row: Row): NewsItem => ({
  id: row.id,
  kind: row.kind === 'topic' ? 'topic' : row.kind === 'image' ? 'image' : 'note',
  title: row.title,
  post: JSON.parse(row.post) as TopicPost,
  authorName: row.author_name,
  publishedBy: row.published_by,
  publishedAt: row.published_at,
  day: row.day
})

export function d1News(db: D1Database): NewsStore {
  return {
    async add(item) {
      await db
        .prepare(
          'INSERT OR REPLACE INTO news (id, kind, title, post, image, author_name, published_by, published_at, day) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)'
        )
        .bind(
          item.id,
          item.kind,
          item.title,
          JSON.stringify(item.post),
          item.post.image?.startsWith('tg:') ? item.post.image : null,
          item.authorName,
          item.publishedBy,
          item.publishedAt,
          item.day
        )
        .run()
    },
    async days(limit) {
      const { results } = await db
        .prepare('SELECT day, count(*) AS count FROM news GROUP BY day ORDER BY day DESC LIMIT ?1')
        .bind(limit)
        .all<NewsDay>()
      return results.map((row) => ({ day: row.day, count: Number(row.count) }))
    },
    async ofDay(day) {
      const { results } = await db
        .prepare('SELECT * FROM news WHERE day = ?1 ORDER BY published_at')
        .bind(day)
        .all<Row>()
      return results.map(itemOf)
    },
    async latest() {
      const row = await db.prepare('SELECT max(published_at) AS at FROM news').first<{ at: number | null }>()
      return row?.at ?? null
    },
    async countSince(at) {
      const row = await db
        .prepare('SELECT count(*) AS count FROM news WHERE published_at > ?1')
        .bind(at)
        .first<{ count: number }>()
      return Number(row?.count ?? 0)
    },
    async get(id) {
      const row = await db.prepare('SELECT * FROM news WHERE id = ?1').bind(id).first<Row>()
      return row ? itemOf(row) : null
    },
    async remove(id) {
      await db.prepare('DELETE FROM news WHERE id = ?1').bind(id).run()
    },
    async hasImage(image) {
      return Boolean(await db.prepare('SELECT 1 FROM news WHERE image = ?1 LIMIT 1').bind(image).first())
    }
  }
}

/** The same in memory: for the tests */
export function memoryNews(): NewsStore & { items: NewsItem[] } {
  const items: NewsItem[] = []
  return {
    items,
    async add(item) {
      const index = items.findIndex((other) => other.id === item.id)
      if (index >= 0) items.splice(index, 1)
      items.push(item)
    },
    async days(limit) {
      const counts = new Map<string, number>()
      items.forEach((item) => counts.set(item.day, (counts.get(item.day) ?? 0) + 1))
      return [...counts]
        .map(([day, count]) => ({ day, count }))
        .sort((a, b) => b.day.localeCompare(a.day))
        .slice(0, limit)
    },
    ofDay: async (day) =>
      items.filter((item) => item.day === day).sort((a, b) => a.publishedAt - b.publishedAt),
    latest: async () => (items.length ? Math.max(...items.map((item) => item.publishedAt)) : null),
    countSince: async (at) => items.filter((item) => item.publishedAt > at).length,
    get: async (id) => items.find((item) => item.id === id) ?? null,
    async remove(id) {
      const index = items.findIndex((item) => item.id === id)
      if (index >= 0) items.splice(index, 1)
    },
    hasImage: async (image) => items.some((item) => item.post.image === image)
  }
}
