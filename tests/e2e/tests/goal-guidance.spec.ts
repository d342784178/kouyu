/**
 * 目标引导卡（对话流插件首个试点）的浏览器级验收。
 *
 * 单测覆盖 reducer / 账本 / 派生；这里只证明真实页面上的联合结果：
 * 卡片只在消息流尾出现、生成中保留上一张、完成后原位更新、失败/null/畸形/完成
 * 不出卡也不回退、撤销恢复上一张且零请求、读屏容器常驻、390×844 不溢出。
 *
 * 注：当前逐句精学已改为卡片 + 底部 dock，本文件按现网 UI 走真实入口，
 * 不复用 dialogue-undo-turn.spec.ts 中仍指向旧按钮的过时 helper。
 */
import { test, expect, type Page, type Route } from '@playwright/test'

const SCENE_ID = 'goal_guidance_scene'
const SUB_ID = 'goal_guidance_sub'
const INPUT_PLACEHOLDER = '请输入英文回复...'
const FALLBACK_LINE = 'Sorry, could you say that again?'

const MOCK_DETAIL = {
  subScene: {
    id: SUB_ID,
    sceneId: SCENE_ID,
    name: '咖啡店点单',
    description: '练习在咖啡店点单',
    order: 1,
    estimatedMinutes: 5,
  },
  currentIndex: 1,
  totalSubScenes: 1,
  qaPairs: [
    {
      id: 'qa_1',
      subSceneId: SUB_ID,
      order: 1,
      dialogueMode: 'user_responds',
      triggerText: 'Hi! What can I get for you?',
      triggerTextCn: '你好！需要点什么？',
      followUps: [{ text: 'I would like a coffee, please.', text_cn: '我想要一杯咖啡。' }],
      usageNote: '顾客说出想要的饮品',
      scenarioHintCn: '在咖啡店向店员点单',
      learnRequirement: 'speak_followup',
    },
    {
      id: 'qa_2',
      subSceneId: SUB_ID,
      order: 2,
      dialogueMode: 'user_responds',
      triggerText: 'Would you like it hot or iced?',
      triggerTextCn: '要热的还是冰的？',
      followUps: [{ text: 'Hot, please.', text_cn: '热的，谢谢。' }],
      usageNote: '顾客回答温度',
      scenarioHintCn: '回答店员关于温度的提问',
      learnRequirement: 'speak_followup',
    },
    {
      id: 'qa_3',
      subSceneId: SUB_ID,
      order: 3,
      dialogueMode: 'user_responds',
      triggerText: 'Anything else?',
      triggerTextCn: '还需要别的吗？',
      followUps: [{ text: "That's all, thanks.", text_cn: '就这些，谢谢。' }],
      usageNote: '顾客结束点单',
      scenarioHintCn: '礼貌结束点单',
      learnRequirement: 'speak_followup',
    },
  ],
}

const ANALYSIS = {
  id: 'utt_1',
  userText: 'I would like a coffee please',
  semanticPass: true,
  reason: '点单目的达成',
  expression: { correct: true, natural: true, appropriate: true },
  evaluated: true,
  status: 'pass',
}

interface MockTurn {
  /** 流式 delta 文本；默认取 done.aiMessage。 */
  delta?: string
  done?: Record<string, unknown>
  /** HTTP 失败状态码；设置后不走 SSE。 */
  status?: number
  /** 请求到达服务端前触发（用于观察生成中的界面）。 */
  onStart?: () => void
  /** 在响应前等待，用于模拟流式回复尚未结束。 */
  gate?: Promise<void>
}

function sse(event: string, data: unknown): string {
  return 'event: ' + event + '\ndata: ' + (typeof data === 'string' ? data : JSON.stringify(data)) + '\n\n'
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void
  const promise = new Promise<void>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

function normalDone(aiMessage: string, coveredQaIds: string[], extra: Record<string, unknown> = {}) {
  return {
    aiMessage,
    coveredQaIds,
    isComplete: false,
    goalAchieved: false,
    exhausted: false,
    evaluation: { passed: true, feedback: {} },
    ...extra,
  }
}

function focus(id: string, hint: string) {
  return { id, hint }
}

interface DialogueMock {
  calls: () => number
}

async function mockLearnPage(page: Page, turns: MockTurn[]): Promise<DialogueMock> {
  let calls = 0
  await page.route(`**/api/sub-scenes/${SUB_ID}`, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MOCK_DETAIL) })
      : route.continue(),
  )
  await page.route(`**/api/sub-scenes/${SUB_ID}/practice`, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ questions: [] }) }),
  )
  await page.route(`**/api/sub-scenes/${SUB_ID}/ai-dialogue`, async (route) => {
    const spec = turns[calls]
    calls += 1
    if (!spec) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'unexpected extra dialogue request' }),
      })
      return
    }
    spec.onStart?.()
    if (spec.gate) await spec.gate
    if (spec.status && spec.status >= 400) {
      await route.fulfill({
        status: spec.status,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'mock upstream error' }),
      })
      return
    }
    const done = spec.done ?? {}
    const delta = spec.delta ?? String(done.aiMessage ?? '')
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: sse('delta', delta) + sse('done', done),
    })
  })
  await page.route('**/api/utterance-analysis', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ANALYSIS) }),
  )
  await page.route('**/api/translate', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ translation: '当然！要热的还是冰的？' }),
    }),
  )
  await page.route('**/api/open-test/speech', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ audioUrl: '/api/audio/smoke.mp3' }),
    }),
  )
  await page.route('**/api/speech/pronunciation-assessment', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, pronunciationScore: 0 }),
    }),
  )
  return { calls: () => calls }
}

async function clickButtonByText(page: Page, label: string) {
  await page.evaluate((target) => {
    const button = Array.from(document.querySelectorAll('button')).find(
      (item) => (item.textContent ?? '').trim() === target,
    )
    if (!button) throw new Error('未找到按钮：' + target)
    button.click()
  }, label)
}

/**
 * 按当前逐句精学的真实入口进入 AI 对话：
 * 逐句点底部 dock 主按钮 → 完成卡「去练习」→ 空题库时「开始 AI 对话」→ 切到打字。
 */
async function enterAiDialogue(page: Page) {
  await page.goto(`/scene/${SCENE_ID}/learn/${SUB_ID}`)
  await expect(page.getByText('咖啡店点单').first()).toBeVisible({ timeout: 30000 })

  const startAi = page.getByRole('button', { name: '开始 AI 对话', exact: true })
  let entered = false
  for (let guard = 0; guard < 16; guard += 1) {
    if (await startAi.isVisible().catch(() => false)) {
      await clickButtonByText(page, '开始 AI 对话')
      entered = true
      break
    }
    const goPractice = page.getByRole('button', { name: '去练习', exact: true })
    if (await goPractice.isVisible().catch(() => false)) {
      await clickButtonByText(page, '去练习')
      await expect(startAi).toBeVisible({ timeout: 10000 })
      continue
    }
    const dockNext = page.locator('[data-learn-dock] button').last()
    if (await dockNext.isVisible().catch(() => false)) {
      await dockNext.evaluate((element: HTMLButtonElement) => element.click())
      await page.waitForTimeout(450)
      continue
    }
    await page.waitForTimeout(150)
  }
  expect(entered, '应能从逐句精学走到「开始 AI 对话」').toBe(true)

  await expect(page.getByText('Hi! What can I get for you?').first()).toBeVisible({ timeout: 15000 })
  await page.getByRole('button', { name: '改用打字' }).click()
  await expect(page.getByPlaceholder(INPUT_PLACEHOLDER)).toBeVisible({ timeout: 5000 })
}

async function sendText(page: Page, text: string) {
  const input = page.getByPlaceholder(INPUT_PLACEHOLDER)
  await expect(input).toBeEnabled({ timeout: 15000 })
  await input.fill(text)
  await input.press('Enter')
}

function card(page: Page) {
  return page.locator('[data-goal-guidance-card]')
}

function contribution(page: Page) {
  return page.locator('[data-flow-contribution="goal-guidance"]')
}

function liveRegion(page: Page) {
  return page.locator('[aria-live="polite"][aria-atomic="true"]')
}

async function undoLastTurn(page: Page) {
  const entries = page.getByTestId('undo-turn-trigger')
  await entries.last().click()
  await expect(page.getByRole('dialog', { name: /撤销/ })).toBeVisible({ timeout: 5000 })
  await page.getByTestId('undo-turn-confirm').click()
}

test.describe('目标引导卡 · 桌面浏览器', () => {
  test('开场不出卡；成功后唯一一张卡只挂在消息流末尾，读屏播报同步', async ({ page }, testInfo) => {
    const HINT_2 = '回答要热的还是冰的'
    const mock = await mockLearnPage(page, [
      {
        done: normalDone('Sure! Would you like that hot or iced?', ['qa_1'], {
          nextFocus: focus('qa_2', HINT_2),
        }),
      },
    ])

    await enterAiDialogue(page)

    // 开场白阶段：没有用户轮次，既不渲染卡片也不渲染贡献位；读屏容器本身常驻。
    await expect(card(page)).toHaveCount(0)
    await expect(contribution(page)).toHaveCount(0)
    await expect(liveRegion(page)).toHaveCount(1)
    await expect(liveRegion(page)).toHaveText('')

    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?').first()).toBeVisible({ timeout: 10000 })

    const guide = card(page)
    await expect(guide).toHaveCount(1)
    await expect(guide).toBeVisible()
    await expect(contribution(page)).toHaveCount(1)
    await expect(contribution(page)).toHaveAttribute('data-flow-content-key', 'qa_2')
    await expect(guide).toContainText('下一个目标')
    await expect(guide).toContainText(HINT_2)
    await expect(guide).toContainText('已完成 1 / 3')
    await expect(guide).toContainText('下一句试着用英语说出来，说法和顺序都不限')

    // 结构契约：贡献位是消息内容容器的最后一个子节点，前一个兄弟是刚定稿的 AI 回复；
    // 卡片不在任何消息气泡节点内，只存在一张。
    const placement = await page.evaluate(() => {
      const node = document.querySelector('[data-goal-guidance-card]')
      const wrapper = node?.closest('[data-flow-contribution]')
      const content = wrapper?.parentElement
      if (!node || !wrapper || !content) return null
      const children = Array.from(content.children)
      const index = children.indexOf(wrapper)
      return {
        isLastChild: index === children.length - 1,
        previousText: (children[index - 1]?.textContent ?? '').trim(),
        cardsInWrapper: wrapper.querySelectorAll('[data-goal-guidance-card]').length,
        cardsInContent: content.querySelectorAll('[data-goal-guidance-card]').length,
        cardsInSurface: document.querySelectorAll('[data-testid="chat-surface"] [data-goal-guidance-card]').length,
        surfaceOverflowX: (() => {
          const surface = document.querySelector('[data-testid="chat-surface"]') as HTMLElement | null
          return surface ? surface.scrollWidth - surface.clientWidth : null
        })(),
      }
    })
    expect(placement).not.toBeNull()
    expect(placement!.isLastChild).toBe(true)
    expect(placement!.previousText).toContain('Sure! Would you like that hot or iced?')
    expect(placement!.cardsInWrapper).toBe(1)
    expect(placement!.cardsInContent).toBe(1)
    expect(placement!.cardsInSurface).toBe(1)
    expect(placement!.surfaceOverflowX ?? 0).toBeLessThanOrEqual(1)

    // 读屏播报：与卡片同一份派生结果，文案包含目标与进度。
    await expect(liveRegion(page)).toHaveText(`下一个目标：${HINT_2}。已完成 1 / 3`)

    // 视觉契约：16px 圆角、#DDE7FB 描边、白底。
    const style = await guide.evaluate((node) => {
      const computed = getComputedStyle(node)
      return { radius: computed.borderTopLeftRadius, border: computed.borderTopColor, background: computed.backgroundColor }
    })
    expect(style.radius).toBe('16px')
    expect(style.border).toBe('rgb(221, 231, 251)')
    expect(style.background).toBe('rgb(255, 255, 255)')

    expect(mock.calls()).toBe(1)
    await page.screenshot({ path: testInfo.outputPath('goal-guidance-desktop.png'), fullPage: false })
  })

  test('第二轮流式回复未结束时保留上一张卡，完成后原位换成新目标与新计数', async ({ page }) => {
    const HINT_2 = '回答要热的还是冰的'
    const HINT_3 = '礼貌回应并结束点单'
    const started = deferred()
    const gate = deferred()
    await mockLearnPage(page, [
      {
        done: normalDone('Sure! Would you like that hot or iced?', ['qa_1'], {
          nextFocus: focus('qa_2', HINT_2),
        }),
      },
      {
        onStart: () => started.resolve(),
        gate: gate.promise,
        delta: 'Great, one hot coffee coming up. Anything else?',
        done: normalDone('Great, one hot coffee coming up. Anything else?', ['qa_1', 'qa_2'], {
          nextFocus: focus('qa_3', HINT_3),
        }),
      },
    ])

    await enterAiDialogue(page)
    await sendText(page, 'I would like a coffee please')
    await expect(card(page)).toContainText(HINT_2)
    await expect(card(page)).toContainText('已完成 1 / 3')

    await sendText(page, 'Hot please')
    await started.promise
    await expect(page.locator('[data-testid="chat-surface"]')).toHaveAttribute('data-generating', 'true')

    // 新回复仍未完成：卡片位置/贡献 id 不变，仍是上一张卡与上一轮计数，不提前显示新目标。
    await expect(card(page)).toHaveCount(1)
    await expect(card(page)).toContainText(HINT_2)
    await expect(card(page)).toContainText('已完成 1 / 3')
    await expect(card(page)).not.toContainText(HINT_3)
    await expect(contribution(page)).toHaveAttribute('data-flow-content-key', 'qa_2')
    await expect(liveRegion(page)).toHaveText(`下一个目标：${HINT_2}。已完成 1 / 3`)

    gate.resolve()

    // 完成后原位更新：仍是唯一贡献位与唯一卡片，但换成新目标、新计数、新进度属性与读屏文本。
    await expect(card(page)).toHaveCount(1)
    await expect(card(page)).toContainText(HINT_3, { timeout: 10000 })
    await expect(card(page)).not.toContainText(HINT_2)
    await expect(card(page)).toContainText('已完成 2 / 3')
    await expect(contribution(page)).toHaveCount(1)
    await expect(contribution(page)).toHaveAttribute('data-flow-content-key', 'qa_3')
    await expect(page.locator('[data-testid="chat-surface"]')).toHaveAttribute('data-generating', 'false')
    await expect(liveRegion(page)).toHaveText(`下一个目标：${HINT_3}。已完成 2 / 3`)

    const isStillTail = await page.evaluate(() => {
      const wrapper = document.querySelector('[data-flow-contribution="goal-guidance"]')
      const content = wrapper?.parentElement
      return Boolean(wrapper && content && content.lastElementChild === wrapper)
    })
    expect(isStillTail).toBe(true)
  })

  test('服务端失败保留上一张卡；下一轮 nextFocus 为 null 时卡片消失且不回退', async ({ page }) => {
    const HINT_2 = '回答要热的还是冰的'
    const mock = await mockLearnPage(page, [
      {
        done: normalDone('Sure! Would you like that hot or iced?', ['qa_1'], {
          nextFocus: focus('qa_2', HINT_2),
        }),
      },
      { status: 500 },
      {
        done: normalDone('Okay, hot coffee. Anything else?', ['qa_1'], { nextFocus: null }),
      },
    ])

    await enterAiDialogue(page)
    await sendText(page, 'I would like a coffee please')
    await expect(card(page)).toContainText(HINT_2)
    await expect(card(page)).toContainText('已完成 1 / 3')

    // 失败轮：保留上一张成功派生；错误由输入区提示，AI 兜底台词照常落地。
    await sendText(page, 'Hot please')
    await expect(page.getByText(FALLBACK_LINE).first()).toBeVisible({ timeout: 10000 })
    await expect(card(page)).toHaveCount(1)
    await expect(card(page)).toContainText(HINT_2)
    await expect(card(page)).toContainText('已完成 1 / 3')
    await expect(liveRegion(page)).toHaveText(`下一个目标：${HINT_2}。已完成 1 / 3`)

    // 下一轮成功但明确没有下一个目标：旧卡必须消失，不能拿上一轮兜底。
    await sendText(page, 'Hot please')
    await expect(page.getByText('Okay, hot coffee. Anything else?').first()).toBeVisible({ timeout: 10000 })
    await expect(card(page)).toHaveCount(0)
    await expect(contribution(page)).toHaveCount(0)
    await expect(page.getByText(HINT_2)).toHaveCount(0)
    await expect(liveRegion(page)).toHaveText('')
    expect(mock.calls()).toBe(3)
  })

  test('刷新后引导卡不残留：卡片来自内存快照，不是持久化状态', async ({ page }) => {
    const HINT_2 = '回答要热的还是冰的'
    const mock = await mockLearnPage(page, [
      {
        done: normalDone('Sure! Would you like that hot or iced?', ['qa_1'], {
          nextFocus: focus('qa_2', HINT_2),
        }),
      },
    ])

    await enterAiDialogue(page)
    await sendText(page, 'I would like a coffee please')
    await expect(card(page)).toContainText(HINT_2)
    expect(mock.calls()).toBe(1)

    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByText('咖啡店点单').first()).toBeVisible({ timeout: 30000 })
    // 对话快照随页面卸载销毁：刷新回到学习入口，不恢复上一张卡，也不发新的对话请求。
    await expect(card(page)).toHaveCount(0)
    await expect(page.getByText(HINT_2)).toHaveCount(0)
    expect(mock.calls()).toBe(1)
  })

  test('畸形 nextFocus 不出卡也不回退；完成态连同旧 nextFocus 一起被忽略', async ({ page }) => {
    const HINT_2 = '回答要热的还是冰的'
    const STALE_HINT = '这句话不该出现在完成态'
    await mockLearnPage(page, [
      {
        done: normalDone('Sure! Would you like that hot or iced?', ['qa_1'], {
          nextFocus: focus('qa_2', HINT_2),
        }),
      },
      {
        // id 在但 hint 缺失：运行时视为畸形 nextFocus（undefined），不是「无下一个目标」。
        done: normalDone('Hot it is.', ['qa_1', 'qa_2'], { nextFocus: { id: 'qa_3' } }),
      },
      {
        done: normalDone("Perfect, that's all. Enjoy!", ['qa_1', 'qa_2', 'qa_3'], {
          isComplete: true,
          goalAchieved: true,
          nextFocus: focus('qa_1', STALE_HINT),
        }),
      },
    ])

    await enterAiDialogue(page)
    await sendText(page, 'I would like a coffee please')
    await expect(card(page)).toContainText(HINT_2)
    await expect(card(page)).toContainText('已完成 1 / 3')

    // 畸形：本轮不显示任何引导卡，也不保留旧卡。
    await sendText(page, 'Hot please')
    await expect(page.getByText('Hot it is.').first()).toBeVisible({ timeout: 10000 })
    await expect(card(page)).toHaveCount(0)
    await expect(contribution(page)).toHaveCount(0)
    await expect(page.getByText(HINT_2)).toHaveCount(0)
    await expect(liveRegion(page)).toHaveText('')

    // 完成优先于 nextFocus：即便服务端仍带了旧目标，完成态也只出总结卡。
    await sendText(page, "That's all, thanks")
    await expect(page.getByRole('button', { name: '查看详细反馈' })).toBeVisible({ timeout: 10000 })
    await expect(page.getByText("Perfect, that's all. Enjoy!").first()).toBeVisible()
    await expect(card(page)).toHaveCount(0)
    await expect(contribution(page)).toHaveCount(0)
    await expect(page.getByText(STALE_HINT)).toHaveCount(0)
    await expect(liveRegion(page)).toHaveText('')
    await expect(page.getByPlaceholder(INPUT_PLACEHOLDER)).toHaveCount(0)
  })
})

test.describe('目标引导卡 · 撤销', () => {
  test('撤销上一轮恢复上一张卡与上一轮计数，再撤到开场白卡片消失；全程零新对话请求', async ({ page }) => {
    const HINT_2 = '回答要热的还是冰的'
    const HINT_3 = '礼貌回应并结束点单'
    const mock = await mockLearnPage(page, [
      {
        done: normalDone('Sure! Would you like that hot or iced?', ['qa_1'], {
          nextFocus: focus('qa_2', HINT_2),
        }),
      },
      {
        done: normalDone('Great, one hot coffee coming up. Anything else?', ['qa_1', 'qa_2'], {
          nextFocus: focus('qa_3', HINT_3),
        }),
      },
    ])

    await enterAiDialogue(page)
    await sendText(page, 'I would like a coffee please')
    await expect(card(page)).toContainText(HINT_2)
    await sendText(page, 'Hot please')
    await expect(card(page)).toContainText(HINT_3)
    await expect(card(page)).toContainText('已完成 2 / 3')
    await expect(contribution(page)).toHaveAttribute('data-flow-content-key', 'qa_3')
    expect(mock.calls()).toBe(2)

    // 撤销第 2 轮：没有新请求，卡片回到 qa_2 / 1 of 3，旧的新目标彻底消失。
    await undoLastTurn(page)
    await expect(card(page)).toContainText(HINT_2, { timeout: 10000 })
    await expect(card(page)).not.toContainText(HINT_3)
    await expect(card(page)).toContainText('已完成 1 / 3')
    await expect(contribution(page)).toHaveAttribute('data-flow-content-key', 'qa_2')
    await expect(liveRegion(page)).toHaveText(`下一个目标：${HINT_2}。已完成 1 / 3`)
    expect(mock.calls()).toBe(2)

    // 再撤到开场白：卡片与进度一起清空，不能残留上一轮的任何引导。
    await undoLastTurn(page)
    await expect(card(page)).toHaveCount(0, { timeout: 10000 })
    await expect(contribution(page)).toHaveCount(0)
    await expect(liveRegion(page)).toHaveText('')
    await expect(page.getByText(HINT_2)).toHaveCount(0)
    expect(mock.calls()).toBe(2)
  })
})

test.describe('目标引导卡 · 移动端 390×844', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('长目标文案在真实手机视口内换行、不横向溢出，卡片位于可视消息区内且不遮挡输入栏', async ({ page }, testInfo) => {
    const LONG_HINT = '先回应对方的热饮提议，再主动问要不要加燕麦奶和少糖'
    await mockLearnPage(page, [
      {
        done: normalDone('Sure! Would you like that hot or iced?', ['qa_1'], {
          nextFocus: focus('qa_2', LONG_HINT),
        }),
      },
    ])

    await enterAiDialogue(page)
    await sendText(page, 'I would like a coffee please')
    await expect(card(page)).toBeVisible({ timeout: 10000 })
    await expect(card(page)).toContainText(LONG_HINT)
    await expect(card(page)).toContainText('已完成 1 / 3')
    await page.waitForTimeout(350)

    const metrics = await page.evaluate(() => {
      const rect = (element: Element | null) => {
        if (!element) return null
        const box = element.getBoundingClientRect()
        return { left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height }
      }
      const surface = document.querySelector('[data-testid="chat-surface"]') as HTMLElement | null
      const surfaceEl = document.querySelector('[data-testid="chat-surface"]')
      const card = document.querySelector('[data-goal-guidance-card]') as HTMLElement | null
      const hint = card?.querySelector('p')
      const input = document.querySelector('input[placeholder="请输入英文回复..."]')
      return {
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        documentScrollWidth: document.documentElement.scrollWidth,
        surface: rect(surfaceEl),
        surfaceScrollWidth: surface ? surface.scrollWidth : null,
        surfaceClientWidth: surface ? surface.clientWidth : null,
        card: rect(card),
        cardScrollWidth: card ? card.scrollWidth : null,
        cardClientWidth: card ? card.clientWidth : null,
        hint: rect(hint),
        input: rect(input),
      }
    })

    expect(metrics.documentScrollWidth).toBeLessThanOrEqual(metrics.viewportWidth)
    expect(metrics.surface).not.toBeNull()
    expect(metrics.card).not.toBeNull()
    expect(metrics.input).not.toBeNull()
    expect(metrics.surfaceScrollWidth! - metrics.surfaceClientWidth!).toBeLessThanOrEqual(1)
    expect(metrics.cardScrollWidth! - metrics.cardClientWidth!).toBeLessThanOrEqual(1)
    // 卡片完整落在视口与消息区的水平范围内。
    expect(metrics.card!.left).toBeGreaterThanOrEqual(0)
    expect(metrics.card!.right).toBeLessThanOrEqual(metrics.viewportWidth)
    expect(metrics.card!.left).toBeGreaterThanOrEqual(metrics.surface!.left - 0.5)
    expect(metrics.card!.right).toBeLessThanOrEqual(metrics.surface!.right + 0.5)
    // 卡片跟在回复后自动滚入可视区，且位于输入栏上方，不被输入栏盖住。
    expect(metrics.card!.top).toBeGreaterThanOrEqual(metrics.surface!.top - 0.5)
    expect(metrics.card!.bottom).toBeLessThanOrEqual(metrics.surface!.bottom + 0.5)
    expect(metrics.card!.bottom).toBeLessThanOrEqual(metrics.input!.top + 0.5)
    expect(metrics.input!.bottom).toBeLessThanOrEqual(metrics.viewportHeight)
    // 长句确实在卡片内换成了多行，而不是被裁切。
    expect(metrics.card!.height).toBeGreaterThan(90)
    expect(metrics.hint!.height).toBeGreaterThan(40)

    const screenshot = await page.screenshot({ path: testInfo.outputPath('goal-guidance-mobile-390x844.png'), fullPage: false })
    await testInfo.attach('goal-guidance-mobile-390x844', { body: screenshot, contentType: 'image/png' })
  })
})
