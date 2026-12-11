#!/usr/bin/env node
// RADX protocol reference-model randomized harness.
//
//   node runner.mjs                         # 1000 scenarios, default seed
//   node runner.mjs --scenarios 5000         # more scenarios
//   node runner.mjs --scenarios 1 --seed 123 # reproduce one failing seed
//
// This exercises the RULES in model.mjs. It does NOT test the Android app
// (which does not yet compile) and does NOT test real radio behaviour.

import { mix32, runScenario, INVARIANTS, MAX_FRAME_BYTES } from './model.mjs';

const DEFAULT_SCENARIOS = 1000;
const DEFAULT_SEED = 0xc0ffee;

function usage() {
  console.log(`RADX protocol reference-model randomized harness

Usage:
  node runner.mjs [--scenarios N] [--seed S] [--json] [--quiet]

  --scenarios N   number of randomized scenarios (default ${DEFAULT_SCENARIOS})
  --seed S        master seed, or the exact scenario seed when N = 1
  --json          print a machine-readable summary
  --quiet         only print the final verdict line
  --help          show this help

Every scenario seed is derived as mix32(master + (index+1)*0x9e3779b9).
A failing case prints the exact command to reproduce its seed.
`);
}

function parseArgs(argv) {
  const opts = {
    scenarios: DEFAULT_SCENARIOS,
    seed: DEFAULT_SEED,
    seedProvided: false,
    json: false,
    quiet: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') {
      usage();
      process.exit(0);
    } else if (a === '--json') {
      opts.json = true;
    } else if (a === '--quiet') {
      opts.quiet = true;
    } else if (a === '--scenarios') {
      opts.scenarios = Number(argv[++i]);
    } else if (a === '--seed') {
      opts.seed = Number(argv[++i]);
      opts.seedProvided = true;
    } else {
      throw new Error(`unknown argument: ${a}`);
    }
  }
  if (!Number.isInteger(opts.scenarios) || opts.scenarios < 1) {
    throw new Error('--scenarios must be a positive integer');
  }
  if (!Number.isSafeInteger(opts.seed)) {
    throw new Error('--seed must be a safe integer');
  }
  return opts;
}

function failureSignature(f) {
  return `${f.invariant}|${f.message}|${JSON.stringify(f.detail)}`;
}

function pct(x) {
  return `${(x * 100).toFixed(0)}%`;
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`error: ${e.message}`);
    usage();
    process.exit(2);
  }

  const exact = opts.scenarios === 1 && opts.seedProvided;
  const masterSeed = opts.seed >>> 0;

  const perInvariant = Object.fromEntries(Object.keys(INVARIANTS).map((k) => [k, 0]));
  perInvariant.INTERNAL = 0;

  const coverage = {
    peers: {},
    loss: {},
    modes: {},
    dupFactor: {},
    restartProb: {},
    skewBeyond: 0,
  };

  let assertions = 0;
  let failures = 0;
  let scenariosFailed = 0;
  let restarts = 0;
  let totalSteps = 0;
  const codes = Object.create(null);
  const failing = [];

  const started = process.hrtime.bigint();
  const runCount = opts.scenarios;
  const runs = [];

  for (let i = 0; i < runCount; i++) {
    let seed;
    if (exact) {
      seed = masterSeed;
    } else {
      seed = mix32((masterSeed + Math.imul(i + 1, 0x9e3779b9)) >>> 0) >>> 0;
    }
    const r = runScenario(seed, i, masterSeed);
    runs.push({ seed, index: i, result: r });

    assertions += r.assertions;
    restarts += r.restarts;
    totalSteps += r.steps;
    if (r.params) {
      coverage.peers[r.params.numPeers] = (coverage.peers[r.params.numPeers] || 0) + 1;
      coverage.loss[pct(r.params.loss)] = (coverage.loss[pct(r.params.loss)] || 0) + 1;
      coverage.modes[r.params.mode] = (coverage.modes[r.params.mode] || 0) + 1;
      coverage.dupFactor[r.params.dupFactor] =
        (coverage.dupFactor[r.params.dupFactor] || 0) + 1;
      coverage.restartProb[pct(r.params.restartProb)] =
        (coverage.restartProb[pct(r.params.restartProb)] || 0) + 1;
      coverage.skewBeyond += r.params.skewBeyond || 0;
    }
    for (const [code, count] of Object.entries(r.codes || {})) {
      codes[code] = (codes[code] || 0) + count;
    }

    if (r.failures.length > 0) {
      scenariosFailed++;
      failures += r.failures.length;
      // Confirm the failure is a deterministic property of the seed, not a flake.
      const again = runScenario(seed, i, masterSeed);
      const a = r.failures.map(failureSignature).sort().join('\n');
      const b = again.failures.map(failureSignature).sort().join('\n');
      const reproducible = a === b;
      for (const f of r.failures) {
        perInvariant[f.invariant] = (perInvariant[f.invariant] || 0) + 1;
        failing.push({
          seed,
          index: i,
          invariant: f.invariant,
          message: f.message,
          detail: f.detail,
          params: r.params,
          reproducible,
          repro: `node runner.mjs --scenarios 1 --seed ${seed}`,
        });
      }
    }
  }

  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
  const verdict = failures === 0 ? 'PASS' : 'FAIL';
  const summary = {
    harness: 'RADX protocol reference model (not Android, not real radio)',
    verdict,
    scenarios: runCount,
    assertions,
    failures,
    scenariosFailed,
    seeds: {
      mode: exact ? 'exact' : 'master',
      masterSeed,
      firstScenarioSeed: runs.length ? runs[0].seed : null,
      lastScenarioSeed: runs.length ? runs[runs.length - 1].seed : null,
    },
    restarts,
    totalSteps,
    maxFrameBytes: MAX_FRAME_BYTES,
    perInvariant,
    coverage,
    codes,
    elapsedMs: Math.round(elapsedMs),
    failing,
  };

  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    if (!opts.quiet) {
      console.log('RADX message protocol — randomized reference-model harness');
      console.log('NOTE: this tests protocol rules in a model. It does NOT test the');
      console.log('      Android implementation and does NOT test real radio behaviour.');
      console.log('');
      console.log(`scenarios:   ${runCount}`);
      console.log(`assertions:  ${assertions}`);
      console.log(`failures:    ${failures}`);
      console.log(
        `seeds:       master=${masterSeed} first=${summary.seeds.firstScenarioSeed} last=${summary.seeds.lastScenarioSeed}`,
      );
      console.log(`restarts:    ${restarts}`);
      console.log(
        `coverage:    peers=${JSON.stringify(coverage.peers)} loss=${JSON.stringify(coverage.loss)}`,
      );
      console.log(
        `             modes=${JSON.stringify(coverage.modes)} dup=${JSON.stringify(coverage.dupFactor)} skewBeyond=${coverage.skewBeyond}`,
      );
      console.log(
        `invariants:  ${Object.keys(INVARIANTS)
          .map((k) => `${k}=${perInvariant[k] || 0}`)
          .join(' ')}`,
      );
      if (perInvariant.INTERNAL) console.log(`             INTERNAL=${perInvariant.INTERNAL}`);
      console.log(`elapsed:     ${summary.elapsedMs} ms`);
      console.log('');
      if (failures === 0) {
        console.log(`VERDICT: PASS — ${runCount} scenarios, ${assertions} assertions, 0 failures`);
      } else {
        console.log(
          `VERDICT: FAIL — ${failures} failed invariant(s) across ${scenariosFailed} scenario(s)`,
        );
        for (const f of failing.slice(0, 50)) {
          console.log('');
          console.log(`  seed ${f.seed} (index ${f.index}) ${f.invariant}: ${f.message}`);
          console.log(`    params: ${JSON.stringify(f.params)}`);
          if (f.detail !== null && f.detail !== undefined) {
            const d =
              typeof f.detail === 'string' ? f.detail : JSON.stringify(f.detail);
            console.log(`    detail: ${d.length > 1200 ? `${d.slice(0, 1200)}…` : d}`);
          }
          console.log(`    repro:  ${f.repro}`);
          console.log(`    reproducible: ${f.reproducible}`);
        }
        if (failing.length > 50) {
          console.log(`\n  … ${failing.length - 50} more failing cases (use --json for all)`);
        }
        console.log('');
        console.log('VERDICT: FAIL');
      }
    } else {
      console.log(
        `${verdict} scenarios=${runCount} assertions=${assertions} failures=${failures}`,
      );
    }
  }

  process.exit(failures === 0 ? 0 : 1);
}

main();
