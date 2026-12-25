'use client'

import { useState, useEffect } from 'react'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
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

export default function RoleSelectionPage() {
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

        const response = await fetch(`/api/scenes/${sceneId}/practice-content`)

        if (!response.ok) {
          if (response.status === 404) {
            setError('场景不存在或暂无练习内容')
          } else {
            setError('加载失败，请重试')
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
            name: data.testContent.roles[0]?.name || 'AI助手',
            description: data.testContent.roles[0]?.description || '对话助手',
            emoji: '🤖'
          },
          userRoles: userRoles,
          dialogueGoal: data.testContent.description,
          suggestedTopics: ['日常话题', '场景对话', '角色扮演']
        }

        setQuestionAnalysis(analysisResult)

        const defaultRoleIndex = data.testContent.roles.findIndex(role => role.suggest)
        const selectedRoleIndex = defaultRoleIndex >= 0 ? defaultRoleIndex : 0
        setSelectedRole(`role_${selectedRoleIndex}`)
      } catch {
        setError('网络错误，请检查连接后重试')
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
      setError('请选择一个角色')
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
      <PageShell glow="g3">
        <TopBar onBack={handleBack} kicker={practiceContent?.scene.name} title="角色选择" />
        <div className="px-5 pt-4">
          <EmptyState
            icon={<Icon name="alert" size={22} />}
            title={error || '加载失败'}
            desc="练习内容暂时没有准备好，先回场景看看"
            action={
              <InkPill size="sm" onClick={handleBack}>
                返回场景
              </InkPill>
            }
          />
        </div>
      </PageShell>
    )
  }

  return (
    <PageShell glow="g3">
      {/* 场景名做 kicker、阶段名做标题：原来两行都挤在返回箭头右边，标题比正文还小 */}
      <TopBar onBack={handleBack} kicker={practiceContent.scene.name} title="角色选择" />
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
