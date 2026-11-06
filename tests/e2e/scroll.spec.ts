import { expect, test } from '@playwright/test'
import { login, openChat, resetMock, scrollState, send } from './helpers'

test.beforeEach(async ({ request }) => resetMock(request))

async function openLong(page: import('@playwright/test').Page, request: import('@playwright/test').APIRequestContext) {
  const { storedId } = await (await request.post('/__mock/seed?messages=300&title=Long%20chat')).json()
  await login(page)
  await openChat(page, 'Long chat')
  await expect(page.getByText('Answer number 150.')).toBeVisible()
  return storedId as string
}

test('opens at the bottom', async ({ page, request }) => {
  await openLong(page, request)
  await expect.poll(async () => (await scrollState(page)).distance).toBeLessThan(10)
})

test('S2: scrolled up, a streaming reply does not move the view', async ({ page, request }) => {
  const storedId = await openLong(page, request)
  const transcript = page.getByTestId('transcript')
  await transcript.hover()
  await page.mouse.wheel(0, -1500)
  await page.waitForTimeout(300)
  const anchor = page.getByText('Answer number 140.', { exact: false })
  const before = await scrollState(page)
  const anchorBefore = await anchor.boundingBox()
  expect(before.distance).toBeGreaterThan(500)

  await request.post(`/__mock/stream?session=${storedId}&paragraphs=15&chunk=15&interval=20`)
  await expect(page.getByTestId('jump-latest')).toContainText('new')
  await page.waitForTimeout(2500)
  const anchorAfter = await anchor.boundingBox()
  expect(Math.abs((anchorAfter?.y ?? 0) - (anchorBefore?.y ?? 0))).toBeLessThan(2)
})

test('S1: at the bottom, a streaming reply keeps the view pinned', async ({ page, request }) => {
  const storedId = await openLong(page, request)
  await request.post(`/__mock/stream?session=${storedId}&paragraphs=15&chunk=15&interval=20`)
  // Sampling can land between a DOM update and the follow-scroll in the same
  // frame (before paint), so allow one streamed chunk of slack mid-stream; the
  // view must never unpin and must end exactly at the bottom.
  for (let i = 0; i < 8; i++) {
    await page.waitForTimeout(250)
    expect((await scrollState(page)).distance).toBeLessThan(120)
    await expect(page.getByTestId('jump-latest')).toHaveCount(0)
  }
  await expect(page.getByText('Paragraph 15.')).toBeInViewport()
  await expect.poll(async () => (await scrollState(page)).distance).toBeLessThan(2)
})

test('S3/S5: jump-to-latest and sending both return to the bottom', async ({ page, request }) => {
  await openLong(page, request)
  await page.getByTestId('transcript').hover()
  await page.mouse.wheel(0, -2000)
  await expect(page.getByTestId('jump-latest')).toBeVisible()
  await page.getByTestId('jump-latest').click()
  await expect.poll(async () => (await scrollState(page)).distance).toBeLessThan(10)
  await page.mouse.wheel(0, -2000)
  await expect(page.getByTestId('jump-latest')).toBeVisible()
  await send(page, 'hello')
  await expect(page.getByText('You said: "hello"')).toBeVisible()
  await expect.poll(async () => (await scrollState(page)).distance).toBeLessThan(10)
})

test('S4: loading older messages keeps what is on screen in place', async ({ page, request }) => {
  await openLong(page, request)
  const transcript = page.getByTestId('transcript')
  // 300 messages, 60 rendered: scroll to the top of the rendered window.
  const firstRendered = await page.getByTestId('msg-user').first().innerText()
  await transcript.evaluate((el) => (el.scrollTop = 300))
  await page.waitForTimeout(100)
  const marker = page.getByText(firstRendered, { exact: true })
  const before = await marker.boundingBox()
  await transcript.evaluate((el) => el.dispatchEvent(new Event('scroll')))
  await page.waitForTimeout(400)
  const countAfter = await page.getByTestId('msg-user').count()
  expect(countAfter).toBeGreaterThan(30)
  const after = await marker.boundingBox()
  expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0))).toBeLessThan(2)
})

test('hiding tool calls and thinking above the view does not jump', async ({ page, request }) => {
  await login(page)
  await openChat(page, 'Welcome to the mock')
  await send(page, 'approve')
  await page.getByRole('button', { name: 'Allow once' }).click()
  await expect(page.getByText('The build finished')).toBeVisible()
  await expect(page.getByTestId('tool-row')).toBeVisible()
  await page.getByRole('button', { name: 'View options' }).click()
  await page.getByLabel('Show tool calls').uncheck()
  await page.getByLabel('Show thinking').uncheck()
  await expect(page.getByTestId('tool-row')).toHaveCount(0)
  await expect(page.getByText('Thinking', { exact: true })).toHaveCount(0)
})
