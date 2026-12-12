/**
 * AI 回复「意图分析」（💡）的浏览器级验收（方案 §8）。
 *
 * 为什么这些必须是 e2e、单测证不了：
 *   · 「同一条点两次只发一次请求」是网络事实，只有真实浏览器的请求记录能证明；
 *   · 「流式中 / 开场白不给入口」依赖真实流式时序与真实首条消息；
 *   · 「撤销后新回复仍能正常分析」是跨组件（store 清理 + 消息真源）的联合结果；
 *   · 「面板在移动端不被 tabbar 吃掉点击」只有真实视口与真实层级能证。
 *
 * 覆盖对照（方案 §8 编号 → 本文件 test 标题中的 [n]）：
 *   1 AI 回复动作行含 💡、点开面板、摘要可见 / 2 同一条点两次只发一次请求 /
 *   3 注入 502 → 黄 ! → 重试成功开面板 / 4 流式中与开场白都没有 💡 /
 *   5 撤销 → 重说 → 新回复可正常打开面板（计数=2） / 6 角度组 ≥ 2 /
 *   7 练习页同构 / 8 移动端面板可被遮罩关闭（不被 tabbar 遮挡） /
 *   9 Esc 关闭并还原 body 滚动锁 / 10 多轮后请求体只带目标之前的历史、每条回复各一个入口 /
 *   11 先点 A（慢）再点 B（快）：A 晚到不顶掉 B / 12 剪贴板写入被拒时不亮「已复制」 /
 *   13 手风琴：同时只展开一个角度，默认展开第一个 / 14 下拉拖拽过阈值即关闭、不过阈值回弹 /
 *   15 朗读按钮真的发起一次 TTS 合成 / 16 快速发送必须二次确认，确认后进入对话并关面板 /
 *   17 抽屉真的从边缘滑入滑出（挂载瞬间在屏幕外、关闭先播退场再卸载）。
 *
 * 两处明确的覆盖边界（写在这里，避免被误读成漏测）：
 *   · fail-closed（forget 后晚到响应不写回）在浏览器层证不了——撤销后原 id 连按钮
 *     一起消失，新回复是新 id，计数无法区分「有没有 forget」。它由
 *     tests/unit/chat/reply-intent-store.test.ts 钉住，本文件不伪造。
 *   · 「模型只出 1 个角度」是模型侧质量，不是界面契约：angles<2 的闸门在单测里，
 *     这里只断言「角度组 ≥ 2」的结构，不断言具体文案。
 */
import { test, expect, type Page, type Route } from '@playwright/test'

const SCENE_ID = 'intent_scene'
const SUB_ID = 'intent_sub'
const MOBILE = { width: 375, height: 812 }
const PRACTICE_URL = `/scene/${SCENE_ID}/practice/chat?role=role_0&difficulty=medium&voice=false`
const INPUT_PLACEHOLDER = '请输入英文回复...'
const OPENING = 'Hi! What can I get for you?'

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
      triggerText: OPENING,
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
  ],
}

/** 一句用户台词 → AI 回复（AI 对话页）。 */
const AI_REPLIES: Record<string, { text: string; covered: string[] }> = {
  'I would like a coffee please': { text: 'Sure! Would you like that hot or iced?', covered: ['qa_1'] },
  'Hot please': { text: 'Great, one hot coffee coming up.', covered: ['qa_1', 'qa_2'] },
}

const PRACTICE_REPLIES: Record<string, string> = {
  'I would like a coffee please': 'Sure! Would you like that hot or iced?',
  'Hot please': 'Great, one hot coffee.',
}

/**
 * 意图分析的成功响应：照**服务端出参**（route 已用 parseReplyIntent 回填 title/hint），
 * 不是照模型原始出参 RawReplyIntent。两者差一个字段就是契约漂移：
 * 少了 title/hint，面板的角度标题行会渲染成一行空白（只有箭头），
 * 而 E2E 只断言 aria-expanded 时完全看不出来。
 */
const INTENT = {
  aiTranslation: '您要热的还是冰的？',
  summary: { tag: '是非问句', line: '他在等你确认温度。潜台词是「我马上就能做」。' },
  angles: [
    {
      key: 'direct',
      title: '直接回答',
      hint: '正面给出对方要的信息，最快解开这个问题',
      examples: [{ text: 'Hot, please.', translation: '热的，谢谢。' }],
    },
    {
      key: 'confirm',
      title: '确认澄清',
      hint: '先复述确认对方要什么再答，指令含糊或没听清时用',
      examples: [
        { text: 'Do you mean for here?', translation: '你是指在这儿喝吗？' },
        { text: 'Sorry, hot or iced?', translation: '抱歉，热的还是冰的？' },
      ],
    },
    {
      key: 'expand',
      title: '补充展开',
      hint: '在答案上多给一点，让对方有话可接',
      examples: [{ text: 'Hot, with oat milk if you have it.', translation: '热的，有燕麦奶的话加燕麦奶。' }],
    },
  ],
}

function sse(event: string, data: unknown): string {
  return 'event: ' + event + '\ndata: ' + (typeof data === 'string' ? data : JSON.stringify(data)) + '\n\n'
}

/** AI 对话页：按用户台词回台词与覆盖；可注入失败、或延迟返回。 */
function aiDialogueHandler(options: {
  failOnCall?: number
  before?: () => Promise<void>
} = {}): (route: Route) => Promise<void> {
  let calls = 0
  return async (route) => {
    calls += 1
    if (options.before) await options.before()
    if (options.failOnCall === calls) {
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'mock 500' }) })
      return
    }
    const body = route.request().postDataJSON() as { userMessage?: string }
    const key = String(body.userMessage ?? '').trim()
    const reply = AI_REPLIES[key] ?? { text: 'Okay, please go on.', covered: [] }
    const done = {
      coveredQaIds: reply.covered,
      newCoverage: reply.covered.map((qaId) => ({ qaId, evidence: key, turn: 1 })),
      aiMessage: reply.text,
      isComplete: false,
      evaluation: { passed: true, feedback: {} },
    }
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: sse('delta', reply.text) + sse('done', done),
    })
  }
}

/** 自主练习：按最后一句用户台词回台词。 */
function practiceContinueHandler(options: { before?: () => Promise<void> } = {}): (route: Route) => Promise<void> {
  return async (route) => {
    if (options.before) await options.before()
    const body = route.request().postDataJSON() as {
      conversation?: Array<{ role: string; content: string }>
      round?: number
    }
    const conversation = body.conversation ?? []
    const lastUser = [...conversation].reverse().find((m) => m.role === 'user')
    const key = String(lastUser?.content ?? '').trim()
    const reply = PRACTICE_REPLIES[key] ?? 'Okay, please go on.'
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body:
        sse('delta', reply) +
        sse('done', { message: reply, isEnd: false, isComplete: false, round: body.round ?? 1 }),
    })
  }
}

/** 意图分析接口：可注入第 N 次失败、或延迟返回。 */
function intentHandler(options: {
  failOnCall?: number
  before?: () => Promise<void>
  calls?: { value: number }
} = {}): (route: Route) => Promise<void> {
  let calls = 0
  return async (route) => {
    calls += 1
    if (options.calls) options.calls.value = calls
    if (options.before) await options.before()
    if (options.failOnCall === calls) {
      await route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'mock 502' }) })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(INTENT) })
  }
}

async function mockLearnPage(page: Page, overrides: { aiDialogue?: (route: Route) => Promise<void> } = {}) {
  await page.route(`**/api/sub-scenes/${SUB_ID}`, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MOCK_DETAIL) })
      : route.continue(),
  )
  await page.route(`**/api/sub-scenes/${SUB_ID}/practice`, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ questions: [] }) }),
  )
  await page.route(`**/api/sub-scenes/${SUB_ID}/ai-dialogue`, overrides.aiDialogue ?? aiDialogueHandler())
  await page.route('**/api/utterance-analysis', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'utt_1', evaluated: true, status: 'pass' }) }),
  )
  await page.route('**/api/translate', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ translation: '当然！要热的还是冰的？' }) }),
  )
  await page.route('**/api/open-test/speech', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ audioUrl: '/api/audio/smoke.mp3' }) }),
  )
  await page.route('**/api/speech/pronunciation-assessment', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, pronunciationScore: 0 }) }),
  )
}

async function mockPracticePage(page: Page, overrides: { continue?: (route: Route) => Promise<void> } = {}) {
  await page.route(`**/api/scenes/${SCENE_ID}/practice-content`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        scene: { id: SCENE_ID, name: '咖啡店点单', category: '日常', description: '咖啡店点单练习' },
        testContent: {
          description: '练习点单',
          suggested_opening: OPENING,
          roles: [{ name: '顾客' }, { name: '店员' }],
        },
      }),
    }),
  )
  await page.route('**/api/open-test/initiate', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ message: OPENING, audioUrl: '/api/audio/smoke.mp3', round: 1, isEnd: false }),
    }),
  )
  await page.route('**/api/open-test/continue', overrides.continue ?? practiceContinueHandler())
  await page.route('**/api/utterance-analysis', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'utt_1', evaluated: true, status: 'pass' }) }),
  )
  await page.route('**/api/open-test/speech', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ audioUrl: '/api/audio/smoke.mp3' }) }),
  )
  await page.route('**/api/speech/pronunciation-assessment', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, pronunciationScore: 0 }) }),
  )
}

interface RequestRecord {
  url: string
  body: any
}

function trackRequests(page: Page): RequestRecord[] {
  const log: RequestRecord[] = []
  page.on('request', (request) => {
    if (request.method() !== 'POST') return
    let body: any = null
    try {
      body = request.postDataJSON()
    } catch {
      body = request.postData()
    }
    log.push({ url: request.url(), body })
  })
  return log
}

function countOf(log: RequestRecord[], keyword: string): number {
  return log.filter((entry) => entry.url.includes(keyword)).length
}

async function enterAiDialogue(page: Page) {
  await page.goto(`/scene/${SCENE_ID}/learn/${SUB_ID}`)
  await expect(page.getByText('咖啡店点单')).toBeVisible({ timeout: 15000 })
  await page.getByRole('button', { name: /进入练习/ }).click()
  await expect(page.getByRole('button', { name: /开始AI对话/ })).toBeVisible({ timeout: 10000 })
  await page.getByRole('button', { name: /开始AI对话/ }).click()
  await expect(page.getByText(OPENING)).toBeVisible({ timeout: 10000 })
}

async function openPractice(page: Page) {
  await page.goto(PRACTICE_URL)
  await expect(page.getByText(OPENING)).toBeVisible({ timeout: 15000 })
}

/** 切到打字并发送一句；两个页面的输入栏是同一份实现。 */
async function sendText(page: Page, text: string) {
  const keyboard = page.locator('svg.lucide-keyboard')
  if (await keyboard.isVisible()) await keyboard.click()
  const input = page.getByPlaceholder(INPUT_PLACEHOLDER)
  await expect(input).toBeVisible({ timeout: 5000 })
  await input.fill(text)
  await input.press('Enter')
}

/**
 * 每条 AI 回复都带一个 💡，所以「分析这一条」= 点最后一个。
 * 直接用 getByTestId().click() 在多条回复时必然 strict mode violation（docs/05:1558 同款告诫）。
 */
function intentTriggerOfLast(page: Page) {
  return page.getByTestId('reply-intent-trigger').last()
}

async function undoLastTurn(page: Page) {
  await page.getByTestId('undo-turn-trigger').last().click()
  await expect(page.getByRole('dialog', { name: /撤销/ })).toBeVisible({ timeout: 5000 })
  await page.getByTestId('undo-turn-confirm').click()
  await expect(page.getByTestId('undo-turn-toast')).toBeVisible({ timeout: 5000 })
}

test.describe('AI 回复意图分析（💡）', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(MOBILE)
  })

  test('[1] AI 页：动作行含 💡，点开面板后意图摘要可见', async ({ page }) => {
    await mockLearnPage(page)
    await page.route('**/api/reply-intent', intentHandler())
    await enterAiDialogue(page)
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })

    const trigger = intentTriggerOfLast(page)
    await expect(trigger).toBeVisible({ timeout: 5000 })
    await trigger.click()

    await expect(page.getByTestId('reply-intent-sheet')).toBeVisible({ timeout: 8000 })
    await expect(page.getByTestId('reply-intent-summary')).toContainText('是非问句')
    await expect(page.getByTestId('reply-intent-summary')).toContainText('他在等你确认温度')
    // 原句 + 中文译文都要在面板里：用户核对「译文准不准」必须有原句可对照。
    const source = page.getByTestId('reply-intent-source')
    await expect(source).toContainText('Sure! Would you like that hot or iced?')
    await expect(page.getByTestId('reply-intent-source-zh')).toHaveText('您要热的还是冰的？')
    // 例句的中文意思跟在英文下面（同一块可复制区域里，译文不可点）。
    await expect(page.getByTestId('reply-intent-example-zh').first()).toHaveText('热的，谢谢。')
  })

  test('[2] 同一条点两次只发一次请求（第二次复用缓存）', async ({ page }) => {
    const log = trackRequests(page)
    await mockLearnPage(page)
    await page.route('**/api/reply-intent', intentHandler())
    await enterAiDialogue(page)
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })

    const trigger = intentTriggerOfLast(page)
    await trigger.click()
    await expect(page.getByTestId('reply-intent-sheet')).toBeVisible({ timeout: 8000 })
    expect(countOf(log, '/api/reply-intent')).toBe(1)

    await page.getByTestId('reply-intent-close').click()
    await expect(page.getByTestId('reply-intent-sheet')).toHaveCount(0)

    // 再点：结论已在 store 缓存里，直接开面板，不再发请求（重复计费就是从这里漏出去的）。
    await intentTriggerOfLast(page).click()
    await expect(page.getByTestId('reply-intent-sheet')).toBeVisible({ timeout: 5000 })
    expect(countOf(log, '/api/reply-intent')).toBe(1)
  })

  test('[3] 注入 502 → 按钮变黄 ! → 重试成功开面板', async ({ page }) => {
    const log = trackRequests(page)
    await mockLearnPage(page)
    await page.route('**/api/reply-intent', intentHandler({ failOnCall: 1 }))
    await enterAiDialogue(page)
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })

    await intentTriggerOfLast(page).click()
    // 失败必须说出来并可重试：只画一个黄点会被理解为「这句有问题」。
    const failed = page.getByRole('button', { name: '分析失败，点击重试' }).last()
    await expect(failed).toBeVisible({ timeout: 8000 })
    await expect(page.getByTestId('reply-intent-sheet')).toHaveCount(0)
    expect(countOf(log, '/api/reply-intent')).toBe(1)

    await failed.click()
    await expect(page.getByTestId('reply-intent-sheet')).toBeVisible({ timeout: 8000 })
    await expect(page.getByTestId('reply-intent-summary')).toContainText('是非问句')
    // 失败不进缓存：重试是真的又请求了一次。
    expect(countOf(log, '/api/reply-intent')).toBe(2)
  })

  test('[4] 流式生成中与开场白都没有 💡', async ({ page }) => {
    // 用一道闸把 AI 回复的响应按住，制造可断言的真实流式窗口。
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    await mockLearnPage(page, { aiDialogue: aiDialogueHandler({ before: () => gate }) })
    await page.route('**/api/reply-intent', intentHandler())
    await enterAiDialogue(page)

    // 开场白是首条 assistant：它不是「对你上一句的回应」，没有可接的话头。
    await expect(page.getByText(OPENING)).toBeVisible({ timeout: 10000 })
    await expect(page.getByTestId('reply-intent-trigger')).toHaveCount(0)

    await sendText(page, 'I would like a coffee please')
    // 流式中：回复还没定稿，此时分析只能分析半句话。
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toHaveCount(0)
    await expect(page.getByTestId('reply-intent-trigger')).toHaveCount(0)

    release()
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })
    // 定稿后入口出现（此时页面上只有这一条可分析的回复）。
    await expect(page.getByTestId('reply-intent-trigger')).toHaveCount(1, { timeout: 5000 })
  })

  test('[5] 撤销后重说：新回复可正常打开面板（计数=2）', async ({ page }) => {
    const log = trackRequests(page)
    await mockLearnPage(page)
    await page.route('**/api/reply-intent', intentHandler())
    await enterAiDialogue(page)
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })
    await intentTriggerOfLast(page).click()
    await expect(page.getByTestId('reply-intent-sheet')).toBeVisible({ timeout: 8000 })
    expect(countOf(log, '/api/reply-intent')).toBe(1)
    await page.getByTestId('reply-intent-close').click()

    await undoLastTurn(page)
    // 被撤销的那条连同它的 💡 一起消失；面板若还开着也会自己合上。
    await expect(page.getByTestId('reply-intent-sheet')).toHaveCount(0)
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toHaveCount(0)

    await page.getByPlaceholder(INPUT_PLACEHOLDER).press('Enter')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })
    await intentTriggerOfLast(page).click()
    await expect(page.getByTestId('reply-intent-sheet')).toBeVisible({ timeout: 8000 })
    // 新回复是新 id：一次新请求，计数 +1。
    expect(countOf(log, '/api/reply-intent')).toBe(2)
  })

  test('[6] 面板结构：角度组 ≥ 2，每组至少一句可复制的英文', async ({ page }) => {
    await mockLearnPage(page)
    await page.route('**/api/reply-intent', intentHandler())
    await enterAiDialogue(page)
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })
    await intentTriggerOfLast(page).click()
    await expect(page.getByTestId('reply-intent-sheet')).toBeVisible({ timeout: 8000 })

    // 只断言结构，不断言文案：文案是模型侧输出，会随 prompt 演进。
    const angles = page.getByTestId('reply-intent-angle')
    expect(await angles.count()).toBeGreaterThanOrEqual(2)
    // 手风琴默认只展开第一个角度，所以「每组至少一句」要逐组展开才数得到；
    // 直接数 chip 只能数到首组（v1.33 起，折叠态不在 DOM 里）。
    const toggles = page.getByTestId('reply-intent-angle-toggle')
    const total = await toggles.count()
    let chips = 0
    for (let i = 0; i < total; i += 1) {
      await toggles.nth(i).click()
      chips += await page.getByTestId('reply-intent-chip').count()
    }
    expect(chips).toBeGreaterThanOrEqual(2)
  })

  test('[7] 练习页同构：点 💡 也能开面板', async ({ page }) => {
    await mockPracticePage(page)
    await page.route('**/api/reply-intent', intentHandler())
    await openPractice(page)
    // 开场白同样不给入口。
    await expect(page.getByTestId('reply-intent-trigger')).toHaveCount(0)

    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })
    await intentTriggerOfLast(page).click()
    await expect(page.getByTestId('reply-intent-sheet')).toBeVisible({ timeout: 8000 })
    await expect(page.getByTestId('reply-intent-summary')).toContainText('是非问句')
  })

  test('[8] 移动端：点遮罩能关面板（不被 tabbar 遮挡）', async ({ page }) => {
    await mockLearnPage(page)
    await page.route('**/api/reply-intent', intentHandler())
    await enterAiDialogue(page)
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })
    await intentTriggerOfLast(page).click()
    const sheet = page.getByTestId('reply-intent-sheet')
    await expect(sheet).toBeVisible({ timeout: 8000 })

    // 面板从底部升起：顶部那片是遮罩。点得动 = 层级压在 tabbar 之上（z-100）。
    await sheet.click({ position: { x: 10, y: 10 } })
    await expect(sheet).toHaveCount(0)
  })

  test('[9] Esc 关闭面板，并把 body 滚动锁还原', async ({ page }) => {
    await mockLearnPage(page)
    await page.route('**/api/reply-intent', intentHandler())
    await enterAiDialogue(page)
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })
    // 打开期间锁滚动是刻意的（读建议时不该串动底下气泡）；但锁必须能还原——
    // 写死 '' 而不是 prev，会让「本来就有别的层在管 overflow」的场景被清成可滚动。
    //
    // 基线必须在**面板挂载之前**人为设成非空：基线是 '' 时，「还原 prev」与
    // 「写死 ''」给出同一个结果，断言恒真、什么都证明不了。
    await page.evaluate(() => { document.body.style.overflow = 'auto' })
    await intentTriggerOfLast(page).click()
    const sheet = page.getByTestId('reply-intent-sheet')
    await expect(sheet).toBeVisible({ timeout: 8000 })
    expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden')
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
    // 写死 '' 会红：这里必须回到 'auto'。
    expect(await page.evaluate(() => document.body.style.overflow)).toBe('auto')
  })

  test('[10] 多轮之后：请求体只带目标之前的历史，且每条回复各有一个 💡', async ({ page }) => {
    const log = trackRequests(page)
    await mockLearnPage(page)
    await page.route('**/api/reply-intent', intentHandler())
    await enterAiDialogue(page)
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })
    await sendText(page, 'Hot please')
    await expect(page.getByText('Great, one hot coffee coming up.')).toBeVisible({ timeout: 10000 })

    // 两条可分析的回复 → 两个入口。这是「复数 testid」的直接证据。
    await expect(page.getByTestId('reply-intent-trigger')).toHaveCount(2)

    // 点第 1 条（不是最后一条）：历史里不该出现第 2 条 AI 回复，
    // 否则模型会拿「后来的事实」解释「当时那句话」，分析结论必然错位。
    await page.getByTestId('reply-intent-trigger').first().click()
    await expect(page.getByTestId('reply-intent-sheet')).toBeVisible({ timeout: 8000 })

    const body = log.filter((e) => e.url.includes('/api/reply-intent')).at(-1)?.body as {
      aiText: string
      history: { role: string; content: string }[]
    }
    expect(body.aiText).toBe('Sure! Would you like that hot or iced?')
    expect(body.history.map((m) => m.content)).not.toContain('Great, one hot coffee coming up.')
    expect(body.history.map((m) => m.content)).not.toContain('Sure! Would you like that hot or iced?')
    // 开场白与那句用户发言都在：窗口两端保留（开场白交代身份，末尾交代聊到哪）。
    expect(body.history.map((m) => m.content)).toContain(OPENING)
    expect(body.history.map((m) => m.content)).toContain('I would like a coffee please')
  })

  test('[11] 先点 A（慢）再点 B（快）：A 晚到不得顶掉 B 的面板', async ({ page }) => {
    // 竞态现场：面板显示哪一条必须由「最后点的是哪条」决定，不是「谁先回来」。
    // 用 aiText 区分两次请求，才能证明面板里显示的确实是 B 的结论。
    await mockLearnPage(page)
    await page.route('**/api/reply-intent', async (route) => {
      const body = route.request().postDataJSON() as { aiText: string }
      const isSlow = body.aiText.includes('iced')
      if (isSlow) await new Promise((r) => setTimeout(r, 2500))
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          summary: { tag: isSlow ? 'A的标签' : 'B的标签', line: isSlow ? 'A 的潜台词' : 'B 的潜台词' },
          angles: INTENT.angles,
        }),
      })
    })
    await enterAiDialogue(page)
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })
    await sendText(page, 'Hot please')
    await expect(page.getByText('Great, one hot coffee coming up.')).toBeVisible({ timeout: 10000 })
    await expect(page.getByTestId('reply-intent-trigger')).toHaveCount(2)

    // A = 第 1 条（慢），B = 第 2 条（快）。先点 A 让它进入在途。
    await page.getByTestId('reply-intent-trigger').first().click()
    await expect(page.getByTestId('reply-intent-sheet')).toHaveCount(0)
    await page.getByTestId('reply-intent-trigger').last().click()

    // B 先回来：面板开在 B。
    await expect(page.getByTestId('reply-intent-sheet')).toBeVisible({ timeout: 8000 })
    await expect(page.getByTestId('reply-intent-summary')).toContainText('B的标签')

    // 等到 A 的 2.5s 响应真的回来之后，面板必须还是 B——这正是守卫存在的意义。
    await page.waitForTimeout(3000)
    await expect(page.getByTestId('reply-intent-sheet')).toBeVisible()
    await expect(page.getByTestId('reply-intent-summary')).toContainText('B的标签')
    await expect(page.getByTestId('reply-intent-summary')).not.toContainText('A的标签')
  })

  test('[12] 剪贴板写入被拒时不亮「已复制」，成功后才有反馈', async ({ page }) => {
    // 缺陷现场：clipboard.writeText 返回 Promise，非安全上下文里是 reject 而不是 throw，
    // try/catch 接不到——旧写法照样打出「已复制」，用户粘出上一句旧内容只会怀疑自己点错了。
    // 这条用例把 writeText 换成可控 Promise，才能证明「亮不亮」取决于写入结果而不是点击。
    await page.addInitScript(() => {
      const w = window as unknown as { __clipFail: boolean }
      w.__clipFail = true
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: () => (w.__clipFail ? Promise.reject(new Error('denied')) : Promise.resolve()),
        },
      })
    })
    await mockLearnPage(page)
    await page.route('**/api/reply-intent', intentHandler())
    await enterAiDialogue(page)
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })
    await intentTriggerOfLast(page).click()
    await expect(page.getByTestId('reply-intent-sheet')).toBeVisible({ timeout: 8000 })

    const copiedHint = page.getByText('已复制，去输入框粘贴吧')
    const chip = page.getByTestId('reply-intent-chip').first()

    await chip.click()
    // 给 rejection 一个明确的窗口，然后用**瞬时**断言：`toHaveCount(0)` 会一直重试到
    // 默认 5s 超时，而 1.5s 自清正好落在窗口内——旧实现也能「等到变成 0」而通过。
    // 这条用例要证明的是「点击后从未亮过」，只有取某一刻的 count 才能证明。
    await page.waitForTimeout(400)
    expect(await copiedHint.count()).toBe(0)
    expect(await chip.getAttribute('aria-label')).toMatch(/^复制这句话/)

    // 放开剪贴板：同一次会话里再点，反馈必须出现——证明上一步的「不亮」不是按钮坏了。
    await page.evaluate(() => {
      ;(window as unknown as { __clipFail: boolean }).__clipFail = false
    })
    await chip.click()
    await expect(copiedHint).toBeVisible({ timeout: 3000 })
    // 1.5s 自清：反馈是瞬时的，不该永久挂在句子上。
    await expect(copiedHint).toHaveCount(0, { timeout: 4000 })
  })

  test('[13] 手风琴：默认展开第一个角度，点开第二个时第一个收起', async ({ page }) => {
    await mockLearnPage(page)
    await page.route('**/api/reply-intent', intentHandler())
    await enterAiDialogue(page)
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })
    await intentTriggerOfLast(page).click()
    await expect(page.getByTestId('reply-intent-sheet')).toBeVisible({ timeout: 8000 })

    const toggles = page.getByTestId('reply-intent-angle-toggle')
    // 默认展开第一个：不展开会让这一屏退化成四个标题，用户得先猜哪个是自己要的。
    await expect(toggles.first()).toHaveAttribute('aria-expanded', 'true')
    await expect(toggles.nth(1)).toHaveAttribute('aria-expanded', 'false')
    // 标题行必须有字：title 来自服务端回填，缺了会渲染成「只有箭头的一行空白」，
    // 而 aria-expanded 断言对这种情况完全免疫——所以这里钉文案。
    await expect(toggles.first()).toContainText('直接回答')
    await expect(toggles.first()).toContainText('正面给出对方要的信息')
    // 首组只有一句（INTENT.angles[0].examples 长度 1）。
    expect(await page.getByTestId('reply-intent-chip').count()).toBe(1)
    // 每句都带一行中文：展开一组就该有几句译文（折叠态不在 DOM 里）。
    expect(await page.getByTestId('reply-intent-example-zh').count()).toBe(1)

    await toggles.nth(1).click()
    // 手风琴的判据不是「第二个开了」，而是「第一个同时关了」——两者都开就不是手风琴。
    await expect(toggles.nth(1)).toHaveAttribute('aria-expanded', 'true')
    await expect(toggles.first()).toHaveAttribute('aria-expanded', 'false')
    // confirm 组有两句：折叠态不在 DOM 里，数量就是展开那组的句数。
    expect(await page.getByTestId('reply-intent-chip').count()).toBe(2)

    // 再点自己 = 收起（允许全收起：用户可能只想扫一眼标题）。
    await toggles.nth(1).click()
    await expect(toggles.nth(1)).toHaveAttribute('aria-expanded', 'false')
    expect(await page.getByTestId('reply-intent-chip').count()).toBe(0)
  })

  test('[14] 下拉拖拽：过阈值关闭，不过阈值回弹且面板仍在', async ({ page }) => {
    await mockLearnPage(page)
    await page.route('**/api/reply-intent', intentHandler())
    await enterAiDialogue(page)
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })
    await intentTriggerOfLast(page).click()
    const sheet = page.getByTestId('reply-intent-sheet')
    await expect(sheet).toBeVisible({ timeout: 8000 })

    // 只画一根拖拽条、拉下去却什么都不发生，比不画更糟——这条用例钉的是「真的能拉」。
    //
    // 取坐标前必须等入场动画结束：抽屉从 translateY(100%) 滑上来，
    // 动画期间 toBeVisible 仍然为真（元素有尺寸、不透明，只是在视口外），
    // 此时取到的 boundingBox 是屏幕下方那个位置，鼠标按下根本落不到拖拽区上。
    await expect(page.locator('[data-phase]')).toHaveAttribute('data-phase', 'open')
    const drag = page.getByTestId('reply-intent-drag')
    const box = (await drag.boundingBox())!
    const startX = box.x + box.width / 2
    const startY = box.y + box.height / 2

    // 小位移（20px，且慢）必须回弹：否则轻轻一碰就关，面板根本读不完。
    await page.mouse.move(startX, startY)
    await page.mouse.down()
    await page.mouse.move(startX, startY + 20, { steps: 6 })
    await page.waitForTimeout(120)
    await page.mouse.up()
    await expect(sheet).toBeVisible()
    expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden')

    // 回弹是动画，不是瞬间归位：必须等它settle再取坐标。
    // 否则按下点会落在「抽屉已经让开的那 20px」上——那是遮罩，
    // 于是这次按压根本进不到拖拽区，表现为「拖了没反应」（第一版就是这样红的）。
    const dialog = page.locator('[data-phase]')
    await expect
      .poll(() => dialog.evaluate((el) => getComputedStyle(el).transform))
      .toMatch(/matrix\(1, 0, 0, 1, 0, 0\)|none/)
    const settled = (await drag.boundingBox())!

    // 过阈值（120px）松手即关闭。
    await page.mouse.move(settled.x + settled.width / 2, settled.y + settled.height / 2)
    await page.mouse.down()
    await page.mouse.move(settled.x + settled.width / 2, settled.y + settled.height / 2 + 120, { steps: 10 })
    await page.mouse.up()
    await expect(sheet).toHaveCount(0)
  })

  test('[17] 抽屉是真的从边缘滑入滑出，不是直接浮现', async ({ page }) => {
    // 「假抽屉」的判据不是「有没有那根拖拽条」，而是**挂载瞬间在不在最终位置**。
    // 直接出现在最终位置 = 一张贴图；从屏幕外滑上来才是抽屉。
    await mockLearnPage(page)
    await page.route('**/api/reply-intent', intentHandler())
    await enterAiDialogue(page)
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })

    const sheet = page.getByTestId('reply-intent-sheet')
    const dialog = page.locator('[data-phase]')

    // 相位序列用 MutationObserver 记，不靠「点完立刻读一次」。
    // 入场只有 260ms，读一次是抢帧：慢一点读到 open 就误判「没有 enter」，
    // 快一点又可能读到挂载前的空集合。观测记录的是**发生过什么**，与轮询时机无关。
    await page.evaluate(() => {
      const w = window as unknown as { __phaseLog: string[] }
      w.__phaseLog = []
      const push = (v: string | null) => {
        if (v && w.__phaseLog[w.__phaseLog.length - 1] !== v) w.__phaseLog.push(v)
      }
      new MutationObserver((records) => {
        for (const r of records) {
          // 属性变更：enter → open → exit。
          if (r.type === 'attributes') push((r.target as HTMLElement).getAttribute('data-phase'))
          // 挂载：元素带着 data-phase="enter" 一起插进 DOM，这**不是**属性变更，
          // 只挂 attributes 的话初始相位永远记不到，日志第一条就成了 open。
          if (r.type === 'childList') {
            for (const n of Array.from(r.addedNodes)) {
              if (!(n instanceof HTMLElement)) continue
              push(n.getAttribute('data-phase'))
              for (const c of Array.from(n.querySelectorAll('[data-phase]'))) {
                push(c.getAttribute('data-phase'))
              }
            }
          }
        }
      }).observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['data-phase'],
      })
    })

    await intentTriggerOfLast(page).click()
    await expect(sheet).toBeVisible({ timeout: 8000 })
    await expect(dialog).toHaveAttribute('data-phase', 'open', { timeout: 2000 })

    // 入场：挂载时是 enter（在屏幕外），随后才 open（就位）。缺 enter 就是「贴图直接出现」。
    const phaseLog = await page.evaluate(
      () => (window as unknown as { __phaseLog: string[] }).__phaseLog,
    )
    expect(phaseLog[0]).toBe('enter')
    expect(phaseLog).toContain('open')
    expect(phaseLog.indexOf('enter')).toBeLessThan(phaseLog.indexOf('open'))
    // 入场必须真的位移过：transition 上写着 transform + 非零时长（否则 enter/open 只是改属性不产生动画）。
    const transition = await dialog.evaluate((el) => getComputedStyle(el).transition)
    expect(transition).toContain('transform')
    expect(transition).not.toContain('0s')
    // 就位后位移归零（拖拽会把 dragY 叠上去，所以这里读的是基线）。
    await expect
      .poll(() => dialog.evaluate((el) => getComputedStyle(el).transform))
      .toMatch(/matrix\(1, 0, 0, 1, 0, 0\)|none/)

    // 退场：点关闭后先播动画（仍挂载、phase=exit），播完才卸载。
    await page.getByTestId('reply-intent-close').click()
    await expect(dialog).toHaveAttribute('data-phase', 'exit')
    await expect(sheet).toHaveCount(0, { timeout: 3000 })
    const exitLog = await page.evaluate(
      () => (window as unknown as { __phaseLog: string[] }).__phaseLog,
    )
    expect(exitLog[exitLog.length - 1]).toBe('exit')
  })

  test('[15] 朗读按钮：点击真的发起一次 TTS 合成', async ({ page }) => {
    // 「点了有没有声音」在无头浏览器里证不了（音频设备不存在），但「有没有去合成」证得了，
    // 而那正是这条按钮最容易坏的一环：回调没接上时按钮亮着、一个请求都不发。
    const log = trackRequests(page)
    await mockLearnPage(page)
    await page.route('**/api/reply-intent', intentHandler())
    await enterAiDialogue(page)
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })
    await intentTriggerOfLast(page).click()
    await expect(page.getByTestId('reply-intent-sheet')).toBeVisible({ timeout: 8000 })

    const speakBtn = page.getByTestId('reply-intent-speak').first()
    await expect(speakBtn).toBeVisible()
    // 基线不能写死 0：开场白与流式朗读本身就会打这个接口（实测点击前已有 5 次）。
    // 要证的是「这一次点击带来了新的一次合成」，所以比较增量。
    const before = countOf(log, '/api/open-test/speech')
    await speakBtn.click()
    await expect
      .poll(() => countOf(log, '/api/open-test/speech'), { timeout: 8000 })
      .toBeGreaterThan(before)
  })

  test('[16] 快速发送：必须二次确认，确认后进入对话并关闭面板', async ({ page }) => {
    const log = trackRequests(page)
    await mockLearnPage(page)
    await page.route('**/api/reply-intent', intentHandler())
    await enterAiDialogue(page)
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })
    await intentTriggerOfLast(page).click()
    const sheet = page.getByTestId('reply-intent-sheet')
    await expect(sheet).toBeVisible({ timeout: 8000 })

    // 基线不能写死 0：第一轮用户发言本身已经打过一次 /ai-dialogue。
    const turnsBefore = countOf(log, '/ai-dialogue')
    const sendBtn = page.getByTestId('reply-intent-send').first()
    await sendBtn.click()
    const dialog = page.getByTestId('reply-intent-send-dialog')
    await expect(dialog).toBeVisible()
    // 确认层里必须能看见将要发出的原句：只写「发送这句话？」等于让用户盲签。
    await expect(dialog).toContainText('Hot, please.')

    // 取消：什么都不发，面板仍在（一次误触不该丢一句话）。
    await page.getByTestId('reply-intent-send-cancel').click()
    await expect(dialog).toHaveCount(0)
    await expect(sheet).toBeVisible()
    expect(countOf(log, '/ai-dialogue')).toBe(turnsBefore)

    // 确认：这句话成为用户发言，面板收起（接下来要看的是 AI 怎么回）。
    await sendBtn.click()
    await page.getByTestId('reply-intent-send-confirm').click()
    await expect(sheet).toHaveCount(0)
    await expect(page.getByText('Hot, please.')).toBeVisible({ timeout: 8000 })
    // AI 对话页走的是 /ai-dialogue（/open-test/continue 是自主练习页的端点）。
    await expect
      .poll(() => countOf(log, '/ai-dialogue'), { timeout: 8000 })
      .toBeGreaterThanOrEqual(1)
  })
})

