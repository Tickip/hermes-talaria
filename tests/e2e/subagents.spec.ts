import { expect, test, type Page } from '@playwright/test'
import { login, openChat, resetMock } from './helpers'

test.beforeEach(async ({ request }) => resetMock(request))

const storedIdOf = async (page: Page) => decodeURIComponent((await page.evaluate(() => location.hash)).replace('#/s/', ''))

test('subagents show live: goal, what each is doing, results; one can be stopped', async ({ page, request }) => {
  test.setTimeout(60_000)
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await request.post(`/__mock/delegate?session=${encodeURIComponent(await storedIdOf(page))}&long=30000`)

  const card = page.getByTestId('tool-row').filter({ hasText: 'delegate_task' })
  const subs = card.getByTestId('subagent')
  await expect(subs).toHaveCount(2)
  await expect(card.getByTestId('subagent-counts')).toContainText('2 subagents')
  const merge = subs.filter({ hasText: 'Audit the merge code' })
  const nightly = subs.filter({ hasText: 'Audit the nightly runner' })
  // What it's doing right now.
  await expect(nightly.getByTestId('subagent-now')).toContainText('terminal: grep -n merge src/1.py')
  // The quick one finishes with its summary.
  await expect(merge.getByTestId('subagent-now')).toContainText('Done · Found 2 issues')
  await merge.getByRole('button', { name: /Audit the merge code/ }).click()
  await expect(merge.getByTestId('subagent-detail')).toContainText('src/0.py')
  await expect(merge.getByTestId('subagent-open')).toBeVisible()

  // Stop the long one (two taps).
  await nightly.getByRole('button', { name: /Audit the nightly runner/ }).click()
  await nightly.getByTestId('subagent-stop').click()
  await expect(nightly.getByTestId('subagent-stop')).toHaveText('Tap again to stop it')
  await nightly.getByTestId('subagent-stop').click()
  await expect(nightly.getByTestId('subagent-now')).toContainText('Stopped', { timeout: 10_000 })
  await expect(page.getByText('Both audits are back.')).toBeVisible({ timeout: 10_000 })

  // Still shown after the turn is re-read from Hermes.
  await page.waitForTimeout(1500)
  await expect(card.getByTestId('subagent')).toHaveCount(2)

  // Its own chat opens.
  await merge.getByTestId('subagent-open').click()
  await expect(page.locator('.topbar .title')).toHaveText('Audit the merge code (subagent)')
})

test('running subagents come back after a reload', async ({ page, request }) => {
  test.setTimeout(60_000)
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await request.post(`/__mock/delegate?session=${encodeURIComponent(await storedIdOf(page))}&long=20000`)
  await expect(page.getByTestId('subagent')).toHaveCount(2)
  await page.waitForTimeout(1600) // the quick one is done; the long one still runs
  await page.reload()
  const nightly = page.getByTestId('subagent').filter({ hasText: 'Audit the nightly runner' })
  await expect(nightly).toBeVisible({ timeout: 15_000 })
  await expect(nightly.getByTestId('subagent-now')).toContainText('terminal:')
})
