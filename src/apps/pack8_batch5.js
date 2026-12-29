// App Pack 8 (Batch 5): sudoku, hangman, wordle, chess (vs AI)
// Uses shared diff-based TUI engine, handles resize, quits cleanly with q or Ctrl+C.

import { runTUI } from './tui.js';
import { SGR } from '../core/ansi.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- 1. sudoku ----------
function isSafeSudoku(board, r, c, val) {
  for (let i = 0; i < 9; i++) {
    if (board[r][i] === val || board[i][c] === val) return false;
  }
  const br = Math.floor(r / 3) * 3;
  const bc = Math.floor(c / 3) * 3;
  for (let dr = 0; dr < 3; dr++) {
    for (let dc = 0; dc < 3; dc++) {
      if (board[br + dr][bc + dc] === val) return false;
    }
  }
  return true;
}

export function generateSudoku(difficulty = 'medium', seed = Date.now()) {
  const rng = mulberry32(seed);
  const solution = Array.from({ length: 9 }, () => Array(9).fill(0));
  const shuffle = (arr) => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const fill = (idx) => {
    if (idx === 81) return true;
    const r = Math.floor(idx / 9);
    const c = idx % 9;
    for (const num of shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9])) {
      if (isSafeSudoku(solution, r, c, num)) {
        solution[r][c] = num;
        if (fill(idx + 1)) return true;
        solution[r][c] = 0;
      }
    }
    return false;
  };
  fill(0);
  const puzzle = solution.map((row) => row.slice());
  const holes = difficulty === 'easy' ? 32 : difficulty === 'hard' ? 50 : 42;
  const indices = shuffle(Array.from({ length: 81 }, (_, i) => i));
  for (let i = 0; i < holes; i++) {
    const idx = indices[i];
    puzzle[Math.floor(idx / 9)][idx % 9] = 0;
  }
  return { puzzle, solution };
}

export function findSudokuConflicts(grid) {
  const bad = new Set();
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const v = grid[r][c];
      if (!v) continue;
      for (let i = 0; i < 9; i++) {
        if (i !== c && grid[r][i] === v) { bad.add(`${r},${c}`); bad.add(`${r},${i}`); }
        if (i !== r && grid[i][c] === v) { bad.add(`${r},${c}`); bad.add(`${i},${c}`); }
      }
      const br = Math.floor(r / 3) * 3;
      const bc = Math.floor(c / 3) * 3;
      for (let dr = 0; dr < 3; dr++) {
        for (let dc = 0; dc < 3; dc++) {
          const rr = br + dr, cc = bc + dc;
          if ((rr !== r || cc !== c) && grid[rr][cc] === v) {
            bad.add(`${r},${c}`);
            bad.add(`${rr},${cc}`);
          }
        }
      }
    }
  }
  return bad;
}

export function isSudokuSolved(grid, solution) {
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      if (grid[r][c] !== solution[r][c]) return false;
    }
  }
  return true;
}

// ---------- 2. hangman ----------
const HANGMAN_WORDS = {
  linux: ['kernel', 'daemon', 'socket', 'symlink', 'initrd', 'runlevel', 'mount', 'crontab', 'archive', 'pipework', 'compiler', 'openrc'],
  code: ['closure', 'pointer', 'mutex', 'parser', 'promise', 'hashmap', 'recursion', 'buffer', 'iterator', 'protocol', 'bytecode'],
  general: ['compass', 'lantern', 'horizon', 'glacier', 'voyage', 'orchard', 'quartz', 'monarch', 'prism', 'harbor', 'meadow'],
};

const HANGMAN_ART = [
  ['  ┌───┐  ', '  │   │  ', '      │  ', '      │  ', '      │  ', '      │  ', '══════╧══'],
  ['  ┌───┐  ', '  │   │  ', '  O   │  ', '      │  ', '      │  ', '      │  ', '══════╧══'],
  ['  ┌───┐  ', '  │   │  ', '  O   │  ', '  │   │  ', '      │  ', '      │  ', '══════╧══'],
  ['  ┌───┐  ', '  │   │  ', '  O   │  ', ' /│   │  ', '      │  ', '      │  ', '══════╧══'],
  ['  ┌───┐  ', '  │   │  ', '  O   │  ', ' /│\\  │  ', '      │  ', '      │  ', '══════╧══'],
  ['  ┌───┐  ', '  │   │  ', '  O   │  ', ' /│\\  │  ', ' /    │  ', '      │  ', '══════╧══'],
  ['  ┌───┐  ', '  │   │  ', '  O   │  ', ' /│\\  │  ', ' / \\  │  ', '      │  ', '══════╧══'],
];

// ---------- 3. wordle ----------
const WORDLE_WORDS = [
  'LINUX', 'SHELL', 'MOUNT', 'CHMOD', 'CHOWN', 'CACHE', 'PATCH', 'BUILD', 'PARSE', 'STACK',
  'QUEUE', 'ARRAY', 'FLOAT', 'PRINT', 'FRAME', 'PIXEL', 'CLOCK', 'FLAME', 'STONE', 'CRANE',
  'SLATE', 'AUDIO', 'TRACE', 'DEBUG', 'SCOPE', 'GRAPH', 'ROUTE', 'FETCH', 'MERGE', 'CLONE',
  'TOKEN', 'PROXY', 'BYTES', 'NODES', 'PIPES', 'PORTS', 'LOCKS', 'TESTS', 'VAULT', 'GHOST',
];

export function scoreWordleGuess(secret, guess) {
  const s = secret.toUpperCase().split('');
  const g = guess.toUpperCase().split('');
  const res = new Array(5).fill('absent');
  const pool = {};
  for (let i = 0; i < 5; i++) {
    if (g[i] === s[i]) res[i] = 'correct';
    else pool[s[i]] = (pool[s[i]] || 0) + 1;
  }
  for (let i = 0; i < 5; i++) {
    if (res[i] === 'correct') continue;
    if (pool[g[i]] > 0) {
      res[i] = 'present';
      pool[g[i]]--;
    }
  }
  return res;
}

// ---------- 4. chess ----------
const UNICODE_PIECES = {
  K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘', P: '♙',
  k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟',
};
const PIECE_VALUE = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 20000 };

export function createInitialChessBoard() {
  return [
    ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'],
    ['p', 'p', 'p', 'p', 'p', 'p', 'p', 'p'],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    ['P', 'P', 'P', 'P', 'P', 'P', 'P', 'P'],
    ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'],
  ];
}

function pieceColor(p) {
  if (!p) return null;
  return p === p.toUpperCase() ? 'w' : 'b';
}

function cloneBoard(b) {
  return b.map((row) => row.slice());
}

function cloneState(st) {
  return {
    castling: { ...st.castling },
  };
}

function inBounds(r, c) {
  return r >= 0 && r < 8 && c >= 0 && c < 8;
}

function findKing(board, side) {
  const target = side === 'w' ? 'K' : 'k';
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) if (board[r][c] === target) return { r, c };
  }
  return null;
}

function isSquareAttacked(board, tr, tc, bySide) {
  const pawnDir = bySide === 'w' ? 1 : -1;
  const pawnCh = bySide === 'w' ? 'P' : 'p';
  for (const dc of [-1, 1]) {
    const pr = tr + pawnDir, pc = tc + dc;
    if (inBounds(pr, pc) && board[pr][pc] === pawnCh) return true;
  }
  const knightCh = bySide === 'w' ? 'N' : 'n';
  for (const [dr, dc] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]) {
    const nr = tr + dr, nc = tc + dc;
    if (inBounds(nr, nc) && board[nr][nc] === knightCh) return true;
  }
  const kingCh = bySide === 'w' ? 'K' : 'k';
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (!dr && !dc) continue;
      const kr = tr + dr, kc = tc + dc;
      if (inBounds(kr, kc) && board[kr][kc] === kingCh) return true;
    }
  }
  const sliders = [
    { dirs: [[-1, 0], [1, 0], [0, -1], [0, 1]], pcs: bySide === 'w' ? ['R', 'Q'] : ['r', 'q'] },
    { dirs: [[-1, -1], [-1, 1], [1, -1], [1, 1]], pcs: bySide === 'w' ? ['B', 'Q'] : ['b', 'q'] },
  ];
  for (const s of sliders) {
    for (const [dr, dc] of s.dirs) {
      let r = tr + dr, c = tc + dc;
      while (inBounds(r, c)) {
        const p = board[r][c];
        if (p) {
          if (s.pcs.includes(p)) return true;
          break;
        }
        r += dr; c += dc;
      }
    }
  }
  return false;
}

export function isInCheck(board, side) {
  const k = findKing(board, side);
  if (!k) return false;
  return isSquareAttacked(board, k.r, k.c, side === 'w' ? 'b' : 'w');
}

export function applyChessMove(board, move, state = { castling: { wK: true, wQ: true, bK: true, bQ: true } }) {
  const next = cloneBoard(board);
  const st = cloneState(state);
  const p = next[move.fr][move.fc];
  next[move.fr][move.fc] = null;
  let placed = p;
  if (p === 'P' && move.tr === 0) placed = 'Q';
  if (p === 'p' && move.tr === 7) placed = 'q';
  next[move.tr][move.tc] = placed;

  if (move.castle === 'K') { next[7][5] = 'R'; next[7][7] = null; }
  if (move.castle === 'Q') { next[7][3] = 'R'; next[7][0] = null; }
  if (move.castle === 'k') { next[0][5] = 'r'; next[0][7] = null; }
  if (move.castle === 'q') { next[0][3] = 'r'; next[0][0] = null; }

  if (p === 'K') { st.castling.wK = false; st.castling.wQ = false; }
  if (p === 'k') { st.castling.bK = false; st.castling.bQ = false; }
  if (move.fr === 7 && move.fc === 0) st.castling.wQ = false;
  if (move.fr === 7 && move.fc === 7) st.castling.wK = false;
  if (move.fr === 0 && move.fc === 0) st.castling.bQ = false;
  if (move.fr === 0 && move.fc === 7) st.castling.bK = false;
  if (move.tr === 7 && move.tc === 0) st.castling.wQ = false;
  if (move.tr === 7 && move.tc === 7) st.castling.wK = false;
  if (move.tr === 0 && move.tc === 0) st.castling.bQ = false;
  if (move.tr === 0 && move.tc === 7) st.castling.bK = false;

  return { board: next, state: st };
}

export function getLegalMoves(board, side, state = { castling: { wK: true, wQ: true, bK: true, bQ: true } }) {
  const pseudo = [];
  const opp = side === 'w' ? 'b' : 'w';
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p || pieceColor(p) !== side) continue;
      const lower = p.toLowerCase();
      if (lower === 'p') {
        const dir = side === 'w' ? -1 : 1;
        const startRow = side === 'w' ? 6 : 1;
        if (inBounds(r + dir, c) && !board[r + dir][c]) {
          pseudo.push({ fr: r, fc: c, tr: r + dir, tc: c });
          if (r === startRow && !board[r + dir * 2][c]) pseudo.push({ fr: r, fc: c, tr: r + dir * 2, tc: c });
        }
        for (const dc of [-1, 1]) {
          const nr = r + dir, nc = c + dc;
          if (inBounds(nr, nc) && board[nr][nc] && pieceColor(board[nr][nc]) === opp) {
            pseudo.push({ fr: r, fc: c, tr: nr, tc: nc });
          }
        }
      } else if (lower === 'n') {
        for (const [dr, dc] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]) {
          const nr = r + dr, nc = c + dc;
          if (inBounds(nr, nc) && pieceColor(board[nr][nc]) !== side) pseudo.push({ fr: r, fc: c, tr: nr, tc: nc });
        }
      } else if (lower === 'b' || lower === 'r' || lower === 'q') {
        const dirs = [];
        if (lower !== 'b') dirs.push([-1, 0], [1, 0], [0, -1], [0, 1]);
        if (lower !== 'r') dirs.push([-1, -1], [-1, 1], [1, -1], [1, 1]);
        for (const [dr, dc] of dirs) {
          let nr = r + dr, nc = c + dc;
          while (inBounds(nr, nc)) {
            const occ = board[nr][nc];
            if (!occ) pseudo.push({ fr: r, fc: c, tr: nr, tc: nc });
            else {
              if (pieceColor(occ) === opp) pseudo.push({ fr: r, fc: c, tr: nr, tc: nc });
              break;
            }
            nr += dr; nc += dc;
          }
        }
      } else if (lower === 'k') {
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if (!dr && !dc) continue;
            const nr = r + dr, nc = c + dc;
            if (inBounds(nr, nc) && pieceColor(board[nr][nc]) !== side) pseudo.push({ fr: r, fc: c, tr: nr, tc: nc });
          }
        }
        if (side === 'w' && r === 7 && c === 4 && !isSquareAttacked(board, 7, 4, 'b')) {
          if (state.castling?.wK && !board[7][5] && !board[7][6] && board[7][7] === 'R' && !isSquareAttacked(board, 7, 5, 'b') && !isSquareAttacked(board, 7, 6, 'b')) {
            pseudo.push({ fr: 7, fc: 4, tr: 7, tc: 6, castle: 'K' });
          }
          if (state.castling?.wQ && !board[7][3] && !board[7][2] && !board[7][1] && board[7][0] === 'R' && !isSquareAttacked(board, 7, 3, 'b') && !isSquareAttacked(board, 7, 2, 'b')) {
            pseudo.push({ fr: 7, fc: 4, tr: 7, tc: 2, castle: 'Q' });
          }
        } else if (side === 'b' && r === 0 && c === 4 && !isSquareAttacked(board, 0, 4, 'w')) {
          if (state.castling?.bK && !board[0][5] && !board[0][6] && board[0][7] === 'r' && !isSquareAttacked(board, 0, 5, 'w') && !isSquareAttacked(board, 0, 6, 'w')) {
            pseudo.push({ fr: 0, fc: 4, tr: 0, tc: 6, castle: 'k' });
          }
          if (state.castling?.bQ && !board[0][3] && !board[0][2] && !board[0][1] && board[0][0] === 'r' && !isSquareAttacked(board, 0, 3, 'w') && !isSquareAttacked(board, 0, 2, 'w')) {
            pseudo.push({ fr: 0, fc: 4, tr: 0, tc: 2, castle: 'q' });
          }
        }
      }
    }
  }
  return pseudo.filter((mv) => !isInCheck(applyChessMove(board, mv, state).board, side));
}

function evaluateBoard(board) {
  let score = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p) continue;
      const val = PIECE_VALUE[p.toLowerCase()] || 0;
      const centerBonus = (3.5 - Math.abs(3.5 - r)) * 4 + (3.5 - Math.abs(3.5 - c)) * 4;
      score += pieceColor(p) === 'w' ? (val + centerBonus) : -(val + centerBonus);
    }
  }
  return score;
}

export function chooseChessAIMove(board, side = 'b', state = { castling: { wK: true, wQ: true, bK: true, bQ: true } }, depth = 2) {
  const moves = getLegalMoves(board, side, state);
  if (moves.length === 0) return null;
  const maxing = side === 'w';
  const minimax = (b, st, turn, d, alpha, beta) => {
    const legals = getLegalMoves(b, turn, st);
    if (legals.length === 0) {
      if (isInCheck(b, turn)) return turn === 'w' ? -99999 - d : 99999 + d;
      return 0;
    }
    if (d === 0) return evaluateBoard(b);
    if (turn === 'w') {
      let best = -Infinity;
      for (const mv of legals) {
        const res = applyChessMove(b, mv, st);
        const val = minimax(res.board, res.state, 'b', d - 1, alpha, beta);
        if (val > best) best = val;
        if (val > alpha) alpha = val;
        if (beta <= alpha) break;
      }
      return best;
    }
    let best = Infinity;
    for (const mv of legals) {
      const res = applyChessMove(b, mv, st);
      const val = minimax(res.board, res.state, 'w', d - 1, alpha, beta);
      if (val < best) best = val;
      if (val < beta) beta = val;
      if (beta <= alpha) break;
    }
    return best;
  };
  let bestMove = moves[0];
  let bestVal = maxing ? -Infinity : Infinity;
  for (const mv of moves) {
    const res = applyChessMove(board, mv, state);
    const val = minimax(res.board, res.state, maxing ? 'b' : 'w', depth - 1, -Infinity, Infinity) + (Math.random() - 0.5) * 6;
    if ((maxing && val > bestVal) || (!maxing && val < bestVal)) {
      bestVal = val;
      bestMove = mv;
    }
  }
  return bestMove;
}

function moveToAlgebraic(board, mv) {
  const files = 'abcdefgh';
  const p = board[mv.fr][mv.fc];
  const cap = board[mv.tr][mv.tc] ? 'x' : '';
  const lead = p && p.toLowerCase() !== 'p' ? p.toUpperCase() : (cap ? files[mv.fc] : '');
  return `${lead}${cap}${files[mv.tc]}${8 - mv.tr}`;
}

export function registerPack8Batch5(registry) {
  // 1. sudoku
  registry.registerPackageCmd('sudoku', 'sudoku', (args, ctx) => {
    if (args.includes('--help') || args.includes('-h')) {
      ctx.stdout([
        'Usage: sudoku [-d easy|medium|hard]',
        'Interactive terminal Sudoku puzzle.',
        'Controls: Arrows/WASD/hjkl move, 1-9 fill, 0/Backspace clear, ? hint, n new, q quit',
        '',
      ].join('\n'));
      return 0;
    }
    let diff = 'medium';
    const dFlag = args.indexOf('-d');
    if (dFlag >= 0 && ['easy', 'medium', 'hard'].includes(args[dFlag + 1])) diff = args[dFlag + 1];

    return runTUI(ctx.tty, {
      onInit: (api) => {
        let puzzle, solution, grid, given, cr = 0, cc = 0, startedAt = Date.now(), solved = false, msg = '';
        const newGame = () => {
          const gen = generateSudoku(diff, Date.now());
          puzzle = gen.puzzle;
          solution = gen.solution;
          grid = puzzle.map((row) => row.slice());
          given = puzzle.map((row) => row.map((v) => v !== 0));
          cr = 0; cc = 0; startedAt = Date.now(); solved = false;
          msg = `New ${diff} puzzle loaded.`;
        };
        const render = () => {
          const buf = api.frame();
          const ox = Math.max(2, Math.floor((api.cols - 37) / 2));
          const oy = Math.max(1, Math.floor((api.rows - 21) / 2));
          const conflicts = findSudokuConflicts(grid);
          const secs = Math.floor((Date.now() - startedAt) / 1000);
          buf.text(oy - 1, ox, `SUDOKU [${diff}]  ${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`, SGR.bold + SGR.cyan);
          buf.text(oy, ox, '╔═══╤═══╤═══╦═══╤═══╤═══╦═══╤═══╤═══╗', SGR.gray);
          for (let r = 0; r < 9; r++) {
            const ry = oy + 1 + r * 2;
            buf.set(ry, ox, '║', SGR.gray);
            for (let c = 0; c < 9; c++) {
              const cx = ox + 1 + c * 4;
              const v = grid[r][c];
              const isCur = r === cr && c === cc;
              const isBad = conflicts.has(`${r},${c}`);
              let st = given[r][c] ? SGR.bold + SGR.brightWhite : SGR.cyan;
              if (isBad) st = SGR.bold + SGR.red;
              if (solved) st = SGR.bold + SGR.green;
              if (isCur) st = SGR.reverse + (isBad ? SGR.red : SGR.yellow);
              buf.text(ry, cx, v ? ` ${v} ` : ' · ', st);
              buf.set(ry, cx + 3, (c % 3 === 2) ? '║' : '│', SGR.gray);
            }
            if (r < 8) {
              const sep = (r % 3 === 2)
                ? '╠═══╪═══╪═══╬═══╪═══╪═══╬═══╪═══╪═══╣'
                : '╟───┼───┼───╫───┼───┼───╫───┼───┼───╢';
              buf.text(ry + 1, ox, sep, SGR.gray);
            }
          }
          buf.text(oy + 18, ox, '╚═══╧═══╧═══╩═══╧═══╧═══╩═══╧═══╧═══╝', SGR.gray);
          buf.text(oy + 19, ox, msg.slice(0, 38), solved ? SGR.bold + SGR.green : SGR.yellow);
          buf.text(api.rows - 1, 1, ' Arrows/WASD/hjkl move  1-9 fill  0/Bksp clear  ? hint  n new  q quit ', SGR.gray);
          api.flush();
        };
        api._handleKey = (d) => {
          if (d === 'q' || d === '\x03' || d === '\x1b') { api.quit(0); return; }
          if (d === 'n') { newGame(); render(); return; }
          if (d === '\x1b[A' || d === 'w' || d === 'k') cr = (cr + 8) % 9;
          else if (d === '\x1b[B' || d === 's' || d === 'j') cr = (cr + 1) % 9;
          else if (d === '\x1b[C' || d === 'd' || d === 'l') cc = (cc + 1) % 9;
          else if (d === '\x1b[D' || d === 'a' || d === 'h') cc = (cc + 8) % 9;
          else if (d === '?') {
            if (!given[cr][cc] && !solved) {
              grid[cr][cc] = solution[cr][cc];
              msg = `Hint placed at R${cr + 1}C${cc + 1}.`;
              if (isSudokuSolved(grid, solution)) { solved = true; msg = 'Solved! Press n for a new puzzle.'; }
            }
          } else if ((d === '0' || d === '\x7f' || d === '\b' || d === 'x') && !given[cr][cc] && !solved) {
            grid[cr][cc] = 0; msg = '';
          } else if (d >= '1' && d <= '9' && !given[cr][cc] && !solved) {
            grid[cr][cc] = Number(d);
            msg = '';
            if (isSudokuSolved(grid, solution)) { solved = true; msg = 'Solved! Press n for a new puzzle.'; }
          }
          render();
        };
        newGame();
        render();
        api.setInterval(() => { if (!solved) render(); }, 1000);
      },
      onResize: (api) => api.invalidate(),
      onKey: (d, api) => api._handleKey?.(d),
    });
  });

  // 2. hangman
  registry.registerPackageCmd('hangman', 'hangman', (args, ctx) => {
    if (args.includes('--help') || args.includes('-h')) {
      ctx.stdout([
        'Usage: hangman [-c linux|code|general] [--list]',
        'Classic terminal word-guessing game with original ASCII art.',
        'Controls: A-Z guess letter, Enter/r new round, q / Ctrl+C quit',
        '',
      ].join('\n'));
      return 0;
    }
    const cats = Object.keys(HANGMAN_WORDS);
    if (args.includes('--list')) { ctx.stdout(cats.join('\n') + '\n'); return 0; }
    let cat = 'linux';
    const cFlag = args.indexOf('-c');
    if (cFlag >= 0 && cats.includes(args[cFlag + 1])) cat = args[cFlag + 1];

    return runTUI(ctx.tty, {
      onInit: (api) => {
        let word = '', guessed = new Set(), wrong = 0, wins = 0, losses = 0, status = 'playing';
        const pick = () => {
          const list = HANGMAN_WORDS[cat];
          word = list[Math.floor(Math.random() * list.length)].toUpperCase();
          guessed = new Set();
          wrong = 0;
          status = 'playing';
        };
        const render = () => {
          const buf = api.frame();
          const ox = Math.max(3, Math.floor((api.cols - 48) / 2));
          const oy = Math.max(2, Math.floor((api.rows - 14) / 2));
          buf.text(oy, ox, `HANGMAN [${cat}]   W:${wins}  L:${losses}   Lives:${6 - wrong}`, SGR.bold + SGR.cyan);
          const art = HANGMAN_ART[Math.min(6, wrong)];
          art.forEach((ln, i) => buf.text(oy + 2 + i, ox, ln, wrong >= 5 ? SGR.red : SGR.brightWhite));

          const masked = word.split('').map((ch) => (guessed.has(ch) || status === 'lost' ? ch : '_')).join(' ');
          buf.text(oy + 4, ox + 14, masked, SGR.bold + (status === 'won' ? SGR.green : status === 'lost' ? SGR.red : SGR.yellow));

          const alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
          for (let i = 0; i < 26; i++) {
            const ch = alpha[i];
            const row = oy + 10 + Math.floor(i / 13);
            const col = ox + (i % 13) * 3;
            let st = SGR.gray;
            if (guessed.has(ch)) st = word.includes(ch) ? SGR.bold + SGR.green : SGR.dim + SGR.red;
            buf.text(row, col, ch, st);
          }

          if (status === 'won') buf.text(oy + 7, ox + 14, 'You guessed it! Press Enter/r.', SGR.bold + SGR.green);
          else if (status === 'lost') buf.text(oy + 7, ox + 14, `Out of lives (${word}). Press Enter/r.`, SGR.bold + SGR.red);
          buf.text(api.rows - 1, 1, ' A-Z guess  Enter/r new word  q / Ctrl+C quit ', SGR.gray);
          api.flush();
        };
        api._handleKey = (d) => {
          if (d === '\x03' || d === '\x1b') { api.quit(0); return; }
          if (status !== 'playing') {
            if (d === 'q' || d === 'Q') { api.quit(0); return; }
            if (d === '\r' || d === 'r' || d === 'R') { pick(); render(); }
            return;
          }
          if (d.length === 1 && /^[a-zA-Z]$/.test(d)) {
            const ch = d.toUpperCase();
            if (guessed.has(ch)) return;
            guessed.add(ch);
            if (!word.includes(ch)) {
              wrong++;
              if (wrong >= 6) { status = 'lost'; losses++; }
            } else if (word.split('').every((c) => guessed.has(c))) {
              status = 'won'; wins++;
            }
            render();
          }
        };
        pick();
        render();
      },
      onResize: (api) => api.invalidate(),
      onKey: (d, api) => api._handleKey?.(d),
    });
  });

  // 3. wordle
  registry.registerPackageCmd('wordle', 'wordle', (args, ctx) => {
    if (args.includes('--help') || args.includes('-h')) {
      ctx.stdout([
        'Usage: wordle',
        'Five-letter word guessing puzzle (6 attempts).',
        'Controls: A-Z type, Backspace erase, Enter submit, r new round (after finish), q/Esc quit',
        '',
      ].join('\n'));
      return 0;
    }

    return runTUI(ctx.tty, {
      onInit: (api) => {
        let secret = '', guesses = [], current = '', status = 'playing', msg = '';
        const newRound = () => {
          secret = WORDLE_WORDS[Math.floor(Math.random() * WORDLE_WORDS.length)];
          guesses = [];
          current = '';
          status = 'playing';
          msg = 'Guess the 5-letter word.';
        };
        const keyRank = { absent: 1, present: 2, correct: 3 };
        const render = () => {
          const buf = api.frame();
          const ox = Math.max(2, Math.floor((api.cols - 21) / 2));
          const oy = Math.max(1, Math.floor((api.rows - 16) / 2));
          buf.text(oy, ox + 3, 'AETHXL WORDLE', SGR.bold + SGR.cyan);

          const keyStates = {};
          for (let r = 0; r < 6; r++) {
            const ry = oy + 2 + r;
            const g = guesses[r];
            const score = g ? scoreWordleGuess(secret, g) : null;
            for (let c = 0; c < 5; c++) {
              const cx = ox + c * 4;
              let ch = '·';
              let st = SGR.gray;
              if (g) {
                ch = g[c];
                const sc = score[c];
                st = sc === 'correct' ? SGR.bold + SGR.bgGreen + SGR.black
                  : sc === 'present' ? SGR.bold + SGR.bgYellow + SGR.black
                    : SGR.bgGray + SGR.white;
                if (!keyStates[ch] || keyRank[sc] > keyRank[keyStates[ch]]) keyStates[ch] = sc;
              } else if (r === guesses.length && c < current.length) {
                ch = current[c];
                st = SGR.bold + SGR.brightWhite;
              }
              buf.text(ry, cx, ` ${ch} `, st);
            }
          }

          const kbRows = ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];
          kbRows.forEach((rowStr, ri) => {
            const startX = Math.max(2, Math.floor((api.cols - rowStr.length * 2) / 2));
            for (let i = 0; i < rowStr.length; i++) {
              const ch = rowStr[i];
              const ks = keyStates[ch];
              const st = ks === 'correct' ? SGR.bold + SGR.green
                : ks === 'present' ? SGR.bold + SGR.yellow
                  : ks === 'absent' ? SGR.dim + SGR.gray
                    : SGR.brightWhite;
              buf.set(oy + 10 + ri, startX + i * 2, ch, st);
            }
          });
          buf.text(oy + 14, Math.max(1, Math.floor((api.cols - msg.length) / 2)), msg, status === 'won' ? SGR.bold + SGR.green : status === 'lost' ? SGR.bold + SGR.red : SGR.yellow);
          buf.text(api.rows - 1, 1, ' A-Z type  Enter submit  Bksp erase  Esc/Ctrl+C quit ', SGR.gray);
          api.flush();
        };
        api._handleKey = (d) => {
          if (d === '\x03' || d === '\x1b') { api.quit(0); return; }
          if (status !== 'playing') {
            if (d === 'q' || d === 'Q') { api.quit(0); return; }
            if (d === '\r' || d === 'r' || d === 'R') { newRound(); render(); }
            return;
          }
          if (d === '\x7f' || d === '\b') {
            current = current.slice(0, -1); render(); return;
          }
          if (d === '\r') {
            if (current.length !== 5) { msg = 'Need 5 letters.'; render(); return; }
            guesses.push(current);
            if (current === secret) { status = 'won'; msg = `Solved in ${guesses.length}/6! Press Enter/r.`; }
            else if (guesses.length >= 6) { status = 'lost'; msg = `Word was ${secret}. Press Enter/r.`; }
            else { msg = ''; }
            current = '';
            render();
            return;
          }
          if (d.length === 1 && /^[a-zA-Z]$/.test(d) && current.length < 5) {
            current += d.toUpperCase();
            render();
          }
        };
        newRound();
        render();
      },
      onResize: (api) => api.invalidate(),
      onKey: (d, api) => api._handleKey?.(d),
    });
  });

  // 4. chess (vs AI)
  registry.registerPackageCmd('chess', 'chess', (args, ctx) => {
    if (args.includes('--help') || args.includes('-h')) {
      ctx.stdout([
        'Usage: chess [-a]',
        'Play chess against a depth-2 alpha-beta AI opponent.',
        '  -a   start in ASCII piece mode instead of Unicode',
        'Controls: Arrows/WASD/hjkl move cursor, Space/Enter select/move, u undo, t glyphs, n new, q quit',
        '',
      ].join('\n'));
      return 0;
    }
    let useAscii = args.includes('-a');

    return runTUI(ctx.tty, {
      onInit: (api) => {
        let board, state, turn, cr = 6, cc = 4, selected = null, legalTargets = [], history = [], undoStack = [], status = 'Your turn (White).';
        let aiBusy = false;

        const newGame = () => {
          board = createInitialChessBoard();
          state = { castling: { wK: true, wQ: true, bK: true, bQ: true } };
          turn = 'w';
          cr = 6; cc = 4; selected = null; legalTargets = [];
          history = []; undoStack = []; aiBusy = false;
          status = 'Your turn (White).';
        };

        const render = () => {
          const buf = api.frame();
          const ox = Math.max(2, Math.floor((api.cols - 48) / 2));
          const oy = Math.max(1, Math.floor((api.rows - 12) / 2));
          buf.text(oy - 1, ox, 'AETHXL CHESS (You: White  AI: Black)', SGR.bold + SGR.cyan);
          buf.text(oy, ox + 3, 'a  b  c  d  e  f  g  h', SGR.gray);

          for (let r = 0; r < 8; r++) {
            buf.text(oy + 1 + r, ox, `${8 - r} `, SGR.gray);
            for (let c = 0; c < 8; c++) {
              const p = board[r][c];
              const isLight = (r + c) % 2 === 0;
              const isCur = r === cr && c === cc;
              const isSel = selected && selected.r === r && selected.c === c;
              const isTgt = legalTargets.some((m) => m.tr === r && m.tc === c);
              let bg = isLight ? SGR.bgGray : SGR.bgBlack;
              if (isTgt) bg = SGR.bgGreen;
              if (isSel) bg = SGR.bgCyan;
              if (isCur) bg = SGR.bgYellow;
              let fg = p ? (pieceColor(p) === 'w' ? SGR.bold + SGR.brightWhite : SGR.bold + SGR.brightRed) : SGR.gray;
              if (isCur || isTgt || isSel) fg = SGR.bold + SGR.black;
              const glyph = p ? (useAscii ? p : UNICODE_PIECES[p]) : (isTgt ? '•' : ' ');
              buf.text(oy + 1 + r, ox + 2 + c * 3, ` ${glyph} `, bg + fg);
            }
          }
          buf.text(oy + 9, ox + 3, 'a  b  c  d  e  f  g  h', SGR.gray);
          buf.text(oy + 10, ox, status.slice(0, 46), SGR.yellow);

          // Move log on right side if room
          const logX = ox + 29;
          if (logX + 14 < api.cols) {
            buf.text(oy, logX, 'Moves:', SGR.bold + SGR.gray);
            const recent = history.slice(-8);
            recent.forEach((mvStr, idx) => buf.text(oy + 1 + idx, logX, mvStr, SGR.brightWhite));
          }
          buf.text(api.rows - 1, 1, ' Arrows/hjkl cursor  Space/Enter pick/move  u undo  t glyphs  n new  q quit ', SGR.gray);
          api.flush();
        };

        const checkEnd = () => {
          const moves = getLegalMoves(board, turn, state);
          if (moves.length === 0) {
            status = isInCheck(board, turn)
              ? (turn === 'w' ? 'Checkmate! Black (AI) wins.' : 'Checkmate! You win!')
              : 'Stalemate! Draw.';
            return true;
          }
          if (isInCheck(board, turn)) status = `${turn === 'w' ? 'White' : 'Black'} is in check!`;
          return false;
        };

        const triggerAI = () => {
          if (checkEnd()) { render(); return; }
          aiBusy = true;
          status = 'AI thinking...';
          render();
          api.setTimeout(() => {
            const mv = chooseChessAIMove(board, 'b', state, 2);
            if (mv) {
              const alg = moveToAlgebraic(board, mv);
              const res = applyChessMove(board, mv, state);
              board = res.board; state = res.state;
              history.push(`${Math.ceil((history.length + 1) / 2)}... ${alg}`);
              turn = 'w';
              status = `AI played ${alg}. Your turn.`;
              checkEnd();
            }
            aiBusy = false;
            render();
          }, 160);
        };

        api._handleKey = (d) => {
          if (d === 'q' || d === '\x03' || d === '\x1b') { api.quit(0); return; }
          if (d === 't') { useAscii = !useAscii; render(); return; }
          if (d === 'n') { newGame(); render(); return; }
          if (d === 'u' && !aiBusy && undoStack.length > 0) {
            const snap = undoStack.pop();
            board = snap.board; state = snap.state; history = snap.history; turn = 'w'; selected = null; legalTargets = [];
            status = 'Undid last turn.';
            render(); return;
          }
          if (aiBusy) return;
          if (d === '\x1b[A' || d === 'w' || d === 'k') cr = (cr + 7) % 8;
          else if (d === '\x1b[B' || d === 's' || d === 'j') cr = (cr + 1) % 8;
          else if (d === '\x1b[C' || d === 'd' || d === 'l') cc = (cc + 1) % 8;
          else if (d === '\x1b[D' || d === 'a' || d === 'h') cc = (cc + 7) % 8;
          else if (d === ' ' || d === '\r') {
            if (turn !== 'w') return;
            const mv = legalTargets.find((m) => m.tr === cr && m.tc === cc);
            if (mv) {
              undoStack.push({ board: cloneBoard(board), state: cloneState(state), history: history.slice() });
              const alg = moveToAlgebraic(board, mv);
              const res = applyChessMove(board, mv, state);
              board = res.board; state = res.state;
              history.push(`${Math.ceil((history.length + 1) / 2)}. ${alg}`);
              selected = null; legalTargets = [];
              turn = 'b';
              triggerAI();
              return;
            }
            const p = board[cr][cc];
            if (p && pieceColor(p) === 'w') {
              selected = { r: cr, c: cc };
              legalTargets = getLegalMoves(board, 'w', state).filter((m) => m.fr === cr && m.fc === cc);
              status = legalTargets.length ? `Selected ${p} (${legalTargets.length} moves).` : `${p} has no legal moves.`;
            } else {
              selected = null; legalTargets = [];
            }
          }
          render();
        };
        newGame();
        render();
      },
      onResize: (api) => api.invalidate(),
      onKey: (d, api) => api._handleKey?.(d),
    });
  });
}
