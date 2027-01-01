import { withAuth } from '@/lib/auth/api-guard'
import { NextRequest, NextResponse } from 'next/server'
import { callLLMForScene, LLMMessage } from '@/lib/llm'
import { getSceneById } from '@/lib/db/scenes'
import { invalidLocaleResponse, resolveRequestLocale } from '@/i18n/request-locale'
import { feedbackLanguageInstruction, feedbackLanguageName } from '@/i18n/prompts'
import { DEFAULT_LOCALE, type AppLocale } from '@/i18n/locales'
import { getServerT } from '@/i18n/messages'

// ==================== 类型定义 ====================

interface QuestionAnalysisResult {
  scene: string
  roles: string[]
  dialogueGoal: string
}

// ==================== 主入口 ====================

/**
 * 题目分析接口
 * 用于分析测试题目，提取场景、角色、对话目标
 */
export const POST = withAuth(async (request, _user) => {
  const startTime = Date.now()
  
  try {
    const body = await request.json()
    const resolved = resolveRequestLocale(request, body?.locale)
    if (resolved.invalidExplicit !== undefined) return await invalidLocaleResponse(request, resolved)
    const locale = resolved.locale
    const t = await getServerT(locale, 'server')
    const { topic, sceneId, sceneName } = body

    console.log('[题目分析] 收到请求:', { topic, sceneId })

    if (!topic) {
      return NextResponse.json(
        { error: t('api.common.missingParams'), details: t('api.dialogue.analyzeMissingParamsDetails') },
        { status: 400 }
      )
    }

    // 获取场景名称
    const finalSceneName = await getSceneName(sceneId, sceneName, locale)
    
    // 调用LLM进行分析
    const result = await analyzeQuestionWithLLM(topic, finalSceneName, locale)

    console.log('[题目分析] 完成:', Date.now() - startTime, 'ms')
    return NextResponse.json(result)
    
  } catch (error) {
    const t = await getServerT(resolveRequestLocale(request).locale, 'server')
    const errorMessage = error instanceof Error ? error.message : t('api.common.internalError')
    console.error('[题目分析] 处理错误:', errorMessage)
    return NextResponse.json({ error: errorMessage }, { status: 500 })
  }
})

// ==================== 辅助函数 ====================

/**
 * 获取场景名称
 */
async function getSceneName(sceneId?: string, fallbackName?: string, locale: AppLocale = DEFAULT_LOCALE): Promise<string | undefined> {
  if (!sceneId || fallbackName) return fallbackName
  
  try {
    const scene = await getSceneById(sceneId, locale)
    return scene?.name
  } catch (err) {
    console.error('[题目分析] 查询场景名称失败:', err)
    return undefined
  }
}


/**
 * 调用LLM分析题目
 */
async function analyzeQuestionWithLLM(topic: string, sceneName: string | undefined, locale: AppLocale): Promise<QuestionAnalysisResult> {
  const systemPrompt = `${feedbackLanguageInstruction(locale)}
You are an English learning assistant. Analyse the test prompt and extract the scenario, the participants' ROLES, and the learner's dialogue goal.
${feedbackLanguageInstruction(locale)}
Write scene, roles and dialogueGoal in ${feedbackLanguageName(locale)} for the learner. These are metadata labels for the role-play setup, so do not answer the topic itself.
 - Keep the English topic intact. Summarise the metadata in ${feedbackLanguageName(locale)}.
- Roles are generic participant labels (for example customer and server), not the learner's personal data.
${sceneName ? `- Suggested scenario name: "${sceneName}"; align the analysis with it.` : ''}
Return ONLY a JSON object with this shape (values must come from the actual prompt):
{"scene":"<scenario>","roles":["<role1>","<role2>"],"dialogueGoal":"<goal>"}`

  const messages: LLMMessage[] = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: topic }
  ]

  try {
    // 题目分析使用高质量模型
    const response = await callLLMForScene('scene-analysis', messages, 0.7, 500)
    const content = response.content?.trim()
    
    if (!content) {
      console.log('[题目分析] LLM返回空内容，使用默认结果')
      return getDefaultAnalysisResult(sceneName, locale)
    }
    
    // 提取JSON部分
    const jsonMatch = content.match(/\{[\s\S]*\}/)
    if (!jsonMatch) {
      console.log('[题目分析] 未找到JSON格式，使用默认结果')
      return getDefaultAnalysisResult(sceneName, locale)
    }
    
    const parsedResult = JSON.parse(jsonMatch[0])
    
    // 验证必要字段
    if (parsedResult.scene && Array.isArray(parsedResult.roles) && parsedResult.dialogueGoal) {
      return {
        scene: parsedResult.scene,
        roles: parsedResult.roles,
        dialogueGoal: parsedResult.dialogueGoal
      }
    }
    
    console.log('[题目分析] JSON验证失败，使用默认结果')
    return getDefaultAnalysisResult(sceneName, locale)
    
  } catch (error) {
    console.error('[题目分析] LLM调用或解析失败:', error)
    return getDefaultAnalysisResult(sceneName, locale)
  }
}

/**
 * 获取默认分析结果
 */
async function getDefaultAnalysisResult(sceneName?: string, locale: AppLocale = DEFAULT_LOCALE): Promise<QuestionAnalysisResult> {
  const t = await getServerT(locale, 'server')
  return {
    scene: sceneName || t('api.dialogue.analysisDefaultScene'),
    roles: [t('api.dialogue.analysisDefaultRoleFirst'), t('api.dialogue.analysisDefaultRoleSecond')],
    dialogueGoal: t('api.dialogue.analysisDefaultGoal'),
  }
}
