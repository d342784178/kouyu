import type { LlmClient } from '../../../prepare/scene-v6/llm'
import type { SubSceneContext } from '../../../prepare/scene-v6/types'

/** Deterministic, hand-built model output for tests only; never sent to a live model or written to the DB. */
export const HOTEL_CONTEXT: SubSceneContext = {
  subSceneId: 'travel.hotel.test_sub_1', subSceneName: 'Hotel check-in', subSceneDescription: 'Check in at the hotel and choose how to pay.',
  sceneId: 'travel.hotel.test', sceneName: 'Hotels & Accommodation', sceneDescription: 'Ask for help with rooms, reservations and payment.', category: 'travel',
}

export const QA_PROPOSAL = { qaPairs: [
  { dialogueMode: 'user_asks', triggerSpeakerRole: 'customer', triggerText: 'Can I check in now?', scenarioHint: 'You arrive at the hotel reception and want your room now.', usageNote: 'Use check in when you tell the hotel that you have arrived.', learningGoal: 'Ask the receptionist to check you in.', followUps: [{ text: 'Sure. May I see your passport?', situation: 'The receptionist asks for identification' }, { text: 'Of course. What name is the booking under?', situation: 'The receptionist needs the booking name' }] },
  { dialogueMode: 'user_responds', triggerSpeakerRole: 'staff', triggerText: 'Would you like to pay by card?', scenarioHint: 'You have finished your meal and the server offers to take a card payment.', usageNote: 'Would you like... is a polite offer. Answer yes or no, then say how you want to pay.', learningGoal: 'Accept an offer to pay by card.', followUps: [{ text: 'Certainly. Please tap your card here.', situation: 'The card machine works' }, { text: 'Sure. Here is the card machine.', situation: 'The server shows you the reader' }] },
  { dialogueMode: 'user_asks', triggerSpeakerRole: 'customer', triggerText: 'Could we have the bill, please?', scenarioHint: 'You finish a meal with friends and want to settle the bill.', usageNote: 'Have the bill is natural in a restaurant. Please makes the request more polite.', learningGoal: 'Politely ask the server for the bill.', followUps: [{ text: 'Of course. I will bring it right away.', situation: 'The server brings the bill' }, { text: 'Sure. Would you like to pay together or separately?', situation: 'The server asks how to split the payment' }] },
] }

export const RESOURCE_PROPOSAL = { resources: [
  { qaIndex: 1, alternatives: [{ text: 'I would like to check in, please.', level: 'natural' }, { text: 'Could I check in at this desk, please?', level: 'polite' }], vocabulary: [{ word: 'check in', meaning: 'tell the hotel you have arrived', level: 'basic' }, { word: 'passport', meaning: 'an identity document with your photo that you use for travel', level: 'natural' }] },
  { qaIndex: 2, alternatives: [{ text: 'Yes, I would like to pay by card.', level: 'natural' }, { text: 'Sure, I will pay by card.', level: 'basic' }], followUps: [{ text: 'Great. Please tap your card on the machine.' }, { text: 'Sorry, our card machine is not working. You need to pay in cash.' }], vocabulary: [{ word: 'pay by card', meaning: 'use a bank card to pay for something', level: 'basic' }, { word: 'would you like', meaning: 'a polite way to offer something', level: 'polite' }] },
  { qaIndex: 3, alternatives: [{ text: 'Can we get the bill, please?', level: 'basic' }, { text: 'Could you bring the bill, please?', level: 'polite' }], vocabulary: [{ word: 'bill', meaning: 'the paper showing how much you must pay for a meal', level: 'basic' }, { word: 'right away', meaning: 'very soon, without waiting', level: 'natural' }] },
] }

export const PRACTICE_PROPOSAL = { questions: [
  { type: 'CONTROLLED_OUTPUT', qaIndex: 1, targets: ['Q1A1', 'Q1V1'], content: { situation: 'You arrive at the hotel with your booking. The receptionist is free and you want your room now.', hint: 'Say what you want to do now that you have arrived at the hotel.', intent: 'Tell the receptionist you have arrived and ask to check in.', scaffold: { template: 'I would like to {arrival_action}, please.', slots: [{ name: 'arrival_action', candidates: ['pay by card', 'check in', 'check out'] }] }, requiredSlots: ['arrival_action'], slotTruth: { arrival_action: 'check in' }, acceptedResponses: ['I would like to check in, please.', 'Could I check in at this desk, please?'] } },
  { type: 'CONTROLLED_OUTPUT', qaIndex: 2, targets: ['Q2A1', 'Q2V1'], content: { situation: 'You have finished your meal. The server is holding a card reader and asks how you would like to pay. Accept the card offer.', hint: 'Say yes to the way the server offered to settle the bill.', intent: 'Accept the offer and say you want to pay by card.', scaffold: { template: 'Yes, I would like to {payment_method}.', slots: [{ name: 'payment_method', candidates: ['pay by card', 'pay in cash', 'write a check'] }] }, requiredSlots: ['payment_method'], slotTruth: { payment_method: 'pay by card' }, acceptedResponses: ['Yes, I would like to pay by card.', 'Sure, I would like to pay by card.'] } },
  { type: 'LISTENING', qaIndex: 2, content: { explanation: 'The server offers card payment by asking if you would like to pay by card. He is not asking you to leave, wait or hand over your card.', intentOptions: [{ text: 'The speaker offers a way to pay.', isCorrect: true }, { text: 'The speaker asks you to leave.', isCorrect: false }, { text: 'The speaker asks for your card.', isCorrect: false }, { text: 'The speaker wants you to wait.', isCorrect: false }] } },
  { type: 'FREE_OUTPUT', qaIndex: 3, targets: ['Q3A1'], content: { situation: 'You are at a restaurant with two friends. You have finished your meal and want to split the bill separately. Ask the server for separate bills.', intent: 'Ask the server for separate bills so you can pay separately.', requiredSlots: ['payment_split'], slotTruth: { payment_split: 'separately' }, acceptedResponses: ['Could we pay separately, please?', 'Can we each pay separately?'] } },
] }

export const QA_ZH = {
  triggerTranslation: '你好，我想办理入住。', scenarioHint: '你刚到酒店前台，想现在入住房间。', usageNote: 'check in 表示告诉酒店你已经到达并办理入住。', learningGoal: '请前台帮你办理入住。',
  followUps: [{ id: 'fu_1', translation: '当然。可以出示你的护照吗？' }, { id: 'fu_2', translation: '好的。请问预订用的是哪个名字？' }],
  alternatives: [{ id: 'alt_1', translation: '你好，我想办理入住。' }, { id: 'alt_2', translation: '请问我可以在这个柜台办理入住吗？' }],
  vocabulary: [{ id: 'vocab_1', meaning: '办理入住；到达酒店后登记并领取房间。' }, { id: 'vocab_2', meaning: '护照；出国旅行时用来证明身份的证件。' }],
}

export function scriptedClient(model: string, responses: (Record<string, unknown> | Error)[], reviewer = false): LlmClient & { requests: Parameters<LlmClient['complete']>[0][] } {
  const requests: Parameters<LlmClient['complete']>[0][] = []; let index = 0
  return { model, reviewer, requests, async complete(request) { requests.push(request); const next = responses[index++]; if (next === undefined) throw new Error('UNEXPECTED_MODEL_CALL ' + index); if (next instanceof Error) throw next; return next } }
}
