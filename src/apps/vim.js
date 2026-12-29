// Full-featured Vim for Aethxl Linux
// Modes: normal, insert, visual, visual-line, command
// Motions: h j k l w b e 0 $ ^ gg G f/t with counts
// Operators: d y c x p P u Ctrl+R . registers("a) macros(qa..q,@a) marks(ma,'a)
// Search: / ? n N   Command: :w :q :wq :q! :e :s :%s :sp :vsp :set nu/nonu :noh :syntax
// Splits: :sp / :vsp, switch panes with Ctrl+S or Alt+W + h/j/k/l/q (browser-safe Ctrl+W alt)
// Reads ~/.vimrc on startup.

import { runTUI } from './tui.js';
import { SGR, clearScreen, moveTo, inverse, cyan, yellow, green, magenta, gray, blue, bold } from '../core/ansi.js';
import { normalizePath } from '../core/vfs.js';

function highlightLine(line, ext, enabled) {
  if (!enabled) return line;
  if (ext === 'sh' || ext === 'py' || ext === 'conf' || ext === 'recipe') {
    if (/^\s*#/.test(line)) return gray(line);
  }
  if ((ext === 'c' || ext === 'js' || ext === 'h') && /^\s*\/\//.test(line)) return gray(line);
  if (ext === 'vim' && /^\s*"/.test(line)) return gray(line);

  let out = line;
  if (ext === 'md' && /^#{1,6}\s/.test(line)) return bold(cyan(line));

  // Strings & keywords (lightweight ANSI highlighter, non-destructive)
  out = out.replace(/("(?:\\.|[^"])*"|'(?:\\.|[^'])*')/g, `${SGR.green}$1${SGR.reset}`);
  const kwRe = /\b(if|elif|else|fi|for|in|do|done|while|until|case|esac|function|return|def|class|import|from|const|let|var|int|char|void|struct|include|echo|export|source|set|syntax)\b/g;
  if (['sh', 'py', 'js', 'c', 'h', 'vim'].includes(ext)) {
    out = out.replace(kwRe, (m) => `${SGR.yellow}${m}${SGR.reset}`);
  }
  return out;
}

export async function runVim(args, ctx, opts = {}) {
  const isNeovim = Boolean(opts.neovim);
  const startPath = args.find((a) => !a.startsWith('-')) || '';
  const tty = ctx.tty;
  const sys = ctx.sys;
  const user = ctx.user;
  const cwd = ctx.cwd;

  // Read .vimrc defaults
  const config = {
    number: true,
    syntax: true,
    tabstop: 4,
    expandtab: true,
    hlsearch: true,
    ignorecase: false,
  };
  try {
    const rcPath = `${user?.home || '/root'}/.vimrc`;
    if (sys.vfs.exists(rcPath, '/')) {
      for (const raw of sys.vfs.readFile(rcPath, user, '/').split('\n')) {
        const l = raw.trim();
        if (l === 'set number' || l === 'set nu') config.number = true;
        else if (l === 'set nonumber' || l === 'set nonu') config.number = false;
        else if (l === 'syntax on') config.syntax = true;
        else if (l === 'syntax off') config.syntax = false;
        else if (l === 'set ignorecase' || l === 'set ic') config.ignorecase = true;
        else if (l.startsWith('set tabstop=')) config.tabstop = Math.max(1, Number(l.split('=')[1]) || 4);
      }
    }
  } catch {}

  const makeBuffer = (filePath) => {
    const abs = filePath ? normalizePath(filePath, cwd) : '';
    let lines = [''];
    if (abs && sys.vfs.exists(abs, '/')) {
      try {
        const txt = sys.vfs.readFile(abs, user, '/');
        lines = txt.split('\n');
        if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
      } catch {}
    }
    if (!lines.length) lines = [''];
    return {
      path: abs,
      name: filePath || '[No Name]',
      lines,
      row: 0,
      col: 0,
      scroll: 0,
      dirty: false,
      undoStack: [],
      redoStack: [],
    };
  };

  const buffers = [makeBuffer(startPath)];
  let activeIdx = 0;
  let splitMode = null; // null | 'horizontal' | 'vertical'
  let mode = 'normal'; // normal | insert | visual | vline | command | search
  let cmdBuf = '';
  let searchDir = 1;
  let lastSearch = '';
  let statusMsg = isNeovim ? 'NVIM v0.10.2 (Aethxl) — :q to quit, Alt+W/Ctrl+S for splits' : '';
  let countBuf = '';
  let pendingOp = '';     // d | y | c | g | f | t | " | q | @ | m | ' | win
  let selectedReg = '"';
  const registers = { '"': '' };
  const marks = {};
  const macros = {};
  let recordingReg = null;
  let lastChange = null;
  let visAnchor = { row: 0, col: 0 };

  const cur = () => buffers[activeIdx];
  const pushUndo = (buf) => {
    buf.undoStack.push({ lines: [...buf.lines], row: buf.row, col: buf.col });
    if (buf.undoStack.length > 60) buf.undoStack.shift();
    buf.redoStack.length = 0;
  };
  const clamp = (buf) => {
    buf.row = Math.max(0, Math.min(buf.lines.length - 1, buf.row));
    const maxCol = mode === 'insert' ? buf.lines[buf.row].length : Math.max(0, buf.lines[buf.row].length - 1);
    buf.col = Math.max(0, Math.min(maxCol, buf.col));
  };
  const getCount = () => {
    const n = parseInt(countBuf, 10);
    countBuf = '';
    return Number.isFinite(n) && n > 0 ? n : 1;
  };
  const getExt = (name) => {
    const i = name.lastIndexOf('.');
    return i >= 0 ? name.slice(i + 1).toLowerCase() : '';
  };

  const renderPane = (buf, topRow, leftCol, height, width, isActive) => {
    const ext = getExt(buf.name);
    const numW = config.number ? String(Math.max(buf.lines.length, 10)).length + 1 : 0;
    const textW = Math.max(10, width - numW);
    if (buf.row < buf.scroll) buf.scroll = buf.row;
    if (buf.row >= buf.scroll + height) buf.scroll = buf.row - height + 1;

    let out = '';
    for (let i = 0; i < height; i++) {
      const li = buf.scroll + i;
      out += moveTo(topRow + i, leftCol);
      if (li >= buf.lines.length) {
        out += blue('~') + ' '.repeat(Math.max(0, width - 1));
        continue;
      }
      const lineStr = buf.lines[li];
      const numStr = config.number ? `${SGR.gray}${String(li + 1).padStart(numW - 1)} ${SGR.reset}` : '';
      const clipped = lineStr.slice(0, textW);
      let rendered = highlightLine(clipped, ext, config.syntax);

      // Visual highlight
      if (isActive && (mode === 'visual' || mode === 'vline')) {
        const [r1, c1] = visAnchor.row < buf.row || (visAnchor.row === buf.row && visAnchor.col <= buf.col)
          ? [visAnchor.row, visAnchor.col] : [buf.row, buf.col];
        const [r2, c2] = r1 === visAnchor.row && c1 === visAnchor.col ? [buf.row, buf.col] : [visAnchor.row, visAnchor.col];
        if (li >= r1 && li <= r2) {
          if (mode === 'vline' || (li > r1 && li < r2)) rendered = inverse(clipped || ' ');
          else {
            const s = li === r1 ? c1 : 0;
            const e = li === r2 ? c2 + 1 : clipped.length;
            rendered = clipped.slice(0, s) + inverse(clipped.slice(s, e) || ' ') + clipped.slice(e);
          }
        }
      }

      const pad = Math.max(0, textW - clipped.length);
      out += numStr + rendered + ' '.repeat(pad);
    }

    // Status line for pane
    out += moveTo(topRow + height, leftCol);
    const left = ` ${buf.name}${buf.dirty ? ' [+]' : ''}`;
    const right = `${buf.row + 1},${buf.col + 1} `;
    const bar = left + ' '.repeat(Math.max(1, width - left.length - right.length)) + right;
    out += isActive ? inverse(bar.slice(0, width)) : `${SGR.bgGray}${SGR.white}${bar.slice(0, width)}${SGR.reset}`;
    return out;
  };

  const render = (api) => {
    const cols = api.cols;
    const rows = api.rows;
    const bodyH = Math.max(3, rows - 2);
    let out = clearScreen();

    if (splitMode === 'horizontal' && buffers.length >= 2) {
      const h1 = Math.floor(bodyH / 2);
      const h2 = bodyH - h1 - 1;
      out += renderPane(buffers[0], 1, 1, h1, cols, activeIdx === 0);
      out += renderPane(buffers[1], 1 + h1 + 1, 1, h2, cols, activeIdx === 1);
    } else if (splitMode === 'vertical' && buffers.length >= 2) {
      const w1 = Math.floor((cols - 1) / 2);
      const w2 = cols - w1 - 1;
      out += renderPane(buffers[0], 1, 1, bodyH, w1, activeIdx === 0);
      for (let r = 1; r <= bodyH + 1; r++) out += moveTo(r, w1 + 1) + gray('│');
      out += renderPane(buffers[1], 1, w1 + 2, bodyH, w2, activeIdx === 1);
    } else {
      out += renderPane(buffers[activeIdx], 1, 1, bodyH, cols, true);
    }

    // Bottom command/mode bar
    out += moveTo(rows, 1);
    if (mode === 'command') {
      out += `:${cmdBuf}`;
    } else if (mode === 'search') {
      out += `${searchDir === 1 ? '/' : '?'}${cmdBuf}`;
    } else {
      const modeLabel = mode === 'insert' ? bold('-- INSERT -- ')
        : mode === 'visual' ? bold('-- VISUAL -- ')
        : mode === 'vline' ? bold('-- VISUAL LINE -- ')
        : '';
      const rec = recordingReg ? magenta(`recording @${recordingReg} `) : '';
      out += `${modeLabel}${rec}${statusMsg}`;
    }

    // Position real cursor
    const b = cur();
    const numW = config.number ? String(Math.max(b.lines.length, 10)).length + 1 : 0;
    if (mode === 'command' || mode === 'search') {
      out += moveTo(rows, cmdBuf.length + 2);
    } else {
      let topRow = 1, leftCol = 1;
      if (splitMode === 'horizontal' && activeIdx === 1) topRow = Math.floor(bodyH / 2) + 2;
      if (splitMode === 'vertical' && activeIdx === 1) leftCol = Math.floor((cols - 1) / 2) + 2;
      out += moveTo(topRow + (b.row - b.scroll), leftCol + numW + b.col);
    }
    api.write(out);
  };

  const doSave = (buf, targetName = null) => {
    const p = targetName ? normalizePath(targetName, cwd) : buf.path;
    if (!p) { statusMsg = `${SGR.red}E32: No file name${SGR.reset}`; return false; }
    try {
      sys.vfs.writeFile(p, buf.lines.join('\n') + '\n', user, '/');
      buf.path = p;
      buf.name = targetName || buf.name;
      buf.dirty = false;
      statusMsg = `"${buf.name}" ${buf.lines.length}L written`;
      return true;
    } catch (err) {
      statusMsg = `${SGR.red}E212: Can't open file for writing: ${err.message}${SGR.reset}`;
      return false;
    }
  };

  const findNext = (buf, term, dir) => {
    if (!term) return false;
    const flags = config.ignorecase ? 'i' : '';
    const re = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
    for (let step = 1; step <= buf.lines.length; step++) {
      const r = (buf.row + dir * step + buf.lines.length) % buf.lines.length;
      const m = buf.lines[r].match(re);
      if (m) {
        buf.row = r;
        buf.col = m.index;
        return true;
      }
    }
    statusMsg = `Pattern not found: ${term}`;
    return false;
  };

  const execCommand = (line, api) => {
    const c = line.trim();
    const b = cur();
    if (!c) return;
    if (/^\d+$/.test(c)) { b.row = Math.min(b.lines.length - 1, Math.max(0, Number(c) - 1)); b.col = 0; return; }
    if (c === 'q') {
      if (b.dirty) { statusMsg = `${SGR.red}E37: No write since last change (add ! to override)${SGR.reset}`; return; }
      if (splitMode && buffers.length > 1) { buffers.splice(activeIdx, 1); activeIdx = 0; splitMode = null; return; }
      api.quit(0); return;
    }
    if (c === 'q!' || c === 'qa!' || c === 'qa') { api.quit(0); return; }
    if (c === 'w') { doSave(b); return; }
    if (c.startsWith('w ')) { doSave(b, c.slice(2).trim()); return; }
    if (c === 'wq' || c === 'x') {
      if (doSave(b)) api.quit(0);
      return;
    }
    if (c === 'wq!') { doSave(b); api.quit(0); return; }
    if (c.startsWith('e ')) {
      buffers[activeIdx] = makeBuffer(c.slice(2).trim());
      statusMsg = `Opened ${buffers[activeIdx].name}`;
      return;
    }
    if (c.startsWith('sp') || c.startsWith('split')) {
      const f = c.split(/\s+/)[1] || b.path;
      buffers[1] = makeBuffer(f);
      splitMode = 'horizontal';
      activeIdx = 1;
      statusMsg = 'Horizontal split (Alt+W or Ctrl+S then j/k/q)';
      return;
    }
    if (c.startsWith('vsp') || c.startsWith('vsplit')) {
      const f = c.split(/\s+/)[1] || b.path;
      buffers[1] = makeBuffer(f);
      splitMode = 'vertical';
      activeIdx = 1;
      statusMsg = 'Vertical split (Alt+W or Ctrl+S then h/l/q)';
      return;
    }
    if (c === 'set number' || c === 'set nu') { config.number = true; return; }
    if (c === 'set nonumber' || c === 'set nonu') { config.number = false; return; }
    if (c === 'syntax on') { config.syntax = true; return; }
    if (c === 'syntax off') { config.syntax = false; return; }
    if (c === 'noh') { statusMsg = ''; return; }

    // :s/old/new/g  and  :%s/old/new/g
    const subM = c.match(/^(%?)s\/([^/]*)\/([^/]*)\/([gi]*)$/);
    if (subM) {
      pushUndo(b);
      const [, all, pat, rep, fl] = subM;
      const re = new RegExp(pat, fl);
      let count = 0;
      if (all === '%') {
        b.lines = b.lines.map((l) => l.replace(re, () => { count++; return rep; }));
      } else {
        b.lines[b.row] = b.lines[b.row].replace(re, () => { count++; return rep; });
      }
      b.dirty = true;
      statusMsg = `${count} substitution(s)`;
      return;
    }
    statusMsg = `E492: Not an editor command: ${c}`;
  };

  const handleKey = (d, api, isReplay = false) => {
    const b = cur();
    statusMsg = '';

    // Record macro
    if (recordingReg && !isReplay && !(mode === 'normal' && d === 'q' && !pendingOp)) {
      macros[recordingReg] = (macros[recordingReg] || '') + d;
    }

    if (mode === 'command' || mode === 'search') {
      if (d === '\x1b') { mode = 'normal'; cmdBuf = ''; render(api); return; }
      if (d === '\x7f' || d === '\b') {
        cmdBuf = cmdBuf.slice(0, -1);
        if (cmdBuf === '' && d === '\x7f') { /* stay */ }
        render(api);
        return;
      }
      if (d === '\r' || d === '\n') {
        const val = cmdBuf;
        const m = mode;
        mode = 'normal';
        cmdBuf = '';
        if (m === 'command') execCommand(val, api);
        else { lastSearch = val; findNext(b, val, searchDir); }
        clamp(b);
        render(api);
        return;
      }
      if (d.length === 1 && d >= ' ') cmdBuf += d;
      render(api);
      return;
    }

    if (mode === 'insert') {
      if (d === '\x1b') { mode = 'normal'; if (b.col > 0) b.col--; clamp(b); render(api); return; }
      if (d === '\r' || d === '\n') {
        const before = b.lines[b.row].slice(0, b.col);
        const after = b.lines[b.row].slice(b.col);
        b.lines.splice(b.row, 1, before, after);
        b.row++; b.col = 0; b.dirty = true;
        render(api); return;
      }
      if (d === '\x7f' || d === '\b') {
        if (b.col > 0) {
          b.lines[b.row] = b.lines[b.row].slice(0, b.col - 1) + b.lines[b.row].slice(b.col);
          b.col--; b.dirty = true;
        } else if (b.row > 0) {
          const prevLen = b.lines[b.row - 1].length;
          b.lines[b.row - 1] += b.lines[b.row];
          b.lines.splice(b.row, 1);
          b.row--; b.col = prevLen; b.dirty = true;
        }
        render(api); return;
      }
      if (d === '\t') {
        const sp = ' '.repeat(config.tabstop);
        b.lines[b.row] = b.lines[b.row].slice(0, b.col) + sp + b.lines[b.row].slice(b.col);
        b.col += sp.length; b.dirty = true;
        render(api); return;
      }
      if (d === '\x1b[A') { b.row--; clamp(b); render(api); return; }
      if (d === '\x1b[B') { b.row++; clamp(b); render(api); return; }
      if (d === '\x1b[C') { b.col++; clamp(b); render(api); return; }
      if (d === '\x1b[D') { b.col--; clamp(b); render(api); return; }
      if (d >= ' ') {
        b.lines[b.row] = b.lines[b.row].slice(0, b.col) + d + b.lines[b.row].slice(b.col);
        b.col += d.length; b.dirty = true;
      }
      render(api);
      return;
    }

    // Window prefix (Ctrl+S or Alt+W) for browser-safe Ctrl+W alternative
    if (pendingOp === 'win') {
      pendingOp = '';
      if (d === 'h' || d === 'l' || d === 'j' || d === 'k' || d === 'w') {
        if (buffers.length >= 2) activeIdx = activeIdx === 0 ? 1 : 0;
      } else if (d === 's') { execCommand('sp', api); }
      else if (d === 'v') { execCommand('vsp', api); }
      else if (d === 'q') { execCommand('q', api); }
      render(api);
      return;
    }

    if (d === '\x13' || d === '\x1bw' || d === '\x17') { // Ctrl+S, Alt+W, Ctrl+W
      pendingOp = 'win';
      statusMsg = '-- WINDOW (h/j/k/l/s/v/q) --';
      render(api);
      return;
    }

    // Pending single-arg operators
    if (pendingOp === 'g') {
      pendingOp = '';
      if (d === 'g') { b.row = 0; b.col = 0; }
      render(api); return;
    }
    if (pendingOp === 'f' || pendingOp === 't') {
      const op = pendingOp; pendingOp = '';
      const idx = b.lines[b.row].indexOf(d, b.col + 1);
      if (idx >= 0) b.col = op === 'f' ? idx : Math.max(b.col, idx - 1);
      render(api); return;
    }
    if (pendingOp === '"') { pendingOp = ''; selectedReg = d; statusMsg = `register "${d}`; render(api); return; }
    if (pendingOp === 'q') { pendingOp = ''; recordingReg = d; statusMsg = `recording @${d}`; render(api); return; }
    if (pendingOp === '@') {
      pendingOp = '';
      const seq = macros[d];
      if (seq) { for (const ch of seq) handleKey(ch, api, true); }
      render(api); return;
    }
    if (pendingOp === 'm') { pendingOp = ''; marks[d] = { row: b.row, col: b.col }; statusMsg = `mark '${d}`; render(api); return; }
    if (pendingOp === "'") {
      pendingOp = '';
      if (marks[d]) { b.row = marks[d].row; b.col = marks[d].col; clamp(b); }
      render(api); return;
    }
    if (pendingOp === 'd' || pendingOp === 'y' || pendingOp === 'c') {
      const op = pendingOp; pendingOp = '';
      const n = getCount();
      if (d === op) {
        if (op !== 'y') pushUndo(b);
        const removed = b.lines.slice(b.row, b.row + n);
        registers[selectedReg] = registers['"'] = removed.join('\n') + '\n';
        if (op === 'd') {
          b.lines.splice(b.row, n);
          if (!b.lines.length) b.lines = [''];
          b.dirty = true;
          lastChange = () => { pushUndo(b); b.lines.splice(b.row, 1); if (!b.lines.length) b.lines = ['']; b.dirty = true; };
        } else if (op === 'c') {
          b.lines.splice(b.row, n, '');
          b.col = 0; b.dirty = true; mode = 'insert';
        }
        statusMsg = `${removed.length} line(s) ${op === 'y' ? 'yanked' : op === 'c' ? 'changed' : 'deleted'}`;
      } else if (d === 'w') {
        const line = b.lines[b.row];
        let e = b.col;
        while (e < line.length && !/\s/.test(line[e])) e++;
        while (e < line.length && /\s/.test(line[e])) e++;
        registers[selectedReg] = registers['"'] = line.slice(b.col, e);
        if (op !== 'y') {
          pushUndo(b);
          b.lines[b.row] = line.slice(0, b.col) + line.slice(e);
          b.dirty = true;
          if (op === 'c') mode = 'insert';
        }
      }
      selectedReg = '"';
      clamp(b); render(api); return;
    }

    // Visual mode actions
    if (mode === 'visual' || mode === 'vline') {
      if (d === '\x1b' || d === 'v' || d === 'V') { mode = 'normal'; render(api); return; }
      if (d === 'd' || d === 'y') {
        const r1 = Math.min(visAnchor.row, b.row);
        const r2 = Math.max(visAnchor.row, b.row);
        if (mode === 'vline') {
          const slice = b.lines.slice(r1, r2 + 1);
          registers['"'] = slice.join('\n') + '\n';
          if (d === 'd') { pushUndo(b); b.lines.splice(r1, r2 - r1 + 1); if (!b.lines.length) b.lines = ['']; b.row = r1; b.dirty = true; }
        } else {
          registers['"'] = b.lines.slice(r1, r2 + 1).join('\n');
          if (d === 'd') { pushUndo(b); b.lines.splice(r1, r2 - r1 + 1); if (!b.lines.length) b.lines = ['']; b.row = r1; b.dirty = true; }
        }
        mode = 'normal'; clamp(b); render(api); return;
      }
    }

    // Numeric counts
    if (/^[1-9]$/.test(d) || (d === '0' && countBuf !== '')) {
      countBuf += d;
      return;
    }

    // Motions & normal commands
    if (d === 'h' || d === '\x1b[D') { b.col -= getCount(); }
    else if (d === 'l' || d === '\x1b[C') { b.col += getCount(); }
    else if (d === 'j' || d === '\x1b[B') { b.row += getCount(); }
    else if (d === 'k' || d === '\x1b[A') { b.row -= getCount(); }
    else if (d === '0') { b.col = 0; }
    else if (d === '$') { b.col = Math.max(0, b.lines[b.row].length - 1); }
    else if (d === '^') { b.col = (b.lines[b.row].match(/^\s*/)?.[0].length || 0); }
    else if (d === 'G') { b.row = countBuf ? getCount() - 1 : b.lines.length - 1; b.col = 0; }
    else if (d === 'g') { pendingOp = 'g'; }
    else if (d === 'w') {
      const n = getCount();
      for (let k = 0; k < n; k++) {
        const line = b.lines[b.row];
        let c = b.col;
        while (c < line.length && !/\s/.test(line[c])) c++;
        while (c < line.length && /\s/.test(line[c])) c++;
        if (c >= line.length && b.row < b.lines.length - 1) { b.row++; b.col = 0; }
        else b.col = c;
      }
    } else if (d === 'b') {
      const n = getCount();
      for (let k = 0; k < n; k++) {
        let c = b.col;
        if (c === 0 && b.row > 0) { b.row--; b.col = Math.max(0, b.lines[b.row].length - 1); continue; }
        const line = b.lines[b.row];
        while (c > 0 && /\s/.test(line[c - 1])) c--;
        while (c > 0 && !/\s/.test(line[c - 1])) c--;
        b.col = c;
      }
    } else if (d === 'e') {
      const line = b.lines[b.row];
      let c = b.col + 1;
      while (c < line.length && /\s/.test(line[c])) c++;
      while (c < line.length - 1 && !/\s/.test(line[c + 1])) c++;
      b.col = Math.min(Math.max(0, line.length - 1), c);
    }
    else if (d === 'f' || d === 't') { pendingOp = d; }
    else if (d === 'i') { pushUndo(b); mode = 'insert'; }
    else if (d === 'a') { pushUndo(b); if (b.lines[b.row].length) b.col++; mode = 'insert'; }
    else if (d === 'I') { pushUndo(b); b.col = 0; mode = 'insert'; }
    else if (d === 'A') { pushUndo(b); b.col = b.lines[b.row].length; mode = 'insert'; }
    else if (d === 'o') { pushUndo(b); b.lines.splice(b.row + 1, 0, ''); b.row++; b.col = 0; b.dirty = true; mode = 'insert'; }
    else if (d === 'O') { pushUndo(b); b.lines.splice(b.row, 0, ''); b.col = 0; b.dirty = true; mode = 'insert'; }
    else if (d === 'x') {
      pushUndo(b);
      const n = getCount();
      b.lines[b.row] = b.lines[b.row].slice(0, b.col) + b.lines[b.row].slice(b.col + n);
      b.dirty = true;
    }
    else if (d === 'p' || d === 'P') {
      const content = registers[selectedReg] || registers['"'] || '';
      if (content) {
        pushUndo(b);
        if (content.endsWith('\n')) {
          const ins = content.slice(0, -1).split('\n');
          b.lines.splice(d === 'p' ? b.row + 1 : b.row, 0, ...ins);
          if (d === 'p') b.row++;
        } else {
          const pos = d === 'p' ? b.col + 1 : b.col;
          b.lines[b.row] = b.lines[b.row].slice(0, pos) + content + b.lines[b.row].slice(pos);
        }
        b.dirty = true;
      }
      selectedReg = '"';
    }
    else if (d === 'u') {
      const prev = b.undoStack.pop();
      if (prev) {
        b.redoStack.push({ lines: [...b.lines], row: b.row, col: b.col });
        b.lines = prev.lines; b.row = prev.row; b.col = prev.col;
        statusMsg = 'undid';
      }
    }
    else if (d === '\x12') { // Ctrl+R redo
      const nxt = b.redoStack.pop();
      if (nxt) {
        b.undoStack.push({ lines: [...b.lines], row: b.row, col: b.col });
        b.lines = nxt.lines; b.row = nxt.row; b.col = nxt.col;
        statusMsg = 'redid';
      }
    }
    else if (d === '.') { if (lastChange) lastChange(); }
    else if (d === 'd' || d === 'y' || d === 'c' || d === '"' || d === '@' || d === 'm' || d === "'") { pendingOp = d; }
    else if (d === 'q') {
      if (recordingReg) { statusMsg = `stopped recording @${recordingReg}`; recordingReg = null; }
      else pendingOp = 'q';
    }
    else if (d === 'v') { mode = 'visual'; visAnchor = { row: b.row, col: b.col }; }
    else if (d === 'V') { mode = 'vline'; visAnchor = { row: b.row, col: b.col }; }
    else if (d === ':') { mode = 'command'; cmdBuf = ''; }
    else if (d === '/') { mode = 'search'; searchDir = 1; cmdBuf = ''; }
    else if (d === '?') { mode = 'search'; searchDir = -1; cmdBuf = ''; }
    else if (d === 'n') { findNext(b, lastSearch, searchDir); }
    else if (d === 'N') { findNext(b, lastSearch, -searchDir); }
    else if (d === '\x03') { statusMsg = 'Type :q<Enter> to exit Vim'; }

    clamp(b);
    render(api);
  };

  return runTUI(tty, {
    hideCur: false,
    onInit: render,
    onResize: render,
    onKey: (d, api) => handleKey(d, api, false),
  });
}
