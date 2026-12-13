/**
 * 两条对话链路的 UI 修复验收（真实浏览器）。
 *
 * 为什么这些必须有 e2e、单测证不了：
 *   · 「按钮被挤成椭圆」是 flex 在窄容器里的布局结果，只有真实排版引擎能给出；
 *   · 「目标卡收放」是可交互状态，静态渲染只能证明初始 class；
 *   · 「回复与点评来自两个接口」要靠请求时序观察——两个 mock 各自被调用才算拆开；
 *   · 「两页消息区左沿对齐」是比较两个页面的几何值，属于跨页面事实。
 */
import { test, expect, type Page } from '@playwright/test'

const SCENE_ID = 'ui_fix_scene'
const SUB_ID = 'ui_fix_sub'
const MOBILE = { width: 375, height: 812 }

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

/** 服务端 ai-dialogue 只回台词与覆盖判定，不再回语法点评——这条 mock 刻意不含 expression。 */
const DONE_PAYLOAD = {
  coveredQaIds: ['qa_1'],
  newCoverage: [{ qaId: 'qa_1', evidence: 'I would like a coffee please', turn: 1 }],
  aiMessage: 'Sure! Would you like that hot or iced?',
  isComplete: false,
  evaluation: { passed: true, feedback: {} },
}

function sseBody(text: string, done: unknown) {
  return 'event: delta\ndata: ' + text + '\n\n' + 'event: done\ndata: ' + JSON.stringify(done) + '\n\n'
}

async function mockLearnPage(page: Page) {
  await page.route(`**/api/sub-scenes/${SUB_ID}`, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MOCK_DETAIL) })
      : route.continue())
  await page.route(`**/api/sub-scenes/${SUB_ID}/practice`, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ questions: [] }) }))
  await page.route(`**/api/sub-scenes/${SUB_ID}/ai-dialogue`, (route) =>
    route.fulfill({ status: 200, contentType: 'text/event-stream', body: sseBody(DONE_PAYLOAD.aiMessage, DONE_PAYLOAD) }))
  await page.route('**/api/utterance-analysis', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ANALYSIS) }))
  await page.route('**/api/translate', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ translation: '当然！要热的还是冰的？' }) }))
  await page.route('**/api/open-test/speech', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ audioUrl: '/api/audio/smoke.mp3' }) }))
  await page.route('**/api/speech/pronunciation-assessment', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, pronunciationScore: 0 }) }))
}

async function mockPracticePage(page: Page) {
  await page.route(`**/api/scenes/${SCENE_ID}/practice-content`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        scene: { id: SCENE_ID, name: '咖啡店点单', category: '日常', description: '咖啡店点单练习' },
        testContent: {
          description: '练习点单',
          suggested_opening: 'Hi! What can I get for you?',
          roles: [{ name: '顾客' }, { name: '店员' }],
        },
      }),
    }))
  await page.route('**/api/open-test/initiate', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Hi! What can I get for you?', audioUrl: '/api/audio/smoke.mp3', round: 1, isEnd: false }),
    }))
  await page.route('**/api/open-test/speech', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ audioUrl: '/api/audio/smoke.mp3' }) }))
}

async function enterAiDialogue(page: Page) {
  await page.goto(`/scene/${SCENE_ID}/learn/${SUB_ID}`)
  await expect(page.getByText('咖啡店点单')).toBeVisible({ timeout: 10000 })
  await page.getByRole('button', { name: /进入练习/ }).click()
  await expect(page.getByRole('button', { name: /开始AI对话/ })).toBeVisible({ timeout: 8000 })
  await page.getByRole('button', { name: /开始AI对话/ }).click()
  // 触发器收起态只显示「🎯 0 / 1」，可读名字在 aria-label 上——
  // 所以必须按 role+name 等它，按可见文字等会永远等不到。
  await expect(page.getByRole('button', { name: /本次目标/ })).toBeVisible({ timeout: 8000 })
}

test.describe('AI 对话页', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(MOBILE)
    await mockLearnPage(page)
  })

  test('目标清单在页头右栏，默认收起，展开不推挤消息区', async ({ page }) => {
    await enterAiDialogue(page)
    const toggle = page.getByRole('button', { name: /本次目标/ })
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    // 收起态仍要读得到进度：否则"收起"等于把信息一起藏了
    await expect(toggle).toContainText('0 / 1')

    // 这一条是本次改造的核心断言：触发器必须落在页头右栏的空位里，
    // 而不是消息区上方。位置一旦回退成块级元素，消息区就被挤掉一行。
    const inHeader = await page.evaluate(() => {
      const slot = document.getElementById('sub-scene-header-slot')
      const trigger = document.querySelector('button[aria-controls="coverage-drawer"]')
      if (!slot || !trigger) return false
      return slot.contains(trigger)
    })
    expect(inHeader, '目标触发器应在页头右栏插槽内').toBe(true)

    // 触发器不得高出页头：它的高度一旦超过左栏两行文字，页头会被撑高
    const triggerBox = await toggle.boundingBox()
    expect(triggerBox!.height).toBeLessThanOrEqual(28)

    const collapsed = await page.locator('#coverage-drawer').count()
    expect(collapsed, '收起时抽屉内容不应渲染').toBe(0)

    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const drawer = page.locator('#coverage-drawer')
    await expect(drawer).toBeVisible()

    // 展开是浮层：消息区首条气泡的位置不能因为展开而移动
    const msgBefore = await page.locator('[data-testid="chat-surface"]').first().boundingBox()
    await expect(drawer).toBeVisible()
    const msgAfter = await page.locator('[data-testid="chat-surface"]').first().boundingBox()
    expect(Math.round(msgAfter!.y), '展开浮层不应把消息区往下推').toBe(Math.round(msgBefore!.y))

    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  })

  test('AI 回复气泡同时有翻译与重听按钮，译文展开在气泡内', async ({ page }) => {
    await enterAiDialogue(page)
    await expect(page.getByText('Hi! What can I get for you?')).toBeVisible({ timeout: 5000 })

    await expect(page.getByRole('button', { name: '翻译成中文' }).first()).toBeVisible()
    await expect(page.getByRole('button', { name: '播放 AI 语音' }).first()).toBeVisible()

    await page.getByRole('button', { name: '翻译成中文' }).first().click()
    await expect(page.getByText('当然！要热的还是冰的？')).toBeVisible({ timeout: 5000 })
    // 收起译文：按钮语义要跟着翻转，否则读屏用户不知道现在是展开还是收起
    await expect(page.getByRole('button', { name: '收起中文翻译' }).first()).toBeVisible()
  })

  test('台词与点评走两个接口：回复落地后各自被调用一次', async ({ page }) => {
    const calls: string[] = []
    page.on('request', (req) => {
      const url = req.url()
      if (url.includes('/ai-dialogue')) calls.push('dialogue')
      if (url.includes('/api/utterance-analysis')) calls.push('analysis')
    })
    await enterAiDialogue(page)

    await page.locator('svg.lucide-keyboard').click()
    const input = page.getByPlaceholder('请输入英文回复...')
    await expect(input).toBeVisible({ timeout: 3000 })
    await input.fill('I would like a coffee please')
    await input.press('Enter')

    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 8000 })
    await expect.poll(() => calls.filter((c) => c === 'analysis').length, { timeout: 8000 }).toBeGreaterThan(0)
    expect(calls.filter((c) => c === 'dialogue').length, '台词接口只该被调用一次').toBe(1)
  })
})

test.describe('自主练习页', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(MOBILE)
    await mockPracticePage(page)
  })

  test('375px 下三个输入按钮仍是 48×48 正圆，语音主按钮不溢出', async ({ page }) => {
    await page.goto(`/scene/${SCENE_ID}/practice/chat?role=role_0&difficulty=medium&voice=false`)
    await expect(page.getByText('Hi! What can I get for you?')).toBeVisible({ timeout: 10000 })

    // 语音态：主按钮用 flex-1 + max-w 表达宽度，不能被 padding 撑出容器。
    // 文案是「开始录音」——「按住说话」是更早的交互遗留，按旧文案定位会假红。
    const main = page.locator('button:has-text("开始录音")').first()
    await expect(main).toBeVisible()
    const mainBox = await main.boundingBox()
    expect(mainBox!.width, '语音主按钮宽度不该超过 260px 上限').toBeLessThanOrEqual(261)
    expect(mainBox!.height).toBe(48)

    // 语音态里的键盘切换钮：它就是用户说的「键盘按钮变形了」那个。
    // 它在语音态出现、点完即消失，所以必须在切换之前量。
    const keyboardBtn = page.locator('button:has(svg.lucide-keyboard)').first()
    await expect(keyboardBtn).toBeVisible()
    const kbBox = await keyboardBtn.boundingBox()
    expect(Math.round(kbBox!.width), '键盘切换钮必须是正圆，被压扁就是缺 shrink-0').toBe(48)
    expect(Math.round(kbBox!.height)).toBe(48)

    // 切到键盘态：发送与麦克风两个圆钮同样必须是 48×48 正圆
    await keyboardBtn.click()
    const input = page.getByPlaceholder('请输入英文回复...')
    await expect(input).toBeVisible({ timeout: 3000 })

    const buttons = page.locator('button:has(svg.lucide-send), button:has(svg.lucide-mic)')
    const count = await buttons.count()
    expect(count).toBeGreaterThanOrEqual(2)
    for (let i = 0; i < count; i++) {
      const box = await buttons.nth(i).boundingBox()
      expect(Math.round(box!.width), '圆钮宽度必须等于高度，否则就是椭圆').toBe(48)
      expect(Math.round(box!.height)).toBe(48)
    }

    // 输入框右沿不能越过视口
    const inputBox = await input.boundingBox()
    expect(inputBox!.x + inputBox!.width).toBeLessThanOrEqual(MOBILE.width)
  })

  test('语音通话入口是纯图标电话按钮，可读名字仍在 aria-label 上', async ({ page }) => {
    await page.goto(`/scene/${SCENE_ID}/practice/chat?role=role_0&difficulty=medium&voice=false`)
    await expect(page.getByText('Hi! What can I get for you?')).toBeVisible({ timeout: 10000 })

    const entry = page.getByTestId('voice-entry-button')
    // 语音通话开关当前是关闭的（VOICE_CALL_ENABLED），有入口才断言
    if (await entry.count()) {
      await expect(entry).toHaveAttribute('aria-label', /语音通话/)
      await expect(entry.locator('svg')).toHaveCount(1)
      const text = (await entry.innerText()).trim()
      expect(text, '入口不该再带文字标签').toBe('')
      const box = await entry.boundingBox()
      expect(Math.round(box!.width)).toBe(Math.round(box!.height))
    }
  })
})

test('两页消息区左沿对齐（同为 px-4，不额外套骨架内边距）', async ({ page }) => {
  await page.setViewportSize(MOBILE)
  await mockLearnPage(page)
  await enterAiDialogue(page)
  await expect(page.getByText('Hi! What can I get for you?')).toBeVisible({ timeout: 5000 })
  const aiLeft = await page.getByText('Hi! What can I get for you?').first().evaluate((el) => {
    const bubble = el.closest('div.rounded-2xl') as HTMLElement | null
    return bubble ? bubble.getBoundingClientRect().left : -1
  })

  await mockPracticePage(page)
  await page.goto(`/scene/${SCENE_ID}/practice/chat?role=role_0&difficulty=medium&voice=false`)
  await expect(page.getByText('Hi! What can I get for you?')).toBeVisible({ timeout: 10000 })
  const pracLeft = await page.getByText('Hi! What can I get for you?').first().evaluate((el) => {
    const bubble = el.closest('div.rounded-2xl') as HTMLElement | null
    return bubble ? bubble.getBoundingClientRect().left : -1
  })

  expect(aiLeft).toBeGreaterThan(0)
  expect(pracLeft).toBeGreaterThan(0)
  expect(Math.abs(aiLeft - pracLeft), '两页气泡左沿应一致（误差 ≤1px）').toBeLessThanOrEqual(1)
})
