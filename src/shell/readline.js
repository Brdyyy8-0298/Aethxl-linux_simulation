// Interactive readline with cursor editing, history, Ctrl+R reverse search, Tab completion

export class Readline {
  constructor(tty, opts = {}) {
    this.tty = tty;
    this.prompt = opts.prompt || '$ ';
    this.history = opts.history || [];
    this.completer = opts.completer || null;
    this.keybinds = opts.keybinds || null;
    this.maskInput = opts.maskInput || false;
    this.line = '';
    this.cursor = 0;
    this.histIdx = this.history.length;
    this.searchMode = false;
    this.searchQuery = '';
    this.searchMatch = '';
    this._resolve = null;
  }

  readLine(prompt = this.prompt, mask = false) {
    this.prompt = prompt;
    this.maskInput = mask;
    this.line = '';
    this.cursor = 0;
    this.histIdx = this.history.length;
    this.searchMode = false;
    this.searchQuery = '';
    this.searchMatch = '';
    this.tty.write(this.prompt);
    return new Promise((resolve) => {
      this._resolve = resolve;
    });
  }

  _redraw() {
    if (this.searchMode) {
      this.tty.write(`\r\x1b[2K(reverse-i-search)\`${this.searchQuery}': ${this.searchMatch}`);
      return;
    }
    const displayed = this.maskInput ? '' : this.line;
    this.tty.write(`\r\x1b[2K${this.prompt}${displayed}`);
    if (!this.maskInput) {
      const back = this.line.length - this.cursor;
      if (back > 0) this.tty.write(`\x1b[${back}D`);
    }
  }

  _updateSearch() {
    const q = this.searchQuery;
    if (!q) {
      this.searchMatch = '';
      return;
    }
    for (let i = this.history.length - 1; i >= 0; i--) {
      if (this.history[i].includes(q)) {
        this.searchMatch = this.history[i];
        return;
      }
    }
    this.searchMatch = '';
  }

  handleInput(data) {
    if (!this._resolve) return;

    // Reverse search mode (Ctrl+R)
    if (this.searchMode) {
      if (data === '\r' || data === '\n') {
        this.line = this.searchMatch || this.line;
        this.cursor = this.line.length;
        this.searchMode = false;
        this.tty.write('\r\n');
        const res = this._resolve;
        this._resolve = null;
        if (this.line && this.history[this.history.length - 1] !== this.line) {
          this.history.push(this.line);
        }
        res({ line: this.line, signal: null });
        return;
      }
      if (data === '\x1b' || data === '\x07' || data === '\x03') {
        this.searchMode = false;
        this._redraw();
        return;
      }
      if (data === '\x7f' || data === '\b') {
        this.searchQuery = this.searchQuery.slice(0, -1);
        this._updateSearch();
        this._redraw();
        return;
      }
      if (data === '\x12') {
        // cycle older match
        const idx = this.history.lastIndexOf(this.searchMatch);
        for (let i = (idx > 0 ? idx - 1 : this.history.length - 1); i >= 0; i--) {
          if (this.history[i].includes(this.searchQuery)) {
            this.searchMatch = this.history[i];
            break;
          }
        }
        this._redraw();
        return;
      }
      if (data.length === 1 && data >= ' ') {
        this.searchQuery += data;
        this._updateSearch();
        this._redraw();
      }
      return;
    }

    // Handle multi-char sequences or pasted text
    if (data.startsWith('\x1b')) {
      if (data === '\x1b[A') { // Up
        if (!this.maskInput && this.histIdx > 0) {
          this.histIdx--;
          this.line = this.history[this.histIdx] || '';
          this.cursor = this.line.length;
          this._redraw();
        }
        return;
      }
      if (data === '\x1b[B') { // Down
        if (!this.maskInput && this.histIdx < this.history.length) {
          this.histIdx++;
          this.line = this.history[this.histIdx] || '';
          this.cursor = this.line.length;
          this._redraw();
        }
        return;
      }
      if (data === '\x1b[C') { // Right
        if (!this.maskInput && this.cursor < this.line.length) { this.cursor++; this.tty.write('\x1b[C'); }
        return;
      }
      if (data === '\x1b[D') { // Left
        if (!this.maskInput && this.cursor > 0) { this.cursor--; this.tty.write('\x1b[D'); }
        return;
      }
      if (data === '\x1b[H' || data === '\x1bOH') { // Home
        this.cursor = 0; this._redraw(); return;
      }
      if (data === '\x1b[F' || data === '\x1bOF') { // End
        this.cursor = this.line.length; this._redraw(); return;
      }
      if (data === '\x1b[3~') { // Delete
        if (this.cursor < this.line.length) {
          this.line = this.line.slice(0, this.cursor) + this.line.slice(this.cursor + 1);
          this._redraw();
        }
        return;
      }
      if (data === '\x1bw' || data === '\x1b\x7f') { // Alt+W / Alt+Backspace -> delete prev word (browser-safe Ctrl+W!)
        this._deleteWordBack();
        return;
      }
      if (data === '\x1bf') { // Alt+F forward word
        while (this.cursor < this.line.length && this.line[this.cursor] === ' ') this.cursor++;
        while (this.cursor < this.line.length && this.line[this.cursor] !== ' ') this.cursor++;
        this._redraw();
        return;
      }
      if (data === '\x1bb') { // Alt+B backward word
        while (this.cursor > 0 && this.line[this.cursor - 1] === ' ') this.cursor--;
        while (this.cursor > 0 && this.line[this.cursor - 1] !== ' ') this.cursor--;
        this._redraw();
        return;
      }
      return;
    }

    // Control characters
    if (data === '\r' || data === '\n') {
      this.tty.write('\r\n');
      const result = this.line;
      if (!this.maskInput && result.trim() && this.history[this.history.length - 1] !== result) {
        this.history.push(result);
        if (this.history.length > 500) this.history.shift();
      }
      const res = this._resolve;
      this._resolve = null;
      res({ line: result, signal: null });
      return;
    }

    if (data === '\x03') { // Ctrl+C
      this.tty.write('^C\r\n');
      const res = this._resolve;
      this._resolve = null;
      res({ line: '', signal: 'SIGINT' });
      return;
    }

    if (data === '\x04') { // Ctrl+D
      if (this.line.length === 0) {
        const res = this._resolve;
        this._resolve = null;
        res({ line: null, signal: 'EOF' });
        return;
      }
      if (this.cursor < this.line.length) {
        this.line = this.line.slice(0, this.cursor) + this.line.slice(this.cursor + 1);
        this._redraw();
      }
      return;
    }

    if (data === '\x0c') { // Ctrl+L
      this.tty.clear();
      this._redraw();
      return;
    }

    if (data === '\x12' && !this.maskInput) { // Ctrl+R
      this.searchMode = true;
      this.searchQuery = '';
      this.searchMatch = '';
      this._redraw();
      return;
    }

    if (data === '\x01') { this.cursor = 0; this._redraw(); return; } // Ctrl+A
    if (data === '\x05') { this.cursor = this.line.length; this._redraw(); return; } // Ctrl+E
    if (data === '\x15') { this.line = this.line.slice(this.cursor); this.cursor = 0; this._redraw(); return; } // Ctrl+U
    if (data === '\x0b') { this.line = this.line.slice(0, this.cursor); this._redraw(); return; } // Ctrl+K
    if (data === '\x17') { this._deleteWordBack(); return; } // Ctrl+W (when browser allows)

    if (data === '\x7f' || data === '\b') { // Backspace
      if (this.cursor > 0) {
        this.line = this.line.slice(0, this.cursor - 1) + this.line.slice(this.cursor);
        this.cursor--;
        this._redraw();
      }
      return;
    }

    if (data === '\t' && this.completer && !this.maskInput) {
      const result = this.completer(this.line, this.cursor);
      if (result) {
        if (result.completions && result.completions.length === 1) {
          this.line = result.newLine;
          this.cursor = result.newCursor;
          this._redraw();
        } else if (result.completions && result.completions.length > 1) {
          if (result.newLine && result.newLine !== this.line) {
            this.line = result.newLine;
            this.cursor = result.newCursor;
          }
          this.tty.write('\r\n' + result.completions.join('  ') + '\r\n');
          this._redraw();
        }
      }
      return;
    }

    // Printable characters (supports pasting multiple chars)
    for (const ch of data) {
      if (ch === '\r' || ch === '\n') {
        this.handleInput('\r');
        return;
      }
      if (ch >= ' ') {
        this.line = this.line.slice(0, this.cursor) + ch + this.line.slice(this.cursor);
        this.cursor++;
      }
    }
    this._redraw();
  }

  _deleteWordBack() {
    let i = this.cursor;
    while (i > 0 && this.line[i - 1] === ' ') i--;
    while (i > 0 && this.line[i - 1] !== ' ') i--;
    this.line = this.line.slice(0, i) + this.line.slice(this.cursor);
    this.cursor = i;
    this._redraw();
  }
}
