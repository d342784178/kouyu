/**
 * 语音能力层收敛后的 e2e 冒烟：
 * 验证真实浏览器里「AI 回复自动朗读」在两条链路都生效。
 *
 * 为什么 e2e 不覆盖真实发音评估：评估依赖 Azure Speech 与真实 PCM，
 * 结果解析/对齐基准/降级路径已由 utterance-analysis-client.test.ts 的 7 个单测覆盖；
 * 本文件只验证「编排层确实调用了能力层」这一 e2e 才能证明的事实。
 */
import { test, expect, type Page } from '@playwright/test'

const SCENE_ID = 'smoke_scene'
const SUB_ID = 'smoke_sub'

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
      id: 'qa_smoke_1',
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

const MAKE_EVAL = (passed: boolean) => ({
  evaluated: true,
  passed,
  score: passed ? 92 : 50,
  dimensions: { meaning: passed ? 95 : 40, expression: passed ? 90 : 45 },
  feedback: { issue: passed ? undefined : '表达可以更自然', betterExpression: 'I would like a coffee, please.' },
  detail: { reason: '达成了点单目的', grammarCorrect: passed, natural: passed },
  evidence: { source: 'llm' },
})

/** 注入 Audio.play spy，记录所有被播放的音频 URL。 */
async function spyAudioPlay(page: Page) {
  await page.addInitScript(() => {
    const w = window as any
    w.__playedAudio = []
    const orig = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      w.__playedAudio.push(this.src || this.currentSrc)
      return orig.apply(this)
    }
  })
}

/** mock 掉真实外部依赖：TTS / ASR / LLM。 */
async function mockExternalApis(page: Page) {
  // 场景详情
  await page.route(`**/api/sub-scenes/${SUB_ID}`, (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MOCK_DETAIL) })
    }
    return route.continue()
  })
  // 练习题：返回空，让第二阶段直接出现「开始AI对话」
  await page.route(`**/api/sub-scenes/${SUB_ID}/practice`, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ questions: [] }) }))
  // AI 对话服务端：v2.2 起是 SSE 流（delta 逐字 + done 收尾）。
  // 早先这里返回的是一整个 JSON，客户端读不到 done 事件就会判定"未收到有效回复"——
  // 于是这个冒烟测试在协议改成流式之后一直红着，却容易被误读成"朗读坏了"。
  await page.route(`**/api/sub-scenes/${SUB_ID}/ai-dialogue`, (route) => {
    const done = {
      coveredQaIds: ['qa_smoke_1'],
      newCoverage: [{ qaId: 'qa_smoke_1', evidence: 'I would like a coffee, please.', turn: 1 }],
      aiMessage: 'Sure! Would you like that hot or iced?',
      isComplete: false,
      evaluation: MAKE_EVAL(true),
    }
    const body =
      'event: delta\ndata: ' + done.aiMessage + '\n\n' +
      'event: done\ndata: ' + JSON.stringify(done) + '\n\n'
    return route.fulfill({ status: 200, contentType: 'text/event-stream', body })
  })
  // TTS 合成：返回可播放 URL
  await page.route('**/api/open-test/speech', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ audioUrl: '/api/audio/smoke.mp3' }) }))
  // 发音评估兜底：避免意外请求打到真实 Azure
  await page.route('**/api/speech/pronunciation-assessment', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, pronunciationScore: 0 }) }))
}

/** 从第一阶段走到第三阶段 AI 对话。 */
async function enterAiDialogueStage(page: Page) {
  await page.goto(`/scene/${SCENE_ID}/learn/${SUB_ID}`)
  await expect(page.getByText('咖啡店点单')).toBeVisible({ timeout: 10000 })
  await page.getByRole('button', { name: /进入练习/ }).click()
  await expect(page.getByRole('button', { name: /开始AI对话/ })).toBeVisible({ timeout: 5000 })
  await page.getByRole('button', { name: /开始AI对话/ }).click()
  // 目标清单已移入页头右栏，收起态只显示「🎯 0 / 1」，
  // 可读名字在 aria-label 上——按可见文字等会永远等不到。
  await expect(page.getByRole('button', { name: /本次目标/ })).toBeVisible({ timeout: 5000 })
}

test.describe('语音能力层 e2e 冒烟', () => {
  test.beforeEach(async ({ page }) => {
    await spyAudioPlay(page)
    await mockExternalApis(page)
  })

  test('AI对话：用户文字回复后，AI 台词触发自动朗读（真实浏览器）', async ({ page }) => {
    await enterAiDialogueStage(page)

    // 切到文字输入（键盘图标按钮）
    await page.locator('svg.lucide-keyboard').click()
    const input = page.getByPlaceholder('请输入英文回复...')
    await expect(input).toBeVisible({ timeout: 3000 })

    await input.fill('I would like a coffee, please.')
    await input.press('Enter')

    // 编排层收到回复
    await expect(page.getByText('Sure! Would you like that hot or iced?')).toBeVisible({ timeout: 5000 })

    // 能力层：AI 回复走 TTS 合成并真正播放
    await expect.poll(async () => page.evaluate(() => (window as any).__playedAudio.length), { timeout: 5000 })
      .toBeGreaterThan(0)
  })

  test('AI对话：开场白也走自动朗读', async ({ page }) => {
    await enterAiDialogueStage(page)

    // 开场白来自 rubric[0].aiPrompt（user_responds 的触发语）
    await expect(page.getByText('Hi! What can I get for you?')).toBeVisible({ timeout: 5000 })
    await expect.poll(async () => page.evaluate(() => (window as any).__playedAudio.length), { timeout: 5000 })
      .toBeGreaterThan(0)
  })

  test('自主练习：服务端预生成音频仍自动播放（回归保护）', async ({ page }) => {
    // mock 自主练习入口所需接口
    await page.route('**/api/scenes/*/practice-content', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          scene: { id: SCENE_ID, name: '咖啡店点单', category: '日常', description: '咖啡店点单练习' },
          testContent: {
            description: '练习点单',
            suggested_opening: 'Hi! What can I get for you?',
            roles: [
              { name: '用户' },
              { name: '店员' },
            ],
          },
        }),
      }))
    await page.route('**/api/open-test/initiate', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          message: 'Hi! What can I get for you?',
          audioUrl: '/api/audio/smoke.mp3',
          round: 1,
          isEnd: false,
        }),
      }))

    await page.goto(`/scene/${SCENE_ID}/practice/chat?role=role_0&difficulty=medium&voice=true`)
    await expect.poll(async () => page.evaluate(() => (window as any).__playedAudio.length), { timeout: 8000 })
      .toBeGreaterThan(0)
  })
})
