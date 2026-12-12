#!/usr/bin/env bash
# 边界巡检：把「机制必须在 Hook 里、页面只管编排」这条分层约定变成可执行检查。
#
# 只报告，不改代码。任何一条命中都算违反分层，要在实现层修掉，
# 不要在这里加白名单——加白名单等于把规则改成"报但不管"。
#
# 为什么放在 scripts/ 而不是 temp/：temp/ 已 gitignore；门禁对新的克隆必须存在，
# 否则文档里写的检查命令只是本地某个人的私有习惯。
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1
fail=0

check() {
  local name="$1"; shift
  local pattern="$1"; shift
  local hits
  # 路由实现（src/app/api/**）不是页面：它在服务端解析请求，提到接口路径是本职。
  hits="$(grep -rn --exclude-dir=api --include='*.ts' --include='*.tsx' "$pattern" "$@" 2>/dev/null || true)"
  if [ -n "$hits" ]; then
    echo "[FAIL] $name"
    echo "$hits" | sed 's/^/    /'
    fail=1
  else
    echo "[ OK ] $name"
  fi
}

check "页面不得直接 new Audio（应走 speech-player）" "new Audio(" src/app
check "页面不得直接消费 SSE 流（应走 useChatStreamTurn）" "readSSEStream\|runStreamingNarration" src/app
check "页面不得直接 scrollIntoView（应走 useAutoScroll）" "scrollIntoView" src/app
check "页面不得直接调翻译接口（应走 useTranslation）" "/api/translate" src/app
# 扫描根是 src/components 全目录，不是 src/components/chat。
# 只扫 chat 时，新目录（vocab、practice 等）天然免检——规则看着在，实际只覆盖一个子目录。
# 2026-12-12 实测：src/components/vocab 下写 fetch( 与 useRef<Map> 都只有后者被拦，
# 前者因为扫描根是 chat 而静默通过。规则覆盖不到的地方，等于没有规则。
# 用词边界 \< 而不是裸子串 "fetch("：裸子串会把 prefetch(...) 这类「组件调用 L1 交下来的
# 动作」误判成「组件自己发请求」。判据是「这里有没有一个以 fetch 开头的标识符被调用」，
# 不是「这一行出现过 fetch( 这四个字符」。误报会让人开始怀疑规则本身，从而真的去加白名单。
check "语义组件不得发网络请求" "\<fetch(" src/components
check "语义组件不得持有播放实现" "new Audio(\|playAudioUrl" src/components
# 依赖方向：页面可以 import 共享件，共享件不能反向 import 页面。
# 反向依赖一旦成立，共享件的契约里就隐含了某页的路由/状态形状，第二个页面无法复用。
check "共享件不得反向 import 页面（components → app）" "@/app/" src/components
check "chat 内核不得依赖 React 组件（lib/chat → components）" "@/components/" src/lib/chat
# L1 只能依赖 L0：钩子一旦 import 语义组件，组件的视图类型就变成钩子的契约，
# 换一个展示实现（抽屉 → 弹窗）得改钩子。2026-12-12 实测漏网：
# useVocabHost 曾 import type { WordCardView } from '@/components/vocab/WordCard'，
# 而当时的扫描根只覆盖 lib/chat 与 components→app，src/hooks 完全没人扫。
check "L1 不得 import 语义组件（hooks → components）" "@/components/" src/hooks
# 消息级能力只能经 L1 请求；页面直接 fetch 会绕过缓存、去重与作废守卫。
check "页面不得直接调句子分析/意图/替代表达接口（应走 useTurnAnalysis / useReplyIntent / loadExpressionAlternatives）" "fetch(.*/api/utterance-analysis\|fetch(.*/api/reply-intent\|fetch(.*/api/expression-alternatives" src/app

# 能力层反向依赖页面会让分层失效：lib 一旦 import app，页面就成了 lib 的隐式依赖方。
check "能力层不得反向依赖页面（src/lib 不得 import src/app）" "from .*@/app/\|from .*\.\./app/" src/lib

# 消息真源必须只有内核一份。页面自持数组 = 第二个真源，撤销、流式写回、分析快照会各读各的。
# 命中形态只认"把消息数组当 state 存"与"自己 setMessages 拼数组"；读快照用 session.snapshot() 不触发。
check "页面不得自持消息数组真源（应走会话内核）" "useState<UiMessage\|setMessages(" src/app

# 气泡渲染含装配决策（哪条带光标、播放态怎么解、用户侧插不插动作），两页各写一遍必然漂移。
# 只拦"页面直接 import 气泡"，气泡经 MessageList 间接使用不受影响。
check "页面不得直接渲染消息气泡（应走 MessageList）" "from '@/components/chat/AiMessage'\|from '@/components/chat/UserMessage'" src/app

# 模块级缓存放进组件会随挂载/卸载失效，"同一句不重复打模型"的保证就没了；缓存归 L1。
check "组件不得自带第二份缓存（模块级缓存应落 L1）" "new Map<\|useRef<Map<" src/components

# 返回按钮必须只有一份实现。页面里再写一个同名局部函数 = 又回到 4 份拷贝。
check "页面不得自定义 BackButton（应走 components/ui/BackButton）" "function BackButton(" src/app

# 两个抽屉的挂载是两页完全相同的一段接线，抄两遍就会漂移（AI 页曾漏外层 AnimatePresence，
# exit 动画一直不生效，而单测与其它边界检查都不报）。允许位置只有 app 层装配件 MessagePanels.tsx。
# 用 --exclude 表达"唯一挂载点"而不是再写一段 if：块式检查无法被清单与冒烟样本引用，
# 等于把一条硬规则留在脚本里但不可回归（ARCH-026 说的正是这件事）。
check "消息面板挂载唯一（应只在 src/app/_shared/chat/MessagePanels.tsx 挂载）" "from '@/components/chat/ReplyIntentSheet'\|UtteranceAnalysisSheet'" src/app --exclude=MessagePanels.tsx

echo "--- 消息模型唯一性 ---"
# 白名单是两条：src/lib/chat/types.ts 的 UiMessage、conversation-store 的 ConversationMessage。
# 这里枚举的是"除白名单外还存在的消息模型"，所以必须把白名单本身排除掉再判断，
# 否则规则永远只能 WARN——那等于没有规则。
# 规则只说一件事：除白名单外，不许再出现"带自己字段列表"的消息结构。
# 为什么不是"出现 Message 这个词就算"：别名（`type Message = OpenTestMessage`）与
# 交叉收窄（`= OpenTestMessage & { timestamp }`）都不是第二份模型，把它们算违规
# 会逼着人改名绕过规则，规则就退化成命名检查。真正要拦的是
# `interface Foo { … }` 与 `type Foo = { … }`——那才是字段各写一份。
MODEL_DECL='^[^:]+:[0-9]+:[[:space:]]*(export )?(interface|type)[[:space:]]+(Message|ChatMessage|UiMessage|ConversationMessage|OpenTestMessage|PracticeMessage|CallTranscriptMessage)[[:space:]]*(\{|<|= *\{)'
models="$(grep -rnE --include='*.ts' --include='*.tsx' \
  '(export )?(interface|type) +(Message|ChatMessage|UiMessage|ConversationMessage|OpenTestMessage|PracticeMessage|CallTranscriptMessage)\b' src \
  | grep -E "$MODEL_DECL" \
  | grep -vE '^src/lib/chat/types\.ts:' \
  | grep -vE '^src/lib/scene-learning/conversation/conversation-store\.ts:' \
  || true)"
if [ -n "$models" ]; then
  echo "[FAIL] 白名单之外仍有消息模型定义（只允许 chat/types.ts 的 UiMessage 系与 conversation-store 的 ConversationMessage）"
  echo "$models" | sed 's/^/    /'
  fail=1
else
  echo "[ OK ] 消息模型唯一"
fi

exit $fail
