import { exampleStall, forcedAt, draw, rc } from './probeShared.mts';
const state = await exampleStall();
const forced = forcedAt(state);
console.log(draw(state));
console.log('forced cells proved by the counter:', forced.size);
console.log([...forced].map(([cell, value]) => `${rc(cell)}=${value}`).join(' '));
