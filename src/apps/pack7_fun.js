// App Pack 7: snake, tetris, 2048, minesweeper, cmatrix, cowsay, sl

import { runTUI } from './tui.js';
import { clearScreen, moveTo, inverse, green, yellow, red, cyan, bold, gray } from '../core/ansi.js';

export function registerPack7(registry) {
  registry.registerPackageCmd('cowsay', 'cowsay', (args, ctx) => {
    const msg = (args.length ? args.join(' ') : (ctx.stdin || 'Moo from Aethxl Linux!').trim()) || 'Moo!';
    const bar = '-'.repeat(msg.length + 2);
    ctx.stdout([
      ` ${'_'.repeat(msg.length + 2)}`,
      `< ${msg} >`,
      ` ${bar}`,
      '        \\   ^__^',
      '         \\  (oo)\\_______',
      '            (__)\\       )\\/\\',
      '                ||----w |',
      '                ||     ||',
      '',
    ].join('\n'));
    return 0;
  });

  registry.registerPackageCmd('sl', 'sl', async (args, ctx) => {
    const train = [
      '      ====        ________                ___________ ',
      '  _D _|  |_______/        \\__I_I_____===__|_________| ',
      '   |(_)---  |   H\\________/ |   |        =|___ ___|   ',
      '   /     |  |   H  |  |     |   |         ||_| |_||   ',
      '  |      |  |   H  |__--------------------| [___] |   ',
      '  | ________|___H__/__|_____/[][]~\\_______|       |   ',
      '  |/ |   |-----------I_____I [][] []  D   |=======|__ ',
      '__/ =| o |=-~~\\  /~~\\  /~~\\  /~~\\ ____Y___________|__ ',
    ];
    return runTUI(ctx.tty, {
      onInit: (api) => {
        let x = api.cols;
        api.setInterval(() => {
          let out = clearScreen();
          train.forEach((line, r) => {
            const start = Math.max(0, x);
            const slice = x < 0 ? line.slice(-x) : line;
            out += moveTo(6 + r, start + 1) + slice.slice(0, Math.max(0, api.cols - start));
          });
          api.write(out);
          x -= 3;
          if (x < -55) api.quit(0);
        }, 45);
      },
      onKey: (d, api) => { if (d === 'q' || d === '\x03') api.quit(0); },
    });
  });

  registry.registerPackageCmd('cmatrix', 'cmatrix', (args, ctx) => {
    const chars = '01AETHXLabcdef0123456789';
    return runTUI(ctx.tty, {
      onInit: (api) => {
        const drops = Array.from({ length: api.cols }, () => Math.floor(Math.random() * api.rows));
        api.setInterval(() => {
          let out = '';
          for (let c = 0; c < api.cols; c += 2) {
            const r = drops[c];
            out += moveTo(r + 1, c + 1) + green(chars[Math.floor(Math.random() * chars.length)]);
            out += moveTo(((r - 5 + api.rows) % api.rows) + 1, c + 1) + ' ';
            drops[c] = (r + 1) % api.rows;
          }
          api.write(out);
        }, 70);
      },
      onKey: (d, api) => { if (d === 'q' || d === '\x03' || d === '\x1b') api.quit(0); },
    });
  });

  registry.registerPackageCmd('snake', 'snake', (args, ctx) => {
    const W = 28, H = 16;
    let snake = [{ x: 14, y: 8 }, { x: 13, y: 8 }, { x: 12, y: 8 }];
    let dir = { x: 1, y: 0 };
    let food = { x: 20, y: 8 };
    let score = 0, over = false;
    const render = (api) => {
      let out = clearScreen() + moveTo(1, 2) + bold(`SNAKE  Score: ${score}  (Arrows/WASD, q Quit)`);
      out += moveTo(2, 2) + '┌' + '─'.repeat(W) + '┐';
      for (let y = 0; y < H; y++) {
        let row = '';
        for (let x = 0; x < W; x++) {
          if (snake[0].x === x && snake[0].y === y) row += green('@');
          else if (snake.some((s) => s.x === x && s.y === y)) row += green('o');
          else if (food.x === x && food.y === y) row += red('*');
          else row += ' ';
        }
        out += moveTo(3 + y, 2) + '│' + row + '│';
      }
      out += moveTo(3 + H, 2) + '└' + '─'.repeat(W) + '┘';
      if (over) out += moveTo(5 + H, 2) + red('GAME OVER! Press r to restart or q to quit.');
      api.write(out);
    };
    const tick = (api) => {
      if (over) return;
      const head = { x: snake[0].x + dir.x, y: snake[0].y + dir.y };
      if (head.x < 0 || head.x >= W || head.y < 0 || head.y >= H || snake.some((s) => s.x === head.x && s.y === head.y)) {
        over = true; render(api); return;
      }
      snake.unshift(head);
      if (head.x === food.x && head.y === food.y) {
        score += 10;
        food = { x: Math.floor(Math.random() * W), y: Math.floor(Math.random() * H) };
      } else snake.pop();
      render(api);
    };
    return runTUI(ctx.tty, {
      onInit: (api) => { render(api); api.setInterval(() => tick(api), 120); },
      onKey: (d, api) => {
        if (d === 'q' || d === '\x03') { api.quit(0); return; }
        if (d === 'r' && over) { snake = [{ x: 14, y: 8 }, { x: 13, y: 8 }]; dir = { x: 1, y: 0 }; score = 0; over = false; }
        else if ((d === '\x1b[A' || d === 'w') && dir.y === 0) dir = { x: 0, y: -1 };
        else if ((d === '\x1b[B' || d === 's') && dir.y === 0) dir = { x: 0, y: 1 };
        else if ((d === '\x1b[D' || d === 'a') && dir.x === 0) dir = { x: -1, y: 0 };
        else if ((d === '\x1b[C' || d === 'd') && dir.x === 0) dir = { x: 1, y: 0 };
      },
    });
  });

  registry.registerPackageCmd('2048', '2048', (args, ctx) => {
    let grid = Array.from({ length: 4 }, () => [0, 0, 0, 0]);
    let score = 0;
    const spawn = () => {
      const empties = [];
      for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) if (grid[r][c] === 0) empties.push([r, c]);
      if (!empties.length) return;
      const [r, c] = empties[Math.floor(Math.random() * empties.length)];
      grid[r][c] = Math.random() < 0.9 ? 2 : 4;
    };
    const slideRow = (row) => {
      const vals = row.filter(Boolean);
      const out = [];
      for (let i = 0; i < vals.length; i++) {
        if (vals[i] === vals[i + 1]) { out.push(vals[i] * 2); score += vals[i] * 2; i++; }
        else out.push(vals[i]);
      }
      while (out.length < 4) out.push(0);
      return out;
    };
    const move = (dir) => {
      const before = JSON.stringify(grid);
      if (dir === 'left') grid = grid.map(slideRow);
      else if (dir === 'right') grid = grid.map((r) => slideRow([...r].reverse()).reverse());
      else if (dir === 'up') {
        for (let c = 0; c < 4; c++) {
          const col = slideRow([grid[0][c], grid[1][c], grid[2][c], grid[3][c]]);
          for (let r = 0; r < 4; r++) grid[r][c] = col[r];
        }
      } else if (dir === 'down') {
        for (let c = 0; c < 4; c++) {
          const col = slideRow([grid[3][c], grid[2][c], grid[1][c], grid[0][c]]).reverse();
          for (let r = 0; r < 4; r++) grid[r][c] = col[r];
        }
      }
      if (JSON.stringify(grid) !== before) spawn();
    };
    spawn(); spawn();
    const render = (api) => {
      let out = clearScreen() + moveTo(1, 2) + bold(`2048  Score: ${score}  (Arrows/WASD, q Quit)`);
      grid.forEach((row, r) => {
        out += moveTo(3 + r * 2, 2) + row.map((v) => v ? `[${cyan(String(v).padStart(4))}]` : '[    ]').join(' ');
      });
      api.write(out);
    };
    return runTUI(ctx.tty, {
      onInit: render,
      onKey: (d, api) => {
        if (d === 'q' || d === '\x03') { api.quit(0); return; }
        if (d === '\x1b[D' || d === 'a') move('left');
        else if (d === '\x1b[C' || d === 'd') move('right');
        else if (d === '\x1b[A' || d === 'w') move('up');
        else if (d === '\x1b[B' || d === 's') move('down');
        render(api);
      },
    });
  });

  registry.registerPackageCmd('tetris', 'tetris', (args, ctx) => {
    const W = 10, H = 16;
    const shapes = [[[1, 1, 1, 1]], [[1, 1], [1, 1]], [[0, 1, 0], [1, 1, 1]], [[1, 0], [1, 0], [1, 1]]];
    const board = Array.from({ length: H }, () => Array(W).fill(0));
    let piece = { s: shapes[0], x: 3, y: 0 };
    let score = 0, over = false;
    const fits = (s, x, y) => s.every((row, dy) => row.every((v, dx) => !v || (y + dy >= 0 && y + dy < H && x + dx >= 0 && x + dx < W && !board[y + dy][x + dx])));
    const render = (api) => {
      let out = clearScreen() + moveTo(1, 2) + bold(`TETRIS  Score: ${score}  (←/→/↓, Space Drop, q Quit)`);
      for (let y = 0; y < H; y++) {
        let row = '';
        for (let x = 0; x < W; x++) {
          const inP = piece.s[y - piece.y]?.[x - piece.x];
          row += (board[y][x] || inP) ? yellow('██') : ' .';
        }
        out += moveTo(2 + y, 2) + '│' + row + '│';
      }
      out += moveTo(2 + H, 2) + '└' + '──'.repeat(W) + '┘';
      if (over) out += moveTo(4 + H, 2) + red('GAME OVER! Press q to quit.');
      api.write(out);
    };
    const lock = () => {
      piece.s.forEach((row, dy) => row.forEach((v, dx) => { if (v && piece.y + dy >= 0) board[piece.y + dy][piece.x + dx] = 1; }));
      for (let y = H - 1; y >= 0; y--) {
        if (board[y].every(Boolean)) { board.splice(y, 1); board.unshift(Array(W).fill(0)); score += 100; y++; }
      }
      piece = { s: shapes[Math.floor(Math.random() * shapes.length)], x: 3, y: 0 };
      if (!fits(piece.s, piece.x, piece.y)) over = true;
    };
    return runTUI(ctx.tty, {
      onInit: (api) => {
        render(api);
        api.setInterval(() => {
          if (over) return;
          if (fits(piece.s, piece.x, piece.y + 1)) piece.y++;
          else lock();
          render(api);
        }, 420);
      },
      onKey: (d, api) => {
        if (d === 'q' || d === '\x03') { api.quit(0); return; }
        if (d === '\x1b[D' || d === 'a') { if (fits(piece.s, piece.x - 1, piece.y)) piece.x--; }
        else if (d === '\x1b[C' || d === 'd') { if (fits(piece.s, piece.x + 1, piece.y)) piece.x++; }
        else if (d === '\x1b[B' || d === 's') { if (fits(piece.s, piece.x, piece.y + 1)) piece.y++; }
        else if (d === ' ') { while (fits(piece.s, piece.x, piece.y + 1)) piece.y++; lock(); }
        render(api);
      },
    });
  });

  const minesFn = (args, ctx) => {
    const W = 9, H = 9, M = 10;
    const mines = new Set();
    while (mines.size < M) mines.add(`${Math.floor(Math.random() * W)},${Math.floor(Math.random() * H)}`);
    const revealed = new Set(), flagged = new Set();
    let cx = 0, cy = 0, over = false;
    const adj = (x, y) => {
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (mines.has(`${x + dx},${y + dy}`)) n++;
      return n;
    };
    const render = (api) => {
      let out = clearScreen() + moveTo(1, 2) + bold('MINESWEEPER (Arrows move, Enter dig, f flag, q quit)');
      for (let y = 0; y < H; y++) {
        let row = '';
        for (let x = 0; x < W; x++) {
          const k = `${x},${y}`;
          let ch = '·';
          if (revealed.has(k)) ch = mines.has(k) ? red('*') : String(adj(x, y) || ' ');
          else if (flagged.has(k)) ch = yellow('F');
          row += (x === cx && y === cy) ? inverse(` ${ch} `) : ` ${ch} `;
        }
        out += moveTo(3 + y, 2) + row;
      }
      if (over) out += moveTo(4 + H, 2) + red('BOOM! Press q to quit.');
      api.write(out);
    };
    return runTUI(ctx.tty, {
      onInit: render,
      onKey: (d, api) => {
        if (d === 'q' || d === '\x03') { api.quit(0); return; }
        if (d === '\x1b[A' || d === 'k') cy = Math.max(0, cy - 1);
        else if (d === '\x1b[B' || d === 'j') cy = Math.min(H - 1, cy + 1);
        else if (d === '\x1b[D' || d === 'h') cx = Math.max(0, cx - 1);
        else if (d === '\x1b[C' || d === 'l') cx = Math.min(W - 1, cx + 1);
        else if (d === 'f') { const k = `${cx},${cy}`; flagged.has(k) ? flagged.delete(k) : flagged.add(k); }
        else if (d === '\r' && !over) { const k = `${cx},${cy}`; revealed.add(k); if (mines.has(k)) over = true; }
        render(api);
      },
    });
  };
  registry.registerPackageCmd('minesweeper', 'minesweeper', minesFn);
  registry.registerPackageCmd('mines', 'minesweeper', minesFn);
}
