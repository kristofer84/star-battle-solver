# Instructions

Project instructions live in [AGENTS.md](AGENTS.md). Read that file; it is the single source for this repository, and this file deliberately does not repeat it.

Nothing here is Claude-specific. The previous version of this file duplicated `AGENTS.md` and had drifted from the code in three places: it put `findNextHint` in `src/logic/mainSolver.ts` (it is in `src/logic/techniques.ts`, which also owns `techniquesInOrder`, `cheapTier` and `expensiveTier`), it called `src/store/puzzleStore.ts` a Pinia store (it is a Vue `reactive` object, and Pinia is not a dependency), and its list of known failing tests differed from the one in `.github/workflows/ci.yml`.
