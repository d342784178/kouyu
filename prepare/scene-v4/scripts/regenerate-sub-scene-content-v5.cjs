'use strict';
/**
 * V5 学习材料全量生成脚本（从场景 + 子场景重新生成，忽略旧 qa_pairs）
 *
 * 设计原则（对应 docs/00-core/prod-scene-content-model-v5.0.md）：
 *   1. 输入只有 scene（id/name/category/description）与 sub_scene（id/name/description/order），
 *      不读取、不继承旧 qa_pairs —— 旧语料质量不高，这次是重出。
 *   2. 分三段生成，后一段以上一段为条件，保证相互一致：
 *        qa_pairs  ->  vocabulary/patterns（词必须逐字出现在 qa 文本里）
 *                  ->  practice questions（qaId 必须落在本环节的 qa 上）
 *      段间用确定性契约衔接：词汇靠「逐字出现在对话」锚定，题目用 V#/P# 短编号 targets
 *      指向资源数组下标（不让 LLM 回显长 qaId/长句，回显易幻觉），脚本校验覆盖矩阵后剥掉锚点。
 *   3. 结构性事实由脚本写死，不给模型改写机会：
 *        qa id / subSceneId / order / audioUrl  由脚本赋值；
 *        练习题 speakerText / speakerTextCn / audioUrl 从 qa_pair 逐字抄写。
 *   4. 每段都校验，不通过就带着错误清单重试（最多 3 次）。
 *   5. 数量策略：qa 段数 2-5 由 LLM 按子场景交际功能数提案（脚本兜边界）；
 *      followUps=3、patterns 三档各≥1、题目 1+2+1 是教学骨架，脚本定死不随内容伸缩；
 *      vocabulary 3-6、patterns 3-5 在边界内由 LLM 决定。
 *
 * 用法：
 *   node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs --scene travel_055 --only travel_055_sub_1
 *   node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs --scene travel_055 --limit 5
 *   node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs --dry-run --scene travel_055
 *   node prepare/scene-v4/scripts/regenerate-sub-scene-content-v5.cjs --validate-only --scene travel_055
 *
 * 环境变量：
 *   V5_PROVIDER   anthropic（默认）| openai
 *   V5_API_BASE   anthropic 默认 https://api.codekey.ai；openai 默认 https://integrate.api.nvidia.com/v1
 *   V5_API_TOKEN  anthropic 必填（x-api-key）；openai 用 NVIDIA_API_KEY
 *   V5_MODEL      默认 claude-sonnet-5-5
 *
 * 输出（先落独立目录，人工审核后再接入）：
 *   prepare/scene-v4/data/sub-scenes/{sceneId}.json
 *   prepare/scene-v4/data/practice-questions/{sceneId}.json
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

const DATA_DIR = path.resolve(__dirname, '../data');
const SCENES_PATH = path.resolve(__dirname, '../../scene/data/scenes_final.json');
const SUB_SCENE_DIR = path.resolve(__dirname, '../../scene/data/sub-scenes');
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

const LEVELS = ['basic', 'natural', 'polite'];
const TYPES = ['LISTENING', 'CONTROLLED_OUTPUT', 'FREE_OUTPUT'];
const QUOTAS = { LISTENING: 1, CONTROLLED_OUTPUT: 2, FREE_OUTPUT: 1 };
// 数量策略：内容密度交给 LLM 在边界内提案，边界与教学骨架由脚本定死。
// qa 段数 = 子场景承载的交际功能数（2-5）；followUps=3、patterns 三档、题目 1+2+1 是教学骨架，不随内容伸缩。
const QA_RANGE = { min: 2, max: 5 };
const VOCAB_RANGE = { min: 3, max: 6 };
const PATTERN_RANGE = { min: 3, max: 5 };
const WORD_LIMIT = { trigger: 14, followUp: 18, pattern: 20, response: 18 };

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
        res = await fetch(API_BASE + '/v1/messages', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': API_TOKEN,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({ model: MODEL, max_tokens: maxTokens, system, messages: rest }),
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

// ---------------------------------------------------------------- 第一段：qa_pairs
function qaSystem() {
  return '你是资深英语口语教学内容设计师，服务对象是 CEFR A2 的中国英语学习者。你只输出 JSON，不输出任何解释。';
}

function qaUser(scene, sub) {
  const social = isSocialScene(scene);
  const peerRole = social ? 'peer' : 'customer';
  const otherRole = social ? 'peer' : 'staff';
  const lines = [];
  lines.push('为一个真实口语场景中的一个环节，设计 2-5 段可直接用于教学的对话（qa_pair）。');
  lines.push('');
  lines.push('【场景】' + scene.name + '（分类：' + scene.category + '）');
  lines.push('【场景说明】' + scene.description);
  lines.push('【环节】' + sub.name);
  lines.push('【环节说明】' + sub.description);
  lines.push('');
  lines.push('【角色与对话方向】');
  lines.push('- 学习者先开口：dialogueMode = "user_asks"，triggerSpeakerRole = "' + peerRole + '"，followUps 必须是对方的 3 种不同回应。');
  lines.push('- 对方先开口：dialogueMode = "user_responds"，triggerSpeakerRole = "' + otherRole + '"，followUps 必须是学习者的 3 种不同应答。');
  lines.push('- 这些对话中至少要有 1 段是「对方先开口」（user_responds），因为听力题要播放对方的话；其余按本环节真实走向安排。');
  lines.push('');
  lines.push('【硬性要求】');
  lines.push('1. 对话段数由你决定：2-5 段，每段覆盖该环节一个不同的交际功能或阶段（例如 开口求助 → 听懂指路并复述 → 道谢离开）。少于 2 段说明环节太单薄，多于 5 段说明在凑数。每段必须是不同动作，不能是同一动作换措辞，也不能两条都在「开口」。');
  lines.push('1b. user_responds 那段里，对方说的话必须顺着本环节的目标：对方在提供信息、主动帮忙或发起与环节一致的对话。不要在「学习者要问路」的环节里让对方反过来问学习者「你能告诉我去邮局怎么走吗」——那要求学习者给出他还没学会的回答。');
  lines.push('2. 角色绝不反转：triggerText 永远是先开口那个人说的；followUps 永远是另一方说的。');
  lines.push('3. 语言必须是 A2：triggerText 不超过 14 个英文单词；每条 followUps.text 不超过 18 个英文单词；每句最多一个从句。');
  lines.push('4. 禁止 B1+ 结构：' + BANLIST.join('、') + '。问路不要用 point me to，改用 Where is...? / How do I get to...? / Can you tell me the way to...?');
  lines.push('5. 每段 followUps 恰好 3 条，situation 必须是 3 种本质不同的真实结果（例如 顺利解决 / 需要排队等待 / 不能办理并给替代方案），不能只是语气或措辞差异。');
  lines.push('6. 所有回应必须符合场景常识，禁止荒诞或不合逻辑的内容。例如在餐厅问药房，不能回答"建议拨打 911"；在便利店问商品，不能回答"我们只接受预约"。');
  lines.push('7. 台词要像真人说话：可用 Sure / Well / Let me see / Actually 等口语词，避免书面语和模板腔。');
  lines.push('8. triggerTextCn 与 text_cn 必须准确对应英文，不要过度意译。');
  lines.push('9. scenarioHintCn 用一句中文说明这段对话发生的情境；usageNote 用一句中文说明这段对话的教学价值与注意事项。');
  lines.push('10. 各段 triggerText 不能重复或近似重复。');
  lines.push('11. JSON 字符串内部不要出现未转义的英文双引号；中文里需要引号时用「」，例如 注意「Thank you」比「Thanks」更热情。');
  lines.push('');
  lines.push('【输出格式】只输出这个 JSON：');
  lines.push('{"qaPairs":[{"dialogueMode":"user_asks","triggerSpeakerRole":"' + peerRole + '","triggerText":"","triggerTextCn":"","scenarioHintCn":"","followUps":[{"text":"","text_cn":"","situation":""},{"text":"","text_cn":"","situation":""},{"text":"","text_cn":"","situation":""}],"usageNote":""}]}');
  lines.push('');
  lines.push('【输出前自检】① 2-5 段且每段功能不同、mode 合理；② 至少 1 段 user_responds；③ 角色没反；④ 词数没超；⑤ 无 B1+；⑥ 每条 3 个不同真实结果；⑦ 没有荒诞回应；⑧ 中文翻译准确。');
  return lines.join('\n');
}

// ---------------------------------------------------------------- 第二段：vocabulary / patterns
function langSystem() {
  return '你是英语口语教学内容设计师。只输出 JSON，不输出任何解释。';
}

function langUser(scene, sub, qaPairs) {
  const block = qaPairs.map((q, i) => {
    const ups = q.followUps.map((f, j) => '   ' + (j + 1) + '. ' + f.text + '  —— ' + f.text_cn).join('\n');
    return 'Q' + (i + 1) + '【' + (q.dialogueMode === 'user_asks' ? '学习者先问' : '对方先问') + '】\n  先开口: ' + q.triggerText + '  —— ' + q.triggerTextCn + '\n  另一方回应:\n' + ups;
  }).join('\n\n');
  const lines = [];
  lines.push('下面是「' + scene.name + '」场景中「' + sub.name + '」环节的 ' + qaPairs.length + ' 段对话。请为这个环节产出两组语言资源。');
  lines.push('');
  lines.push(block);
  lines.push('');
  lines.push('【vocabulary】3-6 个本环节最值得掌握的词或短语。硬性要求：');
  lines.push('- word 必须在上面出现的英文里逐字出现过（大小写不限），不得改写形态（原文是 blocks 就不能写 block）。');
  lines.push('- 优先名词、动词、固定搭配；不要选 the / please / I 这类无教学价值的词。');
  lines.push('- meaning 用中文，结合本环节语境写，不要照抄字典义项。');
  lines.push('- level 三档：basic = 不会这个词就说不出这句话；natural = 母语者常用、说出来更自然；polite = 服务或陌生人场合的礼貌表达。');
  lines.push('');
  lines.push('【patterns】3-5 个可直接套用的句型模板，basic / natural / polite 三档各至少 1 条。硬性要求：');
  lines.push('- template 是完整可说的英文句子，用 {slot} 表示要替换的部分，例如 "I would like to {action}, please."');
  lines.push('- slots 每个对象 {name, candidates}：name 与 template 里的占位同名；candidates 给 2-3 个符合本环节情境的候选值。');
  lines.push('- template 里除占位外不能出现其它花括号。');
  lines.push('- 三档必须是同一交际意图的不同表达强度，不是三个无关句子；三档之间不能只是多加一个词。');
  lines.push('- template 必须是学习者会说的话（包括学习者回应对方的句子），不能是对方/店员/路人的台词。想练「回应」时，写学习者的回应，而不是复述对方原话。');
  lines.push('- 每条 template 至少要包含 1 个 {slot} 占位，不能是没有任何占位的完整句子。');
  lines.push('- 占位名只能用单个小写英文单词或下划线组合（如 {place} / {time}），不能有空格、大写或中文。');
  lines.push('- 同一个占位可以在 template 里出现多次（如 Does it have {food} in it? I don\'t eat {food}.），但 slots 里只需声明一次。');
  lines.push('- 每个 slot 的 candidates 给 2-3 个符合本环节情境的值，不能只给 1 个。');
  lines.push('- JSON 字符串内部不要出现未转义的英文双引号；中文里需要引号时用「」。');
  lines.push('- 禁止使用 B1+ 结构：' + BANLIST.join('、') + '。');
  lines.push('');
  lines.push('【输出格式】只输出这个 JSON：');
  lines.push('{"vocabulary":[{"word":"","meaning":"","level":"basic"}],"patterns":[{"template":"","slots":[{"name":"","candidates":[""]}],"level":"basic"}]}');
  return lines.join('\n');
}

// ---------------------------------------------------------------- 第三段：练习题
function practiceSystem() {
  return '你是英语口语练习题目设计专家。只输出 JSON，不输出任何解释。';
}

function practiceUser(scene, sub, qaPairs, res) {
  const qa = qaPairs.map((q) => {
    const ups = q.followUps.map((f) => f.text + ' / ' + f.text_cn).join(' | ');
    return '- qaId=' + q.id + '（' + (q.dialogueMode === 'user_asks' ? '学习者先问' : '对方先问') + '）\n  先开口: ' + q.triggerText + '\n  另一方可用表达: ' + ups;
  }).join('\n');
  const pats = res.patterns.map((p, i) => '- P' + (i + 1) + ' [' + p.level + '] ' + p.template + '  slots=' + JSON.stringify(p.slots)).join('\n');
  const vocab = res.vocabulary.map((v, i) => 'V' + (i + 1) + ' ' + v.word).join(', ');
  const lines = [];
  lines.push('为一个学习环节设计 4 道题，覆盖「听懂」和「说出」两种能力。');
  lines.push('');
  lines.push('【场景】' + scene.name);
  lines.push('【环节】' + sub.name + '：' + sub.description);
  lines.push('');
  lines.push('【本环节的 ' + qaPairs.length + ' 段对话】（题目必须用 qaId 关联其中之一）');
  lines.push(qa);
  lines.push('');
  lines.push('【本环节的语言资源】（出题优先复用）');
  lines.push(pats);
  lines.push('核心词: ' + vocab);
  lines.push('');
  lines.push('【4 道题的构成】');
  lines.push('1) 1 道 LISTENING：考「听懂对方在说什么」。选项写意图（他在问什么、要求什么），不是回应。4 个选项恰好 1 个正确，其余 3 个必须是不同的意图，不能是正确答案的同义改写。');
  lines.push('2) 2 道 CONTROLLED_OUTPUT：考「用给定句型说出来」。必须给 scaffold.template（从上面的句型挑一条，换成占位）与 hint（一句中文提示）。requiredSlots 必须与 template 占位完全一致。slotTruth 是场景真值（姓名、房型、时间、数量等）。acceptedResponses 给 2-3 个符合真值的不同说法，且每个说法都要包含全部真值。scaffold.slots[].candidates 必须包含 slotTruth 对应的值，且不能放入与该真值冲突的选项。');
  lines.push('3) 1 道 FREE_OUTPUT：考「自由表达」。没有 scaffold 和 hint，只给 situation（中文情境）、intent（中文交际意图）、requiredSlots（2-3 个）、slotTruth、acceptedResponses（2-3 个，必须包含全部真值）。FREE_OUTPUT 的 qaId 不能复用听力题那一句，避免对话时间线倒退。');
  lines.push('3b. FREE_OUTPUT 必须锚定在那个 qa 的学习者台词上：脚本会把该 qa 的 triggerText 抄成 speakerText 给学习者看，所以 situation / intent / slotTruth / acceptedResponses 必须描述同一句话，不能另起一个新情境或新地点。');
  lines.push('');
  lines.push('【硬性要求】');
  lines.push('- 4 道题分布在可用的 qaId 上：每段对话最多出 2 道，尽量覆盖更多对话，但不强求用满全部对话。');
  lines.push('- LISTENING 必须使用标注为「对方先问」（user_responds）的 qaId，因为要播放对方说的话；该 qaId 不要再被其他题复用。');
  lines.push('- 每个 slot 的 candidates 必须给 2-3 个符合情境的候选值，不能只给 1 个。');
  lines.push('- template 的占位只能写成 {place} 这种小写字母或下划线的名字，不能出现空格、大写或中文，例如不能写 {destination A}。');
  lines.push('- scaffold.template 至少要包含 1 个占位；同一占位可在句中出现多次，但 slots 里只声明一次。');
  lines.push('- level 只能是 basic / natural / polite，四题至少覆盖两档。');
  lines.push('- 不要写 speakerText / speakerTextCn / audioUrl，这些由脚本从 qa_pair 抄写。');
  lines.push('- targets 用资源编号填写：词汇写 V1/V2/…，句型写 P1/P2/…（见上面清单），1-3 个。这是脚本覆盖校验的锚点，不进最终产物。每道 CONTROLLED_OUTPUT 的 targets 至少含 1 个 P 编号；FREE_OUTPUT 至少含 1 个 V 或 P 编号。');
  lines.push('- slotTruth 的值必须是简短的英文词或短语（如 "train station" / "3" / "Chen"），并且要逐字出现在该题每条 acceptedResponses 里；不要用 interruption / action / request 这类抽象标签当真值。');
  lines.push('- JSON 字符串内部不要出现未转义的英文双引号；中文里需要引号时用「」，例如 用「turn left at the bank」确认。');
  lines.push('- 只输出 JSON。');
  lines.push('');
  lines.push('【输出格式】');
  lines.push('{"questions":[{"type":"LISTENING","qaId":"","level":"basic","targets":[],"content":{"intentOptions":[{"intentCn":"","isCorrect":true},{"intentCn":"","isCorrect":false},{"intentCn":"","isCorrect":false},{"intentCn":"","isCorrect":false}],"explanation":""}},{"type":"CONTROLLED_OUTPUT","qaId":"","level":"basic","targets":["P1"],"content":{"situation":"","scaffold":{"template":"","slots":[{"name":"","candidates":[""]}]},"hint":"","intent":"","requiredSlots":[""],"slotTruth":{},"acceptedResponses":[""]}},{"type":"FREE_OUTPUT","qaId":"","level":"natural","targets":["V1"],"content":{"situation":"","intent":"","requiredSlots":[""],"slotTruth":{},"acceptedResponses":[""]}}]}');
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
    if (ups.length !== 3) errs.push(tag + ' followUps 必须恰好 3 条，实际 ' + ups.length);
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

function validateLang(obj, qaText, qaPairs) {
  const errs = [];
  const vocab = Array.isArray(obj && obj.vocabulary) ? obj.vocabulary : [];
  const pats = Array.isArray(obj && obj.patterns) ? obj.patterns : [];
  if (vocab.length < VOCAB_RANGE.min || vocab.length > VOCAB_RANGE.max) errs.push('vocabulary 需 ' + VOCAB_RANGE.min + '-' + VOCAB_RANGE.max + ' 条，实际 ' + vocab.length);
  const seen = new Set();
  for (const v of vocab) {
    const w = String((v && v.word) || '').trim();
    if (!w) { errs.push('vocabulary 有空 word'); continue; }
    const dupKey = w.toLowerCase();
    if (seen.has(dupKey)) errs.push('vocabulary 重复词：' + w);
    seen.add(dupKey);
    const re = new RegExp('(^|[^a-z])' + w.replace(/[.*+?^{}()|[\]\\]/g, '\\$&') + '([^a-z]|$)', 'i');
    if (!re.test(qaText)) errs.push('词不在本环节对话中逐字出现：' + w);
    if (!String((v && v.meaning) || '').trim()) errs.push('vocabulary 缺 meaning：' + w);
    if (!LEVELS.includes(v && v.level)) errs.push('vocabulary 非法 level：' + w);
  }
  if (pats.length < PATTERN_RANGE.min || pats.length > PATTERN_RANGE.max) errs.push('patterns 需 ' + PATTERN_RANGE.min + '-' + PATTERN_RANGE.max + ' 条，实际 ' + pats.length);
  for (const lv of LEVELS) {
    if (!pats.some((p) => p && p.level === lv)) errs.push('patterns 缺 ' + lv + ' 档');
  }
  for (const p of pats) {
    if (!p || !LEVELS.includes(p.level)) { errs.push('pattern 非法 level'); continue; }
    const names = [...new Set(templateSlots(p.template))];
    if (!names.length) errs.push('pattern 没有占位：' + p.template);
    const declared = [...new Set((p.slots || []).map((s) => s && s.name))];
    if (names.sort().join(',') !== declared.sort().join(',')) errs.push('pattern 占位与 slots 不一致：' + p.template);
    for (const s of p.slots || []) {
      if (!s || !Array.isArray(s.candidates) || s.candidates.length < 2) errs.push('slot 候选值少于 2 个：' + p.template + ' / ' + (s && s.name));
    }
    if (hasBan(p.template)) errs.push('pattern 含 B1+ 结构：' + p.template);
    if (wc(p.template.replace(/\{[a-zA-Z0-9_]+\}/g, ' ')) > WORD_LIMIT.pattern) errs.push('pattern 超过 ' + WORD_LIMIT.pattern + ' 词：' + p.template);
  }
  for (let i = 0; i < pats.length; i++) {
    for (let j = i + 1; j < pats.length; j++) {
      const a = norm(pats[i] && pats[i].template);
      const b = norm(pats[j] && pats[j].template);
      if (!a || !b) continue;
      if (a === b) errs.push('pattern 重复：' + pats[i].template);
      else {
        const A = new Set(a.split(' ').filter(Boolean));
        const B = new Set(b.split(' ').filter(Boolean));
        let inter = 0;
        for (const w of A) if (B.has(w)) inter++;
        const jac = inter / (A.size + B.size - inter || 1);
        if (jac > 0.8) errs.push('pattern 过于相似：' + pats[i].template + ' / ' + pats[j].template);
      }
    }
  }
  return [...new Set(errs)];
}

function validatePractice(obj, qaPairs, resources) {
  const errs = [];
  const list = Array.isArray(obj && obj.questions) ? obj.questions : [];
  const qaById = new Map(qaPairs.map((q) => [q.id, q]));
  // targets 用短编号 V#/P# 指向资源数组下标；脚本解析编号，不让 LLM 回显长句子（回显易幻觉）。
  const vocabList = ((resources && resources.vocabulary) || []).map((v) => String(v.word).trim());
  const patternList = ((resources && resources.patterns) || []).map((p) => String(p.template).trim());
  const resolveTarget = (code) => {
    const m = String(code).trim().match(/^([VP])(\d+)$/);
    if (!m) return null;
    const i = Number(m[2]) - 1;
    const arr = m[1] === 'V' ? vocabList : patternList;
    return i >= 0 && i < arr.length ? { kind: m[1], value: arr[i] } : null;
  };
  if (list.length !== 4) errs.push('题目必须恰好 4 道，实际 ' + list.length);
  const counts = { LISTENING: 0, CONTROLLED_OUTPUT: 0, FREE_OUTPUT: 0 };
  const usedQa = new Set();
  let listeningQa = null;
  for (let i = 0; i < list.length; i++) {
    const r = list[i] || {};
    const tag = '题目' + (i + 1);
    if (!TYPES.includes(r.type)) { errs.push(tag + ' 非法题型：' + r.type); continue; }
    counts[r.type]++;
    if (!LEVELS.includes(r.level)) errs.push(tag + ' 非法 level：' + r.level);
    const qa = qaById.get(r.qaId);
    if (!qa) { errs.push(tag + ' qaId 不在本环节：' + r.qaId); continue; }
    usedQa.add(r.qaId);
    const c = r.content || {};
    if (r.type === 'LISTENING') {
      listeningQa = r.qaId;
      if (qa.dialogueMode !== 'user_responds') errs.push(tag + ' 听力题必须用对方先开口（user_responds）的 qaId，当前是 ' + qa.dialogueMode);
      const opts = Array.isArray(c.intentOptions) ? c.intentOptions : [];
      if (opts.length !== 4) errs.push(tag + ' 选项需 4 个，实际 ' + opts.length);
      if (opts.filter((o) => o && o.isCorrect).length !== 1) errs.push(tag + ' 正确选项需恰好 1 个');
      const texts = opts.map((o) => String((o && o.intentCn) || '').trim());
      if (texts.some((t) => !t)) errs.push(tag + ' 选项文案为空');
      if (new Set(texts).size !== texts.length) errs.push(tag + ' 选项文案重复');
      if (!String(c.explanation || '').trim()) errs.push(tag + ' 缺 explanation');
    } else {
      if (!String(c.situation || '').trim()) errs.push(tag + ' 缺 situation');
      if (!String(c.intent || '').trim()) errs.push(tag + ' 缺 intent');
      const required = Array.isArray(c.requiredSlots) ? c.requiredSlots : [];
      const truth = c.slotTruth || {};
      if (!required.length) errs.push(tag + ' requiredSlots 为空');
      if (required.some((s) => !(s in truth))) errs.push(tag + ' requiredSlots 未覆盖于 slotTruth');
      const accepted = Array.isArray(c.acceptedResponses) ? c.acceptedResponses.map(String).filter(Boolean) : [];
      if (accepted.length < 2) errs.push(tag + ' acceptedResponses 至少 2 条');
      for (const a of accepted) {
        if (wc(a) > WORD_LIMIT.response) errs.push(tag + ' acceptedResponse 超过 ' + WORD_LIMIT.response + ' 词：' + a);
        if (hasBan(a)) errs.push(tag + ' acceptedResponse 含 B1+ 结构：' + a);
        for (const s of required) {
          if (!String(a).toLowerCase().includes(String(truth[s] || '').toLowerCase())) errs.push(tag + ' acceptedResponse 未包含真值 ' + s + '：' + a);
        }
      }
      if (r.type === 'CONTROLLED_OUTPUT') {
        const sc = c.scaffold || {};
        const names = [...new Set(templateSlots(sc.template))];
        if (!names.length) errs.push(tag + ' scaffold.template 缺占位');
        const declared = [...new Set((sc.slots || []).map((s) => s && s.name))];
        if (names.sort().join(',') !== declared.sort().join(',')) errs.push(tag + ' scaffold 占位与 slots 不一致');
        if (!String(c.hint || '').trim()) errs.push(tag + ' 缺 hint');
        for (const s of sc.slots || []) {
          if (!Array.isArray(s.candidates) || s.candidates.length < 2) errs.push(tag + ' slot 候选值少于 2 个：' + (s && s.name));
          const tv = truth[s && s.name];
          if (tv !== undefined && !s.candidates.map(String).includes(String(tv))) errs.push(tag + ' 候选值未包含真值：' + (s && s.name));
        }
      }
    }
  }
  for (const [t, n] of Object.entries(QUOTAS)) {
    if (counts[t] < n) errs.push(t + ' 需 ' + n + ' 道，实际 ' + counts[t]);
  }
  const minQa = Math.min(3, qaPairs.length);
  if (usedQa.size < minQa) errs.push('题目需覆盖至少 ' + minQa + ' 个 qaId，实际用到 ' + usedQa.size + ' 个');
  // 覆盖矩阵：targets 是生成阶段的锚点（不进产物）。每个词至少被 1 道题引用；每个句型至少进 1 道 CONTROLLED_OUTPUT。
  if (resources) {
    const coveredV = new Set(), coveredP = new Set();
    for (const r of list) {
      const tag = '题目' + (list.indexOf(r) + 1);
      const codes = (r.targets || []).map(String);
      if ((r.type === 'CONTROLLED_OUTPUT' || r.type === 'FREE_OUTPUT') && !codes.length) errs.push(tag + ' ' + r.type + ' 缺 targets');
      let hasP = false;
      for (const code of codes) {
        const hit = resolveTarget(code);
        if (!hit) { errs.push(tag + ' targets 编号无效：' + code); continue; }
        if (hit.kind === 'V') coveredV.add(hit.value); else { coveredP.add(hit.value); hasP = true; }
      }
      if (r.type === 'CONTROLLED_OUTPUT' && !hasP) errs.push(tag + ' CONTROLLED_OUTPUT targets 至少含 1 个 P 编号');
    }
    // 句型是参考资源：4 道题（其中 3 道产出题）无法逐条操练 3-5 条句型，只要求至少 2 条被 targets 命中。
    // 「教了但没专门练」是可接受的；真正要防的是「考了没教」（targets 编号无效，上面已拦）。
    const needP = Math.min(2, patternList.length);
    if (coveredP.size < needP) errs.push('句型至少 ' + needP + ' 条需被题目覆盖，实际 ' + coveredP.size);
    // 词汇是补充：3-6 条不可能都练到，要求至少 2 条进入题目即可。
    const needVocab = Math.min(2, vocabList.length);
    if (coveredV.size < needVocab) errs.push('词汇至少 ' + needVocab + ' 条需被题目覆盖，实际 ' + coveredV.size);
  }
  for (const r of list) {
    if (r.type === 'FREE_OUTPUT' && r.qaId === listeningQa) errs.push('FREE_OUTPUT 复用了听力题的 qaId：' + r.qaId);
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
    // followUps 形状严格对齐数据库 daily_001：{text, text_cn, audio_url}。
    // 生成阶段仍让 LLM 输出 situation 作为「3 条本质不同」的质量约束并在 validateLang 校验，
    // 但物化时剥掉，不写入产物；audio_url 为音频生成步骤的占位。
    followUps: q.followUps.map((f) => ({ text: String(f.text).trim(), text_cn: String(f.text_cn).trim(), audio_url: null })),
    usageNote: String(q.usageNote).trim(),
    audioUrl: null,
    order: i + 1,
  }));
}

function materializePractice(sub, raw, qaPairs) {
  const qaById = new Map(qaPairs.map((q) => [q.id, q]));
  const counters = { LISTENING: 0, CONTROLLED_OUTPUT: 0, FREE_OUTPUT: 0 };
  return raw.questions.map((r, qi) => {
    counters[r.type]++;
    const qa = qaById.get(r.qaId);
    const c = r.content || {};
    // intent 只属于 CONTROLLED_OUTPUT / FREE_OUTPUT；LISTENING 的库结构没有 intent，别塞空串进去。
    const content = { speakerText: qa.triggerText, speakerTextCn: qa.triggerTextCn, audioUrl: qa.audioUrl || null };
    if (r.type === 'LISTENING') {
      content.intentOptions = (c.intentOptions || []).map((o, i) => ({ id: 'opt_' + (i + 1), intentCn: String(o.intentCn).trim(), isCorrect: !!o.isCorrect }));
      content.explanation = String(c.explanation || '').trim();
    } else if (r.type === 'CONTROLLED_OUTPUT') {
      content.intent = String(c.intent || '').trim();
      content.situation = String(c.situation || '').trim();
      content.scaffold = { template: String(c.scaffold.template).trim(), slots: c.scaffold.slots.map((s) => ({ name: s.name, candidates: s.candidates.map(String) })) };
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
    return {
      id: sub.id + '_' + r.type + '_' + counters[r.type],
      subSceneId: sub.id,
      type: r.type,
      qaId: r.qaId,
      order: qi + 1,
      level: r.level,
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

  const qaText = qaPairs.map((q) => [q.triggerText, ...q.followUps.map((f) => f.text)].join(' ')).join(' ');
  const langRaw = await withRetry(
    sub.id + ' language-resources',
    (fb) => {
      const msgs = [{ role: 'system', content: langSystem() }, { role: 'user', content: langUser(scene, sub, qaPairs) }];
      if (fb) msgs.push({ role: 'user', content: '【上一版未通过质检，逐条修正】\n- ' + fb.join('\n- ') });
      return msgs;
    },
    (obj) => validateLang(obj, qaText, qaPairs),
    6000
  );
  const vocabulary = langRaw.vocabulary.map((v) => ({ word: String(v.word).trim(), meaning: String(v.meaning).trim(), level: v.level }));
  const patterns = langRaw.patterns.map((p) => ({
    template: String(p.template).trim(),
    slots: (p.slots || []).map((s) => ({ name: s.name, candidates: (s.candidates || []).map(String) })),
    level: p.level,
  }));

  const practiceRaw = await withRetry(
    sub.id + ' practice',
    (fb) => {
      const msgs = [{ role: 'system', content: practiceSystem() }, { role: 'user', content: practiceUser(scene, sub, qaPairs, { vocabulary, patterns }) }];
      if (fb) msgs.push({ role: 'user', content: '【上一版未通过质检，逐条修正】\n- ' + fb.join('\n- ') });
      return msgs;
    },
    (obj) => validatePractice(obj, qaPairs, { vocabulary, patterns }),
    8000
  );
  const questions = materializePractice(sub, practiceRaw, qaPairs);

  return {
    record: {
      id: sub.id,
      sceneId: scene.id,
      name: sub.name,
      description: sub.description,
      order: sub.order,
      estimatedMinutes: sub.estimatedMinutes || 5,
      qaPairs,
      vocabulary,
      patterns,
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
    console.log('\n===== qa_pairs prompt =====\n' + qaUser(scene, sub).slice(0, 1200) + '\n...(截断)');
    return;
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(PRACTICE_OUT_DIR, { recursive: true });

  if (validateOnly) {
    let bad = 0;
    const questionsBySub = new Map();
    const loadedScenes = new Set();
    for (const { scene } of tasks) {
      if (loadedScenes.has(scene.id)) continue;
      loadedScenes.add(scene.id);
      const pq = readJSON(path.join(PRACTICE_OUT_DIR, scene.id + '.json'));
      for (const q of (pq && pq.questions) || []) questionsBySub.set(q.subSceneId, (questionsBySub.get(q.subSceneId) || []).concat(q));
    }
    for (const { scene } of tasks) {
      const out = readJSON(path.join(OUT_DIR, scene.id + '.json'));
      if (!out) continue;
      for (const rec of out.subScenes) {
        const errs = validateQa(scene, rec, { qaPairs: rec.qaPairs })
          .concat(validateLang({ vocabulary: rec.vocabulary, patterns: rec.patterns }, rec.qaPairs.map((q) => [q.triggerText, ...q.followUps.map((f) => f.text)].join(' ')).join(' ')))
          .concat(validatePractice({ questions: questionsBySub.get(rec.id) || [] }, rec.qaPairs, null));
        if (errs.length) { bad++; console.error('✗ ' + rec.id + '：' + errs.join('；')); }
      }
    }
    console.log('校验完成，不合格环节：' + bad);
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
    fs.writeFileSync(path.join(OUT_DIR, sceneId + '.json'), JSON.stringify({
      sceneId,
      sceneName: b.scene.name,
      generatedAt: new Date().toISOString(),
      model: MODEL,
      subScenes: b.subScenes,
    }, null, 2), 'utf-8');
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

main().catch((e) => { console.error(e); process.exit(1); });
