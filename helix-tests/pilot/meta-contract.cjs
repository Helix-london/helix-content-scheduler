const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const { mergeEvents } = require('../../libraries/inbox/merge-events.cjs');

// Load production provider methods without booting Nest, registering tools or contacting Meta.
const root = path.resolve(__dirname, '../..');
const imports = new Map();
const decorator = () => () => {};
function load(file) {
  const source = path.join(root, file);
  const mod = new Module(source);
  mod.require = name => {
    if (name === 'crypto') return require('node:crypto');
    if (imports.has(name)) return imports.get(name);
    if (name.endsWith('.decorator')) return { Rules: decorator, Tool: decorator, AutomationAction: decorator, DashboardFunction: decorator };
    // An unused integration must fail if a new code path tries to call it.
    return {};
  };
  const { outputText } = ts.transpileModule(fs.readFileSync(source, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, experimentalDecorators: true },
  });
  mod._compile(outputText, source);
  return mod.exports;
}
imports.set('@gitroom/helpers/utils/has.extension', load('libraries/helpers/src/utils/has.extension.ts'));
imports.set('@gitroom/nestjs-libraries/integrations/social.abstract', {
  SocialAbstract: class { assetBoolean(v) { return v === true || v === 'true'; } },
});
const base = 'libraries/nestjs-libraries/src/integrations/social/';
const facebook = load(base + 'facebook.provider.ts');
imports.set('@gitroom/nestjs-libraries/integrations/social/facebook.provider', facebook);
const instagram = load(base + 'instagram.provider.ts');

test('one photo, two feed receipts, Instagram recovery and duplicate comment delivery', async () => {
  const fb = new facebook.FacebookProvider();
  const ig = new instagram.InstagramProvider();
  const photo = 'https://assets.invalid/studio.jpg';
  const post = [{id:'draft-1', message:'Studio update', media:[{path:photo}], settings:{post_type:'feed'}}];
  const receipts = [];
  const respond = value => ({json: async () => value});
  fb.fetch = async (url, options) => {
    const route = new URL(url).pathname;
    const body = JSON.parse(options.body);
    assert.equal(options.method, 'POST');
    if (route.endsWith('/101/photos')) {
      assert.deepEqual(body,{url:photo,published:false});
      return respond({id:'111'});
    }
    assert.ok(route.endsWith('/101/feed'));
    assert.deepEqual(body,{attached_media:[{media_fbid:'111'}],message:post[0].message,published:true});
    receipts.push('101_112');
    return respond({id:'101_112',permalink_url:'https://example.invalid/fb/112'});
  };
  let processingChecks = 0;
  ig.fetch = async (target, options) => {
    const url = new URL(target);
    const route = url.pathname;
    if (route.endsWith('/201/media')) {
      assert.equal(options.method,'POST');
      assert.equal(url.searchParams.get('image_url'),photo);
      assert.equal(url.searchParams.get('caption'),post[0].message);
      return respond({id:'211'});
    }
    if (route.endsWith('/211')) {
      processingChecks++;
      return respond({status_code:receipts.includes('212') ? 'PUBLISHED' : processingChecks === 1 ? 'IN_PROGRESS' : 'FINISHED'});
    }
    if (route.endsWith('/201/media_publish')) {
      assert.equal(options.method,'POST');
      assert.equal(url.searchParams.get('creation_id'),'211');
      receipts.push('212');
      return respond({id:'212'});
    }
    assert.ok(route.endsWith('/212'));
    return respond({permalink:'https://example.invalid/ig/212'});
  };
  const account = {internalId:'201',profile:'fixture'};
  const [fbResult] = await fb.postPending('101','fixture',post,{internalId:'101'});
  assert.equal(fbResult.postId,'101_112');
  const [pending] = await ig.postPending('201','fixture',post,account);
  const check = () => ig.checkPostStatus('fixture',pending.pendingData,account);
  assert.equal((await check()).status,'pending');
  assert.deepEqual(receipts,['101_112']);
  assert.equal((await check()).status,'ready');
  assert.equal((await ig.finalizePost('fixture',pending.pendingData,account)).postId,'212');
  // Re-enter at the saved container after a worker loses the completion response.
  assert.equal((await check()).status,'completed');
  assert.deepEqual(receipts,['101_112','212']);

  const messages = [];
  for (const [provider, accountId, field, value] of [
    [fb,'101','feed',{item:'comment',verb:'add',comment_id:'311',post_id:'101_112',from:{id:'401'},message:'Facebook reply'}],
    [ig,'201','comments',{id:'312',media:{id:'212'},from:{id:'402'},text:'Instagram reply'}],
  ]) {
    const events = provider.automationEvents({entry:[{id:accountId, changes:[{field,value}]}]});
    assert.equal(events.length,1);
    const [event] = events;
    messages.push({tenant:'pilot',provider:provider.identifier,account:event.accountId,eventId:event.commentId,
      threadId:event.postIds[0],kind:event.type,text:event.text,at:0});
  }
  const inbox = mergeEvents('pilot',[...messages,...messages]);
  assert.deepEqual(inbox.map(x=>[x.provider,x.threadId,x.text]),[
    ['facebook','101_112','Facebook reply'],['instagram','212','Instagram reply'],
  ]);
});
