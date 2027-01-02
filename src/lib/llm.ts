/**
 * 大语言模型调用模块
 * 支持多模型厂商快速切换
 *
 * 支持的提供商:
 * - openai: OpenAI GPT 系列
 * - azure: Azure OpenAI
 * - anthropic: Claude 系列
 * - google: Gemini 系列
 * - mistral: Mistral AI
 * - groq: Groq (高速推理)
 * - deepseek: DeepSeek
 * - glm: 智谱 AI (GLM-4)
 * - nvidia: NVIDIA NIM
 * - custom: 自定义 OpenAI 兼容 API
 */

import { recordUsage } from '@/lib/usage/context'

// ==================== 类型定义 ====================

/**
 * LLM 协议消息（OpenAI 兼容的 chat message）。
 *
 * 为什么叫 LLMMessage 而不是 Message：它与界面消息（UiMessage）不是一回事——
 * 这里多一个 system 角色，content 是「发给模型的上下文」，不是「要渲染的一句话」。
 * 同名会让两套东西在 grep 与类型补全里混成一体，于是有人把界面消息直接塞进
 * messages 数组（少 system、字段名也不同），错误要等运行时才暴露。
 * 名字里带 LLM 就是画边界：看到它就知道这不是界面消息。
 */
export interface LLMMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface LLMResponse {
  content: string
  usage?: {
    prompt_tokens: number
    completion_tokens: number
    total_tokens: number
  }
}

export type LLMProvider =
  | 'openai'
  | 'azure'
  | 'anthropic'
  | 'google'
  | 'mistral'
  | 'groq'
  | 'deepseek'
  | 'glm'
  | 'nvidia'
  | 'custom'

export interface LLMConfig {
  provider: LLMProvider
  model: string
  apiKey?: string
  baseUrl?: string
  temperature?: number
  maxTokens?: number
}

// ==================== 提供商配置 ====================

/**
 * 获取环境变量配置
 */
function getEnvConfig(): Record<LLMProvider, Partial<LLMConfig>> {
  return {
    openai: {
      apiKey: process.env.OPENAI_API_KEY,
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    },
    azure: {
      apiKey: process.env.AZURE_OPENAI_API_KEY,
      baseUrl: process.env.AZURE_OPENAI_ENDPOINT,
      model: process.env.AZURE_OPENAI_MODEL || 'gpt-4',
    },
    anthropic: {
      apiKey: process.env.ANTHROPIC_API_KEY,
      model: process.env.ANTHROPIC_MODEL || 'claude-3-sonnet-20240229',
    },
    google: {
      apiKey: process.env.GOOGLE_API_KEY,
      model: process.env.GOOGLE_MODEL || 'gemini-1.5-flash',
    },
    mistral: {
      apiKey: process.env.MISTRAL_API_KEY,
      model: process.env.MISTRAL_MODEL || 'mistral-large-latest',
    },
    groq: {
      apiKey: process.env.GROQ_API_KEY,
      model: process.env.GROQ_MODEL || 'llama-3.1-8b-instant',
    },
    deepseek: {
      apiKey: process.env.DEEPSEEK_API_KEY,
      model: process.env.DEEPSEEK_MODEL || 'deepseek-chat',
    },
    glm: {
      apiKey: process.env.GLM_API_KEY,
      baseUrl: process.env.GLM_API_URL || 'https://open.bigmodel.cn/api/paas/v4',
      model: process.env.GLM_MODEL || 'glm-4-flash',
    },
    nvidia: {
      apiKey: process.env.NVIDIA_API_KEY,
      baseUrl: process.env.NVIDIA_API_URL || 'https://integrate.api.nvidia.com/v1',
      model: process.env.NVIDIA_MODEL || 'meta/llama-3.1-8b-instruct',
    },
    custom: {
      apiKey: process.env.CUSTOM_API_KEY,
      baseUrl: process.env.CUSTOM_API_URL,
      model: process.env.CUSTOM_MODEL || 'default',
    },
  }
}

/**
 * 获取提供商配置
 */
export function getProviderConfig(
  provider?: LLMProvider,
  customModel?: string
): LLMConfig {
  const envConfig = getEnvConfig()
  const targetProvider = provider || (process.env.LLM_PROVIDER as LLMProvider) || 'glm'

  const config = envConfig[targetProvider]
  if (!config.apiKey) {
    console.warn(`[LLM] ${targetProvider} 未配置完整，尝试使用备用配置`)
  }

  return {
    provider: targetProvider,
    model: customModel || config.model || 'default',
    apiKey: config.apiKey,
    baseUrl: config.baseUrl,
  }
}

// ==================== 核心 API ====================

/**
 * 调用大语言模型
 *
 * 使用示例:
 * ```typescript
 * // 使用默认提供商
 * const response = await callLLM(messages)
 *
 * // 指定提供商
 * const response = await callLLM(messages, 0.7, 1000, 'nvidia')
 *
 * // 指定提供商和模型
 * const response = await callLLM(messages, 0.7, 1000, 'openai', 'gpt-4o')
 * ```
 *
 * @param messages 消息列表
 * @param temperature 温度参数 (0-1)
 * @param maxTokens 最大token数
 * @param provider 提供商名称
 * @param model 模型名称 (可选，覆盖默认模型)
 * @returns 模型响应
 */
/**
 * 非流式 LLM 调用的硬超时。
 *
 * 上游悬挂时 fetch 默认可以等几分钟；这里必须在 60s 内抛错，
 * 让调用方（如对话分析路由）走已有兜底，而不是把请求挂死。
 */
const LLM_TIMEOUT_MS = 60_000
/** 流式首字节与空闲超时：长回复不应被 60s 总时长误杀，但上游挂起必须尽快失败 */
const LLM_STREAM_FIRST_CHUNK_TIMEOUT_MS = 15_000
const LLM_STREAM_IDLE_TIMEOUT_MS = 30_000

/** 合并外部取消信号与内部超时信号（不依赖 AbortSignal.any 的运行时版本） */
function combineSignals(signals: (AbortSignal | undefined)[]): AbortSignal | undefined {
  const valid = signals.filter((s): s is AbortSignal => !!s)
  if (valid.length === 0) return undefined
  if (valid.length === 1) return valid[0]
  const controller = new AbortController()
  for (const s of valid) {
    if (s.aborted) {
      controller.abort(s.reason)
      return controller.signal
    }
    s.addEventListener('abort', () => controller.abort(s.reason), { once: true })
  }
  return controller.signal
}

export async function callLLM(
  messages: LLMMessage[],
  temperature: number = 0.7,
  maxTokens: number = 1000,
  provider?: LLMProvider,
  model?: string,
  signal?: AbortSignal
): Promise<LLMResponse> {
  const startTime = Date.now()

  try {
    const config = getProviderConfig(provider, model)
    console.log(`[LLM] 使用提供商: ${config.provider}, 模型: ${config.model}`)

    if (!config.apiKey) {
      throw new Error(`[LLM] ${config.provider} 的 API Key 未配置`)
    }

    // 构建请求体
    const requestBody = {
      model: config.model,
      messages: messages.map((msg) => ({
        role: msg.role,
        content: msg.content,
      })),
      temperature,
      max_tokens: maxTokens,
      top_p: 0.95,
    }

    // 构建 API URL
    const baseUrl = config.baseUrl || 'https://api.openai.com/v1'
    const apiUrl = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`

    console.log('[LLM] 请求 URL:', apiUrl)
    console.log('[LLM] 请求消息:', messages)

    const timeoutSignal =
      typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(LLM_TIMEOUT_MS)
        : undefined
    const effectiveSignal = combineSignals([timeoutSignal, signal])

    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(requestBody),
      ...(effectiveSignal ? { signal: effectiveSignal } : {}),
    })

    if (!response.ok) {
      const errorText = await response.text().catch(() => '')
      console.error('[LLM] API错误:', response.status, errorText)
      await recordUsage({
        capability: 'llm',
        unit: 'calls',
        quantity: 1,
        route: 'llm.callLLM',
        provider: config.provider,
        model: config.model,
        status: 'error',
      })
      throw new Error(`API调用失败: ${response.status} - ${errorText}`)
    }

    const data = await response.json()
    const content = data.choices?.[0]?.message?.content || ''
    const finishReason = data.choices?.[0]?.finish_reason

    // 空内容必须显式暴露：推理模型吃满 max_tokens 时 content 为空，静默返回会让上游误判
    if (!content.trim()) {
      console.warn('[LLM] 响应内容为空, finish_reason=' + finishReason + ', usage=' + JSON.stringify(data.usage))
    }

    console.log('[LLM] 响应内容:', content, '| finish_reason:', finishReason)
    console.log('[LLM] 调用耗时:', Date.now() - startTime, 'ms')
    console.log('[LLM] Token 使用:', data.usage)

    await recordUsage({
      capability: 'llm',
      unit: 'tokens',
      quantity: Number(data.usage?.total_tokens) || 0,
      route: 'llm.callLLM',
      provider: config.provider,
      model: config.model,
      status: content.trim() ? 'success' : 'error',
    })

    return {
      content,
      usage: data.usage
        ? {
            prompt_tokens: data.usage.prompt_tokens,
            completion_tokens: data.usage.completion_tokens,
            total_tokens: data.usage.total_tokens,
          }
        : undefined,
    }
  } catch (error) {
    console.error('[LLM] 调用失败:', error)
    throw error
  }
}

/**
 * 流式调用大语言模型
 *
 * 使用示例:
 * ```typescript
 * await callLLMStream(
 *   messages,
 *   (chunk) => console.log(chunk),
 *   0.7,
 *   1000,
 *   'nvidia'
 * )
 * ```
 *
 * @param messages 消息列表
 * @param onChunk 收到数据块的回调
 * @param temperature 温度参数
 * @param maxTokens 最大token数
 * @param provider 提供商名称
 * @param model 模型名称 (可选)
 */
export async function callLLMStream(
  messages: LLMMessage[],
  onChunk: (chunk: string) => void,
  temperature: number = 0.7,
  maxTokens: number = 1000,
  provider?: LLMProvider,
  model?: string,
  /**
   * 调用方取消信号。客户端断开（SSE cancel / request.signal）时必须传导到这里，
   * 由 fetch 断开上游连接，避免已经没人要的生成继续计费。
   */
  signal?: AbortSignal
): Promise<void> {
  console.log('[LLM Stream] 开始流式调用:', new Date().toISOString())

  const config = getProviderConfig(provider, model)
  // 0014（HC-001）：捕获流末尾 usage 帧（最后一个为准）；实测 GLM 与 NVIDIA 均返回。
  let streamUsage: { total: number } | null = null
  let streamedChars = 0
  try {
    console.log(`[LLM Stream] 使用提供商: ${config.provider}, 模型: ${config.model}`)

    if (!config.apiKey) {
      throw new Error(`[LLM Stream] ${config.provider} 的 API Key 未配置`)
    }

    // 构建请求体
    const requestBody = {
      model: config.model,
      messages: messages.map((msg) => ({
        role: msg.role,
        content: msg.content,
      })),
      temperature,
      max_tokens: maxTokens,
      top_p: 0.95,
      stream: true,
      // 0014（HC-001）：请求末尾 usage 帧；provider 不支持时无此帧，落 tokens_est 估算（不计额度）
      stream_options: { include_usage: true },
    }

    // 构建 API URL
    const baseUrl = config.baseUrl || 'https://api.openai.com/v1'
    const apiUrl = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`

    // 首字节/空闲超时归并进同一个 signal：超时即中止 fetch 与 reader，不留悬挂上游。
    const timeoutController = new AbortController()
    const effectiveSignal = combineSignals([signal, timeoutController.signal])
    let timeoutReason: string | null = null
    let readTimer: ReturnType<typeof setTimeout> | undefined
    const armReadTimer = (ms: number, label: string) => {
      if (readTimer) clearTimeout(readTimer)
      readTimer = setTimeout(() => {
        timeoutReason = label
        timeoutController.abort(new Error(`[LLM Stream] ${label}超时 ${ms}ms`))
      }, ms)
    }

    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(requestBody),
      ...(effectiveSignal ? { signal: effectiveSignal } : {}),
    })

    if (!response.ok) {
      const errorText = await response.text().catch(() => '')
      throw new Error(`API流式调用失败: ${response.status} - ${errorText}`)
    }

    const reader = response.body?.getReader()
    if (!reader) {
      throw new Error('无法获取响应流')
    }

    const decoder = new TextDecoder()
    let lineBuffer = ''
    const handleLine = (rawLine: string) => {
      const line = rawLine.replace(/\r$/, '')
      if (!line.startsWith('data:')) return
      const data = line.slice(5).trim()
      if (!data || data === '[DONE]') return

      try {
        const parsed = JSON.parse(data)
        const content = parsed.choices?.[0]?.delta?.content || ''
        if (content) {
          onChunk(content)
          streamedChars += content.length
        }
        if (parsed.usage?.total_tokens != null) {
          streamUsage = { total: Number(parsed.usage.total_tokens) }
        }
      } catch (e) {
        // 断帧/非 JSON 行留可观测日志，不静默丢 token（P-18）
        console.warn('[LLM Stream] 无法解析 SSE 数据帧:', data.slice(0, 200), e)
      }
    }

    let firstChunk = true
    try {
      while (true) {
        if (signal?.aborted || timeoutController.signal.aborted) break
        armReadTimer(
          firstChunk ? LLM_STREAM_FIRST_CHUNK_TIMEOUT_MS : LLM_STREAM_IDLE_TIMEOUT_MS,
          firstChunk ? '首字节' : '读取空闲'
        )
        let readResult: ReadableStreamReadResult<Uint8Array>
        try {
          readResult = await reader.read()
        } catch (e) {
          if (timeoutReason) throw new Error(`[LLM Stream] ${timeoutReason}超时`)
          throw e
        } finally {
          if (readTimer) clearTimeout(readTimer)
        }
        firstChunk = false
        const { done, value } = readResult
        if (done) break

        // { stream: true } 保证跨 chunk 的多字节中文不会被截断；
        // lineBuffer 保留不完整的 SSE 行，交给下一个 chunk 拼齐（P-18）。
        lineBuffer += decoder.decode(value, { stream: true })
        let newlineIndex: number
        while ((newlineIndex = lineBuffer.indexOf('\n')) !== -1) {
          handleLine(lineBuffer.slice(0, newlineIndex))
          lineBuffer = lineBuffer.slice(newlineIndex + 1)
        }
      }
      lineBuffer += decoder.decode()
      if (lineBuffer.length > 0) handleLine(lineBuffer)
    } finally {
      if (readTimer) clearTimeout(readTimer)
      void reader.cancel().catch(() => {})
    }

    console.log('[LLM Stream] 流式调用完成')
    // 客户端中止/超时会 break 出循环并落到这里（不走 catch），必须补判状态（评审 HIGH）
    const finalStatus = signal?.aborted ? 'aborted' : timeoutController.signal.aborted ? 'error' : 'success'
    await recordStreamUsage(finalStatus, streamUsage, streamedChars, config)
  } catch (error) {
    await recordStreamUsage(signal?.aborted ? 'aborted' : 'error', streamUsage, streamedChars, config)
    console.error('[LLM Stream] 流式调用失败:', error)
    throw error
  }
}

/** 0014：按是否捕获到 usage 帧决定单位（tokens 计额度 / tokens_est 只展示）；status 由调用路径定。 */
async function recordStreamUsage(
  status: 'success' | 'aborted' | 'error',
  streamUsage: { total: number } | null,
  streamedChars: number,
  config: { provider: string; model: string },
): Promise<void> {
  if (streamUsage && streamUsage.total > 0) {
    await recordUsage({
      capability: 'llm',
      unit: 'tokens',
      quantity: streamUsage.total,
      route: 'llm.callLLMStream',
      provider: config.provider,
      model: config.model,
      status,
    })
    return
  }
  // 无 usage 帧（provider 不支持 stream_options）→ 按字符估算，HC-001 拍板：不计入额度
  await recordUsage({
    capability: 'llm',
    unit: 'tokens_est',
    quantity: Math.ceil(streamedChars / 4),
    route: 'llm.callLLMStream',
    provider: config.provider,
    model: config.model,
    status,
  })
}

// ==================== 智能模型路由 ====================

/**
 * 模型质量等级
 */
export type ModelQuality = 'fast' | 'balanced' | 'quality'

/**
 * 场景类型
 */
export type SceneType =
  | 'question-evaluation'    // 问答题评测
  | 'dialogue-generation'    // 对话生成
  | 'scene-analysis'         // 场景分析
  | 'open-ended-test'        // 开放式测试
  | 'general'                // 通用

/**
 * NVIDIA NIM 废弃模型 → 当前可用模型迁移表。
 * 废弃模型会返回 410 Gone，导致整条链路 500。命中即自动切换。
 */
const NVIDIA_EOL_MODEL_FALLBACK: Record<string, string> = {
  'qwen/qwen3-next-80b-a3b-instruct': 'z-ai/glm-5.3-flash',
  'meta/llama-3.1-8b-instruct': 'z-ai/glm-5.3-flash',
  'meta/llama-3.1-70b-instruct': 'z-ai/glm-5.3-flash',
  'meta/llama-3.3-70b-instruct': 'z-ai/glm-5.3-flash',
  'meta/llama-3.1-405b-instruct': 'z-ai/glm-5.3-flash',
}

/** 解析 NVIDIA 模型：配置命中废弃名单时自动迁移，否则原样返回（保留自定义覆盖能力） */
function resolveNvidiaModel(configured: string | undefined, fallback: string): string {
  const candidate = configured || fallback
  return NVIDIA_EOL_MODEL_FALLBACK[candidate] ?? candidate
}

/**
 * 获取场景对应的模型配置
 * @param sceneType 场景类型
 * @returns 模型配置
 */
export function getModelForScene(sceneType: SceneType): {
  provider: LLMProvider
  model: string
  quality: ModelQuality
} {
  // NVIDIA NIM 会定期让模型 EOL（HTTP 410 Gone）。硬编码具体模型名是单点故障：
  // 配置命中废弃名单时自动迁移到当前可用的等价模型，新增废弃模型只需在此补一行。
  const nvidiaEvaluationModel = resolveNvidiaModel(process.env.NVIDIA_MODEL_EVALUATION, 'z-ai/glm-5.3-flash')
  const nvidiaDialogueModel = resolveNvidiaModel(process.env.NVIDIA_MODEL_DIALOGUE, 'z-ai/glm-5.3-flash')

  // 第一性原理：交互式评估/对话的预算是"内容 token"，而 NVIDIA 池内可用模型已全部是推理模型
  // （reasoning_tokens 会占满 max_tokens，content 返回空）。空内容会让下游把"没评估"当成
  // "评估为差"，直接产生假反馈。评估与对话改用 GLM 直连的非推理模型：延迟 3-5s，输出全是内容。
  const glmEvaluationModel = process.env.GLM_MODEL_EVALUATION || 'glm-4-flash'
  const glmDialogueModel = process.env.GLM_MODEL_DIALOGUE || glmEvaluationModel

  switch (sceneType) {
    // 问答题评测 - 使用 GLM 非推理模型（NVIDIA 池已无可用非推理模型）
    case 'question-evaluation':
      return {
        provider: 'glm',
        model: glmEvaluationModel,
        quality: 'fast',
      }

    // 开放式测试 - 使用测评模型
    case 'open-ended-test':
      return {
        provider: 'nvidia',
        model: nvidiaEvaluationModel,
        quality: 'quality',
      }

    // 场景分析 - 使用测评模型
    case 'scene-analysis':
      return {
        provider: 'nvidia',
        model: nvidiaEvaluationModel,
        quality: 'quality',
      }

    // 对话生成 - 同样使用 GLM 非推理模型，保证低延迟与完整内容
    case 'dialogue-generation':
      return {
        provider: 'glm',
        model: glmDialogueModel,
        quality: 'fast',
      }

    // 默认使用对话生成模型
    default:
      return {
        provider: (process.env.LLM_PROVIDER as LLMProvider) || 'nvidia',
        model: nvidiaDialogueModel,
        quality: 'balanced',
      }
  }
}

/**
 * 根据场景调用大语言模型
 *
 * @param sceneType 场景类型
 * @param messages 消息列表
 * @param temperature 温度参数
 * @param maxTokens 最大token数
 * @returns 模型响应
 */
export async function callLLMForScene(
  sceneType: SceneType,
  messages: LLMMessage[],
  temperature: number = 0.7,
  maxTokens: number = 1000,
  signal?: AbortSignal
): Promise<LLMResponse> {
  const config = getModelForScene(sceneType)

  console.log(`[LLM] 场景: ${sceneType}, 使用模型: ${config.model} (${config.quality})`)

  return callLLM(messages, temperature, maxTokens, config.provider, config.model, signal)
}

/**
 * 流式调用 - 根据场景
 */
export async function callLLMStreamForScene(
  sceneType: SceneType,
  messages: LLMMessage[],
  onChunk: (chunk: string) => void,
  temperature: number = 0.7,
  maxTokens: number = 1000,
  signal?: AbortSignal
): Promise<void> {
  const config = getModelForScene(sceneType)

  console.log(`[LLM Stream] 场景: ${sceneType}, 使用模型: ${config.model} (${config.quality})`)

  return callLLMStream(messages, onChunk, temperature, maxTokens, config.provider, config.model, signal)
}

// ==================== 便捷函数 ====================

/**
 * 快速切换提供商的便捷函数
 */
export const llm = {
  /**
   * 使用 OpenAI
   */
  openai: (messages: LLMMessage[], temperature?: number, maxTokens?: number, model?: string) =>
    callLLM(messages, temperature, maxTokens, 'openai', model),

  /**
   * 使用 Claude
   */
  claude: (messages: LLMMessage[], temperature?: number, maxTokens?: number, model?: string) =>
    callLLM(messages, temperature, maxTokens, 'anthropic', model),

  /**
   * 使用 Gemini
   */
  gemini: (messages: LLMMessage[], temperature?: number, maxTokens?: number, model?: string) =>
    callLLM(messages, temperature, maxTokens, 'google', model),

  /**
   * 使用 Groq (高速推理)
   */
  groq: (messages: LLMMessage[], temperature?: number, maxTokens?: number, model?: string) =>
    callLLM(messages, temperature, maxTokens, 'groq', model),

  /**
   * 使用 DeepSeek
   */
  deepseek: (messages: LLMMessage[], temperature?: number, maxTokens?: number, model?: string) =>
    callLLM(messages, temperature, maxTokens, 'deepseek', model),

  /**
   * 使用 GLM
   */
  glm: (messages: LLMMessage[], temperature?: number, maxTokens?: number, model?: string) =>
    callLLM(messages, temperature, maxTokens, 'glm', model),

  /**
   * 使用 NVIDIA
   */
  nvidia: (messages: LLMMessage[], temperature?: number, maxTokens?: number, model?: string) =>
    callLLM(messages, temperature, maxTokens, 'nvidia', model),

  /**
   * 使用高质量模型 (70B)
   */
  quality: (messages: LLMMessage[], temperature?: number, maxTokens?: number) =>
    callLLM(messages, temperature, maxTokens, 'nvidia', process.env.NVIDIA_MODEL_QUALITY || 'meta/llama-3.1-70b-instruct'),

  /**
   * 使用快速模型 (8B)
   */
  fast: (messages: LLMMessage[], temperature?: number, maxTokens?: number) =>
    callLLM(messages, temperature, maxTokens, 'nvidia', process.env.NVIDIA_MODEL_FAST || 'meta/llama-3.1-8b-instruct'),
}

// ==================== 提供商列表 ====================

/**
 * 获取所有支持的提供商列表
 */
export function getSupportedProviders(): { id: LLMProvider; name: string; description: string }[] {
  return [
    { id: 'openai', name: 'OpenAI', description: 'GPT-4, GPT-4o, GPT-3.5' },
    { id: 'azure', name: 'Azure OpenAI', description: '企业级 OpenAI 服务' },
    { id: 'anthropic', name: 'Anthropic', description: 'Claude 3 系列' },
    { id: 'google', name: 'Google', description: 'Gemini 系列' },
    { id: 'mistral', name: 'Mistral', description: 'Mistral Large, Medium' },
    { id: 'groq', name: 'Groq', description: '超高速推理 (Llama, Mixtral)' },
    { id: 'deepseek', name: 'DeepSeek', description: 'DeepSeek Chat, Coder' },
    { id: 'glm', name: '智谱 AI', description: 'GLM-4 系列' },
    { id: 'nvidia', name: 'NVIDIA', description: 'NVIDIA NIM (Llama, Mistral)' },
    { id: 'custom', name: '自定义', description: 'OpenAI 兼容 API' },
  ]
}
