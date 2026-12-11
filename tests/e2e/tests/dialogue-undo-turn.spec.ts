/**
 * 撤销上一轮 / 重新生成 的浏览器级验收（方案 10.4）。
 *
 * 为什么这些必须是 e2e、单测证不了：
 *   · 「撤销本身 0 请求」是网络事实，只有真实浏览器的请求记录能证明；
 *   · 「撤销后重新生成只发一次」要观察时序与请求体，不是组件内部状态；
 *   · 「晚到的分析/延迟播放不再落地」依赖真实定时器与真实 fetch 回调；
 *   · 「轮次、覆盖、摘要、输入栏在撤销后同时回退」是跨组件的联合结果。
 *
 * 覆盖对照（方案 10.4 编号 → 本文件 test 标题中的 [n]）：
 *   1 练习文本撤销 / 2 AI 撤销与覆盖回退 / 2b 完成态摘要撤销 / 3 撤销到开场白 /
 *   4 生成中禁用 / 5 报告锁定 / 6 分析晚到（AI、练习各一条）/ 7 通话中禁用 /
 *   8 轮次上限撤销 / 9 草稿替换提示 / 10 失败轮（M1/M13/M21）/
 *   11 撤销后不再起播（M3/M11）/ 12a AI 重生成失败 / 12b 练习重生成失败 /
 *   13 请求体断言 / 14 正常发送双击（M18）/
 *   15 撤销后改手动发送，Toast 与「直接重新生成」必须失效（R1 回归；练习 + AI 各一条）/
 *   17 点「直接重新生成」后输入框必须清空（残留草稿会让回车静默多发一轮；练习 + AI 各一条）/
 *   16 Toast 5 秒窗口到期自动收起，但原话仍留在输入框（PRD §6.4）/
 *   18 撤销入口挂在「我说的那一句」的动作行里，与分析并排 /
 *   19 任意轮次撤销：点第 k 轮的入口 → 第 k 轮及之后全部消失、覆盖不回流、
 *      回填第 k 轮原话、重生成请求体不带被删轮次（练习 + AI 各一条）。
 *      「一起消失几轮」必须写在确认层文案里——点的是第 2 轮，删的却是 2–3 轮。
 *
 * 一处明确的覆盖边界（写在这里，避免被误读成漏测）：方案 10.4 的「aborted 轮」
 * 在浏览器层没有可达路径——页面不暴露中止按钮，abort 只发生在卸载时，卸载后
 * 已无可断言的界面。因此 aborted 轮的账本/覆盖语义由
 * tests/unit/scene-learning/conversation-store-undo.test.ts 与
 * tests/unit/chat/coverage-ledger.test.ts 覆盖，本文件不伪造。
 */
import { test, expect, type Page, type Route } from '@playwright/test'

const SCENE_ID = 'undo_scene'
const SUB_ID = 'undo_sub'
const MOBILE = { width: 375, height: 812 }
const PRACTICE_URL = `/scene/${SCENE_ID}/practice/chat?role=role_0&difficulty=medium&voice=false`
const INPUT_PLACEHOLDER = '请输入英文回复...'
/** AI 页流失败时的兜底台词，与 AIDialogueStage 的 FALLBACK_LINE 一致。 */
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
  ],
}

/** 一句用户台词 → AI 回复（AI 对话页）。 */
const AI_REPLIES: Record<string, { text: string; covered: string[] }> = {
  'I would like a coffee please': { text: 'Sure! Would you like that hot or iced?', covered: ['qa_1'] },
  'Hot please': { text: 'Great, one hot coffee coming up.', covered: ['qa_1', 'qa_2'] },
}

/** 自主练习的固定轮次台词与回复（上限 7 轮，够跑完成态）。 */
const PRACTICE_ROUNDS: Array<{ text: string; reply: string }> = [
  { text: 'I would like a coffee please', reply: 'Sure! Would you like that hot or iced?' },
  { text: 'Hot please', reply: 'Great, one hot coffee.' },
  { text: 'With oat milk', reply: 'Oat milk, noted.' },
  { text: 'No sugar', reply: 'No sugar, got it.' },
  { text: 'Medium size', reply: 'Medium size it is.' },
  { text: 'Thanks a lot', reply: 'You are welcome!' },
  { text: 'That is all', reply: 'All set, enjoy!' },
]
const PRACTICE_REPLIES: Record<string, string> = Object.fromEntries(
  PRACTICE_ROUNDS.map((round) => [round.text, round.reply]),
)

const ANALYSIS = {
  id: 'utt_1',
  userText: 'I would like a coffee please',
  semanticPass: true,
  reason: '点单目的达成',
  expression: { correct: true, natural: true, appropriate: true },
  evaluated: true,
  status: 'pass',
}

function sse(event: string, data: unknown): string {
  return 'event: ' + event + '\ndata: ' + (typeof data === 'string' ? data : JSON.stringify(data)) + '\n\n'
}

/** AI 对话页：按用户台词回台词与覆盖；可注入第 N 次失败、或延迟返回。 */
function aiDialogueHandler(options: {
  failOnCall?: number
  completeOnSecond?: boolean
  before?: () => Promise<void>
} = {}): (route: Route) => Promise<void> {
  let calls = 0
  return async (route) => {
    calls += 1
    if (options.before) await options.before()
    if (options.failOnCall === calls) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'mock 500' }),
      })
      return
    }
    const body = route.request().postDataJSON() as { userMessage?: string }
    const key = String(body.userMessage ?? '').trim()
    const reply = AI_REPLIES[key] ?? { text: 'Okay, please go on.', covered: [] }
    const done = {
      coveredQaIds: reply.covered,
      newCoverage: reply.covered.map((qaId) => ({ qaId, evidence: key, turn: 1 })),
      aiMessage: reply.text,
      isComplete: options.completeOnSecond === true && key === 'Hot please',
      evaluation: { passed: true, feedback: {} },
    }
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: sse('delta', reply.text) + sse('done', done),
    })
  }
}

/** 自主练习：按最后一句用户台词回台词；可注入第 N 次失败、或延迟返回。 */
function practiceContinueHandler(options: {
  failOnCall?: number
  before?: () => Promise<void>
} = {}): (route: Route) => Promise<void> {
  let calls = 0
  return async (route) => {
    calls += 1
    if (options.before) await options.before()
    if (options.failOnCall === calls) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'mock 500' }),
      })
      return
    }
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

async function mockLearnPage(
  page: Page,
  overrides: { aiDialogue?: (route: Route) => Promise<void> } = {},
) {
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
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ audioUrl: '/api/audio/smoke.mp3' }) }),
  )
  await page.route('**/api/speech/pronunciation-assessment', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, pronunciationScore: 0 }) }),
  )
}

async function mockPracticePage(
  page: Page,
  overrides: { continue?: (route: Route) => Promise<void> } = {},
) {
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
    }),
  )
  await page.route('**/api/open-test/initiate', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Hi! What can I get for you?', audioUrl: '/api/audio/smoke.mp3', round: 1, isEnd: false }),
    }),
  )
  await page.route('**/api/open-test/continue', overrides.continue ?? practiceContinueHandler())
  await page.route('**/api/utterance-analysis', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ANALYSIS) }),
  )
  await page.route('**/api/open-test/speech', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ audioUrl: '/api/audio/smoke.mp3' }) }),
  )
  await page.route('**/api/speech/pronunciation-assessment', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, pronunciationScore: 0 }) }),
  )
}

/** 请求记录：只关心业务 POST，按 url 关键字过滤。 */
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
  // AI 阶段由 AI 先说第一句；此时还没有用户发言，撤销入口尚未出现
  // （它挂在「我说的最后一句」的动作行里）。等开场白落地即可。
  await expect(page.getByText('Hi! What can I get for you?')).toBeVisible({ timeout: 10000 })
}

async function openPractice(page: Page) {
  await page.goto(PRACTICE_URL)
  await expect(page.getByText('Hi! What can I get for you?')).toBeVisible({ timeout: 15000 })
  // 入口挂在「我说的最后一句」的动作行里：开场白阶段没有用户发言，
  // 也就没有入口。这里只等页面就绪，入口由各用例在自己发过言之后再断言。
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
 * 每一条用户气泡都带一个撤销入口，所以「撤销最后一轮」= 点最后一个。
 *
 * 用 entryForTurn 而不是 nth(-1)：多轮撤销的用例需要点中间那一轮，
 * 而「第几轮」是页面上唯一稳定的坐标（气泡顺序会随渲染批次变化）。
 */
function undoEntryForTurn(page: Page, turnIndex: number) {
  return page.getByTestId('undo-turn-trigger').nth(turnIndex - 1)
}

async function undoLastTurn(page: Page) {
  const entries = page.getByTestId('undo-turn-trigger')
  await entries.last().click()
  await expect(page.getByRole('dialog', { name: /撤销/ })).toBeVisible({ timeout: 5000 })
  await page.getByTestId('undo-turn-confirm').click()
  await expect(page.getByTestId('undo-turn-toast')).toBeVisible({ timeout: 5000 })
}

/** 练习页跑到轮次上限（默认 7），用于完成态/报告锁定两条用例。 */
async function playToRoundLimit(page: Page) {
  for (const round of PRACTICE_ROUNDS) {
    await sendText(page, round.text)
    await expect(page.getByText(round.reply)).toBeVisible({ timeout: 10000 })
  }
  await expect(page.getByRole('button', { name: '提交评测' })).toBeVisible({ timeout: 10000 })
}

test.describe('撤销上一轮（AI 对话 / 自主练习）', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(MOBILE)
  })

  test('[1] 练习文本撤销：消息回退、轮次回退、原话回填、撤销本身 0 请求', async ({ page }) => {
    const log = trackRequests(page)
    await mockPracticePage(page)
    await openPractice(page)
    await sendText(page, PRACTICE_ROUNDS[0].text)
    await expect(page.getByText(PRACTICE_ROUNDS[0].reply)).toBeVisible({ timeout: 10000 })
    await sendText(page, PRACTICE_ROUNDS[1].text)
    await expect(page.getByText(PRACTICE_ROUNDS[1].reply)).toBeVisible({ timeout: 10000 })
    await expect(page.getByText('第 3 / 7 轮')).toBeVisible()

    const before = countOf(log, '/api/open-test/continue')
    expect(before).toBe(2)

    await undoLastTurn(page)

    // 撤销是纯本地操作：过程中一条 continue 都不该发出。
    expect(countOf(log, '/api/open-test/continue')).toBe(before)
    await expect(page.getByText('第 2 / 7 轮')).toBeVisible()
    await expect(page.getByText(PRACTICE_ROUNDS[1].reply)).toHaveCount(0)
    await expect(page.getByText(PRACTICE_ROUNDS[1].text)).toHaveCount(0)
    await expect(page.getByPlaceholder(INPUT_PLACEHOLDER)).toHaveValue(PRACTICE_ROUNDS[1].text)

    // 直接重新生成：只发一次，且请求体里的历史不含重复的被撤销轮。
    await page.getByTestId('undo-turn-regenerate').click()
    await expect(page.getByText(PRACTICE_ROUNDS[1].reply)).toBeVisible({ timeout: 10000 })
    expect(countOf(log, '/api/open-test/continue')).toBe(before + 1)
    const sent = log.filter((entry) => entry.url.includes('/api/open-test/continue')).at(-1)!
    const conversation = sent.body.conversation as Array<{ role: string; content: string }>
    expect(conversation.filter((m) => m.content === PRACTICE_ROUNDS[1].text)).toHaveLength(1)
    expect(conversation.at(-1)!.content).toBe(PRACTICE_ROUNDS[1].text)
    expect(conversation.filter((m) => m.content === PRACTICE_ROUNDS[0].text)).toHaveLength(1)
    // round 是「本轮序号」：撤销后重发同一句，序号必须回到 2，而不是被撤销的 3。
    expect(sent.body.round).toBe(2)
  })

  test('[2] AI 对话撤销：覆盖进度回退到撤销前', async ({ page }) => {
    await mockLearnPage(page)
    await enterAiDialogue(page)
    await expect(page.getByText('Hi! What can I get for you?')).toBeVisible({ timeout: 10000 })
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })
    await expect(page.getByRole('button', { name: /已覆盖 1 \/ 2/ })).toBeVisible({ timeout: 5000 })

    await undoLastTurn(page)

    await expect(page.getByRole('button', { name: /已覆盖 0 \/ 2/ })).toBeVisible({ timeout: 5000 })
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toHaveCount(0)
    await expect(page.getByPlaceholder(INPUT_PLACEHOLDER)).toHaveValue('I would like a coffee please')
  })

  test('[2b] AI 目标达成后撤销：摘要消失、输入区恢复', async ({ page }) => {
    await mockLearnPage(page, { aiDialogue: aiDialogueHandler({ completeOnSecond: true }) })
    await enterAiDialogue(page)
    await expect(page.getByText('Hi! What can I get for you?')).toBeVisible({ timeout: 10000 })
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })
    await sendText(page, 'Hot please')
    await expect(page.getByText('Great, one hot coffee coming up.')).toBeVisible({ timeout: 10000 })
    await expect(page.getByRole('button', { name: '查看详细反馈' })).toBeVisible({ timeout: 8000 })

    // 完成态只剩摘要卡上的那个入口：输入区已被摘要替换。
    await undoLastTurn(page)

    await expect(page.getByRole('button', { name: '查看详细反馈' })).toHaveCount(0)
    // 输入区回来了：语音态的键盘入口就代表「可以继续发言」（打字框要点它才出现）。
    await expect(page.locator('svg.lucide-keyboard')).toBeVisible({ timeout: 5000 })
    await expect(page.getByRole('button', { name: /已覆盖 1 \/ 2/ })).toBeVisible({ timeout: 5000 })
  })

  test('[3] 撤销到开场白：入口随最后一句用户发言一起消失，开场白保留', async ({ page }) => {
    await mockPracticePage(page)
    await openPractice(page)
    await sendText(page, PRACTICE_ROUNDS[0].text)
    await expect(page.getByText(PRACTICE_ROUNDS[0].reply)).toBeVisible({ timeout: 10000 })
    // 发过言之后入口才存在（它挂在那条用户气泡的动作行里）。
    await expect(page.getByTestId('undo-turn-trigger')).toBeVisible({ timeout: 5000 })
    await undoLastTurn(page)

    // 撤到开场白：没有「我的最后一句」了，入口不该还挂在那里——
    // 旧实现留一个禁用态胶囊在状态行里，那是输入区的事，不是消息的事。
    await expect(page.getByTestId('undo-turn-trigger')).toHaveCount(0)
    await expect(page.getByText('Hi! What can I get for you?')).toBeVisible()
    await expect(page.getByText(PRACTICE_ROUNDS[0].text)).toHaveCount(0)
  })

  test('[4] 生成中入口禁用，流结束后恢复', async ({ page }) => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    await mockPracticePage(page, { continue: practiceContinueHandler({ before: () => gate }) })
    await openPractice(page)
    await sendText(page, PRACTICE_ROUNDS[0].text)

    const trigger = page.getByTestId('undo-turn-trigger')
    await expect(trigger).toBeDisabled({ timeout: 5000 })
    await expect(trigger).toHaveAttribute('title', 'AI 正在回复，生成结束后可撤销')

    release()
    await expect(page.getByText(PRACTICE_ROUNDS[0].reply)).toBeVisible({ timeout: 10000 })
    await expect(trigger).toBeEnabled({ timeout: 5000 })
  })

  test('[5-AI] 点「查看详细反馈」后入口消失（报告锁定）', async ({ page }) => {
    await mockLearnPage(page, { aiDialogue: aiDialogueHandler({ completeOnSecond: true }) })
    await enterAiDialogue(page)
    await expect(page.getByText('Hi! What can I get for you?')).toBeVisible({ timeout: 10000 })
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })
    await sendText(page, 'Hot please')
    await expect(page.getByText('Great, one hot coffee coming up.')).toBeVisible({ timeout: 10000 })
    await page.getByRole('button', { name: '查看详细反馈' }).click()
    await expect(page.getByTestId('undo-turn-trigger')).toHaveCount(0, { timeout: 8000 })
  })

  test('[5-练习] 提交评测后入口消失（报告锁定）', async ({ page }) => {
    await mockPracticePage(page)
    await openPractice(page)
    await playToRoundLimit(page)
    await expect(page.getByTestId('undo-turn-trigger')).toBeVisible()
    await page.getByRole('button', { name: '提交评测' }).click()
    await expect(page.getByTestId('undo-turn-trigger')).toHaveCount(0, { timeout: 8000 })
  })

  test('[6-AI] 分析晚到：撤销后放行，不落结论、不报失败、不补发请求', async ({ page }) => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const log = trackRequests(page)
    await mockLearnPage(page)
    await page.route('**/api/utterance-analysis', async (route) => {
      await gate
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ANALYSIS) })
    })
    await enterAiDialogue(page)
    await expect(page.getByText('Hi! What can I get for you?')).toBeVisible({ timeout: 10000 })
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })
    await expect.poll(() => countOf(log, '/api/utterance-analysis'), { timeout: 8000 }).toBe(1)

    await undoLastTurn(page)
    release()
    // 晚到结论必须被丢弃：没有弹层、没有失败标记、也没有第二次请求。
    await page.waitForTimeout(800)
    await expect(page.getByRole('button', { name: '分析失败，重试' })).toHaveCount(0)
    expect(countOf(log, '/api/utterance-analysis')).toBe(1)
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toHaveCount(0)
  })

  test('[6-练习] 分析晚到：撤销后放行，不写回被删消息', async ({ page }) => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const log = trackRequests(page)
    await mockPracticePage(page)
    await page.route('**/api/utterance-analysis', async (route) => {
      await gate
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ANALYSIS) })
    })
    await openPractice(page)
    await sendText(page, PRACTICE_ROUNDS[0].text)
    await expect(page.getByText(PRACTICE_ROUNDS[0].reply)).toBeVisible({ timeout: 10000 })
    await expect.poll(() => countOf(log, '/api/utterance-analysis'), { timeout: 8000 }).toBe(1)

    await undoLastTurn(page)
    release()
    await page.waitForTimeout(800)
    await expect(page.getByText(PRACTICE_ROUNDS[0].reply)).toHaveCount(0)
    await expect(page.getByRole('button', { name: '分析失败，重试' })).toHaveCount(0)
    expect(countOf(log, '/api/utterance-analysis')).toBe(1)
  })

  test('[7] 通话中入口禁用（无麦克风环境只验证 UI 条件）', async ({ page }, testInfo) => {
    await mockPracticePage(page)
    await openPractice(page)
    await sendText(page, PRACTICE_ROUNDS[0].text)
    await expect(page.getByText(PRACTICE_ROUNDS[0].reply)).toBeVisible({ timeout: 10000 })

    const trigger = page.getByTestId('undo-turn-trigger')
    await page.getByTestId('voice-entry-button').click()
    await page.waitForTimeout(1500)

    // 真机/带假设备的环境会进入 active；CI 无麦克风时会直接降到 ended。
    // 两种情况都断言同一个不变量：活着的通话期间入口必须不可撤销。
    if (await trigger.isDisabled()) {
      await expect(trigger).toHaveAttribute('title', '通话结束后可撤销')
    } else {
      testInfo.annotations.push({
        type: 'note',
        description: '当前环境未建立通话（无麦克风），跳过 call_active 分支；入口恢复可撤销符合预期。',
      })
      await expect(trigger).toBeEnabled()
    }
  })

  test('[8] 轮次上限撤销：提交入口消失、输入栏恢复、消息回退一轮', async ({ page }) => {
    await mockPracticePage(page)
    await openPractice(page)
    await playToRoundLimit(page)
    await expect(page.getByText(PRACTICE_ROUNDS[6].reply)).toBeVisible()

    await undoLastTurn(page)

    await expect(page.getByRole('button', { name: '提交评测' })).toHaveCount(0)
    await expect(page.getByPlaceholder(INPUT_PLACEHOLDER)).toBeVisible({ timeout: 5000 })
    await expect(page.getByText(PRACTICE_ROUNDS[6].reply)).toHaveCount(0)
    // 撤销后仍可继续发言：第 7 轮位置重新可用。
    await sendText(page, PRACTICE_ROUNDS[6].text)
    await expect(page.getByText(PRACTICE_ROUNDS[6].reply)).toBeVisible({ timeout: 10000 })
  })

  test('[9] 草稿存在时确认文案追加替换提示', async ({ page }) => {
    await mockPracticePage(page)
    await openPractice(page)
    await sendText(page, PRACTICE_ROUNDS[0].text)
    await expect(page.getByText(PRACTICE_ROUNDS[0].reply)).toBeVisible({ timeout: 10000 })

    const REPLACE_HINT = '输入框现有内容会被这一轮的原话替换。'
    // 无草稿：不出现替换提示。
    await page.getByTestId('undo-turn-trigger').last().click()
    await expect(page.getByRole('dialog', { name: '确认撤销上一轮' })).toBeVisible()
    await expect(page.getByText(REPLACE_HINT)).toHaveCount(0)
    await page.getByRole('button', { name: '取消' }).click()

    // 有草稿：确认前就要说清楚会被替换。
    const input = page.getByPlaceholder(INPUT_PLACEHOLDER)
    await expect(input).toBeVisible()
    await input.fill('draft in progress')
    await page.getByTestId('undo-turn-trigger').last().click()
    await expect(page.getByText(REPLACE_HINT)).toBeVisible({ timeout: 5000 })
    await page.getByTestId('undo-turn-confirm').click()
    await expect(input).toHaveValue(PRACTICE_ROUNDS[0].text)
  })

  test('[10] 失败轮：首帧分析请求体带兜底台词，撤销不倒退覆盖与轮次', async ({ page }) => {
    const log = trackRequests(page)
    // 第 2 次调用失败：第 1 轮正常、第 2 轮走兜底。
    await mockLearnPage(page, { aiDialogue: aiDialogueHandler({ failOnCall: 2 }) })
    await enterAiDialogue(page)
    await expect(page.getByText('Hi! What can I get for you?')).toBeVisible({ timeout: 10000 })
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })
    await expect(page.getByRole('button', { name: /已覆盖 1 \/ 2/ })).toBeVisible({ timeout: 8000 })

    await sendText(page, 'Hot please')
    await expect(page.getByText(FALLBACK_LINE)).toBeVisible({ timeout: 10000 })

    // M1：分析请求必须在兜底台词上屏的同一 tick 就带上它，而不是空串或上一轮文本。
    await expect
      .poll(() => countOf(log, '/api/utterance-analysis'), { timeout: 8000 })
      .toBe(2)
    const analyses = log.filter((entry) => entry.url.includes('/api/utterance-analysis'))
    expect(analyses.at(-1)!.body.aiResponse).toBe(FALLBACK_LINE)
    expect(analyses.at(-1)!.body.userText).toBe('Hot please')

    await undoLastTurn(page)
    await expect(page.getByText(FALLBACK_LINE)).toHaveCount(0)
    // 失败轮不增覆盖，撤销后仍是第 1 轮的 1/2（不倒退成 0/2）。
    await expect(page.getByRole('button', { name: /已覆盖 1 \/ 2/ })).toBeVisible({ timeout: 5000 })

    // M13：撤销失败轮后，下一轮 turnCount 只计成功轮（=1），不因失败轮多算。
    await sendText(page, 'Hot please')
    await expect(page.getByText('Great, one hot coffee coming up.')).toBeVisible({ timeout: 10000 })
    const dialogue = log.filter((entry) => entry.url.includes('/ai-dialogue'))
    expect(dialogue.at(-1)!.body.turnCount).toBe(1)
    expect(dialogue.at(-1)!.body.conversationHistory.some((m: any) => m.text === FALLBACK_LINE)).toBe(false)
  })

  test('[11] 撤销后不再起播、不留播放态（M3/M11）', async ({ page }) => {
    const log = trackRequests(page)
    await mockLearnPage(page)
    await enterAiDialogue(page)
    await expect(page.getByText('Hi! What can I get for you?')).toBeVisible({ timeout: 10000 })
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })

    await undoLastTurn(page)
    const speechAfterUndo = countOf(log, '/api/open-test/speech')
    // 延迟播放窗口是 500ms：跨过它之后仍不得出现新的合成/播放。
    await page.waitForTimeout(800)
    expect(countOf(log, '/api/open-test/speech')).toBe(speechAfterUndo)
    // 被撤销的那条回复整条消失，它上面的重听按钮自然也不在；开场白仍在，
    // 所以判据是「只剩开场白那一个重听按钮」，不是「全页没有重听按钮」。
    await expect(page.getByRole('button', { name: '播放 AI 语音' })).toHaveCount(1)
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toHaveCount(0)
  })

  test('[12a] AI 重生成失败：消息回到重生成前、原话回填、无幽灵兜底', async ({ page }) => {
    const log = trackRequests(page)
    // 第 2 次调用 = 重生成那一次，故意失败。
    await mockLearnPage(page, { aiDialogue: aiDialogueHandler({ failOnCall: 2 }) })
    await enterAiDialogue(page)
    await expect(page.getByText('Hi! What can I get for you?')).toBeVisible({ timeout: 10000 })
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })

    await undoLastTurn(page)
    await page.getByTestId('undo-turn-regenerate').click()

    await expect(page.getByText('重新生成失败，你的原话已保留，可再次发送')).toBeVisible({ timeout: 10000 })
    await expect(page.getByText(FALLBACK_LINE)).toHaveCount(0)
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /已覆盖 0 \/ 2/ })).toBeVisible({ timeout: 5000 })
    await expect(page.getByPlaceholder(INPUT_PLACEHOLDER)).toHaveValue('I would like a coffee please')
    expect(countOf(log, '/ai-dialogue')).toBe(2)

    // 放行后再次发送：只发一次。
    await page.getByPlaceholder(INPUT_PLACEHOLDER).press('Enter')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })
    expect(countOf(log, '/ai-dialogue')).toBe(3)
  })

  test('[12b] 练习重生成失败：无「回复生成失败」气泡、原话保留、可再发', async ({ page }) => {
    const log = trackRequests(page)
    await mockPracticePage(page, { continue: practiceContinueHandler({ failOnCall: 2 }) })
    await openPractice(page)
    await sendText(page, PRACTICE_ROUNDS[0].text)
    await expect(page.getByText(PRACTICE_ROUNDS[0].reply)).toBeVisible({ timeout: 10000 })

    await undoLastTurn(page)
    await page.getByTestId('undo-turn-regenerate').click()

    await expect(page.getByText('重新生成失败，你的原话已保留，可再次发送')).toBeVisible({ timeout: 10000 })
    await expect(page.getByText('抱歉，回复生成失败，请再试一次。')).toHaveCount(0)
    await expect(page.getByText(PRACTICE_ROUNDS[0].reply)).toHaveCount(0)
    await expect(page.getByPlaceholder(INPUT_PLACEHOLDER)).toHaveValue(PRACTICE_ROUNDS[0].text)
    expect(countOf(log, '/api/open-test/continue')).toBe(2)

    await page.getByPlaceholder(INPUT_PLACEHOLDER).press('Enter')
    await expect(page.getByText(PRACTICE_ROUNDS[0].reply)).toBeVisible({ timeout: 10000 })
    expect(countOf(log, '/api/open-test/continue')).toBe(3)
    // 再次发送只 append 一条 user：消息区里这句话只出现一次。
    await expect(page.getByText(PRACTICE_ROUNDS[0].text)).toHaveCount(1)
  })

  test('[17-练习] 点「直接重新生成」后输入框必须清空：残留草稿再按回车会多发一轮', async ({ page }) => {
    const log = trackRequests(page)
    await mockPracticePage(page)
    await openPractice(page)
    await sendText(page, PRACTICE_ROUNDS[0].text)
    await expect(page.getByText(PRACTICE_ROUNDS[0].reply)).toBeVisible({ timeout: 10000 })

    await undoLastTurn(page)
    // 撤销把原话回填进输入框，此时它确实是草稿态。
    await expect(page.getByPlaceholder(INPUT_PLACEHOLDER)).toHaveValue(PRACTICE_ROUNDS[0].text)

    await page.getByTestId('undo-turn-regenerate').click()
    await expect(page.getByText(PRACTICE_ROUNDS[0].reply)).toBeVisible({ timeout: 10000 })

    // 这句话已经被这次重生成用掉：输入框不该再留着它。
    await expect(page.getByPlaceholder(INPUT_PLACEHOLDER)).toHaveValue('')
    const after = countOf(log, '/api/open-test/continue')
    await page.getByPlaceholder(INPUT_PLACEHOLDER).press('Enter')
    await page.waitForTimeout(800)
    expect(countOf(log, '/api/open-test/continue')).toBe(after)
    await expect(page.getByText(PRACTICE_ROUNDS[0].text)).toHaveCount(1)
  })

  test('[17-AI] 重生成成功后输入框清空（AI 页同型）', async ({ page }) => {
    const log = trackRequests(page)
    await mockLearnPage(page)
    await enterAiDialogue(page)
    await expect(page.getByText('Hi! What can I get for you?')).toBeVisible({ timeout: 10000 })
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })

    await undoLastTurn(page)
    await expect(page.getByPlaceholder(INPUT_PLACEHOLDER)).toHaveValue('I would like a coffee please')

    await page.getByTestId('undo-turn-regenerate').click()
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })
    await expect(page.getByPlaceholder(INPUT_PLACEHOLDER)).toHaveValue('')

    const after = countOf(log, '/ai-dialogue')
    await page.getByPlaceholder(INPUT_PLACEHOLDER).press('Enter')
    await page.waitForTimeout(800)
    expect(countOf(log, '/ai-dialogue')).toBe(after)
  })

  test('[18] 撤销入口挂在「我发送的最后一句」气泡的动作行里，与分析并排', async ({ page }) => {
    await mockPracticePage(page)
    await openPractice(page)
    await sendText(page, PRACTICE_ROUNDS[0].text)
    await expect(page.getByText(PRACTICE_ROUNDS[0].reply)).toBeVisible({ timeout: 10000 })

    // 只有一条用户气泡时入口唯一；用 last() 保持与多轮用例同一取法。
    const trigger = page.getByTestId('undo-turn-trigger').last()
    // 与「分析这句话」同一条动作行：同一父节点、同一行盒。
    const coLocated = await trigger.evaluate((el) => {
      const row = el.parentElement
      if (!row) return { sameRow: false, siblings: 0 }
      const buttons = [...row.querySelectorAll('button')]
      const tops = buttons.map((b) => Math.round(b.getBoundingClientRect().top))
      // 分析按钮的名字随状态变（分析这句话 / 查看单句分析 / 查看纠错建议 /
      // 分析失败，重试），所以只断言「同行里还有一个分析类动作」，不锁死某个措辞。
      const analysisLike = buttons.some((b) => /分析|纠错|原话/.test(b.getAttribute('aria-label') ?? ''))
      return {
        sameRow: new Set(tops).size === 1,
        siblings: buttons.length,
        hasAnalysis: analysisLike,
      }
    })
    expect(coLocated.sameRow).toBe(true)
    expect(coLocated.siblings).toBeGreaterThanOrEqual(2)
    expect(coLocated.hasAnalysis).toBe(true)

    // 挂在用户气泡（我）下方，而不是 AI 气泡或输入区。
    const placement = await trigger.evaluate((el) => {
      const triggerRect = el.getBoundingClientRect()
      const surface = el.closest("[data-testid='chat-surface']")
      const row = el.parentElement!
      // 动作行的上一级就是这条消息的容器；它里面应有右对齐的用户气泡。
      const bubble = row.parentElement!
      const bubbleRect = bubble.getBoundingClientRect()
      return {
        insideSurface: !!surface,
        rowBelowBubble: triggerRect.top >= bubbleRect.top,
        // 用户气泡右对齐：气泡容器右沿贴近消息区右沿
        rightAligned:
          surface !== null &&
          Math.abs(
            bubbleRect.right - (surface.getBoundingClientRect().right - 16), // px-4
          ) < 24,
      }
    })
    expect(placement.insideSurface).toBe(true)
    expect(placement.rowBelowBubble).toBe(true)
    expect(placement.rightAligned).toBe(true)

    // 每条用户发言都能撤销（任意轮次），所以入口数量随轮次线性增长。
    await sendText(page, PRACTICE_ROUNDS[1].text)
    await expect(page.getByText(PRACTICE_ROUNDS[1].reply)).toBeVisible({ timeout: 10000 })
    await expect(page.getByTestId('undo-turn-trigger')).toHaveCount(2)
    // 每一轮的入口各就各位：第 1 条的入口在第 2 条上面。
    const tops = await page
      .getByTestId('undo-turn-trigger')
      .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)))
    expect(tops[0]).toBeLessThan(tops[1])
  })

  test('[19] 撤销到第 2 轮：连同之后所有轮次一起回退，覆盖不回流、请求体不带后两轮', async ({ page }) => {
    const log = trackRequests(page)
    await mockPracticePage(page)
    await openPractice(page)
    for (const round of PRACTICE_ROUNDS.slice(0, 3)) {
      await sendText(page, round.text)
      await expect(page.getByText(round.reply)).toBeVisible({ timeout: 10000 })
    }
    await expect(page.getByText('第 4 / 7 轮')).toBeVisible()
    // 三条用户气泡 → 三个入口；第 2 轮的入口是中间那个（nth(1)）。
    await expect(page.getByTestId('undo-turn-trigger')).toHaveCount(3)

    const before = countOf(log, '/api/open-test/continue')
    expect(before).toBe(3)

    await undoEntryForTurn(page, 2).click()
    // 点的是第 2 轮，但第 3 轮也会一起没：确认层必须把这件事写在标题和正文里。
    await expect(page.getByRole('dialog', { name: '确认撤销上一轮' })).toBeVisible({ timeout: 5000 })
    // 弹层的可访问名是固定的「确认撤销上一轮」，多轮语义写在标题与正文里。
    await expect(page.getByRole('heading', { name: '撤销到第 2 轮？' })).toBeVisible()
    await expect(page.getByText(/删除这一轮及之后共 2 轮/)).toBeVisible()
    await page.getByTestId('undo-turn-confirm').click()
    await expect(page.getByTestId('undo-turn-toast')).toBeVisible({ timeout: 5000 })
    // 删的轮数必须说出来：删了 2 轮却说「上一轮」，用户会以为另一轮是别的原因没的。
    await expect(page.getByTestId('undo-turn-toast')).toContainText('已撤销到第 2 轮')

    // 撤销本身不发请求。
    expect(countOf(log, '/api/open-test/continue')).toBe(before)
    // 只剩第 1 轮：轮次回到「第 2 / 7 轮」，第 2、3 轮的消息与入口全部消失。
    await expect(page.getByText('第 2 / 7 轮')).toBeVisible()
    await expect(page.getByTestId('undo-turn-trigger')).toHaveCount(1)
    for (const index of [1, 2]) {
      await expect(page.getByText(PRACTICE_ROUNDS[index].reply)).toHaveCount(0)
      await expect(page.getByText(PRACTICE_ROUNDS[index].text)).toHaveCount(0)
    }
    await expect(page.getByText(PRACTICE_ROUNDS[0].reply)).toBeVisible()
    // 回填的是被点中的那一轮原话，不是最后一句。
    await expect(page.getByPlaceholder(INPUT_PLACEHOLDER)).toHaveValue(PRACTICE_ROUNDS[1].text)

    // 直接重新生成：只发一次，round 从 2 起算，历史里不再有第 3 轮那句。
    await page.getByTestId('undo-turn-regenerate').click()
    await expect(page.getByText(PRACTICE_ROUNDS[1].reply)).toBeVisible({ timeout: 10000 })
    expect(countOf(log, '/api/open-test/continue')).toBe(before + 1)
    const sent = log.filter((entry) => entry.url.includes('/api/open-test/continue')).at(-1)!
    const conversation = sent.body.conversation as Array<{ role: string; content: string }>
    expect(sent.body.round).toBe(2)
    expect(conversation.filter((m) => m.content === PRACTICE_ROUNDS[2].text)).toHaveLength(0)
    expect(conversation.filter((m) => m.content === PRACTICE_ROUNDS[1].text)).toHaveLength(1)
    await expect(page.getByTestId('undo-turn-trigger')).toHaveCount(2)
  })

  test('[19-AI] AI 页撤销到第 2 轮：覆盖回退到 1/2，重生成不带第 3 轮历史', async ({ page }) => {
    const log = trackRequests(page)
    await mockLearnPage(page)
    await enterAiDialogue(page)
    await expect(page.getByText('Hi! What can I get for you?')).toBeVisible({ timeout: 10000 })
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })
    await sendText(page, 'Hot please')
    await expect(page.getByText('Great, one hot coffee coming up.')).toBeVisible({ timeout: 10000 })
    await sendText(page, 'Iced please')
    await expect(page.getByText('Okay, please go on.')).toBeVisible({ timeout: 10000 })
    await expect(page.getByRole('button', { name: /已覆盖 2 \/ 2/ })).toBeVisible({ timeout: 8000 })

    const before = countOf(log, '/ai-dialogue')
    await expect(page.getByTestId('undo-turn-trigger')).toHaveCount(3)

    await undoEntryForTurn(page, 2).click()
    await expect(page.getByRole('dialog', { name: '确认撤销上一轮' })).toBeVisible({ timeout: 5000 })
    await expect(page.getByRole('heading', { name: '撤销到第 2 轮？' })).toBeVisible()
    await page.getByTestId('undo-turn-confirm').click()
    await expect(page.getByTestId('undo-turn-toast')).toBeVisible({ timeout: 5000 })
    await expect(page.getByTestId('undo-turn-toast')).toContainText('已撤销到第 2 轮')

    expect(countOf(log, '/ai-dialogue')).toBe(before)
    // 覆盖是派生量：撤到第 2 轮，第 2/3 轮带来的覆盖必须一起消失（2/2 → 1/2）。
    await expect(page.getByRole('button', { name: /已覆盖 1 \/ 2/ })).toBeVisible({ timeout: 8000 })
    await expect(page.getByText('Okay, please go on.')).toHaveCount(0)
    // 只剩第 1 轮：一条用户气泡、一个入口。
    await expect(page.getByTestId('undo-turn-trigger')).toHaveCount(1)
    await expect(page.getByPlaceholder(INPUT_PLACEHOLDER)).toHaveValue('Hot please')

    await page.getByTestId('undo-turn-regenerate').click()
    await expect(page.getByText('Great, one hot coffee coming up.')).toBeVisible({ timeout: 10000 })
    expect(countOf(log, '/ai-dialogue')).toBe(before + 1)
    const sent = log.filter((entry) => entry.url.includes('/ai-dialogue')).at(-1)!
    const history = sent.body.conversationHistory as Array<{ text: string }>
    expect(history.some((m) => m.text === 'Iced please')).toBe(false)
    expect(history.some((m) => m.text === 'Okay, please go on.')).toBe(false)
    expect(sent.body.turnCount).toBe(1)
    await expect(page.getByTestId('undo-turn-trigger')).toHaveCount(2)
  })

  test('[20] 失败轮夹在中间时，确认层必须按「用户开口次数」报删除量（F-02）', async ({ page }) => {
    // 第 2 次调用失败：第 1 轮成功、第 2 轮走兜底、第 3 轮再成功。
    // 此时成功轮数（协议 turnCount）= 2，而用户一共开口 3 次——界面坐标是后者。
    await mockLearnPage(page, { aiDialogue: aiDialogueHandler({ failOnCall: 2 }) })
    await enterAiDialogue(page)
    await expect(page.getByText('Hi! What can I get for you?')).toBeVisible({ timeout: 10000 })
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })
    await sendText(page, 'Hot please')
    await expect(page.getByText(FALLBACK_LINE)).toBeVisible({ timeout: 10000 })
    await sendText(page, 'Iced please')
    await expect(page.getByText('Okay, please go on.')).toBeVisible({ timeout: 10000 })
    await expect(page.getByTestId('undo-turn-trigger')).toHaveCount(3)

    await undoEntryForTurn(page, 2).click()
    // 点第 2 轮会连同第 3 轮一起消失（共 2 轮）。若拿成功轮数算，这里只会算出 1，
    // 标题退化成「撤销上一轮？」，而实际删的是 2 轮——就是一次没预告的意外删除。
    await expect(page.getByRole('heading', { name: '撤销到第 2 轮？' })).toBeVisible({ timeout: 5000 })
    await expect(page.getByText(/删除这一轮及之后共 2 轮/)).toBeVisible()
    await page.getByTestId('undo-turn-confirm').click()
    await expect(page.getByTestId('undo-turn-toast')).toContainText('已撤销到第 2 轮', { timeout: 5000 })
    await expect(page.getByTestId('undo-turn-trigger')).toHaveCount(1)
    await expect(page.getByText(FALLBACK_LINE)).toHaveCount(0)
    await expect(page.getByText('Okay, please go on.')).toHaveCount(0)
  })

  test('[20b] 摘要卡的撤销落在最后一句，不能被失败轮顶偏（F-01）', async ({ page }) => {
    // 第 1 轮成功、第 2 轮失败（兜底）、第 3 轮成功且达成目标 → 摘要卡接管输入区。
    // 摘要卡只能撤最后一轮（它没有「点了哪条气泡」的信号），落点必须是「最后一轮」。
    await mockLearnPage(page, {
      aiDialogue: aiDialogueHandler({ failOnCall: 2, completeOnSecond: true }),
    })
    await enterAiDialogue(page)
    await expect(page.getByText('Hi! What can I get for you?')).toBeVisible({ timeout: 10000 })
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })
    await sendText(page, 'Hot please')
    await expect(page.getByText(FALLBACK_LINE)).toBeVisible({ timeout: 10000 })
    await sendText(page, 'Hot please')
    await expect(page.getByText('Great, one hot coffee coming up.')).toBeVisible({ timeout: 10000 })
    // 完成态下气泡不挂入口（输入区已被摘要替换），页面上唯一的入口在摘要卡里。
    await expect(page.getByRole('button', { name: '查看详细反馈' })).toBeVisible({ timeout: 8000 })
    await expect(page.getByTestId('undo-turn-trigger')).toHaveCount(1)

    await page.getByTestId('undo-turn-trigger').click()
    // 只删最后一句：用成功轮数当坐标会算成第 2 轮，把兜底那一轮也一起删掉。
    await expect(page.getByRole('heading', { name: '撤销上一轮？' })).toBeVisible({ timeout: 5000 })
    await page.getByTestId('undo-turn-confirm').click()
    await expect(page.getByTestId('undo-turn-toast')).toContainText('已撤销上一轮', { timeout: 5000 })
    // 第 3 轮消失，第 1、2 轮（含兜底）仍在。
    await expect(page.getByText('Great, one hot coffee coming up.')).toHaveCount(0)
    await expect(page.getByText(FALLBACK_LINE)).toHaveCount(1)
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible()
    await expect(page.getByTestId('undo-turn-trigger')).toHaveCount(2)
  })

  test('[13] 撤销最后一轮后，请求体不再带被撤销的历史与覆盖', async ({ page }) => {
    const log = trackRequests(page)
    await mockLearnPage(page)
    await enterAiDialogue(page)
    await expect(page.getByText('Hi! What can I get for you?')).toBeVisible({ timeout: 10000 })
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })
    await sendText(page, 'Hot please')
    await expect(page.getByText('Great, one hot coffee coming up.')).toBeVisible({ timeout: 10000 })
    await expect(page.getByRole('button', { name: /已覆盖 2 \/ 2/ })).toBeVisible({ timeout: 5000 })

    await undoLastTurn(page)
    await sendText(page, 'Iced please')
    await expect(page.getByText('Okay, please go on.')).toBeVisible({ timeout: 10000 })

    const body = log.filter((entry) => entry.url.includes('/ai-dialogue')).at(-1)!.body
    const history = body.conversationHistory as Array<{ role: string; text: string }>
    expect(history.some((m) => m.text === 'Hot please')).toBe(false)
    expect(history.some((m) => m.text === 'Great, one hot coffee coming up.')).toBe(false)
    expect(body.coveredQaIds).toEqual(['qa_1'])
    expect(body.turnCount).toBe(1)
  })

  test('[15] 撤销后改为手动发送：Toast 收起，旧「直接重新生成」不可再点（R1）', async ({ page }) => {
    const log = trackRequests(page)
    await mockPracticePage(page)
    await openPractice(page)
    await sendText(page, PRACTICE_ROUNDS[0].text)
    await expect(page.getByText(PRACTICE_ROUNDS[0].reply)).toBeVisible({ timeout: 10000 })

    await undoLastTurn(page)
    const before = countOf(log, '/api/open-test/continue')

    // 用户改口：不清掉输入框里的回填，直接改写成另一句发出去。
    await sendText(page, PRACTICE_ROUNDS[1].text)
    await expect(page.getByText(PRACTICE_ROUNDS[1].reply)).toBeVisible({ timeout: 10000 })

    // 撤销快照属于「上一轮」，手动发送后必须失效：动作与提示都不该还在。
    await expect(page.getByTestId('undo-turn-toast')).toHaveCount(0)
    await expect(page.getByTestId('undo-turn-regenerate')).toHaveCount(0)
    expect(countOf(log, '/api/open-test/continue')).toBe(before + 1)
    // 被撤销的原话没有复活成第二条消息。
    await expect(page.getByText(PRACTICE_ROUNDS[0].text)).toHaveCount(0)
  })

  test('[15-AI] 撤销后改口重说：AI 页不残留旧快照（R1 原始缺陷的回归）', async ({ page }) => {
    const log = trackRequests(page)
    await mockLearnPage(page)
    await enterAiDialogue(page)
    await expect(page.getByText('Hi! What can I get for you?')).toBeVisible({ timeout: 10000 })
    await sendText(page, 'I would like a coffee please')
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 10000 })

    await undoLastTurn(page)
    const before = countOf(log, '/ai-dialogue')

    // 原缺陷发生在 AI 页：撤销后正常发一句，旧的「直接重新生成」仍在，
    // 点下去会用被撤掉那句再发一次请求（多一轮 + 一次 LLM 调用）。
    await sendText(page, 'Hot please')
    await expect(page.getByText('Great, one hot coffee coming up.')).toBeVisible({ timeout: 10000 })

    await expect(page.getByTestId('undo-turn-toast')).toHaveCount(0)
    await expect(page.getByTestId('undo-turn-regenerate')).toHaveCount(0)
    expect(countOf(log, '/ai-dialogue')).toBe(before + 1)
  })

  test('[16] 撤销 Toast 只在 5 秒窗口内提供「直接重新生成」，超时自动收起', async ({ page }) => {
    const log = trackRequests(page)
    await mockPracticePage(page)
    await openPractice(page)
    await sendText(page, PRACTICE_ROUNDS[0].text)
    await expect(page.getByText(PRACTICE_ROUNDS[0].reply)).toBeVisible({ timeout: 10000 })

    await undoLastTurn(page)
    await expect(page.getByTestId('undo-turn-regenerate')).toBeVisible()
    const before = countOf(log, '/api/open-test/continue')

    // 超过窗口：动作收起，但原话仍留在输入框（收起的是入口，不是用户的草稿）。
    await expect(page.getByTestId('undo-turn-toast')).toHaveCount(0, { timeout: 8000 })
    expect(countOf(log, '/api/open-test/continue')).toBe(before)
    await expect(page.getByPlaceholder(INPUT_PLACEHOLDER)).toHaveValue(PRACTICE_ROUNDS[0].text)
    await expect(page.getByTestId('undo-turn-regenerate')).toHaveCount(0)
  })

  test('[14] 正常发送双击：只 append 一条、只发一次（M18）', async ({ page }) => {
    const log = trackRequests(page)
    await mockPracticePage(page)
    await openPractice(page)
    await sendText(page, PRACTICE_ROUNDS[0].text)
    await expect(page.getByText(PRACTICE_ROUNDS[0].reply)).toBeVisible({ timeout: 10000 })
    const before = countOf(log, '/api/open-test/continue')

    const input = page.getByPlaceholder(INPUT_PLACEHOLDER)
    await expect(input).toBeVisible()
    await input.fill(PRACTICE_ROUNDS[1].text)
    const send = page.locator('button:has(svg.lucide-send)')
    await expect(send).toBeVisible()
    // 同一 tick 连点两次：第二次必须被同步单飞挡回，只 append 一条 user。
    await send.click()
    await send.click()
    await expect(page.getByText(PRACTICE_ROUNDS[1].reply)).toBeVisible({ timeout: 10000 })

    expect(countOf(log, '/api/open-test/continue')).toBe(before + 1)
    await expect(page.getByText(PRACTICE_ROUNDS[1].text)).toHaveCount(1)
    await expect(page.getByText('抱歉，回复生成失败，请再试一次。')).toHaveCount(0)
  })
})
