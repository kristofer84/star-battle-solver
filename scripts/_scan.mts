import { tryGenerate } from '../tests/helpers/boardGenerator';
const accepted: number[] = [];
const t0 = performance.now();
for (let seed = 0; seed < 400 && accepted.length < 6; seed += 1) {
  const attempt = tryGenerate(seed, { strategy: 'refine', refineMoves: 400 });
  if (attempt.ok) { accepted.push(seed); console.log(`accepted ${seed} (${attempt.puzzle.stats.refineMoves} moves) sizes=${[...attempt.puzzle.stats.regionSizes].sort((a,b)=>a-b).join(',')}`); }
}
console.log(`seeds: ${accepted.join(', ')} in ${((performance.now() - t0) / 1000).toFixed(0)}s`);
