import { expect, test, type Page } from '@playwright/test'
import { login, openChat, resetMock } from './helpers'

test.beforeEach(async ({ request }) => resetMock(request))

const storedIdOf = async (page: Page) => decodeURIComponent((await page.evaluate(() => location.hash)).replace('#/s/', ''))

test('a background process shows in its chat with live output, and can be stopped', async ({ page, request }) => {
  test.setTimeout(60_000)
  await login(page)
  await openChat(page, 'Welcome to the mock')
  const id = encodeURIComponent(await storedIdOf(page))
  await request.post(`/__mock/proc?session=${id}&command=${encodeURIComponent('npm run dev -- --port 5173')}`)

  // The chip appears on its own (checked every 10 s while the chat is open).
  await expect(page.getByTestId('procs-chip')).toHaveText(/1/, { timeout: 15_000 })
  await page.getByTestId('procs-chip').click()
  const sheet = page.getByTestId('chat-processes')
  const row = sheet.getByTestId('process-row')
  await expect(row).toContainText('Running')
  await expect(row).toContainText('npm run dev -- --port 5173')
  await row.getByText('Output').click()
  await expect(row.getByTestId('process-output')).toContainText('tick 2', { timeout: 6_000 })

  // Stop needs a second tap.
  await row.getByTestId('process-stop').click()
  await expect(row.getByTestId('process-stop')).toHaveText('Tap again to stop')
  await row.getByTestId('process-stop').click()
  await expect(row).toContainText('Stopped')
  await expect(row.getByTestId('process-stop')).toHaveCount(0)
  await page.getByRole('button', { name: 'Close' }).click().catch(() => undefined)
  await expect(page.getByTestId('procs-chip')).toHaveCount(0)
})

test('all chats: grouped by chat, finished ones hidden by default, stop all', async ({ page, request }) => {
  await request.post('/__mock/seed?messages=4&title=Build%20chat')
  await login(page)
  await openChat(page, 'Build chat')
  const build = encodeURIComponent(await storedIdOf(page))
  await request.post(`/__mock/proc?session=${build}&command=${encodeURIComponent('cargo watch -x test')}`)
  await request.post(`/__mock/proc?session=${build}&command=${encodeURIComponent('echo done')}&seconds=1`)
  await page.getByRole('button', { name: 'Back to chats' }).click()
  await openChat(page, 'Welcome to the mock')
  const welcome = encodeURIComponent(await storedIdOf(page))
  await request.post(`/__mock/proc?session=${welcome}&command=${encodeURIComponent('python -m http.server')}`)
  await page.waitForTimeout(1500)

  await page.goto('/#/processes')
  const pg = page.getByTestId('processes-page')
  await expect(pg.getByTestId('processes-running')).toHaveText('2 running')
  await expect(pg).toContainText('Build chat')
  await expect(pg).toContainText('cargo watch -x test')
  await expect(pg).toContainText('python -m http.server')
  await expect(pg).not.toContainText('echo done')
  await pg.getByText(/Show 1 finished/).click()
  await expect(pg).toContainText('echo done')

  await pg.getByTestId('stop-all').click()
  await pg.getByTestId('stop-all').click()
  await expect(pg.getByTestId('processes-running')).toHaveText('Nothing running')
})
