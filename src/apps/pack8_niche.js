// App Pack 8 (Batch 1): fortune, cowthink, lolcat, figlet, toilet
// Every command supports --help, pipes cleanly, and uses original ASCII art.

import { stripAnsi, fgRGB, bgRGB, SGR } from '../core/ansi.js';

const FORTUNES = [
  { cat: 'aethxl', text: 'Compile from source today, admire your CFLAGS tomorrow.' },
  { cat: 'aethxl', text: 'There is no place like /home, especially when /etc/doas.conf is clean.' },
  { cat: 'aethxl', text: 'An independent distro answers to nobody but your Makefile.' },
  { cat: 'aethxl', text: 'If at first your build fails, read /var/log/eth before blaming the mirror.' },
  { cat: 'aethxl', text: 'Keep your kernel lean, your init fast, and your USE flags intentional.' },
  { cat: 'aethxl', text: 'A quiet boot log hides surprises; a verbose OpenRC log tells the truth.' },
  { cat: 'systems', text: 'Premature optimization is the root of half the bugs in history. The other half are off-by-one errors.' },
  { cat: 'systems', text: 'Good abstractions explain themselves. Leaky abstractions teach you how the hardware actually works.' },
  { cat: 'systems', text: 'A backup you have never restored is only a polite rumor about your past data.' },
  { cat: 'systems', text: 'Every temporary shell script eventually outlives the server it was written for.' },
  { cat: 'systems', text: 'Measure before you tune; the bottleneck is rarely in the function you remember writing.' },
  { cat: 'systems', text: 'Simple text pipes have survived fifty years of software fashion for a very good reason.' },
  { cat: 'wisdom', text: 'Silence in a terminal usually means success—or a missing newline.' },
  { cat: 'wisdom', text: 'Move deliberately. Most emergencies vanish when you check the logs first.' },
  { cat: 'wisdom', text: 'Read the error message from top to bottom. The real clue is almost always line one.' },
  { cat: 'wisdom', text: 'Small tools composed cleanly beat monolithic wizards every time.' },
  { cat: 'wisdom', text: 'Clarity is kinder to future-you than cleverness ever will be.' },
  { cat: 'wisdom', text: 'When stuck, explain the bug aloud to the nearest ASCII cow.' },
  { cat: 'humor', text: 'There are two hard problems in systems: naming things, cache invalidation, and forgetting which TTY you logged into.' },
  { cat: 'humor', text: 'Works on my machine? Congratulations, we are shipping your machine.' },
  { cat: 'humor', text: 'My favorite IDE is a fast terminal and a short feedback loop.' },
  { cat: 'humor', text: 'Warning: unused variable \'patience\' [-Wunused-variable].' },
  { cat: 'humor', text: 'A computer does exactly what you tell it, which is rarely what you meant.' },
  { cat: 'humor', text: 'Documentation is a love letter written to yourself six months from now, usually marked TODO.' },
];

function wrapText(text, width) {
  const lines = [];
  for (const para of String(text).replace(/\r\n/g, '\n').split('\n')) {
    if (!para.trim()) { lines.push(''); continue; }
    const words = para.split(/\s+/);
    let cur = '';
    for (const w of words) {
      if (!cur) cur = w;
      else if (cur.length + 1 + w.length <= width) cur += ' ' + w;
      else { lines.push(cur); cur = w; }
    }
    if (cur) lines.push(cur);
  }
  return lines.length ? lines : [''];
}

export function renderCowthink(input, { eyes = 'oo', tongue = '  ', width = 40 } = {}) {
  const text = (input || 'Hmm...').replace(/\s+$/, '') || 'Hmm...';
  const lines = wrapText(text, Math.max(10, width));
  const maxLen = Math.max(...lines.map((l) => l.length));
  const e = eyes.slice(0, 2).padEnd(2, 'o');
  const t = tongue.slice(0, 2).padEnd(2, ' ');
  const bubble = [` ${'_'.repeat(maxLen + 2)}`];
  for (const l of lines) {
    bubble.push(`( ${l.padEnd(maxLen)} )`);
  }
  bubble.push(` ${'-'.repeat(maxLen + 2)}`);
  bubble.push(
    '        o   ^__^',
    `         o  (${e})\\_______`,
    '            (__)\\       )\\/\\',
    `             ${t} ||----w |`,
    '                ||     ||',
  );
  return bubble.join('\n') + '\n';
}

export function applyLolcat(text, { freq = 0.1, spread = 3.0, seed = 0, invert = false } = {}) {
  const clean = stripAnsi(text).replace(/\r\n/g, '\n');
  const lines = clean.split('\n');
  const outLines = lines.map((line, row) => {
    let out = '';
    for (let col = 0; col < line.length; col++) {
      const ch = line[col];
      if (ch === ' ' || ch === '\t') {
        out += ch;
        continue;
      }
      const pos = seed + (col / spread) + row;
      const r = Math.round(Math.sin(freq * pos + 0) * 127 + 128);
      const g = Math.round(Math.sin(freq * pos + (2 * Math.PI) / 3) * 127 + 128);
      const b = Math.round(Math.sin(freq * pos + (4 * Math.PI) / 3) * 127 + 128);
      out += (invert ? bgRGB(r, g, b) + '\x1b[30m' : fgRGB(r, g, b)) + ch;
    }
    return out + (line.length ? SGR.reset : '');
  });
  return outLines.join('\n');
}

// Original 5-row ASCII bitmap font (designed for Aethxl Linux)
const FONT_STD = {
  A: ['  #  ', ' # # ', '#####', '#   #', '#   #'],
  B: ['#### ', '#   #', '#### ', '#   #', '#### '],
  C: [' ####', '#    ', '#    ', '#    ', ' ####'],
  D: ['#### ', '#   #', '#   #', '#   #', '#### '],
  E: ['#####', '#    ', '#### ', '#    ', '#####'],
  F: ['#####', '#    ', '#### ', '#    ', '#    '],
  G: [' ####', '#    ', '#  ##', '#   #', ' ####'],
  H: ['#   #', '#   #', '#####', '#   #', '#   #'],
  I: ['#####', '  #  ', '  #  ', '  #  ', '#####'],
  J: ['  ###', '   # ', '   # ', '#  # ', ' ##  '],
  K: ['#   #', '#  # ', '###  ', '#  # ', '#   #'],
  L: ['#    ', '#    ', '#    ', '#    ', '#####'],
  M: ['#   #', '## ##', '# # #', '#   #', '#   #'],
  N: ['#   #', '##  #', '# # #', '#  ##', '#   #'],
  O: [' ### ', '#   #', '#   #', '#   #', ' ### '],
  P: ['#### ', '#   #', '#### ', '#    ', '#    '],
  Q: [' ### ', '#   #', '# # #', '#  # ', ' ## #'],
  R: ['#### ', '#   #', '#### ', '#  # ', '#   #'],
  S: [' ####', '#    ', ' ### ', '    #', '#### '],
  T: ['#####', '  #  ', '  #  ', '  #  ', '  #  '],
  U: ['#   #', '#   #', '#   #', '#   #', ' ### '],
  V: ['#   #', '#   #', '#   #', ' # # ', '  #  '],
  W: ['#   #', '#   #', '# # #', '## ##', '#   #'],
  X: ['#   #', ' # # ', '  #  ', ' # # ', '#   #'],
  Y: ['#   #', ' # # ', '  #  ', '  #  ', '  #  '],
  Z: ['#####', '   # ', '  #  ', ' #   ', '#####'],
  '0': [' ### ', '#  ##', '# # #', '##  #', ' ### '],
  '1': ['  #  ', ' ##  ', '  #  ', '  #  ', ' ### '],
  '2': [' ### ', '#   #', '  ## ', ' #   ', '#####'],
  '3': ['#### ', '    #', ' ### ', '    #', '#### '],
  '4': ['#  # ', '#  # ', '#####', '   # ', '   # '],
  '5': ['#####', '#    ', '#### ', '    #', '#### '],
  '6': [' ### ', '#    ', '#### ', '#   #', ' ### '],
  '7': ['#####', '   # ', '  #  ', ' #   ', ' #   '],
  '8': [' ### ', '#   #', ' ### ', '#   #', ' ### '],
  '9': [' ### ', '#   #', ' ####', '    #', ' ### '],
  ' ': ['   ', '   ', '   ', '   ', '   '],
  '!': [' # ', ' # ', ' # ', '   ', ' # '],
  '?': ['###', '  #', ' # ', '   ', ' # '],
  '.': ['   ', '   ', '   ', '   ', ' # '],
  ',': ['   ', '   ', '   ', ' # ', '#  '],
  ':': ['   ', ' # ', '   ', ' # ', '   '],
  ';': ['   ', ' # ', '   ', ' # ', '#  '],
  '-': ['   ', '   ', '###', '   ', '   '],
  '_': ['   ', '   ', '   ', '   ', '###'],
  '+': ['   ', ' # ', '###', ' # ', '   '],
  '=': ['   ', '###', '   ', '###', '   '],
  '/': ['   #', '  # ', ' #  ', '#   ', '    '],
  '\\': ['#   ', ' #  ', '  # ', '   #', '    '],
  '(': ['  #', ' # ', ' # ', ' # ', '  #'],
  ')': ['#  ', ' # ', ' # ', ' # ', '#  '],
  '[': ['##', '# ', '# ', '# ', '##'],
  ']': ['##', ' #', ' #', ' #', '##'],
  '#': [' # # ', '#####', ' # # ', '#####', ' # # '],
  '*': ['   ', '# #', ' # ', '# #', '   '],
  '@': [' ### ', '#  ##', '# ###', '#    ', ' ####'],
  '\'': [' # ', ' # ', '   ', '   ', '   '],
  '"': ['# #', '# #', '   ', '   ', '   '],
};

const FONT_SMALL = {
  A: [' /\\ ', '/--\\', '|  |'],
  B: ['|-- ', '|== ', '|__/'],
  C: [' /--', '|   ', ' \\__'],
  D: ['|--\\', '|  |', '|__/'],
  E: ['|---', '|-- ', '|___'],
  F: ['|---', '|-- ', '|   '],
  G: [' /--', '| -|', ' \\_|'],
  H: ['|  |', '|--|', '|  |'],
  I: ['---', ' | ', '---'],
  J: ['  |', '  |', '\\_/'],
  K: ['| /', '|< ', '| \\'],
  L: ['|  ', '|  ', '|__'],
  M: ['|\\/|', '|  |', '|  |'],
  N: ['|\\ |', '| \\|', '|  |'],
  O: [' /\\ ', '|  |', ' \\/ '],
  P: ['|--\\', '|--/', '|   '],
  Q: [' /\\ ', '|  |', ' \\\\ '],
  R: ['|--\\', '|--/', '| \\ '],
  S: [' /--', ' \\_ ', '--/ '],
  T: ['---', ' | ', ' | '],
  U: ['|  |', '|  |', ' \\/ '],
  V: ['\\  /', ' \\/ ', '  \\ '],
  W: ['|  |', '|/\\|', '|  |'],
  X: ['\\ /', ' X ', '/ \\'],
  Y: ['\\ /', ' | ', ' | '],
  Z: ['---', ' / ', '---'],
  '0': ['/\\', '||', '\\/'],
  '1': ['/|', ' |', ' |'],
  '2': ['--', ' /', '--'],
  '3': ['--', ' -', '--'],
  '4': ['| ', '-|', ' |'],
  '5': ['|-', '-|', '--'],
  '6': ['/-', '|-', '\\/'],
  '7': ['--', ' /', '/ '],
  '8': ['/\\', '--', '\\/'],
  '9': ['/\\', '-|', '/ '],
  ' ': ['  ', '  ', '  '],
  '!': ['|', '|', '.'],
  '?': ['?', ' ', '.'],
  '-': [' ', '-', ' '],
  '.': [' ', ' ', '.'],
  ':': ['.', ' ', '.'],
};

export function renderFiglet(text, { font = 'standard', width = 80, align = 'left' } = {}) {
  const input = String(text || '').replace(/\r?\n$/, '');
  if (!input) return '';
  if (font === 'small') {
    const outRows = ['', '', ''];
    for (const ch of input.toUpperCase()) {
      const g = FONT_SMALL[ch] || FONT_SMALL[' '];
      for (let r = 0; r < 3; r++) outRows[r] += g[r] + ' ';
    }
    return alignLines(outRows, width, align).join('\n') + '\n';
  }
  const fill = font === 'block' ? '█' : '#';
  const rows = ['', '', '', '', ''];
  const slant = font === 'slant';
  for (const ch of input.toUpperCase()) {
    const g = FONT_STD[ch] || FONT_STD[' '];
    for (let r = 0; r < 5; r++) {
      const raw = g[r].replace(/#/g, fill);
      rows[r] += raw + ' ';
    }
  }
  const finalRows = slant
    ? rows.map((line, r) => ' '.repeat(4 - r) + line)
    : rows;
  return alignLines(finalRows, width, align).join('\n') + '\n';
}

function alignLines(lines, width, align) {
  return lines.map((line) => {
    const trimmed = line.replace(/\s+$/, '');
    const clipped = trimmed.length > width ? trimmed.slice(0, width) : trimmed;
    if (align === 'center') {
      const pad = Math.max(0, Math.floor((width - clipped.length) / 2));
      return ' '.repeat(pad) + clipped;
    }
    if (align === 'right') {
      const pad = Math.max(0, width - clipped.length);
      return ' '.repeat(pad) + clipped;
    }
    return clipped;
  });
}

export function renderToilet(text, { font = 'block', filters = [], width = 80 } = {}) {
  let baseFont = 'block';
  if (font === 'standard' || font === 'small' || font === 'slant') baseFont = font;
  const rendered = renderFiglet(text, { font: baseFont, width: Math.max(20, width - 4), align: 'left' });
  let lines = rendered.replace(/\n$/, '').split('\n');

  if (font === 'shadow') {
    lines = lines.map((l) => l.replace(/█/g, '▓').replace(/▓ /g, '▓░'));
  } else if (font === 'box') {
    const w = Math.max(...lines.map((l) => l.length));
    const top = '┌' + '─'.repeat(w + 2) + '┐';
    const bot = '└' + '─'.repeat(w + 2) + '┘';
    lines = [top, ...lines.map((l) => `│ ${l.padEnd(w)} │`), bot];
  }

  for (const f of filters) {
    if (f === 'border') {
      const w = Math.max(...lines.map((l) => stripAnsi(l).length));
      const top = '╔' + '═'.repeat(w + 2) + '╗';
      const bot = '╚' + '═'.repeat(w + 2) + '╝';
      lines = [top, ...lines.map((l) => `║ ${l.padEnd(w)} ║`), bot];
    } else if (f === 'metal') {
      const tones = [[190, 200, 220], [160, 175, 205], [220, 228, 240], [120, 138, 170], [95, 110, 135]];
      lines = lines.map((l, r) => {
        const [cr, cg, cb] = tones[r % tones.length];
        return fgRGB(cr, cg, cb) + l + SGR.reset;
      });
    } else if (f === 'rainbow' || f === 'gay') {
      return applyLolcat(lines.join('\n'), { freq: 0.14, spread: 2.5 }) + '\n';
    }
  }
  return lines.join('\n') + '\n';
}

export function registerPack8(registry) {
  // 1. fortune
  registry.registerPackageCmd('fortune', 'fortune', (args, ctx) => {
    if (args.includes('--help') || args.includes('-h')) {
      ctx.stdout([
        'Usage: fortune [-s|-l] [-c] [category]',
        'Print a random adage from the Aethxl fortune database.',
        '  -s         short fortunes only (<= 80 chars)',
        '  -l         long fortunes only (> 80 chars)',
        '  -c         show fortune category',
        '  categories: aethxl, systems, wisdom, humor',
        '',
      ].join('\n'));
      return 0;
    }
    const shortOnly = args.includes('-s');
    const longOnly = args.includes('-l');
    const showCat = args.includes('-c');
    const cat = args.find((a) => !a.startsWith('-'));
    let pool = FORTUNES.slice();
    if (cat) pool = pool.filter((f) => f.cat === cat);
    if (shortOnly) pool = pool.filter((f) => f.text.length <= 80);
    if (longOnly) pool = pool.filter((f) => f.text.length > 80);
    if (!pool.length) {
      ctx.stderr(`fortune: no matching fortunes${cat ? ` for '${cat}'` : ''}\n`);
      return 1;
    }
    const pick = pool[Math.floor(Math.random() * pool.length)];
    if (showCat) ctx.stdout(`(${pick.cat})\n%\n`);
    ctx.stdout(pick.text + '\n');
    return 0;
  });

  // 2. cowthink
  registry.registerPackageCmd('cowthink', 'cowthink', (args, ctx) => {
    if (args.includes('--help') || args.includes('-h')) {
      ctx.stdout([
        'Usage: cowthink [-e eyes] [-T tongue] [-W width] [message]',
        'Display a thinking ASCII cow with a message from args or stdin.',
        '',
      ].join('\n'));
      return 0;
    }
    let eyes = 'oo';
    let tongue = '  ';
    let width = 40;
    const words = [];
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '-e' && args[i + 1]) eyes = args[++i];
      else if (args[i] === '-T' && args[i + 1]) tongue = args[++i];
      else if (args[i] === '-W' && args[i + 1]) width = Number(args[++i]) || 40;
      else words.push(args[i]);
    }
    const msg = words.length ? words.join(' ') : (ctx.stdin || 'Hmm...');
    ctx.stdout(renderCowthink(msg, { eyes, tongue, width }));
    return 0;
  });

  // 3. lolcat
  registry.registerPackageCmd('lolcat', 'lolcat', (args, ctx) => {
    if (args.includes('--help') || args.includes('-h')) {
      ctx.stdout([
        'Usage: lolcat [-f] [-F freq] [-p spread] [-S seed] [-i] [file...]',
        'Concatenate files or stdin with a rainbow ANSI color gradient.',
        '  -f         force color output',
        '  -F <num>   rainbow frequency (default: 0.1)',
        '  -p <num>   rainbow spread (default: 3.0)',
        '  -S <num>   rainbow seed (default: random)',
        '  -i         invert foreground and background',
        '',
      ].join('\n'));
      return 0;
    }
    let freq = 0.1;
    let spread = 3.0;
    let seed = Math.floor(Math.random() * 256);
    let invert = false;
    const files = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '-f') continue;
      if (a === '-i') invert = true;
      else if (a === '-F' && args[i + 1]) freq = parseFloat(args[++i]) || 0.1;
      else if (a === '-p' && args[i + 1]) spread = parseFloat(args[++i]) || 3.0;
      else if (a === '-S' && args[i + 1]) seed = parseFloat(args[++i]) || 0;
      else if (!a.startsWith('-')) files.push(a);
    }
    let content = '';
    if (files.length) {
      for (const f of files) {
        try {
          content += ctx.sys.vfs.readFile(f, ctx.user, ctx.cwd);
        } catch (err) {
          ctx.stderr(`lolcat: ${f}: ${err.message}\n`);
          return 1;
        }
      }
    } else {
      content = ctx.stdin || '';
    }
    ctx.stdout(applyLolcat(content, { freq, spread, seed, invert }));
    return 0;
  });

  // 4. figlet
  registry.registerPackageCmd('figlet', 'figlet', (args, ctx) => {
    if (args.includes('--help') || args.includes('-h')) {
      ctx.stdout([
        'Usage: figlet [-f font] [-w width] [-l|-c|-r] [text...]',
        'Render text as large ASCII banner art.',
        '  -f <font>  font: standard (default), slant, small, block',
        '  -w <cols>  output width (default: terminal width)',
        '  -l/-c/-r   left, center, or right alignment',
        '  --list     list available fonts',
        '',
      ].join('\n'));
      return 0;
    }
    if (args.includes('--list')) {
      ctx.stdout('standard\nslant\nsmall\nblock\n');
      return 0;
    }
    let font = 'standard';
    let width = ctx.tty?.cols || 80;
    let align = 'left';
    const words = [];
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '-f' && args[i + 1]) font = args[++i];
      else if (args[i] === '-w' && args[i + 1]) width = Number(args[++i]) || 80;
      else if (args[i] === '-c') align = 'center';
      else if (args[i] === '-r') align = 'right';
      else if (args[i] === '-l') align = 'left';
      else words.push(args[i]);
    }
    const text = words.length ? words.join(' ') : (ctx.stdin || '').trim();
    if (!text) return 0;
    ctx.stdout(renderFiglet(text, { font, width, align }));
    return 0;
  });

  // 5. toilet
  registry.registerPackageCmd('toilet', 'toilet', (args, ctx) => {
    if (args.includes('--help') || args.includes('-h')) {
      ctx.stdout([
        'Usage: toilet [-f font] [-F filter] [--gay|--metal] [text...]',
        'Display large colorful Unicode banner text.',
        '  -f <font>    block (default), box, shadow, standard, slant, small',
        '  -F <filter>  metal, rainbow, gay, border, none (repeatable)',
        '',
      ].join('\n'));
      return 0;
    }
    let font = 'block';
    const filters = [];
    const width = ctx.tty?.cols || 80;
    const words = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '-f' && args[i + 1]) font = args[++i];
      else if (a === '-F' && args[i + 1]) filters.push(args[++i]);
      else if (a === '--gay') filters.push('rainbow');
      else if (a === '--metal') filters.push('metal');
      else if (a === '-t') continue;
      else words.push(a);
    }
    const text = words.length ? words.join(' ') : (ctx.stdin || '').trim();
    if (!text) return 0;
    ctx.stdout(renderToilet(text, { font, filters, width }));
    return 0;
  });
}
