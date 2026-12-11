import type { Page, Route } from '@playwright/test'

import { dialog, expect, openBible, openService, signInLocally, test, withStores } from './fixtures'

/** today of the browser: the calendar shows its month */
const local = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
const TODAY = local(new Date())

const event = (id: string, fields: Record<string, unknown>) => ({
  id,
  typeId: null,
  ministry: 'Молитовне',
  title: '',
  description: '',
  location: 'Онлайн',
  day: null,
  weekdays: [0, 1, 2, 3, 4, 5, 6],
  // late: the events of today are gone once they begin, and the tests run at (nearly) any time
  time: '23:57',
  until: null,
  needed: 2,
  slots: [],
  mode: 'invite',
  responsibleUid: 'leader-uid',
  responsibleName: 'Лідер',
  deputyUid: null,
  deputyName: null,
  ...fields
})

const participant = (eventId: string, fields: Record<string, unknown>) => ({
  eventId,
  day: TODAY,
  uid: 'e2e-uid',
  name: 'E2E',
  status: 'invited',
  backupUid: null,
  backupName: null,
  backupStatus: null,
  reason: null,
  role: null,
  ...fields
})

const communion = {
  id: 'communion',
  name: 'Причастя',
  ministry: 'Пасторське',
  roles: 'fixed',
  slots: [
    { name: 'Пастор', count: 1, materials: true, kinds: ['k-sermon', 'k-plan'], hint: 'Нотатки, вірші' },
    { name: 'Учасник', count: 2, materials: false, hint: '' }
  ]
}

/** a service at the center every day (the tests run on any day), late: the day keeps it */
const sunday = {
  id: 'sunday',
  title: 'Недільне богослужіння',
  location: 'Центр',
  day: null,
  weekdays: [0, 1, 2, 3, 4, 5, 6],
  time: '23:59',
  until: null,
  pastorUid: 'e2e-uid',
  pastorName: 'E2E',
  gatherBefore: 60,
  gatherNote: 'спільна молитва'
}

/** a marathon of prayer from 20:00 today, three hours: the pastor of the first hour, two people */
const marathonOf = (day: string) => ({
  id: 'm1',
  title: 'Молитовний марафон',
  day,
  start: '20:00',
  hours: 3,
  helpers: 1,
  note: 'За Україну',
  responsibleUid: 'e2e-uid',
  responsibleName: 'E2E',
  labels: ['20:00–21:00', '21:00–22:00', '22:00–23:00'],
  roles: [{ hour: 0, role: 'pastor', place: 0, uid: 'pastor-uid', name: 'Пастор Іван', declined: false }],
  streams: [],
  counts: [2, 1, 0],
  total: 2,
  mine: [],
  people: [
    { id: 'p1', name: 'Ганна Петрівна', phone: '+380671234567', uid: null, first: 0, last: 1, addedBy: null },
    { id: 'p2', name: 'Іван', phone: '+380931112233', uid: null, first: 0, last: 0, addedBy: 'e2e-uid' }
  ],
  organizes: true
})

/** The worker (see playwright.config.ts): a minister of the prayer ministry, or a planner of the schedule */
async function fakeWorker(
  page: Page,
  planner = false,
  pastor = false,
  withService = false,
  withMarathon = false
) {
  const posted: { path: string; body: unknown }[] = []
  // the materials sent: the calendar has them (without their posts), the window of a kind with them
  const materials: Record<string, unknown>[] = []
  // a pastor: the communion waits for their approval of a material of the pastor of the day
  if (pastor)
    materials.push({
      id: 'm-pending',
      eventId: 'communion',
      day: TODAY,
      role: 'Пастор',
      uid: 'pastor-uid',
      name: 'Пастор Іван',
      kind: 'note',
      resource: 'k-sermon',
      url: null,
      title: 'Хліб і вино',
      status: 'pending',
      reviewNote: null,
      reviewedBy: null,
      createdAt: 0,
      post: { title: '', items: [{ kind: 'note', text: 'Хліб і вино', verses: [] }] }
    })
  await page.route('**/worker-test/**', async (route: Route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace('/worker-test', '')
    if (path === '/me') {
      return route.fulfill({
        json: {
          role: planner ? 'admin' : 'servant',
          telegram: false,
          rights: {
            publish: false,
            send: false,
            sendToPeople: false,
            sendToRoles: [],
            approve: planner,
            invite: planner ? ['*'] : [],
            manage: planner ? ['schedule'] : [],
            approveMaterials: pastor
          },
          ministries: ['Молитовне'],
          canSend: false,
          canReceive: true,
          phone: '+380501234567',
          needsPhone: false,
          serviceBot: planner
        }
      })
    }
    if (path === '/types') return route.fulfill({ json: { types: [] } })
    if (path === '/marathons' && request.method() === 'GET')
      return route.fulfill({ json: { marathons: withMarathon ? [marathonOf(TODAY)] : [] } })
    if (path === '/messages') return route.fulfill({ json: { messages: [], unread: 0 } })
    if (path === '/ministries') {
      return route.fulfill({
        json: { ministries: ['Молитовне', 'Пасторське'], locations: ['Церква', 'Онлайн'] }
      })
    }
    if (path === '/schedule/people') {
      return route.fulfill({
        json: {
          people: [
            { uid: 'e2e-uid', name: 'E2E', ministries: ['Молитовне'], phone: null },
            { uid: 'pastor-uid', name: 'Пастор Іван', ministries: ['Пасторське'], phone: null },
            { uid: 'singer-uid', name: 'Співачка', ministries: ['Пасторське'], phone: null }
          ],
          pastors: pastor ? ['e2e-uid', 'pastor-uid'] : []
        }
      })
    }
    if (path === '/approval-forward' && request.method() === 'GET') {
      return route.fulfill({
        json: { forward: null, pastors: [{ uid: 'pastor-uid', name: 'Пастор Іван' }] }
      })
    }
    if (path === '/youtube') return route.fulfill({ json: { title: 'Слово на неділю', author: 'ХХЦ' } })
    if (path === '/schedule/materials' && request.method() === 'GET') {
      return route.fulfill({ json: { materials } })
    }
    if (path === '/schedule') {
      return route.fulfill({
        json: {
          events: [
            ...(withService
              ? [
                  event('order', {
                    title: 'Порядок',
                    location: 'Центр',
                    serviceId: 'sunday',
                    serviceOffset: 30
                  })
                ]
              : []),
            event('morning', { title: 'Ранкова молитва' }),
            event('evening', { title: 'Вечірня молитва', time: '23:59', mode: 'open' }),
            event('communion', {
              typeId: 'communion',
              ministry: 'Пасторське',
              location: 'Церква',
              time: '23:58',
              needed: 3,
              slots: communion.slots,
              ...(pastor ? { approverUid: 'e2e-uid', approverName: 'E2E', approvers: ['e2e-uid'] } : {}),
              responsibleUid: 'pastor-uid',
              responsibleName: 'Пастор Іван'
            })
          ],
          days: [
            ...(withService ? [{ eventId: 'order', day: TODAY }] : []),
            { eventId: 'morning', day: TODAY },
            { eventId: 'communion', day: TODAY },
            { eventId: 'evening', day: TODAY }
          ],
          participants: [
            participant('morning', {}),
            participant('morning', {
              uid: 'other-uid',
              name: 'Інший',
              status: 'confirmed',
              backupUid: 'e2e-uid',
              backupName: 'E2E',
              backupStatus: 'invited'
            }),
            participant('communion', { uid: 'pastor-uid', name: 'Пастор Іван', status: 'confirmed' }),
            participant('communion', { uid: 'singer-uid', name: 'Співачка', status: 'applied' })
          ],
          materials: materials.map(({ post: _post, ...item }) => item),
          // the Sunday service at the center: its plan, the gathering, and the team of order at it
          ...(withService
            ? {
                services: [sunday],
                serviceDays: [{ serviceId: 'sunday', day: TODAY }],
                plans: [
                  {
                    serviceId: 'sunday',
                    day: '',
                    items: [
                      { time: '23:59', what: 'Прославлення', who: 'Група прославлення' },
                      { time: '', what: 'Проповідь', who: 'Пастор Іван' }
                    ],
                    updatedBy: 'Пастор Іван'
                  }
                ]
              }
            : {}),
          addresses: { Церква: { address: 'Харків, вул. Сумська, 1', lat: 49.99, lng: 36.23 } },
          types: [communion],
          materialKinds: [
            { id: 'k-plan', name: 'План служіння', group: 'team' },
            { id: 'k-sermon', name: 'Конспект проповіді', group: 'team' }
          ],
          calendar: { redDays: 2, orangeDays: 5, filters: ['type', 'ministry', 'event', 'person', 'mine'] },
          today: TODAY
        }
      })
    }
    posted.push({ path, body: request.postDataJSON() })
    if (path === '/schedule/materials' && request.method() === 'POST') {
      const body = request.postDataJSON()
      const title = body.post?.title || body.post?.items?.[0]?.text?.slice(0, 80) || body.title || ''
      materials.push({
        id: `m${materials.length + 1}`,
        uid: 'e2e-uid',
        name: 'E2E',
        url: null,
        ...body,
        title
      })
    }
    if (path.startsWith('/schedule/materials/') && request.method() === 'PUT') {
      const material = materials.find((item) => path.endsWith(`/${item.id}`))!
      const body = request.postDataJSON()
      Object.assign(material, { post: body.post, title: body.post.title || body.post.items[0]?.text || '' })
    }
    if (path === '/schedule/events') {
      return route.fulfill({
        json: { event: event('new', { day: TODAY, ministry: 'Пасторське', typeId: 'communion' }) }
      })
    }
    if (path === '/schedule/services') return route.fulfill({ json: { service: sunday } })
    if (path === '/schedule/invitations') return route.fulfill({ json: { invited: 1 } })
    if (path === '/schedule/announce') return route.fulfill({ json: { announced: 1 } })
    return route.fulfill({ json: { ok: true } })
  })
  return posted
}

async function signIn(page: Page) {
  await openBible(page)
  await signInLocally(page)
  await withStores(page, async (stores) => {
    stores.firebase.authUser = { getIdToken: async () => 'test-token' }
    await stores.worker.loadRole()
  })
}

const card = (page: Page, name: string) => page.locator('.occurrence', { hasText: name })

test('a minister lands on the calendar: the day is red until settled; answers and applications', async ({
  page
}) => {
  // after the init script of the fixtures
  await page.addInitScript(() => sessionStorage.removeItem('bible:calendar-landed'))
  const posted = await fakeWorker(page)
  await signIn(page)

  await expect(page.locator('.view-title', { hasText: 'Календар служінь' })).toBeVisible()
  // nothing is settled today: red; today is chosen and its events are below
  const today = page.locator(`.cell[data-day="${TODAY}"]`)
  await expect(today).toHaveClass(/cell--red/)
  await expect(today).toHaveClass(/cell--selected/)
  await expect(page.locator('.day-title')).toContainText('Сьогодні')

  const morning = card(page, 'Ранкова молитва')
  await expect(morning).toHaveClass(/occurrence--mine/)
  await expect(morning).toContainText('Не вистачає людей')
  await morning.getByRole('button', { name: 'Підтвердити', exact: true }).click()
  await expect
    .poll(() => posted.at(-1))
    .toEqual({
      path: '/schedule/answer',
      body: { eventId: 'morning', day: TODAY, uid: 'e2e-uid', as: 'main', answer: 'confirm' }
    })

  // the backup: "I can't", with the usual words
  await morning.locator('button', { hasText: 'Не можу' }).last().click()
  const decline = dialog(page)
  await expect(decline.getByLabel('Причина')).toHaveValue(
    'На жаль, я не маю можливості взяти участь у цьому служінні.'
  )
  await decline.getByLabel('Причина').fill('Хворію')
  await decline.getByRole('button', { name: 'Не можу' }).click()
  await expect
    .poll(() => posted.at(-1))
    .toEqual({
      path: '/schedule/answer',
      body: {
        eventId: 'morning',
        day: TODAY,
        uid: 'other-uid',
        as: 'backup',
        answer: 'decline',
        reason: 'Хворію'
      }
    })

  // the evening prayer is open to the prayer ministry
  await card(page, 'Вечірня молитва').getByRole('button', { name: 'Подати заявку' }).click()
  await expect
    .poll(() => posted.at(-1))
    .toEqual({
      path: '/schedule/apply',
      body: { eventId: 'evening', day: TODAY }
    })

  // a place with an address: the map opens in a tab of its own
  const map = card(page, 'Причастя').getByLabel('Відкрити на карті: Харків, вул. Сумська, 1')
  await expect(map).toHaveAttribute('target', '_blank')
  await expect(map).toHaveAttribute(
    'href',
    // at the point chosen on the map
    'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent('49.99,36.23')
  )
  await expect(card(page, 'Ранкова молитва').locator('.map-link')).toHaveCount(0)

  // the communion is not the user's: nothing to approve; the filters narrow the day
  await card(page, 'Причастя').getByRole('button', { name: 'Учасники' }).click()
  await expect(card(page, 'Причастя').getByRole('button', { name: 'Затвердити обраного' })).toBeDisabled()
  await page.getByLabel('Лише мої').check()
  await expect(card(page, 'Причастя')).toHaveCount(0)
  await expect(page.locator(`.cell[data-day="${TODAY}"] .count`)).toHaveText('1')
})

test('a planner approves, gives roles, adds materials, and invites after creating an event', async ({
  page
}) => {
  const posted = await fakeWorker(page, true)
  await signIn(page)
  await withStores(page, async (stores) => {
    await stores.notes.startNewNote({ lineRef: '1.000.000.000' })
    stores.notes.updateCurrentNoteText('Хліб і вино')
    await stores.notes.saveCurrentNote()
  })
  await openService(page, 'Календар служінь')

  // the applications on the left: the chosen one goes right by the arrow
  const communionCard = card(page, 'Причастя')
  await communionCard.getByRole('button', { name: 'Учасники' }).click()
  const arrow = communionCard.getByRole('button', { name: 'Затвердити обраного' })
  await expect(arrow).toBeDisabled()
  await communionCard.locator('.v-list-item', { hasText: 'Співачка' }).click()
  await arrow.click()
  await expect
    .poll(() => posted.at(-1))
    .toEqual({
      path: '/schedule/approve',
      body: { eventId: 'communion', day: TODAY, uid: 'singer-uid' }
    })

  // the roles: the pastor has none yet
  await communionCard.getByRole('button', { name: 'Ролі учасників' }).click()
  await communionCard.locator('[data-role-of="pastor-uid"]').click()
  await page.locator('.v-overlay--active .v-list-item', { hasText: 'Пастор' }).first().click()
  await expect
    .poll(() => posted.at(-1))
    .toEqual({
      path: '/schedule/role',
      body: { eventId: 'communion', day: TODAY, uid: 'pastor-uid', role: 'Пастор' }
    })

  // the materials of the pastor: the role and its person, then its kinds, each ready or not
  await communionCard.getByRole('button', { name: 'Методичні матеріали' }).click()
  const materials = communionCard.locator('.materials-panel')
  await expect(materials.locator('.role-head')).toContainText('Пастор:')
  // no list of the kinds in a line, no buttons and no field of kinds
  await expect(materials).not.toContainText('Нотатки, вірші')
  await expect(materials.getByRole('button', { name: 'Додати нотатку' })).toHaveCount(0)
  await expect(materials.locator('.v-select')).toHaveCount(0)
  const sermon = materials.locator('.v-list-item', { hasText: 'Конспект проповіді' })
  const plan = materials.locator('.v-list-item', { hasText: 'План служіння' })
  await expect(sermon).toContainText('Матеріалів ще немає')
  await expect(sermon.getByRole('checkbox')).not.toBeChecked()

  // a kind opens its window: a new note written right there
  await sermon.click()
  const window = dialog(page)
  await expect(window).toContainText('Конспект проповіді · Пастор')
  await window.getByLabel('Нова нотатка').fill('Хліб і вино — тіло і кров')
  await window.getByRole('button', { name: 'Зберегти нотатку' }).click()
  await expect
    .poll(() => posted.at(-1))
    .toMatchObject({
      path: '/schedule/materials',
      body: {
        eventId: 'communion',
        day: TODAY,
        role: 'Пастор',
        kind: 'note',
        resource: 'k-sermon',
        post: { title: '', items: [{ kind: 'note', text: 'Хліб і вино — тіло і кров' }] }
      }
    })
  // there now, and changed in place
  await expect(window.locator('.material')).toContainText('Хліб і вино — тіло і кров')
  await window.getByRole('button', { name: 'Редагувати' }).click()
  await window.locator('.material textarea').first().fill('Хліб і вино: Лука 22')
  await window.getByRole('button', { name: 'Зберегти зміни' }).click()
  await expect
    .poll(() => posted.at(-1))
    .toMatchObject({
      path: '/schedule/materials/m1',
      body: { post: { title: '', items: [{ kind: 'note', text: 'Хліб і вино: Лука 22' }] } }
    })
  // one of my notes: chosen in its own window
  await window.getByRole('button', { name: 'Вибрати з моїх нотаток' }).click()
  await dialog(page).locator('.v-list-item', { hasText: 'Хліб і вино' }).click()
  await expect.poll(() => posted.length).toBeGreaterThan(0)
  await expect
    .poll(() => posted.at(-1)?.body)
    .toMatchObject({ kind: 'note', resource: 'k-sermon', post: { items: [{ text: 'Хліб і вино' }] } })

  // a video of YouTube: its title comes by itself
  await window.getByRole('tab', { name: 'Відео YouTube' }).click()
  await window.getByRole('button', { name: 'Вставити посилання' }).click()
  const video = dialog(page)
  await video.getByRole('textbox', { name: 'Посилання на відео YouTube' }).fill('https://vimeo.com/1234567')
  await expect(video).toContainText('Це не посилання на відео YouTube')
  await video
    .getByRole('textbox', { name: 'Посилання на відео YouTube' })
    .fill('https://www.youtube.com/watch?v=SBwe2oTBqB4')
  await expect(video.getByRole('textbox', { name: 'Назва' })).toHaveValue('Слово на неділю')
  await video.getByRole('button', { name: 'Зберегти' }).click()
  await expect
    .poll(() => posted.at(-1)?.body)
    .toMatchObject({
      role: 'Пастор',
      kind: 'video',
      url: 'https://www.youtube.com/watch?v=SBwe2oTBqB4',
      title: 'Слово на неділю',
      resource: 'k-sermon'
    })
  await window.getByRole('button', { name: 'Готово' }).click()

  // the kind with materials is ready by itself; another one is ticked by hand
  await expect(sermon.getByRole('checkbox')).toBeChecked()
  await expect(sermon).toContainText('і ще 2')
  await plan.getByRole('checkbox').click()
  await expect
    .poll(() => posted.at(-1))
    .toEqual({
      path: '/schedule/marks',
      body: { eventId: 'communion', day: TODAY, role: 'Пастор', resource: 'k-plan', done: true }
    })

  // the evening prayer is open: a call for applications in the service channel
  const evening = card(page, 'Вечірня молитва')
  await evening.locator('[aria-label="Оголосити набір у службовому каналі"]').click()
  await expect
    .poll(() => posted.at(-1))
    .toEqual({
      path: '/schedule/announce',
      body: { eventId: 'evening', days: [TODAY] }
    })
  await expect(evening).toContainText('Набір оголошено в службовому каналі')

  // a guest pastor, written by name
  await communionCard.getByRole('button', { name: 'Учасники' }).click()
  await communionCard
    .getByRole('textbox', { name: 'Гість (без застосунку): ім’я, звідки' })
    .fill('Пастор Іван, Київ')
  await communionCard.locator('.mdi-plus-thick').click()
  await expect
    .poll(() => posted.at(-1))
    .toEqual({
      path: '/schedule/guest',
      body: { eventId: 'communion', day: TODAY, name: 'Пастор Іван, Київ' }
    })

  // this day only: another place and a word for the people
  await evening.locator('[aria-label="Змінити цей день"]').click()
  const day = dialog(page)
  await day.locator('.v-combobox input').fill('Церква')
  await day.getByLabel('Слово для учасників (необов’язково)').fill('Цього разу офлайн')
  await day.getByRole('button', { name: 'Зберегти' }).click()
  await expect
    .poll(() => posted.at(-1))
    .toEqual({
      path: '/schedule/days',
      body: {
        eventId: 'evening',
        day: TODAY,
        time: null,
        location: 'Церква',
        needed: null,
        cancelled: false,
        note: 'Цього разу офлайн',
        slots: null
      }
    })

  // a feast: the roles of this day only, the ones of the event to begin with
  await communionCard.locator('[aria-label="Змінити цей день"]').click()
  const feast = dialog(page)
  await expect(feast.getByRole('spinbutton', { name: 'Скільки людей потрібно' })).toBeVisible()
  await feast.getByLabel('Інші ролі цього дня').check()
  // the people of the day are the places of the roles
  await expect(feast.getByRole('spinbutton', { name: 'Скільки людей потрібно' })).toHaveCount(0)
  await expect(feast.getByLabel('Роль', { exact: true }).first()).toHaveValue('Пастор')
  await feast.getByRole('button', { name: 'Додати роль' }).click()
  await feast.getByLabel('Роль', { exact: true }).last().fill('Гість')
  await feast.getByLabel('Людей').last().fill('3')
  await feast.getByRole('button', { name: 'Зберегти' }).click()
  await expect
    .poll(() => posted.at(-1))
    .toMatchObject({
      path: '/schedule/days',
      body: {
        eventId: 'communion',
        day: TODAY,
        needed: null,
        slots: [
          { name: 'Пастор', count: 1, materials: true },
          { name: 'Учасник', count: 2, materials: false },
          { name: 'Гість', count: 3, materials: false, kinds: [], hint: '' }
        ]
      }
    })

  // a new event of a type: then its invitations
  await page.getByRole('button', { name: 'Додати подію' }).click()
  const form = dialog(page)
  await form.locator('.v-select', { hasText: 'Тип події' }).click()
  await page.locator('.v-overlay--active .v-list-item', { hasText: 'Причастя' }).click()
  await form.getByLabel('Час', { exact: true }).fill('11:00')
  await form.getByRole('button', { name: 'Зберегти' }).click()
  await expect
    .poll(() => posted.find((item) => item.path === '/schedule/events')?.body)
    .toMatchObject({ typeId: 'communion', ministry: 'Пасторське', day: TODAY, time: '11:00' })

  const invitations = dialog(page)
  await expect(invitations).toContainText('Розсилка запрошень')
  await invitations.getByRole('button', { name: 'Усі учасники служіння' }).click()
  await invitations.getByRole('button', { name: 'Надіслати запрошення' }).click()
  await expect
    .poll(() => posted.at(-1))
    .toEqual({
      path: '/schedule/invitations',
      body: { eventId: 'new', days: [TODAY], uids: ['pastor-uid', 'singer-uid'] }
    })
  await expect(page.getByText('Запрошень надіслано: 1')).toBeVisible()
})

test('a pastor approves the materials of a service, or returns them; away, forwards the approval', async ({
  page
}) => {
  const posted = await fakeWorker(page, true, true)
  await signIn(page)
  await openService(page, 'Календар служінь')

  // what waits for the pastor: above the calendar
  const pending = page.locator('.pending')
  await expect(pending).toContainText('Чекають вашого затвердження: 1')
  await pending.locator('.v-list-item', { hasText: 'Хліб і вино' }).click()
  const window = dialog(page)
  await expect(window.locator('.material')).toContainText('на затвердженні')
  // returned with a word of what to change
  await window.getByRole('button', { name: 'Повернути на доопрацювання' }).click()
  const back = window.getByRole('button', { name: 'Повернути автору' })
  await expect(back).toBeDisabled()
  await window.getByLabel('Що виправити').fill('Додайте вірші')
  await back.click()
  await expect
    .poll(() => posted.at(-1))
    .toEqual({
      path: '/schedule/materials/m-pending/review',
      body: { approve: false, note: 'Додайте вірші' }
    })
  await window.getByRole('button', { name: 'Затвердити' }).click()
  await expect
    .poll(() => posted.at(-1))
    .toEqual({ path: '/schedule/materials/m-pending/review', body: { approve: true, note: '' } })
  await window.getByRole('button', { name: 'Готово' }).click()

  // the kinds of a service a pastor approves are not ticked by hand
  const communionCard = card(page, 'Причастя')
  await communionCard.getByRole('button', { name: 'Методичні матеріали' }).click()
  await expect(
    communionCard.locator('.v-list-item', { hasText: 'План служіння' }).getByRole('checkbox')
  ).toBeDisabled()

  // a new event: its materials approved by a pastor, the user first
  await page.getByRole('button', { name: 'Додати подію' }).click()
  const form = dialog(page)
  await form.locator('.v-select', { hasText: 'Тип події' }).click()
  await page.locator('.v-overlay--active .v-list-item', { hasText: 'Причастя' }).click()
  await form.getByLabel('Час', { exact: true }).fill('11:00')
  await form.getByLabel('Матеріали потребують затвердження пастором').check()
  await expect(form.locator('.v-select', { hasText: 'Хто затверджує' })).toContainText('E2E')
  await form.getByRole('button', { name: 'Зберегти' }).click()
  await expect
    .poll(() => posted.find((item) => item.path === '/schedule/events')?.body)
    .toMatchObject({ typeId: 'communion', approverUid: 'e2e-uid' })
  await dialog(page).getByRole('button', { name: 'Пізніше' }).click()

  // away: another pastor approves meanwhile; a window says to whom it goes
  await page.getByRole('button', { name: 'E2E', exact: true }).click()
  await page.locator('.v-overlay--active .v-list-item', { hasText: 'Переадресація затверджень' }).click()
  const forward = dialog(page)
  await forward.getByLabel('Переадресувати затвердження').check()
  const save = forward.getByRole('button', { name: 'Зберегти' })
  await expect(save).toBeDisabled()
  await forward.locator('.transfer .v-list-item', { hasText: 'Пастор Іван' }).click()
  await forward.getByRole('button', { name: 'Додати вибране' }).click()
  await save.click()
  await expect
    .poll(() => posted.at(-1))
    .toEqual({ path: '/approval-forward', body: { toUids: ['pastor-uid'], until: null } })
  await expect(dialog(page)).toContainText('Матеріали на затвердження надходитимуть: Пастор Іван')
})

test('a service of the church: its plan, the gathering, the teams at it; the pastor plans it', async ({
  page
}) => {
  const posted = await fakeWorker(page, true, true, true)
  await signIn(page)
  await openService(page, 'Календар служінь')

  // the service: when all gather, the plan, and the team of order inside it
  const service = page.locator('.service', { hasText: 'Недільне богослужіння' })
  await expect(service).toContainText('Збір служителів о 22:59 — спільна молитва')
  await expect(service.locator('.plan__line')).toHaveCount(2)
  await expect(service.locator('.plan__line').first()).toContainText('Прославлення')
  await expect(service.locator('.occurrence', { hasText: 'Порядок' })).toBeVisible()

  // the pastor changes the plan of this day only (a feast)
  await service.getByRole('button', { name: 'Змінити план' }).click()
  const plan = dialog(page)
  await plan.getByRole('button', { name: 'План на цю дату' }).click()
  await plan.getByRole('button', { name: 'Додати пункт' }).click()
  await plan.getByLabel('Що відбувається').last().fill('Причастя')
  await plan.getByRole('button', { name: 'Зберегти' }).click()
  await expect
    .poll(() => posted.at(-1))
    .toEqual({
      path: '/schedule/plans',
      body: {
        serviceId: 'sunday',
        day: TODAY,
        items: [
          { time: '23:59', what: 'Прославлення', who: 'Група прославлення' },
          { time: '', what: 'Проповідь', who: 'Пастор Іван' },
          { time: '', what: 'Причастя', who: '' }
        ]
      }
    })

  // a team of a ministry at it: no days and no place of its own, half an hour earlier
  await service.getByRole('button', { name: 'Команда служіння' }).click()
  const team = dialog(page)
  await expect(team.locator('.v-select', { hasText: 'Недільне богослужіння' })).toBeVisible()
  await expect(team.getByRole('button', { name: 'Повторюється' })).toHaveCount(0)
  // the selects: the service, the type, the ministry
  await team.locator('.v-select').nth(2).click()
  await page.locator('.v-overlay--active .v-list-item', { hasText: 'Пасторське' }).click()
  await team.locator('.v-select', { hasText: 'Початок команди' }).click()
  await page.locator('.v-overlay--active .v-list-item', { hasText: '23:29' }).click()
  await team.getByRole('button', { name: 'Зберегти' }).click()
  await expect
    .poll(() => posted.find((item) => item.path === '/schedule/events'))
    .toMatchObject({
      body: { serviceId: 'sunday', serviceOffset: 30, ministry: 'Пасторське', day: null, location: 'Центр' }
    })
})

test('a pastor adds a service: its place, days, pastor and the gathering of all who serve', async ({
  page
}) => {
  const posted = await fakeWorker(page, true, true)
  await signIn(page)
  await openService(page, 'Календар служінь')
  await page.getByRole('button', { name: 'Додати богослужіння' }).click()
  const window = dialog(page)
  await window.getByLabel('Назва, напр. «Недільне богослужіння»').fill('Суботнє богослужіння')
  await window.locator('.v-select', { hasText: 'Без спільного збору' }).click()
  await page.locator('.v-overlay--active .v-list-item', { hasText: 'за 1 год до початку' }).click()
  await window.getByLabel('Навіщо збір, напр. «спільна молитва й настанови»').fill('молитва')
  await expect(window).toContainText('нагадування надійде напередодні ввечері')
  await window.getByRole('button', { name: 'Зберегти' }).click()
  await expect
    .poll(() => posted.find((item) => item.path === '/schedule/services'))
    .toMatchObject({
      body: {
        title: 'Суботнє богослужіння',
        day: null,
        weekdays: [new Date().getDay()],
        time: '10:00',
        pastorUid: 'e2e-uid',
        gatherBefore: 60,
        gatherNote: 'молитва'
      }
    })
})

test('a marathon of prayer: the roles of its hours, the people with their phones, the stream', async ({
  page,
  context
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const posted = await fakeWorker(page, true, true, false, true)
  await signIn(page)
  await openService(page, 'Календар служінь')

  const marathon = page.locator('.marathon', { hasText: 'Молитовний марафон' })
  await expect(marathon).toContainText('Ролі: 1 з 9 · Записалися: 2')
  // the organizer sends the link of the open form around
  await marathon.getByRole('button', { name: 'Скопіювати посилання' }).click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('?marathon=m1')

  // the user signs up for two hours
  await marathon.locator('.v-select', { hasText: 'До' }).click()
  await page.locator('.v-overlay--active .v-list-item', { hasText: '21:00–22:00' }).click()
  await marathon.getByRole('button', { name: 'Записатися на молитву' }).click()
  await expect
    .poll(() => posted.at(-1))
    .toEqual({ path: '/marathons/m1/people', body: { first: 0, last: 1, self: true } })

  // the hours: the helper of the first one given
  await marathon.getByRole('button', { name: 'Години марафону' }).click()
  const first = marathon.locator('.hour[data-hour="0"]')
  await expect(first.locator('[data-role="pastor"]')).toContainText('Пастор Іван')
  await first.locator('[data-role="helper"]').click()
  await dialog(page).locator('.v-autocomplete').click()
  await page.locator('.v-overlay--active .v-list-item', { hasText: 'Співачка' }).click()
  await dialog(page).getByRole('button', { name: 'Зберегти' }).click()
  await expect
    .poll(() => posted.at(-1))
    .toEqual({
      path: '/marathons/m1/roles',
      body: { hour: 0, role: 'helper', place: 0, uid: 'singer-uid' }
    })

  // the people of the hour with their phones, for the Viber group; somebody who called
  await first.getByRole('button', { name: '2' }).click()
  await expect(first.locator('.hour__people')).toContainText('1. Ганна Петрівна')
  await first.getByRole('button', { name: 'Скопіювати телефони' }).click()
  // (Windows puts \r\n between the lines)
  expect((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r/g, '')).toBe(
    '+380671234567\n+380931112233'
  )
  await first.getByLabel('Прізвище, ім’я, по батькові').fill('Марія')
  await first.getByLabel('Телефон').fill('0501234567')
  await first.getByRole('button', { name: 'Записати людину (дзвінок)' }).click()
  await expect
    .poll(() => posted.at(-1))
    .toEqual({
      path: '/marathons/m1/people',
      body: { name: 'Марія', phone: '0501234567', first: 0, last: 0, self: false }
    })

  // the stream: its link goes to the channel
  await first.getByLabel('Посилання на ефір (YouTube)').fill('https://youtu.be/live1')
  await first.getByRole('button', { name: 'Опублікувати в каналі' }).click()
  await expect
    .poll(() => posted.at(-1))
    .toEqual({ path: '/marathons/m1/stream', body: { hour: 0, url: 'https://youtu.be/live1' } })
})

test('the open form of a marathon: anyone signs up, without signing in', async ({ page }) => {
  const sent: unknown[] = []
  await page.route('**/worker-test/public/marathons/m1**', async (route: Route) => {
    if (route.request().method() === 'POST') {
      sent.push(route.request().postDataJSON())
      return route.fulfill({ json: { ok: true } })
    }
    const { id, title, day, start, hours, note, labels } = marathonOf(TODAY)
    return route.fulfill({ json: { marathon: { id, title, day, start, hours, note, labels } } })
  })
  await page.goto('./?marathon=m1')
  const form = dialog(page)
  await expect(form).toContainText('Запис на молитовний марафон')
  await expect(form).toContainText('За Україну')
  await form.getByLabel('Прізвище, ім’я, по батькові').fill('Ганна Петрівна')
  await form.getByLabel('Телефон').fill('067 123 45 67')
  await form.locator('.v-select').first().click()
  await page.locator('.v-overlay--active .v-list-item', { hasText: '21:00–22:00' }).click()
  await form.locator('.v-select').last().click()
  await page.locator('.v-overlay--active .v-list-item', { hasText: '22:00–23:00' }).click()
  await form.getByRole('button', { name: 'Записатися' }).click()
  await expect(form).toContainText('Дякуємо! Вас записано.')
  expect(sent).toEqual([{ name: 'Ганна Петрівна', phone: '067 123 45 67', first: 1, last: 2, website: '' }])
  // closed: the address is the app's again
  await form.getByRole('button', { name: 'Закрити' }).last().click()
  await expect(page).not.toHaveURL(/marathon=/)
})
