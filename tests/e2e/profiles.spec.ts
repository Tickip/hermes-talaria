import { expect, test } from '@playwright/test'
import { login, resetMock, send } from './helpers'

test.beforeEach(async ({ request }) => resetMock(request))

test('switching profile changes the chat list and new chats use it', async ({ page, request }) => {
  await request.post('/__mock/seed?messages=4&title=Ops%20chat&profile=hostops')
  await login(page)
  await expect(page.getByTestId('session-row').filter({ hasText: 'Welcome to the mock' })).toBeVisible()
  await expect(page.getByTestId('session-row').filter({ hasText: 'Ops chat' })).toHaveCount(0)

  await page.getByTestId('profile-button').click()
  await page.getByRole('option', { name: /hostops/ }).click()
  await expect(page.getByTestId('profile-button')).toContainText('hostops')
  await expect(page.getByTestId('session-row').filter({ hasText: 'Ops chat' })).toBeVisible()
  await expect(page.getByTestId('session-row').filter({ hasText: 'Welcome to the mock' })).toHaveCount(0)

  // Opening and continuing a chat in that profile works.
  await page.getByTestId('session-row').filter({ hasText: 'Ops chat' }).click()
  await expect(page.locator('.topbar .title')).toContainText('Ops chat')
  await send(page, 'hi ops')
  await expect(page.getByText('You said: "hi ops"')).toBeVisible()

  // A new chat lands in the selected profile.
  await page.getByRole('button', { name: 'Back to chats' }).click()
  await page.getByRole('button', { name: /New chat/ }).click()
  await send(page, 'fresh in hostops')
  await expect(page.getByText('You said: "fresh in hostops"')).toBeVisible()
  await page.getByRole('button', { name: 'Back to chats' }).click()
  await expect(page.getByTestId('session-row').filter({ hasText: 'fresh in hostops' })).toBeVisible()

  // The choice is remembered across reloads.
  await page.reload()
  await expect(page.getByTestId('profile-button')).toContainText('hostops')
  await expect(page.getByTestId('session-row').filter({ hasText: 'Ops chat' })).toBeVisible()

  // And switching back shows the original list.
  await page.getByTestId('profile-button').click()
  await page.getByRole('option', { name: /Dashboard profile/ }).click()
  await expect(page.getByTestId('session-row').filter({ hasText: 'Welcome to the mock' })).toBeVisible()
  await expect(page.getByTestId('session-row').filter({ hasText: 'fresh in hostops' })).toHaveCount(0)
})
