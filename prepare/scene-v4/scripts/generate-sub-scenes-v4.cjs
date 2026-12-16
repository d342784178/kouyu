'use strict';
/**
 * V4/V5 子场景生成脚本（正式脚本）
 *
 * prompt 与检查器来自 .temp/v5-travel-v4.cjs（经 daily_001 与 travel_055 两场景验证）。
 * 用法：
 *   node prepare/scene-v4/scripts/generate-sub-scenes-v4.cjs --spec <spec.json> [--out <dir>] [--concurrency N]
 *   node prepare/scene-v4/scripts/generate-sub-scenes-v4.cjs --spec <spec.json> --dry-run [--out <dir>]
 *   node prepare/scene-v4/scripts/generate-sub-scenes-v4.cjs --spec <spec.json> --only=travel_055_sub_1
 * 环境变量：V4_API_BASE / V4_API_TOKEN / V4_MODEL（默认 claude-opus-5）
 *
 * 检查器执行 §4.8 的结构与硬约束校验；语义判定交由下游 LLM（§4.10）。
 * 输出独立目录，不覆盖现有 V5 数据，需人工审核后再决定接入方式。
 */
const fs = require('fs');
const path = require('path');
const BASE = process.env.V4_API_BASE || 'https://ai.lfree.org/bot/mjgm9Q4QvekE/v1';
const TOKEN = process.env.V4_API_TOKEN || '';
const MODEL = process.env.V4_MODEL || 'claude-opus-5';
const argv = process.argv.slice(2);
function arg(name, def) { const i = argv.indexOf('--'+name); return i>=0 ? (argv[i+1]||'') : def; }
const args = {
  spec: arg('spec',''),
  out: arg('out','prepare/scene-v4/data/sub-scenes-v4'),
  concurrency: Math.max(1, Number(arg('concurrency','3'))||3),
  checkDir: arg('check',''),
  dry: argv.includes('--dry-run')
};
const ONLY = argv.find(a=>a.startsWith('--only='))?.slice(7) || null;
const OUTDIR = args.out;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

const SYSTEM='你是资深英语口语教学内容设计师，服务对象是 CEFR A2 的中国英语学习者。你只输出 JSON，不输出任何解释。';
const BAN='禁止出现这些 B1+ 结构：I would appreciate、I was wondering、I am not big on、would be easiest、if that is possible、cover my part、couldn\'t eat another thing、in the mood for、tempt you、point me to。';
const SCHEMA={subScene:{id:'',title:'',scenarioType:'',targetLevel:'A2',estimatedMinutes:10,
 sceneFacts:{},
 task:{outcome:'',successCriteria:[{id:'',description:'',required:true}]},
 communicationMoves:[{id:'',purpose:'',evaluation:{intent:'single_function_snake_case',requiredSlots:[]},
   partnerPrompts:[{text:'',style:'full'},{text:'',style:'reduced'},{text:'',style:'reordered'}],
   acceptedResponses:[{text:'',register:'neutral'},{text:'',register:'polite'}],
   branches:[{condition:'',acceptedResponses:[{text:'',register:'neutral'}]}]}],
 languageResources:{vocabulary:[{word:'',meaning:''}],
   patterns:[{template:'',slots:[{name:'',candidates:['']}],level:'basic',prosody:'Could I have / the chicken curry, / please?'}]},
 interactionLayer:{backchannels:[''],confirmationChecks:[''],hesitation:['']},
 contingencies:[{condition:'',partnerLine:'',expectedResponse:'',outcome:''}],
 variations:[''],
 repairStrategies:[{trigger:'',expressions:['']}]}};
const EXAMPLE=JSON.stringify({id:'provide_reservation_name',purpose:'说出预订姓名，让服务员找到订单',evaluation:{intent:'provide_name',requiredSlots:['name']},partnerPrompts:[{text:'May I have the name on the reservation?',style:'full'},{text:'Name on the booking?',style:'reduced'},{text:'For the booking, what name is it under?',style:'reordered'}],acceptedResponses:[{text:'It is under Chen.',register:'neutral'},{text:'Yes, the booking is under Chen.',register:'neutral'},{text:'Chen, please. Sorry to keep you waiting.',register:'polite'}],branches:[]},null,2);

function buildUser(t,avoid,feedback){
 const qa=t.qa.map(q=>'  ['+q[0]+'] '+q[1]+'  → 原话术: '+JSON.stringify(q[2])).join('\n');
 const out={...SCHEMA, subScene:{...SCHEMA.subScene, scenarioType:t.type, sceneFacts:t.facts}};
 const lines=['把真实语料改写成一份 v4 子场景数据，用于教 A2 学习者完成一次真实口语任务。',
  '【子场景】'+t.name+' / 类型 '+t.type,
  '【任务结果】'+t.outcome,
  '【场景事实 sceneFacts，所有回答必须与之一致】'+JSON.stringify(t.facts,null,2),
  '【动作列表：数量与 id 必须严格一致，顺序不变，不得增删】'+JSON.stringify(t.moves),
  '【真实语料】\n'+qa,
  '',
  '【教学红线】',
  '1. 一个动作只做一个交际功能：evaluation.intent 用 snake_case，禁止 "confirm_or_correct"、"accept_or_decline" 这类含 or 的复合意图。需要「接受/拒绝」「确认/更正」两条路径时，主路径放 acceptedResponses，另一条放 branches（每条 branch 有中文 condition 和自己的 acceptedResponses），不要混在同一组里。',
  '2. 难度与礼貌分开标：acceptedResponses 只标 register=neutral|polite，不要再用 basic/natural/polite 当难度。所有句子按 A2 写：每条回答 ≤12 个英文单词、≤1 个从句。polite 不是更长更正式，而是顾客对服务人员的降级说法：Could/Would you…, please、I am afraid…、Excuse me、May I…；polite 句同样 ≤12 词。'+BAN,
  '3. 每个动作至少 3 条 acceptedResponses，其中至少 1 条 neutral、至少 1 条 polite；同一动作内所有回答的数字、姓名、菜品必须与 sceneFacts 一致，不允许出现 two/four/three 这类互相矛盾的事实。',
  '4. partnerPrompts 是听力变体，不是同义改写：每个动作固定 3 条，style 分别是 full（完整问法）、reduced（≤6 词的口语缩减，如 Window or inside?）、reordered（换信息顺序或带干扰项）。三条都要 ≤12 词，且彼此措辞明显不同（不能只是换一个词）。',
  '5. 词汇必须落地：languageResources.vocabulary 给 3–5 个词，每个词必须在本子场景的 acceptedResponses、partnerPrompts 或 patterns 模板里逐字出现（大小写不限）。不要给装饰性词汇。',
  '6. 句型三档齐全：patterns 至少 4 条，level 分别是 basic/natural/polite 且三档各至少 1 条；每条 template 的 {slot} 必须与 slots[].name 完全一致，且把 candidates 任意值代入后必须是语法正确的完整句（注意单复数与冠词，如 {count} more people 而不是 person）；每条给 prosody，用 / 标意群。',
  '7. 互动层必填：interactionLayer 给 ≥2 个 backchannels（Right. / Okay.）、≥2 个 confirmationChecks（So you mean…? / So that is…, right?）、≥1 个 hesitation（Well… / Let me see…）。',
  '8. 至少 1 个真实障碍：contingencies 给 condition（中文，如「靠窗位已满」）、partnerLine（英文，对方的话，≤12 词）、expectedResponse（英文，学习者应对，≤12 词）、outcome（中文，任务是否完成）。',
  '9. repairStrategies 至少 2 组：trigger 用中文写本场景真实会发生的卡点，且必须能在本场景找到对应（数字听错、某个词不懂、语速太快、口音、背景噪音、对方省略太多）。expressions 给 2–3 条针对性英语修复句，≤12 词；不要每组都写「听不清/不明白」，也不要写本场景不会出现的故障。',
  '10. variations 至少 2 个中文情境标签，只写外部条件（如「靠窗位已满」「招牌菜售罄」），不写学习者偏好、不含台词、不参与评测。',
  '11. 中文用于 purpose/condition/outcome/trigger/meaning；英文用于 partnerPrompts、acceptedResponses、patterns、backchannels、confirmationChecks、hesitation、contingencies 的英文台词。title 用中文。',
  '11b. 若类型为 INITIATING（学习者先开口）：acceptedResponses 是学习者发起该动作的说法；partnerPrompts 必须是对方听完后给出的回应，必须承接【真实语料】followUps 里的具体信息（路线、距离、地标、替代方案），full/reduced/reordered 是同一回应的完整/缩减/改序三种说法。不要写对方主动询问 "Are you looking for the …?"。',
  '11c. polite 表示语用更得体，可用 Excuse me / Pardon me / Sorry / May I / Could you / Would you / I am afraid / Thank you / Take care；禁止仅靠句尾 please 或把 neutral 句原样加 Excuse me 前缀凑数，不要生硬堆 please。',
  '12. 只输出一个 JSON 对象。',
  '',
  '【一个动作的质量样板（照这个水平写，但不得复用其中句子）】\n'+EXAMPLE,
  '',
  '【输出结构】',JSON.stringify(out,null,2)];
 if(avoid&&(avoid.patterns.length||avoid.triggers.length)) lines.push('','【本课已用，禁止重复】','句型：'+JSON.stringify(avoid.patterns),'修复卡点：'+JSON.stringify([...new Set(avoid.triggers)]));
 if(feedback&&feedback.length) lines.push('','【上一版未通过质检，必须逐条修正】','- '+feedback.join('\n- '));
 return lines.join('\n');
}
function extract(text){const s=text.indexOf('{'),e=text.lastIndexOf('}');if(s<0||e<=s)return null;try{return JSON.parse(text.slice(s,e+1));}catch(err){return null;}}
const str=x=>typeof x==='string'?x:(x&&x.text)||'';
const wc=s=>(String(s).match(/[A-Za-z']+/g)||[]).length;
const norm=s=>String(s||'').toLowerCase().replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim();
const tokSet=s=>new Set(norm(s).split(' ').filter(Boolean));
function jac(a,b){const A=tokSet(a),B=tokSet(b);if(!A.size||!B.size)return 0;let i=0;for(const x of A)if(B.has(x))i++;return i/(A.size+B.size-i);}
const BANLIST=['i would appreciate','i was wondering','i am not big on','would be easiest','if that is possible','cover my part',"couldn't eat another thing",'in the mood for','tempt you','point me to'];
const STOP=new Set(['this','that','with','from','have','your','they','them','then','there','here','what','when','where','which','about','would','could','should','will','just','very','really','some','sure','okay','thank','thanks','please','help','looking','need','want','find','tell','know','more','like','well','much','many','does','did','are','was','were','has','had','can','you','our','the','and','for','not','all','out','now','take','make','been','being']);
function check(obj,t){
 const errs=[];
 if(!obj||!obj.subScene)return ['缺少 subScene'];
 const ss=obj.subScene, ms=ss.communicationMoves||[];
 if(ms.length!==t.moves.length)errs.push('动作数必须 '+t.moves.length+'，实际 '+ms.length);
 if(JSON.stringify(ms.map(m=>m.id))!==JSON.stringify(t.moves))errs.push('动作 id/顺序必须等于 '+JSON.stringify(t.moves));
 const coreText=[];
 for(const m of ms){
  for(const a of (m.acceptedResponses||[])) coreText.push(str(a));
  for(const p of (m.partnerPrompts||[])) coreText.push(str(p));
  for(const b of (m.branches||[])) for(const a of (b.acceptedResponses||[])) coreText.push(str(a));
 }
 const sceneLower=coreText.join(' \n ').toLowerCase();
 for(const m of ms){
  const intent=(m.evaluation&&m.evaluation.intent)||'';
  if(!/^[a-z0-9_]+$/.test(intent))errs.push('['+m.id+'] intent 需 snake_case');
  if(/_or_|_and_/.test(intent))errs.push('['+m.id+'] intent 不能是复合功能：'+intent);
  const ar=(m.acceptedResponses||[]).map(str).filter(Boolean);
  const regs=(m.acceptedResponses||[]).map(a=>a&&a.register).filter(Boolean);
  if(ar.length<3)errs.push('['+m.id+'] 至少 3 条 acceptedResponses');
  if(!regs.includes('neutral'))errs.push('['+m.id+'] 缺 neutral 档');
  if(!regs.includes('polite'))errs.push('['+m.id+'] 缺 polite 档');
  for(const a of ar){
   if(wc(a)>12)errs.push('['+m.id+'] 超过 12 词：'+a);
   if(BANLIST.some(b=>a.toLowerCase().includes(b)))errs.push('['+m.id+'] 含 B1+ 结构：'+a);
  }
  const politeMarker=/\b(could|would|please|thank|thanks|pardon|excuse|may i|sorry|afraid|take care|glad)\b/i;
  const politeResponses=(m.acceptedResponses||[]).filter(x=>x&&x.register==='polite').map(str);
  const neutralTexts=(m.acceptedResponses||[]).filter(x=>x&&x.register==='neutral').map(str);
  for(const a of politeResponses){
   if(!politeMarker.test(a)) errs.push('['+m.id+'] polite 缺语用降级表达：'+a);
   if(/^\s*please\b/i.test(a) || (/\bplease\s*$/i.test(a) && wc(a)<=8 && !/\b(could|would|excuse|sorry|may i|pardon|afraid|thank)\b/i.test(a))) errs.push('['+m.id+'] polite 仅靠 please 凑数：'+a);
   const bare=norm(a).replace(/\b(excuse me|pardon me|sorry|please|could you|would you|may i|thank you|thanks|i am afraid|take care)\b/g,'').replace(/\s+/g,' ').trim();
   if(bare && neutralTexts.some(n=>n===bare||n.includes(bare)||bare.includes(n))) errs.push('['+m.id+'] polite 只是中性句加礼貌前缀：'+a);
  }
  const pp=(m.partnerPrompts||[]);
  if(pp.length!==3)errs.push('['+m.id+'] partnerPrompts 必须 3 条（full/reduced/reordered）');
  const styles=new Set(pp.map(p=>p&&p.style));
  for(const s of ['full','reduced','reordered']) if(!styles.has(s)) errs.push('['+m.id+'] 缺 partnerPrompt style='+s);
  const ppTexts=pp.map(str).filter(Boolean);
  for(const s of ppTexts){ if(wc(s)>12)errs.push('['+m.id+'] partnerPrompt 超 12 词：'+s); if(BANLIST.some(b=>s.toLowerCase().includes(b)))errs.push('['+m.id+'] partnerPrompt 含 B1+：'+s); }
  if(ppTexts.length>=3){
   if(!ppTexts.some(s=>wc(s)<=6))errs.push('['+m.id+'] 需要一条 ≤6 词的缩减问法');
   // INITIATING 的 partnerPrompts 本就是同一回应的 full/reduced/reordered 变体，
   // 内容必然高度重合；相似度检查只适用于 RESPONDING 的对方问句变体。
   if(t.type!=='INITIATING') for(let i=0;i<ppTexts.length;i++)for(let j=i+1;j<ppTexts.length;j++){
    const A=tokSet(ppTexts[i]),B=tokSet(ppTexts[j]);
    const subset=[...A].every(x=>B.has(x))||[...B].every(x=>A.has(x));
    if(!subset && jac(ppTexts[i],ppTexts[j])>0.66) errs.push('['+m.id+'] 三条问法太像（同义改写）：'+ppTexts[i]+' / '+ppTexts[j]);
   }
  }
 }
 if(t.type==='INITIATING'){
  const followTokens=new Set();
  for(const q of t.qa) for(const f of (q[2]||[])) for(const w of norm(f).split(' ')) if(w.length>3&&!STOP.has(w)) followTokens.add(w);
  const allPartner=[]; for(const m of ms) for(const p of (m.partnerPrompts||[])) allPartner.push(str(p));
  const pTokens=new Set(norm(allPartner.join(' ')).split(' ').filter(w=>w.length>3&&!STOP.has(w)));
  if(![...pTokens].some(w=>followTokens.has(w))) errs.push('INITIATING partnerPrompts 整体未承接原语料 followUps 的具体信息');
 }
 const vocab=(ss.languageResources&&ss.languageResources.vocabulary)||[];
 if(vocab.length<3||vocab.length>5)errs.push('vocabulary 需 3–5 条，实际 '+vocab.length);
 for(const v of vocab){ const w=String(v.word||'').toLowerCase().trim(); if(!w)errs.push('vocabulary 空词'); else if(!sceneLower.includes(w))errs.push('词汇未在回答/问法中出现：'+v.word); }
 const pats=(ss.languageResources&&ss.languageResources.patterns)||[];
 if(pats.length<4)errs.push('patterns 至少 4 条');
 const plv=new Set(pats.map(p=>p&&p.level));
 for(const l of ['basic','natural','polite']) if(!plv.has(l)) errs.push('patterns 缺 '+l+' 档');
 for(const p of pats){
  if(!p||!String(p.prosody||'').includes('/'))errs.push('pattern 缺 prosody 意群标注');
  const ph=[...String(p.template||'').matchAll(/\{([\w]+)\}/g)].map(x=>x[1]);
  const sl=(p.slots||[]).map(s=>s&&s.name);
  if(ph.sort().join(',')!==sl.sort().join(','))errs.push('句型占位与 slots 不一致：'+p.template);
  for(const c of (p.slots||[]).flatMap(s=>s.candidates||[])){
   const inst=String(p.template).replace(/\{[\w]+\}/g,c);
   if(/\b(two|three|four|five|six|\d+)\s+(more\s+)?persons?\b/i.test(inst)&&!/people/i.test(inst))errs.push('句型语法错：'+inst);
   if(/\ba\s+(one|a|an)\b/i.test(inst))errs.push('句型冠词错：'+inst);
  }
 }
 const il=ss.interactionLayer||{};
 if((il.backchannels||[]).length<2)errs.push('interactionLayer.backchannels 需 ≥2');
 if((il.confirmationChecks||[]).length<2)errs.push('interactionLayer.confirmationChecks 需 ≥2');
 if((il.hesitation||[]).length<1)errs.push('interactionLayer.hesitation 需 ≥1');
 const cs=ss.contingencies||[];
 if(cs.length<1)errs.push('contingencies 需 ≥1 个真实障碍');
 for(const c of cs){ if(!c.condition||!/[\u4e00-\u9fa5]/.test(c.condition))errs.push('contingency.condition 需中文'); if(!c.partnerLine||!c.expectedResponse||!c.outcome)errs.push('contingency 字段不全'); if(wc(c.partnerLine)>12||wc(c.expectedResponse)>12)errs.push('contingency 英文超 12 词'); }
 const vs=ss.variations||[];
 if(vs.length<2||vs.some(v=>/^[A-Za-z]/.test(v)))errs.push('variations 需 ≥2 个中文标签');
 const rp=ss.repairStrategies||[];
 if(rp.length<2)errs.push('repairStrategies 需 ≥2 组');
 const triggers=rp.map(r=>String(r.trigger||''));
 for(const r of rp){
  if(!/[\u4e00-\u9fa5]/.test(String(r.trigger||'')))errs.push('repair.trigger 需中文');
  const ex=(r.expressions||[]).filter(Boolean);
  if(ex.length<2)errs.push('repair 组需 ≥2 条表达');
  for(const e of ex){ if(wc(e)>12)errs.push('repair 表达超 12 词：'+e); if(BANLIST.some(b=>e.toLowerCase().includes(b)))errs.push('repair 表达含 B1+：'+e); }
 }
 if(new Set(triggers).size!==triggers.length)errs.push('repair.trigger 重复');
 const genericCount=triggers.filter(x=>/听不清|语速|噪音|口音/.test(x)).length;
 if(genericCount>1)errs.push('最多 1 组泛化触发（听不清/语速/噪音），其余必须针对本场景');
 if(rp.length>=2&&!triggers.some(x=>vocab.some(v=>x.toLowerCase().includes(String(v.word||'').toLowerCase()))||/[A-Za-z]{3,}/.test(x)||/\d/.test(x)))errs.push('repair 需至少 1 组与本场景具体事物绑定（写出本场景词汇或英文听辨点）');
 if(!/[\u4e00-\u9fa5]/.test(String(ss.title||'')))errs.push('title 需中文');
 return [...new Set(errs)];
}
async function gen(t,avoid){
 let feedback=null;
 for(let a=1;a<=5;a++){
  try{
   const t0=Date.now();
   const r=await fetch(BASE+'/chat/completions',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+TOKEN},body:JSON.stringify({model:MODEL,stream:true,temperature:0,max_tokens:32000,messages:[{role:'system',content:SYSTEM},{role:'user',content:buildUser(t,avoid,feedback)}]})});
   if(r.status!==200){console.log('  ['+t.key+'] retry'+a+' HTTP '+r.status+' ms='+(Date.now()-t0));await sleep(15000);continue;}
   let text='',reason=0,fin='';const dec=new TextDecoder();let buf='';const rd=r.body.getReader();
   for(;;){const {value,done}=await rd.read();if(done)break;if(Date.now()-t0>420000){try{rd.cancel();}catch(e){}break;}buf+=dec.decode(value,{stream:true});let nl;while((nl=buf.indexOf('\n'))>=0){const ln=buf.slice(0,nl).trim();buf=buf.slice(nl+1);if(!ln.startsWith('data:'))continue;const d=ln.slice(5).trim();if(d==='[DONE]')continue;try{const j=JSON.parse(d);const c=j.choices&&j.choices[0];const delta=c&&c.delta||{};if(typeof delta.content==='string')text+=delta.content;if(delta.reasoning_content)reason+=delta.reasoning_content.length;if(c&&c.finish_reason)fin=c.finish_reason;}catch(e){}}}
   console.log('  ['+t.key+'] done ms='+(Date.now()-t0)+' content='+text.length+' reason='+reason+' fin='+fin);
   const obj=extract(text);
   if(!obj){console.log('  ['+t.key+'] retry'+a+' JSON 失败 len='+text.length+' head='+text.replace(/\s+/g,' ').slice(0,100));await sleep(3000);continue;}
   const errs=check(obj,t);
   if(!errs.length)return {ok:true,obj,attempt:a};
   console.log('  ['+t.key+'] attempt'+a+' 质检 '+errs.length+' 项未过：'+errs.slice(0,3).join(' | '));
   feedback=errs.slice(0,10); await sleep(1500);
  }catch(e){console.log('  ['+t.key+'] retry'+a+' ERR '+e.message.slice(0,80));await sleep(8000);}
 }
 return {ok:false};
}

async function main(){
  const specFile = args.spec || args.checkDir;
  if(!specFile) throw new Error('必须传 --spec <task-spec.json>（校验模式可传 --check <dir>）');
  const spec = JSON.parse(fs.readFileSync(specFile,'utf8'));
  const tasks = (spec.subScenes||[]).filter(t=>!ONLY || t.key===ONLY);

  if(args.dry || args.checkDir){
    const checkRoot = args.checkDir || OUTDIR;
    for(const t of tasks){
      const p = path.join(checkRoot, t.key+'.json');
      if(!fs.existsSync(p)){ console.log('MISSING '+p); continue; }
      const errs = check(JSON.parse(fs.readFileSync(p,'utf8')), t);
      console.log('CHECK '+t.key+' -> '+(errs.length ? errs.length+' 项: '+errs.join(' | ') : 'PASS'));
    }
    return;
  }
  if(!TOKEN) throw new Error('请设置 V4_API_TOKEN');
  fs.mkdirSync(OUTDIR,{recursive:true});
  const avoid={patterns:[],triggers:[]};
  const results=new Map();
  let cursor=0;
  async function worker(){
    while(cursor<tasks.length){
      const t=tasks[cursor++];
      console.log('GEN '+t.key);
      const r=await gen(t,avoid);
      results.set(t.key,r.ok);
      if(r.ok){
        const ss=r.obj.subScene;
        for(const p of ((ss.languageResources||{}).patterns)||[]) avoid.patterns.push(String(p.template||''));
        for(const rp of ss.repairStrategies||[]) avoid.triggers.push(String(rp.trigger||''));
        try{fs.mkdirSync(OUTDIR,{recursive:true});fs.writeFileSync(path.join(OUTDIR,t.key+'.json'),JSON.stringify(r.obj,null,2));}
        catch(e){console.log('SAVE ERR '+e.message);}
      }
      console.log('@@@'+JSON.stringify({key:t.key,type:t.type,ok:r.ok,attempt:r.attempt||0}));
    }
  }
  await Promise.all(Array.from({length:Math.min(args.concurrency,tasks.length)},()=>worker()));
  const ok=[...results.values()].filter(Boolean).length;
  console.log('DONE '+ok+'/'+tasks.length+' -> '+OUTDIR);
}
if(require.main===module){
  main().catch(e=>{console.error('FATAL '+e.stack);process.exit(1)});
}
module.exports={ check, buildUser, extract, gen, SYSTEM, SCHEMA };
