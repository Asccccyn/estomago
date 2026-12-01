import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {tempRoot, writeApprovedIdentity, readyRuntimePatch } from '../helpers.ts';
import { Host } from '../../apps/host/src/app-context.ts';
import { buildConfig } from '../../apps/host/src/config/schema.ts';
import { HOME_STATIC_FILES } from '../../apps/host/src/server/home-assets.ts';

const root = tempRoot('estomago-home-chat-');
process.env.ESTOMAGO_HOME = root;
process.env.ESTOMAGO_TEST_MODE = '1';
writeApprovedIdentity(root);
let host: Host | undefined;
let base = '', cookie = '';
before(async () => {
  const config = buildConfig({ deployment: { port: 0 }, ...readyRuntimePatch(), runtime: { ...readyRuntimePatch().runtime, provider: 'mock' } });
  host = await Host.create({ stateRoot: root, config, logDir: null, bind: '127.0.0.1', port: 0 });
  await host.start();
  base = `http://127.0.0.1:${host.port}`;
  const token = fs.readFileSync(path.join(root, 'config/auth.token'), 'utf8').trim();
  const response = await fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ token }) });
  assert.equal(response.status, 200, '/api/v1/auth/login');
  cookie = response.headers.get('set-cookie')!.split(';')[0]!;
});
after(async () => { await host?.stop(); cookie = ''; fs.rmSync(root, { recursive: true, force: true }); });

test('首页、聊天与保留的主页内嵌页都经过既有登录门', async () => {
  for (const route of [
    '/', '/chat', '/home/feature.html?feature=calendar', '/home/album', '/home/feature.html?feature=album',
    '/home/moments', '/home/heartbeat', '/home/feature.html?feature=moments',
  ]) {
    const response = await fetch(base + route, { redirect: 'manual' });
    assert.equal(response.status, 302, route);
    assert.equal(response.headers.get('location'), '/login', route);
  }
});
test('登录后四季主页直接加载全屏画布，聊天与许愿星页面分别可达', async () => {
  const home = await fetch(base + '/', { headers: { Cookie: cookie } });
  assert.equal(home.status, 200, '/');
  const html = await home.text();
  assert.match(html, /viewport-fit=cover/);
  assert.match(html, /\/home\/seasons\.css/);
  assert.match(html, /\/home\/seasons\.js/);
  assert.match(html, /\/home\/home-navigation\.js/);
  assert.doesNotMatch(html, /<iframe\b/);
  assert.match(html, /<nav id="cat-nav"/);
  assert.doesNotMatch(html, /position-editor/);
  assert.doesNotMatch(html, /id="home-heartbeat"/);
  const seasons = await (await fetch(base + '/home/seasons.js',{headers:{Cookie:cookie}})).text();
  assert.match(seasons, /name: 'operation', action: 'heartbeat'/);
  const chat = await fetch(base + '/chat', { headers: { Cookie: cookie } });
  assert.equal(chat.status, 200, '/chat');
  assert.match(await chat.text(), /chat-app\.js/);
  for (const route of [
    '/home/album', '/home/feature.html?feature=album', '/home/moments', '/home/heartbeat', '/home/feature.html?feature=moments',
  ]) {
    const management = await fetch(base + route, { headers: { Cookie: cookie } });
    assert.equal(management.status, 200, route);
    assert.match(await management.text(), /chat-app\.js/, route);
  }
  const wishes = await fetch(base + '/wishstar', { headers: { Cookie: cookie } });
  assert.equal(wishes.status, 200, '/wishstar');
  assert.match(await wishes.text(), /许愿星/);
});
test('两条日历入口打开同一个四季画面，日记深链与日详情继续走真实记录页', async () => {
  for (const route of ['/home/calendar.html', '/home/feature.html?feature=calendar&season=summer']) {
    const html = await (await fetch(base + route, {headers: {Cookie: cookie}})).text();
    assert.match(html, /id="field"/);
    assert.match(html, /type="module" src="\/home\/grove\/main.js"/);
    assert.match(html, /id="record-link"/);
  }
  for (const route of ['/home/calendar.html?tab=diary&entry=test','/home/feature.html?feature=calendar&tab=diary&approval=test','/home/calendar-records.html?date=2026-11-27']) {
    const html = await (await fetch(base + route,{headers:{Cookie:cookie}})).text();
    assert.match(html,/id="diary-items"/);
    assert.match(html,/id="sections"/);
    assert.match(html,/id="record-date"/);
    assert.doesNotMatch(html,/id="grid"/);
  }
});
test('所有主页白名单资源可取，未知文件及目录逃逸被拒绝', async () => {
  for (const [route, asset] of HOME_STATIC_FILES) {
    const response = await fetch(base + route, { headers: { Cookie: cookie } });
    assert.equal(response.status, 200, route);
    assert.equal(response.headers.get('content-type'), asset.type);
    assert.ok((await response.arrayBuffer()).byteLength > 0, route);
  }
  for (const route of ['/home/position-editor.js', '/home/position-editor.css', '/home/app.js', '/home/app.css', '/home/README.md', '/home/config/auth.token', '/home/%2e%2e%2fconfig/auth.token']) {
    const response = await fetch(base + route, { headers: { Cookie: cookie } });
    assert.equal(response.status, 404, route);
  }
});
test('所有主页入口通过真实导航脚本跳转，宿主仍可提前接管事件', async () => {
  const source = await (await fetch(base + '/home/home-navigation.js', { headers: { Cookie: cookie } })).text();
  const document = new EventTarget();
  const routes: string[] = [];
  vm.runInNewContext(source, { document, window: { top: { location: { assign(route: string) { routes.push(route); } } } } });
  for (const action of ['chat', 'wishes']) {
    const event = new CustomEvent('home:action', { detail: { action }, cancelable: true });
    assert.equal(document.dispatchEvent(event), false);
  }
  assert.deepEqual(routes, ['/chat', '/wishstar']);
  const pending = [
    { action: 'calendar', season: 'spring' },
    { action: 'calendar', season: 'summer' },
    { action: 'reading', season: 'winter', target: 'bookshelf' },
    { action: 'anniversaries', season: 'summer' },
    { action: 'moments', season: 'autumn' },
    { action: 'album', season: 'summer', target: 'fireflies' },
    { action: 'voice', season: 'winter', target: 'snow-window' },
    { action: 'upstairs', season: 'winter' },
    { action: 'heartbeat', season: 'spring' },
    { action: 'reading', season: 'summer' },
    { action: 'diary', season: 'autumn' },
    { action: 'radio', season: 'autumn' },
    { action: 'cinema', season: 'winter' },
    { action: 'else', season: 'winter' },
    { action: 'admin', season: 'winter' },
  ];
  const received: unknown[] = [];
  document.addEventListener('home:action', event => received.push((event as CustomEvent).detail));
  for (const detail of pending) {
    assert.equal(document.dispatchEvent(new CustomEvent('home:action', { detail, cancelable: true })), false);
  }
  assert.deepEqual(received, pending);
  const expectedRoutes = [
    '/chat', '/wishstar',
    '/home/feature.html?feature=calendar',
    '/home/feature.html?feature=calendar&season=summer',
    '/chat?activity=reading',
    '/home/feature.html?feature=anniversaries',
    '/home/moments',
    '/home/album',
    '/home/feature.html?feature=voice',
    '/home/feature.html?feature=upstairs',
    '/home/heartbeat',
    '/chat?activity=reading',
    '/home/feature.html?feature=calendar&tab=diary&season=autumn',
    '/home/feature.html?feature=radio',
    '/home/feature.html?feature=cinema',
    '/home/feature.html?feature=else',
    '/home/feature.html?feature=admin',
  ];
  assert.deepEqual(routes, expectedRoutes);

  const intercepted = new CustomEvent('home:action', { detail: { action: 'wishes' }, cancelable: true });
  intercepted.preventDefault();
  document.dispatchEvent(intercepted);
  const unknown = new CustomEvent('home:action', { detail: { action: 'unknown-feature' }, cancelable: true });
  assert.equal(document.dispatchEvent(unknown), true);
  assert.deepEqual(routes, expectedRoutes);
});
