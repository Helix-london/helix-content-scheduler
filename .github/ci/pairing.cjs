'use strict'
const assert = require('node:assert/strict')
const ts = require('typescript')
const fs = require('node:fs')
const vm = require('node:vm')
const mapped = new Map()
const fakeTime = { now: () => time }
let time = 1000, profiles = 0
function load(name) {
  const path = 'libraries/nestjs-libraries/src/' + name + '.ts'
  const js = ts.transpileModule(fs.readFileSync(path, 'utf8'), {compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true
  }}).outputText
  const exports = {}
  vm.runInNewContext(js, { exports, process: {env:{}}, Date:fakeTime, require(id) {
    if(!mapped.has(id)) throw Error('Unexpected module')
    return mapped.get(id)
  }}, {timeout:2000, contextCodeGeneration:{strings:false,wasm:false}})
  mapped.set('@gitroom/nestjs-libraries/'+name, exports)
  return exports
}
mapped.set('crypto',{randomInt:require('node:crypto').randomInt})
mapped.set('ioredis',class { constructor(){throw Error('External storage refused')} })
mapped.set('node-telegram-bot-api',class {
  async getChat(id){profiles++; return {id, title:'Fictional team'}}
})
mapped.set('@gitroom/nestjs-libraries/integrations/social.abstract',{SocialAbstract:class {}})
mapped.set('dayjs',()=>({add(){return this},unix(){return 0}}))
mapped.set('mime',{})
mapped.set('striptags',{})
load('services/make.secure.id')
const {ioRedis:db}=load('redis/redis.service')
const {TelegramProvider}=load('integrations/social/telegram.provider')
async function verify(){
  const app=new TelegramProvider()
  const start=await app.generateAuthUrl()
  const {state,codeVerifier}=start
  assert.equal(state.length,17)
  assert.equal(codeVerifier.length,10)
  assert.equal(await db.get('telegramLogin:'+state),codeVerifier)
  const pairing='telegramPending:'+codeVerifier
  assert.equal(await db.get(pairing),state)
  assert.equal(await db.set(pairing,'other','EX',600,'NX'),null)
  time+=3600001
  assert.equal(await db.getdel(pairing),null)
  assert.equal(await db.getdel('telegramLogin:'+state),null)
  const b=await app.generateAuthUrl()
  const params={codeVerifier:b.codeVerifier,code:'-77'}
  const key='telegramPair:'+params.codeVerifier
  assert.equal(await app.authenticate(params),'No chat found')
  await db.set(key,'-78','EX',60,'NX')
  assert.equal(await app.authenticate(params),'No chat found')
  assert.equal(profiles,0)
  await db.set(key,params.code,'EX',60,'NX')
  const results=await Promise.all(Array.from({length:24},()=>app.authenticate(params)))
  assert.equal(profiles,1)
  assert.equal(results.filter(x=>x==='No chat found').length,23)
  const got=results.find(x=>x!=='No chat found')
  assert.equal(got.id,params.code)
  assert.equal(got.picture,'')
  assert.equal(await app.authenticate(params),'No chat found')
  console.log('PASS pending, expiry, mismatch, profile isolation and 24 concurrent claims')
}
verify().catch(()=>{console.error('Synthetic checks failed');process.exitCode=1})
