import { expect, openBible, test, verse } from './fixtures'

test.describe('reading the Bible', () => {
  test.beforeEach(async ({ page }) => openBible(page))

  // the free translation of P. Kulish and I. Puluj (1905) by default
  test('loads the translation and shows Matthew 1', async ({ page }) => {
    await expect(page.getByRole('heading', { name: 'Євангелия від сьв. Маттея' })).toBeVisible()
    await expect(verse(page, '1.000.000.000')).toHaveText(/Книга родоводу Ісуса Христа/)
  })

  test('a guest sees the free translations only (not those that need a permission)', async ({ page }) => {
    // the translation read now: its short name above the text, the flag of its language
    await expect(page.locator('.translation-picker')).toHaveText('Куліш')
    await page.locator('.translation-picker').click()
    const menu = page.locator('.v-overlay--active .v-list')
    // by the language of the text
    await expect(menu.locator('.v-list-subheader')).toHaveText(['Українська', 'Англійська', 'Російська'])
    await expect(menu.locator('.v-list-item', { hasText: 'Куліша' })).toBeVisible()
    await expect(menu.locator('.v-list-item', { hasText: 'Синодальний переклад' })).toBeVisible()
    await expect(menu.locator('.v-list-item', { hasText: 'Огієнка' })).toHaveCount(0)
  })

  test('changes chapters with the pagination', async ({ page }) => {
    await page.getByRole('button', { name: 'Перейти на сторінку 2', exact: true }).click()
    await expect(verse(page, '1.000.001.000')).toBeVisible()
  })

  test('a chapter chosen among all their numbers (the Psalms have 150)', async ({ page }) => {
    await page.getByRole('button', { name: 'Новий заповіт' }).click()
    await page.locator('.v-switch input').click()
    await page.locator('.book-menu-item', { hasText: 'Псалтир' }).click()
    await page.getByRole('button', { name: 'Вибрати розділ' }).click()
    const numbers = page.locator('.chapters .chapter-number')
    await expect(numbers).toHaveCount(150)
    await numbers.filter({ hasText: /^\s*119\s*$/ }).click()
    await expect(verse(page, '0.018.118.000')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Вибрати розділ' })).toContainText('Розділ 119')
  })

  test('lists books and switches testaments', async ({ page }) => {
    await page.getByRole('button', { name: 'Новий заповіт' }).click()
    await expect(page.locator('.book-menu-item')).toHaveCount(27)

    await page.locator('.v-switch input').click()
    await expect(page.locator('.book-menu-item').first()).toContainText('Перва книга Мойсея')

    await page.locator('.book-menu-item', { hasText: 'Псалтир' }).click()
    await expect(page.getByRole('heading', { name: 'Псалтир' })).toBeVisible()
    await expect(verse(page, '0.018.000.000')).toBeVisible()
  })

  test('keeps the place after reload, from IndexedDB', async ({ page }) => {
    await page.getByRole('button', { name: 'Перейти на сторінку 3', exact: true }).click()
    await expect(verse(page, '1.000.002.000')).toBeVisible()

    const json = page.waitForRequest(/bible-.*\.json/, { timeout: 5_000 }).catch(() => null)
    await page.reload()
    await expect(verse(page, '1.000.002.000')).toBeVisible()
    expect(await json).toBeNull()
  })

  test('switches the interface language', async ({ page }) => {
    await page.getByRole('button', { name: 'мова' }).click()
    await page.locator('.v-list-item', { hasText: 'англійська' }).click()
    // the words of the page in English; the tab of the Bible page holds the translation, not the title
    await expect(page.locator('.chapter-button')).toContainText('Chapter 1')
    await expect(page.locator('.view-title')).toContainText('Куліш')
  })

  test('switches the translation', async ({ page }) => {
    await page.getByRole('button', { name: 'Переклад' }).click()
    await page.locator('.v-list-item', { hasText: 'Біблія короля Якова' }).click()
    await expect(verse(page, '1.000.000.000')).toHaveText(/The book of the generation of Jesus Christ/, {
      timeout: 60_000
    })
  })
})
