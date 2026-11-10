import { expect, test } from '@playwright/test'
import { login, resetMock } from './helpers'

test.beforeEach(async ({ request }) => resetMock(request))

const card = (page: import('@playwright/test').Page, name: string) =>
  page.getByTestId('job-card').filter({ hasText: name })

test('scheduled jobs: status at a glance, failures shown, details with recent runs', async ({ page }) => {
  await login(page)
  await page.getByRole('button', { name: 'Menu' }).click()
  await page.getByTestId('jobs-link').click()
  await expect(page.getByTestId('job-card')).toHaveCount(3)
  await expect(card(page, 'Morning news digest').getByTestId('job-state')).toHaveText('Active')
  await expect(card(page, 'Check backups').getByTestId('job-state')).toHaveText('Last run failed')
  await expect(card(page, 'Check backups')).toContainText('repository is locked')
  await expect(card(page, 'Weekly repo report').getByTestId('job-state')).toHaveText('Paused')
  // Paused jobs sort last.
  await expect(page.getByTestId('job-card').last()).toContainText('Weekly repo report')

  await card(page, 'Check backups').getByRole('button', { name: 'Details' }).click()
  const details = card(page, 'Check backups').getByTestId('job-details')
  await expect(details).toContainText('restic -r /mnt/backup snapshots')
  await expect(details.getByTestId('job-run-row')).toHaveCount(2)
  await expect(details.getByTestId('job-run-row').first()).toContainText('Failed')
})

test('run now, stop the run, pause and resume', async ({ page, request }) => {
  await request.post('/__mock/cronspeed?ms=60000')
  await login(page)
  await page.goto('/#/jobs')
  const digest = card(page, 'Morning news digest')
  await digest.getByTestId('job-run').click()
  await expect(digest.getByTestId('job-state')).toHaveText('Running')
  await digest.getByRole('button', { name: 'Details' }).click()
  await expect(digest.getByTestId('job-run-row').first()).toContainText('Running')
  await digest.getByTestId('job-stop').click()
  await expect(digest.getByTestId('job-state')).toHaveText('Active', { timeout: 20_000 })
  await expect(digest.getByTestId('job-run-row').first()).toContainText('Stopped')

  await digest.getByTestId('job-pause').click()
  await expect(digest.getByTestId('job-state')).toHaveText('Paused')
  await expect(digest.getByTestId('job-resume')).toBeVisible()
  await digest.getByTestId('job-resume').click()
  await expect(digest.getByTestId('job-state')).toHaveText('Active')
})

test('a quick run finishes and shows as done', async ({ page, request }) => {
  await request.post('/__mock/cronspeed?ms=800')
  await login(page)
  await page.goto('/#/jobs')
  const digest = card(page, 'Morning news digest')
  await digest.getByRole('button', { name: 'Details' }).click()
  await expect(digest.getByTestId('job-run-row')).toHaveCount(2)
  await digest.getByTestId('job-run').click()
  await expect(digest.getByTestId('job-run-row')).toHaveCount(3, { timeout: 10_000 })
  await expect(digest.getByTestId('job-run-row').first()).toContainText('Done', { timeout: 20_000 })
  await expect(digest.getByTestId('job-state')).toHaveText('Active', { timeout: 20_000 })
})
