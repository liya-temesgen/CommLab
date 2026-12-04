import { runDsbScTestSuite } from '../src/dsp/dsbScTests';
import { runSsbScTestSuite } from '../src/dsp/ssbScTests';

const dsbResults = runDsbScTestSuite();
const ssbResults = runSsbScTestSuite();
const all = [...dsbResults, ...ssbResults];
let failures = 0;

console.log('=== DSB-SC TEST SUITE (14) ===');
for (const r of dsbResults) {
  console.log(`[${r.status}] ${r.id} | ${r.category} — ${r.name}`);
  console.log(`       Input:       ${r.inputParams}`);
  console.log(`       Theoretical: ${r.theoretical}`);
  console.log(`       Measured:    ${r.measured}`);
  console.log(`       Error:       ${r.errorDesc}`);
  console.log(`       Acceptance:  ${r.acceptanceCriteria}`);
  if (!r.passed) failures++;
}

console.log('\n=== SSB-SC TEST SUITE (15) ===');
for (const r of ssbResults) {
  console.log(`[${r.status}] ${r.id} | ${r.category} — ${r.name}`);
  console.log(`       Input:       ${r.inputParams}`);
  console.log(`       Theoretical: ${r.theoretical}`);
  console.log(`       Measured:    ${r.measured}`);
  console.log(`       Error:       ${r.errorDesc}`);
  console.log(`       Acceptance:  ${r.acceptanceCriteria}`);
  if (!r.passed) failures++;
}

if (failures > 0) {
  console.error(`\n${failures} of ${all.length} tests failed.`);
  process.exit(1);
} else {
  console.log(`\nAll ${all.length} DSB-SC (14) and SSB-SC (15) verification tests passed.`);
}
