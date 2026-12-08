import { describe, expect, it } from 'vitest'

import { d1News, type NewsItem } from './news'
import { d1Posts, type Submission } from './posts'
import { sqliteD1 } from './sqliteD1'

/** the tables of the submissions: the news copy the ones published before */
const posts = ['0008_posts.sql', '0009_task_due.sql', '0010_task_kind.sql']

const item = (id: string, day: string, publishedAt: number, image?: string): NewsItem => ({
  id,
  kind: 'note',
  title: `Новина ${id}`,
  post: {
    title: '',
    items: [{ kind: 'note', text: 'Бог є любов', verses: [] }],
    ...(image ? { image } : {})
  },
  authorName: 'Музикант',
  publishedBy: 'Лідер',
  publishedAt,
  day
})

describe('«Новини» in D1', () => {
  it('by days, the last day first; a day in the order of publishing', async () => {
    const news = d1News(sqliteD1([...posts, '0017_news.sql']))
    expect(await news.days(10)).toEqual([])
    expect(await news.latest()).toBeNull()

    await news.add(item('b', '2026-12-08', 2000))
    await news.add(item('a', '2026-12-08', 1000, 'tg:photo-id'))
    await news.add(item('c', '2026-12-09', 3000))

    expect(await news.days(10)).toEqual([
      { day: '2026-12-09', count: 1 },
      { day: '2026-12-08', count: 2 }
    ])
    expect(await news.days(1)).toEqual([{ day: '2026-12-09', count: 1 }])
    expect((await news.ofDay('2026-12-08')).map((news) => news.id)).toEqual(['a', 'b'])
    expect(await news.get('a')).toEqual(item('a', '2026-12-08', 1000, 'tg:photo-id'))
    expect(await news.latest()).toBe(3000)
    expect(await news.countSince(1000)).toBe(2)
  })

  it('the migration brings the posts published before: their pictures kept in Telegram, not the bytes', async () => {
    const db = sqliteD1(posts)
    const store = d1Posts(db)
    const submission = (
      id: string,
      status: Submission['status'],
      image?: string,
      kind: Submission['kind'] = 'note'
    ) =>
      store.putSubmission({
        id,
        kind,
        title: `Пост ${id}`,
        post: { title: `Пост ${id}`, items: [], ...(image ? { image } : {}) },
        authorUid: 'musician-uid',
        authorName: 'Музикант',
        approverUid: null,
        approverName: null,
        status,
        comment: '',
        taskId: null,
        createdAt: 1,
        decidedAt: null,
        publishedAt: status === 'published' ? Date.parse('2026-12-07T23:30:00Z') : null,
        publishedBy: status === 'published' ? 'Лідер' : null
      })
    await submission('kept', 'published', 'tg:photo-id')
    await submission('bytes', 'published', 'data:image/jpeg;base64,AAAA')
    await submission('waiting', 'approved')
    await submission('picture', 'published', 'tg:picture-id', 'image')

    db.migrate('0017_news.sql')
    const news = d1News(db)
    // 23:30 UTC is the next day in Kyiv
    expect(await news.days(10)).toEqual([{ day: '2026-12-08', count: 2 }])
    expect(await news.get('kept')).toMatchObject({
      title: 'Пост kept',
      post: { image: 'tg:photo-id' },
      authorName: 'Музикант',
      publishedBy: 'Лідер'
    })
    expect(await news.hasImage('tg:photo-id')).toBe(true)
    expect((await news.get('bytes'))!.post).toEqual({ title: 'Пост bytes', items: [] })
  })

  it('knows its pictures; one taken out is gone with its picture', async () => {
    const news = d1News(sqliteD1([...posts, '0017_news.sql']))
    await news.add(item('a', '2026-12-08', 1000, 'tg:photo-id'))
    expect(await news.hasImage('tg:photo-id')).toBe(true)
    expect(await news.hasImage('tg:other')).toBe(false)

    await news.remove('a')
    expect(await news.get('a')).toBeNull()
    expect(await news.hasImage('tg:photo-id')).toBe(false)
  })
})
