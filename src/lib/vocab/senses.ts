/**
 * 把 本地化释义拆成义项列表（L0，纯函数）。
 *
 * 为什么需要这个函数：词典释义字段（canonical definition / 本地化 meaning）里，义项分隔符有两种形态——
 * 真实换行 \n，以及**字面量反斜杠 n**（数据是从 CSV 导入的，转义在某一环没被还原）。
 * 实测库里两种都存在，同一行里也可能混用。
 * 只按真实换行拆，词卡上就会看到一整行 "n. 游泳, 漂浮\nvi. 游泳, 游"，
 * 用户读到的是一串带反斜杠的乱码，而不是两条释义。
 */
export function splitSenses(meaning: string | null | undefined): string[] {
  if (!meaning) return []
  return meaning
    // 字面量 \n 与 \r\n 都先还原成真实换行，再统一拆分
    .replace(/\\r\\n|\\n/g, '\n')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
}
