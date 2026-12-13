/**
 * src/lib/llm.ts 单元测试
 *
 * 测试目标：
 * 1. callLLM - 请求构造、响应解析、错误处理
 * 2. getModelForScene - 场景路由逻辑
 * 3. callLLMForScene - 场景路由 + 调用集成
 * 4. getProviderConfig - 提供商配置读取
 *
 * 设计原则：mock fetch，不发真实请求，确保换模型后逻辑不变
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  callLLM,
  callLLMForScene,
  getModelForScene,
  getProviderConfig,
  type LLMMessage,
  type LLMProvider,
  type SceneType,
} from '../../../src/lib/llm'

// ==================== 测试工具 ====================

/** 构造标准的 OpenAI 兼容响应体 */
function makeFetchResponse(content: string, usage = { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 }) {
  return {
    ok: true,
    json: async () => ({
      choices: [{ message: { content } }],
      usage,
    }),
    text: async () => '',
  } as unknown as Response
}

/** 构造失败的 fetch 响应 */
function makeErrorResponse(status: number, body = 'API Error') {
  return {
    ok: false,
    status,
    text: async () => body,
  } as unknown as Response
}

const TEST_MESSAGES: LLMMessage[] = [
  { role: 'system', content: '你是一个助手' },
  { role: 'user', content: '你好' },
]

// ==================== callLLM 测试 ====================

describe('callLLM', () => {
  beforeEach(() => {
    // 设置测试用环境变量
    process.env.GLM_API_KEY = 'test-glm-key'
    process.env.LLM_PROVIDER = 'glm'
    vi.stubGlobal('fetch', vi.fn())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    delete process.env.GLM_API_KEY
    delete process.env.LLM_PROVIDER
  })

  it('正常调用：返回 content 和 usage', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(makeFetchResponse('Hello World'))

    const result = await callLLM(TEST_MESSAGES)

    expect(result.content).toBe('Hello World')
    expect(result.usage).toEqual({
      prompt_tokens: 10,
      completion_tokens: 20,
      total_tokens: 30,
    })
  })

  it('请求体包含正确的 messages 格式', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(makeFetchResponse('ok'))

    await callLLM(TEST_MESSAGES, 0.5, 200)

    const [, options] = vi.mocked(fetch).mock.calls[0]
    const body = JSON.parse((options as RequestInit).body as string)

    expect(body.messages).toEqual([
      { role: 'system', content: '你是一个助手' },
      { role: 'user', content: '你好' },
    ])
    expect(body.temperature).toBe(0.5)
    expect(body.max_tokens).toBe(200)
  })

  it('请求头包含 Authorization Bearer token', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(makeFetchResponse('ok'))

    await callLLM(TEST_MESSAGES)

    const [, options] = vi.mocked(fetch).mock.calls[0]
    const headers = (options as RequestInit).headers as Record<string, string>

    expect(headers['Authorization']).toBe('Bearer test-glm-key')
    expect(headers['Content-Type']).toBe('application/json')
  })

  it('API 返回空 content 时，结果 content 为空字符串', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      json: async () => ({ choices: [{ message: { content: '' } }] }),
      text: async () => '',
    } as unknown as Response)

    const result = await callLLM(TEST_MESSAGES)
    expect(result.content).toBe('')
  })

  it('API 返回 choices 为空时，content 为空字符串', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      json: async () => ({ choices: [] }),
      text: async () => '',
    } as unknown as Response)

    const result = await callLLM(TEST_MESSAGES)
    expect(result.content).toBe('')
  })

  it('HTTP 错误时抛出异常', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(makeErrorResponse(401, 'Unauthorized'))

    await expect(callLLM(TEST_MESSAGES)).rejects.toThrow('401')
  })

  it('API Key 未配置时抛出异常', async () => {
    delete process.env.GLM_API_KEY

    await expect(callLLM(TEST_MESSAGES)).rejects.toThrow('API Key 未配置')
  })

  it('指定 provider 时使用对应的 API URL', async () => {
    process.env.NVIDIA_API_KEY = 'test-nvidia-key'
    vi.mocked(fetch).mockResolvedValueOnce(makeFetchResponse('ok'))

    await callLLM(TEST_MESSAGES, 0.7, 500, 'nvidia')

    const [url] = vi.mocked(fetch).mock.calls[0]
    expect(url as string).toContain('nvidia')

    delete process.env.NVIDIA_API_KEY
  })

  it('usage 字段缺失时，result.usage 为 undefined', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'hi' } }] }),
      text: async () => '',
    } as unknown as Response)

    const result = await callLLM(TEST_MESSAGES)
    expect(result.usage).toBeUndefined()
  })
})

// ==================== getModelForScene 测试 ====================

describe('getModelForScene', () => {
  beforeEach(() => {
    // 两套 provider 都要注入：question-evaluation / dialogue-generation 走 GLM，
    // open-ended-test / scene-analysis 走 NVIDIA。只设一套，另一半断言会读到默认值。
    process.env.GLM_MODEL_EVALUATION = 'test/glm-eval-model'
    process.env.GLM_MODEL_DIALOGUE = 'test/glm-dialogue-model'
    process.env.NVIDIA_MODEL_DIALOGUE = 'test/fast-model'
    process.env.NVIDIA_MODEL_EVALUATION = 'test/quality-model'
  })

  afterEach(() => {
    delete process.env.GLM_MODEL_EVALUATION
    delete process.env.GLM_MODEL_DIALOGUE
    delete process.env.NVIDIA_MODEL_DIALOGUE
    delete process.env.NVIDIA_MODEL_EVALUATION
  })

  // 路由契约（对应 src/lib/llm.ts 的 getModelForScene）：
  // 交互式场景（问答题评测、对话生成）走 GLM 非推理模型——NVIDIA 池内可用模型
  // 已全部是推理模型，reasoning_tokens 会吃满 max_tokens 让 content 返回空，
  // 空内容会被下游误判成「评测为差」；批量评测场景（开放式测试、场景分析）仍走 NVIDIA。
  const glmScenes: SceneType[] = ['question-evaluation', 'dialogue-generation']
  const nvidiaQualityScenes: SceneType[] = ['open-ended-test', 'scene-analysis']

  it.each(glmScenes)('场景 %s 走 GLM 非推理模型', (scene) => {
    const config = getModelForScene(scene)
    expect(config.provider).toBe('glm')
    expect(config.quality).toBe('fast')
    expect(config.model).toMatch(/^test\/glm-/)
  })

  it.each(nvidiaQualityScenes)('场景 %s 走 NVIDIA 高质量模型', (scene) => {
    const config = getModelForScene(scene)
    expect(config.provider).toBe('nvidia')
    expect(config.model).toBe('test/quality-model')
    expect(config.quality).toBe('quality')
  })

  it('评测模型与对话模型可分别配置', () => {
    expect(getModelForScene('question-evaluation').model).toBe('test/glm-eval-model')
    expect(getModelForScene('dialogue-generation').model).toBe('test/glm-dialogue-model')
  })

  it('GLM_MODEL_DIALOGUE 未配置时回落到评测模型', () => {
    delete process.env.GLM_MODEL_DIALOGUE

    const config = getModelForScene('dialogue-generation')
    expect(config.model).toBe('test/glm-eval-model')
  })

  it('环境变量变更后，模型配置随之变更（换模型验证）', () => {
    process.env.NVIDIA_MODEL_EVALUATION = 'test/new-quality-model'
    expect(getModelForScene('open-ended-test').model).toBe('test/new-quality-model')

    process.env.GLM_MODEL_EVALUATION = 'test/new-glm-model'
    expect(getModelForScene('question-evaluation').model).toBe('test/new-glm-model')
  })

  it('EOL 模型自动迁移到当前可用模型', () => {
    // 迁移表只作用于 NVIDIA 路径，所以用仍走 NVIDIA 的场景断言；
    // 同时覆盖评测位与对话位（default 分支）两个入口。
    process.env.NVIDIA_MODEL_EVALUATION = 'qwen/qwen3-next-80b-a3b-instruct'
    expect(getModelForScene('open-ended-test').model).toBe('z-ai/glm-5.3-flash')

    process.env.NVIDIA_MODEL_DIALOGUE = 'meta/llama-3.1-8b-instruct'
    expect(getModelForScene('general').model).toBe('z-ai/glm-5.3-flash')
  })

  it('所有场景类型都返回 provider 字段', () => {
    const scenes: SceneType[] = ['question-evaluation', 'dialogue-generation', 'scene-analysis', 'open-ended-test', 'general']
    for (const scene of scenes) {
      const config = getModelForScene(scene)
      expect(config.provider).toBeTruthy()
      expect(config.model).toBeTruthy()
      expect(config.quality).toMatch(/^(fast|balanced|quality)$/)
    }
  })
})

// ==================== getProviderConfig 测试 ====================

describe('getProviderConfig', () => {
  afterEach(() => {
    delete process.env.LLM_PROVIDER
    delete process.env.GLM_API_KEY
    delete process.env.GLM_MODEL
  })

  it('默认使用 glm 提供商', () => {
    process.env.GLM_API_KEY = 'key'
    const config = getProviderConfig()
    expect(config.provider).toBe('glm')
  })

  it('LLM_PROVIDER 环境变量可切换提供商', () => {
    process.env.LLM_PROVIDER = 'openai'
    process.env.OPENAI_API_KEY = 'openai-key'
    const config = getProviderConfig()
    expect(config.provider).toBe('openai')
    delete process.env.OPENAI_API_KEY
  })

  it('customModel 参数覆盖默认模型', () => {
    process.env.GLM_API_KEY = 'key'
    const config = getProviderConfig('glm', 'glm-4-plus')
    expect(config.model).toBe('glm-4-plus')
  })

  it('GLM_MODEL 环境变量可自定义模型名', () => {
    process.env.GLM_API_KEY = 'key'
    process.env.GLM_MODEL = 'glm-4.5'
    const config = getProviderConfig('glm')
    expect(config.model).toBe('glm-4.5')
  })
})

// ==================== callLLMForScene 测试 ====================

describe('callLLMForScene', () => {
  beforeEach(() => {
    // 两个 provider 的 key 都要在：场景路由按 sceneType 分流到 glm 或 nvidia，
    // 缺任一个都会在 callLLM 的 API Key 校验处抛错，测不到路由本身。
    process.env.GLM_API_KEY = 'test-glm-key'
    process.env.GLM_MODEL_EVALUATION = 'test/glm-eval-model'
    process.env.GLM_MODEL_DIALOGUE = 'test/glm-dialogue-model'
    process.env.NVIDIA_API_KEY = 'test-nvidia-key'
    process.env.NVIDIA_MODEL_DIALOGUE = 'test/fast-model'
    process.env.NVIDIA_MODEL_EVALUATION = 'test/quality-model'
    vi.stubGlobal('fetch', vi.fn())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    delete process.env.GLM_API_KEY
    delete process.env.GLM_MODEL_EVALUATION
    delete process.env.GLM_MODEL_DIALOGUE
    delete process.env.NVIDIA_API_KEY
    delete process.env.NVIDIA_MODEL_DIALOGUE
    delete process.env.NVIDIA_MODEL_EVALUATION
  })

  it('question-evaluation 场景调用 GLM 评测模型', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(makeFetchResponse('{"isCorrect":true}'))

    await callLLMForScene('question-evaluation', TEST_MESSAGES)

    const [url, options] = vi.mocked(fetch).mock.calls[0]
    const body = JSON.parse((options as RequestInit).body as string)
    expect(body.model).toBe('test/glm-eval-model')
    expect(url as string).toContain('bigmodel.cn')
  })

  it('dialogue-generation 场景调用 GLM 对话模型', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(makeFetchResponse('Hello!'))

    await callLLMForScene('dialogue-generation', TEST_MESSAGES)

    const [url, options] = vi.mocked(fetch).mock.calls[0]
    const body = JSON.parse((options as RequestInit).body as string)
    expect(body.model).toBe('test/glm-dialogue-model')
    expect(url as string).toContain('bigmodel.cn')
  })

  it('open-ended-test 场景调用 NVIDIA 评测模型', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(makeFetchResponse('ok'))

    await callLLMForScene('open-ended-test', TEST_MESSAGES)

    const [url, options] = vi.mocked(fetch).mock.calls[0]
    const body = JSON.parse((options as RequestInit).body as string)
    expect(body.model).toBe('test/quality-model')
    expect(url as string).toContain('nvidia')
  })

  it('返回结构与 callLLM 一致', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(makeFetchResponse('test response'))

    const result = await callLLMForScene('general', TEST_MESSAGES)

    expect(result).toHaveProperty('content')
    expect(typeof result.content).toBe('string')
  })
})
