import type { PuzzleState, Coords } from '../../types/puzzle';
import type { Hint } from '../../types/hints';
import type { TechniqueResult, Deduction, AreaDeduction, CellDeduction } from '../../types/deductions';
import { regionCells, rowCells, colCells, findLShapes, findTShapes, neighbors8, getCell, countStars, emptyCells, idToLetter, cellLabel, formatRow } from '../helpers';
import { labelList, mustBe, starCount } from './explanationText';
import { lookupPattern } from './shapePatternCatalog';

let hintCounter = 0;

function nextHintId() {
  hintCounter += 1;
  return `simple-shapes-${hintCounter}`;
}

/**
 * Simple shapes – various tetrominoes and pentominoes in 10×10 2★:
 *
 * In a 10×10 2★ puzzle, certain simple region shapes allow us to deduce
 * forced crosses (and occasionally stars) using 2×2 and exclusion logic:
 *
 * 1. 1×4 / 4×1 strips: If a region consists of exactly four cells forming a
 *    straight horizontal or vertical strip, both stars must lie in those cells.
 *
 * 2. L-shapes: If a region forms an L-shape (4 cells), both stars must lie in
 *    the L-shape. Using 2×2 constraints, we can mark certain adjacent cells.
 *
 * 3. T-shapes: If a region forms a T-shape (4 cells), both stars must lie in
 *    the T-shape. Using 2×2 constraints, we can mark certain adjacent cells.
 *
 * 4. S-shapes: If a region forms an S-shape (4 cells), both stars must lie in
 *    the S-shape. Using 2×2 constraints, we can mark certain adjacent cells.
 *
 * 5. Other simple shapes: Various 3-6 cell shapes that form recognizable patterns.
 *
 * This technique places those forced crosses as a hint; it does not guess the
 * exact star locations inside the shape.
 */
export function findSimpleShapesHint(state: PuzzleState): Hint | null {
  const { size, starsPerUnit } = state.def;

  // This rule is specific to 10×10 2★ puzzles.
  if (size !== 10 || starsPerUnit !== 2) return null;

  const maxRegionId = 10;
  const forcedCrosses: Coords[] = [];

  // ── Catalog pre-pass ───────────────────────────────────────────────────────
  // O(1) lookup against pre-computed patterns for all common shapes (2–6 cells).
  // Stars take priority; crosses are collected as a fallback hint.
  let catalogCrossHint: Hint | null = null;

  for (let regionId = 1; regionId <= maxRegionId; regionId += 1) {
    const rCells = regionCells(state, regionId);
    const regionStars = countStars(state, rCells);
    const starsNeeded = starsPerUnit - regionStars;
    if (starsNeeded <= 0) continue;

    const empties = emptyCells(state, rCells);
    if (empties.length < 2 || empties.length > 6) continue;

    const coordPairs = empties.map((c) => [c.row, c.col] as [number, number]);
    const result = lookupPattern(coordPairs, starsNeeded);
    if (!result) continue;

    // Stars: return immediately (highest priority)
    if (result.forcedStars.length > 0) {
      const starCells = result.forcedStars
        .map(([r, c]) => ({ row: r, col: c }))
        .filter((c) => state.cells[c.row][c.col] === 'empty');
      if (starCells.length > 0) {
        return {
          id: nextHintId(),
          kind: 'place-star',
          technique: 'simple-shapes',
          resultCells: starCells,
          explanation:
            `Region ${idToLetter(regionId)} needs ${starCount(starsNeeded)} in its ${empties.length} remaining cells, ` +
            `and ${labelList(starCells)} ${starCells.length === 1 ? 'appears' : 'appear'} in every valid arrangement, ` +
            `so ${mustBe(starCells, 'star')}.`,
          highlights: {
            regions: [regionId],
            cells: [...rCells, ...starCells],
          },
        };
      }
    }

    // Crosses: collect best (most crosses wins), return after full star scan
    if (result.forcedCrosses.length > 0 && catalogCrossHint === null) {
      const crossCells = result.forcedCrosses
        .map(([r, c]) => ({ row: r, col: c }))
        .filter(
          (c) =>
            c.row >= 0 && c.row < size &&
            c.col >= 0 && c.col < size &&
            state.cells[c.row][c.col] === 'empty',
        );
      if (crossCells.length > 0) {
        catalogCrossHint = {
          id: nextHintId(),
          kind: 'place-cross',
          technique: 'simple-shapes',
          resultCells: crossCells,
          explanation:
            `Region ${idToLetter(regionId)} needs ${starCount(starsNeeded)} in its ${empties.length} remaining cells, ` +
            `and every valid arrangement puts a star next to ${labelList(crossCells)}, so ${mustBe(crossCells, 'cross')}.`,
          highlights: {
            regions: [regionId],
            cells: [...rCells, ...crossCells],
          },
        };
      }
    }
  }

  if (catalogCrossHint !== null) return catalogCrossHint;

  // Check for 1×4 / 4×1 strips (4-cell regions)
  for (let regionId = 1; regionId <= maxRegionId; regionId += 1) {
    const cells = regionCells(state, regionId);
    if (cells.length !== 4) continue;

    const rows = new Set(cells.map((c) => c.row));
    const cols = new Set(cells.map((c) => c.col));

    // Check if region needs exactly 2 stars and has exactly 2 empty cells
    const regionStars = countStars(state, cells);
    const regionRemaining = starsPerUnit - regionStars;
    const empties = emptyCells(state, cells);
    
    if (regionRemaining === 2 && empties.length === 2) {
      // Check if both empty cells can be stars (no adjacency violations)
      const canPlaceAll = canPlaceAllStars(state, empties);
      if (canPlaceAll) {
        return {
          id: nextHintId(),
          kind: 'place-star',
          technique: 'simple-shapes',
          resultCells: canPlaceAll,
          explanation:
            `Region ${idToLetter(regionId)} is a 1×4 (or 4×1) strip needing its last 2 stars in exactly its 2 empty cells, ` +
            `so ${mustBe(canPlaceAll, 'star')}.`,
          highlights: {
            regions: [regionId],
            cells: canPlaceAll,
          },
        };
      }
    }

    // Horizontal 1×4 (all in same row, four contiguous columns)
    if (rows.size === 1) {
      const row = cells[0].row;
      const sortedCols = [...cols].sort((a, b) => a - b);
      if (sortedCols[3] - sortedCols[0] !== 3) continue; // not contiguous 1×4

      const [c0, c1, c2, c3] = sortedCols;

      // All other cells in this row must be crosses.
      for (let c = 0; c < size; c += 1) {
        if (c >= c0 && c <= c3) continue;
        if (state.cells[row][c] === 'empty') {
          forcedCrosses.push({ row, col: c });
        }
      }

      // Cells directly above and below the strip are adjacent to some star
      // for every valid 2-star placement in the 1×4, so they are also crosses.
      const neighborRows = [row - 1, row + 1];
      for (const nr of neighborRows) {
        if (nr < 0 || nr >= size) continue;
        for (let c = c0; c <= c3; c += 1) {
          if (state.cells[nr][c] === 'empty') {
            forcedCrosses.push({ row: nr, col: c });
          }
        }
      }
    }

    // Vertical 4×1 (all in same column, four contiguous rows)
    if (cols.size === 1) {
      const col = cells[0].col;
      const sortedRows = [...rows].sort((a, b) => a - b);
      if (sortedRows[3] - sortedRows[0] !== 3) continue; // not contiguous 4×1

      const [r0, r1, r2, r3] = sortedRows;

      // All other cells in this column must be crosses.
      for (let r = 0; r < size; r += 1) {
        if (r >= r0 && r <= r3) continue;
        if (state.cells[r][col] === 'empty') {
          forcedCrosses.push({ row: r, col });
        }
      }

      // Cells directly left and right of the strip are adjacent to some star
      // for every valid 2-star placement in the 4×1, so they are also crosses.
      const neighborCols = [col - 1, col + 1];
      for (const nc of neighborCols) {
        if (nc < 0 || nc >= size) continue;
        for (let r = r0; r <= r3; r += 1) {
          if (state.cells[r][nc] === 'empty') {
            forcedCrosses.push({ row: r, col: nc });
          }
        }
      }
    }

    if (forcedCrosses.length) {
      // Deduplicate
      const key = (c: Coords) => `${c.row},${c.col}`;
      const seen = new Set<string>();
      const unique = forcedCrosses.filter((c) => {
        const k = key(c);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });

      return {
        id: nextHintId(),
        kind: 'place-cross',
        technique: 'simple-shapes',
        resultCells: unique,
        explanation:
          `Region ${idToLetter(regionId)} is a 1×4 (or 4×1) strip, so both of its stars lie inside it and the rest of ${formatRow(cells[0].row)} cannot hold a star; ` +
          `that also rules out the cells touching the strip: ${mustBe(unique, 'cross')}.`,
        highlights: {
          regions: [regionId],
          cells: [...cells, ...unique],
        },
      };
    }
  }

  // Helper function to find forced crosses for any simple shape using 2×2 logic
  function findForcedCrossesForShape(shapeCells: Coords[], regionId: number): Coords[] {
    const forced: Coords[] = [];

    // Strategy: Check all 2×2 blocks that include cells from the shape.
    // If a 2×2 block contains 3 cells from the shape, the 4th cell cannot contain a star
    // (would violate 2×2 rule since shape must have 2 stars in 2★).
    //
    // IMPORTANT: This deduction is only valid when at least one of the 3 block cells
    // must be a star. That is guaranteed only when the shape cells outside the block
    // cannot hold all required stars on their own. For ≤4-cell regions this is always
    // true by pigeonhole, but for larger regions we must verify it explicitly.
    const regionStarCount = countStars(state, shapeCells);
    const remainingStars = starsPerUnit - regionStarCount;

    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const block: Coords[] = [
          { row: r, col: c },
          { row: r, col: c + 1 },
          { row: r + 1, col: c },
          { row: r + 1, col: c + 1 },
        ];

        // Count how many shape cells are in this 2×2 block
        const shapeCellsInBlock = block.filter(b =>
          shapeCells.some(sc => sc.row === b.row && sc.col === b.col)
        );

        // If 3 shape cells are in this 2×2 block, the 4th cell cannot have a star —
        // but only if at least one star is guaranteed to land in the 3-cell block subset.
        if (shapeCellsInBlock.length === 3) {
          // Shape cells outside this 2×2 block that can still hold a star.
          const outsideCells = shapeCells.filter(sc =>
            !block.some(b => b.row === sc.row && b.col === sc.col) &&
            state.cells[sc.row][sc.col] !== 'cross'
          );

          // If the remaining stars can all be placed in the outside cells (non-adjacently),
          // no star is forced into the 3-cell block and the 4th cell is not a forced cross.
          if (canPlaceNonAdjacentStars(outsideCells, remainingStars)) {
            continue;
          }

          const fourthCell = block.find(b =>
            !shapeCells.some(sc => sc.row === b.row && sc.col === b.col)
          );
          if (fourthCell && state.cells[fourthCell.row][fourthCell.col] === 'empty') {
            forced.push(fourthCell);
          }
        }
      }
    }

    // Enumeration-based pass: find cells eliminated by ALL valid placements.
    // Catches row/col saturation cases that the 2×2 block heuristic misses.
    if (remainingStars > 0) {
      const eligibleForStar = shapeCells.filter((c) => {
        if (state.cells[c.row][c.col] !== 'empty') return false;
        const nbs = neighbors8(c, size);
        return !nbs.some((nb) => state.cells[nb.row][nb.col] === 'star');
      });

      const placements = getAllValidPlacements(eligibleForStar, remainingStars);

      if (placements.length > 0) {
        for (let r = 0; r < size; r++) {
          for (let c = 0; c < size; c++) {
            if (state.cells[r][c] !== 'empty') continue;
            if (shapeCells.some((sc) => sc.row === r && sc.col === c)) continue;
            if (forced.some((f) => f.row === r && f.col === c)) continue;

            const eliminatedByAll = placements.every((pl) => {
              if (pl.some((s) => Math.abs(s.row - r) <= 1 && Math.abs(s.col - c) <= 1)) return true;
              const rowStars =
                countStars(state, rowCells(state, r)) + pl.filter((s) => s.row === r).length;
              if (rowStars >= starsPerUnit) return true;
              const colStars =
                countStars(state, colCells(state, c)) + pl.filter((s) => s.col === c).length;
              if (colStars >= starsPerUnit) return true;
              return false;
            });

            if (eliminatedByAll) forced.push({ row: r, col: c });
          }
        }
      }
    }

    return forced;
  }

  // Check for L-shapes (4-cell regions)
  const lShapes = findLShapes(state);
  for (const lShape of lShapes) {
    if (lShape.cells.length !== 4) continue;

    const { corner, arms } = lShape;
    
    // CRITICAL FIX: Check for definitive star placements in L-shapes
    // In an L-shape with 4 cells, if two cells in one arm are adjacent to each other,
    // only the far cell (not adjacent to the corner) can be a star
    if (arms.horizontal.length === 1 && arms.vertical.length === 2) {
      const vert0 = arms.vertical[0];
      const vert1 = arms.vertical[1];
      
      // Check if vert0 and vert1 are adjacent to each other
      const vert0AdjacentToVert1 = Math.abs(vert0.row - vert1.row) <= 1 && Math.abs(vert0.col - vert1.col) <= 1;
      
      if (vert0AdjacentToVert1) {
        // Check which one is adjacent to the corner
        const cornerAdjacentToVert0 = Math.abs(corner.row - vert0.row) <= 1 && Math.abs(corner.col - vert0.col) <= 1;
        const cornerAdjacentToVert1 = Math.abs(corner.row - vert1.row) <= 1 && Math.abs(corner.col - vert1.col) <= 1;
        
        // The far cell (not adjacent to corner) is forced
        if (cornerAdjacentToVert0 && !cornerAdjacentToVert1 && getCell(state, vert1) === 'empty') {
          return {
            id: nextHintId(),
            kind: 'place-star',
            technique: 'simple-shapes',
            resultCells: [vert1],
            explanation: `Region ${idToLetter(lShape.regionId)} is an L-shape; its vertical arm cells ${cellLabel(vert0)} and ${cellLabel(vert1)} are adjacent, so the star cannot sit in the arm cell next to the corner and ${mustBe([vert1], 'star')}.`,
            highlights: {
              regions: [lShape.regionId],
              cells: [corner, vert0, vert1],
            },
          };
        }

        if (cornerAdjacentToVert1 && !cornerAdjacentToVert0 && getCell(state, vert0) === 'empty') {
          return {
            id: nextHintId(),
            kind: 'place-star',
            technique: 'simple-shapes',
            resultCells: [vert0],
            explanation: `Region ${idToLetter(lShape.regionId)} is an L-shape; its vertical arm cells ${cellLabel(vert0)} and ${cellLabel(vert1)} are adjacent, so the star cannot sit in the arm cell next to the corner and ${mustBe([vert0], 'star')}.`,
            highlights: {
              regions: [lShape.regionId],
              cells: [corner, vert0, vert1],
            },
          };
        }
      }
    }
    
    // Symmetric case: 2 horizontal, 1 vertical
    if (arms.horizontal.length === 2 && arms.vertical.length === 1) {
      const horiz0 = arms.horizontal[0];
      const horiz1 = arms.horizontal[1];
      
      // Check if horiz0 and horiz1 are adjacent to each other
      const horiz0AdjacentToHoriz1 = Math.abs(horiz0.row - horiz1.row) <= 1 && Math.abs(horiz0.col - horiz1.col) <= 1;
      
      if (horiz0AdjacentToHoriz1) {
        // Check which one is adjacent to the corner
        const cornerAdjacentToHoriz0 = Math.abs(corner.row - horiz0.row) <= 1 && Math.abs(corner.col - horiz0.col) <= 1;
        const cornerAdjacentToHoriz1 = Math.abs(corner.row - horiz1.row) <= 1 && Math.abs(corner.col - horiz1.col) <= 1;
        
        // The far cell (not adjacent to corner) is forced
        if (cornerAdjacentToHoriz0 && !cornerAdjacentToHoriz1 && getCell(state, horiz1) === 'empty') {
          return {
            id: nextHintId(),
            kind: 'place-star',
            technique: 'simple-shapes',
            resultCells: [horiz1],
            explanation: `Region ${idToLetter(lShape.regionId)} is an L-shape; its horizontal arm cells ${cellLabel(horiz0)} and ${cellLabel(horiz1)} are adjacent, so the star cannot sit in the arm cell next to the corner and ${mustBe([horiz1], 'star')}.`,
            highlights: {
              regions: [lShape.regionId],
              cells: [corner, horiz0, horiz1],
            },
          };
        }

        if (cornerAdjacentToHoriz1 && !cornerAdjacentToHoriz0 && getCell(state, horiz0) === 'empty') {
          return {
            id: nextHintId(),
            kind: 'place-star',
            technique: 'simple-shapes',
            resultCells: [horiz0],
            explanation: `Region ${idToLetter(lShape.regionId)} is an L-shape; its horizontal arm cells ${cellLabel(horiz0)} and ${cellLabel(horiz1)} are adjacent, so the star cannot sit in the arm cell next to the corner and ${mustBe([horiz0], 'star')}.`,
            highlights: {
              regions: [lShape.regionId],
              cells: [corner, horiz0, horiz1],
            },
          };
        }
      }
    }

    const lForcedCrosses = findForcedCrossesForShape(lShape.cells, lShape.regionId);

    // Also mark cells that are adjacent to both arms (these would always be adjacent to a star)
    const adjacentCells = new Set<string>();
    for (const cell of lShape.cells) {
      const neighbors = neighbors8(cell, size);
      for (const neighbor of neighbors) {
        if (lShape.cells.some(c => c.row === neighbor.row && c.col === neighbor.col)) {
          continue;
        }
        adjacentCells.add(`${neighbor.row},${neighbor.col}`);
      }
    }

    for (const cellKey of adjacentCells) {
      const [row, col] = cellKey.split(',').map(Number);
      if (state.cells[row][col] !== 'empty') continue;

      const isAdjacentToHorizontalArm = arms.horizontal.some(arm =>
        Math.abs(row - arm.row) <= 1 && Math.abs(col - arm.col) <= 1 &&
        !(row === arm.row && col === arm.col)
      );
      
      const isAdjacentToVerticalArm = arms.vertical.some(arm =>
        Math.abs(row - arm.row) <= 1 && Math.abs(col - arm.col) <= 1 &&
        !(row === arm.row && col === arm.col)
      );

      if (isAdjacentToHorizontalArm && isAdjacentToVerticalArm) {
        lForcedCrosses.push({ row, col });
      }
    }

    if (lForcedCrosses.length > 0) {
      const key = (c: Coords) => `${c.row},${c.col}`;
      const seen = new Set<string>();
      const unique = lForcedCrosses.filter((c) => {
        const k = key(c);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });

      return {
        id: nextHintId(),
        kind: 'place-cross',
        technique: 'simple-shapes',
        resultCells: unique,
          explanation:
            `Region ${idToLetter(lShape.regionId)} must hold both its stars inside the L-shape, so the 2×2 rule and adjacency against those cells rule out ${mustBe(unique, 'cross')}.`,
        highlights: {
          regions: [lShape.regionId],
          cells: [...lShape.cells, ...unique],
        },
      };
    }
  }

  // Check for T-shapes (4-cell regions)
  const tShapes = findTShapes(state);
  for (const tShape of tShapes) {
    if (tShape.cells.length !== 4) continue;

    const tForcedCrosses = findForcedCrossesForShape(tShape.cells, tShape.regionId);

    if (tForcedCrosses.length > 0) {
      const key = (c: Coords) => `${c.row},${c.col}`;
      const seen = new Set<string>();
      const unique = tForcedCrosses.filter((c) => {
        const k = key(c);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });

      return {
        id: nextHintId(),
        kind: 'place-cross',
        technique: 'simple-shapes',
        resultCells: unique,
          explanation:
            `Region ${idToLetter(tShape.regionId)} must hold both its stars inside the T-shape, so the 2×2 rule against those cells rules out ${mustBe(unique, 'cross')}.`,
        highlights: {
          regions: [tShape.regionId],
          cells: [...tShape.cells, ...unique],
        },
      };
    }
  }

  // Check for S-shapes (4-cell regions) - S-shaped tetromino (all rotations/flips)
  for (let regionId = 1; regionId <= maxRegionId; regionId += 1) {
    const cells = regionCells(state, regionId);
    if (cells.length !== 4) continue;

    // Check if it's an S-shape (zigzag pattern)
    // S-shape patterns:
    //   XX      X       XX      X
    //  XX  or  XX  or   X  or  XX
    const rows = new Set(cells.map((c) => c.row));
    const cols = new Set(cells.map((c) => c.col));
    
    // S-shape spans 2 rows and 3 columns (or 3 rows and 2 columns)
    if ((rows.size === 2 && cols.size === 3) || (rows.size === 3 && cols.size === 2)) {
      const sortedRows = [...rows].sort((a, b) => a - b);
      const sortedCols = [...cols].sort((a, b) => a - b);
      
      let isSShape = false;
      
      if (rows.size === 2 && cols.size === 3) {
        // Horizontal S: top row has 2 cells, bottom row has 2 cells, offset
        const topRow = sortedRows[0];
        const bottomRow = sortedRows[1];
        const topRowCells = cells.filter(c => c.row === topRow);
        const bottomRowCells = cells.filter(c => c.row === bottomRow);
        
        if (topRowCells.length === 2 && bottomRowCells.length === 2) {
          const topCols = topRowCells.map(c => c.col).sort((a, b) => a - b);
          const bottomCols = bottomRowCells.map(c => c.col).sort((a, b) => a - b);
          
          // S pattern: top cells are left+middle, bottom cells are middle+right
          // or top cells are middle+right, bottom cells are left+middle
          isSShape = 
            (topCols[0] === bottomCols[0] - 1 && topCols[1] === bottomCols[0] && topCols[1] + 1 === bottomCols[1]) ||
            (topCols[0] === bottomCols[0] && topCols[1] === bottomCols[1] - 1 && topCols[1] + 1 === bottomCols[1]);
        }
      } else if (rows.size === 3 && cols.size === 2) {
        // Vertical S: left column has 2 cells, right column has 2 cells, offset
        const leftCol = sortedCols[0];
        const rightCol = sortedCols[1];
        const leftColCells = cells.filter(c => c.col === leftCol);
        const rightColCells = cells.filter(c => c.col === rightCol);
        
        if (leftColCells.length === 2 && rightColCells.length === 2) {
          const leftRows = leftColCells.map(c => c.row).sort((a, b) => a - b);
          const rightRows = rightColCells.map(c => c.row).sort((a, b) => a - b);
          
          // S pattern: left cells are top+middle, right cells are middle+bottom
          // or left cells are middle+bottom, right cells are top+middle
          isSShape = 
            (leftRows[0] === rightRows[0] - 1 && leftRows[1] === rightRows[0] && leftRows[1] + 1 === rightRows[1]) ||
            (leftRows[0] === rightRows[0] && leftRows[1] === rightRows[1] - 1 && leftRows[1] + 1 === rightRows[1]);
        }
      }
      
      if (isSShape) {
        const sForcedCrosses = findForcedCrossesForShape(cells, regionId);
        
        if (sForcedCrosses.length > 0) {
          const key = (c: Coords) => `${c.row},${c.col}`;
          const seen = new Set<string>();
          const unique = sForcedCrosses.filter((c) => {
            const k = key(c);
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
          });

          return {
            id: nextHintId(),
            kind: 'place-cross',
            technique: 'simple-shapes',
            resultCells: unique,
              explanation:
              `Region ${idToLetter(regionId)} must hold both its stars inside the S-shape, so the 2×2 rule against those cells rules out ${mustBe(unique, 'cross')}.`,
            highlights: {
              regions: [regionId],
              cells: [...cells, ...unique],
            },
          };
        }
      }
    }
  }

  // Check for other simple shapes using general 2×2 + enumeration logic.
  // Use remaining empty cell count (not total region size) so that large regions
  // with many x's already applied are still checked once their live shape is small.
  for (let regionId = 1; regionId <= maxRegionId; regionId += 1) {
    const cells = regionCells(state, regionId);

    // First compute what's still live in the region.
    const regionStars = countStars(state, cells);
    const regionRemaining = starsPerUnit - regionStars;
    const empties = emptyCells(state, cells);

    // Skip if already handled (4-cell strips, L, T, S)
    if (cells.length === 4) {
      const rows = new Set(cells.map((c) => c.row));
      const cols = new Set(cells.map((c) => c.col));
      // Skip 1×4 strips (already handled)
      if (rows.size === 1 || cols.size === 1) continue;
      // Skip L-shapes (already handled)
      const lShapesCheck = findLShapes(state);
      if (lShapesCheck.some(ls => ls.regionId === regionId && ls.cells.length === 4)) continue;
      // Skip T-shapes (already handled)
      const tShapesCheck = findTShapes(state);
      if (tShapesCheck.some(ts => ts.regionId === regionId && ts.cells.length === 4)) continue;
    }

    // Apply when the remaining live shape has 2–8 cells (tractable for enumeration).
    if (regionRemaining > 0 && empties.length >= regionRemaining && empties.length >= 2 && empties.length <= 8) {
      if (empties.length === regionRemaining) {
        // Check if all empty cells can be stars (no adjacency violations)
        const canPlaceAll = canPlaceAllStars(state, empties);
        if (canPlaceAll) {
          return {
            id: nextHintId(),
            kind: 'place-star',
            technique: 'simple-shapes',
            resultCells: canPlaceAll,
            explanation:
              `Region ${idToLetter(regionId)} needs ${regionRemaining} more star(s) and has exactly ${empties.length} empty cell(s) left, so ${mustBe(canPlaceAll, 'star')}.`,
            highlights: {
              regions: [regionId],
              cells: canPlaceAll,
            },
          };
        }
      }
      
      // Forced stars: region cells that appear in every valid placement.
      {
        const eligibleForStar = empties.filter((c) => {
          const nbs = neighbors8(c, size);
          return !nbs.some((nb) => getCell(state, nb) === 'star');
        });
        const placements = getAllValidPlacements(eligibleForStar, regionRemaining);
        if (placements.length > 0) {
          const forcedStars = eligibleForStar.filter((cell) =>
            placements.every((pl) => pl.some((s) => s.row === cell.row && s.col === cell.col)),
          );
          if (forcedStars.length > 0) {
            return {
              id: nextHintId(),
              kind: 'place-star',
              technique: 'simple-shapes',
              resultCells: forcedStars,
              explanation:
                `Region ${idToLetter(regionId)} needs ${starCount(regionRemaining)} in its ${empties.length} remaining cells, ` +
                `and ${labelList(forcedStars)} ${forcedStars.length === 1 ? 'appears' : 'appear'} in every valid arrangement, so ${mustBe(forcedStars, 'star')}.`,
              highlights: {
                regions: [regionId],
                cells: [...cells, ...forcedStars],
              },
            };
          }
        }
      }

      // Forced crosses via 2×2 + enumeration
      const generalForcedCrosses = findForcedCrossesForShape(cells, regionId);
      
      if (generalForcedCrosses.length > 0) {
        const key = (c: Coords) => `${c.row},${c.col}`;
        const seen = new Set<string>();
        const unique = generalForcedCrosses.filter((c) => {
          const k = key(c);
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });

        return {
          id: nextHintId(),
          kind: 'place-cross',
          technique: 'simple-shapes',
          resultCells: unique,
          explanation:
            `Region ${idToLetter(regionId)} needs ${starCount(regionRemaining)} in its ${empties.length} remaining cells, and every valid arrangement puts a star next to ${labelList(unique)} (or leaves it in a saturated row/column), so ${mustBe(unique, 'cross')}.`,
          highlights: {
            regions: [regionId],
            cells: [...cells, ...unique],
          },
        };
      }
    }
  }

  return null;
}

/**
 * Enumerate all valid placements of `count` mutually non-adjacent stars in `cells`.
 */
function getAllValidPlacements(cells: Coords[], count: number): Coords[][] {
  if (count === 0) return [[]];
  if (cells.length < count) return [];
  const results: Coords[][] = [];
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    const remaining = cells.slice(i + 1).filter(
      (c) => Math.abs(c.row - cell.row) > 1 || Math.abs(c.col - cell.col) > 1,
    );
    for (const sub of getAllValidPlacements(remaining, count - 1)) {
      results.push([cell, ...sub]);
    }
  }
  return results;
}

/**
 * Returns true if `count` mutually non-adjacent stars can be placed among `cells`.
 * Uses simple backtracking; cells is typically small (≤ a few cells).
 */
function canPlaceNonAdjacentStars(cells: Coords[], count: number): boolean {
  if (count === 0) return true;
  if (cells.length < count) return false;
  for (let i = 0; i < cells.length; i++) {
    const nonAdj = cells.slice(i + 1).filter(c =>
      Math.abs(c.row - cells[i].row) > 1 || Math.abs(c.col - cells[i].col) > 1
    );
    if (canPlaceNonAdjacentStars(nonAdj, count - 1)) return true;
  }
  return false;
}

/**
 * Helper to check if all empty cells in a region can be marked as stars simultaneously
 */
function canPlaceAllStars(state: PuzzleState, empties: Coords[]): Coords[] | null {
  const safeCells: Coords[] = [];
  
  for (const cell of empties) {
    // Check adjacency with existing stars
    const nbs = neighbors8(cell, state.def.size);
    const hasAdjacentStar = nbs.some(nb => getCell(state, nb) === 'star');
    if (hasAdjacentStar) return null;
    
    // Check adjacency with other cells we're planning to mark as stars
    let adjacentToPlanned = false;
    for (const other of safeCells) {
      const rowDiff = Math.abs(cell.row - other.row);
      const colDiff = Math.abs(cell.col - other.col);
      if (rowDiff <= 1 && colDiff <= 1) {
        adjacentToPlanned = true;
        break;
      }
    }
    if (adjacentToPlanned) return null;
    
    safeCells.push(cell);
  }
  
  return safeCells.length === empties.length ? safeCells : null;
}

/**
 * Find result with deductions support
 */
export function findSimpleShapesResult(state: PuzzleState): TechniqueResult {
  const { size, starsPerUnit } = state.def;
  const deductions: Deduction[] = [];

  // This rule is specific to 10×10 2★ puzzles.
  if (size !== 10 || starsPerUnit !== 2) {
    return { type: 'none' };
  }

  const maxRegionId = 10;

  // Check for 1×4 / 4×1 strips and other simple shapes
  for (let regionId = 1; regionId <= maxRegionId; regionId += 1) {
    const cells = regionCells(state, regionId);
    if (cells.length !== 4) continue;

    const rows = new Set(cells.map((c) => c.row));
    const cols = new Set(cells.map((c) => c.col));
    const regionStars = countStars(state, cells);
    const regionRemaining = starsPerUnit - regionStars;
    const empties = emptyCells(state, cells);

    // Emit area deduction: region's stars must be in these cells
    if (regionRemaining > 0 && empties.length > 0) {
      deductions.push({
        kind: 'area',
        technique: 'simple-shapes',
        areaType: 'region',
        areaId: regionId,
        candidateCells: empties,
        starsRequired: regionRemaining,
        explanation: `Region ${idToLetter(regionId)} needs ${regionRemaining} more star(s) among its ${empties.length} candidate cells.`,
      });
    }

    // For 1×4 strips, emit cell deductions for cells outside the strip
    if (rows.size === 1) {
      const row = cells[0].row;
      const sortedCols = [...cols].sort((a, b) => a - b);
      if (sortedCols[3] - sortedCols[0] === 3) {
        // Horizontal 1×4 strip
        const [c0, c1, c2, c3] = sortedCols;
        for (let c = 0; c < size; c += 1) {
          if (c >= c0 && c <= c3) continue;
          if (state.cells[row][c] === 'empty') {
            deductions.push({
              kind: 'cell',
              technique: 'simple-shapes',
              cell: { row, col: c },
              type: 'forceEmpty',
              explanation: `${cellLabel({ row, col: c })} lies outside the 1×4 strip of region ${idToLetter(regionId)}, which holds both of the region's stars, so it is a cross.`,
            });
          }
        }
      }
    }

    if (cols.size === 1) {
      const col = cells[0].col;
      const sortedRows = [...rows].sort((a, b) => a - b);
      if (sortedRows[3] - sortedRows[0] === 3) {
        // Vertical 4×1 strip
        const [r0, r1, r2, r3] = sortedRows;
        for (let r = 0; r < size; r += 1) {
          if (r >= r0 && r <= r3) continue;
          if (state.cells[r][col] === 'empty') {
            deductions.push({
              kind: 'cell',
              technique: 'simple-shapes',
              cell: { row: r, col },
              type: 'forceEmpty',
              explanation: `${cellLabel({ row: r, col })} lies outside the 4×1 strip of region ${idToLetter(regionId)}, which holds both of the region's stars, so it is a cross.`,
            });
          }
        }
      }
    }
  }

  // Try to find a clear hint first
  const hint = findSimpleShapesHint(state);
  if (hint) {
    // Return hint with deductions so main solver can combine information
    return { type: 'hint', hint, deductions: deductions.length > 0 ? deductions : undefined };
  }

  if (deductions.length > 0) {
    return { type: 'deductions', deductions };
  }

  return { type: 'none' };
}


