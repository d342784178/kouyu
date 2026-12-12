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
check "语义组件不得发网络请求" "fetch(" src/components/chat
check "语义组件不得持有播放实现" "new Audio(\|playAudioUrl" src/components/chat
# 依赖方向：页面可以 import 共享件，共享件不能反向 import 页面。
# 反向依赖一旦成立，共享件的契约里就隐含了某页的路由/状态形状，第二个页面无法复用。
check "共享件不得反向 import 页面（components → app）" "@/app/" src/components
check "chat 内核不得依赖 React 组件（lib/chat → components）" "@/components/" src/lib/chat
# 消息级能力只能经 L1 请求；页面直接 fetch 会绕过缓存、去重与作废守卫。
check "页面不得直接调句子分析/意图/替代表达接口（应走 useTurnAnalysis / useReplyIntent / loadExpressionAlternatives）" "fetch(.*/api/utterance-analysis\|fetch(.*/api/reply-intent\|fetch(.*/api/expression-alternatives" src/app

# 返回按钮必须只有一份实现。页面里再写一个同名局部函数 = 又回到 4 份拷贝。
check "页面不得自定义 BackButton（应走 components/ui/BackButton）" "function BackButton(" src/app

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
