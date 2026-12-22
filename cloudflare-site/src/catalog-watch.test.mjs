import {updateSources} from './catalog-watch.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
const a='https://def111.ycnapi.com/api/',b='https://def001.ycnapi.com/api/'
let state
const storage={transaction:fn=>fn({get:()=>state,put:(_,v)=>{state=v}})}
const run=(version,sources)=>updateSources(storage,'https://example.org/feed',async()=>Response.json({version,sources}))
test('initial config, change, duplicates, and rollback protection',async()=>{
  assert.equal(await run(1,[a]),true)
  assert.equal(await run(2,[b,a]),true)
  assert.equal(await run(2,[a]),false)
  assert.equal(await run(1,[a]),false)
  assert.deepEqual(state.sources,[b,a])
})
for(const [i,bad] of [[],[a,a],[a+'?key=x'],['https://bad.example/api/'],[a.replace('https','http')],[null],['x'.repeat(9000)],['https://x.ycnapi.com.evil.com/api/']].entries())
 test('reject invalid source list '+i,async()=>{
   const prior=state
   await assert.rejects(run(3,bad))
   assert.equal(state,prior)
 })
test('provider outage retains previous value',async()=>{
 const prior=state
 await assert.rejects(updateSources(storage,'https://example.org/feed',async()=>new Response('',{status:503})))
 assert.equal(state,prior)
})
