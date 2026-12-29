// Multi-TTY Manager (Alt+F1 .. Alt+F4) with independent screen buffers and input routing

import { clearScreen, moveTo, showCursor } from './ansi.js';

export class TTY {
  constructor(index, manager) {
    this.index = index; // 1..4
    this.name = `tty${index}`;
    this.manager = manager;
    this.buffer = '';
    this.onData = null; // active input consumer (readline, login, installer, TUI app, etc.)
    this.user = null;
    this.cwd = '/root';
    this.mode = 'boot'; // boot | login | shell | app
  }

  isActive() {
    return this.manager.activeIndex === this.index;
  }

  write(data) {
    const str = String(data);
    this.buffer += str;
    if (this._recordHook) this._recordHook(str);
    // Cap raw history buffer to prevent unbounded memory growth
    if (this.buffer.length > 200000) {
      this.buffer = this.buffer.slice(-140000);
    }
    if (this.isActive()) {
      this.manager.term.write(str);
    }
  }

  writeln(data = '') {
    this.write(String(data) + '\r\n');
  }

  clear() {
    this.buffer = '';
    if (this.isActive()) {
      this.manager.term.write(clearScreen());
    }
  }

  get cols() {
    return this.manager.term.cols || 80;
  }

  get rows() {
    return this.manager.term.rows || 24;
  }
}

export class TTYManager {
  constructor(term) {
    this.term = term;
    this.ttys = new Map();
    this.activeIndex = 1;
    this.globalKeyInterceptor = null; // optional hook for boot/panic/etc.
    for (let i = 1; i <= 4; i++) {
      this.ttys.set(i, new TTY(i, this));
    }
  }

  get(index) {
    return this.ttys.get(index);
  }

  get active() {
    return this.ttys.get(this.activeIndex);
  }

  switchTo(index) {
    if (!this.ttys.has(index) || index === this.activeIndex) return;
    this.activeIndex = index;
    const tty = this.active;
    this.term.write(clearScreen() + moveTo(1, 1) + showCursor());
    // Re-render recent buffer snapshot cleanly
    const snapshot = tty.buffer.length > 60000 ? tty.buffer.slice(-60000) : tty.buffer;
    if (snapshot) this.term.write(snapshot);
    // Notify active TUI app to redraw if it has a resize/refresh hook
    if (tty.onRefresh) tty.onRefresh();
  }

  dispatchInput(data) {
    // Alt+F1..F4 escape sequences: \x1b[1;3P .. \x1b[1;3S or \x1bOP etc.
    if (data === '\x1b[1;3P') { this.switchTo(1); return; }
    if (data === '\x1b[1;3Q') { this.switchTo(2); return; }
    if (data === '\x1b[1;3R') { this.switchTo(3); return; }
    if (data === '\x1b[1;3S') { this.switchTo(4); return; }

    if (this.globalKeyInterceptor) {
      const handled = this.globalKeyInterceptor(data);
      if (handled) return;
    }

    const tty = this.active;
    if (tty && tty.onData) {
      tty.onData(data);
    }
  }
}
