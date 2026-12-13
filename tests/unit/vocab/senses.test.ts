import { describe, expect, it } from 'vitest'
import { splitSenses } from '@/lib/vocab/senses'

describe('splitSenses', () => {
  it('按真实换行拆成多条义项', () => {
    expect(splitSenses('n. 预订\n保留')).toEqual(['n. 预订', '保留'])
  })

  it('字面量反斜杠 n 也拆开（ECDICT 库里两种形态并存）', () => {
    expect(splitSenses('n. 游泳, 漂浮\\nvi. 游泳, 游')).toEqual(['n. 游泳, 漂浮', 'vi. 游泳, 游'])
  })

  it('字面量反斜杠 r 反斜杠 n 也拆开', () => {
    expect(splitSenses('a\\r\\nb')).toEqual(['a', 'b'])
  })

  it('两种形态混用', () => {
    expect(splitSenses('a\\nb\nc')).toEqual(['a', 'b', 'c'])
  })

  it('去掉空行与首尾空白', () => {
    expect(splitSenses('  a  \n\n  b ')).toEqual(['a', 'b'])
  })

  it('空值返回空数组', () => {
    expect(splitSenses(null)).toEqual([])
    expect(splitSenses(undefined)).toEqual([])
    expect(splitSenses('')).toEqual([])
  })
})
