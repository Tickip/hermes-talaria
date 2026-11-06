import { expect, type Page, type APIRequestContext } from '@playwright/test'

export async function resetMock(request: APIRequestContext) {
  await request.post('/__mock/reset')
}

export async function login(page: Page) {
  await page.goto('/')
  await page.fill('input[autocomplete=username]', 'hermes')
  await page.fill('input[type=password]', 'hermes')
  await page.click('button[type=submit]')
  await expect(page.getByTestId('session-row').first()).toBeVisible()
}

export async function openChat(page: Page, title: string) {
  await page.getByTestId('session-row').filter({ hasText: title }).click()
  await expect(page.locator('.topbar .title')).toHaveText(title)
}

export async function send(page: Page, text: string) {
  await page.fill('textarea[aria-label=Message]', text)
  await page.click('button[aria-label=Send]')
}

export const scrollState = (page: Page) =>
  page.getByTestId('transcript').evaluate((el) => ({
    top: el.scrollTop,
    distance: el.scrollHeight - el.scrollTop - el.clientHeight,
  }))
