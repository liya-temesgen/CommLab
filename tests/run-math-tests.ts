import { runMathVerificationSuite } from '../src/dsp/verification';

const results = runMathVerificationSuite();
let failures = 0;

for (const item of results) {
  const badge = item.passed ? 'PASS' : 'FAIL';
  console.log(`[${badge}] ${item.category} — ${item.name}`);
  console.log(`       Theoretical: ${item.theoretical}`);
  console.log(`       Measured:    ${item.measured}`);
  console.log(`       Error:       ${item.errorDesc}`);
  if (!item.passed) failures++;
}

if (failures > 0) {
  console.error(`\n${failures} test(s) failed.`);
  process.exit(1);
} else {
  console.log(`\nAll ${results.length} mathematical verification tests passed.`);
}
