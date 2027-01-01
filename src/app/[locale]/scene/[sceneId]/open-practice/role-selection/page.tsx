'use client'
import { useAutoT } from '@/i18n/use-auto-t'
import { getClientLocale } from '@/lib/i18n/client-locale'

import { useState, useEffect } from 'react'
import { useParams, useSearchParams } from 'next/navigation'
import { useRouter } from '@/i18n/navigation'
import EmptyState from '@/components/ui/EmptyState'
import Icon from '@/components/ui/Icon'
import InkPill from '@/components/ui/InkPill'
import PageShell from '@/components/ui/PageShell'
import TopBar from '@/components/ui/TopBar'
import { PreparingPractice, RoleSelectionView } from '@/app/_shared/scene-test/components/open-test'
import type { OpenDialogueContent, QuestionAnalysis, DifficultyLevel } from '@/app/_shared/scene-test/components/open-test'

interface SceneInfo {
  id: string
  name: string
  category: string
  /** 服务端按字典解析好的中文分类名（RoleSelectionView 直接展示文本，不接受裸 key） */
  categoryName?: string
  difficulty?: string
  difficultyName?: string
  description: string
}

interface PracticeContent {
  scene: SceneInfo
  testContent: OpenDialogueContent
}

export default function RoleSelectionPage() { const __t = useAutoT();
  const params = useParams<{ sceneId: string }>()
  const router = useRouter()
  const searchParams = useSearchParams()
  const sceneId = params.sceneId || ''

  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [practiceContent, setPracticeContent] = useState<PracticeContent | null>(null)
  const [questionAnalysis, setQuestionAnalysis] = useState<QuestionAnalysis | null>(null)
  const [selectedRole, setSelectedRole] = useState<string>('')
  const [difficultyLevel, setDifficultyLevel] = useState<DifficultyLevel>('medium')
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(true)

  useEffect(() => {
    const fetchPracticeContent = async () => {
      if (!sceneId) return

      try {
        setIsLoading(true)
        setError(null)

        const response = await fetch(`/api/scenes/${sceneId}/practice-content?locale=${getClientLocale()}`)

        if (!response.ok) {
          if (response.status === 404) {
            setError(__t("a_8c3ecf8fe3e3"))
          } else {
            setError(__t("a_611b751f6c63"))
          }
          return
        }

        const data: PracticeContent = await response.json()
        setPracticeContent(data)

        const userRoles = data.testContent.roles.map((role, index) => ({
          id: `role_${index}`,
          name: role.name,
          description: role.description,
          emoji: '🙋'
        }))

        const analysisResult: QuestionAnalysis = {
          sceneType: data.scene.categoryName || data.scene.category || data.testContent.topic,
          sceneDescription: data.scene.description || data.testContent.scenario_context,
          aiRole: {
            id: 'ai',
            name: data.testContent.roles[0]?.name || __t("a_0b0d44e7ec7a"),
            description: data.testContent.roles[0]?.description || __t("a_c7e2269e4482"),
            emoji: '🤖'
          },
          userRoles: userRoles,
          dialogueGoal: data.testContent.description,
          suggestedTopics: [__t("a_6f5810ca03f5"), __t("a_d182b5a4bc07"), __t("a_0ac31384e3cb")]
        }

        setQuestionAnalysis(analysisResult)

        const defaultRoleIndex = data.testContent.roles.findIndex(role => role.suggest)
        const selectedRoleIndex = defaultRoleIndex >= 0 ? defaultRoleIndex : 0
        setSelectedRole(`role_${selectedRoleIndex}`)
      } catch {
        setError(__t("a_0e3a4790c853"))
      } finally {
        setIsLoading(false)
      }
    }

    fetchPracticeContent()
  }, [sceneId])

  const handleBack = () => {
    router.push(`/scene/${sceneId}/overview`)
  }

  const handleConfirm = () => {
    if (!selectedRole) {
      setError(__t("a_74522c6fb00f"))
      return
    }

    // 存储 practiceContent 数据到 sessionStorage
    if (practiceContent) {
      sessionStorage.setItem(`practiceContent_${sceneId}`, JSON.stringify(practiceContent))
    }

    const params = new URLSearchParams({
      role: selectedRole,
      difficulty: difficultyLevel,
      voice: voiceEnabled.toString()
    })

    router.push(`/scene/${sceneId}/open-practice/chat?${params.toString()}`)
  }

  if (isLoading) {
    return (
      <PreparingPractice />
    )
  }

  if (error || !practiceContent || !questionAnalysis) {
    return (
      <PageShell>
        <TopBar onBack={handleBack} kicker={practiceContent?.scene.name} title={__t("a_bf183a42cb16")} />
        <div className="px-5 pt-4">
          <EmptyState
            icon={<Icon name="alert" size={22} />}
            title={error || __t("a_f6b7a41e5600")}
            desc={__t("a_5d19b9260749")}
            action={
              <InkPill size="sm" onClick={handleBack}>
                {__t("a_f3cf55ef8461")}</InkPill>
            }
          />
        </div>
      </PageShell>
    )
  }

  return (
    <PageShell>
      {/* 场景名做 kicker、阶段名做标题：原来两行都挤在返回箭头右边，标题比正文还小 */}
      <TopBar onBack={handleBack} kicker={practiceContent.scene.name} title={__t("a_bf183a42cb16")} />
      <RoleSelectionView
        questionAnalysis={questionAnalysis}
        selectedRole={selectedRole}
        difficultyLevel={difficultyLevel}
        voiceEnabled={voiceEnabled}
        error={error || ''}
        sceneName={practiceContent.scene.name}
        onSelectRole={setSelectedRole}
        onSelectDifficulty={setDifficultyLevel}
        onToggleVoice={() => setVoiceEnabled(!voiceEnabled)}
        onConfirm={handleConfirm}
        onClearError={() => setError(null)}
      />
    </PageShell>
  )
}
