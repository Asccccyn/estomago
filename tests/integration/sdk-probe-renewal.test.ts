import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { defaultObservedSdkVersion, REQUIRED_PROBES } from '../../apps/host/src/identity/service.ts';
import { localProbeRenewalDue, startLocalProbeRenewal } from '../../apps/host/src/identity/probe-renewal.ts';
import { makeDb, pollUntil, seedProbes, tempRoot } from '../helpers.ts';

test('到期前由宿主用本机 SDK 复检，成功后五项同批登记，健康或非本机证据不触发', async t => {
  const root = tempRoot('sdk-probe-renewal-');
  const { db } = makeDb(root);
  t.after(() => { db.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const sdk = defaultObservedSdkVersion()!;
  seedProbes(db, sdk);
  const day = 86_400_000;
  const observed = Date.now() - 25 * day;
  const prior = path.join(root, 'sdk-state', 'probes', 'sdk-local-old', 'capabilities.json');
  const due = (days: number | null, at = Date.now()) => localProbeRenewalDue(db, root, sdk, days, at);
  db.prepare('UPDATE capability_probes SET observed_at=?').run(new Date(observed).toISOString());
  assert.equal(due(30), false, 'manual/provider evidence is not automatically replaced');
  db.prepare('UPDATE capability_probes SET evidence_ref=? || probe_key').run(prior + '#');
  assert.equal(due(30, observed + 22 * day), false);
  assert.equal(due(null), false);
  assert.equal(due(30), true);
  const configDir = path.join(root, 'config');
  fs.mkdirSync(configDir, { recursive: true });
  const sourcePath = path.join(configDir, 'estomago.yaml');
  fs.writeFileSync(sourcePath, 'identity:\n  probe_evidence_max_age_days: 30\n');
  let failed = false;
  const stop = startLocalProbeRenewal({ db, stateRoot: root, sourcePath, days: 30, onFailure: () => { failed = true; } });
  try {
    await pollUntil(() => failed || !due(30), 50_000, 100);
    assert.equal(failed, false);
    const rows = db.prepare('SELECT probe_key,evidence_ref,observed_at FROM capability_probes WHERE sdk_version=?').all(sdk) as
      { probe_key: string; evidence_ref: string; observed_at: string }[];
    assert.equal(rows.length, REQUIRED_PROBES.length);
    const reports = new Set(rows.map(row => row.evidence_ref.split('#')[0]));
    assert.equal(reports.size, 1);
    const report = JSON.parse(fs.readFileSync([...reports][0]!, 'utf8'));
    assert.equal(report.upstream, 'loopback_synthetic');
    assert.equal(report.sdk_version, sdk);
    for (const row of rows) {
      assert.equal(row.observed_at, report.observed_at);
      assert.equal(row.evidence_ref.split('#')[1], row.probe_key);
      assert.equal(report.probes[row.probe_key], 'supported');
    }
  } finally { stop(); }
});
