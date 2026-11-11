import { expect, test } from '@playwright/test'
import { login, resetMock } from './helpers'

test.beforeEach(async ({ request }) => resetMock(request))

test('search finds words inside messages of any chat and opens the chat at the match', async ({ page, request }) => {
  await request.post('/__mock/seed?messages=40&title=Old%20project')
  await request.post('/__mock/seed?messages=4&title=Groceries')
  await login(page)
  const box = page.getByLabel('Search chats', { exact: true })
  // "Question number 17" only exists inside the long chat, not in any title.
  await box.fill('number 17')
  const results = page.getByTestId('message-results')
  const hit = results.getByTestId('message-hit').filter({ hasText: 'Old project' })
  await expect(hit).toBeVisible()
  await expect(hit.locator('mark')).toHaveText('number 17')
  await expect(results.getByTestId('message-hit').filter({ hasText: 'Groceries' })).toHaveCount(0)

  await hit.click()
  await expect(page.locator('.topbar .title')).toHaveText('Old project')
  // The chat opens with its own search already showing the match.
  await expect(page.getByLabel('Search this chat')).toHaveValue('number 17')
  await expect(page.getByTestId('search-count')).toHaveText('2/2')
  await expect(page.locator('.row.hit')).toContainText('number 17')
})

test('no matches says so, and short queries only filter names', async ({ page }) => {
  await login(page)
  const box = page.getByLabel('Search chats', { exact: true })
  await box.fill('x')
  await expect(page.getByTestId('message-results')).toHaveCount(0)
  await box.fill('zebra crossing')
  await expect(page.getByTestId('message-results')).toContainText('No messages contain')
})
