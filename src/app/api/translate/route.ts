import { NextRequest, NextResponse } from 'next/server'
import { callLLMForScene } from '@/lib/llm'
import { feedbackLanguageInstruction, usesTargetLanguageAsSupport } from '@/i18n/prompts'
import { invalidLocaleResponse, resolveRequestLocale } from '@/i18n/request-locale'
import { getServerT } from '@/i18n/messages'
import { withAuth } from '@/lib/auth/api-guard'

export const dynamic = 'force-dynamic'

interface TranslateRequest {
  text: string
}

/** 把英文对话气泡翻译成中文，供学习者对照理解。 */
export const POST = withAuth(async (request) => {
  try {
    const body: TranslateRequest = await request.json()
    const { text } = body
    const resolved = resolveRequestLocale(request, (body as TranslateRequest & { locale?: unknown }).locale)
    if (resolved.invalidExplicit !== undefined) return await invalidLocaleResponse(request, resolved)
    // Translation here means support-language gloss of English speech.
    // English-support learners do not need English-to-English glosses.
    if (usesTargetLanguageAsSupport(resolved.locale)) return NextResponse.json({ translation: '', skipped: true })
    if (!text || !text.trim()) {
      const t = await getServerT(resolved.locale, 'server')
      return NextResponse.json({ error: t('api.common.textRequired') }, { status: 400 })
    }

    const llmResult = await callLLMForScene(
      'question-evaluation',
      [
        {
          role: 'system',
          content: [
            'You translate English speech into the learner support language, preserving meaning and tone.',
            feedbackLanguageInstruction(resolved.locale),
            'Return only the translation, without explanations, annotations, or surrounding quotes.',
          ].join('\n'),
        },
        { role: 'user', content: text },
      ],
      0.2,
      600
    )

    const translation = llmResult.content.trim()
    if (!translation) {
      const t = await getServerT(resolved.locale, 'server')
      return NextResponse.json({ error: t('api.translate.emptyTranslation') }, { status: 502 })
    }
    return NextResponse.json({ translation })
  } catch (error) {
    console.error('[translate] 翻译失败:', error)
    const t = await getServerT(resolveRequestLocale(request).locale, 'server')
    const message = error instanceof Error ? error.message : t('api.translate.serviceUnavailable')
    return NextResponse.json({ error: message }, { status: 500 })
  }
})
