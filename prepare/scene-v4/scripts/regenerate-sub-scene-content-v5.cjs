'use strict';
/**
 * V5 学习材料全量生成脚本（从场景 + 子场景重新生成，忽略旧 qa_pairs）
 *
 * 设计原则：
 *   1. 输入只有 scene（id/name/category/description）与 sub_scene（id/name/description/order），
 *      不读取、不继承旧 qa_pairs —— 旧语料质量不高，这次是重出。
 *   2. 分三段生成，后一段以上一段为条件，保证相互一致：
 *        qa_pairs
 *          -> 逐句资源：每条 qa 的 vocabulary(2-3) / alternatives(1-2)；
 *             user_responds 另外产出 2-3 条「对方听到回答后的反应」followUps 并替换旧 followUps
 *          -> practice questions：scaffold 从某条 alternative 抽 slot，
 *             targets 用 Q<qaIndex>A<n> / Q<qaIndex>V<n> 复合编号指向逐句资源
 *   3. 结构性事实由脚本写死，不给模型改写机会：
 *        qa id / subSceneId / order / audioUrl / triggerSpeakerRole 由脚本赋值；
 *        练习题 speakerText / speakerTextCn 从 qa_pair 逐字抄写；targets 物化时剥掉。
 *   4. 每段都校验，不通过就带着错误清单重试；逐句资源按 qaIndex 定位、只重试未通过的 qa。
 *   5. 数量策略：qa 段数 2-5；每条 qa vocabulary 2-3、alternatives 1-2；
 *      followUps=3、题目 1+2+1 是教学骨架，脚本定死不随内容伸缩。
 *
 * 用法：
 *   node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs --scene travel.airport.1 --only travel.airport.1_sub_1
 *   node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs --scene travel.airport.1 --limit 5
 *   node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs --dry-run --scene travel.airport.1
 *   node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs --validate-only
 *   输入默认读 prepare/scene-v4/scenes/，输出默认写 prepare/scene-v4/data/，无需任何环境变量。
 *
 * 环境变量（都可不设）：
 *   V5_PROVIDER   anthropic（默认）| openai
 *   V5_API_BASE   anthropic 默认 https://api.codekey.ai；openai 默认 https://integrate.api.nvidia.com/v1
 *   V5_API_TOKEN  anthropic 必填（x-api-key）；openai 用 NVIDIA_API_KEY
 *   V5_MODEL      默认 claude-sonnet-5-5
 *   V5_PROMPT_CACHE  prompt cache 开关，默认 1（system 带 cache_control 断点）；中转不支持时设 0 降级为裸 system 字符串
 *   V5_CACHE_STATS   设为 1 时在 stderr 打印每次调用缓存命中（cache_creation/cache_read token），用于验证缓存
 *   V5_SEMANTIC / V5_SEMANTIC_TOKEN / V5_SEMANTIC_MODEL / V5_SEMANTIC_BASE  语义复核层开关与凭据（默认 GLM-4-flash）
 *   V5_SEMANTIC_STRICT  设为 1 时语义提示会触发一轮重生成；默认只记录进 semanticWarnings
 *   V5_DATA_DIR / V5_SCENES_PATH / V5_SUB_SCENE_DIR  覆盖默认输入输出目录（例如指向 .temp 下的试验产物）
 *
 * 输出（与数据库导入脚本 import-scene-content.js 读取的目录一致）：
 *   prepare/scene-v4/data/sub-scenes/{sceneId}.json
 *   prepare/scene-v4/data/practice-questions/{sceneId}.json
 *   prepare/scene-v4/data/regenerate-progress.json
 */
const fs = require('fs');
const path = require('path');

const ENV_PATH = path.resolve(__dirname, '../../../.env.local');
if (fs.existsSync(ENV_PATH)) {
  for (const line of fs.readFileSync(ENV_PATH, 'utf-8').split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i < 0) continue;
    const k = t.slice(0, i).trim();
    const v = t.slice(i + 1).trim().replace(/^["']|["']$/g, '');
    if (!process.env[k]) process.env[k] = v;
  }
}

const PROVIDER = process.env.V5_PROVIDER || 'anthropic';
const API_BASE = (process.env.V5_API_BASE || (PROVIDER === 'openai' ? 'https://integrate.api.nvidia.com/v1' : 'https://api.codekey.ai')).replace(/\/$/, '');
const API_TOKEN = process.env.V5_API_TOKEN || process.env.NVIDIA_API_KEY || '';
const MODEL = process.env.V5_MODEL || 'claude-sonnet-5-5';
// prompt cache：把完全静态的 system 作为稳定前缀打断点。中转若不支持 cache_control，设 V5_PROMPT_CACHE=0 降级。
const PROMPT_CACHE = process.env.V5_PROMPT_CACHE !== '0';

// ---------------------------------------------------------------- 语义校验（GLM-4）
// 校验分两层：
//   ① 机械规则 —— 由本文件里的代码判定（计数/字数/枚举/逐字包含/模板还原/qaId 独占/编号引用）。
//      这些能逐字判定，不会误判，出问题就是数据真的错了。
//   ② 简单语义判断 —— 交给 GLM-4 这类小模型。语义判断（「这是不是同一件事的另一种说法」
//      「这个槽位名与真值是否同类」）没有可判定的形式判据：词表必然漏（实测 location="by the window"
//      被词表判成不是地点），相似度必然误伤（实测逐字相同的 alternatives 被判成「仅换词」）。
//      用 LLM 做这层判断，比在代码里堆启发式更诚实：判错的概率由模型承担，而不是由词表承担。
// 设计约束：
//   - 只在需要语义判断时才调用，且**不阻断生成**：语义层给出的是「建议复核」，不是硬失败。
//     理由是它本身也会错，用它去卡重试会让生成循环空转（真实教训：三轮全卡在误判上）。
//   - 失败（网络/额度/解析）一律降级为「跳过」，绝不让校验把生成拖死。
const SEMANTIC_BASE = (process.env.V5_SEMANTIC_BASE || 'https://open.bigmodel.cn/api/paas/v4').replace(/\/$/, '');
const SEMANTIC_TOKEN = process.env.V5_SEMANTIC_TOKEN || process.env.GLM_API_KEY || '';
const SEMANTIC_MODEL = process.env.V5_SEMANTIC_MODEL || 'glm-4-flash';
const SEMANTIC_ON = process.env.V5_SEMANTIC !== '0' && !!SEMANTIC_TOKEN;

const DATA_DIR = process.env.V5_DATA_DIR ? path.resolve(process.env.V5_DATA_DIR) : path.resolve(__dirname, '../data');
// 输入源也可覆盖：默认读 prepare/scene-v4/scenes/（新场景分类体系已并入仓库），
// 需要指向另一份输入（例如 .temp 下的试验数据）时用 V5_SCENES_PATH / V5_SUB_SCENE_DIR。
const SCENES_PATH = process.env.V5_SCENES_PATH
  ? path.resolve(process.env.V5_SCENES_PATH)
  : path.resolve(__dirname, '../scenes/scenes.json');
const SUB_SCENE_DIR = process.env.V5_SUB_SCENE_DIR
  ? path.resolve(process.env.V5_SUB_SCENE_DIR)
  : path.resolve(__dirname, '../scenes/sub-scenes');
const OUT_DIR = path.join(DATA_DIR, 'sub-scenes');
const PRACTICE_OUT_DIR = path.join(DATA_DIR, 'practice-questions');
const PROGRESS_PATH = path.join(DATA_DIR, 'regenerate-progress.json');

const argv = process.argv.slice(2);
const argOf = (name, dflt) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : dflt);
const sceneFilter = argOf('--scene', null);
const onlySub = argOf('--only', null);
const limit = parseInt(argOf('--limit', '0'), 10) || 0;
const concurrency = parseInt(argOf('--concurrency', '2'), 10) || 2;
const force = argv.includes('--force');
const dryRun = argv.includes('--dry-run');
const validateOnly = argv.includes('--validate-only');
const practiceOnly = argv.includes('--practice-only');

const LEVELS = ['basic', 'natural', 'polite'];
const TYPES = ['LISTENING', 'CONTROLLED_OUTPUT', 'FREE_OUTPUT'];
const QUOTAS = { LISTENING: 1, CONTROLLED_OUTPUT: 2, FREE_OUTPUT: 1 };
// 数量策略：内容密度交给 LLM 在边界内提案，边界与教学骨架由脚本定死。
// qa 段数 = 子场景承载的交际功能数（3-5）；每条 qa 的词汇 2-3、替代表达 1-2；followUps 2-3 条。
// 下限 3 与练习段的骨架对齐：题目要「每个交际动作各一道产出题 + 空位补听力」，2 段 qa 凑不出
// 「听力必须与同一 qa 的句型题配对」的 4 题骨架，会连试 3 次后把整个子场景打废（实测链路耦合缺陷）。
const QA_RANGE = { min: 3, max: 5 };
const QA_VOCAB_RANGE = { min: 2, max: 3 };
const QA_ALT_RANGE = { min: 1, max: 2 };
// followUps 数量取区间而非定值：三条反应不是每段对话都天然存在（有些环节只有「顺利办成 / 办不成」两种
// 真实走向），硬凑第三条必然产出语气差异或荒诞分支。下限 2 保住「不止一种走向」的教学价值。
const QA_FOLLOWUP_RANGE = { min: 2, max: 3 };
const WORD_LIMIT = { trigger: 14, followUp: 18, alternative: 18, response: 18 };
// alternatives 与彼此的「重复」只按逐字相同判定（norm 后完全相等）。
// 曾经用 LCS 骨架比例 + 内容词 Jaccard 判「同句换词」，两头都不准：逐字相同的两条被判成不同、
// 合法改写被判成重复。是否「换了个说法但还是一件事」属于语义判断，交给语义层（见 judgeSemantics）。

const BANLIST = [
  'i would appreciate', 'i was wondering', 'i am not big on', 'would be easiest',
  'if that is possible', 'cover my part', "couldn't eat another thing",
  'in the mood for', 'tempt you', 'point me to',
];

// ---------------------------------------------------------------- 工具
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9' ]/g, ' ').replace(/\s+/g, ' ').trim();
const wc = (s) => (String(s || '').match(/[A-Za-z']+/g) || []).length;
const hasBan = (s) => BANLIST.some((b) => String(s || '').toLowerCase().includes(b));
const isSocialScene = (scene) => /^social_/.test(scene.id) || scene.category === '社交';
const templateSlots = (t) => [...String(t || '').matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]);

const tokens = (s) => norm(s).split(' ').filter(Boolean);

// 稳定全排列：同一 seed 得到同一顺序（产物可复现），且任何位置都可能落真值。
// 之前用「循环右移 + 若真值在首位再移一位」：那样真值永远不在首位，2 候选槽位更是 100% 落到第二个——
// 把一种可背诵的规律换成了另一种。这里改成种子化 Fisher-Yates，位置分布才是均匀的。
function stableShuffle(arr, seed) {
  const a = arr.slice();
  // splitmix32 混洗：只用 LCG 时最低位周期极短，而全排列对 (i+1) 取模会把低位放大——
  // 实测 n=2 时位置完全等于 seed 的奇偶、n=4 时分布 1314/660/1026/1000。混洗后再取模才均匀。
  let s = (seed >>> 0) || 1;
  const next = () => {
    s = (s + 0x9e3779b9) >>> 0;
    let z = Math.imul(s ^ (s >>> 16), 0x21f0aaad) >>> 0;
    z = Math.imul(z ^ (z >>> 15), 0x735a2d97) >>> 0;
    return (z ^ (z >>> 15)) >>> 0;
  };
  for (let i = a.length - 1; i > 0; i--) {
    const j = next() % (i + 1);
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

// ---------------------------------------------------------------- 质量约束（4 条根因改造）
// 1) 词形还原：教学词条多用词典式原形/固定搭配，台词里常是变形。把「逐字出现」
//    放宽为「还原词形后作为连续子序列出现」，既保住「只学要说的话」的初衷，又避免
//    looking for 匹配不上 look for、turn left 匹配不上 turning left 这类误杀（产能根因）。
const IRREGULAR = {
  was: 'be', were: 'be', is: 'be', are: 'be', been: 'be', being: 'be', am: 'be',
  has: 'have', had: 'have', does: 'do', did: 'do', went: 'go', gone: 'go', goes: 'go',
  said: 'say', told: 'tell', found: 'find', got: 'get', gotten: 'get', made: 'make',
  took: 'take', taken: 'take', came: 'come', saw: 'see', seen: 'see', knew: 'know',
  known: 'know', thought: 'think', caught: 'catch', bought: 'buy', brought: 'bring',
  felt: 'feel', left: 'leave', stood: 'stand', sat: 'sit', ran: 'run', ate: 'eat',
  drank: 'drink', wrote: 'write', spoke: 'speak', paid: 'pay', met: 'meet',
};
const DETERMINERS = new Set(['a', 'an', 'the', 'your', 'my', 'his', 'her', 'our', 'their', 'this', 'that', 'these', 'those']);
const MODALS = new Set(['can', 'could', 'would', 'should', 'will', 'may', 'might', 'must']);
const PERSONAL_PRONOUNS = new Set(['i', 'you', 'we', 'they', 'he', 'she', 'it', 'me', 'us', 'them', 'him', 'her']);

function lemmatizeToken(w) {
  let t = String(w || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!t) return '';
  if (DETERMINERS.has(t)) return '@det'; // 冠词/物主代词归一：your right 与 the right 视为同一搭配
  if (IRREGULAR[t]) return IRREGULAR[t];
  if (t.length > 4 && /ies$/.test(t)) return t.slice(0, -3) + 'y';
  if (t.length > 4 && /(sses|shes|ches|xes|zes)$/.test(t)) return t.slice(0, -2);
  if (t.length > 3 && /s$/.test(t) && !/(ss|us|is)$/.test(t)) return t.slice(0, -1);
  if (t.length > 4 && /ing$/.test(t)) {
    const base = t.slice(0, -3);
    return /([bcdfghjklmnpqrstvwxz])\1$/.test(base) ? base.slice(0, -1) : base;
  }
  if (t.length > 3 && /ed$/.test(t)) {
    const base = t.slice(0, -2);
    return /([bcdfghjklmnpqrstvwxz])\1$/.test(base) ? base.slice(0, -1) : base;
  }
  return t;
}
const normalizedTokens = (s) => tokens(s).map(lemmatizeToken).filter(Boolean);

// 词形还原后，word 的各 token 是否在 text 里连续出现。
function containsWordLoose(text, word) {
  if (containsWord(text, word)) return true; // 精确匹配快速路径
  const want = normalizedTokens(word);
  const have = normalizedTokens(text);
  if (!want.length || want.length > have.length) return false;
  for (let i = 0; i <= have.length - want.length; i++) {
    let ok = true;
    for (let j = 0; j < want.length; j++) {
      if (have[i + j] !== want[j]) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
}

// 「信息」而不是「措辞」：feature 词集合覆盖即可，顺序无关、虚词不计。
// 判定的对象是信息是否传达（judge 的规则也是这条），所以「near the window」覆盖
// 「by the window」、「Can I get an English menu?」覆盖「in English」都算说出了真值；
// 而「Can you repeat that?」覆盖不了「say that again」——后者是套话被当成事实，本就该拦。
const INFO_STOPWORDS = new Set([
  'a', 'an', 'the', 'by', 'in', 'on', 'at', 'to', 'of', 'for', 'with', 'and', 'or', 'from',
  'is', 'are', 'am', 'was', 'be', 'been', 'being', 'it', 'its', 'this', 'that', 'these', 'those',
  'there', 'my', 'your', 'his', 'her', 'our', 'their', 'me', 'you', 'we', 'us', 'i', 'them', 'he', 'she',
  'please', 'some', 'any', 'do', 'does', 'did', 'can', 'could', 'will', 'would', 'should', 'may', 'might', 'have', 'has', 'had',
]);
function infoTokens(text) {
  return normalizedTokens(text).filter((t) => t && !INFO_STOPWORDS.has(t));
}
function conveysInfo(text, truth) {
  const want = infoTokens(truth);
  if (!want.length) return true;
  const have = new Set(normalizedTokens(text));
  return want.every((w) => have.has(w));
}

// 4) 词汇粒度：含「情态动词 + 人称代词」的是句子片段（Could you show me），不是词条。
//    但 2-3 词的「情态 + 主语」本身是 A2 核心功能语块（could you / can I / may I / would you），
//    它们是学习者必须脱口而出的礼貌框架，不是半句话——按词数区分，4 词以上才判片段。
//    这条区分来自实测：早期只判「含情态+人称」时，could you / can I / may I 全被拦，
//    等于把 A2 最核心的请求句式排除出词汇表（安静的坏教材）。
const FRAGMENT_MIN_WORDS = 4;
function isSentenceFragment(s) {
  const ts = tokens(s);
  if (ts.length < FRAGMENT_MIN_WORDS) return false;
  return ts.some((w) => MODALS.has(w)) && ts.some((w) => PERSONAL_PRONOUNS.has(w));
}

// 4) 同 qa 词条之间不能共享 token，避免 very much / help / for your help 这种同句碎片。
function tokenOverlap(a, b) {
  const A = new Set(tokens(a));
  for (const w of tokens(b)) if (A.has(w)) return true;
  return false;
}

function isCompleteSentence(s) {
  const t = String(s || '').trim();
  return /^[A-Z]/.test(t) && /[.!?]["']?$/.test(t) && wc(t) >= 3;
}

function containsWord(text, word) {
  const w = String(word || '').trim();
  if (!w) return false;
  const re = new RegExp('(^|[^a-z])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z]|$)', 'i');
  return re.test(String(text || ''));
}

// 「two」与「2」是同一个值：候选里同时出现，等于只给了一个选项。
// 只覆盖 1-20 与阿拉伯数字——更复杂的数量优先用数字，猜词表只会漏。
const NUMBER_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20,
};
function numValue(raw) {
  const s = String(raw == null ? '' : raw).trim().toLowerCase();
  if (!s) return null;
  if (/^\d+$/.test(s)) return Number(s);
  const bare = s.replace(/^(?:a|an)\s+/, '');
  return Object.prototype.hasOwnProperty.call(NUMBER_WORDS, bare) ? NUMBER_WORDS[bare] : null;
}

// 把 scaffold 的占位替换成 slotTruth 真值，得到「学员填完后的完整句」。
function fillTemplate(template, slotTruth) {
  const truth = slotTruth || {};
  return String(template || '').replace(/\{([a-zA-Z0-9_]+)\}/g, (m, name) => (truth[name] !== undefined ? String(truth[name]) : m));
}

function parseTargetCode(code) {
  const m = String(code == null ? '' : code).trim().match(/^Q(\d+)([AV])(\d+)$/);
  if (!m) return null;
  return { qaIndex: Number(m[1]), kind: m[2], n: Number(m[3]) };
}

function parseJSON(text) {
  const start = String(text || '').indexOf('{');
  const end = String(text || '').lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('返回中没有 JSON');
  return JSON.parse(String(text).slice(start, end + 1));
}

function readJSON(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf-8')); } catch { return null; }
}

// ---------------------------------------------------------------- LLM
async function callLLM(messages, maxTokens) {
  if (!API_TOKEN) throw new Error('缺少 API token：请设置 V5_API_TOKEN（anthropic）或 NVIDIA_API_KEY（openai）');
  let lastErr = null;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      let res;
      if (PROVIDER === 'anthropic') {
        const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
        const rest = messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role, content: m.content }));
        // system 是跨所有调用完全一致的静态规则，打 cache_control 断点使其成为可复用前缀；
        // 动态数据在 user message（跟在断点之后），不影响前缀命中。关闭开关时退回裸字符串。
        // 实测（2026-12-19）：codekey 中转会轮换下游后端，缓存命中不稳定（同 system 有的请求 read=2.8k~3.4k、
        // 有的 read=0），但确认支持并透传 cache_control；命中率高低取决于中转路由，与本前缀结构无关。
        const systemBody = PROMPT_CACHE
          ? [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }]
          : system;
        res = await fetch(API_BASE + '/v1/messages', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': API_TOKEN,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({ model: MODEL, max_tokens: maxTokens, system: systemBody, messages: rest }),
          signal: AbortSignal.timeout(300000),
        });
      } else {
        res = await fetch(API_BASE + '/chat/completions', {
          method: 'POST',
          headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + API_TOKEN },
          body: JSON.stringify({ model: MODEL, messages, temperature: 0.2, max_tokens: maxTokens, response_format: { type: 'json_object' } }),
          signal: AbortSignal.timeout(300000),
        });
      }
      if (!res.ok) {
        const body = (await res.text()).slice(0, 300);
        lastErr = new Error('API ' + res.status + ' ' + body);
        if ((res.status === 429 || res.status === 503 || res.status >= 500) && attempt < 4) {
          await sleep(4000 * attempt);
          continue;
        }
        throw lastErr;
      }
      const data = await res.json();
      // 缓存命中观测：Anthropic 响应 usage 带 cache_creation/cache_read token。用环境变量开启，默认静默。
      if (PROVIDER === 'anthropic' && process.env.V5_CACHE_STATS === '1') {
        const u = data.usage || {};
        console.error('[cache] in=' + (u.input_tokens ?? '?') + ' create=' + (u.cache_creation_input_tokens ?? '?') + ' read=' + (u.cache_read_input_tokens ?? '?') + ' out=' + (u.output_tokens ?? '?'));
      }
      return PROVIDER === 'anthropic'
        ? (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('')
        : (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '';
    } catch (e) {
      lastErr = e;
      const msg = String(e && e.message);
      if (/^API 4\d\d/.test(msg) && !/^API 429/.test(msg)) throw e;
      if (attempt < 4) await sleep(3000 * attempt);
    }
  }
  throw lastErr || new Error('LLM 调用失败');
}

// ---------------------------------------------------------------- 语义判断层（GLM-4-flash）
// 分工原则：本文件里的代码只做「能逐字判定」的校验——计数、字数、枚举、逐字包含、模板还原、
// qaId 独占、编号引用。这些不会误判，报错就是数据真的错了。
// 语义判断（「这几条算不算同一件事的另一种说法」「槽位名和真值是否同类」）没有可靠的形式判据：
//   - 词表必然漏：实测 location="by the window" 被地点词表判成「不是地点」，kiosk 不在词表同样误判；
//   - 相似度必然误伤：实测逐字相同的 alternatives 被判成「仅换词」，合法改写被判成「不是同一意图」。
// 所以这一层交给 GLM-4-flash 做：判错的概率由模型承担，而不是由词表承担。
//
// 两条硬约束：
//   ① 默认不阻断。语义层也会判错，用它卡重试会让生成循环空转（真实教训：三轮全卡在误判上）。
//      默认只把结论写进产物的 semanticWarnings，由 --validate-only 汇总报告。
//      确实要它阻断时设 V5_SEMANTIC_STRICT=1；此时也只追加一轮针对性重试，不无限循环。
//   ② 失败降级。网络/额度/解析任一失败 → 返回空结论并记一条告警，绝不让语义层把生成拖死。
const SEMANTIC_STRICT = process.env.V5_SEMANTIC_STRICT === '1';
const SEMANTIC_TIMEOUT = Number(process.env.V5_SEMANTIC_TIMEOUT || 60000);

async function callSemantic(system, user, maxTokens) {
  const res = await fetch(SEMANTIC_BASE + '/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + SEMANTIC_TOKEN },
    body: JSON.stringify({
      model: SEMANTIC_MODEL,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      temperature: 0.1,
      max_tokens: maxTokens,
      response_format: { type: 'json_object' },
    }),
    signal: AbortSignal.timeout(SEMANTIC_TIMEOUT),
  });
  if (!res.ok) throw new Error('semantic API ' + res.status + ' ' + (await res.text()).slice(0, 200));
  const data = await res.json();
  const msg = (data.choices && data.choices[0] && data.choices[0].message) || {};
  // glm-4.5-flash 这类「思考型」把正文放进 reasoning_content、content 为空。这里直接判失败，
  // 不退回 reasoning_content——那是模型的思考过程，不是结论（实测 content 为空时读它只会拿到半句话）。
  const content = String(msg.content || '');
  if (!content.trim()) throw new Error('semantic 返回空 content（该模型可能把正文放进了 reasoning_content，请用 glm-4-flash）');
  return parseJSON(content);
}

function semanticSystem() {
  return [
    '你是英语口语教学数据的语义质检员。只做语义判断；格式、计数、字数由程序负责，不要检查。',
    '只输出 JSON，不输出解释。',
    '',
    '判断项（code）定义：',
    '- same_intent：判断同一 qa 的 alternatives 的「要办的事」是否相同。判断方法：把每条概括成「向谁、要什么」，目的相同就给 ok=true——陈述还是疑问、开放问还是是非问、礼貌还是直接、详细还是简略、正式还是口语，都不算不同意图。',
    '  只有目的不同才给 ok=false：换了目的地/对象（火车站 vs 公交站）、换了要办的事（问路 vs 点餐）、换了诉求（投诉 vs 咨询）。',
    '  只比较同一个 qa（同一个 qaIndex）内部的 alternatives，不要跨 qa 比较。target 必须与 reason 里引用的句子同属一个 qaIndex；如果两句话来自不同的 qaIndex，一律不要报 same_intent。',
    '  以下都应 ok=true：',
    '    "We would like a table for two." / "Do you have a free table for two?"（同一请求，陈述 vs 询问）',
    '    "Could I check this bag?" / "I have one bag to check."（同一件事，请求 vs 陈述）',
    '    "Could you please speak more slowly?" / "Can you repeat that slowly, please?"（同一请求，两种说法）',
    '    "What do you recommend?" / "Could you tell me your best dish?"（都在请对方推荐，开放问 vs 具体问）',
    '    "Could you tell me my gate number?" / "Do you know which gate my flight leaves from?"（都在问登机口，同一信息）',
    '    "Where is the train station?" / "How do I get to the train station?"（都在请对方指路：问位置 vs 问路线，同一件事）',
    '    "Is there a bank near here?" / "How can I find a bank around here?"（都在找银行，同一件事）',
    '  以下才 ok=false：',
    '    "Where is the train station?" / "Where is the bus station?"（换了对象）',
    '    "Where is the bank?" / "I want a coffee."（换了要办的事）',
    '- right_speech_act：user_asks 的 alternatives 是否都在「提问」；user_responds 的 alternatives 是否都在「回应对方」。',
    '- vocab_is_chunk：vocabulary 的每个词条是否真的是词或固定搭配，而不是整句、半句或从句片段。',
    '- slot_class：填空题的 slotName 与 slotTruth 是否属于同一语义类别（例如 slotName=place 而 slotTruth=located 就不是）。',
    '- slot_concrete：slotTruth 是否是真实对话里可替换的实参（具体名词/地点/时间/数量），而不是抽象标签、形容词或原句原词复述。',
    '- scaffold_from_alt：填空题 template 挖掉占位、填回 slotTruth 后，是否就是它来源的那条 alternative（意思一致即可）。',
    '- co_target：这道句型题挖的空，是否真是这个交际动作值得练的语言目标（词块、固定搭配、句式），而不是为了填空硬挖的边角词（from here / two / line 这类随手可得的词）。如果这个动作没有值得练的词块，本应出 FREE_OUTPUT；这种情况给 ok=false。',
    '',
    '判不准时一律给 ok=true —— 宁可放过，不要误杀。',
    '输出格式：{"issues":[{"target":"Q1A","code":"same_intent","ok":false,"reason":"中文一句话说明"}]}',
    'target 用法：Q<qaIndex>A 表示该 qa 的 alternatives，Q<qaIndex>V 表示 vocabulary，P<n> 表示第 n 道练习题。',
    '数据字段：qa[].alternatives 就是要判断的 alternatives 句子，只判断这一个数组；qa[].learnerLines 是学习者其余台词（user_asks 的主句），qa[].counterpartLines 是对方台词，二者都只是上下文，不参与 same_intent / right_speech_act 的判断，也不要把它们当成第 N 条 alternative。',
    '只输出 ok=false 的项；没有问题时输出 {"issues":[]}。',
  ].join('\n');
}

function semanticUser(scene, sub, qaPairs, questions) {
  const payload = {
    scene: scene && scene.name,
    subScene: sub && sub.name,
    qa: (qaPairs || []).map((q, i) => {
      // 这里曾把 user_responds 的 followUps 当作 learnerLine——但物化后 followUps 已经是「对方的反应」，
      // 结果语义模型拿对方的台词去衡量学习者的 alternatives，报出与产物对不上的 same_intent 提示。
      // 现在把双方台词分开给：学习者真正会说的（trigger+alternatives / alternatives）与对方说的。
      const alts = (q.alternatives || []).map((a) => a.text);
      const trigger = String(q.triggerText || '');
      const ups = (q.followUps || []).map((f) => f.text);
      return {
        qaIndex: i + 1,
        dialogueMode: q.dialogueMode,
        // learnerLines 只放「除 alternatives 之外」学习者说的话，避免与 alternatives 重复：
        // 曾经把 trigger + alternatives 一起塞进 learnerLines，语义模型把 trigger 当成「第三条 alternative」，
        // 报出「前两条都在问 X，第三条却在问 Y」这种和产物对不上的提示。
        learnerLines: q.dialogueMode === 'user_asks' ? [trigger] : [],
        counterpartLines: q.dialogueMode === 'user_asks' ? ups : [trigger, ...ups],
        alternatives: alts,
        vocabulary: (q.vocabulary || []).map((v) => v.word),
      };
    }),
    practice: (questions || []).map((p, i) => {
      const c = p.content || {};
      return {
        n: i + 1,
        type: p.type,
        requiredSlots: c.requiredSlots || [],
        slotTruth: c.slotTruth || {},
        scaffoldTemplate: (c.scaffold && c.scaffold.template) || null,
        acceptedResponses: c.acceptedResponses || [],
      };
    }),
  };
  return '待判断的数据（JSON）：\n' + JSON.stringify(payload, null, 1);
}

// 返回可读的告警列表（空数组=通过或已降级跳过）。不抛异常。
async function judgeSemantics(scene, sub, qaPairs, questions) {
  if (!SEMANTIC_ON) return [];
  try {
    const obj = await callSemantic(semanticSystem(), semanticUser(scene, sub, qaPairs, questions), 2000);
    const issues = Array.isArray(obj && obj.issues) ? obj.issues : [];
    return issues
      .filter((x) => x && x.ok === false && String(x.reason || '').trim())
      .map((x) => String(x.target || '?') + ' ' + String(x.code || '?') + '：' + String(x.reason).trim())
      .slice(0, 12);
  } catch (e) {
    console.error('  ' + ((sub && sub.id) || '?') + ' 语义校验跳过：' + String(e.message).slice(0, 120));
    return [];
  }
}

// ---------------------------------------------------------------- 第一段：qa_pairs
function qaSystem() {
  // 全部静态规则集中在 system：跨场景/子场景/重试逐字节一致，作为 prompt cache 的稳定前缀。
  // 任何随场景变化的值（角色 peer/customer、场景名等）都必须留在 user prompt，不能进这里。
  return [
    '你是资深英语口语教学内容设计师，服务对象是 CEFR A2 的中国英语学习者。你只输出 JSON，不输出任何解释。',
    '',
    '为一个真实口语场景中的一个环节，设计 2-5 段可直接用于教学的对话（qa_pair）。',
    '',
    '【角色与对话方向】',
    '- triggerSpeakerRole 的具体取值见任务输入，按任务给定的角色值原样填写，不要自行推断。',
    '- 学习者先开口：dialogueMode = "user_asks"，followUps 必须是对方的 2-3 种不同回应。',
    '- 对方先开口：dialogueMode = "user_responds"，followUps 必须是学习者的 2-3 种不同应答。',
    '- 这些对话中至少要有 1 段是「对方先开口」（user_responds），因为听力题要播放对方的话；其余按本环节真实走向安排。',
    '',
    '【硬性要求】',
    '1. 对话段数由你决定：2-5 段，每段覆盖该环节一个不同的交际功能或阶段（例如 开口求助 → 听懂指路并复述 → 道谢离开）。少于 2 段说明环节太单薄，多于 5 段说明在凑数。每段必须是不同动作，不能是同一动作换措辞，也不能两条都在「开口」。',
    '1b. user_responds 那段里，对方说的话必须顺着本环节的目标：对方在提供信息、主动帮忙或发起与环节一致的对话。不要在「学习者要问路」的环节里让对方反过来问学习者「你能告诉我去邮局怎么走吗」——那要求学习者给出他还没学会的回答。',
    '2. 角色绝不反转：triggerText 永远是先开口那个人说的；followUps 永远是另一方说的。',
    '3. 语言必须是 A2：triggerText 不超过 14 个英文单词；每条 followUps.text 不超过 18 个英文单词；每句最多一个从句。',
    '4. 禁止 B1+ 结构：' + BANLIST.join('、') + '。问路不要用 point me to，改用 Where is...? / How do I get to...? / Can you tell me the way to...?',
    '5. 每段 followUps 写 2-3 条，条数取决于真实走向：确实有 3 种本质不同的结果（例如 顺利解决 / 需要排队等待 / 不能办理并给替代方案）就写 3 条；只有 2 种就写 2 条。绝不为凑数造第三条——不能是语气或措辞差异，也不能是荒诞分支。',
    '6. 所有回应必须符合场景常识，禁止荒诞或不合逻辑的内容。例如在餐厅问药房，不能回答"建议拨打 911"；在便利店问商品，不能回答"我们只接受预约"。',
    '7. 台词要像真人说话：可用 Sure / Well / Let me see / Actually 等口语词，避免书面语和模板腔。',
    '8. triggerTextCn 与 text_cn 必须准确对应英文，不要过度意译。',
    '9. scenarioHintCn 用一句中文说明这段对话发生的情境；usageNote 用一句中文说明这段对话的教学价值与注意事项。',
    '10. 各段 triggerText 不能重复或近似重复。',
    '11. JSON 字符串内部不要出现未转义的英文双引号；中文里需要引号时用「」，例如 注意「Thank you」比「Thanks」更热情。',
    '',
    '【输出格式】只输出这个 JSON（triggerSpeakerRole 用任务输入给定的角色值填）：',
    '{"qaPairs":[{"dialogueMode":"user_asks","triggerSpeakerRole":"","triggerText":"","triggerTextCn":"","scenarioHintCn":"","followUps":[{"text":"","text_cn":"","situation":""},{"text":"","text_cn":"","situation":""}],"usageNote":""}]}',
    '',
    '【输出前自检】① 2-5 段且每段功能不同、mode 合理；② 至少 1 段 user_responds；③ 角色没反；④ 词数没超；⑤ 无 B1+；⑥ 每条 2-3 个不同真实结果、没有为凑数硬加的第三条；⑦ 没有荒诞回应；⑧ 中文翻译准确。',
  ].join('\n');
}

function qaUser(scene, sub) {
  const social = isSocialScene(scene);
  const peerRole = social ? 'peer' : 'customer';
  const otherRole = social ? 'peer' : 'staff';
  const lines = [];
  lines.push('【本任务的角色取值】学习者先开口（user_asks）的 triggerSpeakerRole = "' + peerRole + '"；对方先开口（user_responds）的 triggerSpeakerRole = "' + otherRole + '"。');
  lines.push('');
  lines.push('【场景】' + scene.name + '（分类：' + scene.category + '）');
  lines.push('【场景说明】' + scene.description);
  lines.push('【环节】' + sub.name);
  lines.push('【环节说明】' + sub.description);
  return lines.join('\n');
}

// ---------------------------------------------------------------- 第二段：逐句资源（vocabulary / alternatives / user_responds followUps）
function resourceSystem() {
  // 全部静态规则集中在 system（cache 稳定前缀）：动态的场景名/qa 内容/feedback 一律留 user。
  return [
    '你是英语口语教学内容设计师，服务对象是 CEFR A2 的中国英语学习者。只输出 JSON，不输出任何解释。',
    '',
    '为每条 qa 产出三样东西。**vocabulary 从本 qa 的对话台词里挑，不凭场景常识**——取材范围是双方的台词：',
    '   学习者会说的句子（triggerText / alternatives）+ 对方会说的句子（对方可能回答 / 对方反应 followUps）。对方说的词同样要学。',
    '',
    '1) vocabulary：2-3 个本条 qa 最值得掌握的词或短语。',
    '   - user_asks：word 必须出现在该 qa 的整段对话台词里——学习者主句 triggerText、你本轮写的 alternatives、或对方可能回答（followUps 原文）之一（允许时态/单复数变形，如台词 saying 可选 say、stations 可选 station）。',
    '   - user_responds：word 必须出现在你本轮为该 qa 写的 alternatives（学习者回应）、对方台词 triggerText、或你本轮写的对方反应 followUps 之一（允许词形变形）。',
    '     这是最容易失手的一条：写完 alternatives 与 followUps 后，逐个词条回到这几句里划词确认，划不到就换词。',
    '     不要选「这个场景里通常会说的词」，只选「这几句台词里确实有的词」；旧的学习者应答会被替换，不能作为取材来源。',
    '   - 词条必须是「一个词或固定搭配」，最多 4 个单词；禁止把半句话当词条（例如 Could you show me / for your help 不合格）。',
    '   - 同一条 qa 的几个词之间不得共享单词：不要从同一句里拆出 very much / help / for your help 这种碎片，各选不同的词或搭配。',
    '   - 优先名词、动词、固定搭配；不要选 the / please / I / only / actually 这类无教学价值的词或纯副词；同一条 qa 内不得重复。',
    '   - meaning 用中文、结合语境；level 只能是 basic / natural / polite（basic=不会这个词就说不出；natural=母语者常用更自然；polite=服务或陌生人场合的礼貌表达）。',
    '2) alternatives：1-2 条学习者可以替换主句的「完整句」，每条 {text, text_cn, level}。',
    '   - user_asks：学习者是先开口的人，triggerText 是学习者主句；alternatives 是同一交际意图下换一种说法的完整句（例如更直接/更礼貌/换句式），仍是学习者在提问。绝不能写成对方的回答（如 Sure / It is... / Go straight 这类），那换了说话人。',
    '   - user_responds：triggerText 是对方台词；alternatives 是学习者听到后可以回应的 1-2 条完整句。',
    '   - 必须是完整句：首字母大写、以 . ? ! 结尾、3-18 个英文单词；不得含 {slot} 花括号占位；不得含 B1+ 结构：' + BANLIST.join('、') + '。',
    '   - 换说法不换目的地：必须保留原句里的具体地点/实体（train station 里的 train、city museum 里的 city），只能改句式/礼貌程度/信息组织。把 train station 换成 bus station、city museum 换成 post office 属于换了场景，不合格。',
    '   - 禁止只把原句里的地名/名词换掉：例如原句是 "Where is the train station?"，不能写成 "Where is the bus station?"。必须真正换一种说法（改变句式、礼貌程度或信息组织），不能是同一骨架换词。',
    '   - 同一 qa 的 alternatives 之间也必须句式不同、语义不重复；text_cn 准确对应英文；level 只能 basic / natural / polite。',
    '   - 同一 qa 的 alternatives 必须是「同一交际意图的不同说法」，不能是互斥分支：例如 trigger 问「找商店还是吃饭」，两条 alternatives 一条说找餐厅、一条说买电话卡，就是两个互斥意图，不合格。要选定一个意图，给出它的两种说法。',
    '3) followUps（只有 user_responds 需要输出）：2-3 条对方听到学习者回答后的反应 {text, text_cn}。',
    '   - 这是「对方接下来会说什么」，不是学习者的回答；每条必须是本质不同的真实结果（例如顺利解决 / 需要等待或补充 / 不能办理并给替代方案），不能只是语气差异。',
    '   - 有 3 种真实走向就写 3 条，只有 2 种就写 2 条；不要为凑满 3 条造一个牵强的第三条。',
    '   - 每条 text 不超过 18 个英文单词，不含 B1+ 结构；text_cn 准确对应英文；不得与 alternatives 或彼此重复。',
    '   - user_asks 不要输出 followUps：对方可能的回答保留 qa 段原结果。',
    '',
    '【输出格式】只输出这个 JSON（resources 覆盖任务输入列出的每个 qaIndex；user_asks 项不要带 followUps 字段）：',
    '{"resources":[{"qaIndex":1,"vocabulary":[{"word":"","meaning":"","level":"basic"}],"alternatives":[{"text":"","text_cn":"","level":"basic"}]},{"qaIndex":2,"vocabulary":[{"word":"","meaning":"","level":"basic"}],"alternatives":[{"text":"","text_cn":"","level":"basic"}],"followUps":[{"text":"","text_cn":""},{"text":"","text_cn":""}]}]}',
    'JSON 字符串内部不要出现未转义的英文双引号；中文需要引号时用「」。',
  ].join('\n');
}

function resourceUser(scene, sub, qaPairs, onlyIndexes, feedback, locked) {
  const picks = onlyIndexes && onlyIndexes.length ? onlyIndexes : qaPairs.map((_, i) => i + 1);
  const block = picks.map((n) => {
    const q = qaPairs[n - 1];
    const ups = q.followUps.map((f, j) => '   ' + (j + 1) + '. ' + f.text + '  —— ' + f.text_cn).join('\n');
    const lock = locked && locked.get(n);
    if (lock && lock.length) {
      // 已定稿的 alternatives 直接作为既定文本给出：模型只能从这里划词，不能再改句子。
      const fixed = lock.map((a, j) => '   ' + (j + 1) + '. ' + a.text + '  —— ' + a.text_cn).join('\n');
      return 'Q' + n + '【已定稿：alternatives 不得改动】\n  ' + (q.dialogueMode === 'user_asks'
        ? '学习者主句（trigger）: ' + q.triggerText + '  —— ' + q.triggerTextCn
        : '对方台词（trigger，不是学习者台词）: ' + q.triggerText + '  —— ' + q.triggerTextCn)
        + '\n  学习者的说法（已定稿，**原样保留，一个字都不要改**）:\n' + fixed
        + '\n  本轮只需给出 vocabulary：从上面这几句里划词。';
    }
    if (q.dialogueMode === 'user_asks') {
      return 'Q' + n + '【user_asks：学习者先开口】\n  学习者主句（trigger）: ' + q.triggerText + '  —— ' + q.triggerTextCn + '\n  对方可能回答（保留，不要改写）:\n' + ups;
    }
    return 'Q' + n + '【user_responds：对方先开口】\n  对方台词（trigger，不是学习者台词）: ' + q.triggerText + '  —— ' + q.triggerTextCn + '\n  旧的学习者应答（只帮助你理解交际意图，不要照抄）:\n' + ups;
  }).join('\n\n');
  const lines = [];
  lines.push('下面是「' + scene.name + '」场景中「' + sub.name + '」环节的逐句资源任务。只为下列编号的 qa 产出资源：' + picks.map((n) => 'Q' + n).join('、') + '。');
  lines.push('');
  lines.push(block);
  if (feedback && feedback.length) {
    lines.push('');
    lines.push('【上一版未通过质检，只修正下列 qa】');
    lines.push(feedback.map((e) => '- ' + e).join('\n'));
    lines.push('');
    lines.push('【修正纪律】只改被点名的字段，不要整条重写：');
    lines.push('- 若报错是「词不在该 qa 对话台词中」，说明 alternatives 本身已通过、只是 vocabulary 选错了。');
    lines.push('  这时**原样保留上一版的 alternatives 文本**，只把 vocabulary 换成本 qa 对话（学习者台词或对方台词/反应）里确实有的词。');
    lines.push('  重新写一遍 alternatives 会让新词再次落空——上一轮就是这么失败的。');
    lines.push('- 若报错是「alternatives 仅换词/同骨架」或「换了目的地」，才需要改 alternatives，改完再重新划词。');
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------- 第三段：练习题
// 出题单位是「交际动作」而不是「题型配额」：
//   每个 qa 是学习者要完成的一个动作，先保证每个动作各出一道产出题；
//   qa 少于 4 段时，空位补一道与该动作配对的 LISTENING（先听懂，再回应）。
// 这样 4 道题就能覆盖本环节的全部动作，结果页也能指出「哪一句还说不出」。
function practiceBlueprint(qaPairs) {
  const n = qaPairs.length;
  // n<3 时凑不出「4 题 + 听力必须挂在 user_responds 产出题上」的骨架：此时不再返回
  // listeningCount=2 却只有 1 个候选 qa 的矛盾配置，而是明确判为不足（由 validatePractice 的 n<3 报错兜住）。
  if (n < 3) {
    return { n, productionCount: n, listeningCount: 0, minCo: n >= 2 ? 1 : n, minFo: n >= 2 ? 1 : 0, listeningCandidates: [], insufficient: true };
  }
  const productionCount = Math.min(n, 4);
  const listeningCount = Math.max(0, 4 - productionCount);
  const listeningCandidates = qaPairs
    .map((q, i) => ({ index: i + 1, q }))
    .filter((x) => x.q.dialogueMode === 'user_responds')
    .map((x) => x.index);
  return {
    n,
    productionCount,
    listeningCount,
    // 题型不是配额，而是由每个动作的学习目标决定：有值得练的词块/句式才出句型题，
    // 没有就出自由表达，不为凑 CO 数量硬挖空。只保留「至少各 1 道」的下限。
    minCo: productionCount >= 2 ? 1 : productionCount,
    minFo: productionCount >= 2 ? 1 : 0,
    listeningCandidates,
  };
}

function practiceSystem() {
  // 全部静态规则集中在 system（cache 稳定前缀）；动态场景/qa 内容留 user。
  // 写法原则：说清「为什么这样出题、好题长什么样」，而不是堆禁令；硬边界才用硬规则。
  return [
    '你是一位资深英语口语教研老师，为 CEFR A2 的中国学习者设计练习题。只输出 JSON，不输出任何解释。',
    '',
    '【你要做的事】',
    '每个学习环节有 3-4 段对话（qa），每段是学习者在真实场景里要完成的一个交际动作：user_asks 是学习者主动开口，user_responds 是回应对方。',
    '请为这个环节出 4 道题：每个动作各 1 道产出题（一题对应一个 qa，不共用），让学习者把每个动作都亲口说出来；空余名额用听力题补足，听力必须配在一个「对方先开口」的动作上——先听懂这句，再用自己的话回应它。',
    '题型不是配额，要服从这个动作的学习目标：qa 的词表或替代表达里有值得练的词块/句式，就出 CONTROLLED_OUTPUT；没有（这个动作靠事实、态度或整句组织完成），就出 FREE_OUTPUT，让学习者自己说——不要为了凑句型题硬挖一个边角词。',
    '题量就是 4 道，每个 qa 的归属【出题骨架】里已经算好：不要多出一道、不要少出一道，也不要给同一个动作出两道题。全部产出题里至少 1 道 CONTROLLED_OUTPUT、1 道 FREE_OUTPUT，其余按学习目标自选；骨架里没有 LISTENING 时就不要出听力。',
    '',
    '【每道题只考一件事，且不把答案提前给出去】',
    '- 题面只提供：中文情境（你是谁、在哪、要做什么）、学习者必须传达的事实、以及（句型题）一个可套用的句型骨架。',
    '- 要说的英文句子、参考说法、提示里的逐词口播，都不能出现在题面上；学习者要自己组织语言。',
    '- 中文情境要像真实发生的一幕，给足背景与事实，但不要把目标句的结构逐项列成清单，也不要替学习者想好措辞。',
    '- 对方先开口的题，题面本来就会显示/播放对方台词，所以中文情境不要重复对方台词的原文，也不要写「请听这句话」这类话术——直接把「你要怎么回应」讲清楚。',
    '',
    '【CONTROLLED_OUTPUT：给情境、事实和句型，练习「用给定句式把事说清楚」】',
    '- 只在这个动作确实有值得练的语言目标时使用。空位就是这道题的学习目标：从该 qa 的 vocabulary 或某条 alternatives 里挑一个学习者需要掌握的词块/句式（动词短语、固定搭配、语法骨架，如 check in / flight number / by the window / more slowly / table for），挖 1-2 个空得到句型；除了空位，其余与那条说法逐字一致，真值填回后还原成原句。',
    '- 如果这条 qa 的 alternatives 里找不到值得练的词块/句式，不要为了填空把一句话拆成没有教学价值的空位（把 from here / two 这类边角词挖出来），直接把这个动作出成 FREE_OUTPUT。地名、人名、号码、时间、纯数字这类没有语言点的实参永远写死在句子里，不挖空。',
    '- 空位要优先对准本 qa 的 vocabulary 或 alternatives 里真正值得练的词块：这道题练的就是这个词。找不到这样的学习目标，就说明这个动作不适合句型题，改出 FREE_OUTPUT，不要顺手挖别的词来凑一个空。',
    '- 占位符在 template 里必须写成英文花括号包住的名字，例如 "Does this {dish} have any {allergen} in it?"：用半角 { }，不要用方括号 [dish]、尖括号或下划线。占位名用小写英文，说明它填的是什么（destination / time / count / dish ...）；如果真值本身是「座位号」「登机口」这类信息类别，空位名就用 info_type 之类的角色名，别叫 seat_number 却填 seat number。',
    '- requiredSlots 列的是学习者要说到的全部信息点：既有被挖空的词块，也有写死在句型里的具体事实（如 destination=London、flight_code=CA839、count=three）。template 里只有被挖空的占位名进 slots，requiredSlots 是 slots 的超集；没被挖空的 requiredSlots 真值必须逐字出现在 template 里（数字/字母/大小写写法与真值一致），slotTruth 的键覆盖全部 requiredSlots。例如 template 是 "Here is my {document}. My {info_type} is CA839."，requiredSlots 可以是 ["document","info_type","flight_code"]，slotTruth 写 {"document":"passport","info_type":"flight number","flight_code":"CA839"}，slots 只有 document 与 info_type。',
    '- candidates 是学习者要做的「选项」，不是自动填好的答案：给 2-3 个同一个句法槽的同类候选。正确项是能把这句话变成该情境要完成的动作的词块；干扰项是同句法槽、但动作或意思对不上的词块（check in → check out / pick up；flight number → seat number / gate number；by the window → by the door / in the middle）。候选本身可以语法通顺，但只有正确项符合情境要做的动作；不要用同义词或可并存的说法凑数，也不要放荒谬到一眼排除的值。',
    '- 情境里的事实必须唯一确定：当「你要说清楚」只有一个数字、一个地点、一种偏好时，候选才可能有明确对错；如果情境同时出现两个同类事实（两个数字、两个地点），这道题就判不出对错，要么只保留一个事实，要么明确否定另一个。',
    '- 事实要「拿来就能说」：情境里直接把学习者要说的数字/时间/名目写清楚，不要让他先做换算或推理。对方台词里给了 28 公斤和 23 公斤，句型又要说超重的公斤数时，情境必须写明「超重 5 公斤」——否则这题实际考的是减法。凡是需要从对方台词或情境里推算的数字（差额、剩余数量、总时长），都要在情境里直接写出来。',
    '- 中文情境必须写清每个必答事实，专有名词与号码保留原文（伦敦、CA839、3 pm）：题面只显示「中文要点」标签，不再显示英文真值，学习者只能从情境里获得信息。情境里没写清楚的事实，学习者既说不出来也不该被判错。',
    '- 情境必须自洽：只写完成这个交际动作真正需要的背景，不要添加与事实矛盾的细节（例如目的地是伦敦，就不能写「你刚到伦敦希思罗机场，准备飞往伦敦」）。宁可短，也不要编出说不通的一幕。',
    '- 候选值必须和被挖空的实参同一维度、同一写法：数量对数量（two / three）、地点对地点（by the window / near the door）、菜品对菜品；不要混入不同维度的值（数字里掺一个地点），也不要写同义词（two / a couple）。',
    '- 干扰项必须在情境下明确说不通：如果情境里正在发生的事也能支持某个干扰项，它就不是干扰项。学习者说「没听懂」时 loudly 和 slowly 都成立，这种候选等于没有唯一答案——情境要么排除（「对方声音很清楚，只是用了没学过的词」），要么换掉这个干扰项。候选值也不能与槽位名循环（槽位叫 landmark_type，真值就不能是 landmarks）。',
    '- hint 只讲思路（要交代哪几件事、句子怎么组织），绝不能暗示哪个候选是对的——点名「选 two」「说靠窗」等于把题做完了；用中文释义去暗示那个词的意思也一样（「带上『在这家店里』的意思」就是在说 here）。',
    '- 槽位名要写清它填的是哪一类具体事实：destination / count / dish / main_dish / ingredient / allergen / drink / menu / language / doneness / time / document / flight_number / seat_area…；不要用 action_1 / request / manner / word_type / task 这类「动作 / 说法」名——它们不是学习者要传达的事实，界面上也翻译不出中文。',
    '- 真值是要传达的具体事实：一个地点、一个时间、一个数量、一道菜、一个证件、一种方式……不要用 kind / helpful 这种空泛评价词，也不要用整句或「确认一下」这类动作名。',
    '- 真值不能是「说法」本身：收尾语（that will be all / nothing else）、请求句（help me find it / say that again / can you repeat that）、礼貌套话都不是要传达的信息——它们是句式，不是事实。要考「点完了」就考具体点了什么，要考「听不懂」就考具体没听清的那部分信息。',
    '- hint 是一句中文的点拨：只提醒「要交代哪几件事、句子的语气或顺序」，不要念出整句英文，也不要逐项复述句型里的固定部分。',
    '- acceptedResponses 给 2-3 个真值正确、说法自然的 A2 句子：**每一条都要把全部真值说出来**（可以换说法，但不能少说一项）；每一条都要和题目的交际功能一致（问有没有车就问有没有车，不要写成问哪路车），且不要和题面显示的对方台词相同。',
    '',
    '【FREE_OUTPUT：不给句型，练习「自己把这件事说出来」】',
    '- 只有中文情境与事实，没有句型、没有提示、没有范例。',
    '- 它应该比句型题更开放：同一个交际动作，换一个角度或换一条新事实来验证学习者是否真的会迁移，而不是把某道句型题撤掉支架再考一遍。真值至少有一个不在本环节任何句型题的真值里。',
    '- FO 要落在这个子场景的核心交际目标上（看环节名与说明），优先选最能体现该目标的那条 qa，而不是顺手拿最后一条 qa 凑数。挑那条学习者台词里有具体事实（地点、时间、数量、物品、原因等）的 qa 来做 FO；如果某条 qa 的学习者台词全是请对方重复/放慢这类修复用语（say that again / speak more slowly），就把它留给句型题，别硬给 FO。',
    '- requiredSlots 给 1-3 个学习者回答里必须真正说出的内容。要选学习者在这个 qa 里学过的、自己说得出的事实（来自学习者台词或情境明确给出的事实），不要要求他主动说出只出现在对方回应里的生词；也不要把 first / next 这类顺序词单独当真值。',
    '- 事实要有分量：尽量让判定器能区分「真的会表达」和「碰巧说对」，避免只有一个过于简单、可随口猜到的词。真值必须是具体内容（名词、名词短语、数量、时间等），不能以 this / that / it / here 这类指代词开头（this dish、that will be all 都不行），也不能把槽位名原样填进真值（如 dish=this dish、cheese=cheese）。',
    '- 真值必须是「学习者自己要说出口的既有事实」：情境给了什么，就让他说什么。不要把他准备「问对方」的内容当事实（「问问那段路远不远」不是 distance=far），不要用 yes / ok 这类应答词，也不要把通用常识（baggage claim）当成可核验的具体信息。',
    '- 情境必须先给出真值的来源：学习者要说出的座位号、时间、金额，情境里得先出现；没给他的信息，他既说不出来也不该被判错。',
    '- acceptedResponses 给 2-3 个自然、符合真值、A2 学习者说得出的话，**每一条都要把全部真值说出来**（可以换说法，但不能少说一项）。',
    '- 口径一致：情境里要求学习者交代的每个信息点，都必须出现在 requiredSlots/slotTruth 里（情境要求「说今天不再点别的」，真值就要有这个信息；不要求的话，情境里也别写）；反过来，slotTruth 里的每个槽位都必须是每条 acceptedResponses 都实际传达的必答信息——不要放「可以提一下」的可选信息，也不要把考核点锁死成某个特定英文短语（例如要求说 repeat it 时，Can you repeat that? 也算对）。',
    '- 不要把固定收尾语（That will be all / That is everything）、礼貌套话（please / thank you / sorry / excuse me）、顺序词（first / next）或 this / that 这类指代词当作要传达的事实——它们是句式本身的一部分，不是学习者要交代的信息；也不要写 repeat_request / politeness_marker 这类「说法名」槽位。',
    '',
    '【LISTENING：听懂对方这句话】',
    '- 只用于补足 4 题，必须与同一 qa 的句型题配对。',
    '- 考对方这句话本身的意思：意图，或其中的关键细节（时间、地点、数量、条件）。',
    '- 4 个选项恰好 1 个正确。干扰项要像是「听岔了或理解偏了」会得出的结论：从这句话里某个词或某个细节的误听、否定、角色颠倒、数字/地点错位衍生出来，而不是凭空编一个原句完全没提到的无关情节，也不是对方下一轮会说的话，更不能是正确项的同义改写。',
    '- 四个选项句式一致、信息量和长度尽量接近（最长与最短相差不超过 6 个汉字），正确项不要写成明显最长的那一个。',
    '- explanation 用中文点出关键英文词为什么指向正确答案，一两句即可。',
    '',
    '【中英口径】',
    '- 情境里出现熟度、辣度、楼层、时间等说法时，中文必须与英文真值一致（五分熟 = medium，七分熟 = medium well）。',
    '- 英文要自然、口语化，符合 A2；避免 i was wondering / i would appreciate / if that is possible 这类偏书面或 B1+ 的表达。',
    '',
    '【targets 与字段】',
    '- 每道句型题 targets 含本 qa 的 A（scaffold 来源那条）与 V；每道自由表达题含至少 1 个 A 或 V；全部题目合计至少覆盖 2 条 alternatives 与 2 个词汇。',
    '- 不要输出 speakerText / speakerTextCn / audioUrl / dialogueMode；level 按你判断的难度给 basic / natural / polite 即可，脚本会按来源句式对齐。',
    '- 只输出 JSON；字符串里不要出现未转义的英文双引号，中文引号用「」。',
    '',
    '【输出格式】',
    '{"questions":[{"type":"LISTENING","qaId":"","level":"basic","targets":[],"content":{"intentOptions":[{"intentCn":"","isCorrect":true},{"intentCn":"","isCorrect":false},{"intentCn":"","isCorrect":false},{"intentCn":"","isCorrect":false}],"explanation":""}},{"type":"CONTROLLED_OUTPUT","qaId":"","level":"basic","targets":["Q1A1","Q1V1"],"content":{"situation":"","scaffold":{"template":"","slots":[{"name":"","candidates":[""]}]},"hint":"","intent":"","requiredSlots":[""],"slotTruth":{},"acceptedResponses":[""]}},{"type":"FREE_OUTPUT","qaId":"","level":"natural","targets":["Q1A1"],"content":{"situation":"","intent":"","requiredSlots":[""],"slotTruth":{},"acceptedResponses":[""]}}]}',
  ].join('\n');
}
function practiceUser(scene, sub, qaPairs) {
  const plan = practiceBlueprint(qaPairs);
  const qa = qaPairs.map((q, i) => {
    const n = i + 1;
    const alts = (q.alternatives || []).map((a, j) => '     A' + (j + 1) + ' [' + a.level + '] ' + a.text + ' / ' + a.text_cn).join('\n');
    const vocab = (q.vocabulary || []).map((v, j) => 'V' + (j + 1) + ' ' + v.word).join(', ');
    const ups = q.followUps.map((f) => f.text + ' / ' + f.text_cn).join(' | ');
    return '- Q' + n + ' qaId=' + q.id + '（' + (q.dialogueMode === 'user_asks' ? '学习者先开口：这句是学习者要主动说的话，不会展示给学习者' : '对方先开口：这句是对方台词，题面会播放') + '）\n  台词: ' + q.triggerText + '\n  学习者替代表达（alternatives，出题与 scaffold 的原料）:\n' + alts + '\n  核心词（属于本条 qa）: ' + vocab + '\n  ' + (q.dialogueMode === 'user_asks' ? '对方可能回答' : '对方听到回答后的反应') + ': ' + ups;
  }).join('\n');
  const lines = [];
  lines.push('【场景】' + scene.name);
  lines.push('【环节】' + sub.name + '：' + sub.description);
  lines.push('');
  lines.push('【本环节的 ' + qaPairs.length + ' 段对话与逐句资源】（题目必须用 qaId 关联其中之一）');
  lines.push(qa);
  lines.push('');
  lines.push('【本环节的出题骨架（已按 qa 数算好，照此执行）】');
  lines.push('- qa 数 N = ' + plan.n + '；产出题 ' + plan.productionCount + ' 道：其中至少 ' + plan.minCo + ' 道 CONTROLLED_OUTPUT、' + plan.minFo + ' 道 FREE_OUTPUT，其余按每个动作的学习目标自选；LISTENING ' + plan.listeningCount + ' 道。');
  lines.push('【做题提醒】CONTROLLED_OUTPUT 只用于「这个动作有值得练的词块/句式」的情况；scaffold 必须逐字来自上面列出的某条 alternative，空位挖的必须是这道题的学习目标，不要为了填空挖边角词。填回后必须与那条 alternative 逐字一致。targets 里的 A 编号必须指向 scaffold 来源的那条 alternative（模板来自 A2 就写 Q3A2，不能写 Q3A1）；V 编号必须指向本 qa 的词汇。');
  if (plan.n <= 4) lines.push('- ' + plan.productionCount + ' 道产出题必须分别挂在 Q1…Q' + plan.n + ' 上，一题一个 qa。');
  if (plan.listeningCount > 0) {
    lines.push('- LISTENING 必须挂在 ' + (plan.listeningCandidates.length === 1 ? 'Q' + plan.listeningCandidates[0] : (plan.listeningCandidates.map((i) => 'Q' + i).join(' / ') || '（无）') + ' 之一') + ' 上，并且该 qa 的产出题必须是 CONTROLLED_OUTPUT（同一句对方台词，先听懂，再用自己的话回应）。');
    lines.push('- 有听力时，那段 qa 上只有「句型题 + 听力题」两道，其余 qa 各一道产出题（其中至少一道是 FREE_OUTPUT）；不要把同一段 qa 变成两道产出题，否则会有 qa 一道题都没有。');
    lines.push('- FREE_OUTPUT 不能挂在听力题所在的那条 qa 上。');
  } else {
    lines.push('- 本环节不出 LISTENING；对方先开口的 qa，产出题的题面会播放对方台词。');
  }
  return lines.join('\n');
}
// ---------------------------------------------------------------- 校验
function validateQa(scene, sub, obj, requireSituation) {
  const errs = [];
  const list = Array.isArray(obj && obj.qaPairs) ? obj.qaPairs : [];
  if (list.length < QA_RANGE.min || list.length > QA_RANGE.max) errs.push('qaPairs 需 ' + QA_RANGE.min + '-' + QA_RANGE.max + ' 段，实际 ' + list.length);
  const modes = new Set();
  const triggers = new Set();
  for (let i = 0; i < list.length; i++) {
    const q = list[i] || {};
    const tag = 'Q' + (i + 1);
    if (!['user_asks', 'user_responds'].includes(q.dialogueMode)) errs.push(tag + ' dialogueMode 非法');
    else modes.add(q.dialogueMode);
    const social = isSocialScene(scene);
    const expectRole = q.dialogueMode === 'user_asks' ? (social ? 'peer' : 'customer') : (social ? 'peer' : 'staff');
    if (q.triggerSpeakerRole !== expectRole) errs.push(tag + ' triggerSpeakerRole 应为 ' + expectRole + '，实际 ' + q.triggerSpeakerRole);
    if (!String(q.triggerText || '').trim()) errs.push(tag + ' triggerText 为空');
    if (!String(q.triggerTextCn || '').trim()) errs.push(tag + ' triggerTextCn 为空');
    if (wc(q.triggerText) > WORD_LIMIT.trigger) errs.push(tag + ' triggerText 超过 ' + WORD_LIMIT.trigger + ' 词：' + q.triggerText);
    if (!String(q.scenarioHintCn || '').trim()) errs.push(tag + ' scenarioHintCn 为空');
    if (!String(q.usageNote || '').trim()) errs.push(tag + ' usageNote 为空');
    if (hasBan(q.triggerText)) errs.push(tag + ' triggerText 含 B1+ 结构：' + q.triggerText);
    const key = norm(q.triggerText);
    if (key && triggers.has(key)) errs.push(tag + ' triggerText 与其他段重复');
    triggers.add(key);
    const ups = Array.isArray(q.followUps) ? q.followUps : [];
    if (ups.length < QA_FOLLOWUP_RANGE.min || ups.length > QA_FOLLOWUP_RANGE.max) {
      errs.push(tag + ' followUps 需 ' + QA_FOLLOWUP_RANGE.min + '-' + QA_FOLLOWUP_RANGE.max + ' 条，实际 ' + ups.length);
    }
    const sit = new Set();
    for (let j = 0; j < ups.length; j++) {
      const f = ups[j] || {};
      const ftag = tag + '.followUps[' + (j + 1) + ']';
      if (!String(f.text || '').trim()) errs.push(ftag + ' text 为空');
      if (!String(f.text_cn || '').trim()) errs.push(ftag + ' text_cn 为空');
      if (wc(f.text) > WORD_LIMIT.followUp) errs.push(ftag + ' 超过 ' + WORD_LIMIT.followUp + ' 词：' + f.text);
      if (hasBan(f.text)) errs.push(ftag + ' 含 B1+ 结构：' + f.text);
      // situation 仅是生成阶段保证「3 条本质不同」的质量代理，物化时被剥掉不进产物；产物校验不要求它。
      if (requireSituation) {
        if (!String(f.situation || '').trim()) errs.push(ftag + ' situation 为空');
        const s = String(f.situation || '').trim();
        if (s) { if (sit.has(s)) errs.push(ftag + ' situation 与同段其他条重复'); sit.add(s); }
      }
    }
  }
  if (!list.some((q) => q && q.dialogueMode === 'user_responds')) errs.push('至少需要 1 段 user_responds（对方先开口），否则无法出听力题');
  return [...new Set(errs)];
}

// 校验单条 qa 的逐句资源。
// originalLearnerLines：user_responds 在生成阶段传入「旧 followUps（学习者原应答）」用于同句判重；
// 产物里旧应答已被替换成对方反应，无法也不应再反推，所以 validate-only 传 []，只比较 alternatives 彼此。
//
// 【校验边界：只做可判定的规则，不做语义判断】
// 这里刻意不再有「换说法同骨架」「回答口吻」「换了目的地」「互斥意图」这类启发式判定。
// 理由是实测出来的：地点表达、换说法方式都是开放集合，任何词表/相似度阈值都必然漏，
// 漏了就变成「模型写的是对的、校验说它错」，三轮重试全卡在误判上（真实案例：
// location="by the window" 被判不是地点、alternatives 与原句逐字相同被判「仅换词」）。
// 现在只保留能逐字判定的规则：条数/字数/level 枚举/花括号/完整句/逐字包含/重复/共享词。
function validateResourceItem(qa, res, originalLearnerLines) {
  const errs = [];
  const r = res || {};
  const mode = qa && qa.dialogueMode;
  const alts = Array.isArray(r.alternatives) ? r.alternatives : [];
  const vocab = Array.isArray(r.vocabulary) ? r.vocabulary : [];
  if (alts.length < QA_ALT_RANGE.min || alts.length > QA_ALT_RANGE.max) errs.push('alternatives 需 ' + QA_ALT_RANGE.min + '-' + QA_ALT_RANGE.max + ' 条，实际 ' + alts.length);
  const altTexts = [];
  for (let j = 0; j < alts.length; j++) {
    const a = alts[j] || {};
    const atag = 'alternatives[' + (j + 1) + ']';
    const text = String(a.text || '').trim();
    const cn = String(a.text_cn || '').trim();
    if (!text) errs.push(atag + ' text 为空');
    if (!cn) errs.push(atag + ' text_cn 为空');
    if (!LEVELS.includes(a.level)) errs.push(atag + ' 非法 level：' + a.level);
    if (templateSlots(text).length || /[{}]/.test(text)) errs.push(atag + ' 不得含花括号占位：' + text);
    if (text && !isCompleteSentence(text)) errs.push(atag + ' 不是完整句（需大写开头、.?! 结尾、至少 3 词）：' + text);
    if (wc(text) > WORD_LIMIT.alternative) errs.push(atag + ' 超过 ' + WORD_LIMIT.alternative + ' 词：' + text);
    if (hasBan(text)) errs.push(atag + ' 含 B1+ 结构：' + text);
    // 逐字重复才是错；「意思相近」是语义判断，交给模型自行把握。
    const dup = altTexts.find((o) => norm(o) === norm(text));
    if (text && dup) errs.push(atag + ' 与 alternatives 里已有说法逐字相同：' + text);
    if (text) altTexts.push(text);
  }
  if (vocab.length < QA_VOCAB_RANGE.min || vocab.length > QA_VOCAB_RANGE.max) errs.push('vocabulary 需 ' + QA_VOCAB_RANGE.min + '-' + QA_VOCAB_RANGE.max + ' 条，实际 ' + vocab.length);
  // 词必须出现在该 qa 的「对话台词」里（词形还原后）。取材范围是双方的台词：
  //   学习者：user_asks → triggerText + alternatives；user_responds → alternatives。
  //   对方：  user_asks → followUps（qa 段生成、资源阶段保留）；user_responds → triggerText + 本轮新写的 followUps。
  // 只查学习者台词会误杀对方说的词：cheese-free 出现在对方回答 "this is the cheese-free one"、
  // window seat 出现在对方台词 "It's a window seat near the front."——这些是学习者在对话里听到、同样需要学的词。
  // user_responds 生成阶段 qa.followUps 还是「旧的学习者应答」（会被替换），不能算台词；以本轮 res.followUps 为准。
  const upsForScope = mode === 'user_responds'
    ? (Array.isArray(r.followUps) ? r.followUps : [])
    : (Array.isArray(qa && qa.followUps) ? qa.followUps : []);
  const dialogueText = [
    String((qa && qa.triggerText) || ''),
    ...altTexts,
    ...upsForScope.map((f) => String((f && f.text) || '')),
  ].join(' ');
  const seen = new Set();
  for (let j = 0; j < vocab.length; j++) {
    const v = vocab[j] || {};
    const w = String(v.word || '').trim();
    const vtag = 'vocabulary[' + (j + 1) + ']';
    if (!w) { errs.push(vtag + ' word 为空'); continue; }
    const dupKey = w.toLowerCase();
    if (seen.has(dupKey)) errs.push('vocabulary 重复词：' + w);
    seen.add(dupKey);
    // 词必须是本 qa 对话台词里的原词（词形还原后连续出现）——这是可逐字判定的。
    // 不用「内容词有交集」这种近似判据：它会把 on your right / on the right side 判成同义通过，
    // 也会把合法搭配判成无关，两头都不准。
    if (!containsWordLoose(dialogueText, w)) errs.push('词未出现在该 qa 对话台词中（学习者或对方台词；词形还原后需连续匹配）：' + w);
    // 词汇粒度：必须是词或固定搭配，不能是句子片段，也不能彼此共享 token（同句碎片）。
    if (wc(w) > 4) errs.push(vtag + ' 词条过长（词或固定搭配，最多 4 词）：' + w);
    if (isSentenceFragment(w)) errs.push(vtag + ' 是句子片段而非词条（含情态动词+主语）：' + w);
    for (let k = 0; k < j; k++) {
      const prev = String((vocab[k] || {}).word || '').trim();
      if (prev && tokenOverlap(prev, w)) { errs.push(vtag + ' 与 vocabulary[' + (k + 1) + '] 共享词，属同句碎片，应各选不同的词/搭配：' + w); break; }
    }
    if (!String(v.meaning || '').trim()) errs.push('vocabulary 缺 meaning：' + w);
    if (!LEVELS.includes(v.level)) errs.push('vocabulary 非法 level：' + w);
  }
  if (mode === 'user_responds') {
    const ups = Array.isArray(r.followUps) ? r.followUps : [];
    if (ups.length < QA_FOLLOWUP_RANGE.min || ups.length > QA_FOLLOWUP_RANGE.max) {
      errs.push('user_responds 的 followUps（对方听到回答后的反应）需 ' + QA_FOLLOWUP_RANGE.min + '-' + QA_FOLLOWUP_RANGE.max + ' 条，实际 ' + ups.length);
    }
    const seenUp = new Set();
    for (let j = 0; j < ups.length; j++) {
      const f = ups[j] || {};
      const ftag = 'followUps[' + (j + 1) + ']';
      const text = String(f.text || '').trim();
      if (!text) errs.push(ftag + ' text 为空');
      if (!String(f.text_cn || '').trim()) errs.push(ftag + ' text_cn 为空');
      if (wc(text) > WORD_LIMIT.followUp) errs.push(ftag + ' 超过 ' + WORD_LIMIT.followUp + ' 词：' + text);
      if (hasBan(text)) errs.push(ftag + ' 含 B1+ 结构：' + text);
      const key = norm(text);
      if (key) {
        if (seenUp.has(key)) errs.push(ftag + ' 与同段其他 followUps 重复：' + text);
        seenUp.add(key);
      }
      // 与 alternatives 逐字相同才算重复；「近似」是语义判断，不做。
      if (text && altTexts.some((a) => norm(a) === key)) errs.push(ftag + ' 与 alternatives 逐字相同：' + text);
    }
  }
  return [...new Set(errs)];
}

// 产物内逐 qa 资源校验（validate-only 用）：绝不因 resources 为空跳过。
function validateStoredResources(rec) {
  const errs = [];
  const list = Array.isArray(rec && rec.qaPairs) ? rec.qaPairs : [];
  if (!list.length) return ['qaPairs 为空'];
  for (let i = 0; i < list.length; i++) {
    const q = list[i] || {};
    const tag = 'Q' + (i + 1);
    if (!Array.isArray(q.vocabulary) || !q.vocabulary.length) errs.push(tag + ' 缺 vocabulary（产物必须内联逐句资源）');
    if (!Array.isArray(q.alternatives) || !q.alternatives.length) errs.push(tag + ' 缺 alternatives（产物必须内联逐句资源）');
    const itemErrs = validateResourceItem(q, { vocabulary: q.vocabulary, alternatives: q.alternatives, followUps: q.followUps }, []);
    for (const e of itemErrs) errs.push(tag + '.' + e);
  }
  return [...new Set(errs)];
}

// opts.requireTargets：生成阶段（原始 LLM 输出）为 true，校验 targets 存在性/覆盖/scaffold 来源；
// 产物已物化剥离 targets，validate-only 传 false，只校验结构事实（scaffold 仍必须能由该 qa 的 alternative 抽出）。
// 具体事实类槽位名：不得是「说法 / 状态 / 动作」类标签（它们是出题术语，不是学员要传达的事实）。
const NON_FACT_SLOTS = new Set([
  'confirmation_phrase', 'focus', 'action', 'phrase', 'opener', 'apology', 'greeting', 'closing',
  'state', 'feeling', 'emotion', 'register', 'politeness', 'request_style',
  'intent', 'purpose', 'speech_act', 'response_type', 'situation', 'topic', 'comment',
  'slot', 'item', 'thing', 'something', 'object', 'detail', 'info', 'value', 'field',
  'request_type', 'rephrasing_method', 'clarification_request', 'clarification', 'method', 'strategy', 'category', 'type', 'goal', 'communication_goal',
  'repeat_request', 'politeness_marker', 'polite_word', 'politeness', 'filler', 'opener_word', 'closing_phrase', 'sequence', 'sequence_word', 'next_step', 'step_word',
  'speed_request', 'seat_number_request', 'no_additional_order', 'order_complete', 'query_focus', 'request_type', 'confirmation_action', 'next_action', 'seat_number_request',
]);
const SLOT_NAME_RE = /^[a-z][a-z0-9_]*$/;
// 事实类槽位：真值即使小写、不是数字（train station / city museum），也不能挖成空位。
// 语言形式类槽位（check_in / ask_way / from_phrase / off_verb）才允许挖空。
const FACT_SLOT_NAMES = new Set([
  'destination', 'place', 'count', 'dish', 'main_dish', 'ingredient', 'allergen', 'drink', 'menu',
  'language', 'doneness', 'time', 'document', 'flight_code', 'flight_number', 'info_type',
  'station', 'line_name', 'transit_line', 'departure_time', 'layover', 'address', 'price', 'date',
  'day', 'name', 'city', 'location', 'seat_code', 'gate', 'fee_name', 'fee_type', 'extra_weight',
  'progress', 'landmark_type', 'turn', 'direction', 'side', 'distance', 'distance_unit', 'reason',
]);

/**
 * 「没有语言点的实参」：数字、时长、金额、时刻、编号、专有名词。
 *
 * 句型题的空位要考语言形式（check in / flight number / by the window），不是让学习者
 * 把题面里的 London、CA839、two 挪进空位。这类值该写死在句子里，当作必须说到的事实，
 * 而不是挖成空位。这里做机械可判的那一部分；语义层再兜底。
 */
function isRawFactValue(value) {
  const v = String(value == null ? '' : value).trim();
  if (!v) return true;
  if (/^(?:\d+(?:[.,]\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)(?:[\s-]+\w+){0,3}$/i.test(v)) return true;
  if (/^[A-Z]{1,4}\s?-?\s?\d{1,5}$/.test(v)) return true;
  if (/^\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?$/i.test(v)) return true;
  if (/^\d+(?::\d{2})?(\s*[-–]\s*\d+(?::\d{2})?)?$/.test(v)) return true;
  if (/^\d+(?:st|nd|rd|th)\b/i.test(v)) return true;
  if (/^[£$€¥]\s?\d/.test(v)) return true;
  if (/^[A-Z][a-z'’-]*(?:\s+[A-Z][a-z'’-]*)*$/.test(v)) return true;
  if (/^[A-Z0-9][A-Z0-9\s-]{1,}$/.test(v)) return true;
  return false;
}

function isLanguageChunk(value) {
  const v = String(value == null ? '' : value).trim();
  return !!v && !isRawFactValue(v) && /[A-Za-z]/.test(v);
}

/**
 * 把模型给的句型题收敛到「来源 alternative 只挖语言形式」这一条硬事实上。
 *
 * 背景：模型偶尔会把 London / CA839 / 3 pm 挖成空位，或者自己改写句子导致填回后
 * 不是任何一条 alternative。这些错误机械可修，不该靠人工改数据：
 *   1. 从 targets 找回来源 alternative，以它为唯一模板真源；
 *   2. 被挖空的实参（isRawFactValue）还原成字面量，不再作为空位；
 *   3. 剩下的语言形式按真值在 alternative 里的位置重新挖空，保证填回逐字一致。
 * 修不动的（例如空位真值根本不在 alternative 里）保持原样，交给 validatePractice 报错重试。
 */
function canonicalizePractice(obj, qaPairs) {
  const qaById = new Map(qaPairs.map((q) => [q.id, q]));
  for (const r of (obj && obj.questions) || []) {
    if (!r || r.type !== 'CONTROLLED_OUTPUT') continue;
    const c = r.content;
    if (!c || !c.scaffold || !c.slotTruth) continue;
    const qa = qaById.get(r.qaId);
    if (!qa) continue;
    let alt = null;
    for (const code of (Array.isArray(r.targets) ? r.targets.map(String) : [])) {
      const t = parseTargetCode(code);
      if (!t || t.kind !== 'A') continue;
      const owner = qaPairs[t.qaIndex - 1];
      if (owner && owner.id === r.qaId && owner.alternatives[t.n - 1]) {
        alt = String(owner.alternatives[t.n - 1].text || '').trim();
        break;
      }
    }
    if (!alt) continue;
    const truth = c.slotTruth;
    const languageSlots = [];
    const usedNames = new Set();
    for (const sl of c.scaffold.slots || []) {
      if (!sl || !sl.name) continue;
      const v = truth[sl.name];
      if (!v) continue;
      // 实参空位：还原成字面量，保留在 requiredSlots/slotTruth 里当作必答事实。
      // 小写地点/馆名（train station / city museum）靠槽位名识别，不能只靠 isRawFactValue。
      if (isRawFactValue(v) || FACT_SLOT_NAMES.has(sl.name)) continue;
      // 「action / request / task」这类出题术语名界面翻不出中文，改成语义中性的语言形式名。
      let name = sl.name;
      if (NON_FACT_SLOTS.has(name)) {
        name = 'language_form';
        let n = 2;
        while (usedNames.has(name) || name in truth) name = 'language_form_' + n++;
      }
      usedNames.add(name);
      languageSlots.push({ name, candidates: sl.candidates, value: String(v).trim() });
    }
    if (!languageSlots.length) continue;
    let rebuilt = alt;
    const kept = [];
    for (const sl of languageSlots) {
      const idx = rebuilt.indexOf(sl.value);
      if (idx < 0) continue;
      rebuilt = rebuilt.slice(0, idx) + '{' + sl.name + '}' + rebuilt.slice(idx + sl.value.length);
      kept.push(sl);
    }
    if (!kept.length) continue;
    for (const sl of kept) truth[sl.name] = sl.value;
    c.scaffold.template = rebuilt;
    c.scaffold.slots = kept.map((sl) => ({ name: sl.name, candidates: sl.candidates }));
    // requiredSlots 只保留能在句子里兑现的：语言空位 + 写死在模板里的实参。
    const req = kept.map((sl) => sl.name);
    for (const name of (Array.isArray(c.requiredSlots) ? c.requiredSlots : [])) {
      if (!(name in truth) || req.includes(name)) continue;
      if (rebuilt.includes(String(truth[name]).trim())) req.push(name);
    }
    c.requiredSlots = req;
    c.slotTruth = Object.fromEntries(req.map((name) => [name, truth[name]]));
    c.acceptedResponses = [alt].concat(Array.isArray(c.acceptedResponses) ? c.acceptedResponses.map(String) : [])
      .filter((v, i, arr) => v && arr.indexOf(v) === i);
  }
  return obj;
}

function validatePractice(obj, qaPairs, opts) {
  const requireTargets = !opts || opts.requireTargets !== false;
  const errs = [];
  const list = Array.isArray(obj && obj.questions) ? obj.questions : [];
  const qaById = new Map(qaPairs.map((q) => [q.id, q]));
  const qaIndexById = new Map(qaPairs.map((q, i) => [q.id, i + 1]));
  const plan = practiceBlueprint(qaPairs);
  // targets 用 Q<qaIndex>A<n> / Q<qaIndex>V<n> 复合编号指向该 qa 的 alternatives / vocabulary 下标；
  // 不让 LLM 回显长句子（回显易幻觉），物化时剥掉。
  const resolveTarget = (code) => {
    const t = parseTargetCode(code);
    if (!t || t.n < 1) return null;
    const qa = qaPairs[t.qaIndex - 1];
    if (!qa) return null;
    const arr = t.kind === 'A' ? (qa.alternatives || []) : (qa.vocabulary || []);
    if (t.n > arr.length) return null;
    return { qaIndex: t.qaIndex, qaId: qa.id, kind: t.kind, n: t.n, value: t.kind === 'A' ? arr[t.n - 1].text : arr[t.n - 1].word };
  };
  if (qaPairs.length < 3) errs.push('本环节 qa 少于 3 段（' + qaPairs.length + '），无法按交际动作出 4 道题');
  if (list.length !== 4) errs.push('题目必须恰好 4 道，实际 ' + list.length);
  const counts = { LISTENING: 0, CONTROLLED_OUTPUT: 0, FREE_OUTPUT: 0 };
  const coveredA = new Set();
  const coveredV = new Set();
  const productionQaIds = new Set();
  const listeningQaIds = new Set();
  const coTruthValues = new Set();
  const foFacts = [];
  for (let i = 0; i < list.length; i++) {
    const r = list[i] || {};
    const tag = '题目' + (i + 1);
    if (!TYPES.includes(r.type)) { errs.push(tag + ' 非法题型：' + r.type); continue; }
    counts[r.type]++;
    if (!LEVELS.includes(r.level)) errs.push(tag + ' 非法 level：' + r.level);
    const qa = qaById.get(r.qaId);
    if (!qa) { errs.push(tag + ' qaId 不在本环节：' + r.qaId); continue; }
    const qaIndex = qaIndexById.get(r.qaId);
    const c = r.content || {};
    // 只有「对方先开口」的 qa，题面才会出现对方台词；user_asks 的 triggerText 是学习者自己的话。
    const showsCounterpartLine = qa.dialogueMode === 'user_responds';
    const displayed = showsCounterpartLine ? String(qa.triggerText || '') : '';
    if (r.type === 'LISTENING') {
      if (listeningQaIds.has(r.qaId)) errs.push(tag + ' 同一 qa 只能有一道听力题');
      listeningQaIds.add(r.qaId);
      if (qa.dialogueMode !== 'user_responds') errs.push(tag + ' 听力题必须用对方先开口（user_responds）的 qaId，当前是 ' + qa.dialogueMode);
      const optsList = Array.isArray(c.intentOptions) ? c.intentOptions : [];
      if (optsList.length !== 4) errs.push(tag + ' 选项需 4 个，实际 ' + optsList.length);
      if (optsList.filter((o) => o && o.isCorrect).length !== 1) errs.push(tag + ' 正确选项需恰好 1 个');
      const texts = optsList.map((o) => String((o && o.intentCn) || '').trim());
      if (texts.some((t) => !t)) errs.push(tag + ' 选项文案为空');
      if (new Set(texts).size !== texts.length) errs.push(tag + ' 选项文案重复');
      if (!String(c.explanation || '').trim()) errs.push(tag + ' 缺 explanation');
      if (texts.every(Boolean)) {
        const lens = texts.map((t) => [...t].length);
        const maxLen = Math.max(...lens);
        const minLen = Math.min(...lens);
        if (maxLen - minLen > 8) errs.push(tag + ' 选项长度相差过大（' + minLen + '–' + maxLen + ' 字，应 ≤6 字左右）');
        const correctIdx = optsList.findIndex((o) => o && o.isCorrect);
        const second = lens.slice().sort((x, y) => y - x)[1] ?? 0;
        if (correctIdx >= 0 && lens[correctIdx] === maxLen && lens.filter((l) => l === maxLen).length === 1 && maxLen - second >= 7) errs.push(tag + ' 正确选项明显最长（比最长干扰项多 ' + (maxLen - second) + ' 字），会形成应试线索');
      }
      continue;
    }
    productionQaIds.add(r.qaId);
    if (!String(c.situation || '').trim()) errs.push(tag + ' 缺 situation');
    if (!String(c.intent || '').trim()) errs.push(tag + ' 缺 intent');
    else if (!/[\u4e00-\u9fa5]/.test(String(c.intent))) errs.push(tag + ' intent 需用中文写学习者的交际目的');
    const required = Array.isArray(c.requiredSlots) ? c.requiredSlots : [];
    const truth = c.slotTruth || {};
    if (!required.length) errs.push(tag + ' requiredSlots 为空');
    if (r.type === 'FREE_OUTPUT' && required.length > 3) errs.push(tag + ' FREE_OUTPUT requiredSlots 需 1-3 个，实际 ' + required.length);
    if (required.some((s) => !(s in truth))) errs.push(tag + ' requiredSlots 未覆盖于 slotTruth');
    for (const s of required) {
      const tv = String(truth[s] == null ? '' : truth[s]).trim();
      if (!tv) { errs.push(tag + ' slotTruth 缺真值：' + s); continue; }
      if (!SLOT_NAME_RE.test(s)) errs.push(tag + ' 槽位名需为小写英文/下划线：' + s);
      if (NON_FACT_SLOTS.has(s)) errs.push(tag + ' 槽位名是说法/状态标签，不是具体事实：' + s + '（换成这个词实际填的事实类别名，如 destination / count / dish / landmark / time / reason）');
      // 槽位名与真值语义对齐（机械可判的一类）：seat_number 不能填 seat number 这类信息类别。
      if (/_(?:number|no|id)$/.test(s) && /^(?:seat|gate|flight|room|train|bus|flight)\s+(?:number|no\.?|id)$/i.test(tv)) errs.push(tag + ' 槽位名与真值语义不一致：' + s + '=' + tv + '（应改槽位名为 info_type 或填入具体编号）');
      if (s === 'charge_type' && /^(charge|fee|cost)$/i.test(tv)) errs.push(tag + ' charge_type 的近义候选（charge/fee/cost）没有区分度：' + tv);
      if (wc(tv) > 4) errs.push(tag + ' 槽位真值不是具体事实（过长）：' + s + '=' + tv);
    }
    const accepted = Array.isArray(c.acceptedResponses) ? c.acceptedResponses.map(String).filter(Boolean) : [];
    if (accepted.length < 2) errs.push(tag + ' acceptedResponses 至少 2 条');
    for (const a of accepted) {
      if (wc(a) > WORD_LIMIT.response) errs.push(tag + ' acceptedResponse 超过 ' + WORD_LIMIT.response + ' 词：' + a);
      if (hasBan(a)) errs.push(tag + ' acceptedResponse 含 B1+ 结构：' + a);
    }
    // 每条正例都必须把全部真值说出来：acceptedResponses 既是 judge 的正例，也是学习者答错后
    // 看到的「可以这么说」。只要有一条漏掉某个必答槽位，就说明要么真值不是必答项、要么这条
    // 正例并不合格——两者都会让判定口径漂移（实测 FO 的 repeat 题因此被判错）。换说法可以，
    // 少说一项不行。
    for (const s of required) {
      const tv = String(truth[s] || '');
      accepted.forEach((a, ai) => {
        if (!conveysInfo(a, tv)) errs.push(tag + ' acceptedResponses 第 ' + (ai + 1) + ' 条没有说出真值 ' + s + '=' + tv + '（每条参考说法都必须把全部必答真值说出来；统一口径：改这条说法，或删掉这个非必答的槽位）');
      });
    }
    // 对方先开口时，回应里复述对方刚说的信息是真实的交际行为（如确认路线），所以真值可以来自题面台词；
    // 只拦「整句参考说法就是题面那句」的退化情况。
    if (displayed) {
      for (const a of accepted) {
        if (norm(a) && norm(a) === norm(displayed)) errs.push(tag + ' 参考说法与题面显示的对方台词相同：' + a);
      }
    }
    // targets：复合编号必须存在（qaIndex / n 不越界）。产物已剥离，不参与 validate-only。
    const codes = Array.isArray(r.targets) ? r.targets.map(String) : [];
    const resolved = [];
    if (!requireTargets) {
      if (codes.length) errs.push(tag + ' 产物不应保留 targets（物化时应剥离）');
    } else {
      if (!codes.length) errs.push(tag + ' ' + r.type + ' 缺 targets');
      for (const code of codes) {
        const hit = resolveTarget(code);
        if (!hit) { errs.push(tag + ' targets 编号无效：' + code); continue; }
        resolved.push(hit);
        const key = 'Q' + hit.qaIndex + hit.kind + hit.n;
        if (hit.kind === 'A') coveredA.add(key); else coveredV.add(key);
      }
    }
    if (r.type === 'CONTROLLED_OUTPUT') {
      const sc = c.scaffold || {};
      const names = [...new Set(templateSlots(sc.template))];
      if (!names.length) errs.push(tag + ' scaffold.template 缺占位');
      const declared = [...new Set((sc.slots || []).map((s) => s && s.name))];
      if (names.sort().join(',') !== declared.sort().join(',')) errs.push(tag + ' scaffold 占位与 slots 不一致');
      if (names.length && !names.every((n) => required.includes(n))) errs.push(tag + ' scaffold 占位名必须都在 requiredSlots 里（requiredSlots 可以更大：写死在句型里的事实也算必答信息）');
      for (const s of required) {
        if (names.includes(s)) continue;
        const tv = String(truth[s] == null ? '' : truth[s]).trim();
        if (!tv) continue;
        if (!norm(sc.template).includes(norm(tv))) errs.push(tag + ' 没被挖空的事实没有逐字写进句型：' + s + '=' + tv + '（template 里必须保留它，学习者才能从题面读到）');
      }
      // 空位要考语言形式，不能全是抄事实：至少一个空位是词块/搭配/语法骨架。
      for (const s of names) {
        const tv = String(truth[s] == null ? '' : truth[s]).trim();
        if (isRawFactValue(tv)) errs.push(tag + ' 空位挖了没有语言点的实参：' + s + '=' + tv + '（把它写死在句型里，空位改挖 check in / flight number 这类词块）');
      }
      if (names.length && !names.some((s) => isLanguageChunk(truth[s]))) errs.push(tag + ' 这道句型题没有可练的语言形式：如果这个动作没有值得挖的词块/句式，改出 FREE_OUTPUT，不要硬挖纯数字/号码/专名');
      if (!String(c.hint || '').trim()) errs.push(tag + ' 缺 hint');
      for (const s of sc.slots || []) {
        if (!Array.isArray(s.candidates) || s.candidates.length < 2) errs.push(tag + ' slot 候选值少于 2 个：' + (s && s.name));
        else if (s.candidates.length > 3) errs.push(tag + ' slot 候选值多于 3 个：' + (s && s.name) + '（实测 ' + s.candidates.length + ' 个）');
        const tv = truth[s && s.name];
        if (tv !== undefined && !s.candidates.map(String).includes(String(tv))) errs.push(tag + ' 候选值未包含真值：' + (s && s.name));
        // 候选词是「选项」：重复值、同值异写（two / 2）都等于只有一个选项，选了也不算做选择。
        const cands = (s.candidates || []).map((v) => String(v).trim());
        const candKeys = cands.map(norm);
        if (new Set(candKeys).size !== candKeys.length) errs.push(tag + ' 候选值有重复：' + (s && s.name) + '（' + cands.join(' / ') + '）');
        const candNums = cands.map(numValue);
        const truthNum = numValue(tv);
        if (truthNum !== null && candNums.every((n) => n !== null)) {
          if (new Set(candNums).size !== candNums.length) errs.push(tag + ' 候选值数值重复（two / 2 算同一个值）：' + (s && s.name));
          if (candNums.filter((n) => n === truthNum).length !== 1) errs.push(tag + ' 候选里与真值数值相同的选项需恰好 1 个：' + (s && s.name));
        }
        // 提示点名候选 = 替学习者做完了选择（「选 two」「说靠窗」）。
        for (const c of cands) {
          if (c && containsWord(c.hint, c)) errs.push(tag + ' hint 直接点出了候选值，等于替学习者做选择：' + c);
        }
      }
      // scaffold 必须由该 qa 的某条 alternative 抽出 slot 得到——精确还原判定。
      let bestIdx = -1;
      let exactIdx = -1;
      const filled = fillTemplate(sc.template, truth);
      const filledNorm = norm(filled);
      (qa.alternatives || []).forEach((a, ai) => {
        if (exactIdx < 0 && a.text && norm(a.text) === filledNorm) exactIdx = ai;
      });
      if (exactIdx >= 0) {
        bestIdx = exactIdx;
      } else {
        errs.push(tag + ' scaffold 不是由该 qa 的 alternative 抽出：slotTruth 填回后为「' + filled + '」，与该 qa 各条 alternative 都不逐字一致。除占位外应与来源 alternative 完全一致；可选来源：' + (qa.alternatives || []).map((a, ai) => 'A' + (ai + 1) + ' ' + a.text).join(' / '));
      }
      // 题面不得直接给出答案句（situation / hint 里不能出现填回后的整句）。
      if (filledNorm && (norm(c.situation).includes(filledNorm) || norm(c.hint).includes(filledNorm))) errs.push(tag + ' situation/hint 直接给出了英文答案句：' + filled);
      if (displayed && norm(filled) === norm(displayed)) errs.push(tag + ' 答案句与题面显示的对方台词相同：' + filled);
      for (const s of required) coTruthValues.add(norm(truth[s]));
      if (requireTargets) {
        const ownA = resolved.filter((h) => h.qaIndex === qaIndex && h.kind === 'A');
        if (!ownA.length) errs.push(tag + ' CONTROLLED_OUTPUT 的 targets 至少含 1 个本 qa 的 A 编号（Q' + qaIndex + 'A<n>）');
        else if (bestIdx >= 0 && !ownA.some((h) => h.n === bestIdx + 1)) errs.push(tag + ' targets 未指向 scaffold 来源的 alternative：应为 Q' + qaIndex + 'A' + (bestIdx + 1));
        if (!resolved.some((h) => h.qaIndex === qaIndex && h.kind === 'V')) errs.push(tag + ' CONTROLLED_OUTPUT 的 targets 至少含 1 个本 qa 的 V 编号（Q' + qaIndex + 'V<n>）');
      }
    } else {
      // FREE_OUTPUT
      if (requireTargets && !resolved.some((h) => h.kind === 'A' || h.kind === 'V')) errs.push(tag + ' FREE_OUTPUT 的 targets 至少含 1 个 A 或 V 编号');
      if (norm(c.situation) && accepted.some((a) => norm(a) && norm(c.situation).includes(norm(a)))) errs.push(tag + ' situation 直接给出了英文参考说法，自由表达被提前剧透');
      // FO 真值必须是学习者说得出的事实：不能只出现在对方 followUps 里（学习者没学过怎么说），也不能是 first/next 这类顺序词。
      for (const s of required) {
        const tv = String(truth[s] || '').trim();
        if (!tv) continue;
        if (/^(first|next|then|second|last|finally|one more|again)$/i.test(tv)) errs.push(tag + ' 顺序词不是具体事实：' + s + '=' + tv);
        // 学习者台词按整个子场景算：同环节别的 qa 学过的词（如 window seat）也算学过。
        const learnerLines = qaPairs.flatMap((q) => [q.triggerText, ...(q.alternatives || []).map((a) => a.text)]);
        const inLearner = learnerLines.some((l) => containsWord(l, tv) || containsWordLoose(l, tv));
        const inFollowUps = (qa.followUps || []).some((u) => containsWord(u.text, tv) || containsWordLoose(u.text, tv));
        // 只拦「只出现在对方 followUps 里、且不是 A2 基础词」的真值（如 shuttle train / recheck / layover）：
        // rice、left 这类基础词虽只在 followUps 出现，但学习者会说，情境也常已给出，不应误杀。
        const tvTokens = norm(tv).split(' ').filter(Boolean);
        const hardWord = tvTokens.length >= 2 || tvTokens.some((w) => w.length >= 7);
        if (hardWord && !inLearner && inFollowUps) errs.push(tag + ' FO 真值只出现在对方 followUps 里，学习者没学过怎么说：' + s + '=' + tv);
        // 真值不能是指代词，也不能把槽位名原样当真值（dish=this dish、cheese=cheese）。
        // 「one」既是指代词也是数量词：count=one 是合法事实（a table for one），不能按指代词拦。
        if (numValue(tv) === null && /^(this|that|these|those|it|them|here|there|one|ones)\b/i.test(tv)) errs.push(tag + ' FO 真值以指代词开头，判定器无法核验：' + s + '=' + tv);
        if (norm(tv) && norm(tv) === norm(s)) errs.push(tag + ' FO 真值与槽位名相同，等于没考：' + s + '=' + tv);
        if (/^(sorry|please|thank you|thanks|excuse me|hello|hi|pardon|first|next|then)$/i.test(tv)) errs.push(tag + ' 礼貌语/顺序词不是要传达的事实：' + s + '=' + tv);
      }
      foFacts.push({ tag, values: required.map((s) => norm(truth[s])) });
    }
  }
  // 题型不是固定配额：每个动作各自选题型，只保留下限（至少 1 CO + 1 FO），
  // 避免为了凑 CO 数量把没有语言目标的动作硬塞进句型。
  if (counts.LISTENING !== plan.listeningCount) errs.push('LISTENING 需 ' + plan.listeningCount + ' 道，实际 ' + counts.LISTENING);
  if (counts.CONTROLLED_OUTPUT + counts.FREE_OUTPUT !== plan.productionCount) {
    errs.push('产出题需 ' + plan.productionCount + ' 道（CONTROLLED_OUTPUT + FREE_OUTPUT），实际 ' + (counts.CONTROLLED_OUTPUT + counts.FREE_OUTPUT));
  }
  if (counts.CONTROLLED_OUTPUT < plan.minCo) errs.push('CONTROLLED_OUTPUT 至少 ' + plan.minCo + ' 道，实际 ' + counts.CONTROLLED_OUTPUT);
  if (counts.FREE_OUTPUT < plan.minFo) errs.push('FREE_OUTPUT 至少 ' + plan.minFo + ' 道，实际 ' + counts.FREE_OUTPUT);
  // 每个交际动作一道产出题：qa 数 ≤ 4 时全部 qa 都必须有产出题；产出题不得共用 qa。
  if (qaPairs.length <= 4) {
    for (const q of qaPairs) if (!productionQaIds.has(q.id)) errs.push('交际动作 ' + q.id + ' 没有对应的产出题（每个 qa 各需 1 道产出题）');
  }
  if (productionQaIds.size !== plan.productionCount) errs.push('产出题需分别挂在 ' + plan.productionCount + ' 个不同的 qa 上，实际覆盖 ' + productionQaIds.size + ' 个');
  // 听力必须与同一 qa 的句型题配对（先听懂，再用自己的话回应）。
  for (const r of list) {
    if (r && r.type === 'LISTENING') {
      const paired = list.some((x) => x && x.type === 'CONTROLLED_OUTPUT' && x.qaId === r.qaId);
      if (!paired) errs.push('LISTENING（' + r.qaId + '）必须与同一 qa 的 CONTROLLED_OUTPUT 配对');
    }
  }
  // FREE 必须换事实：至少一个真值不在任何 CO 的真值里出现，否则只是把同一句话再说一遍。
  for (const fo of foFacts) {
    if (fo.values.length && !fo.values.some((v) => v && !coTruthValues.has(v))) errs.push(fo.tag + ' FREE_OUTPUT 的事实与 CONTROLLED_OUTPUT 完全相同，需换新事实（验证迁移）');
  }
  // 覆盖矩阵：全部题目合计至少覆盖 2 条不同的 alternatives 与 2 个不同的词汇。
  const totalA = qaPairs.reduce((n, q) => n + ((q.alternatives || []).length), 0);
  const totalV = qaPairs.reduce((n, q) => n + ((q.vocabulary || []).length), 0);
  const needA = Math.min(2, totalA);
  const needV = Math.min(2, totalV);
  if (requireTargets) {
    if (coveredA.size < needA) errs.push('alternatives 至少 ' + needA + ' 条需被题目 targets 覆盖，实际 ' + coveredA.size);
    if (coveredV.size < needV) errs.push('词汇至少 ' + needV + ' 个需被题目 targets 覆盖，实际 ' + coveredV.size);
  }
  return [...new Set(errs)];
}
// ---------------------------------------------------------------- 物化
function materializeQa(sub, raw) {
  return raw.qaPairs.map((q, i) => ({
    id: sub.id + '_qa_' + (i + 1),
    subSceneId: sub.id,
    dialogueMode: q.dialogueMode,
    triggerText: String(q.triggerText).trim(),
    triggerTextCn: String(q.triggerTextCn).trim(),
    triggerSpeakerRole: isSocialScene({ id: sub.id }) ? 'peer' : (q.dialogueMode === 'user_asks' ? 'customer' : 'staff'),
    scenarioHint: null,
    scenarioHintCn: String(q.scenarioHintCn).trim(),
    // vocabulary / alternatives 由 applyResources 写入；user_asks 的 followUps 保留 qa 段原结果。
    // followUps 形状对齐数据库：{text, text_cn, audio_url}；audio_url 为音频生成步骤的占位。
    followUps: q.followUps.map((f) => ({ text: String(f.text).trim(), text_cn: String(f.text_cn).trim(), audio_url: null })),
    usageNote: String(q.usageNote).trim(),
    audioUrl: null,
    order: i + 1,
  }));
}

// 把逐句资源写入 qa：vocabulary / alternatives 每条 qa 都有；
// user_responds 用资源段新生成的 followUps（对方听到回答后的反应）替换旧 followUps，user_asks 保持原 followUps。
function applyResources(qaPairs, resourceRaw) {
  const byIndex = new Map();
  for (const r of (resourceRaw && resourceRaw.resources) || []) byIndex.set(Number(r.qaIndex), r);
  for (let i = 0; i < qaPairs.length; i++) {
    const q = qaPairs[i];
    const r = byIndex.get(i + 1);
    if (!r) throw new Error(q.id + ' 缺少逐句资源');
    q.vocabulary = (r.vocabulary || []).map((v) => ({ word: String(v.word).trim(), meaning: String(v.meaning).trim(), level: v.level }));
    q.alternatives = (r.alternatives || []).map((a) => ({ text: String(a.text).trim(), text_cn: String(a.text_cn).trim(), level: a.level }));
    if (q.dialogueMode === 'user_responds') {
      q.followUps = (r.followUps || []).map((f) => ({ text: String(f.text).trim(), text_cn: String(f.text_cn).trim(), audio_url: null }));
    }
  }
  return qaPairs;
}

function materializePractice(sub, raw, qaPairs) {
  const qaById = new Map(qaPairs.map((q) => [q.id, q]));
  const counters = { LISTENING: 0, CONTROLLED_OUTPUT: 0, FREE_OUTPUT: 0 };
  // 稳定哈希（FNV-1a）：同一子场景每次物化得到同样的选项顺序（可复现），且正确项位置在各子场景间分布均匀。
  const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h >>> 0; };
  return raw.questions.map((r, qi) => {
    counters[r.type]++;
    const qa = qaById.get(r.qaId);
    const c = r.content || {};
    const asks = qa.dialogueMode === 'user_asks';
    // speakerText 只在对方先开口时有意义；学习者先开口的题不携带台词，前端也不会显示「对方说」。
    const content = {};
    if (!asks) {
      content.speakerText = qa.triggerText;
      content.speakerTextCn = qa.triggerTextCn;
    }
    content.audioUrl = !asks ? (qa.audioUrl || null) : null;
    if (r.type === 'LISTENING') {
      // 正确项位置按「子场景 + qa」稳定轮换，避免永远落在 opt_1；其余选项保持原有相对顺序。
      const orig = (c.intentOptions || []).map((o) => ({ intentCn: String(o.intentCn).trim(), isCorrect: !!o.isCorrect }));
      const target = (hash(sub.id) + counters.LISTENING - 1) % Math.max(1, orig.length);
      const correct = orig.filter((o) => o.isCorrect);
      const others = orig.filter((o) => !o.isCorrect);
      const ordered = [];
      let oi = 0;
      for (let pos = 0; pos < orig.length; pos++) {
        if (pos === target && correct.length) ordered.push(correct[0]);
        else if (oi < others.length) ordered.push(others[oi++]);
      }
      content.intentOptions = ordered.map((o, i) => ({ id: 'opt_' + (i + 1), intentCn: o.intentCn, isCorrect: o.isCorrect }));
      content.explanation = String(c.explanation || '').trim();
    } else if (r.type === 'CONTROLLED_OUTPUT') {
      content.intent = String(c.intent || '').trim();
      content.situation = String(c.situation || '').trim();
      // 候选词顺序稳定打乱（FNV-1a 哈希）：模型总把真值写在第一位，直接展示等于泄露答案；
      // 同一子场景/槽位每次物化得到同样的顺序（可复现），同时真值位置在各槽位间散开。
      const truthMap = c.slotTruth || {};
      content.scaffold = { template: String(c.scaffold.template).trim(), slots: c.scaffold.slots.map((sl) => {
        const cands = sl.candidates.map(String);
        if (cands.length < 2) return { name: sl.name, candidates: cands };
        const tv = truthMap[sl.name];
        const seed = hash(sub.id + '|' + r.qaId + '|' + sl.name);
        // 真值位置交给全排列，不再额外干预：干预会把「恒在首位」变成「永不在首位」。
        return { name: sl.name, candidates: stableShuffle(cands, seed) };
      }) };
      content.hint = String(c.hint || '').trim();
      content.requiredSlots = c.requiredSlots;
      content.slotTruth = c.slotTruth;
      content.acceptedResponses = (c.acceptedResponses || []).map(String);
    } else {
      content.intent = String(c.intent || '').trim();
      content.situation = String(c.situation || '').trim();
      content.requiredSlots = c.requiredSlots || [];
      content.slotTruth = c.slotTruth || {};
      content.acceptedResponses = (c.acceptedResponses || []).map(String);
    }
    // level 定义为「目标句难度」，由脚本按来源句式派生，不交给模型自由填：
    //   听力 basic；句型题 = scaffold 来源 alternative 的 level；自由表达题 = 该 qa 首条 alternative 的 level。
    let level = r.level;
    if (r.type === 'LISTENING') level = 'basic';
    else if (r.type === 'CONTROLLED_OUTPUT') {
      const tn = norm(fillTemplate(content.scaffold.template, content.slotTruth));
      const hit = (qa.alternatives || []).find((a) => a.text && norm(a.text) === tn);
      if (hit && LEVELS.includes(hit.level)) level = hit.level;
    } else {
      const a0 = (qa.alternatives || [])[0];
      if (a0 && LEVELS.includes(a0.level)) level = a0.level;
    }
    return {
      id: sub.id + '_' + r.type + '_' + counters[r.type],
      subSceneId: sub.id,
      type: r.type,
      qaId: r.qaId,
      dialogueMode: qa.dialogueMode,
      order: qi + 1,
      level,
      content,
    };
  });
}
// ---------------------------------------------------------------- 单环节生成
async function withRetry(label, buildMessages, validate, maxTokens) {
  let feedback = null;
  let lastErrs = [];
  for (let attempt = 1; attempt <= 3; attempt++) {
    const messages = buildMessages(feedback);
    const text = await callLLM(messages, maxTokens);
    let obj = null;
    let errs = [];
    try {
      obj = parseJSON(text);
      errs = validate(obj);
    } catch (e) {
      const msg = String(e.message);
      errs = [msg];
      const m = msg.match(/position (\d+)/);
      if (m) {
        const pos = Number(m[1]);
        errs.push('原文片段：' + String(text).slice(Math.max(0, pos - 150), pos + 150).replace(/\n/g, '⏎'));
      }
    }
    if (!errs.length) return obj;
    lastErrs = errs;
    try {
      const dumpDir = path.resolve(__dirname, '../../../.temp/v5-failures');
      fs.mkdirSync(dumpDir, { recursive: true });
      const safe = label.replace(/[^a-z0-9_]+/gi, '_');
      fs.writeFileSync(path.join(dumpDir, safe + '_attempt' + attempt + '.txt'), String(text || ''), 'utf-8');
    } catch (e) { /* 落盘失败不影响主流程 */ }
    console.error('  ' + label + ' 第 ' + attempt + ' 次未通过：' + errs.slice(0, 4).join('；'));
    feedback = errs.slice(0, 10);
  }
  throw new Error(label + ' 连续 3 次未通过：' + lastErrs.slice(0, 5).join('；'));
}

// 逐句资源段：先一次调用批量返回所有 qa 的资源；校验失败的 qa 按 qaIndex 定位，只带着失败清单重试这些 qa。
//
// 定稿机制（locked）：alternatives 一旦通过校验就不再交给模型重写。
// 起因是一次真实失败：user_responds 的 vocabulary 必须出现在「模型自己写的 alternatives」里，
// 但模型每轮都整段重写 alternatives，于是上一轮能划到的词在下一轮又消失了，三轮全卡在同一个坑。
// 现在把通过的 alternatives 锁住，下一轮作为既定文本喂回去，模型只需在它里面划词——
// 校验失败的维度与可改的维度一致，重试才会收敛。
function onlyVocabErrors(errs) {
  if (!errs.length) return false;
  return errs.every((e) => /vocabulary|词不在|共享词|词条过长|句子片段|无教学价值/.test(e));
}

async function generateResources(scene, sub, qaPairs, seedFeedback) {
  let pending = qaPairs.map((_, i) => i + 1);
  const collected = new Map();
  /** qaIndex -> 已定稿的 alternatives（模型不得再改） */
  const locked = new Map();
  let feedback = seedFeedback && seedFeedback.length ? seedFeedback.slice() : null;
  for (let round = 1; round <= 3 && pending.length; round++) {
    const messages = [
      { role: 'system', content: resourceSystem() },
      { role: 'user', content: resourceUser(scene, sub, qaPairs, pending, feedback, locked) },
    ];
    const text = await callLLM(messages, 9000);
    let obj = null;
    try {
      obj = parseJSON(text);
    } catch (e) {
      feedback = ['JSON 解析失败：' + String(e.message)];
      console.error('  ' + sub.id + ' 逐句资源第 ' + round + ' 次未通过：' + feedback[0]);
      continue;
    }
    const list = Array.isArray(obj && obj.resources) ? obj.resources : [];
    const byIndex = new Map();
    for (const r of list) {
      const idx = Number(r && r.qaIndex);
      if (pending.includes(idx) && !byIndex.has(idx)) byIndex.set(idx, r);
    }
    const nextPending = [];
    const errs = [];
    for (const idx of pending) {
      const q = qaPairs[idx - 1];
      const res = byIndex.get(idx);
      // 已定稿的 alternatives 强制覆盖模型本轮输出，模型改写它等于没改。
      if (res && locked.has(idx)) res.alternatives = locked.get(idx);
      // 生成阶段的「原句」：user_asks=triggerText；user_responds=旧 followUps（学习者原应答）。
      const originals = q.dialogueMode === 'user_responds' ? q.followUps.map((f) => f.text) : [];
      const itemErrs = res ? validateResourceItem(q, res, originals) : ['缺少 qaIndex=' + idx + ' 的资源'];
      if (itemErrs.length) {
        nextPending.push(idx);
        errs.push('Q' + idx + '：' + itemErrs.join('；'));
        // 只有 vocabulary 不合格 → 锁住 alternatives，下一轮禁止重写。
        if (res && Array.isArray(res.alternatives) && res.alternatives.length && onlyVocabErrors(itemErrs)) {
          locked.set(idx, res.alternatives);
        }
      } else collected.set(idx, res);
    }
    if (!nextPending.length) {
      return { resources: qaPairs.map((_, i) => ({ qaIndex: i + 1, ...collected.get(i + 1) })) };
    }
    try {
      const dumpDir = path.resolve(__dirname, '../../../.temp/v5-failures');
      fs.mkdirSync(dumpDir, { recursive: true });
      fs.writeFileSync(path.join(dumpDir, sub.id.replace(/[^a-z0-9_]+/gi, '_') + '_resources_attempt' + round + '.txt'), String(text || ''), 'utf-8');
    } catch (e) { /* 落盘失败不影响主流程 */ }
    console.error('  ' + sub.id + ' 逐句资源第 ' + round + ' 次未通过（待重试 Q' + nextPending.join(',Q') + '）：' + errs.slice(0, 4).join('；'));
    pending = nextPending;
    feedback = errs.slice(0, 10);
  }
  if (pending.length) throw new Error(sub.id + ' 逐句资源连续 3 次未通过：Q' + pending.join(',Q'));
  return { resources: qaPairs.map((_, i) => ({ qaIndex: i + 1, ...collected.get(i + 1) })) };
}

// 只重出练习题：复用已有的子场景 qa / alternatives / vocabulary，不重跑前三段的 LLM 调用。
// 用法：--practice-only --scene <id> [--only <subId>] [--force]（practice-only 不需要 force）。
async function generatePracticeOnly(scene, sub, qaPairs) {
  const practiceRaw = await withRetry(
    sub.id + ' practice',
    (fb) => {
      const msgs = [{ role: 'system', content: practiceSystem() }, { role: 'user', content: practiceUser(scene, sub, qaPairs) }];
      if (fb) msgs.push({ role: 'user', content: '【上一版未通过质检，逐条修正】\n- ' + fb.join('\n- ') });
      return msgs;
    },
    (obj) => validatePractice(canonicalizePractice(obj, qaPairs), qaPairs),
    8000
  );
  const questions = materializePractice(sub, practiceRaw, qaPairs);
  const semanticWarnings = await judgeSemantics(scene, sub, qaPairs, questions);
  if (semanticWarnings.length) console.error('  ' + sub.id + ' 语义复核提示 ' + semanticWarnings.length + ' 条：' + semanticWarnings.slice(0, 4).join('；'));
  return questions;
}

async function generateSubScene(scene, sub) {
  const qaRaw = await withRetry(
    sub.id + ' qa_pairs',
    (fb) => {
      const msgs = [{ role: 'system', content: qaSystem() }, { role: 'user', content: qaUser(scene, sub) }];
      if (fb) msgs.push({ role: 'user', content: '【上一版未通过质检，逐条修正】\n- ' + fb.join('\n- ') });
      return msgs;
    },
    (obj) => validateQa(scene, sub, obj, true),
    12000
  );
  const qaPairs = materializeQa(sub, qaRaw);

  const resourceRaw = await generateResources(scene, sub, qaPairs);
  applyResources(qaPairs, resourceRaw);

  const practiceRaw = await withRetry(
    sub.id + ' practice',
    (fb) => {
      const msgs = [{ role: 'system', content: practiceSystem() }, { role: 'user', content: practiceUser(scene, sub, qaPairs) }];
      if (fb) msgs.push({ role: 'user', content: '【上一版未通过质检，逐条修正】\n- ' + fb.join('\n- ') });
      return msgs;
    },
    (obj) => validatePractice(canonicalizePractice(obj, qaPairs), qaPairs),
    8000
  );
  const questions = materializePractice(sub, practiceRaw, qaPairs);

  // 语义复核：只记录，不阻断（理由见文件顶部语义层说明）。
  let semanticWarnings = await judgeSemantics(scene, sub, qaPairs, questions);
  if (semanticWarnings.length) {
    console.error('  ' + sub.id + ' 语义复核提示 ' + semanticWarnings.length + ' 条：' + semanticWarnings.slice(0, 4).join('；'));
  }

  // 严格模式：按语义提示重生成一轮。只跑一轮，避免语义误判把生成卡成空转。
  // 资源与题目一起重生成——题目的 targets/acceptedResponses 指向 alternatives 与词汇，
  // 只换资源不换题目会让题目引用到已经不存在的那条说法。
  if (SEMANTIC_STRICT && semanticWarnings.length) {
    try {
      console.error('  ' + sub.id + ' 语义严格模式：按提示重生成一轮');
      const retryRaw = await generateResources(scene, sub, qaPairs, semanticWarnings);
      applyResources(qaPairs, retryRaw);
      const retryPractice = await withRetry(
        sub.id + ' practice(语义)',
        (fb) => {
          const msgs = [{ role: 'system', content: practiceSystem() }, { role: 'user', content: practiceUser(scene, sub, qaPairs) }];
          msgs.push({ role: 'user', content: '【上一版未通过语义复核，逐条修正】\n- ' + semanticWarnings.concat(fb || []).join('\n- ') });
          return msgs;
        },
        (obj) => validatePractice(canonicalizePractice(obj, qaPairs), qaPairs),
        8000
      );
      const retryQuestions = materializePractice(sub, retryPractice, qaPairs);
      const left = await judgeSemantics(scene, sub, qaPairs, retryQuestions);
      return {
        record: {
          id: sub.id,
          sceneId: scene.id,
          name: sub.name,
          description: sub.description,
          order: sub.order,
          estimatedMinutes: sub.estimatedMinutes || 5,
          qaPairs,
          semanticWarnings: left.length ? left : undefined,
        },
        questions: retryQuestions,
      };
    } catch (e) {
      // 严格模式下的重生成失败不推翻已通过的机械校验结果，只记录。
      console.error('  ' + sub.id + ' 语义严格模式重生成失败，保留原结果：' + String(e.message).slice(0, 160));
    }
  }

  return {
    record: {
      id: sub.id,
      sceneId: scene.id,
      name: sub.name,
      description: sub.description,
      order: sub.order,
      estimatedMinutes: sub.estimatedMinutes || 5,
      qaPairs,
      semanticWarnings: semanticWarnings.length ? semanticWarnings : undefined,
    },
    questions,
  };
}

// ---------------------------------------------------------------- 主流程
function loadTasks() {
  const scenes = readJSON(SCENES_PATH);
  if (!Array.isArray(scenes)) throw new Error('读不到 scenes_final.json');
  const byId = new Map(scenes.map((s) => [s.id, s]));
  const files = fs.readdirSync(SUB_SCENE_DIR).filter((f) => f.endsWith('.json')).filter((f) => !sceneFilter || f === sceneFilter + '.json').sort();
  const tasks = [];
  for (const file of files) {
    const data = readJSON(path.join(SUB_SCENE_DIR, file));
    if (!data || !Array.isArray(data.subScenes)) continue;
    const scene = byId.get(data.sceneId);
    if (!scene) { console.error('跳过 ' + data.sceneId + '：scenes_final.json 里没有'); continue; }
    for (const sub of data.subScenes) {
      if (onlySub && sub.id !== onlySub) continue;
      tasks.push({ scene, sub: { id: sub.id, name: sub.name, description: sub.description, order: sub.order, estimatedMinutes: sub.estimatedMinutes } });
    }
  }
  return tasks.slice(0, limit > 0 ? limit : tasks.length);
}

async function main() {
  const tasks = loadTasks();
  if (!tasks.length) { console.error('没有匹配的任务'); process.exitCode = 1; return; }
  console.log('待生成环节：' + tasks.length + ' | 模型：' + MODEL + ' | provider：' + PROVIDER);

  if (dryRun) {
    const { scene, sub } = tasks[0];
    console.log('\n===== qa_pairs prompt (system, 缓存前缀) =====\n' + qaSystem().slice(0, 1200) + '\n...(截断)');
    console.log('\n===== qa_pairs prompt (user, 动态数据) =====\n' + qaUser(scene, sub));
    return;
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(PRACTICE_OUT_DIR, { recursive: true });

  if (validateOnly) {
    let bad = 0;
    let checked = 0;
    const questionsBySub = new Map();
    const sceneById = new Map();
    for (const { scene } of tasks) sceneById.set(scene.id, scene);
    for (const [sceneId, scene] of sceneById) {
      const pq = readJSON(path.join(PRACTICE_OUT_DIR, sceneId + '.json'));
      for (const q of (pq && pq.questions) || []) questionsBySub.set(q.subSceneId, (questionsBySub.get(q.subSceneId) || []).concat(q));
      const out = readJSON(path.join(OUT_DIR, sceneId + '.json'));
      if (!out) continue;
      for (const rec of out.subScenes || []) {
        checked++;
        const errs = validateQa(scene, rec, { qaPairs: rec.qaPairs })
          .concat(validateStoredResources(rec))
          .concat(validatePractice({ questions: questionsBySub.get(rec.id) || [] }, rec.qaPairs, { requireTargets: false }));
        if (rec.vocabulary !== undefined || rec.patterns !== undefined) errs.push('子场景级 vocabulary/patterns 已废弃，产物中不应存在');
        if (errs.length) { bad++; console.error('✗ ' + rec.id + '：' + errs.join('；')); }
        // 语义复核结论只提示、不计数：它由小模型给出，本身也会判错（见文件顶部语义层说明）。
        const warns = Array.isArray(rec.semanticWarnings) ? rec.semanticWarnings : [];
        if (warns.length) console.error('△ ' + rec.id + ' 语义复核提示 ' + warns.length + ' 条：' + warns.join('；'));
      }
    }
    console.log('校验完成，共检查 ' + checked + ' 个环节，不合格环节：' + bad);
    if (!checked) { console.error('没有可校验的子场景产物'); process.exitCode = 1; }
    if (bad) process.exitCode = 1;
    return;
  }

  const buckets = new Map();
  for (const { scene } of tasks) {
    if (buckets.has(scene.id)) continue;
    const file = path.join(OUT_DIR, scene.id + '.json');
    const existing = readJSON(file);
    const practiceFile = path.join(PRACTICE_OUT_DIR, scene.id + '.json');
    const existingPractice = readJSON(practiceFile);
    buckets.set(scene.id, {
      scene,
      subScenes: existing ? existing.subScenes : [],
      questions: existingPractice ? existingPractice.questions : [],
    });
  }

  let ok = 0;
  const failures = [];
  let idx = 0;
  const total = tasks.length;
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, total)) }, async () => {
    while (idx < total) {
      const item = tasks[idx++];
      const bucket = buckets.get(item.scene.id);
      const existingIdx = bucket.subScenes.findIndex((r) => r.id === item.sub.id);
      if (practiceOnly) {
        if (existingIdx < 0) {
          failures.push({ subSceneId: item.sub.id, name: item.sub.name, error: 'practice-only 需要已有子场景产物' });
          console.error('✗ ' + item.sub.id + ' practice-only 需要已有子场景产物');
          continue;
        }
        const t1 = Date.now();
        try {
          const questions = await generatePracticeOnly(item.scene, item.sub, bucket.subScenes[existingIdx].qaPairs);
          bucket.questions = bucket.questions.filter((q) => q.subSceneId !== item.sub.id);
          bucket.questions.push(...questions);
          ok++;
          console.log('✓ ' + item.sub.id + ' ' + item.sub.name + '  [仅题目] ' + Math.round((Date.now() - t1) / 1000) + 's  (' + ok + '/' + total + ')');
        } catch (e) {
          failures.push({ subSceneId: item.sub.id, name: item.sub.name, error: String(e.message) });
          console.error('✗ ' + item.sub.id + ' ' + item.sub.name + ' :: ' + e.message);
        }
        continue;
      }
      if (!force && existingIdx >= 0) continue;
      const t0 = Date.now();
      try {
        const { record, questions } = await generateSubScene(item.scene, item.sub);
        if (existingIdx >= 0) {
          bucket.subScenes[existingIdx] = record;
          bucket.questions = bucket.questions.filter((q) => q.subSceneId !== item.sub.id);
        } else {
          bucket.subScenes.push(record);
        }
        bucket.questions.push(...questions);
        ok++;
        console.log('✓ ' + item.sub.id + ' ' + item.sub.name + '  ' + Math.round((Date.now() - t0) / 1000) + 's  (' + ok + '/' + total + ')');
      } catch (e) {
        failures.push({ subSceneId: item.sub.id, name: item.sub.name, error: String(e.message) });
        console.error('✗ ' + item.sub.id + ' ' + item.sub.name + ' :: ' + e.message);
      }
    }
  });
  await Promise.all(workers);

  for (const [sceneId, b] of buckets) {
    if (!b.subScenes.length) continue;
    const order = readJSON(path.join(SUB_SCENE_DIR, sceneId + '.json')).subScenes.map((s) => s.id);
    b.subScenes.sort((a, c) => order.indexOf(a.id) - order.indexOf(c.id));
    // practice-only 只重出题目：子场景内容与 qa/alternatives 都不动，也不重写子场景产物文件。
    if (!practiceOnly) {
      fs.writeFileSync(path.join(OUT_DIR, sceneId + '.json'), JSON.stringify({
        sceneId,
        sceneName: b.scene.name,
        generatedAt: new Date().toISOString(),
        model: MODEL,
        subScenes: b.subScenes,
      }, null, 2), 'utf-8');
    }
    if (b.questions.length) {
      b.questions.sort((a, c) => order.indexOf(a.subSceneId) - order.indexOf(c.subSceneId) || a.order - c.order);
      fs.writeFileSync(path.join(PRACTICE_OUT_DIR, sceneId + '.json'), JSON.stringify({
        sceneId,
        sceneName: b.scene.name,
        generatedAt: new Date().toISOString(),
        model: MODEL,
        audioPending: true,
        questions: b.questions,
      }, null, 2), 'utf-8');
    }
  }

  fs.writeFileSync(PROGRESS_PATH, JSON.stringify({ lastRun: new Date().toISOString(), ok, failed: failures.length, failures }, null, 2), 'utf-8');
  console.log('\n完成 ' + ok + '，失败 ' + failures.length);
  if (failures.length) process.exitCode = 1;
}

if (require.main === module) {
  main().catch((e) => { console.error(e); process.exit(1); });
}

module.exports = {
  validateQa,
  validateResourceItem,
  validateStoredResources,
  validatePractice,
  canonicalizePractice,
  applyResources,
  materializeQa,
  materializePractice,
  practiceBlueprint,
  stableShuffle,
  onlyVocabErrors,
  fillTemplate,
  parseTargetCode,
  lemmatizeToken,
  containsWordLoose,
  isSentenceFragment,
  tokenOverlap,
  semanticSystem,
  semanticUser,
  judgeSemantics,
  qaSystem,
  qaUser,
  resourceSystem,
  resourceUser,
  practiceSystem,
  practiceUser,
  practiceBlueprint,
};
