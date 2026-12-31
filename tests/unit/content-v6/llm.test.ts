import { afterEach, describe, expect, it } from 'vitest'
import { createLlmClient, generationClientFromEnv, parseModelJson, reviewClientFromEnv, reviewWithClient, type CompletionRequest, type LlmClient } from '../../../prepare/scene-v6/llm'

interface FetchCall { url: string; init: RequestInit | undefined }
function reply(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, async json() { return body }, async text() { return typeof body === 'string' ? body : JSON.stringify(body) } } as Response
}
function fetchSequence(queue: Array<Response | Error>) {
  const calls: FetchCall[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init })
    const next = queue.shift()
    if (!next) throw new Error('TEST_FETCH_QUEUE_EMPTY')
    if (next instanceof Error) throw next
    return next
  }) as typeof fetch
  return { calls, fetchImpl }
}
const REQUEST: CompletionRequest = { system: 'You return JSON.', user: 'Generate one value.', maxTokens: 321, temperature: 0.35 }
const ENV_KEYS = ['CONTENT_LLM_PROVIDER', 'CONTENT_LLM_API_BASE', 'CONTENT_LLM_API_KEY', 'CONTENT_LLM_MODEL', 'CONTENT_REVIEW_PROVIDER', 'CONTENT_REVIEW_API_BASE', 'CONTENT_REVIEW_API_KEY', 'CONTENT_REVIEW_MODEL']
const ORIGINAL_ENV = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))
afterEach(() => { for (const key of ENV_KEYS) { if (ORIGINAL_ENV[key] === undefined) delete process.env[key]; else process.env[key] = ORIGINAL_ENV[key] } })

describe('model JSON boundary', () => {
  it('parses object JSON with optional single markdown fence and surrounding prose from a model', () => {
    expect(parseModelJson('{"issues":[]}')).toEqual({ issues: [] })
    expect(parseModelJson('```json\n{"ok":true,"count":3}\n```')).toEqual({ ok: true, count: 3 })
    expect(parseModelJson('  ```\n{"zh":"你好"}\n```  ')).toEqual({ zh: '你好' })
    expect(parseModelJson('Here is the result: {"answer":"yes"} — done.')).toEqual({ answer: 'yes' })
  })
  it('extracts the first balanced object despite trailing prose or a second object, without being confused by braces inside strings', () => {
    expect(parseModelJson('{"question":{"content":{"text":"Use {braces} literally"}}}}\nExtra explanation: ignore me')).toEqual({ question: { content: { text: 'Use {braces} literally' } } })
    expect(parseModelJson('Result: {"first":1} and another {"second":2}')).toEqual({ first: 1 })
    expect(() => parseModelJson('{"question":{"broken":[1,2},}} trailing')).toThrow(/MODEL_JSON_INVALID/)
  })
  it('does not accept an unbalanced or truncated prefix as a complete object', () => {
    expect(() => parseModelJson('Here it is: {"outer":{"inner":1} trailing prose')).toThrow(/MODEL_JSON_INVALID/)
    expect(() => parseModelJson('{"question":{"content":{"text":"brace } in string"}}')).toThrow(/MODEL_JSON_INVALID/)
  })
  it('never accepts arrays, scalars, empty strings or irreparable JSON as a model object', () => {
    for (const raw of ['', '   ', 'not json', '{"broken":', '[]', '[{"a":1}]', 'null', '"text"', '42']) expect(() => parseModelJson(raw), raw).toThrow(/MODEL_JSON_INVALID/)
  })
})

describe('OpenAI-compatible and Anthropic JSON transport', () => {
  it('sends a trimmed OpenAI-compatible chat-completions request and returns its parsed object', async () => {
    const fake = fetchSequence([reply(200, { choices: [{ message: { role: 'assistant', content: '{"items":[1,2]}' } }] })])
    const client = createLlmClient({ provider: 'openai', apiBase: 'https://llm.example/v1///', apiKey: '  secret-key  ', model: '  generator-v1  ', retryDelayMs: 0, fetchImpl: fake.fetchImpl })
    expect(client.model).toBe('generator-v1'); expect(client.reviewer).toBe(false)
    await expect(client.complete(REQUEST)).resolves.toEqual({ items: [1, 2] })
    expect(fake.calls).toHaveLength(1); expect(fake.calls[0].url).toBe('https://llm.example/v1/chat/completions')
    expect(fake.calls[0].init?.method).toBe('POST'); expect(fake.calls[0].init?.signal).toBeInstanceOf(AbortSignal)
    expect(fake.calls[0].init?.headers).toMatchObject({ 'content-type': 'application/json', Authorization: 'Bearer secret-key' })
    const body = JSON.parse(String(fake.calls[0].init?.body))
    expect(body).toMatchObject({ model: 'generator-v1', max_tokens: 321, temperature: 0.35, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: REQUEST.system }, { role: 'user', content: REQUEST.user }] })
  })
  it('defaults to an OpenAI-compatible transport when provider is omitted', async () => {
    const fake = fetchSequence([reply(200, { choices: [{ message: { content: '{"ok":1}' } }] })])
    const client = createLlmClient({ apiBase: 'https://compat.example/v1', apiKey: 'k', model: 'm', fetchImpl: fake.fetchImpl })
    await expect(client.complete(REQUEST)).resolves.toEqual({ ok: 1 }); expect(fake.calls[0].url).toBe('https://compat.example/v1/chat/completions')
  })
  it('sends the portable Anthropic messages subset and joins only text blocks', async () => {
    const fake = fetchSequence([reply(200, { content: [{ type: 'text', text: '{"issues":' }, { type: 'tool_use', text: 'not final text' }, { type: 'text', text: '[]}' }] })])
    const client = createLlmClient({ provider: 'anthropic', apiBase: 'https://anthropic.example///', apiKey: '  a-key ', model: ' editor-v1 ', retryDelayMs: 0, fetchImpl: fake.fetchImpl })
    expect(client.model).toBe('editor-v1'); expect(client.reviewer).toBe(false)
    await expect(client.complete(REQUEST)).resolves.toEqual({ issues: [] })
    expect(fake.calls[0].url).toBe('https://anthropic.example/v1/messages')
    expect(fake.calls[0].init?.headers).toMatchObject({ 'content-type': 'application/json', 'x-api-key': 'a-key', 'anthropic-version': '2023-06-01' })
    const body = JSON.parse(String(fake.calls[0].init?.body))
    expect(body).toMatchObject({ model: 'editor-v1', max_tokens: 321, system: REQUEST.system, messages: [{ role: 'user', content: REQUEST.user }] })
    expect(body).not.toHaveProperty('temperature'); expect(body).not.toHaveProperty('response_format')
  })
  it('rejects invalid provider or blank connection settings before making any request', () => {
    const fake = fetchSequence([])
    expect(() => createLlmClient({ provider: 'gemini' as 'openai', apiBase: 'https://x', apiKey: 'k', model: 'm', fetchImpl: fake.fetchImpl })).toThrow('INVALID_MODEL_PROVIDER')
    expect(() => createLlmClient({ apiBase: '   ', apiKey: 'k', model: 'm', fetchImpl: fake.fetchImpl })).toThrow('MISSING_MODEL_API_BASE')
    expect(() => createLlmClient({ apiBase: 'https://x', apiKey: '  ', model: 'm', fetchImpl: fake.fetchImpl })).toThrow('MISSING_MODEL_API_KEY')
    expect(() => createLlmClient({ apiBase: 'https://x', apiKey: 'k', model: '', fetchImpl: fake.fetchImpl })).toThrow('MISSING_MODEL_NAME')
    expect(fake.calls).toHaveLength(0)
  })
})

describe('transport retries and explicit failures', () => {
  it('retries empty, truncated, non-object and fenced output up to three attempts, then succeeds', async () => {
    const fake = fetchSequence([reply(200, { choices: [{ message: { content: '' } }] }), reply(200, { choices: [{ message: { content: '{"truncated":' } }] }), reply(200, { choices: [{ message: { content: '```json\n{"final":true}\n```' } }] })])
    const client = createLlmClient({ apiBase: 'https://llm.example/v1', apiKey: 'k', model: 'm', retryDelayMs: 0, fetchImpl: fake.fetchImpl })
    await expect(client.complete(REQUEST)).resolves.toEqual({ final: true }); expect(fake.calls).toHaveLength(3)
  })
  it('retries rate limits, transient server errors and network errors, but never retries a 400 request error', async () => {
    const limited = fetchSequence([reply(429, 'slow down'), reply(200, { choices: [{ message: { content: '{"ok":1}' } }] })])
    await expect(createLlmClient({ apiBase: 'https://x/v1', apiKey: 'k', model: 'm', retryDelayMs: 0, fetchImpl: limited.fetchImpl }).complete(REQUEST)).resolves.toEqual({ ok: 1 }); expect(limited.calls).toHaveLength(2)
    const network = fetchSequence([new TypeError('fetch failed'), new DOMException('The operation timed out.', 'TimeoutError'), reply(200, { choices: [{ message: { content: '{"ok":2}' } }] })])
    await expect(createLlmClient({ apiBase: 'https://x/v1', apiKey: 'k', model: 'm', retryDelayMs: 0, fetchImpl: network.fetchImpl }).complete(REQUEST)).resolves.toEqual({ ok: 2 }); expect(network.calls).toHaveLength(3)
    const badRequest = fetchSequence([reply(400, '{"error":"messages required"}'), reply(200, { choices: [{ message: { content: '{"never":true}' } }] })])
    await expect(createLlmClient({ apiBase: 'https://x/v1', apiKey: 'k', model: 'm', retryDelayMs: 0, fetchImpl: badRequest.fetchImpl }).complete(REQUEST)).rejects.toThrow('MODEL_CALL_FAILED: HTTP 400'); expect(badRequest.calls).toHaveLength(1)
  })
  it('caps retries at three and reports the last concrete output or HTTP failure', async () => {
    const empty = fetchSequence([reply(200, { choices: [{ message: { content: '   ' } }] }), reply(200, { choices: [{ message: { content: '' } }] }), reply(200, { choices: [{ message: { content: '' } }] }), reply(200, { choices: [{ message: { content: '{"unused":1}' } }] })])
    await expect(createLlmClient({ apiBase: 'https://x/v1', apiKey: 'k', model: 'm', retryDelayMs: 0, fetchImpl: empty.fetchImpl }).complete(REQUEST)).rejects.toThrow('MODEL_CALL_FAILED: MODEL_EMPTY_CONTENT'); expect(empty.calls).toHaveLength(3)
    const broken = fetchSequence([reply(200, { choices: [{ message: { content: 'oops' } }] }), reply(200, { choices: [{ message: { content: 'still not json' } }] }), reply(200, { choices: [{ message: { content: '[1,2]' } }] }), reply(200, { choices: [{ message: { content: '{"unused":1}' } }] })])
    await expect(createLlmClient({ apiBase: 'https://x/v1', apiKey: 'k', model: 'm', retryDelayMs: 0, fetchImpl: broken.fetchImpl }).complete(REQUEST)).rejects.toThrow('MODEL_CALL_FAILED: MODEL_JSON_INVALID'); expect(broken.calls).toHaveLength(3)
    const unavailable = fetchSequence([reply(503, 'overloaded'), reply(503, 'overloaded'), reply(503, 'still overloaded'), reply(200, { choices: [{ message: { content: '{"unused":1}' } }] })])
    await expect(createLlmClient({ apiBase: 'https://x/v1', apiKey: 'k', model: 'm', retryDelayMs: 0, fetchImpl: unavailable.fetchImpl }).complete(REQUEST)).rejects.toThrow('MODEL_CALL_FAILED: HTTP 503: still overloaded'); expect(unavailable.calls).toHaveLength(3)
  })
  it('retries an empty Anthropic text block response and surfaces the aggregate failure', async () => {
    const fake = fetchSequence([reply(200, { content: [{ type: 'tool_use' }] }), reply(200, { content: [] }), reply(200, { content: [{ type: 'text', text: '' }] })])
    const client = createLlmClient({ provider: 'anthropic', apiBase: 'https://a', apiKey: 'k', model: 'm', retryDelayMs: 0, fetchImpl: fake.fetchImpl })
    await expect(client.complete(REQUEST)).rejects.toThrow('MODEL_CALL_FAILED: MODEL_EMPTY_CONTENT'); expect(fake.calls).toHaveLength(3)
  })
})

describe('environment wiring and independent review adapter', () => {
  it('creates separate generation and marked reviewer clients from CONTENT_* variables', () => {
    process.env.CONTENT_LLM_PROVIDER = 'openai'; process.env.CONTENT_LLM_API_BASE = 'https://generator.example/v1'; process.env.CONTENT_LLM_API_KEY = 'gen-secret'; process.env.CONTENT_LLM_MODEL = ' generator-model '
    process.env.CONTENT_REVIEW_PROVIDER = 'anthropic'; process.env.CONTENT_REVIEW_API_BASE = 'https://reviewer.example'; process.env.CONTENT_REVIEW_API_KEY = 'review-secret'; process.env.CONTENT_REVIEW_MODEL = ' editor-model '
    const generator = generationClientFromEnv(); const reviewer = reviewClientFromEnv()
    expect(generator.model).toBe('generator-model'); expect(generator.reviewer).toBe(false)
    expect(reviewer.model).toBe('editor-model'); expect(reviewer.reviewer).toBe(true)
    process.env.CONTENT_LLM_PROVIDER = 'unknown-vendor'
    expect(() => generationClientFromEnv()).toThrow('INVALID_MODEL_PROVIDER: CONTENT_LLM_PROVIDER')
    process.env.CONTENT_REVIEW_PROVIDER = 'openai-compatible'
    expect(() => reviewClientFromEnv()).toThrow('INVALID_MODEL_PROVIDER: CONTENT_REVIEW_PROVIDER')
    delete process.env.CONTENT_LLM_API_KEY
    expect(() => generationClientFromEnv()).toThrow()
  })
  it('review helper serializes its input, caps metadata sizes, and returns only schema-valid blockers', async () => {
    const requests: CompletionRequest[] = []
    const client: LlmClient = { model: 'editor', reviewer: true, async complete(request) { requests.push(request); return { issues: [
      { path: '/triggerTranslation', code: 'WRONG_INTENT', severity: 'blocker', reason: '  This is a request, not a statement.  ' },
      { path: '/style', code: 'minor', severity: 'minor', reason: 'Could be shorter.' },
      { path: 'p'.repeat(220), code: 'c'.repeat(100), severity: 'blocker', reason: 'r'.repeat(650) },
    ] } } }
    const issues = await reviewWithClient(client, 'REVIEW_SYSTEM', { id: 'qa_1', text: 'Hello' }, 2345)
    expect(requests).toHaveLength(1); expect(requests[0]).toMatchObject({ system: 'REVIEW_SYSTEM', maxTokens: 2345, temperature: 0 })
    expect(requests[0].user).toContain('Review this JSON data:'); expect(requests[0].user).toContain('"id": "qa_1"')
    expect(issues).toHaveLength(2)
    expect(issues[0]).toEqual({ path: '/triggerTranslation', code: 'WRONG_INTENT', blocker: true, reason: 'This is a request, not a statement.' })
    expect(issues[1].path).toHaveLength(160); expect(issues[1].code).toHaveLength(80); expect(issues[1].reason).toHaveLength(500); expect(issues[1].reason).toMatch(/^r+$/)
  })
  it('fails closed on every malformed issue entry instead of filtering it out as a pass', async () => {
    const malformedEntries: [string, unknown][] = [
      ['null entry', null],
      ['string entry', 'blocker: wrong intent'],
      ['missing severity', { path: '/x', code: 'X', reason: 'Wrong intent.' }],
      ['uppercase severity', { path: '/x', code: 'X', severity: 'BLOCKER', reason: 'Wrong intent.' }],
      ['unknown severity', { path: '/x', code: 'X', severity: 'warning', reason: 'Wrong intent.' }],
      ['legacy boolean instead of enum', { path: '/x', code: 'X', blocker: true, reason: 'Wrong intent.' }],
      ['missing reason', { path: '/x', code: 'X', severity: 'blocker' }],
      ['blank blocker reason', { path: '/x', code: 'X', severity: 'blocker', reason: '   ' }],
      ['blank minor reason', { path: '/x', code: 'X', severity: 'minor', reason: '' }],
      ['non-string path', { path: 42, code: 'X', severity: 'blocker', reason: 'Wrong intent.' }],
      ['blank code', { path: '/x', code: '   ', severity: 'blocker', reason: 'Wrong intent.' }],
    ]
    for (const [label, entry] of malformedEntries) {
      const client: LlmClient = { model: 'editor', reviewer: true, async complete() { return { issues: [entry] } } }
      await expect(reviewWithClient(client, 'S', { id: 'qa_1' }), label).rejects.toThrow(/REVIEW_RESPONSE_INVALID: issues\[0\]/)
    }
    const mixed: LlmClient = { model: 'editor', reviewer: true, async complete() { return { issues: [{ path: '/ok', code: 'X', severity: 'minor', reason: 'Style.' }, { path: '/bad', code: 'Y', severity: 'BLOCKER', reason: 'Wrong intent.' }] } } }
    await expect(reviewWithClient(mixed, 'S', {})).rejects.toThrow('REVIEW_RESPONSE_INVALID: issues[1].severity')
  })

  it('refuses review by a client not explicitly marked independent and rejects malformed review envelopes', async () => {
    let calls = 0
    const sameClient: LlmClient = { model: 'writer', reviewer: false, async complete() { calls++; return { issues: [] } } }
    await expect(reviewWithClient(sameClient, 'S', {})).rejects.toThrow('REVIEW_CLIENT_NOT_MARKED_INDEPENDENT'); expect(calls).toBe(0)
    const malformed: LlmClient = { model: 'editor', reviewer: true, async complete() { calls++; return { issues: 'not-an-array' } } }
    await expect(reviewWithClient(malformed, 'S', {})).rejects.toThrow('REVIEW_RESPONSE_INVALID'); expect(calls).toBe(1)
  })
})
