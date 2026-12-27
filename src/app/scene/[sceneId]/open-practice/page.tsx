'use client'

import { useEffect } from 'react'
import { useParams, useRouter } from 'next/navigation'
import PreparingPractice from '@/app/_shared/scene-test/components/open-test/PreparingPractice'

export default function ScenePracticePage() {
  const params = useParams<{ sceneId: string }>()
  const router = useRouter()
  const sceneId = params.sceneId || ''

  useEffect(() => {
    if (sceneId) {
      router.replace(`/scene/${sceneId}/open-practice/role-selection`)
    }
  }, [sceneId, router])

  return (
    <PreparingPractice />
  )
}
