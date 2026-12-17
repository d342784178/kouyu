#!/usr/bin/env bash
# 统一验证入口：src 范围类型检查 + 单元测试。
#
# 为什么限定 src：prepare/ 与 temp/ 下有历史脚本带独立类型错误，不属于改造范围；
# 一旦把整仓 tsc 当门槛，这些历史错误会把真正的新错误淹掉，人就开始习惯性忽略输出。
#
# 为什么放在 scripts/ 而不是 temp/：temp/ 已 gitignore，放在那里的门禁对
# 新克隆的仓库不存在，AGENTS.md 里的命令就成了死链。
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1
fail=0
log="${TMPDIR:-/tmp}/kouyu-verify-$$.log"

echo "== typecheck (src only) =="
npx tsc --noEmit > "$log" 2>&1
src_err="$(grep -E '^src/' "$log" || true)"
if [ -n "$src_err" ]; then
  echo "$src_err"
  fail=1
else
  echo "OK: src 无类型错误（忽略 prepare/ 与 temp/ 的历史错误）"
fi

echo "== unit tests =="
npx vitest run --reporter=dot > "$log" 2>&1
rc=$?
tail -8 "$log"
if [ $rc -ne 0 ]; then
  echo "FAIL: vitest exit=$rc"
  fail=1
else
  echo "OK: vitest 全绿"
fi

echo "== dictionary consistency (SKIP when no DATABASE_URL) =="
node scripts/check-dictionary-consistency.mjs > "$log" 2>&1
rc=$?
tail -10 "$log"
if [ $rc -ne 0 ]; then
  echo "FAIL: check-dictionary-consistency exit=$rc"
  fail=1
fi

rm -f "$log"
exit $fail
