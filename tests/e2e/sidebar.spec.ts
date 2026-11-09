import { expect, test } from '@playwright/test'
import { login, openChat, resetMock } from './helpers'

test.beforeEach(async ({ request }) => {
  await resetMock(request)
  await request.post('/__mock/seed?messages=4&title=Alpha%20chat')
  await request.post('/__mock/seed?messages=4&title=Beta%20chat')
})

test.describe('wide screen', () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 })

  test('the chat list sits beside the chat, switches chats, and can be hidden', async ({ page }) => {
    await login(page)
    await openChat(page, 'Alpha chat')
    const side = page.getByTestId('sidebar')
    await expect(side).toBeVisible()
    await expect(side.locator('[aria-current=page]')).toContainText('Alpha chat')
    await expect(page.getByTestId('msg-user').first()).toBeVisible()

    await side.getByTestId('side-row').filter({ hasText: 'Beta chat' }).click()
    await expect(page.locator('.topbar .title')).toHaveText('Beta chat')
    await expect(side.locator('[aria-current=page]')).toContainText('Beta chat')

    // Hide it; the choice is remembered across reloads.
    await page.getByTestId('side-hide').click()
    await expect(side).toHaveCount(0)
    await page.reload()
    await expect(page.locator('.topbar .title')).toHaveText('Beta chat')
    await expect(page.getByTestId('sidebar')).toHaveCount(0)

    await page.getByTestId('side-show').click()
    await expect(page.getByTestId('sidebar')).toBeVisible()

    // Keyboard shortcut toggles it too.
    await page.keyboard.press('Control+b')
    await expect(page.getByTestId('sidebar')).toHaveCount(0)
  })
})

test('on a phone the chat list slides over the chat and closes after picking one', async ({ page }) => {
  await login(page)
  await openChat(page, 'Alpha chat')
  await expect(page.getByTestId('sidebar')).toHaveCount(0)

  await page.getByTestId('side-show').click()
  const side = page.getByTestId('sidebar')
  await expect(side).toBeVisible()
  await side.getByTestId('side-row').filter({ hasText: 'Beta chat' }).click()
  await expect(page.locator('.topbar .title')).toHaveText('Beta chat')
  await expect(page.getByTestId('sidebar')).toHaveCount(0)

  // Tapping outside closes it without changing chat.
  await page.getByTestId('side-show').click()
  await page.getByRole('button', { name: 'Close chat list' }).click({ position: { x: 380, y: 400 } })
  await expect(page.getByTestId('sidebar')).toHaveCount(0)
  await expect(page.locator('.topbar .title')).toHaveText('Beta chat')
})
