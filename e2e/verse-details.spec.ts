import { dialog, expect, openBible, openMine, readRecord, signInLocally, test, verse } from './fixtures'

const verseId = '1.000.000.001'

test.describe('signed in: verse details, notes and keywords', () => {
  test.beforeEach(async ({ page }) => {
    await openBible(page)
    await signInLocally(page)
  })

  test('links a new keyword, topic and note to a verse', async ({ page }) => {
    await verse(page, verseId).click()
    const details = dialog(page)
    await expect(details.locator('.field-set')).toBeVisible()

    // keyword: created right in the picker
    await details.getByRole('button', { name: 'Додати ключове слово до списку' }).click()
    const picker = dialog(page)
    await picker.locator('input').fill('родовід')
    await picker.locator('input').press('Enter')
    await picker.getByRole('button', { name: 'Додати', exact: true }).click()
    await expect(details.locator('.field-set')).toContainText('#родовід')

    // topic
    await details.getByRole('tab', { name: 'Теми' }).click()
    await details.getByRole('button', { name: 'Додати тему' }).click()
    await dialog(page).locator('input').fill('Родовід Ісуса')
    await dialog(page).locator('input').press('Enter')
    await dialog(page).getByRole('button', { name: 'Додати', exact: true }).click()
    await expect(details.locator('.v-window-item--active')).toContainText('Родовід Ісуса')

    // note
    await details.getByRole('tab', { name: 'Нотатки' }).click()
    await details.getByRole('button', { name: 'Написати замітку до вірша' }).last().click()
    await dialog(page).getByRole('textbox').first().fill('Тестова нотатка')
    await dialog(page).getByRole('button', { name: 'Зберегти' }).click()
    await expect(details.locator('.v-window-item--active')).toContainText('Тестова нотатка')

    const keyword = await readRecord(page, 'keywords', 'родовід')
    expect(keyword.refs).toEqual([verseId])
  })

  test('highlights selected text and keeps it', async ({ page }) => {
    await page.locator('.highlighter-bar .v-btn').nth(1).click()
    await page.evaluate((id) => {
      const text = document.getElementById(id)!.firstChild!
      const range = document.createRange()
      range.setStart(text, 0)
      range.setEnd(text, 6)
      document.getSelection()!.removeAllRanges()
      document.getSelection()!.addRange(range)
      document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'mouse' }))
    }, verseId)

    const painted = verse(page, verseId).locator('span[style*="background"]')
    await expect(painted).toHaveText('Авраам')

    const record = await readRecord(page, 'highlights', verseId)
    expect(record.colored).toEqual([{ start: 0, end: 5, color: '#ff07' }])
  })

  test('on a phone the selection is painted once it stops changing (no mouse events)', async ({ page }) => {
    await page.locator('.highlighter-bar .v-btn').nth(2).click()
    // a long press and the handles: the selection changes, no mouseup or touchend follows;
    // a phone may send a mousedown of its own, and no mouseup
    await page.evaluate((id) => {
      document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }))
      document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      const text = document.getElementById(id)!.firstChild!
      const range = document.createRange()
      range.setStart(text, 0)
      range.setEnd(text, 3)
      document.getSelection()!.removeAllRanges()
      document.getSelection()!.addRange(range)
      range.setEnd(text, 6)
    }, verseId)

    await expect(verse(page, verseId).locator('span[style*="background"]')).toHaveText('Авраам')
  })

  test('shows notes on the Notes page and opens their verses', async ({ page }) => {
    await page
      .locator('.line-actions')
      .nth(1)
      .getByRole('button', { name: 'Написати замітку до вірша' })
      .click()
    await dialog(page).getByRole('textbox').first().fill('Нотатка зі сторінки')
    await dialog(page).getByRole('button', { name: 'Зберегти' }).click()

    await openMine(page, 'Нотатки')
    const note = page.locator('.note', { hasText: 'Нотатка зі сторінки' })
    await expect(note).toBeVisible()

    await note.locator('.mdi-chevron-down').click()
    await note.locator('.link-to-verse').click()
    await expect(verse(page, verseId)).toHaveClass(/line-text--emph/)
  })

  test('lists keywords with their verses', async ({ page }) => {
    await page
      .locator('.line-actions')
      .nth(1)
      .getByRole('button', { name: 'Вказати ключові слова для пошуку' })
      .click()
    await dialog(page).locator('input').fill('покоління')
    await dialog(page).locator('input').press('Enter')
    await dialog(page).getByRole('button', { name: 'Додати', exact: true }).click()

    await openMine(page, 'Ключові слова')
    await expect(page.locator('.keyword-row', { hasText: 'покоління' })).toContainText('1')
    await page.locator('.keyword-row', { hasText: 'покоління' }).click()
    await expect(page.locator('.keyword .link-to-verse')).toHaveText('(Куліш, Євангелия від сьв. Маттея 1:2)')
    // the arrow: back to the list
    await page.getByRole('button', { name: 'До списку' }).click()
    await expect(page.locator('.keyword-row', { hasText: 'покоління' })).toBeVisible()

    // the search: all the verses of a keyword at once, no words typed
    await page.locator('.v-bottom-navigation').getByRole('button', { name: 'Пошук' }).click()
    await page.getByRole('combobox', { name: 'Або за ключовим словом' }).click()
    await page.locator('.v-overlay--active .v-list-item', { hasText: 'покоління (1)' }).click()
    await expect(page.locator('.found-count')).toHaveText('1')
    await expect(page.locator('.keyword-verse .link-to-verse')).toHaveText(
      '(Куліш, Євангелия від сьв. Маттея 1:2)'
    )
  })
})
