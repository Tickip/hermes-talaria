import { expect, test, type Page } from '@playwright/test'
import { login, openChat, resetMock } from './helpers'

test.beforeEach(async ({ request }) => resetMock(request))

const storedIdOf = async (page: Page) => decodeURIComponent((await page.evaluate(() => location.hash)).replace('#/s/', ''))

test('tool calls in a row share one card; the thinking before a call is folded into it', async ({ page, request }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await request.post(`/__mock/edit?session=${encodeURIComponent(await storedIdOf(page))}`)
  await expect(page.getByText('Patched the merge; one test still fails.')).toBeVisible()
  const group = page.getByTestId('tool-group')
  await expect(group).toHaveCount(1)
  await expect(group.getByTestId('tool-row')).toHaveCount(2)
  // The thinking is not a separate block any more…
  await expect(page.locator('details.thinking').filter({ hasText: 'run the merge tests' })).toHaveCount(0)
  // …it's on the terminal row, shown first when the row is opened.
  const term = group.getByTestId('tool-row').filter({ hasText: 'pytest' })
  await expect(term.getByTestId('tool-thought')).toBeVisible()
  await term.getByRole('button', { name: /terminal/ }).click()
  await expect(term.getByTestId('tool-thinking')).toContainText('run the merge tests')
  await expect(term.getByTestId('tool-output')).toContainText('1 failed')
  // Same after a reload (from Hermes's saved history).
  await page.reload()
  await expect(page.getByTestId('tool-group').getByTestId('tool-row')).toHaveCount(2)
  await expect(page.getByTestId('tool-group').getByTestId('tool-thought')).toHaveCount(1)
})

test("a finished background job shows as Hermes's own card, not as a message from you", async ({ page, request }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await request.post(`/__mock/wake?session=${encodeURIComponent(await storedIdOf(page))}`)
  await expect(page.getByText('pytest is not installed in that environment')).toBeVisible({ timeout: 15_000 })
  const card = page.getByTestId('job-wake')
  await expect(card).toHaveCount(1)
  await expect(card).toContainText('Background Process Finished: cd ~/work')
  await expect(page.getByTestId('msg-user').filter({ hasText: 'IMPORTANT' })).toHaveCount(0)
  await card.locator('summary').click()
  await expect(card).toContainText('No module named pytest')
  await page.reload()
  await expect(page.getByTestId('job-wake')).toContainText('Background Process Finished')
  await expect(page.getByTestId('msg-user').filter({ hasText: 'IMPORTANT' })).toHaveCount(0)
})
