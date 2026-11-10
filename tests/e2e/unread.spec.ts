import { expect, test } from '@playwright/test'
import { login, openChat, resetMock, send } from './helpers'

test.beforeEach(async ({ request }) => resetMock(request))

const row = (page: import('@playwright/test').Page, title: string) =>
  page.getByTestId('session-row').filter({ hasText: title })

test('a reply that arrives while you are elsewhere marks the chat unread; opening it clears that', async ({ page, request }) => {
  test.setTimeout(60_000)
  const { storedId } = await (await request.post('/__mock/seed?messages=4&title=Backups%20chat')).json()
  await login(page)
  // Read once (Hermes starts tracking a chat the first time it is read).
  await openChat(page, 'Backups chat')
  await page.getByRole('button', { name: 'Back to chats' }).click()
  await expect(row(page, 'Backups chat').getByTestId('unread-dot')).toHaveCount(0)

  // The desktop continues it while the phone is on the list.
  await request.post(`/__mock/stream?session=${encodeURIComponent(storedId)}&paragraphs=2&interval=10`)
  await expect(row(page, 'Backups chat').getByTestId('unread-dot')).toBeVisible({ timeout: 20_000 })

  await openChat(page, 'Backups chat')
  await page.getByRole('button', { name: 'Back to chats' }).click()
  await expect(row(page, 'Backups chat').getByTestId('unread-dot')).toHaveCount(0)
  // Hermes has it as read too (so the desktop agrees), and it stays that way after a reload.
  await page.reload()
  await expect(row(page, 'Backups chat')).toBeVisible()
  await expect(row(page, 'Backups chat').getByTestId('unread-dot')).toHaveCount(0)
})

test('a reply you watch arrive does not leave a dot', async ({ page }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await send(page, 'hello there')
  await expect(page.getByText('You said: "hello there"')).toBeVisible()
  await page.waitForTimeout(3500)
  await page.getByRole('button', { name: 'Back to chats' }).click()
  await page.getByRole('button', { name: 'Refresh' }).click()
  await page.waitForTimeout(800)
  await expect(row(page, 'Welcome to the mock').getByTestId('unread-dot')).toHaveCount(0)
})
