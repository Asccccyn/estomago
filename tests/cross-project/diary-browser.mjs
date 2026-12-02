// Uses the built pages, a temporary Mariposa database and a real loopback Host.
// Usage: node tests/cross-project/diary-browser.mjs --playwright=/path/to/playwright-core --chrome=/path/to/chrome
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { mock } from 'node:test';
import { guardCheck } from '../../scripts/test-guard.mjs';

const options = Object.fromEntries(process.argv.slice(2).map(arg => {
  const index = arg.indexOf('=');
  return [arg.slice(2,index),arg.slice(index+1)];
}));
assert.ok(options.playwright && options.chrome, '--playwright and --chrome are required');
assert.ok(guardCheck().ok && process.env.ESTOMAGO_HOME && process.env.ESTOMAGO_TEST_MODE === '1');
const { chromium } = createRequire(import.meta.url)(options.playwright);
const { Host } = await import('../../apps/host/src/app-context.ts');
const { buildConfig } = await import('../../apps/host/src/config/schema.ts');
const { readyRuntimePatch, writeApprovedIdentity } = await import('../helpers.ts');

const root = fs.mkdtempSync(path.join(os.tmpdir(),'diary-web-regression-'));
const mariDir = path.resolve(options.mariposa ?? path.join(import.meta.dirname,'../../../mariposa'));
const python = path.join(mariDir,'.venv/bin/python');
const password = 'synthetic-web-password';
const owner = 'synthetic-local-owner-token', peer = 'synthetic-local-peer-token', binding = 'synthetic-local-host-token';
const childEnv = { PATH:process.env.PATH, PYTHONPATH:path.join(mariDir,'backend'), PYTHONDONTWRITEBYTECODE:'1',
  MARIPOSA_ROOT:path.join(root,'mari'),MARIPOSA_ALLOW_CREATE:'1',MARIPOSA_SEMANTIC_PROVIDER:'disabled',MARIPOSA_RECALL_ENABLED:'0' };
let mariposa, host, browser;

async function until(check) {
  const end = performance.now() + 8000;
  while (performance.now() < end) {
    if (await check()) return;
    await delay(50);
  }
  throw Error('Timed out waiting for the observable result');
}

try {
  const listener = net.createServer().listen(0,'127.0.0.1');
  await once(listener,'listening');
  const port = listener.address().port;
  await new Promise(done => listener.close(done));
  const mariUrl = 'http://127.0.0.1:'+port;
  execFileSync(python,['-B','-c',`
import hashlib,json,sys
sys.path.insert(0,'scripts')
from mariposa import db,identity,oauth,schema
from update_estomago_builtin_allowlist import ALLOWLIST
schema.migrate()
schema.migrate_runtime()
identity.service.seed({'qiaosheng':sys.argv[1],'jiaming':sys.argv[2]})
oauth.set_password('qiaosheng',sys.argv[3])
with db.formal_write() as conn:
    conn.execute("INSERT INTO client_bindings(binding_id,token_hash,principal_id,entry_source,capabilities_allowlist,created_at) VALUES('fixture',?,'jiaming','estomago_builtin',?,datetime('now'))",(hashlib.sha256(sys.argv[4].encode()).hexdigest(),json.dumps(ALLOWLIST)))
`,owner,peer,password,binding],{cwd:mariDir,env:childEnv,stdio:'pipe',timeout:10000});
  mariposa = spawn(python,['-B','-m','uvicorn','mariposa.app:app','--host','127.0.0.1','--port',String(port),'--log-level','error'],
    {cwd:mariDir,env:childEnv,stdio:'ignore'});
  await until(() => fetch(mariUrl+'/health').then(r=>r.ok,()=>false));

  const stateRoot = path.join(root,'est');
  process.env.ESTOMAGO_HOME = stateRoot;
  process.env.DIARY_WEB_FIXTURE_BINDING = binding;
  writeApprovedIdentity(stateRoot);
  const ready = readyRuntimePatch();
  host = await Host.create({stateRoot,bind:'127.0.0.1',port:0,logDir:null,config:buildConfig({
    ...ready,runtime:{...ready.runtime,provider:'mock'},
    integrations:{mariposa:{base_url:mariUrl,credential_ref:'DIARY_WEB_FIXTURE_BINDING',archive_credential_ref:null,contract_version:null}}
  })});
  await host.start();
  const estUrl = 'http://127.0.0.1:'+host.port;
  browser = await chromium.launch({executablePath:options.chrome,headless:true,timeout:15000,
    args:['--disable-background-networking','--disable-component-update','--disable-sync','--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1']});
  const context = await browser.newContext();
  await context.route('**/*',route => [mariUrl,estUrl].includes(new URL(route.request().url()).origin) ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const button = name => page.getByRole('button',{name,exact:true});
  const click = name => button(name).click();
  const cap = async (token,action,args,key) => {
    const result = await fetch(mariUrl+'/api/capability/memory.diary.'+action,{method:'POST',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...(key?{'Idempotency-Key':key}:{})},body:JSON.stringify({arguments:args})});
    assert.equal(result.status,200);
    return (await result.json()).data;
  };

  await page.goto(mariUrl);
  await page.locator('input[type=password]').fill(password);
  await click('进入'); await click('日记');
  const login = await context.request.post(estUrl+'/api/v1/auth/login',{headers:{Origin:estUrl},
    data:{token:fs.readFileSync(path.join(stateRoot,'config/auth.token'),'utf8').trim()}});
  assert.equal(login.status(),200);

  for (const isMari of [true,false]) {
    if (!isMari) await page.goto(estUrl+'/home/feature.html?feature=calendar&tab=diary');
    const title = isMari ? '合成马端原键' : '合成宿主原键';
    const createUrl = isMari ? mariUrl+'/api/capability/memory.diary.create' : estUrl+'/api/v1/calendar/diary';
    const lookupUrl = isMari ? createUrl+'?diary_receipt=1' : createUrl+'/operation';
    const writeKeys = [], lookupKeys = [];
    await page.route(createUrl,async route => {
      if (route.request().method() !== 'POST') return route.continue();
      writeKeys.push(route.request().headers()['idempotency-key']);
      const original = await route.fetch();
      assert.equal(original.status(),200);
      const result = await original.json();
      // Both upstream writes actually committed. Drop the outer success flag on Mari
      // and a required business field in the unwrapped est HTTP response.
      if (isMari) delete result.ok;
      else delete result.memory_id;
      await route.fulfill({json:result});
    });
    await page.route(lookupUrl,route => { lookupKeys.push(route.request().headers()['idempotency-key']); return route.continue(); });
    await click('写今天的日记');
    await page.getByLabel('日记标题',{exact:true}).fill('\u0085'+title);
    await page.getByLabel('日记正文',{exact:true}).fill('原内容应能恢复');
    await click('保存日记'); await button('重试确认').waitFor();
    if (isMari) { await click('全部'); await click('日记'); }
    else await click('暂时退出');
    await click('恢复待确认日记');
    assert.equal(await page.getByLabel('日记正文',{exact:true}).inputValue(),'原内容应能恢复');
    await click('重试确认');
    await button('重试确认').waitFor({state:'hidden'});
    assert.ok(writeKeys[0]); assert.equal(writeKeys.length,1); assert.deepEqual(lookupKeys,writeKeys);
    const entries = (await cap(owner,'list',{author:'qiaosheng'})).items.filter(row=>row.original_title===title);
    assert.equal(entries.length,1);
    await page.unroute(createUrl); await page.unroute(lookupUrl);

    const entry = entries[0];
    const memory_id = entry.memory_id;
    const seeded = await cap(owner,'update',{memory_id,expected_version:entry.version,our_words:[
      {speaker:'jiaming',text:'第一句'}, {speaker:'qiaosheng',text:'第二句'},
    ]},'seed-words-'+memory_id);
    const writeUrl = isMari ? mariUrl+'/api/capability/memory.diary.update' : createUrl+'/'+memory_id;
    const patches = [];
    let omitted = false;
    await page.route(writeUrl, async route => {
      const method = route.request().method();
      const response = await route.fetch();
      assert.equal(response.status(),200);
      const body = await response.json();
      if (method !== 'GET') {
        const request = route.request().postDataJSON();
        patches.push(isMari ? request.arguments : request);
      }
      // Mari can return a minimal successful update; est can receive an incomplete editing detail.
      if (!omitted && (isMari || method === 'GET')) {
        const detail = isMari ? body.data : body;
        assert.equal(detail.our_words.length,2);
        delete detail.our_words;
        omitted = true;
      }
      await route.fulfill({json:body});
    });
    const card = name => page.locator('article').filter({has:page.getByText(name,{exact:true})});
    const edit = name => card(name).getByRole('button',{name:'编辑日记',exact:true}).click();
    const read = () => cap(owner,'get',{memory_id,mark_read:false});
    if (isMari) await page.getByRole('button',{name:new RegExp(title)}).click();
    await edit(title);
    if (!isMari) assert.equal(await button('添加一句话').isDisabled(),true);
    await page.getByLabel('日记正文',{exact:true}).fill('只改正文');
    await click('保存日记');
    await until(async () => (await read()).version === seeded.version+1);
    await edit(title);
    await page.getByLabel('日记标题',{exact:true}).fill(title+'改题');
    await click('保存日记');
    await until(async () => (await read()).version === seeded.version+2);
    assert.ok(omitted);
    assert.equal(patches.length,2);
    assert.ok(patches.every(patch => !Object.hasOwn(patch,'our_words')));
    assert.deepEqual((await read()).our_words,seeded.our_words);
    await edit(title+'改题');
    const remove = page.getByRole('button',{name:'移除这句话',exact:true});
    await remove.first().waitFor();
    assert.equal(await remove.count(),2);
    await remove.first().click(); await remove.click(); await click('保存日记');
    await until(async () => (await read()).version === seeded.version+3);
    assert.deepEqual(patches[2].our_words,[]);
    assert.deepEqual((await read()).our_words,[]);
    await page.unroute(writeUrl);
  }

  const diary = await cap(peer,'create',{original_title:'合成提醒',text:'正文仍应未读'},'peer-notice');
  const feed = estUrl+'/api/v1/partner-activity';
  const reminder = async () => (await (await context.request.get(feed)).json()).items.find(row=>row.key==='diary:'+diary.memory_id);
  assert.equal(await reminder(), undefined);
  mock.timers.enable({ apis: ['Date'], now: Date.now() + 360_000 });
  assert.ok((await reminder()).pending);
  await page.addInitScript(() => {
    const interval = window.setInterval.bind(window);
    window.setInterval = (f,ms,...args) => interval(f,ms===60000?250:ms,...args);
  });
  let offline = true, attempts = 0;
  const proofs = new Set();
  await page.route(feed+'/opened',route => {
    attempts++; proofs.add(route.request().postData());
    return offline ? route.fulfill({status:503,json:{error:{code:'FIXTURE_OFFLINE'}}}) : route.continue();
  });
  await page.goto(estUrl+'/chat');
  await click('新动态');
  const detail = page.getByRole('dialog',{name:'新动态'});
  await detail.getByRole('button',{name:/char写了一篇日记/}).click();
  await detail.getByRole('link',{name:'查看相关内容'}).waitFor();
  await until(() => attempts > 0);
  assert.equal((await reminder()).pending,true);
  offline = false;
  await until(async () => !(await reminder()).pending);
  assert.equal(await detail.isVisible(),true);
  assert.ok(attempts >= 2); assert.equal(proofs.size,1);
  assert.equal((await cap(owner,'get',{memory_id:diary.memory_id,mark_read:false})).unread,true);
  await detail.getByRole('button',{name:'关闭新动态'}).click();
  await page.unroute(feed+'/opened');
  const nextDiary=await cap(peer,'create',{original_title:'跨页面确认',text:'随后打开的正文'},'web-navigation');
  const readFeed=async()=> (await (await context.request.get(feed)).json()).items;
  const item=(await readFeed()).find(row=>row.key==='diary:'+nextDiary.memory_id);
  const navigationProofs=new Set(); let failures=0, recovered=0, restore=false;
  await page.route(feed+'/opened',route=>{
    const payload=route.request().postDataJSON();
    if (payload.receipt!==item.receipt) return route.continue();
    navigationProofs.add(route.request().postData());
    if (restore) { recovered++; return route.continue(); }
    failures++; return route.fulfill({status:503,json:{error:{code:'TEMPORARY'}}});
  });
  await click('新动态');
  const updated=await readFeed();
  await until(async()=>await detail.getByRole('listitem').count()===updated.length);
  const index=updated.findIndex(row=>row.receipt===item.receipt);
  await detail.getByRole('listitem').nth(index).getByRole('button').click();
  await until(()=>failures>0);
  await detail.getByRole('link',{name:'查看相关内容'}).click();
  await until(async()=>!(await cap(owner,'get',{memory_id:nextDiary.memory_id,mark_read:false})).unread);
  restore=true;
  await page.goto(estUrl+'/chat');
  await until(async()=>!(await readFeed()).find(row=>row.receipt===item.receipt).pending);
  assert.ok(recovered>0); assert.equal(navigationProofs.size,1);
  const proof=JSON.parse([...navigationProofs][0]);
  assert.ok(proof.receipt_scope);
  const otherSession=await context.request.post(feed+'/opened',{headers:{Origin:estUrl},data:{...proof,receipt_scope:'another-session'}});
  assert.equal(otherSession.status(),409);

  const target=await cap(owner,'delete',{memory_id:nextDiary.memory_id,reason:'终态深链'},'link-application');
  await cap(peer,'delete.decide',{request_id:target.request_id,decision:'reject',rejection_reason:'保留正本'},'link-decision');
  const unrelated=await cap(owner,'create',{original_title:'另一份待办',text:'合成正文'},'link-other');
  await cap(peer,'delete',{memory_id:unrelated.memory_id,reason:'无关申请'},'link-other-application');
  const decision=(await readFeed()).find(row=>row.key==='diary-decision:'+target.request_id);
  const actual=await context.request.post(feed+'/open',{headers:{Origin:estUrl},data:{receipt:decision.receipt}});
  await page.goto(estUrl+(await actual.json()).href);
  const panel=page.locator('#diary-delete-requests');
  await panel.getByText('删除申请已拒绝。',{exact:true}).waitFor();
  assert.ok((await panel.innerText()).includes('保留正本'));
  assert.equal(await panel.getByRole('button',{name:'同意删除'}).count(),0);
  console.log('Verified original keys, unchanged words, scoped display acknowledgements across navigation, and the exact terminal application.');
} finally {
  await browser?.close();
  await host?.stop();
  if (mariposa && mariposa.exitCode === null) {
    const exited=once(mariposa,'exit');
    mariposa.kill('SIGTERM');
    await Promise.race([exited,delay(1500)]);
    if (mariposa.exitCode === null && mariposa.signalCode === null) { mariposa.kill('SIGKILL'); await exited; }
  }
  fs.rmSync(root,{recursive:true,force:true});
}
