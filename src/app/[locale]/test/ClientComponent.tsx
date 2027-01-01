'use client'

// 仅 /test 页面仍使用 12 个 fas fa-* 图标，局部引入避免全站加载 FontAwesome CSS
import '@fortawesome/fontawesome-free/css/all.min.css'
import { useState, useEffect, useCallback } from 'react'
import { useSearchParams } from 'next/navigation'
import { useRouter } from '@/i18n/navigation'
import { useAudioPlayback, useAudioProgress } from '@/hooks/useAudioPlayback'
import Loading, { LoadingSpinner } from '@/components/Loading'
import EmptyState from '@/components/ui/EmptyState'
import Icon from '@/components/ui/Icon'
import InkPill from '@/components/ui/InkPill'

// 定义短语类型
interface Phrase {
  id: string
  english: string
  chinese: string
  partOfSpeech: string
  scene: string
  difficulty: string
  pronunciationTips: string
  audioUrl: string
  createdAt: string
  updatedAt: string
}

// 定义测试题目类型
interface TestQuestion {
  type: 'listening' | 'pronunciation' | 'scenario'
  correctAnswer: string
  answered: boolean
  userAnswer?: string
  score?: number
}

// 定义测试分数类型
interface TestScores {
  listening: number
  pronunciation: number
  scenario: number
}

export default function TestClientComponent() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const phraseId = searchParams.get('phraseId') || 'phrase1'
  
  // 短语数据状态
  const [phrase, setPhrase] = useState<Phrase | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  /** 音频不可用的页内轻提示，不弹 alert */
  const [notice, setNotice] = useState<string | null>(null)
  
  // 测试数据
  const [testData, setTestData] = useState<TestQuestion[]>([])
  
  // 测试相关状态
  const [currentQuestion, setCurrentQuestion] = useState(0)
  const [testCompleted, setTestCompleted] = useState(false)
  const [scores, setScores] = useState<TestScores>({
    listening: 0,
    pronunciation: 0,
    scenario: 0
  })
  
  // 计算总题目数
  const totalQuestions = testData.length
  
  // 录音相关状态
  const [isRecording, setIsRecording] = useState(false)
  const [recordingSeconds, setRecordingSeconds] = useState(0)
  const [showAIFeedback, setShowAIFeedback] = useState(false)
  const [pronunciationScore, setPronunciationScore] = useState(0)
  
  // 选项选中状态
  const [selectedOption, setSelectedOption] = useState<string | null>(null)
  
  // 全局播放层：听力题只有一段录音，来源就是 phrase.audioUrl
  const playback = useAudioPlayback()
  const { progress } = useAudioProgress()
  const audioSource = phrase?.audioUrl ? { kind: 'url' as const, url: phrase.audioUrl } : null
  const audioState = audioSource ? playback.stateOf(audioSource) : 'idle'
  const isPlaying = audioState === 'playing'
  const isAudioLoading = audioState === 'loading'
  
  // 获取短语数据；提取为可复用入口，失败态重试不整页刷新
  const fetchPhrase = useCallback(async () => {
    try {
      setIsLoading(true)
      const response = await fetch(`/api/phrases/${phraseId}`)
      if (!response.ok) {
        throw new Error('Failed to fetch phrase details')
      }
      const data = await response.json()
      setPhrase(data)
      setError(null)
      setNotice(null)
    } catch (err) {
      setError('获取短语数据失败，请稍后重试')
      console.error('Error fetching phrase:', err)
    } finally {
      setIsLoading(false)
    }
  }, [phraseId])

  useEffect(() => {
    fetchPhrase()
  }, [fetchPhrase])
  
  // 获取测试数据
  useEffect(() => {
    async function fetchTestData() {
      if (!phraseId) return
      
      try {
        const response = await fetch(`/api/phrases/${phraseId}/tests`)
        if (!response.ok) {
          throw new Error('Failed to fetch test data')
        }
        const data = await response.json()
        if (data && data.length > 0) {
          setTestData(data)
        }
      } catch (err) {
        console.error('Error fetching test data:', err)
        // 如果API调用失败，不设置错误状态，让组件继续使用空数组
      }
    }
    
    fetchTestData()
  }, [phraseId])
  
  // 录音定时器
  useEffect(() => {
    let interval: NodeJS.Timeout | null = null
    if (isRecording) {
      interval = setInterval(() => {
        setRecordingSeconds(prev => prev + 1)
      }, 1000)
    } else {
      setRecordingSeconds(0)
    }
    return () => {
      if (interval) clearInterval(interval)
    }
  }, [isRecording])
  
  // 更新进度条
  const updateProgress = () => {
    const progress = ((currentQuestion + 1) / totalQuestions) * 100
    return progress
  }
  
  // 格式化录音时间
  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60).toString().padStart(2, '0')
    const secs = (seconds % 60).toString().padStart(2, '0')
    return `${mins}:${secs}`
  }
  
  // 处理选项选择
  const handleOptionSelect = (option: string) => {
    if (testData[currentQuestion].answered) return
    
    setSelectedOption(option)
    
    const isCorrect = option === testData[currentQuestion].correctAnswer
    const questionType = testData[currentQuestion].type
    
    // 更新测试数据
    const updatedTestData = [...testData]
    updatedTestData[currentQuestion] = {
      ...updatedTestData[currentQuestion],
      answered: true,
      userAnswer: option
    }
    setTestData(updatedTestData)
    
    // 更新分数
    const updatedScores = {...scores}
    if (questionType === 'listening') {
      updatedScores.listening = isCorrect ? 1 : 0
    } else if (questionType === 'scenario') {
      updatedScores.scenario = isCorrect ? 1 : 0
    }
    setScores(updatedScores)
  }
  
  // 开始录音
  const startRecording = () => {
    setIsRecording(true)
    setShowAIFeedback(false)
  }
  
  // 停止录音
  const stopRecording = () => {
    setIsRecording(false)
    
    // 这里应该调用真实的AI评分API
    // 暂时使用模拟数据作为占位符
    setTimeout(() => {
      // 注意：这是临时的模拟数据，实际项目中应该替换为真实的AI评分API调用
      const randomScore = Math.floor(Math.random() * 20) + 80 // 80-99分
      setPronunciationScore(randomScore)
      setShowAIFeedback(true)
      
      // 更新测试数据
      const updatedTestData = [...testData]
      updatedTestData[currentQuestion] = {
        ...updatedTestData[currentQuestion],
        answered: true,
        score: randomScore / 100
      }
      setTestData(updatedTestData)
      
      // 更新分数
      const updatedScores = {...scores}
      updatedScores.pronunciation = randomScore / 100
      setScores(updatedScores)
    }, 1000)
  }
  
  // 下一题
  const handleNextQuestion = () => {
    if (currentQuestion < totalQuestions - 1) {
      setCurrentQuestion(prev => prev + 1)
      setSelectedOption(null)
      setShowAIFeedback(false)
    }
  }
  
  // 提交测试
  const handleSubmitTest = () => {
    setTestCompleted(true)
  }
  
  // 完成测试
  const handleFinishTest = () => {
    // 返回短语详情页
    router.push(`/phrase-detail?phraseId=${phraseId}`)
  }
  
  // 返回按钮
  const handleBack = () => {
    router.push(`/phrase-detail?phraseId=${phraseId}`)
  }
  
  // 检查当前问题是否已回答
  const isQuestionAnswered = () => {
    const question = testData[currentQuestion]
    return question.answered
  }
  
  // 计算总分
  const calculateTotalScore = () => {
    const totalScore = (scores.listening + scores.pronunciation + scores.scenario) / 3 * 100
    return Math.round(totalScore)
  }
  
  // 计算正确率
  const calculatePercentage = () => {
    const totalScore = calculateTotalScore()
    return totalScore
  }
  
  // 检查是否已掌握
  const isMastered = () => {
    return calculateTotalScore() >= 80
  }
  
  // 加载中状态
  if (isLoading) {
    return (
      <Loading
        message="加载中..."
        subMessage="正在获取测试数据，请稍候"
        fullScreen
      />
    )
  }
  
  // 错误状态
  if (error || !phrase) {
    return (
      <div className="flex min-h-screen items-center justify-center px-5">
        <EmptyState
          icon={<Icon name="alert" size={20} />}
          title="加载失败"
          desc={error || '未找到短语信息'}
          action={<div className="flex flex-wrap items-center justify-center gap-3"><InkPill size="sm" onClick={fetchPhrase}>重试</InkPill>
          <button type="button" onClick={handleBack} className="text-[12px] text-muted underline underline-offset-2 hover:text-ink">返回短语详情</button></div>}
        />
      </div>
    )
  }
  
  // 无测试数据状态
  if (testData.length === 0) {
    return (
      <div className="flex min-h-screen items-center justify-center px-5">
        <EmptyState
          icon={<Icon name="alert" size={20} />}
          title="暂无测试数据"
          desc={"该短语暂未配置测试题目"}
          action={<div className="flex flex-wrap items-center justify-center gap-3"><button type="button" onClick={handleBack} className="text-[12px] text-muted underline underline-offset-2 hover:text-ink">返回短语详情</button></div>}
        />
      </div>
    )
  }
  
  // 题目索引超出范围
  if (currentQuestion >= totalQuestions) {
    return (
      <div className="flex min-h-screen items-center justify-center px-5">
        <EmptyState
          icon={<Icon name="alert" size={20} />}
          title="测试数据错误"
          desc={"测试题目索引超出范围"}
          action={<div className="flex flex-wrap items-center justify-center gap-3"><button type="button" onClick={handleBack} className="text-[12px] text-muted underline underline-offset-2 hover:text-ink">返回短语详情</button></div>}
        />
      </div>
    )
  }
  
  return (
    <div id="main-content" className="min-h-screen pb-[calc(var(--bottom-reserve)_+_6.5rem)] bg-bg-secondary">
      {/* 状态栏 */}
      <div id="status-bar" className="bg-[var(--card)] safe-top">
        <div className="flex justify-between items-center px-6 py-2 text-sm font-medium text-gray-900">
          <span>9:41</span>
          <div className="flex items-center space-x-1">
            <i className="fas fa-signal text-xs"></i>
            <i className="fas fa-wifi text-xs"></i>
            <i className="fas fa-battery-three-quarters text-xs"></i>
          </div>
        </div>
      </div>
      
      {/* 顶部导航栏 */}
      <header id="top-header" className="bg-[var(--card)] px-6 py-4 shadow-paper">
        <div id="header-content" className="flex items-center justify-between">
          {/* 返回按钮 */}
          <button id="back-btn" className="w-10 h-10 rounded-full bg-[var(--chip)] flex items-center justify-center" onClick={handleBack}>
            <i className="fas fa-arrow-left text-[var(--muted)] text-sm"></i>
          </button>
          
          {/* 测试进度 */}
          <div id="progress-container" className="flex items-center space-x-2">
            <div id="progress-bar-bg" className="w-24 h-2 bg-gray-200 rounded-full overflow-hidden">
              <div id="progress-bar" className="h-full bg-primary rounded-full" style={{ width: `${updateProgress()}%` }}></div>
            </div>
            <span id="progress-text" className="text-sm font-medium text-[var(--ink)]">{currentQuestion + 1}/{totalQuestions}</span>
          </div>
          
          {/* 占位元素保持居中 */}
          <div className="w-10 h-10"></div>
        </div>
      </header>
      
      {/* 测试内容区域 */}
      <div id="test-content" className="mx-6 mt-6">
        {/* 测试结果页 */}
        {testCompleted ? (
          <div id="test-result" className="bg-[var(--card)] rounded-[18px] border border-[var(--hairline)] p-6 shadow-paper">
            <div id="result-header" className="text-center mb-6">
              <div id="result-icon" className="w-16 h-16 bg-success rounded-full flex items-center justify-center mx-auto mb-4">
                <i className="fas fa-check text-white text-2xl"></i>
              </div>
              <h2 id="result-title" className="text-xl font-bold text-[var(--ink)] mb-2">测试完成！</h2>
              <p id="result-subtitle" className="text-sm text-[var(--muted)]">恭喜你完成了本次测试</p>
            </div>
            
            {/* 测试成绩 */}
            <div id="result-content" className="text-center mb-6">
              <div id="score-container" className="bg-[var(--chip)] rounded-xl p-6 mb-4">
                <div id="final-score" className="text-4xl font-bold text-primary mb-2">{calculateTotalScore()}</div>
                <div id="score-percentage" className="text-lg font-semibold text-[var(--ink)] mb-2">正确率 {calculatePercentage()}%</div>
                <div 
                  id="mastery-status" 
                  className={isMastered() ? 'text-sm text-[var(--ok)] font-medium' : 'text-sm text-orange-600 font-medium'}
                >
                  {isMastered() ? '已掌握' : '需要复习'}
                </div>
              </div>
              
              {/* 详细统计 */}
              <div id="detailed-stats" className="grid grid-cols-3 gap-4">
                <div id="stat-listening" className="text-center">
                  <div className="text-lg font-bold text-blue-600">{scores.listening}/1</div>
                  <div className="text-xs text-[var(--muted)]">听力</div>
                </div>
                <div id="stat-pronunciation" className="text-center">
                  <div className="text-lg font-bold text-green-600">{scores.pronunciation.toFixed(1)}/1</div>
                  <div className="text-xs text-[var(--muted)]">发音</div>
                </div>
                <div id="stat-scenario" className="text-center">
                  <div className="text-lg font-bold text-purple-600">{scores.scenario}/1</div>
                  <div className="text-xs text-[var(--muted)]">情景</div>
                </div>
              </div>
            </div>
            
            {/* 建议 */}
            <div id="suggestions" className="bg-blue-50 rounded-xl p-4 mb-6">
              <h3 id="suggestions-title" className="font-semibold text-blue-800 mb-3">学习建议</h3>
              <ul id="suggestions-list" className="text-sm text-blue-700 space-y-1">
                <li>• 发音清晰，继续保持</li>
                <li>• 建议多练习短语的语调变化</li>
                <li>• 可以尝试更多场景对话练习</li>
              </ul>
            </div>
          </div>
        ) : (
          /* 测试题目 */
          <>
            {/* 听力题 */}
            {testData[currentQuestion].type === 'listening' && (
              <div id="listening-question" className="bg-[var(--card)] rounded-[18px] border border-[var(--hairline)] p-6 shadow-paper">
                <div id="question-header" className="flex items-center mb-4">
                  <div id="question-type-icon" className="w-8 h-8 bg-blue-100 rounded-full flex items-center justify-center mr-3">
                    <i className="fas fa-headphones text-blue-600 text-sm"></i>
                  </div>
                  <h2 id="question-type" className="text-lg font-semibold text-[var(--ink)]">听力理解</h2>
                </div>
                
                <div id="question-content">
                  <p id="question-text" className="text-base text-[var(--ink)] mb-6">请听下面的短语发音，选择正确的英文短语：</p>
                  
                  {/* 音频播放器 */}
                  <div id="audio-player" className="bg-[var(--chip)] rounded-xl p-4 mb-6">
                    <button 
                      id="audio-play-btn" 
                      className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto transition-all ${isAudioLoading ? 'bg-gray-300' : 'bg-primary hover:bg-primary/90'}`}
                      onClick={() => {
                        if (!audioSource) {
                          setNotice('当前短语暂无音频');
                          return;
                        }
                        setNotice(null);
                        playback.toggle(audioSource)
                      }}
                      disabled={!audioSource}
                    >
                      {isAudioLoading ? (
                        <LoadingSpinner size="sm" variant="primary" className="border-white/30 border-t-white" />
                      ) : (
                        <i id="audio-play-icon" className={`fas ${isPlaying ? 'fa-pause' : 'fa-play'} text-white text-xl`}></i>
                      )}
                    </button>
                    <p id="audio-text" className="text-center text-sm text-[var(--muted)] mt-3">
                      {isAudioLoading ? '加载中...' : (isPlaying ? '播放中...' : '点击播放音频')}
                    </p>
                    {notice && (
                      <p role="status" aria-live="polite" className="mt-2 text-center text-xs text-[var(--err)]">
                        {notice}
                      </p>
                    )}
                  </div>
                  
                  {/* 选项列表 */}
                  <div id="options-list" className="space-y-3">
                    {[
                      { id: 'A', text: phrase.english },
                      { id: 'B', text: 'I\'m looking for...' },
                      { id: 'C', text: 'Excuse me, where is...' }
                    ].map(option => {
                      const isSelected = selectedOption === option.id
                      const isCorrect = option.id === testData[currentQuestion].correctAnswer
                      const optionClass = isSelected ? 
                        (isCorrect ? 'option-correct' : 'option-incorrect') : 
                        ''
                      
                      return (
                        <button
                          key={option.id}
                          id={`option-${option.id.toLowerCase()}`}
                          className={`w-full p-4 border border-gray-200 rounded-xl text-left hover:border-primary transition-colors ${optionClass}`}
                          onClick={() => handleOptionSelect(option.id)}
                          disabled={testData[currentQuestion].answered}
                        >
                          <span className="font-semibold text-[var(--ink)]">{option.id}. </span>
                          <span className="text-[var(--ink)]">{option.text}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>
            )}
            
            {/* 发音题 */}
            {testData[currentQuestion].type === 'pronunciation' && (
              <div id="pronunciation-question" className="bg-[var(--card)] rounded-[18px] border border-[var(--hairline)] p-6 shadow-paper">
                <div id="pronunciation-header" className="flex items-center mb-4">
                  <div id="pronunciation-icon" className="w-8 h-8 bg-green-100 rounded-full flex items-center justify-center mr-3">
                    <i className="fas fa-microphone text-green-600 text-sm"></i>
                  </div>
                  <h2 id="pronunciation-type" className="text-lg font-semibold text-[var(--ink)]">发音练习</h2>
                </div>
                
                <div id="pronunciation-content">
                  <p id="pronunciation-text" className="text-base text-[var(--ink)] mb-6">请朗读下面的短语，AI将为您评分：</p>
                  
                  {/* 短语显示 */}
                  <div id="phrase-display" className="bg-[var(--chip)] rounded-xl p-4 mb-6 text-center">
                    <p id="phrase-to-pronounce" className="text-xl font-semibold text-[var(--ink)]">{phrase.english}</p>
                    <p id="phrase-meaning" className="text-sm text-[var(--muted)] mt-2">{phrase.chinese}</p>
                  </div>
                  
                  {/* 录音控制 */}
                  <div id="recording-controls" className="text-center mb-6">
                    <button 
                      id="record-btn" 
                      className={`w-20 h-20 bg-danger rounded-full flex items-center justify-center mx-auto mb-4 ${isRecording ? 'recording-animation' : ''}`}
                      onClick={isRecording ? stopRecording : startRecording}
                    >
                      <i 
                        id="record-icon" 
                        className={`fas text-white text-2xl ${isRecording ? 'fa-stop' : 'fa-microphone'}`}
                      ></i>
                    </button>
                    <p id="record-status" className="text-sm text-[var(--muted)]">
                      {isRecording ? '正在录音...' : '点击开始录音'}
                    </p>
                    <p 
                      id="record-timer" 
                      className={`text-lg font-semibold text-danger mt-2 ${isRecording ? '' : 'hidden'}`}
                    >
                      {formatTime(recordingSeconds)}
                    </p>
                  </div>
                  
                  {/* AI反馈区域 */}
                  <div 
                    id="ai-feedback" 
                    className={`bg-blue-50 rounded-xl p-4 ${showAIFeedback ? '' : 'hidden'}`}
                  >
                    <div id="feedback-header" className="flex items-center mb-3">
                      <i className="fas fa-robot text-blue-600 mr-2"></i>
                      <span className="font-semibold text-blue-800">AI发音反馈</span>
                    </div>
                    <div id="feedback-content">
                      <div id="pronunciation-score" className="text-center mb-4">
                        <span id="score-value" className="text-3xl font-bold text-blue-600">{pronunciationScore}</span>
                        <span className="text-sm text-blue-800 ml-1">分</span>
                      </div>
                      <div id="feedback-text" className="text-sm text-blue-800 space-y-2">
                        <p id="feedback-item-1">发音清晰，语调自然</p>
                        <p id="feedback-item-2">建议注意重音位置</p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
            
            {/* 情景选择题 */}
            {testData[currentQuestion].type === 'scenario' && (
              <div id="scenario-question" className="bg-[var(--card)] rounded-[18px] border border-[var(--hairline)] p-6 shadow-paper">
                <div id="scenario-header" className="flex items-center mb-4">
                  <div id="scenario-icon" className="w-8 h-8 bg-purple-100 rounded-full flex items-center justify-center mr-3">
                    <i className="fas fa-map-marker-alt text-purple-600 text-sm"></i>
                  </div>
                  <h2 id="scenario-type" className="text-lg font-semibold text-[var(--ink)]">情景选择</h2>
                </div>
                
                <div id="scenario-content">
                  <p id="scenario-text" className="text-base text-[var(--ink)] mb-6">请选择最适合以下场景的短语：</p>
                  
                  {/* 场景描述 */}
                  <div id="scenario-description" className="bg-orange-50 rounded-xl p-4 mb-6">
                    <div id="scenario-title" className="flex items-center mb-2">
                      <i className="fas fa-map-marker-alt text-orange-600 mr-2"></i>
                      <span className="font-semibold text-orange-800">场景：日常求助</span>
                    </div>
                    <p id="scenario-detail" className="text-sm text-orange-700">当你需要他人帮助时，应该说什么？</p>
                  </div>
                  
                  {/* 选项列表 */}
                  <div id="scenario-options" className="space-y-3">
                    {[
                      {
                        id: 'A', 
                        text: `${phrase.english} help me carry this bag?`,
                        chinese: `${phrase.chinese}帮我拿一下这个包吗？`
                      },
                      {
                        id: 'B', 
                        text: 'I\'m looking for a coffee shop.',
                        chinese: '我在找一家咖啡店。'
                      },
                      {
                        id: 'C', 
                        text: 'Excuse me, where is the bathroom?',
                        chinese: '不好意思，洗手间在哪里？'
                      }
                    ].map(option => {
                      const isSelected = selectedOption === option.id
                      const isCorrect = option.id === testData[currentQuestion].correctAnswer
                      const optionClass = isSelected ? 
                        (isCorrect ? 'option-correct' : 'option-incorrect') : 
                        ''
                      
                      return (
                        <button
                          key={option.id}
                          id={`scenario-option-${option.id.toLowerCase()}`}
                          className={`w-full p-4 border border-gray-200 rounded-xl text-left hover:border-primary transition-colors ${optionClass}`}
                          onClick={() => handleOptionSelect(option.id)}
                          disabled={testData[currentQuestion].answered}
                        >
                          <span className="font-semibold text-[var(--ink)]">{option.id}. </span>
                          <span className="text-[var(--ink)]">{option.text}</span>
                          <div className="text-sm text-[var(--muted)] mt-1">{option.chinese}</div>
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>
      
      {/* 底部操作按钮：与全站悬浮底栏同源的玻璃胶囊，不再是一条贴底白底 */}
      <div id="bottom-actions" className="bottom-above-nav fixed inset-x-0 z-[45] mx-auto w-full max-w-[430px] px-4">
        <div aria-hidden className="bottom-fade pointer-events-none absolute inset-x-0 bottom-0 -z-10" />
        <div className="dock reader-dock">
        {!testCompleted ? (
          currentQuestion < totalQuestions - 1 ? (
            <button 
              id="next-btn" 
              className="ink-pill disabled:bg-[var(--line-strong)] disabled:text-[var(--tick)] disabled:shadow-none disabled:cursor-not-allowed"
              onClick={handleNextQuestion}
              disabled={!isQuestionAnswered()}
            >
              下一题
            </button>
          ) : (
            <button 
              id="submit-btn" 
              className="ink-pill bg-[var(--ok)]"
              onClick={handleSubmitTest}
              disabled={!isQuestionAnswered()}
            >
              查看结果
            </button>
          )
        ) : (
          <button 
            id="finish-btn" 
            className="ink-pill"
            onClick={handleFinishTest}
          >
            完成测试
          </button>
        )}
        </div>
      </div>
    </div>
  )
}
