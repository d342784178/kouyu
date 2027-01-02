/** 三维额度维度（client-safe 类型，唯一声明处；P-15 避免多处重复声明与类型循环）。 */
export type QuotaDimension = 'llmTokens' | 'ttsChars' | 'asrSeconds'
