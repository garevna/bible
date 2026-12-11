import type { Page, Route } from '@playwright/test'

import {
  dialog,
  expect,
  openBible,
  openService,
  pasteImage,
  signInLocally,
  test,
  withStores
} from './fixtures'

const post = { title: '', items: [{ kind: 'note', text: 'Бог є любов', verses: [] }] }
const submission = (change: Record<string, unknown>) => ({
  id: 's1',
  kind: 'note',
  title: 'Бог є любов',
  post,
  authorUid: 'musician-uid',
  authorName: 'Музикант',
  approverUid: 'e2e-uid',
  approverName: 'E2E',
  status: 'pending',
  comment: '',
  taskId: null,
  createdAt: Date.now(),
  decidedAt: null,
  publishedAt: null,
  publishedBy: null,
  ...change
})

/** a picture of one white pixel */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='

/** The worker (see playwright.config.ts): the posts of the channel the user sees, and what the app sends */
async function fakeWorker(
  page: Page,
  who: { approve?: boolean; publish?: boolean; submissions?: unknown[]; tasks?: unknown[]; storage?: boolean }
) {
  const requests: { method: string; path: string; body: unknown }[] = []
  await page.route('**/worker-test/**', async (route: Route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace('/worker-test', '')
    const body = request.postData() ? request.postDataJSON() : null
    if (request.method() !== 'GET' && path !== '/telegram/preview')
      requests.push({ method: request.method(), path, body })
    if (path === '/me')
      return route.fulfill({
        json: {
          role: 'servant',
          telegram: true,
          canReceive: true,
          phone: '+380501234567',
          rights: { publish: Boolean(who.publish), approvePosts: Boolean(who.approve), manage: [] }
        }
      })
    if (path === '/types') return route.fulfill({ json: { types: [] } })
    if (path === '/messages') return route.fulfill({ json: { messages: [], unread: 0 } })
    if (path === '/posts' && request.method() === 'GET')
      return route.fulfill({
        json: {
          submissions: who.submissions ?? [],
          tasks: who.tasks ?? [],
          storage: who.storage ? { title: 'ХХЦ — файли' } : null,
          approvers: [{ uid: 'pastor-uid', name: 'Пастор Іван' }],
          people: [{ uid: 'musician-uid', name: 'Музикант' }],
          canApprove: Boolean(who.approve),
          canPublish: Boolean(who.publish)
        }
      })
    if (path === '/telegram/preview')
      return route.fulfill({ json: { messages: ['Бог є любов'], caption: null } })
    if (path === '/posts')
      return route.fulfill({
        json: { submission: submission({ ...body, id: 'new', approverUid: body.approverUid }) }
      })
    if (path === '/posts/storage') return route.fulfill({ json: { storage: { title: 'ХХЦ — файли' } } })
    if (path === '/posts/upload') return route.fulfill({ json: { image: 'tg:file-id-00001' } })
    // the archive of the pictures: one kept by the user, one used already
    if (path === '/pictures' && request.method() === 'GET') {
      const query = new URL(request.url()).searchParams
      const all = [
        {
          id: 'tg:archive-id-0001',
          messageId: 5,
          title: 'Різдво',
          uid: 'e2e-uid',
          name: 'E2E',
          createdAt: Date.UTC(2026, 10, 1, 12),
          removable: true
        },
        {
          id: 'tg:archive-id-0002',
          messageId: 6,
          title: 'Пасха',
          uid: 'e2e-uid',
          name: 'E2E',
          createdAt: Date.UTC(2026, 3, 1, 12),
          removable: true
        }
      ]
      const from = Number(query.get('from') ?? 0)
      const words = (query.get('q') ?? '').toLowerCase()
      return route.fulfill({
        json: {
          pictures: all.filter(
            (item) => item.createdAt >= from && (!words || item.title.toLowerCase().includes(words))
          ),
          canImport: Boolean(who.publish)
        }
      })
    }
    if (path === '/pictures/import') return route.fulfill({ json: { added: 3 } })
    if (path.startsWith('/pictures/')) {
      if (path.includes('0002') && !request.url().includes('force=1'))
        return route.fulfill({ status: 409, json: { error: 'in-use', uses: 2 } })
      return route.fulfill({ json: { removed: decodeURIComponent(path.slice(10)), channel: true } })
    }
    if (path.startsWith('/files/'))
      return route.fulfill({ body: Buffer.from(PNG, 'base64'), contentType: 'image/png' })
    if (path.endsWith('/approve'))
      return route.fulfill({ json: { submission: submission({ status: 'approved' }) } })
    if (path.endsWith('/return'))
      return route.fulfill({
        json: { submission: submission({ status: 'returned', comment: body.comment }) }
      })
    if (path.endsWith('/publish'))
      return route.fulfill({
        json: { submission: submission({ status: 'published' }), channel: 'Канал ХХЦ' }
      })
    if (path === '/post-tasks')
      return route.fulfill({
        json: {
          task: {
            id: 't1',
            byUid: 'e2e-uid',
            byName: 'E2E',
            assigneeUid: body.assigneeUid,
            assigneeName: 'Музикант',
            text: body.text,
            approverUid: body.approverUid,
            approverName: null,
            due: body.due,
            status: 'open',
            createdAt: Date.now()
          }
        }
      })
    return route.fulfill({ json: {} })
  })
  return requests
}

async function signIn(page: Page) {
  await openBible(page)
  await signInLocally(page)
  await withStores(page, async (stores) => {
    stores.firebase.authUser = { getIdToken: async () => 'test-token' }
    await stores.worker.loadRole()
  })
}

/** «Служіння» at the bottom, then «Публікації» */
const openPosts = (page: Page) => openService(page, 'Публікації')

test('a servant sends a note for publication; a pastor approves it', async ({ page }) => {
  const requests = await fakeWorker(page, {})
  await signIn(page)
  await withStores(page, async (stores) => {
    await stores.notes.startNewNote({ lineRef: '1.000.000.000' })
    stores.notes.updateCurrentNoteText('Бог є любов')
    await stores.notes.saveCurrentNote()
    await stores.app.setPage('notes')
  })
  const note = page.locator('.notes-list .note', { hasText: 'Бог є любов' })
  await note.getByRole('button', { name: 'Надіслати на публікацію в канал' }).click()
  const send = dialog(page)
  // the only pastor who approves is chosen already
  await expect(send.locator('.v-select', { hasText: 'Хто затверджує' })).toContainText('Пастор Іван')
  await send.getByRole('button', { name: 'Надіслати', exact: true }).click()
  await expect(send).toContainText('Надіслано на затвердження')
  expect(requests.find((request) => request.path === '/posts')).toMatchObject({
    method: 'POST',
    body: {
      kind: 'note',
      approverUid: 'pastor-uid',
      post: { items: [{ kind: 'note', text: 'Бог є любов' }] }
    }
  })
})

test('a pastor approves or returns with a word, and asks a servant to prepare a post', async ({ page }) => {
  const requests = await fakeWorker(page, { approve: true, submissions: [submission({})] })
  await signIn(page)
  await openPosts(page)
  // what waits for the pastor opens first
  await expect(page.getByRole('tab', { name: /На затвердження/ })).toHaveAttribute('aria-selected', 'true')
  const card = page.locator('.post-card', { hasText: 'Бог є любов' })
  await expect(card).toContainText('Автор: Музикант')
  await card.getByRole('button', { name: 'Повернути' }).click()
  await dialog(page).getByRole('textbox', { name: 'Що виправити (автор побачить)' }).fill('Додайте вірш')
  await dialog(page).getByRole('button', { name: 'Повернути' }).click()
  await expect
    .poll(() => requests.find((request) => request.path === '/posts/s1/return'))
    .toMatchObject({ body: { comment: 'Додайте вірш' } })

  await page.getByRole('tab', { name: /Доручення/ }).click()
  // a new task: in its own window, sent by its button
  await page.getByRole('button', { name: 'Нове доручення' }).click()
  const form = dialog(page)
  await form.locator('.v-autocomplete', { hasText: 'Кому' }).click()
  await page.locator('.v-overlay--active .v-list-item', { hasText: 'Музикант' }).click()
  await form.getByRole('textbox', { name: 'Що підготувати' }).fill('Анонс молодіжної зустрічі')
  await form.getByRole('button', { name: 'Надіслати', exact: true }).click()
  // a window says what went to whom
  const sentDialog = dialog(page)
  await expect(sentDialog).toContainText('Доручення надіслано: Музикант')
  await expect(sentDialog).toContainText('«Анонс молодіжної зустрічі»')
  await sentDialog.getByRole('button', { name: 'Добре' }).click()
  await expect
    .poll(() => requests.find((request) => request.path === '/post-tasks'))
    .toMatchObject({
      body: { assigneeUid: 'musician-uid', text: 'Анонс молодіжної зустрічі', approverUid: null }
    })
})

test('the administrator of the channel publishes the approved, not the waiting', async ({ page }) => {
  const requests = await fakeWorker(page, {
    publish: true,
    submissions: [
      submission({ id: 's2', title: 'Чекає', status: 'pending' }),
      submission({ status: 'approved' })
    ]
  })
  await signIn(page)
  await openPosts(page)
  await expect(page.getByRole('tab', { name: /Черга каналу/ })).toHaveAttribute('aria-selected', 'true')
  const waiting = page.locator('.post-card', { hasText: 'Чекає' })
  await expect(waiting).toContainText('Очікує затвердження')
  await expect(waiting.getByRole('button', { name: 'Опублікувати' })).toBeDisabled()
  const ready = page.locator('.post-card', { hasText: 'Затверджено' })
  await ready.getByRole('button', { name: 'Опублікувати' }).click()
  await expect
    .poll(() => requests.find((request) => request.path === '/posts/s1/publish'))
    .toMatchObject({ method: 'POST' })
  // a window says where it went
  await expect(dialog(page)).toContainText('Повідомлення надіслано в канал «Канал ХХЦ»')
})

test('the pictures: the private channel connected, a picture asked, uploaded, chosen for a post', async ({
  page
}) => {
  const requests = await fakeWorker(page, {
    approve: true,
    publish: true,
    tasks: [
      {
        id: 't-picture',
        byUid: 'pastor-uid',
        byName: 'Пастор Іван',
        assigneeUid: 'e2e-uid',
        assigneeName: 'E2E',
        kind: 'post',
        text: 'Картинка до анонсу',
        approverUid: 'pastor-uid',
        approverName: 'Пастор Іван',
        due: null,
        status: 'open',
        createdAt: Date.now()
      }
    ],
    submissions: [
      submission({ status: 'approved' }),
      submission({
        id: 'pic',
        kind: 'image',
        title: 'Обкладинка',
        status: 'approved',
        post: { title: 'Обкладинка', items: [], image: 'tg:file-id-00002' }
      })
    ]
  })
  await signIn(page)
  await openPosts(page)

  // the private channel: connected by its button
  await page.getByRole('tab', { name: /Черга каналу/ }).click()
  await expect(page.getByText('Сховище картинок ще не підключено')).toBeVisible()
  await page.getByRole('button', { name: 'Підключити' }).click()
  await expect(dialog(page)).toContainText('Сховище картинок: ХХЦ — файли')
  await dialog(page).getByRole('button', { name: 'Добре' }).click()

  // an approved picture goes with a post
  const post = page.locator('.post-card', { hasText: 'Бог є любов' })
  await post.getByRole('button', { name: 'Вибрати готову картинку' }).click()
  await dialog(page).locator('.gallery__item', { hasText: 'Обкладинка' }).click()
  await post.getByRole('button', { name: 'Опублікувати' }).click()
  await expect
    .poll(() => requests.find((request) => request.path === '/posts/s1/publish'))
    .toMatchObject({ body: { imageFrom: 'pic' } })
  // the window that says where it went opens after the answer: closed once it is there
  await expect(dialog(page)).toContainText('Повідомлення надіслано в канал «Канал ХХЦ»')
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)

  // a picture asked of the user: uploaded from the device, seen, sent
  await page.getByRole('tab', { name: /Доручення/ }).click()
  // a picture copied in the browser and pasted
  await page.getByRole('button', { name: 'Завантажити картинку' }).click()
  await pasteImage(page, PNG)
  const send = dialog(page)
  await expect(send).toContainText('«Картинка до анонсу»')
  await send.getByRole('button', { name: 'Надіслати', exact: true }).click()
  await expect(dialog(page)).toContainText('Картинку надіслано на затвердження: Пастор Іван')
  expect(requests.find((request) => request.path === '/posts/upload')).toBeTruthy()
  expect(requests.find((request) => request.path === '/posts' && request.method === 'POST')).toMatchObject({
    body: {
      kind: 'image',
      taskId: 't-picture',
      post: { title: 'Картинка до анонсу', image: 'tg:file-id-00001' }
    }
  })
})

test('the archive of the pictures: found by the day and the words, deleted, chosen for a task', async ({
  page
}) => {
  const requests = await fakeWorker(page, {
    publish: true,
    storage: true,
    tasks: [
      {
        id: 't-picture',
        byUid: 'pastor-uid',
        byName: 'Пастор Іван',
        assigneeUid: 'e2e-uid',
        assigneeName: 'E2E',
        kind: 'post',
        text: 'Картинка до анонсу',
        approverUid: null,
        approverName: null,
        due: null,
        status: 'open',
        createdAt: Date.now()
      }
    ]
  })
  await signIn(page)
  await openPosts(page)
  await page.getByRole('tab', { name: 'Архів картинок' }).click()
  const archive = page.locator('.archive')
  await expect(archive.locator('.picture')).toHaveCount(2)

  // by the words, then all again
  await archive.getByRole('textbox', { name: 'Назва або автор' }).fill('пасха')
  await archive.getByRole('button', { name: 'Знайти' }).click()
  await expect(archive.locator('.picture')).toHaveCount(1)
  await archive.getByRole('textbox', { name: 'Назва або автор' }).fill('')
  await archive.getByRole('button', { name: 'Знайти' }).click()
  await expect(archive.locator('.picture')).toHaveCount(2)

  // the pictures kept before the archive: brought in by a publisher
  await archive.getByRole('button', { name: 'Додати картинки, завантажені раніше' }).click()
  await expect(archive).toContainText('Додано до архіву: 3')

  // a picture in use: asked again, then deleted from the channel too
  await archive
    .locator('.picture', { hasText: 'Пасха' })
    .getByRole('button', { name: 'Видалити картинку' })
    .click()
  await page.locator('.v-overlay--active').getByRole('button', { name: 'Видалити' }).last().click()
  await expect(dialog(page)).toContainText('Ця картинка використовується (2')
  await dialog(page).getByRole('button', { name: 'Видалити' }).click()
  await expect
    .poll(() => requests.at(-1))
    .toMatchObject({ method: 'DELETE', path: `/pictures/${encodeURIComponent('tg:archive-id-0002')}` })
  await expect(archive).toContainText('Картинку видалено з архіву і з каналу.')
  await expect(archive.locator('.picture')).toHaveCount(1)

  // a picture of the archive for a task: not uploaded again
  await page.getByRole('tab', { name: 'Доручення' }).click()
  await page.getByRole('button', { name: 'Вибрати з архіву' }).click()
  await dialog(page).locator('.picture', { hasText: 'Різдво' }).click()
  await dialog(page).getByRole('button', { name: 'Надіслати' }).click()
  await expect
    .poll(() => requests.find((request) => request.path === '/posts'))
    .toMatchObject({ body: { kind: 'image', post: { image: 'tg:archive-id-0001' }, taskId: 't-picture' } })
  expect(requests.some((request) => request.path === '/posts/upload')).toBe(false)
})
