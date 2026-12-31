import type { ModelReviewIssue } from './types'
import fs from 'node:fs'
import path from 'node:path'

// --- llm ---
export interface CompletionRequest {
  system: string
  user: string
  maxTokens?: number
  temperature?: number
  timeoutMs?: number
}

/** Small transport boundary: generators only depend on this interface, so tests never make network calls. */
export interface LlmClient {
  readonly model: string
  readonly reviewer: boolean
  complete(request: CompletionRequest): Promise<Record<string, unknown>>
}

export interface ClientConfig { provider?: 'openai' | 'anthropic'; apiBase: string; apiKey: string; model: string; timeoutMs?: number; retryDelayMs?: number; fetchImpl?: typeof fetch }

/** An empty/truncated answer is a retryable output failure, never a silently accepted response. */
class ModelOutputError extends Error {
  constructor(message: string) { super(message); this.name = 'ModelOutputError' }
}

/** Find the first complete balanced JSON object in prose without repairing its contents. */
function firstBalancedObject(text: string): { value: unknown; error?: unknown } | undefined {
  const start = text.indexOf('{')
  if (start < 0) return undefined
  let depth = 0, inString = false, escaped = false, end = -1
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') { inString = true; continue }
    if (ch === '{') depth++
    else if (ch === '}' && --depth === 0) { end = i; break }
  }
  if (end < 0) return undefined
  try { return { value: JSON.parse(text.slice(start, end + 1)) } }
  catch (error) { return { value: undefined, error } }
}

/** Extract one JSON object. Tolerates a Markdown fence or surrounding prose and ignores text after the first complete object; never repairs malformed JSON. */
export function parseModelJson(raw: string): Record<string, unknown> {
  let text = String(raw || '').trim()
  const fenced = text.match(/^\x60\x60\x60(?:json)?\s*\n?([\s\S]*?)\n?\x60\x60\x60$/i)
  if (fenced) text = fenced[1].trim()
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch {
    const candidate = firstBalancedObject(text)
    if (!candidate) throw new ModelOutputError('MODEL_JSON_INVALID: response does not contain a complete JSON object')
    if (candidate.error) { const ending = text.slice(-160).replace(/\s+/g, ' '); throw new ModelOutputError('MODEL_JSON_INVALID (raw chars=' + text.length + ', ending=' + JSON.stringify(ending) + '): ' + (candidate.error as Error).message) }
    parsed = candidate.value
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new ModelOutputError('MODEL_JSON_INVALID: expected a JSON object')
  return parsed as Record<string, unknown>
}

export function status402(error: unknown): boolean { return error instanceof HttpStatusError && error.status === 402 }

export function createLlmClient(config: ClientConfig): LlmClient {
  const provider = config.provider ?? 'openai'
  if (provider !== 'openai' && provider !== 'anthropic') throw new Error('INVALID_MODEL_PROVIDER: ' + String(provider))
  const apiBase = String(config.apiBase ?? '').trim()
  const apiKey = String(config.apiKey ?? '').trim()
  const model = String(config.model ?? '').trim()
  if (!apiBase) throw new Error('MISSING_MODEL_API_BASE')
  if (!apiKey) throw new Error('MISSING_MODEL_API_KEY')
  if (!model) throw new Error('MISSING_MODEL_NAME')
  const timeoutMs = config.timeoutMs ?? 180_000
  const retryDelayMs = Math.max(0, config.retryDelayMs ?? 800)
  const doFetch: typeof fetch = config.fetchImpl ?? fetch
  async function callOnce(request: CompletionRequest): Promise<string> {
    const timeout = request.timeoutMs ?? timeoutMs
    if (provider === 'anthropic') {
      const response = await doFetch(apiBase.replace(/\/+$/, '') + '/v1/messages', {
        method: 'POST', signal: AbortSignal.timeout(timeout),
        headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        // Anthropic's Messages API accepts both fields; the codekey Claude relay rejects temperature and cache_control system blocks with claude_conversion_unsupported. Keep the portable subset so real generation does not fail before inference.
        body: JSON.stringify({ model, max_tokens: request.maxTokens ?? 8192, system: request.system, messages: [{ role: 'user', content: request.user }] }),
      })
      if (!response.ok) throw new HttpStatusError(response.status, (await response.text()).slice(0, 300))
      const data: any = await response.json()
      if (Array.isArray(data?.content)) return data.content.filter((x: any) => x?.type === 'text').map((x: any) => x.text).join('')
      return String(data?.content ?? '')
    }
    const response = await doFetch(apiBase.replace(/\/+$/, '') + '/chat/completions', {
      method: 'POST', signal: AbortSignal.timeout(timeout),
      headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + apiKey },
      body: JSON.stringify({ model, temperature: request.temperature ?? 0.2, max_tokens: request.maxTokens ?? 8192, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: request.system }, { role: 'user', content: request.user }] }),
    })
    if (!response.ok) throw new HttpStatusError(response.status, (await response.text()).slice(0, 300))
    const data: any = await response.json()
    const message = data?.choices?.[0]?.message ?? {}
    // Reasoning traces are not a final answer; fail explicitly when content is empty.
    return String(message.content ?? '')
  }
  return {
    model,
    reviewer: false,
    async complete(request) {
      let last: unknown
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const raw = await callOnce(request)
          if (!raw.trim()) throw new ModelOutputError('MODEL_EMPTY_CONTENT')
          return parseModelJson(raw)
        } catch (error) {
          last = error
          const status = error instanceof HttpStatusError ? error.status : 0
          const retryable = status === 429 || status >= 500 || error instanceof TypeError || error instanceof ModelOutputError || (error as Error).name === 'TimeoutError'
          if (!retryable || attempt === 3) break
          await new Promise((resolve) => setTimeout(resolve, retryDelayMs * attempt))
        }
      }
      throw new Error((status402(last) ? 'INSUFFICIENT_MODEL_BALANCE: ' : 'MODEL_CALL_FAILED: ') + ((last as Error)?.message?.slice(0, 300) ?? 'unknown'))
    },
  }
}

class HttpStatusError extends Error {
  constructor(readonly status: number, body: string) { super('HTTP ' + status + ': ' + body) }
}

function providerFromEnv(name: string): 'openai' | 'anthropic' {
  const raw = requireEnv(name)
  if (raw !== 'openai' && raw !== 'anthropic') throw new Error('INVALID_MODEL_PROVIDER: ' + name + ' must be openai or anthropic; got ' + raw)
  return raw
}

/** Generation model env contract. No provider/model is hard-coded; unknown providers fail closed. */
export function generationClientFromEnv(): LlmClient {
  const provider = providerFromEnv('CONTENT_LLM_PROVIDER')
  return createLlmClient({ provider, apiBase: requireEnv('CONTENT_LLM_API_BASE'), apiKey: requireEnv('CONTENT_LLM_API_KEY'), model: requireEnv('CONTENT_LLM_MODEL') })
}

/** The CLI never silently skips review or switches to a hard-coded provider when config is missing. */
export function reviewClientFromEnv(): LlmClient {
  const provider = providerFromEnv('CONTENT_REVIEW_PROVIDER')
  const client = createLlmClient({ provider, apiBase: requireEnv('CONTENT_REVIEW_API_BASE'), apiKey: requireEnv('CONTENT_REVIEW_API_KEY'), model: requireEnv('CONTENT_REVIEW_MODEL') })
  return { ...client, reviewer: true }
}

/** Optional strictness hooks; legacy callers omit every field and keep the original wire contract. */
export interface ReviewOptions {
  /** Require each issue code to belong to this closed set. */
  allowedCodes?: readonly string[]
  /** Return minor findings alongside blockers (default false: blockers only). */
  includeMinor?: boolean
  /** Replace the default 'Review this JSON data:' user message. */
  buildUser?: (data: unknown) => string
  /** Validate or enrich one raw issue entry before the standard wire checks. */
  normalizeEntry?: (entry: Record<string, unknown>, index: number) => Record<string, unknown>
  /** Observe the raw model envelope once a valid JSON object is parsed. */
  onRawResponse?: (raw: Record<string, unknown>) => void
}

export async function reviewWithClient(client: LlmClient, system: string, data: unknown, maxTokens = 1800, options: ReviewOptions = {}): Promise<ModelReviewIssue[]> {
  if (!client.reviewer) throw new Error('REVIEW_CLIENT_NOT_MARKED_INDEPENDENT')
  const user = options.buildUser ? options.buildUser(data) : 'Review this JSON data:\n' + JSON.stringify(data, null, 1)
  const raw = await client.complete({ system, user, maxTokens, temperature: 0 })
  options.onRawResponse?.(raw)
  if (!Array.isArray(raw.issues)) throw new Error('REVIEW_RESPONSE_INVALID: expected {issues:[...]}')
  const issues: ModelReviewIssue[] = []
  for (let index = 0; index < raw.issues.length; index++) {
    const item = raw.issues[index]
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('REVIEW_RESPONSE_INVALID: issues[' + index + '] must be an object')
    const original = item as Record<string, unknown>
    const entry = (options.normalizeEntry ? options.normalizeEntry(original, index) : original) as Record<string, unknown>
    if (typeof entry.path !== 'string' || !entry.path.trim()) throw new Error('REVIEW_RESPONSE_INVALID: issues[' + index + '].path must be a nonempty string')
    if (typeof entry.code !== 'string' || !entry.code.trim()) throw new Error('REVIEW_RESPONSE_INVALID: issues[' + index + '].code must be a nonempty string')
    if (entry.severity !== 'blocker' && entry.severity !== 'minor') throw new Error('REVIEW_RESPONSE_INVALID: issues[' + index + '].severity must be exactly blocker or minor')
    if (typeof entry.reason !== 'string' || !entry.reason.trim()) throw new Error('REVIEW_RESPONSE_INVALID: issues[' + index + '].reason must be a nonempty string')
    if (options.allowedCodes && !options.allowedCodes.includes(entry.code)) throw new Error('REVIEW_RESPONSE_INVALID: issues[' + index + '].code must be one of ' + options.allowedCodes.join(','))
    if (entry.evidence !== undefined && (typeof entry.evidence !== 'string' || !entry.evidence.trim())) throw new Error('REVIEW_RESPONSE_INVALID: issues[' + index + '].evidence must be a nonempty string')
    if (entry.fix !== undefined && (typeof entry.fix !== 'string' || !entry.fix.trim())) throw new Error('REVIEW_RESPONSE_INVALID: issues[' + index + '].fix must be a nonempty string')
    // When a rubric supplies evidence/fix, fold them into reason so downstream quality errors stay actionable on the legacy wire.
    const evidence = typeof entry.evidence === 'string' ? entry.evidence.trim() : ''
    const fix = typeof entry.fix === 'string' ? entry.fix.trim() : ''
    const reason = (entry.reason.trim() + (evidence ? ' | Evidence: ' + evidence : '') + (fix ? ' | Fix: ' + fix : '')).slice(0, 500)
    issues.push({ path: entry.path.slice(0, 160), code: entry.code.slice(0, 80), blocker: entry.severity === 'blocker', reason })
  }
  // A malformed item is never a silent pass or a silent non-blocker: every entry must satisfy the review wire contract.
  return options.includeMinor ? issues : issues.filter((issue) => issue.blocker)
}

// --- env ---
/** Minimal .env.local loader. Existing process env always wins; never prints values. */
export function loadLocalEnv(repoRoot = process.cwd()): void {
  const envPath = path.join(repoRoot, '.env.local')
  if (!fs.existsSync(envPath)) return
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/)
    if (!match || process.env[match[1]] !== undefined) continue
    let value = match[2]
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1)
    process.env[match[1]] = value
  }
}

export interface ParsedArgs { values: Record<string, string>; flags: Set<string> }

const VALUE_OPTIONS = new Set(['--sub-scene', '--scene', '--type', '--id', '--locale', '--out', '--max-attempts'])
const BOOLEAN_FLAGS = new Set(['--apply', '--publish', '--help', '--dry-run'])

export function parseArgs(argv: readonly string[]): ParsedArgs {
  const values: Record<string, string> = {}
  const flags = new Set<string>()
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--') continue
    if (BOOLEAN_FLAGS.has(arg)) { flags.add(arg); continue }
    if (VALUE_OPTIONS.has(arg)) {
      const value = argv[i + 1]
      if (!value || value.startsWith('--')) throw new Error(`Missing value for ${arg}`)
      values[arg.slice(2)] = value; i++; continue
    }
    throw new Error(`Unknown argument: ${arg}`)
  }
  return { values, flags }
}

export function requireEnv(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`Missing environment variable: ${name}`)
  return value
}

// --- retry ---
/** Shared shape-repair tier: transport/JSON errors get a low-temperature minimal-schema retry, never a content relaxation. */
export const SHAPE_HINT = '\n\nOUTPUT SHAPE REPAIR: return ONE valid JSON object matching the requested schema only; no Markdown, no prose, no trailing explanation.'
export const SHAPE_TEMPERATURE = 0.1
export function isShapeError(errors: readonly string[]): boolean {
  return errors.length > 0 && errors.every((e) => /MODEL_JSON_INVALID|MODEL_RESPONSE_UNUSABLE|object is missing|top-level=/.test(e))
}
