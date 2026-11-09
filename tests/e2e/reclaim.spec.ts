import { expect, test, type Page } from '@playwright/test'
import { login, openChat, resetMock, send } from './helpers'

test.beforeEach(async ({ request }) => resetMock(request))

const storedIdOf = async (page: Page) => decodeURIComponent((await page.evaluate(() => location.hash)).replace('#/s/', ''))

// Hermes closes idle chats in the background ("reclaimed"). When the chat
// continues (from the desktop, or here), it gets a new live id: Talaria must
// follow it without the user swapping to another chat and back.
test('a chat Hermes reclaimed and the desktop continued keeps updating', async ({ page, request }) => {
  test.setTimeout(60_000)
  await login(page)
  await openChat(page, 'Welcome to the mock')
  const id = encodeURIComponent(await storedIdOf(page))
  expect((await request.post(`/__mock/reclaim?session=${id}`)).ok()).toBeTruthy()
  await page.waitForTimeout(500)
  // The desktop picks the chat up again: new live id, new turn.
  await request.post(`/__mock/stream?session=${id}&paragraphs=3&prompt=${encodeURIComponent('From the desk')}`)
  await expect(page.getByText('Paragraph 3.')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('From the desk')).toBeVisible()
})

test('sending in a chat Hermes reclaimed just works', async ({ page, request }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  const id = encodeURIComponent(await storedIdOf(page))
  await request.post(`/__mock/reclaim?session=${id}`)
  await page.waitForTimeout(500)
  await send(page, 'Still there?')
  await expect(page.getByTestId('msg-assistant').last()).toContainText(/\w/, { timeout: 15_000 })
  await expect(page.locator('.notice.error')).toHaveCount(0)
})

test('Reload chat in the menu re-reads it from Hermes', async ({ page }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await page.evaluate(() => {
    const app = (window as unknown as { __talariaApp: { chat: { transcript: { items: unknown[] } } } }).__talariaApp
    app.chat.transcript.items.push({ kind: 'assistant', id: 'ghost', text: 'GHOST ROW', reasoning: '', streaming: false })
  })
  await expect(page.getByText('GHOST ROW')).toBeVisible()
  await page.getByRole('button', { name: 'View options' }).click()
  await page.getByRole('button', { name: /Reload chat/ }).click()
  await expect(page.getByText('GHOST ROW')).toHaveCount(0)
  await expect(page.getByTestId('msg-user').first()).toBeVisible()
})
