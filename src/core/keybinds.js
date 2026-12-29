// Keybinding configuration (~/.keybinds) and browser-safe shortcut docs

export const DEFAULT_KEYBINDS = {
  '\\C-l': 'clear-screen',
  '\\C-r': 'reverse-search-history',
  '\\C-a': 'beginning-of-line',
  '\\C-e': 'end-of-line',
  '\\C-u': 'unix-line-discard',
  '\\C-k': 'kill-line',
  '\\M-w': 'unix-word-rubout',
  '\\C-b': 'backward-char',
  '\\C-f': 'forward-char',
  '\\C-p': 'previous-history',
  '\\C-n': 'next-history',
  '\\M-f': 'forward-word',
  '\\M-b': 'backward-word',
};

export const BROWSER_ALTERNATIVES = [
  ['Ctrl+W (readline)', 'Alt+W / Alt+Backspace', 'Delete previous word'],
  ['Ctrl+W (vim split)', 'Ctrl+S or Alt+W', 'Window prefix (h/j/k/l/v/s/q)'],
  ['Ctrl+T (new tab)', 'Alt+T / Ctrl+B c (tmux)', 'Open new tab/pane'],
  ['Ctrl+N (next/new)', 'Alt+N / Down Arrow', 'Next history / window'],
];

export class KeybindManager {
  constructor() {
    this.bindings = { ...DEFAULT_KEYBINDS };
  }

  loadFromFile(vfs, home, user) {
    this.bindings = { ...DEFAULT_KEYBINDS };
    const path = `${home}/.keybinds`;
    try {
      const content = vfs.readFile(path, user, '/');
      for (const raw of content.split('\n')) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        this.parseLine(line);
      }
    } catch {
      // missing file is fine
    }
  }

  parseLine(line) {
    // supports: bind "\C-l" clear-screen  or  bind \C-l:clear-screen
    const m1 = line.match(/^bind\s+"([^"]+)"\s+(\S+)$/);
    if (m1) {
      this.bindings[m1[1]] = m1[2];
      return true;
    }
    const m2 = line.match(/^bind\s+'([^']+)'\s+(\S+)$/);
    if (m2) {
      this.bindings[m2[1]] = m2[2];
      return true;
    }
    const m3 = line.match(/^bind\s+(\S+):(\S+)$/);
    if (m3) {
      this.bindings[m3[1]] = m3[2];
      return true;
    }
    return false;
  }

  set(key, action) {
    this.bindings[key] = action;
  }

  remove(key) {
    delete this.bindings[key];
  }

  formatList() {
    const lines = ['Current keybindings:'];
    for (const [k, v] of Object.entries(this.bindings)) {
      lines.push(`  "${k}" -> ${v}`);
    }
    lines.push('');
    lines.push('Browser-reserved shortcut alternatives:');
    for (const [orig, alt, desc] of BROWSER_ALTERNATIVES) {
      lines.push(`  ${orig.padEnd(20)} -> ${alt.padEnd(26)} (${desc})`);
    }
    return lines.join('\n');
  }
}
