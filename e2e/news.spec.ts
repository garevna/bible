import type { Page, Route } from '@playwright/test'

import { dialog, expect, openBible, signInLocally, test, verse, withStores } from './fixtures'

const note = (text: string, verses: { text: string; ref: string; id?: string }[] = []) => ({
  title: '',
  items: [{ kind: 'note', text, verses }]
})

/** The worker (see playwright.config.ts): two days of news; me: what /me tells besides */
async function fakeWorker(page: Page, publish = false, me: Record<string, unknown> = {}) {
  const removed: string[] = []
  await page.route('**/worker-test/**', async (route: Route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace('/worker-test', '')
    if (path === '/types') return route.fulfill({ json: { types: [] } })
    if (path === '/me')
      return route.fulfill({
        json: {
          role: 'reader',
          telegram: true,
          rights: { publish, send: false, sendToPeople: false, sendToRoles: [], manage: [] },
          ...me
        }
      })
    if (path === '/groups')
      return route.fulfill({ json: { groups: [], visibility: 'servants', manage: false } })
    if (path === '/news')
      return route.fulfill({
        json: {
          days: [
            { day: '2026-12-09', count: 2 },
            { day: '2026-12-08', count: 1 }
          ],
          latestAt: Date.parse('2026-12-09T08:00:00Z'),
          unread: null
        }
      })
    if (path === '/news/2026-12-09')
      return route.fulfill({
        json: {
          items: [
            {
              id: 'n1',
              kind: 'note',
              title: '',
              post: note('Молитва о 7:00 у Zoom', [
                { text: 'Книга родоводу Ісуса Христа', ref: 'Мт 1:1', id: 'homenko:1.000.000.000' }
              ]),
              authorName: 'Пастор',
              publishedBy: 'Лідер',
              publishedAt: Date.parse('2026-12-09T05:00:00Z'),
              day: '2026-12-09'
            },
            {
              id: 'n2',
              kind: 'topic',
              title: 'Слово на тиждень',
              post: {
                title: 'Слово на тиждень',
                items: [{ kind: 'verse', text: 'Бог є любов', ref: '1 Ів 4:8' }]
              },
              authorName: 'Музикант',
              publishedBy: 'Лідер',
              publishedAt: Date.parse('2026-12-09T08:00:00Z'),
              day: '2026-12-09'
            }
          ]
        }
      })
    if (path === '/news/2026-12-08')
      return route.fulfill({
        json: {
          items: [
            {
              id: 'n0',
              kind: 'note',
              title: '',
              post: note('Вечірня молитва о 20:00'),
              authorName: 'Пастор',
              publishedBy: 'Лідер',
              publishedAt: Date.parse('2026-12-08T17:00:00Z'),
              day: '2026-12-08'
            }
          ]
        }
      })
    if (request.method() === 'DELETE' && path.startsWith('/news/')) {
      removed.push(path.slice('/news/'.length))
      return route.fulfill({ json: { removed: path.slice('/news/'.length) } })
    }
    return route.fulfill({ status: 404, json: { error: 'not-found' } })
  })
  return removed
}

/** a signed in user whose token the worker takes; the news asked again */
async function signIn(page: Page) {
  await openBible(page)
  await signInLocally(page)
  await withStores(page, async (stores) => {
    stores.firebase.authUser = { getIdToken: async () => 'test-token' }
    await stores.worker.loadRole()
    await stores.news.load(true)
  })
}

const footer = (page: Page) => page.locator('.v-bottom-navigation')

test('the news by days: the new ones counted, read on the last day, a verse opened in the Bible', async ({
  page,
  context
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await fakeWorker(page)
  await signIn(page)

  // the first visit: the news of the last day are new
  await expect(footer(page).getByRole('button', { name: 'Новини' }).locator('.v-badge__badge')).toHaveText(
    '2'
  )

  await footer(page).getByRole('button', { name: 'Новини' }).click()
  const cards = page.locator('.news-card')
  await expect(cards).toHaveCount(2)
  await expect(cards.first()).toContainText('Молитва о 7:00 у Zoom')
  await expect(cards.last().locator('.news-card__title')).toHaveText('Слово на тиждень')
  // a verse is copied with its reference
  await cards.first().getByRole('button', { name: 'Скопіювати вірш із посиланням' }).click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    'Книга родоводу Ісуса Христа (Мт 1:1)'
  )
  await expect(cards.first().getByRole('button', { name: 'Скопійовано' })).toBeVisible()
  // seen: nothing new any more
  await expect(footer(page).locator('.v-badge__badge')).toHaveCount(0)
  // a reader takes nothing out
  await expect(page.getByRole('button', { name: /Прибрати з новин/ })).toHaveCount(0)

  // the day before, by the big button
  await page.getByRole('button', { name: 'Попередній день' }).click()
  await expect(cards).toHaveCount(1)
  await expect(cards).toContainText('Вечірня молитва о 20:00')
  await expect(page.getByRole('button', { name: 'Попередній день' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Наступний день' }).click()
  await expect(cards).toHaveCount(2)

  // the reference of a verse opens it in the Bible
  await cards.first().getByRole('button', { name: '(Мт 1:1)' }).click()
  await expect(verse(page, '1.000.000.000')).toBeVisible()

  // kept on the device: without the network the news are still there
  await page.unroute('**/worker-test/**')
  await page.route('**/worker-test/**', (route) => route.abort())
  await footer(page).getByRole('button', { name: 'Новини' }).click()
  await withStores(page, (stores) => stores.news.load(true))
  await expect(page.getByText('Немає зв’язку')).toBeVisible()
  await expect(cards).toHaveCount(2)
})

test('the ones who publish take a post out of the news', async ({ page }) => {
  const removed = await fakeWorker(page, true)
  await signIn(page)
  await footer(page).getByRole('button', { name: 'Новини' }).click()

  const cards = page.locator('.news-card')
  await expect(cards).toHaveCount(2)
  await cards
    .last()
    .getByRole('button', { name: /Прибрати з новин/ })
    .click()
  // asked again: the same words in the menu
  await page
    .locator('.v-overlay--active .v-card')
    .getByRole('button', { name: /Прибрати з новин/ })
    .click()
  await expect(cards).toHaveCount(1)
  expect(removed).toEqual(['n2'])
})

test('«Моє»: the notes, the keywords and the topics pop up above it, each its own page', async ({ page }) => {
  await openBible(page)
  await signInLocally(page)
  const mine = footer(page).getByRole('button', { name: 'Моє' })
  const dial = page.locator('.footer-dial')

  await mine.click()
  await expect(dial.getByRole('button')).toHaveText(['Нотатки', 'Ключові слова', 'Теми'])
  await dial.getByRole('button', { name: 'Теми' }).click()
  await expect(page.getByRole('button', { name: 'Нова тема' })).toBeVisible()
  // closed by the choice; the page has no tabs of «Моє», the footer keeps «Моє» lit
  await expect(dial.getByRole('button', { name: 'Теми' })).toBeHidden()
  await expect(mine).toHaveClass(/v-btn--active/)

  await mine.click()
  await dial.getByRole('button', { name: 'Нотатки' }).click()
  await expect(page.getByRole('button', { name: 'Нова нотатка' })).toBeVisible()
})

test('«Новини» invite to a home group; the request waits; the user is told once accepted', async ({
  page
}) => {
  const me: Record<string, unknown> = {}
  await fakeWorker(page, false, me)
  await signIn(page)
  // a reader: «Служіння» has the calendar alone (the events open to everyone): it opens at once
  await footer(page).getByRole('button', { name: 'Служіння' }).click()
  await expect(page.locator('.view-title', { hasText: 'Календар служінь' })).toBeVisible()
  await expect(page.locator('.footer-dial')).toHaveCount(0)
  await footer(page).getByRole('button', { name: 'Новини' }).click()
  const card = page.locator('.group-card')
  await expect(card).toContainText('Щотижневі зустрічі вдома')
  await card.getByRole('button', { name: 'Знайти групу' }).click()
  await expect(dialog(page)).toContainText('Моя домашня група')
  await page.keyboard.press('Escape')
  // not now: not for a month
  await card.getByRole('button', { name: 'Не зараз' }).click()
  await expect(card).toHaveCount(0)

  // the request waits for the leader; then it is accepted: the user is told once
  me.groupRequest = { groupId: 'g-1', at: 1 }
  await withStores(page, (stores) => stores.worker.loadRole())
  await expect(card).toContainText('чекає на лідера')
  me.groupRequest = null
  me.homeGroupId = 'g-1'
  await withStores(page, (stores) => stores.worker.loadRole())
  await expect(card).toContainText('Вас прийнято до домашньої групи')
  await card.getByRole('button', { name: 'Не зараз' }).click()
  await expect(card).toHaveCount(0)
})
