const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const dayjs = require('dayjs');

const file = path.resolve(__dirname, '../../apps/orchestrator/src/workflows/post-workflows/post.workflow.v1.1.2.ts');
const {outputText} = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true}
});
class ActivityFailure extends Error {}
class TimeoutFailure extends Error {}

// Run the shipping workflow with a controllable timer boundary and recording activities.
function runFixture(channel, loseAcknowledgement = false) {
  const calls = [], updates = [], errors = [];
  const due = Date.now() + 60_000;
  const row = {id:channel, state:'QUEUE', publishDate:due, organizationId:'pilot', settings:'{}',
    integration:{id:channel,organizationId:'pilot',providerIdentifier:channel}};
  let wake, ready;
  const waiting = new Promise(resolve => {ready = resolve});
  const activities = {
    getPost: async () => row,
    getPostsList: async () => [row],
    postSocialPending: async () => {
      calls.push(channel);
      if (loseAcknowledgement) {
        const cause = Object.assign(new TimeoutFailure(), {timeoutType:'heartbeat',lastHeartbeatDetails:'activity entered'});
        throw new ActivityFailure('completion unknown', {cause});
      }
      return [{id:channel,postId:channel+'-receipt',releaseURL:'https://fixture.invalid/post',status:'success'}];
    },
    updatePost: async (...args) => updates.push(args),
    changeState: async (...args) => errors.push(args),
    inAppNotification: async () => {}, sendWebhooks: async () => {},
    internalPlugs: async () => [], globalPlugs: async () => []
  };
  const mod = new Module(file);
  mod.require = name => {
    switch(name) {
      case '@temporalio/workflow': return {ActivityFailure,ApplicationFailure:class extends Error {},
        proxyActivities:()=>activities,defineSignal:()=> 'poke',setHandler:()=>{},
        sleep:ms=>new Promise(resolve=>{wake=resolve;ready(ms)})};
      case '@temporalio/common': return {TimeoutFailure,TimeoutType:{HEARTBEAT:'heartbeat'}};
      case '@gitroom/nestjs-libraries/services/make.is':
      case '@gitroom/nestjs-libraries/temporal/temporal.search.attribute': return {};
      case 'dayjs': return dayjs;
      case 'lodash': return {capitalize:s=>s,sortBy:list=>list};
      default: throw Error('Unexpected workflow dependency: '+name);
    }
  };
  mod._compile(outputText,file);
  const done = mod.exports.postWorkflowV112({taskQueue:channel,postId:channel,organizationId:'pilot'});
  return {waiting,done,wake:()=>wake(),calls,updates,errors,due};
}

test('both queued channels wait for the scheduled timer and each records one receipt', async () => {
  const fixtures = ['instagram','facebook'].map(channel=>runFixture(channel));
  for (const f of fixtures) {
    const delay = await f.waiting;
    assert.ok(delay > 0 && delay <= 60000);
    assert.ok(Math.abs(Date.now()+delay-f.due)<1000);
    assert.equal(f.calls.length,0);
  }
  fixtures.forEach(f=>f.wake());
  await Promise.all(fixtures.map(f=>f.done));
  for (const f of fixtures) {
    assert.equal(f.calls.length,1);
    assert.equal(f.updates.length,1);
    assert.equal(f.updates[0][1],f.calls[0]+'-receipt');
    assert.equal(f.errors.length,0);
  }
});
test('Facebook accepted the request but acknowledgement was lost: flag uncertainty and do not resend', async () => {
  const f = runFixture('facebook',true);
  await f.waiting;
  f.wake();
  await f.done;
  assert.deepEqual(f.calls,['facebook']);
  assert.equal(f.updates.length,0);
  assert.equal(f.errors[0][1],'ERROR');
  assert.equal(f.errors[0][2].delivery,'unconfirmed');
});
