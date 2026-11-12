import { expect, test } from '@playwright/test'
import { login, openChat, resetMock } from './helpers'

test.beforeEach(async ({ request }) => resetMock(request))

test('archive a chat: it leaves the list, stays readable, and can be restored', async ({ page, request }) => {
  await request.post('/__mock/seed?messages=4&title=Done%20project')
  await login(page)
  const row = page.getByTestId('session-row').filter({ hasText: 'Done project' })
  await row.getByTestId('row-menu').click()
  await page.getByTestId('archive-chat').click()
  await expect(page.getByTestId('session-row').filter({ hasText: 'Done project' })).toHaveCount(0)
  // Still gone after a reload (Hermes keeps the flag).
  await page.reload()
  await expect(page.getByTestId('session-row').first()).toBeVisible()
  await expect(page.getByTestId('session-row').filter({ hasText: 'Done project' })).toHaveCount(0)

  await page.getByRole('button', { name: 'Menu' }).click()
  await page.getByTestId('archived-link').click()
  const archived = page.getByTestId('archived-row').filter({ hasText: 'Done project' })
  await expect(archived).toBeVisible()
  // Readable from there.
  await archived.getByRole('link').click()
  await expect(page.locator('.topbar .title')).toHaveText('Done project')
  await expect(page.getByTestId('msg-user').first()).toBeVisible()
  await page.goBack()
  await page.getByTestId('archived-row').filter({ hasText: 'Done project' }).getByTestId('unarchive').click()
  await expect(page.getByTestId('archived-row')).toHaveCount(0)
  await page.getByRole('button', { name: 'Back to chats' }).click()
  await expect(page.getByTestId('session-row').filter({ hasText: 'Done project' })).toBeVisible()
})

test('branch from a reply: a new chat with everything up to there, original untouched', async ({ page, request }) => {
  await request.post('/__mock/seed?messages=8&title=Design%20talk')
  await login(page)
  await openChat(page, 'Design talk')
  // Branch at the second answer (of four).
  const second = page.getByTestId('msg-assistant').nth(1)
  await expect(second).toContainText('Answer number 2.')
  await second.getByTestId('branch-here').click()
  await expect(page.locator('.topbar .title')).toHaveText('Design talk (branch)')
  await expect(page.getByTestId('msg-user')).toHaveCount(2)
  await expect(page.getByTestId('msg-assistant').last()).toContainText('Answer number 2.')
  await expect(page.getByText('Answer number 3.')).toHaveCount(0)
  // The original still has all of it.
  await page.getByRole('button', { name: 'Back to chats' }).click()
  await openChat(page, 'Design talk')
  await expect(page.getByTestId('msg-user')).toHaveCount(4)
})
