import { describe,expect,it } from 'vitest'
import { exhausted,freshFor,remaining,type Credit } from './credits'
const row: Credit={provider:'ChatGPT',kind:'used',value:10,total:10,spaceId:'a',seenAt:50}
describe('credit routing',()=>{
  it('matches the correct service and Space only for recent zeroes',()=>{
    expect(exhausted([row],'ChatGPT','a',51)).toBe(true)
    expect(exhausted([row],'Claude','a',51)).toBe(false)
    expect(exhausted([row],'ChatGPT','b',51)).toBe(false)
    expect(exhausted([row],'ChatGPT','a',50+freshFor)).toBe(false)
    expect(exhausted([row],'ChatGPT','a',49)).toBe(false)
  })
  it('never guesses a balance from a lone used value',()=>{
    expect(remaining({...row,total:null})).toBeNull()
    expect(remaining({...row,kind:'remaining',total:null,value:1.5})).toBe(1.5)
  })
})
