import { NextRequest, NextResponse } from 'next/server'
import { callLLMForScene } from '@/lib/llm'
import { extractJsonObject } from '@/lib/scene-learning/utterance'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * POST /api/expression-alternatives
 *
 * 第一性原理：生成"更地道的说法"只依赖两件事——学生说了什么、要达成什么交际目的。
 * 它不需要子场景 id：子场景只决定量规，而量规已经在 goal 里表达过了。
 * 所以这个接口不挂在 sub-scenes 下面（挂上去会让"自主练习"这类没有子场景的入口
 * 被迫编一个 id 出来，或者干脆请求不了）。
 *
 * 另外它是"锦上添花"的附加请求，不该挤在对话主链路里——
 * 每轮都生成会让学生多等 3-5 秒，而多数轮次学生并不会点开弹层。
 * 所以只在弹层打开、且当前没有可用的替代表达时才发一次。
 *
 * 响应必须能区分两种"没有内容"：
 *   - 模型真的认为原句已经很好 → 200 + alternatives: []
 *   - 请求失败（模型超时/返回不可解析） → 5xx + error
 * 否则前端只能一律显示"正在生成"，把失败伪装成等待。
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const text = typeof body?.text === 'string' ? body.text.trim() : ''
    const goal = typeof body?.goal === 'string' ? body.goal.trim() : ''

    if (!text) {
      return NextResponse.json({ error: 'text is required' }, { status: 400 })
    }

    const messages = [
      {
        role: 'system' as const,
        content: [
          '你是英语口语教练，帮中国学生把一句话说得更像母语者。',
          '根据学生说的这句话和交际目的，给出 2-3 个意思相同、但更地道的英文说法。',
          '要求：',
          '1. expression 必须是母语者在真实场景里真的会说的英文句子。',
          '2. 保留学生原有的事实（姓名、房型、时间、航班号等），绝不自己编。',
          '3. 语域要有区分：一个更平实，一个更口语/更地道。',
          '4. scenario 必须是一句中文，说明这个说法更适合什么场合；严禁写英文。',
          '输出格式（注意 scenario 全是中文）：',
          '{"alternatives":[{"expression":"Do you have any rooms available tonight?","scenario":"刚到前台、还没确定有没有空房时"},{"expression":"I was wondering if you have a room for tonight.","scenario":"语气更委婉、想先探一下口风时"}]}',
          '只返回这个 JSON，不要任何其他文字。',
          '如果原句已经是最自然的说法，返回 {"alternatives":[]}。',
        ].join('\n'),
      },
      {
        role: 'user' as const,
        content: 'Learner said: ' + text + (goal ? '\nCommunicative goal: ' + goal : ''),
      },
    ]

    const result = await callLLMForScene('dialogue-generation', messages, 0.7, 300)
    const parsed = extractJsonObject<{ alternatives?: unknown }>(result.content, 'alternatives')

    if (!parsed || !Array.isArray(parsed.alternatives)) {
      return NextResponse.json({ error: 'model returned unparsable content' }, { status: 502 })
    }

    const alternatives = parsed.alternatives
      .filter((item): item is { expression: string; scenario?: string } => {
        return Boolean(item && typeof item === 'object' && typeof (item as { expression?: unknown }).expression === 'string')
      })
      .map((item) => ({
        expression: String(item.expression).trim(),
        // 场景说明是给学生看的中文旁白。模型偶尔会跟着英文句子一起用英文写，
        // 界面就变成中英混杂——这属于展示层的语言错误，不该透传给学生。
        // 检测不到中文就置空，让卡片只留句子，而不是露出一句英文说明。
        scenario: (() => {
          const s = typeof item.scenario === 'string' ? item.scenario.trim() : ''
          return /[\u4e00-\u9fa5]/.test(s) ? s : ''
        })(),
      }))
      .filter((item) => item.expression.length > 0)
      .slice(0, 3)

    return NextResponse.json({ alternatives }, { status: 200 })
  } catch (error) {
    console.error('[POST /api/expression-alternatives] 生成失败:', error)
    return NextResponse.json({ error: 'Failed to generate alternatives' }, { status: 500 })
  }
}
