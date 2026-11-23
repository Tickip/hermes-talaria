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

  // Files outside Hermes's own folder download through /api/fs with a ticket (the old /api/files 404s for them).
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    chips.filter({ hasText: 'report.md' }).getByTestId('file-download').click(),
  ])
  // The dashboard has no ticket route: the plain /api/fs link with the sign-in cookie.
  expect(dl.url()).toContain('/api/fs/download')
  expect(dl.url()).not.toContain('ticket=')
  const saved = await dl.path()
  const fs = await import('node:fs')
  expect(fs.readFileSync(saved!, 'utf8')).toContain('Weekly report')
  expect(dl.suggestedFilename()).toBe('report.md')
})

test('pictures are attached before the prompt', async ({ page, request }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
  await page.getByTestId('file-input').setInputFiles({ name: 'cat.png', mimeType: 'image/png', buffer: png })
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

test('on a Hermes that issues file tickets, downloads use one', async ({ page, request }) => {
  await request.post('/__mock/surface?name=webapp')
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await send(page, 'file')
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('file-chip').filter({ hasText: 'report.md' }).getByTestId('file-download').click(),
  ])
  expect(dl.url()).toContain('/api/fs/download')
  expect(dl.url()).toContain('ticket=')
  const fs = await import('node:fs')
  expect(fs.readFileSync((await dl.path())!, 'utf8')).toContain('Weekly report')
})

test('a file Hermes points to that does not exist says so instead of a broken link', async ({ page }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await send(page, 'missing file')
  const chip = page.getByTestId('file-chip').filter({ hasText: 'gone.html' })
  await chip.getByTestId('file-download').click()
  await expect(page.locator('.toast')).toContainText("Hermes can't find this file")
  await expect(page.locator('.toast')).toContainText('/home/hermes/code/docs/gone.html')
  await chip.getByRole('button', { name: 'Open' }).click()
  await expect(page.getByTestId('file-preview')).toContainText("Hermes can't find this file")
})

test('the menu shows which Talaria version is running', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: 'Menu' }).click()
  await expect(page.getByTestId('app-version')).toHaveText(/^Talaria v\d+\.\d+\.\d+$/)
})
