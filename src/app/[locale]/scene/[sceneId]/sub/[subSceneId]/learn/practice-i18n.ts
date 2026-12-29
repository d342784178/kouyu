/**
 * 练习页的「学习者可读标签」多语言适配层。
 *
 * 所有展示文案都由调用方传入的 `t`（practice 命名空间）驱动，不按 locale 分支：
 * 槽位标识符 → 消息键是语言无关的映射；英文界面同样用 practice.slots
 * 打标签（它代表目标语言内容，而非需要被隐藏的 support 字段），
 * 任意新增 locale 只需提供对应的 practice.json 翻译。
 * 多义词（side / position 指方向）按真值判语境。
 */
export type PracticeTranslator = (key: string, values?: Record<string, string | number>) => string

export interface PracticeCopy {
  /** 给学习者看的槽位名；词表不认识时为 null（调用方据此隐藏或换占位）。 */
  slotLabelForLearner: (slot: string, value?: string) => string | null
  /** 句型支架的空位名：未收录时按位置说「第 N 个空」。 */
  scaffoldSlotLabel: (slot: string, index: number, value?: string) => string
  /** 结果页用来区分同题型题目的要点名；未收录的直接丢弃。 */
  knownSlotLabels: (slots: string[], truth?: Record<string, string>) => string[]
  /** 判定理由里的实现词清洗。 */
  humanizeJudgeText: (text: string) => string
}

/** slot 标识符（题库实际产出）→ practice.slots 的消息键名。 */
const SLOT_KEY: Record<string, string> = {
  name: 'name',
  number: 'partySize',
  people: 'partySize',
  party_size: 'partySize',
  seat_type: 'seatPreference',
  seat: 'seatPreference',
  seating_preference: 'seatPreference',
  seat_number: 'seatNumber',
  seat_area: 'seatArea',
  time: 'arrivalTime',
  date: 'date',
  dish: 'dish',
  drink: 'drink',
  phone: 'phone',
  purpose: 'purpose',
  allergy: 'allergy',
  allergen: 'allergen',
  note: 'note',
  count: 'count',
  place: 'place',
  location: 'location',
  position: 'location',
  destination: 'destination',
  city: 'city',
  final_city: 'finalCity',
  transfer_city: 'transferCity',
  stopover_city: 'stopoverCity',
  direction: 'direction',
  ingredient: 'ingredient',
  main: 'mainDish',
  main_dish: 'mainDish',
  second_course: 'mainDish',
  side: 'sideDish',
  first_course: 'firstCourse',
  first_item: 'firstItem',
  second_item: 'secondItem',
  no_more_items: 'noMoreItems',
  menu: 'menu',
  language: 'language',
  doneness: 'doneness',
  spice_tolerance: 'spiceTolerance',
  best_item: 'bestItem',
  dish_attribute: 'dishAttribute',
  spice_level: 'spiceLevel',
  document: 'document',
  flight_number: 'flightNumber',
  bag_count: 'bagCount',
  weight: 'weight',
  claim_location: 'claimLocation',
  info_type: 'infoType',
  speed: 'speed',
  transport: 'transport',
  travel_mode: 'transport',
  manner: 'manner',
  service: 'service',
  fee: 'fee',
  duration: 'duration',
  payment_method: 'paymentMethod',
  reference_object: 'referenceObject',
  landmark: 'referenceObject',
  sights: 'sights',
  stop: 'stop',
  line_info: 'lineInfo',
  turn_direction: 'turnDirection',
  building: 'building',
  machine: 'machine',
  item_description: 'itemDescription',
  task: 'task',
  request: 'request',
  repetition_request: 'repetitionRequest',
  word_type: 'wordType',
  action_1: 'action1',
  action_2: 'action2',
  confirmation_phrase: 'confirmationPhrase',
  question_type: 'questionType',
  focus: 'focus',
  '状态表达': 'statusExpression',
  '请求方式': 'requestStyle',
}

/** 与 practice-guidance 的 CONTEXTUAL_LABEL 同一条规则：side / position 指着方向时是「哪一侧」。 */
const DIRECTIONAL_VALUE = /^(on\s+|at\s+)?(the\s+)?(left|right|corner|north|south|east|west)\b/i

/** 判定理由里可能出现的实现词 → practice.judge 消息键（单次扫描替换，避免二次替换）。 */
const JUDGE_TERM_PATTERN = /slotTruth\s*中的信息|slotTruth|requiredSlots|missingSlots|槽位|场景信息|必答信息|缺失信息/gi
const JUDGE_TERM_KEY: Record<string, string> = {
  'slottruth中的信息': 'judge.cleanScenarioDetails',
  slottruth: 'judge.cleanScenarioDetails',
  requiredslots: 'judge.cleanRequired',
  missingslots: 'judge.cleanMissing',
  槽位: 'judge.cleanDetail',
  场景信息: 'judge.cleanScenarioDetails',
  必答信息: 'judge.cleanRequired',
  缺失信息: 'judge.cleanMissing',
}

export function createPracticeCopy(t: PracticeTranslator): PracticeCopy {
  const labelFor = (slot: string, value?: string): string | null => {
    const trimmed = (value ?? '').trim()
    if ((slot === 'side' || slot === 'position') && trimmed && DIRECTIONAL_VALUE.test(trimmed)) {
      return t('slots.whichSide') || null
    }
    const key = SLOT_KEY[slot]
    return key ? t(`slots.${key}`) || null : null
  }

  return {
    slotLabelForLearner: labelFor,
    scaffoldSlotLabel: (slot, index, value) => labelFor(slot, value) ?? t('slots.blankN', { index: index + 1 }),
    knownSlotLabels: (slots, truth) =>
      slots.map((slot) => labelFor(slot, truth?.[slot])).filter((label): label is string => !!label),
    // 只在判定理由里出现实现词时才替换；普通译文原样返回，替换词由当前目录提供。
    humanizeJudgeText: (text) =>
      text
        ? text.replace(JUDGE_TERM_PATTERN, (match) => {
            const key = JUDGE_TERM_KEY[match.toLowerCase().replace(/\s+/g, '')]
            return key ? t(key) : match
          })
        : '',
  }
}
