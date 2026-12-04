const assert = require('node:assert/strict');
const test = require('node:test');
const { PrismaClient } = require('@prisma/client');
const { AutomationRepository } = require('../load-typescript.cjs')(
  'libraries/nestjs-libraries/src/database/prisma/automations/automation.repository.ts'
);

test('stored replies are idempotent and visible only to the owner of an active connection', async () => {
  const db = new PrismaClient();
  const model = {model: db};
  const repo = new AutomationRepository(model, model, model, model, model, model);
  try {
    const [owner, other] = await Promise.all(['A','B'].map(name=>db.organization.create({data:{name}})));
    const channel = await db.integration.create({data:{internalId:'pilot-page', organizationId:owner.id,
      name:'Pilot page',providerIdentifier:'facebook',type:'social',token:'fixture'}});
    await Promise.all([1,2].map(()=>repo.storeInboxItem(channel.id,'comment-1','Post comment','Tester','Opening times?')));
    assert.equal((await repo.inbox(other.id)).length,0);
    const rows = await repo.inbox(owner.id);
    assert.equal(rows.length,1);
    assert.equal(rows[0].text,'Opening times?');
    assert.equal(rows[0].integration.providerIdentifier,'facebook');
    assert.equal(rows[0].integration.token,undefined);
    await db.integration.update({where:{id:channel.id}, data:{disabled:true}});
    assert.equal((await repo.inbox(owner.id)).length,0);
  } finally { await db.$disconnect(); }
});
