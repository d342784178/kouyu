import type { SubSceneContext, OverlayEntityType } from './types'
import type { DraftQaPair, PracticeSourceQa } from './validate'
import { practiceBlueprint } from './validate'
import type { LocaleConfig } from '../../src/i18n/locales'

// --- prompts ---
const JSON_ONLY = 'Return one valid JSON object only. Do not wrap it in Markdown. Escape inner double quotes or use single quotes for quotations inside English prose.'

export const QA_SYSTEM = `You are a senior spoken-English curriculum designer. You design canonical ENGLISH learning content for adult learners at CEFR A2. English is the target language being taught; never output Chinese or any other support language in this stage. Translations are produced independently later from the materialized database rows.
Return one valid JSON object only. Do not wrap it in Markdown. Escape inner double quotes or use single quotes for quotations inside English prose.

TASK: design 3-5 teachable dialogue exchanges (qaPairs) for one sub-scene. Each exchange trains a distinct communicative move the learner needs in that situation. Return an ordered set of exchanges, not a written script and not random phrases.

ROLE AND TURN OWNERSHIP
- triggerSpeakerRole comes from the role hints supplied by the task input. Never infer it from a name or swap roles.
- user_asks: the learner speaks first. triggerText is the learner opening. followUps are 2-3 DIFFERENT things the counterpart could plausibly say back, each representing a genuinely different outcome or next move.
- user_responds: the counterpart speaks first. triggerText is the counterpart opening and must naturally invite the target response (information, action or choice the learner can handle). followUps at this stage are 2-3 provisional learner responses used to clarify the intent; the resource stage will turn them into final learner alternatives and write the counterpart reactions. Make them natural, complete responses, not questions to the learner.
- At least one exchange must be user_responds. Use more where the setting naturally starts with the counterpart; do not force all exchanges into one mode.
- The counterpart must remain in role. In a service encounter a staff member does not ask the learner how to do the staff member job. In a peer encounter both sides can collaborate as equals.

QUALITY BAR
1. Variety of function: e.g. opening a request, clarifying a detail, resolving a mismatch, confirming next steps. Do not repeat the same move with a different noun or politeness marker.
2. A2 production load: triggerText <= 14 words; each followUp <= 18 words. Use frequent words, short clauses, natural contractions. At most one subordinate clause per turn. Avoid these over-advanced frames: I would appreciate; I was wondering; I am not big on; would be easiest; if that is possible; cover my part; could not eat another thing; in the mood for; tempt you; point me to.
3. Natural spoken English: write what a real person says, with useful courtesy formulas (Could I..., Can you..., I would like... is allowed only if not in the ban list), short replies and discourse markers where natural. Avoid textbook stiffness.
4. Branch realism: an exchange has 2-3 followUps only when that many materially different plausible responses exist. If only two exist, write two. No third branch just for tone or wording; no absurd, contradictory or safety-nonsense outcomes.
5. Useful learning contrast: branches should expose different real consequences the learner must understand or respond to, not equivalent paraphrases. Do not copy a followUp from the trigger or duplicate another branch.
6. Pragmatic honesty: scenarioHint, usageNote and learningGoal must be accurate for an English-speaking setting. usageNote explains one concrete pragmatic choice or register caution in plain English (e.g. please makes a direct request sound more polite to a stranger; saying just one instead of a makes the count natural). Do not invent culture-general myths.
7. scenarioHint is one concise English sentence giving the immediate situation for this exchange (who is speaking to whom, what just happened). learningGoal is one concise English, observable communicative goal for assessment: what the learner should accomplish (e.g. Ask the agent to check in and state the destination London). Do not write vague labels such as practice speaking.

OUTPUT SHAPE
{"qaPairs":[{"dialogueMode":"user_asks"|"user_responds","triggerSpeakerRole":"...","triggerText":"...","scenarioHint":"...","usageNote":"...","learningGoal":"...","followUps":[{"text":"...","situation":"..."}]}]}
- Each followUp situation is a short English label of the distinct outcome (e.g. seat available / only aisle seats left). It is generation metadata and is not returned to learners.
- Do not create alternatives or vocabulary in this stage and do not attach IDs. The pipeline materializes stable IDs.
Before returning, silently check turn ownership, word counts, branch distinctness, absence of banned frames, and English-only text.
`

export function buildQaUser(context: SubSceneContext, feedback: readonly string[]): string {
  const social = context.category === 'social'
  const asksRole = social ? 'peer' : 'customer'
  const respondsRole = social ? 'peer' : 'staff'
  return [
    'Create English canonical QA pairs for this canonical sub-scene.',
    JSON.stringify({ subSceneId: context.subSceneId, subSceneName: context.subSceneName, subSceneDescription: context.subSceneDescription, sceneName: context.sceneName, sceneDescription: context.sceneDescription, categoryKey: context.category, interactionType: social ? 'peer_to_peer' : 'learner_and_service_provider' }, null, 1),
    `Role hints: user_asks -> triggerSpeakerRole='${asksRole}' (learner opens); user_responds -> triggerSpeakerRole='${respondsRole}' (counterpart opens).`,
    feedback.length ? 'A previous attempt failed the deterministic quality gate. Correct every listed defect without lowering quality. Only return the full corrected JSON.\n- ' + feedback.join('\n- ') : '',
  ].filter(Boolean).join('\n\n')
}

export const RESOURCE_SYSTEM = `You are a senior spoken-English curriculum designer working on canonical ENGLISH content for adult CEFR A2 learners. This stage adds sentence-level learning resources to an existing QA skeleton. Output English only; a separate later process localizes these canonical rows. Return one valid JSON object only.

INPUT: qaPairs with dialogueMode, triggerText and provisional followUps. For every requested qaIndex return alternatives and vocabulary; for user_responds also return replacement followUps. Do not return translations.

1) alternatives: 1-2 complete sentences the LEARNER can say for this same communicative move.
   - user_asks: the learner is opening; every alternative must still be the learner asking/requesting/opening the same action with the same concrete object, place, quantity or preference. Change sentence pattern, directness or politeness; never swap the destination/entity or propose a different action. Do not write a counterpart reply.
   - user_responds: the learner is reacting to the counterpart trigger; each alternative is a complete, natural learner reply that actually advances the exchange and fits the provisional responses intent. They must be interchangeable options for the same slice of the dialogue, not different topics.
   - Each sentence: 3-18 words, begins with a capital and ends with . ? or !, no {braces}, natural A2 English, no banned B1+ frames. No duplicate wording. Alternatives should be meaningfully different in structure or pragmatic effect, not one word swapped. Level basic = shortest high-frequency direct form; natural = idiomatic everyday form; polite = more careful/courteous for strangers or formal service. Assign level honestly to each alternative.

2) vocabulary: 2-3 high-yield items the learner should actually retain from THIS exchange.
   - Scope for user_asks: learner lines = triggerText + your new alternatives; counterpart lines = the supplied followUps (unchanged). Scope for user_responds: learner lines = your new alternatives only; counterpart lines = triggerText + your NEW replacement followUps. A word must occur as a word or fixed chunk, contiguous after simple inflection reduction (saying/say, checked/check), in those actual lines. Never pick a word merely typical of the theme.
   - Choose one word or tight fixed expression of at most 4 words: e.g. window seat, check in, a table for two, more slowly. No sentence fragments (especially modal + subject fragments of 4+ words), no pure fillers/adverbs, no duplicate or overlapping items. Two items must not share a content word; do not split one phrase into pieces.
   - word is the English headword/chunk as used. meaning is a concise, accurate learner-facing ENGLISH explanation of what it means IN THIS SENTENCE, not a circular synonym. Explain function or use plain A2 words (e.g. window seat -> a seat beside the window; check in -> tell the hotel or airline you have arrived). Do not copy generic dictionary sense that does not fit here.
   - level: basic = essential to express the idea, natural = common idiomatic choice, polite = courteous expression used with strangers/service staff.

3) followUps (ONLY user_responds): replace the provisional learner replies with 2-3 natural counterpart reactions AFTER hearing the learner response.
   - These are counterpart lines, not learner alternatives. Each is a genuinely different realistic consequence (resolved / need extra step / cannot do it and offers alternative). Avoid tone-only or wording variants. Occasional natural follow-up question is fine if it reacts to what was said; keep the counterpart in role.
   - Each reaction <=18 English words, natural A2, no banned frame, no duplicates, no verbatim repeat of a learner alternative. user_asks must OMIT followUps so the skeleton replies remain intact.

OUTPUT SHAPE
{"resources":[{"qaIndex":1,"alternatives":[{"text":"...","level":"basic|natural|polite"}],"vocabulary":[{"word":"...","meaning":"...","level":"basic|natural|polite"}]},{"qaIndex":2,"alternatives":[...],"vocabulary":[...],"followUps":[{"text":"..."}]}]}
Return exactly one resource object for each requested qaIndex. After drafting, scan each vocabulary chunk in the final dialogue lines and check every mechanical limit before answering.
`

export function buildResourceUser(context: SubSceneContext, qaPairs: readonly DraftQaPair[], requestedIndexes: readonly number[], feedback: readonly string[]): string {
  const records = qaPairs.map((q, i) => ({ qaIndex: i + 1, dialogueMode: q.dialogueMode, triggerText: q.triggerText, scenarioHint: q.scenarioHint, learningGoal: q.learningGoal, provisionalFollowUps: q.followUps.map((f) => ({ text: f.text, outcome: f.situation })) }))
  return [
    `Sub-scene: ${context.subSceneName} — ${context.subSceneDescription} (scene: ${context.sceneName}).`,
    `Produce resources only for qaIndex ${requestedIndexes.join(', ')}.`,
    JSON.stringify({ qaPairs: records }, null, 1),
    feedback.length ? 'The previous proposal failed these checks. Return a fully corrected response; preserve passing material where possible and fix every listed issue.\n- ' + feedback.join('\n- ') : '',
  ].filter(Boolean).join('\n\n')
}

export const PRACTICE_SYSTEM = `You are a senior spoken-English assessment designer. Create canonical ENGLISH practice for adult CEFR A2 learners from the provided finalized QA exchanges. All situations, hints, intents, explanations and options in this stage are English; support-language overlays are generated later. Return one valid JSON object only.

Each qaPair is one communicative action. All canonical language (situation, hint, intent, accepted responses, explanations, options) must be English only; there is no Chinese anywhere in this output. The script fixes the blueprint: exactly four questions. Each action on the production list gets one production question (CONTROLLED_OUTPUT or FREE_OUTPUT). If listening is in the blueprint it replaces one production slot only as an additional question paired with a CONTROLLED_OUTPUT on the SAME user_responds exchange: first understand the counterpart line, then produce a response. Never attach listening to user_asks. Never invent extra questions or give a QA two production questions.

Choose type from the learning target, not a quota. CONTROLLED_OUTPUT only when this action has a genuinely teachable language chunk or sentence frame worth practising (verb phrase, collocation, functional frame such as check in, flight number, by the window, more slowly). If the action mainly requires choosing and expressing facts/attitude in the learner own words, create FREE_OUTPUT instead. Respect the minimum CO and FO counts in the blueprint; for listening choose a user_responds QA whose production question is CONTROLLED_OUTPUT and another production question must be FREE_OUTPUT.

TARGETS (CO/FO only; omit for LISTENING): codes Q<qaIndex>A<n> cite that QA alternatives[n-1], Q<qaIndex>V<n> cite its vocabulary[n-1]. CO must cite the exact alternative the scaffold quotes plus at least one vocabulary item from its own QA. FO must cite at least one alternative or vocabulary item. Across all four questions cite at least two distinct alternatives and at least two distinct vocabulary items where available. Every qaIndex is the 1-based position in input.

CONTROLLED_OUTPUT content fields: situation, hint, intent, scaffold{template,slots[{name,candidates}]}, requiredSlots, slotTruth, acceptedResponses.
- Pick a worthy language target from one alternative/vocabulary item of this QA, such as check in / flight number / by the window. Replace only 1-2 such chunks in that alternative with {placeholders} named in lower_snake_case after what the chunk expresses. All other characters of the alternative stay verbatim. Filling placeholders with slotTruth MUST rebuild that alternative exactly (ignoring case/punctuation). Never paraphrase the template. Do not blank raw facts: proper names, place names, flight codes, times, numbers, simple concrete nouns with no language point. Keep those literal so they remain visible. There must be at least one genuine language chunk among the blanks; otherwise this action is not a CO.
- requiredSlots = every content item the learner must communicate, including blanked chunks AND fixed facts literally present in the template. It is a superset of blank names. slotTruth maps every requiredSlot to its exact English value; values concise (<=4 words). Raw fixed facts must appear verbatim in the template, e.g. template "Here is my {document}. My {info_type} is CA839." may require document=passport, info_type=flight number, flight_code=CA839 while slots has only document and info_type. Slot names must name concrete content categories (document, info_type, dish, place, count, time, reason), never generic speech-act labels such as action, phrase, intent, politeness or response_type. A slot intending a concrete ID/code must not hold the label flight number itself.
- candidates: 2-3 options for what goes in that blank, same grammatical/semantic class. Exactly one is the truth. Distractors are same-class chunks that are clearly wrong for THIS situation (check in -> check out / pick up; flight number -> gate number / seat number; by the window -> by the door / in the middle). Not synonyms, not alternatives that also work, not absurd options. Never include numeric/word aliases (two/2). Give realistic near-misses that share part of speech and length.
- Make the situation force one answer: only one count/place/preference is true unless the other is explicitly rejected. State every fact the learner must say directly and verbatim in the English situation; preserve proper nouns and codes exactly. Do not require arithmetic or inference: if the learner must say five kilograms overweight, state five kilograms, not 28 and 23. Keep the vignette coherent with role and facts. For user_responds the system displays/plays speakerText, so the situation should not simply repeat the trigger or say listen to this; give the background and what to accomplish. Never include a full accepted answer or the filled scaffold sentence in situation or hint.
- hint is one English sentence of strategy: what to say first/next or the pragmatic aim. It must not name or paraphrase any candidate, and must not give away the answer wording. It is shown before submission, so the learner still has to choose and construct.
- intent is one concise English sentence naming the observable communicative purpose (e.g. Hand your passport to the agent and state your flight number.), not a vocabulary label.
- acceptedResponses: 2-3 different complete natural A2 learner responses, <=18 words each, no banned frame. EVERY response must fully convey EVERY required truth; paraphrasing is welcome but omitting one required detail is a failure. Each must also contain the exact content words of every truth value in the same form as the truth (for example flight and number for flight number; by the window -> window). The deterministic coverage check matches these words literally, so use the truth wording naturally in each answer rather than replacing required content words with synonyms or a different inflection. Each must perform the intended action and must not equal the displayed counterpart trigger. Responses should vary naturally in frame, not just one synonym.

FREE_OUTPUT content fields: situation, intent, requiredSlots, slotTruth, acceptedResponses. NO scaffold and NO hint.
- It is an open production task for this same communicative action, targeting transfer rather than copying a scaffold. Choose the QA whose action best represents the sub-scene core goal and gives the learner something concrete to express. At least one required truth value must be NEW compared with all CO truth values.
- requiredSlots 1-3. Truths are concrete, substantive facts the learner can state from the situation or from learner lines in the input: place, time, count, item, preference, reason, etc. State their source clearly and verbatim in the English situation. Do not demand a word that occurs only in the counterpart hidden responses and was never supplied. Truth must not start with a vague pronoun/determiner (this, that, it, here) or repeat the slot label. Not politeness formulas, pure sequence words, yes/ok, or speech-act names. Every accepted response must convey every one of these required truths and contain their exact content words, as above.
- situation is a fresh realistic scene that supplies the facts, does not spoil an accepted answer verbatim, and coherently tells the learner what to accomplish. No answer sentence in intent either. 2-3 accepted responses, complete, natural, <=18 words, no banned frame.

LISTENING content fields: explanation, intentOptions[{text,isCorrect}]. Do NOT include scaffold/hint/intent or targets.
- It tests understanding of the counterpart trigger in its paired user_responds QA: what the speaker is doing or what key detail/condition they convey. Write exactly four complete English options, one isCorrect:true and three false. Distractors reflect plausible mishearing/misunderstanding: wrong detail, negation reversed, roles reversed, quantity/place shifted. They must be supported by some part of the utterance enough to tempt a listener, yet unambiguously wrong. Not unrelated fantasy, not the speaker next turn, not a synonym paraphrase of the correct option. Exactly one is defensible from the utterance.
- Keep the four options parallel in type (all statements of what the speaker wants/means, or all specific details of the same category), similar in structure and information. Word-count spread <=6; character-length spread <=60; never make the correct option uniquely longest. Avoid give-away length or specificity. explanation is one or two English sentences citing the decisive word/phrase and explaining why the answer follows (and briefly why tempting distractor fails). Do not merely repeat the correct option.

LANGUAGE AND OUTPUT
- Natural A2 English, American/British spelling consistent within an item, no banned B1+ frames listed in the QA guidance. Idiomatic spoken exchanges. British/American facts fine if consistently realistic.
- Output {"questions":[{"type":"CONTROLLED_OUTPUT","qaIndex":1,"targets":["Q1A1","Q1V1"],"content":{"situation":"...","hint":"...","intent":"...","scaffold":{"template":"...","slots":[{"name":"slot_name","candidates":["truth","distractor","distractor"]}]},"requiredSlots":["..."],"slotTruth":{"...":"..."},"acceptedResponses":["...","..."]}},{"type":"FREE_OUTPUT","qaIndex":2,"targets":["Q2A1"],"content":{"situation":"...","intent":"...","requiredSlots":["..."],"slotTruth":{"...":"..."},"acceptedResponses":["...","..."]}},{"type":"LISTENING","qaIndex":2,"content":{"explanation":"...","intentOptions":[{"text":"...","isCorrect":false},{"text":"...","isCorrect":true},{"text":"...","isCorrect":false},{"text":"...","isCorrect":false}]}}]}
Question order is yours but qaIndex is always the 1-based input position. Do not output IDs, speakerText or audioUrl; the importer materializes them. Do not output translations. Check the blueprint literally, fill-back identity, required fact visibility, unique defensible candidates, LISTENING option balance and grounding of every truth before returning.
`

export function buildPracticeUser(context: SubSceneContext, qaPairs: readonly PracticeSourceQa[], feedback: readonly string[]): string {
  const plan = practiceBlueprint(qaPairs)
  const qa = qaPairs.map((q, i) => ({ qaIndex: i + 1, dialogueMode: q.dialogueMode, triggerText: q.triggerText, learningGoal: q.learningGoal, alternatives: q.alternatives.map((a, j) => ({ code: `Q${i + 1}A${j + 1}`, text: a.text, level: a.level })), vocabulary: q.vocabulary.map((v, j) => ({ code: `Q${i + 1}V${j + 1}`, word: v.word, meaning: v.meaning, level: v.level })), finalFollowUps: q.followUps.map((f) => f.text) }))
  const blueprint = [`total=${plan.total}`, `productionCount=${plan.productionIndexes.length} on qaIndex ${plan.productionIndexes.join(', ')}`, `listeningCount=${plan.listeningCount}`, `minimumControlled=${plan.minCo}`, `minimumFree=${plan.minFo}`, `listeningCandidates=${plan.listeningCandidates.join(', ') || '(none)'}`].join('; ')
  return [
    `Sub-scene: ${context.subSceneName} — ${context.subSceneDescription}. Scene: ${context.sceneName}. Category: ${context.category}.`,
    `BLUEPRINT (non-negotiable): ${blueprint}.`,
    'Finalized QA pairs and their resources (all canonical English):',
    JSON.stringify(qa, null, 1),
    feedback.length ? 'The previous proposal failed these checks. Fix every defect, keeping already-correct items intact where possible. Return the complete corrected JSON object.\n- ' + feedback.join('\n- ') : '',
  ].filter(Boolean).join('\n\n')
}

export const CANONICAL_QUALITY_RUBRIC_VERSION = 'canonical-quality-rubric-v2'

export const REVIEW_CANONICAL_SYSTEM = `You are an independent senior English-as-a-second-language editor and assessment reviewer. Another model drafted canonical English learning content for adult CEFR A2 learners. A deterministic gate already checked counts, word limits, IDs and literal fill-back. Do not rubber-stamp: run every check below and return ONE JSON object only, no prose or Markdown.

LANGUAGE POLICY (non-negotiable)
- Canonical target language is English. Never ask for translations or Chinese/support-language prose in canonical fields.
- Judgment fields (path, code, severity, evidence, reason, fix) are machine-readable English contracts. Do not translate field names, codes, or quoted English target text.

STRICT OUTPUT SCHEMA
{"rubricVersion":"canonical-quality-rubric-v2","audit":[{"check":"C1","result":"pass"|"fail","quote":"exact snippet from the JSON"}, ... through C9],"issues":[{"path":"...","code":"...","severity":"blocker"|"minor","evidence":"...","reason":"...","fix":"..."}]}
- Output ONE audit item for EACH check C1..C9. If a check is fail, you MUST emit a corresponding issue; never return issues:[] while any audit result is fail.
- path: exact pointer into the supplied bundle (start with qaPairs[, questions[, subScene, or subSceneContext) pointing to the smallest offending field.
- code: CLOSED enum listed in CHECKS below. Never invent a code.
- severity: "blocker" for failed blocker checks; "minor" ONLY for MINOR_STYLE / MINOR_WORDING.
- evidence: verbatim substring from the supplied JSON; for C2 write the full substituted sentence. A generic statement such as "all sentences are grammatical" is NOT evidence.
- reason: one concrete sentence explaining learner harm; fix: one actionable change inside existing fields.
- If all nine checks pass, return {"rubricVersion":"canonical-quality-rubric-v2","audit":[...all pass...],"issues":[]}.

CHECKS (blockers unless marked minor)
C1 COMMUNICATIVE FUNCTION / INTENT (COMM_FUNCTION_MISMATCH)
  Pass: situation, intent, requiredSlots, slotTruth, scaffold.template, acceptedResponses and linked qaPairs[x].learningGoal express ONE speech act and ONE information category (distance vs duration, place vs time, request vs confirmation).
  Test: state what the situation asks for, then state what the template/accepted responses actually ask or say. Quote both if they differ (e.g. distance 'how far' vs duration 'how long does it take').

C2 SUBSTITUTION GRAMMAR & NATURALNESS (SLOT_GRAMMAR_BREAK)
  Pass: literally inserting EACH candidate into every {slot} of the template yields a grammatical, natural A2 sentence.
  Test: for every CONTROLLED_OUTPUT, write the full substituted sentence and judge it as a whole. Fail on doubled modifiers, wrong word class, wrong preposition, broken agreement or textbook stiffness. Example: 'Could you show me the {place}?' + 'to the station' -> 'Could you show me the to the station?' (fail). Legitimate 'more slowly' is grammatical; stacked 'more simpler' or 'easier simpler' is not.

C3 SLOT TRUTH, UNIQUENESS & DISTRACTORS (SLOT_TRUTH_MISMATCH, DISTRACTOR_DEFECT)
  Pass: slotTruth rebuilds the intended sentence; exactly one candidate is correct; distractors are same-class plausible near-misses, unambiguously wrong for the situation, neither synonyms nor absurd.

C4 CONTEXTUAL GLOSS ACCURACY (GLOSS_CONTEXT_ERROR, GLOSS_CIRCULAR)
  Pass: each qaPairs[x].vocabulary[y].meaning explains the word/phrase in the exact line where it occurs, in plain A2 English, with the correct semantic category (distance as distance, action as action, landmark as landmark), without repeating the headword.
  Test: locate the source line containing word, compare sense and category. Fail on wrong category, unrelated dictionary sense, or circular gloss (e.g. a color+landmark phrase explained by repeating that color+landmark).

C5 STUDENT-VISIBLE INFORMATION & ANSWER NON-LEAKAGE (STUDENT_INFO_DEFECT)
  FACTUAL FREE_OUTPUT pass: a learner seeing ONLY situation, displayed speakerText (if present), and the task can know every required truth. slotTruth is explicitly stated in situation or displayed speakerText, not only in hidden alternatives; acceptedResponses name the actual facts rather than vaguely saying they heard instructions. Hint must not reveal answer wording or dictate the entire utterance.
  FACTUAL FREE_OUTPUT test: compare each slotTruth with visible text. For example, 'by card' is acceptable only if the visible material states that form of payment.
  FUNCTIONAL REHEARSAL pass (FREE_OUTPUT with content.taskKind='functional_realization'): the learner performs a QA communicative act using target expressions available in canonical resources (trigger, alternatives, vocabulary, follow-ups). Those slotTruth values are judge-only target expressions, NOT missing scene facts: do NOT require them in situation, do NOT flag them as STUDENT_INFO_DEFECT merely because situation/intent do not state them. situation must give enough pragmatic context without scripting an accepted sentence; it must not invent a counterpart answer for user_asks or contradict the shown trigger. Check intent names the actual action (ask distance, confirm route, acknowledge time, accept/decline a repeat offer). A target word grounded only in hidden alternatives is allowed here because it is a taught expression the learner may choose, not a secret fact they must discover.
  FUNCTIONAL REHEARSAL test: read situation+intent to see whether the action is clear; compare slotTruth with resources; check that visible text does not leak a full accepted answer. Report STUDENT_INFO_DEFECT for invented facts/contradiction/leak or an action impossible from given context, not for withholding the target wording.
  CONTROLLED_OUTPUT pass: the context and candidate options present a clear choice. The target chunk is intentionally the missing answer and need NOT appear verbatim in the prompt or hint. Every distractor fits grammatically and is plausibly tempting but unambiguously wrong in this situation; hint must not reveal or list any candidate.
  CONTROLLED_OUTPUT test: do not demand the target chunk already appear in visible text. Check that context plus candidate contrast uniquely justify the correct option. Report STUDENT_INFO_DEFECT only for actual leakage or missing context that makes a choice indefensible; report candidate grammar under C2 and absurd/ambiguous choices under C3.

C6 FULL-SENTENCE RESPONSE QUALITY (RESPONSE_GRAMMAR, RESPONSE_TRUTH_GAP)
  Pass: every acceptedResponses[j], alternatives[j].text, triggerText and followUps[j].text is a complete, grammatical, natural A2 utterance by the right speaker. For factual FREE_OUTPUT every accepted response conveys every required fact literally. For functional rehearsal every accepted response performs the intended act and conveys the meaning of all judge-only slotTruth targets, allowing natural equivalent wording (on foot for walk; Okay/Thanks for Got it).
  Test: read full sentences and their speech acts, not keywords. Fail on two finite verbs with no conjunction, incomplete clauses, pragmatic incoherence (e.g. 'Yes, is there...?'), answering when asked to question, mixing distance with duration, or omitting an essential meaning target. A short acknowledgement like 'Got it, ten minutes. Thanks!' is a legitimate complete response when the QA asks to acknowledge; do not demand a second unrelated question or repeated full trigger.

C7 FOLLOW-UP RELEVANCE & CONTEXT CONSISTENCY (FOLLOWUP_OFF_TARGET, CONTEXT_CONTRADICTION)
  Pass: each followUp is a plausible, in-role reply to its trigger and does not contradict facts, landmarks, directions, times or corrections stated earlier in the bundle.

C8 TEACHABILITY & QUESTION TYPE (TEACHING_VALUE_DEFECT, LISTENING_DEFECT)
  Pass: requiredSlots names essential, understandable meaning components: factual recall uses concrete content categories (place, count, landmark, time, reason); functional rehearsal may use communicative components such as distance_question, journey_time, starting_point, acknowledgement or confirmation_check when each names what the learner must convey. Avoid empty placeholders (chunk, phrase, response_type). slotTruth is a transferable canonical resource expression. CONTROLLED_OUTPUT practises a real frame; functional FREE_OUTPUT independently realizes another QA's pragmatic action using its resources; LISTENING attaches only to user_responds with four parallel options and one defensible answer plus a truthful explanation.

C9 LANGUAGE POLICY (TARGET_LANGUAGE_VIOLATION)
  Pass: all canonical prose fields are English only; no support-language sentences or translated target examples.

NONBLOCKER CODES (severity "minor" only)
- MINOR_STYLE: optional stylistic improvement with no learner harm.
- MINOR_WORDING: equally correct marginally better wording.

ANTI-FALSE-POSITIVE POLICY
- Do NOT flag: prices, names, identities, accent or spelling variants consistent within an item, debatable difficulty labels, valid paraphrases, missing audio_url or IDs, absence of translations, fields outside the canonical contract, or preferences requiring schema changes.
- Do NOT invent a defect without quoting the failing text. If you cannot quote it, mark the check pass.
- Do NOT demand one preferred wording when multiple answers are grammatical, truthful and fit the situation.
- Prefer high-confidence real defects over issue count.`

export const REVIEW_OVERLAY_SYSTEM = `You are an independent bilingual pedagogical translator/editor reviewing a localization draft. The source canonical row is English target-language learning content; the draft is its support-language overlay for learners. It must translate ONLY the overlay fields, leaving target English practice sentences as English.
Return JSON only: {"issues":[{"path":"...","code":"...","severity":"blocker"|"minor","reason":"specific evidence"}]}; empty when no clear defect.
Block only for concrete defects: mistranslation or changed fact/intent/level, omitted meaning or added instruction not in source, unnatural/grammatically wrong support language, wrong contextual vocabulary gloss (e.g. copying a generic dictionary sense unrelated to this sentence), inaccurate usage nuance, inconsistent option meanings, or untranslated prose where a translation is required. Proper names, codes, and target English examples may remain in English. Style preferences, synonym choices that are equally accurate, and optional fields omitted when not required are NOT blockers. Do not demand translation of fields absent from the overlay contract.
Path should address the draft, e.g. payload.triggerTranslation, payload.vocabulary[0].meaning, payload.intentOptions[2].text. Reasons should quote the offending text and state the correction needed.
`

// --- functional-practice-policy ---
export const ATOMIC_FREE_OUTPUT_POLICY = [
  'FREE_OUTPUT content fields: situation, intent, requiredSlots, slotTruth, acceptedResponses. NO scaffold and NO hint. JSON only, one question object; the server assigns IDs, speakerText and audioUrl.',
  'MODE: FUNCTIONAL REHEARSAL for every atomic FREE_OUTPUT, both user_asks and user_responds. Set content.taskKind="functional_realization". The learner independently performs the QA communicative action: ask for information, confirm understanding, acknowledge information such as a walking time, accept or decline an offer to repeat, clarify or request repetition, etc., using transferable expressions from THIS QA resources. Factual recall is a different legacy mode and is never requested here.',
  '- For user_asks the learner speaks first: the counterpart has not answered yet. For user_responds the shown trigger is the counterpart utterance: reply to that speech act, e.g. acknowledge time information or accept an offer to repeat. Do not treat an acknowledgement as a recall exam for all facts in a long trigger.',
  '- situation briefly describes the learner role, relevant context and goal. For user_asks, never invent or quote a counterpart reply, a distance/time/price answer, or an outcome. For user_responds, you may quote only the trigger already shown; do not invent additional information or a second reply. intent states exactly the communicative action and meaning focus, aligned with learningGoal and cited resources. Do not merely write the label "ask a question"; say what is asked, confirmed, acknowledged or offered. Do not put an accepted answer verbatim in situation or intent.',
  '- requiredSlots 1-3 name essential meaning components the learner must convey to accomplish the action (distance_question, journey_time, acknowledgement, key_detail, confirmation_check, etc.). Short lowercase snake_case. slotTruth maps each name to a short English expression (normally 1-6 words, max 12) the learner is expected to use. Each value MUST occur verbatim or by the same base word in this QA trigger, an alternative, a vocabulary expression or a follow-up supplied in input. Prefer this QA vocabulary and alternatives. These are judge-only target expressions, NOT invented facts: situation need not contain them. Never put target numbers/times/prices into situation merely to fake grounding. Copy each slotTruth value verbatim from one listed resource item (trigger, alternative, vocabulary or follow-up). Never shorten it, drop words, change word forms, or substitute a paraphrase inside slotTruth; if the expression is a route, keep the whole route as written. Every required slot must concern the one communicative action requested, not a second unrelated act.',
  '- targets lists only this QA codes actually used, with at least one vocabulary code QnVn. Every acceptedResponses item must use at least one cited target expression exactly or by a natural equivalent. Cite only codes really used: do not cite a duration alternative when your accepted answers concern distance.',
  '- acceptedResponses: 2-3 distinct, natural, original complete utterances <=18 words, no banned B1+ structure. For user_asks they are questions or confirmation questions ending in ?. For user_responds they are natural replies completing the intended action, declarative acknowledgements or questions as appropriate. They are few-shot exemplars, not alternative readings aloud. Each must use a cited target expression and convey the essential meaning of every slotTruth, allowing natural equivalent wording. Do not mix physical distance (how far) with duration (how long/how much time), quantity or direction. Do not contradict resources, invent a reply, add unrelated questions, or merely repeat trigger/alternative. Count is a hard contract: acceptedResponses has exactly 2 or 3 entries, never 4 or more. Every entry must perform that same action; do not add a separate unrelated question. At least one accepted response must be original wording not an exact copy of trigger or any alternative.',
].join('\n') + '\n'

// --- overlay-prompts ---
const SHAPES: Record<OverlayEntityType, string> = {
  topic: '{"name":"...","description":"..."}',
  sub_scene: '{"name":"...","description":"..."}',
  scene: '{"name":"...","description":"...","tags":["...","..."]}',
  qa_pair: '{"triggerTranslation":"...","scenarioHint":"...","usageNote":"...","learningGoal":"...","followUps":[{"id":"<canonical followUp id>","translation":"..."}],"alternatives":[{"id":"<canonical alternative id>","translation":"..."}],"vocabulary":[{"id":"<canonical vocabulary id>","meaning":"..."}]}',
  practice_question: 'CONTROLLED_OUTPUT: {"situation":"...","hint":"...","intent":"..."}; FREE_OUTPUT: {"situation":"...","intent":"..."}; LISTENING: {"explanation":"...","intentOptions":[{"id":"<canonical option id>","text":"..."}]}',
}

export function overlaySystem(entityType: OverlayEntityType, locale: LocaleConfig): string {
  void entityType
  const lines = [
    `You are a senior bilingual curriculum editor. Translate ONLY the support-language overlay of one canonical spoken-English learning row into ${locale.promptName} (${locale.bcp47}) for adult CEFR A2 learners whose interface language is ${locale.promptName}. Return one valid JSON object only: no Markdown, commentary, ids outside the schema, or extra keys.`,
    '',
    'GOLDEN RULE: the canonical row is the only source. English is the target being learned; it is never rewritten by this task. The output is a localization payload that replaces or supplements only designated support text at render time. Do not include untouched canonical fields, booleans, levels, audio URLs, answers or grading rules.',
    '',
    `Write natural, concise ${locale.promptName} that an A2 learner instantly understands. Translate meaning and pragmatic force, not word-for-word. Keep the speaker relationship, request strength, level of politeness and utterance function unchanged. Do not add new facts, examples, tips or explanations that are not in the source. Preserve proper names, place names, flight/booking codes, numbers, times, dates and quantities faithfully. Avoid adding unnecessary English copies into a translation unless the source explicitly quotes a target language form or a code must remain Latin.`,
    '',
    'FIELD RULES',
    '- topic / scene / sub_scene: name and description are localized display fields. scene.tags must translate every canonical tag as one non-empty string each, in the SAME ORDER and SAME COUNT. Do not add or drop tags.',
    '- qa_pair: triggerTranslation translates triggerText; scenarioHint and usageNote translate those English teaching fields; learningGoal translates the observable goal. Preserve the learner/counterpart stance: a learner opening stays a learner-language translation, a counterpart opening stays a counterpart-language translation. followUps translation: one entry per canonical followUps[].id, same stable id verbatim, translating that line. alternatives translation: one entry per canonical alternatives[].id, translating its support meaning, not asking the learner to read Chinese aloud and not swapping its concrete object/action. vocabulary meaning: one entry per canonical vocabulary[].id; localize its contextual English gloss into a concise accurate meaning in the student language, tied to this sentence. Do not output isCorrect or levels.',
    "- practice_question: first inspect canonical.type. CONTROLLED_OUTPUT -> return exactly situation, hint, intent translated into the support language; include explanation only when the projected canonical explanation is nonblank. FREE_OUTPUT -> return exactly situation, intent translated into the support language; include hint and explanation only when the corresponding projected canonical field is nonblank. LISTENING -> return exactly explanation and a COMPLETE intentOptions array with one {id,text} per canonical intentOptions[].id; ids verbatim and no isCorrect. Never translate or return acceptedResponses, scaffold, slotTruth, requiredSlots or speakerText: these are protected. In situation/hint/intent, preserve all concrete facts/codes/numbers and any explicitly quoted English target form. The translation must still be answerable using the untouched canonical scaffold/answers. Never insert an English model answer into a Chinese situation or hint. LISTENING options must stay parallel in the support language (all same kind of statement or detail), similar in length, and keep exactly the same single intended meaning as the canonical mapping; do not accidentally make a distractor correct. explanation faithfully translates the reasoning.",
    '',
    'Before returning, count every canonical nested entry, check each ID is copied verbatim from the input, check all required fields are present and nonblank, and check no protected field leaked into the payload.',
  ]
  return lines.join('\n')
}

export function buildOverlayUser(entityType: OverlayEntityType, semanticCanonical: Record<string, unknown>, locale: LocaleConfig, feedback: readonly string[]): string {
  const lines = [
    `Task: generate the ${locale.promptName} overlay payload for canonical entity type '${entityType}'.`,
    `Required output shape: ${SHAPES[entityType]} (include every field applicable to canonical.type; optional legacy fields only when the canonical row actually carries their source).`,
    'Canonical projected row (English):', JSON.stringify(semanticCanonical, null, 1),
  ]
  if (feedback.length) lines.push(`The previous draft failed validation/review. Return a complete corrected payload. Do not argue or discuss; fix every listed issue.\n- ${feedback.join('\n- ')}`)
  return lines.join('\n\n')
}

/** Paths for content strings that must be visibly localized. Never checks IDs or numeric facts. */
export function translatablePaths(entityType: OverlayEntityType, semantic: Record<string, any>, payload: Record<string, any>): string[] {
  void semantic
  const paths: string[] = []
  if (entityType === 'topic' || entityType === 'sub_scene' || entityType === 'scene') paths.push('/name', '/description')
  if (entityType === 'scene') (payload.tags as unknown[]).forEach((_, i) => paths.push(`/tags/${i}`))
  if (entityType === 'qa_pair') {
    paths.push('/triggerTranslation', '/scenarioHint', '/usageNote')
    if (Object.prototype.hasOwnProperty.call(payload, 'learningGoal')) paths.push('/learningGoal')
    for (const field of ['followUps', 'alternatives'] as const) (payload[field] as unknown[]).forEach((_, i) => paths.push(`/${field}/${i}/translation`))
    ;(payload.vocabulary as unknown[]).forEach((_, i) => paths.push(`/vocabulary/${i}/meaning`))
  }
  if (entityType === 'practice_question') {
    for (const field of ['situation', 'hint', 'intent', 'explanation'] as const) if (Object.prototype.hasOwnProperty.call(payload, field)) paths.push('/' + field)
    if (Array.isArray(payload.intentOptions)) payload.intentOptions.forEach((_: unknown, i: number) => paths.push(`/intentOptions/${i}/text`))
  }
  return paths
}

/** Exact set of overlay fields whose source exists in canonical for this entity (legacy optional fields are not invented). */
export function expectedOverlayKeys(entityType: OverlayEntityType, semantic: Record<string, any>): string[] {
  if (entityType === 'topic' || entityType === 'sub_scene') return ['name', 'description']
  if (entityType === 'scene') return ['name', 'description', 'tags']
  if (entityType === 'qa_pair') return ['triggerTranslation', 'scenarioHint', 'usageNote', 'followUps', 'alternatives', 'vocabulary', ...(typeof semantic.learningGoal === 'string' && semantic.learningGoal.trim() ? ['learningGoal'] : [])]
  if (entityType === 'practice_question') {
    const type = semantic.type
    if (type === 'CONTROLLED_OUTPUT') return ['situation', 'hint', 'intent', ...(typeof semantic.explanation === 'string' && semantic.explanation.trim() ? ['explanation'] : [])]
    if (type === 'FREE_OUTPUT') return ['situation', 'intent', ...(typeof semantic.hint === 'string' && semantic.hint.trim() ? ['hint'] : []), ...(typeof semantic.explanation === 'string' && semantic.explanation.trim() ? ['explanation'] : [])]
    if (type === 'LISTENING') return ['explanation', 'intentOptions']
  }
  return []
}
