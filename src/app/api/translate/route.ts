import { NextResponse } from 'next/server'
import { callLLMForScene } from '@/lib/llm'

export const dynamic = 'force-dynamic'

interface TranslateRequest {
  text: string
}

/** 把英文对话气泡翻译成中文，供学习者对照理解。 */
export async function POST(request: Request) {
  try {
    const body: TranslateRequest = await request.json()
    const { text } = body
    if (!text || !text.trim()) {
      return NextResponse.json({ error: 'text is required' }, { status: 400 })
    }

    const llmResult = await callLLMForScene(
      'question-evaluation',
      [
        {
          role: 'system',
          content: '你是英译中翻译助手。把用户给的英文准确、自然地翻译成简体中文，保留原意和语气。只输出中文译文，不要任何解释、注释或引号。',
        },
        { role: 'user', content: text },
      ],
      0.2,
      600
    )

    const translation = llmResult.content.trim()
    if (!translation) {
      return NextResponse.json({ error: '翻译结果为空' }, { status: 502 })
    }
    return NextResponse.json({ translation })
  } catch (error) {
    console.error('[translate] 翻译失败:', error)
    const message = error instanceof Error ? error.message : '翻译服务不可用'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
