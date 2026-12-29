// ANSI escape helpers and terminal formatting utilities

export const ESC = '\x1b';
export const CSI = '\x1b[';

export const SGR = {
  reset: `${CSI}0m`,
  bold: `${CSI}1m`,
  dim: `${CSI}2m`,
  italic: `${CSI}3m`,
  underline: `${CSI}4m`,
  blink: `${CSI}5m`,
  reverse: `${CSI}7m`,
  hidden: `${CSI}8m`,
  strike: `${CSI}9m`,
  black: `${CSI}30m`,
  red: `${CSI}31m`,
  green: `${CSI}32m`,
  yellow: `${CSI}33m`,
  blue: `${CSI}34m`,
  magenta: `${CSI}35m`,
  cyan: `${CSI}36m`,
  white: `${CSI}37m`,
  gray: `${CSI}90m`,
  brightRed: `${CSI}91m`,
  brightGreen: `${CSI}92m`,
  brightYellow: `${CSI}93m`,
  brightBlue: `${CSI}94m`,
  brightMagenta: `${CSI}95m`,
  brightCyan: `${CSI}96m`,
  brightWhite: `${CSI}97m`,
  bgBlack: `${CSI}40m`,
  bgRed: `${CSI}41m`,
  bgGreen: `${CSI}42m`,
  bgYellow: `${CSI}43m`,
  bgBlue: `${CSI}44m`,
  bgMagenta: `${CSI}45m`,
  bgCyan: `${CSI}46m`,
  bgWhite: `${CSI}47m`,
  bgGray: `${CSI}100m`,
};

export function style(text, ...codes) {
  if (!codes.length) return String(text);
  return codes.join('') + String(text) + SGR.reset;
}

export const bold = (t) => style(t, SGR.bold);
export const dim = (t) => style(t, SGR.dim);
export const red = (t) => style(t, SGR.red);
export const green = (t) => style(t, SGR.green);
export const yellow = (t) => style(t, SGR.yellow);
export const blue = (t) => style(t, SGR.blue);
export const magenta = (t) => style(t, SGR.magenta);
export const cyan = (t) => style(t, SGR.cyan);
export const white = (t) => style(t, SGR.white);
export const gray = (t) => style(t, SGR.gray);
export const brightRed = (t) => style(t, SGR.brightRed);
export const brightGreen = (t) => style(t, SGR.brightGreen);
export const brightYellow = (t) => style(t, SGR.brightYellow);
export const brightBlue = (t) => style(t, SGR.brightBlue);
export const brightCyan = (t) => style(t, SGR.brightCyan);
export const brightWhite = (t) => style(t, SGR.brightWhite);
export const inverse = (t) => style(t, SGR.reverse);

export function fg256(n) {
  return `${CSI}38;5;${n}m`;
}
export function bg256(n) {
  return `${CSI}48;5;${n}m`;
}
export function fgRGB(r, g, b) {
  return `${CSI}38;2;${r};${g};${b}m`;
}
export function bgRGB(r, g, b) {
  return `${CSI}48;2;${r};${g};${b}m`;
}

export function clearScreen() {
  return `${CSI}2J${CSI}H`;
}
export function clearLine() {
  return `${CSI}2K\r`;
}
export function clearToEnd() {
  return `${CSI}0J`;
}
export function moveTo(row, col) {
  return `${CSI}${row};${col}H`;
}
export function hideCursor() {
  return `${CSI}?25l`;
}
export function showCursor() {
  return `${CSI}?25h`;
}
export function enterAltScreen() {
  return `${CSI}?1049h${CSI}H`;
}
export function exitAltScreen() {
  return `${CSI}?1049l`;
}

const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g;

export function stripAnsi(str) {
  return String(str).replace(ANSI_RE, '');
}

export function visibleLength(str) {
  return stripAnsi(str).length;
}

export function padRightAnsi(str, width, ch = ' ') {
  const len = visibleLength(str);
  if (len >= width) return str;
  return str + ch.repeat(width - len);
}

export function padLeftAnsi(str, width, ch = ' ') {
  const len = visibleLength(str);
  if (len >= width) return str;
  return ch.repeat(width - len) + str;
}

export function truncateAnsi(str, maxWidth) {
  if (maxWidth <= 0) return '';
  let out = '';
  let vis = 0;
  let i = 0;
  while (i < str.length && vis < maxWidth) {
    if (str[i] === '\x1b') {
      const m = str.slice(i).match(/^\x1b\[[0-9;?]*[ -/]*[@-~]/);
      if (m) {
        out += m[0];
        i += m[0].length;
        continue;
      }
    }
    out += str[i];
    vis++;
    i++;
  }
  if (vis < visibleLength(str)) out += SGR.reset;
  return out;
}

// Convert bare \n to \r\n for xterm raw output
export function toCRLF(str) {
  return String(str).replace(/\r?\n/g, '\r\n');
}

export const BOX = {
  tl: '┌', tr: '┐', bl: '└', br: '┘',
  h: '─', v: '│',
  lt: '├', rt: '┤', tt: '┬', bt: '┴', x: '┼',
  dtl: '╔', dtr: '╗', dbl: '╚', dbr: '╝',
  dh: '═', dv: '║',
};

export function renderBar(ratio, width, fillChar = '#', emptyChar = '-', color = '') {
  const clamped = Math.max(0, Math.min(1, ratio));
  const filled = Math.round(clamped * width);
  const empty = Math.max(0, width - filled);
  const f = color ? style(fillChar.repeat(filled), color) : fillChar.repeat(filled);
  return f + emptyChar.repeat(empty);
}
