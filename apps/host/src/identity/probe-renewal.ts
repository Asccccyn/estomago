import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Db } from '../db/connection.ts';
import { defaultObservedSdkVersion, REQUIRED_PROBES } from './service.ts';

const DAY = 86_400_000;
const runner = fileURLToPath(new URL('../../../../scripts/probe-capabilities.mjs', import.meta.url));

export function localProbeRenewalDue(db: Db, stateRoot: string, sdk: string, days: number | null, now = Date.now()): boolean {
  if (days === null || days <= 0) return false;
  const rows = db.prepare('SELECT probe_key,state,evidence_ref,observed_at FROM capability_probes WHERE sdk_version=?').all(sdk) as
    { probe_key: string; state: string; evidence_ref: string; observed_at: string }[];
  const directory = path.join(stateRoot, 'sdk-state', 'probes');
  const byKey = new Map(rows.map(row => [row.probe_key, row]));
  let oldest = Infinity;
  for (const key of REQUIRED_PROBES) {
    const row = byKey.get(key);
    // Only renew the same kind of previously accepted evidence for this installed version.
    const evidence = row?.evidence_ref ?? '';
    if (row?.state !== 'supported' || path.dirname(path.dirname(evidence)) !== directory ||
        !path.basename(path.dirname(evidence)).startsWith('sdk-local-') || path.basename(evidence) !== 'capabilities.json#' + key) return false;
    oldest = Math.min(oldest, Date.parse(row.observed_at));
  }
  const lifetime = days * DAY;
  return Number.isFinite(oldest) && now >= oldest + lifetime - Math.min(7 * DAY, lifetime / 4);
}

/** One host owns the timer. The registrar rechecks eligibility inside its write transaction. */
export function startLocalProbeRenewal(options: {
  db: Db; stateRoot: string; sourcePath: string; days: number | null;
  onFailure: () => void;
}): () => void {
  if (options.days === null || options.days <= 0) return () => {};
  let child: ChildProcess | null = null;
  let stopped = false;
  const tick = () => {
    if (stopped || child) return;
    try {
      const sdk = defaultObservedSdkVersion();
      if (!sdk || !localProbeRenewalDue(options.db, options.stateRoot, sdk, options.days)) return;
    } catch {
      options.onFailure();
      return;
    }
    child = spawn(process.execPath, [runner, '--local', '--apply', '--renew-if-due', '--config', options.sourcePath], {
      cwd: path.resolve(path.dirname(runner), '..'), detached: true, stdio: 'ignore',
      env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, LANG: process.env.LANG,
        ESTOMAGO_HOME: options.stateRoot },
    });
    // close follows error even when the executable could not start.
    child.once('error', () => {});
    child.once('close', code => { child = null; if (!stopped && code !== 0) options.onFailure(); });
  };
  tick();
  const timer = setInterval(tick, Math.max(60_000, Math.min(6 * 3_600_000, options.days * DAY / 8))).unref();
  return () => {
    stopped = true;
    clearInterval(timer);
    if (child?.pid) {
      try { process.kill(-child.pid, 'SIGTERM'); } catch (err) { if ((err as NodeJS.ErrnoException).code !== 'ESRCH') throw err; }
    }
  };
}
