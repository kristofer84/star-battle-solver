/**
 * Run the suite under CPU contention, on purpose.
 *
 * Three defects in this repository were the same shape: a wall-clock budget
 * decided an outcome, so the verdict was the machine's rather than the board's.
 * The tier-3 starvation of the branch pass, the corpus mark floor argument, and
 * `tests/boardGenerator.test.ts` producing no board at all next to a hundred
 * parallel test files. A green suite on an idle box does not see any of them.
 *
 * This runs the suite while every core is busy, which is the cheapest way to
 * reproduce that contention locally:
 *
 *     npm run test:stress
 *
 * It is deliberately not part of `npm test`: it is slower than the suite and its
 * purpose is to catch a class of defect, not to gate every push.
 */
import { spawn } from 'node:child_process';
import { cpus } from 'node:os';

const cores = Math.max(2, cpus().length);
const burners = [];

// Busy loops, not sleeps: the point is CPU contention, which is what starves a
// wall-clock budget without slowing a node-counted search at all.
const burnerSource = 'const t=Date.now();while(Date.now()-t<1000*60*30){Math.sqrt(Math.random())}';
for (let i = 0; i < cores; i += 1) {
  burners.push(spawn(process.execPath, ['-e', burnerSource], { stdio: 'ignore' }));
}

const stop = () => {
  for (const burner of burners) burner.kill('SIGKILL');
};
process.on('SIGINT', () => {
  stop();
  process.exit(130);
});

const child = spawn('npx', ['vitest', 'run'], { stdio: 'inherit' });
const code = await new Promise((resolve) => child.on('exit', resolve));
stop();
console.log(`\nstress run finished with ${cores} busy cores, exit ${code}`);
process.exit(code ?? 1);
