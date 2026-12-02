# Reported boards

One file per board, in the app's notation, and the gate picks it up on the next
`npm run corpus:soundness`.

```
0 0 0 0 0s 1x 1 1x 1 1x
0 0s 2 2 2 2 1 1 1 1
...
```

A row is ten cells separated by spaces: the first digit is the region id, and an
optional suffix is the mark the reporter had on that cell — `s` for a star, `x`
for a cross. `parsePuzzleString` reads exactly this, so a board pasted from the app
works unchanged, and the marks are part of the position: a report is the board the
person was looking at, not a fresh copy of the puzzle.

The builder (`scripts/buildSoundnessCorpus.mts`) will:

- solve the board and include it as a candidate position;
- refuse to include one with no completion (with a warning), since a position
  without a completion says nothing about a rule's soundness;
- select it for the fixture only if it reaches a schema or reason kind that the
  current corpus does not — so adding a board cannot weaken the gate, it can only
  widen it.

Why this directory exists: every real defect found on this branch came from a board
a person was solving — `cageQuota`'s false quota, `F1`'s false exclusion, the
`A3`/`A4` band arithmetic that could never fire, and the missing capacity rule that
made Maho Yokota need the search tier. The bundled boards are eight layouts chosen
for the app; reports are the only way the gate learns the shapes they lack.
