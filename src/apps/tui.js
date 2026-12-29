// Shared raw-mode diff-based TUI engine
// Supports: alternate screen, changed-cell diff redraw, resize handling,
// cursor hide/show, multi-timer cleanup, and clean terminal restore on quit/Ctrl+C.

import { enterAltScreen, exitAltScreen, hideCursor, showCursor, clearScreen, moveTo, SGR } from '../core/ansi.js';

export function createCellBuffer(rows, cols) {
  const total = Math.max(1, rows * cols);
  const chars = new Array(total).fill(' ');
  const styles = new Array(total).fill('');
  return {
    rows,
    cols,
    chars,
    styles,
    clear(ch = ' ', st = '') {
      this.chars.fill(ch);
      this.styles.fill(st);
    },
    set(r, c, ch, st = '') {
      if (r < 0 || r >= this.rows || c < 0 || c >= this.cols) return;
      const idx = r * this.cols + c;
      this.chars[idx] = ch;
      this.styles[idx] = st;
    },
    text(r, c, str, st = '') {
      if (r < 0 || r >= this.rows) return;
      const s = String(str);
      let col = c;
      for (let i = 0; i < s.length; i++) {
        if (col >= this.cols) break;
        if (col >= 0) this.set(r, col, s[i], st);
        col++;
      }
    },
  };
}

export function diffBuffers(prev, curr) {
  if (!prev || prev.rows !== curr.rows || prev.cols !== curr.cols) {
    // Full draw on initial frame or resize
    let out = clearScreen();
    let activeStyle = '';
    for (let r = 0; r < curr.rows; r++) {
      let rowBuf = '';
      for (let c = 0; c < curr.cols; c++) {
        const idx = r * curr.cols + c;
        const st = curr.styles[idx];
        if (st !== activeStyle) {
          rowBuf += st ? (SGR.reset + st) : SGR.reset;
          activeStyle = st;
        }
        rowBuf += curr.chars[idx];
      }
      out += moveTo(r + 1, 1) + rowBuf;
    }
    if (activeStyle) out += SGR.reset;
    return out;
  }

  let out = '';
  let cursorR = -1;
  let cursorC = -1;
  let activeStyle = '';
  for (let r = 0; r < curr.rows; r++) {
    for (let c = 0; c < curr.cols; c++) {
      const idx = r * curr.cols + c;
      if (prev.chars[idx] === curr.chars[idx] && prev.styles[idx] === curr.styles[idx]) continue;
      if (cursorR !== r || cursorC !== c) {
        out += moveTo(r + 1, c + 1);
      }
      const st = curr.styles[idx];
      if (st !== activeStyle) {
        out += st ? (SGR.reset + st) : SGR.reset;
        activeStyle = st;
      }
      out += curr.chars[idx];
      cursorR = r;
      cursorC = c + 1;
    }
  }
  if (activeStyle) out += SGR.reset;
  return out;
}

export function runTUI(tty, { onInit, onKey, onResize, hideCur = true }) {
  return new Promise((resolve) => {
    const prevData = tty.onData;
    const prevRefresh = tty.onRefresh;
    let closed = false;
    let primaryInterval = null;
    const extraIntervals = new Set();
    const timeouts = new Set();
    let prevBuf = null;
    let currBuf = createCellBuffer(tty.rows || 24, tty.cols || 80);

    const stopTimers = () => {
      if (primaryInterval) {
        clearInterval(primaryInterval);
        primaryInterval = null;
      }
      for (const id of extraIntervals) clearInterval(id);
      extraIntervals.clear();
      for (const id of timeouts) clearTimeout(id);
      timeouts.clear();
    };

    const cleanup = (code = 0) => {
      if (closed) return;
      closed = true;
      stopTimers();
      tty.onData = prevData;
      tty.onRefresh = prevRefresh;
      tty.mode = 'shell';
      tty.write(SGR.reset + showCursor() + exitAltScreen());
      resolve(code);
    };

    const ensureBuffer = () => {
      const r = tty.rows || 24;
      const c = tty.cols || 80;
      if (currBuf.rows !== r || currBuf.cols !== c) {
        currBuf = createCellBuffer(r, c);
        prevBuf = null;
      }
      return currBuf;
    };

    const api = {
      tty,
      get cols() { return tty.cols || 80; },
      get rows() { return tty.rows || 24; },
      write: (s) => { if (!closed) tty.write(s); },
      clear: () => { if (!closed) { prevBuf = null; tty.write(clearScreen()); } },
      moveTo: (r, c) => { if (!closed) tty.write(moveTo(r, c)); },
      showCursor: () => { if (!closed) tty.write(showCursor()); },
      hideCursor: () => { if (!closed) tty.write(hideCursor()); },
      // Diff-based frame API: mutate buffer then call flush()
      frame: () => {
        const buf = ensureBuffer();
        buf.clear(' ', '');
        return buf;
      },
      currentFrame: () => ensureBuffer(),
      flush: () => {
        if (closed) return;
        const patch = diffBuffers(prevBuf, currBuf);
        if (patch) tty.write(patch);
        prevBuf = {
          rows: currBuf.rows,
          cols: currBuf.cols,
          chars: currBuf.chars.slice(),
          styles: currBuf.styles.slice(),
        };
      },
      invalidate: () => { prevBuf = null; },
      setInterval: (fn, ms) => {
        if (primaryInterval) clearInterval(primaryInterval);
        primaryInterval = setInterval(() => { if (!closed) fn(); }, ms);
        return primaryInterval;
      },
      addInterval: (fn, ms) => {
        const id = setInterval(() => { if (!closed) fn(); }, ms);
        extraIntervals.add(id);
        return id;
      },
      setTimeout: (fn, ms) => {
        const id = setTimeout(() => {
          timeouts.delete(id);
          if (!closed) fn();
        }, ms);
        timeouts.add(id);
        return id;
      },
      quit: (code = 0) => cleanup(code),
    };

    tty.mode = 'app';
    tty.write(enterAltScreen() + (hideCur ? hideCursor() : showCursor()));
    tty.onData = (data) => {
      if (!closed && onKey) onKey(data, api);
    };
    tty.onRefresh = () => {
      if (!closed) {
        prevBuf = null;
        ensureBuffer();
        if (onResize) onResize(api);
      }
    };

    if (onInit) onInit(api);
  });
}
