import { expect, test } from '@playwright/test'
import { login, openChat, resetMock, send } from './helpers'

test.beforeEach(async ({ request }) => resetMock(request))

test('files: preview markdown and HTML, download link', async ({ page }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await send(page, 'file')
  const chips = page.getByTestId('file-chip')
  await expect(chips).toHaveCount(3)

  await chips.filter({ hasText: 'report.md' }).getByRole('button', { name: 'Open' }).click()
  await expect(page.getByTestId('file-preview').getByRole('heading', { name: 'Weekly report' })).toBeVisible()
  await page.getByRole('button', { name: 'Close' }).click()

  await chips.filter({ hasText: 'page.html' }).getByRole('button', { name: 'Open' }).click()
  const frame = page.frameLocator('iframe')
  await expect(frame.locator('h1')).toHaveText('Generated page')
  await expect(frame.locator('#p')).toHaveText('Static content.')
  await page.getByLabel('Scripts').check()
  await expect(page.frameLocator('iframe').locator('#p')).toHaveText('Scripts ran.')
  await page.getByRole('button', { name: 'Close' }).click()

  const href = await chips.filter({ hasText: 'report.md' }).getByRole('link', { name: 'Download' }).getAttribute('href')
  const res = await page.request.get(href!)
  expect(await res.text()).toContain('Weekly report')
})

test('pictures are attached before the prompt', async ({ page, request }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
  await page.getByTestId('image-input').setInputFiles({ name: 'cat.png', mimeType: 'image/png', buffer: png })
  await send(page, 'look at this')
  await expect(page.getByText('I received 1 image(s).')).toBeVisible()
  const state = await (await request.get('/__mock/state')).json()
  expect(state.attachments).toEqual([{ filename: 'cat.png', bytes: png.length }])
})

test('new chat creates a session and it appears in the list', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: /New chat/ }).click()
  await send(page, 'brand new question')
  await expect(page.getByText('You said: "brand new question"')).toBeVisible()
  await page.getByRole('button', { name: 'Back to chats' }).click()
  await expect(page.getByTestId('session-row').filter({ hasText: 'brand new question' })).toBeVisible()
})
