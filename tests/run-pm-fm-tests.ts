import { runFmTestSuite } from '../src/dsp/fmTests';
import { runPmTestSuite } from '../src/dsp/pmTests';

const pmRows = runPmTestSuite();
const fmRows = runFmTestSuite();

const pmPassed = pmRows.filter((r) => r.passed).length;
const fmPassed = fmRows.filter((r) => r.passed).length;

console.log(`PM Tests: ${pmPassed}/${pmRows.length} PASSED`);
for (const r of pmRows) {
  if (!r.passed) {
    console.error(`  [FAIL] ${r.id} ${r.name}: ${r.measured} (expected ${r.theoretical})`);
  }
}

console.log(`FM Tests: ${fmPassed}/${fmRows.length} PASSED`);
for (const r of fmRows) {
  if (!r.passed) {
    console.error(`  [FAIL] ${r.id} ${r.name}: ${r.measured} (expected ${r.theoretical})`);
  }
}

if (pmPassed !== pmRows.length || fmPassed !== fmRows.length) {
  process.exit(1);
}
