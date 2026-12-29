// Source-only package recipes for /var/db/eth/recipes

const sha = (seed) => {
  let h = 0x811c9dc5;
  const out = [];
  for (let i = 0; i < 8; i++) {
    for (let j = 0; j < seed.length; j++) h = Math.imul(h ^ seed.charCodeAt(j) ^ (i * 31), 16777619) >>> 0;
    out.push(h.toString(16).padStart(8, '0'));
  }
  return out.join('');
};

function r(name, category, version, desc, buildSystem, sizeKB, opts = {}) {
  return {
    name,
    category,
    version,
    latestVersion: opts.latestVersion || version,
    desc,
    buildSystem, // autotools | make | cmake | meson | cargo | python
    source: opts.source || `https://mirror.aethxl.org/distfiles/${name}-${version}.tar.xz`,
    sha256: sha(`${name}-${version}`),
    sizeKB,
    work: opts.work ?? Math.max(1, Math.round(sizeKB / 450)),
    deps: opts.deps || [],
    conflicts: opts.conflicts || [],
    useFlags: opts.useFlags || ['unicode', 'threads'],
    files: opts.files || [`/usr/bin/${name}`],
    sources: opts.sources || [`src/main.c`, `src/util.c`, `src/core.c`],
    warning: opts.warning || null,
    bins: opts.bins || [name],
    pack: opts.pack || 0,
  };
}

export const RECIPES = [
  // Core libs (virtual/dep packages)
  r('ncurses', 'sys-libs', '6.5', 'Console display library', 'autotools', 3400, { files: ['/usr/lib/libncursesw.so'], bins: [], sources: ['ncurses/base/lib_initscr.c', 'ncurses/tinfo/lib_tputs.c'] }),
  r('openssl', 'dev-libs', '3.4.0', 'TLS and cryptography library', 'make', 12400, { files: ['/usr/lib/libssl.so', '/usr/lib/libcrypto.so'], bins: ['openssl'], sources: ['ssl/ssl_lib.c', 'crypto/evp/evp_enc.c'] }),
  r('pcre2', 'dev-libs', '10.44', 'Perl-compatible regular expression library', 'cmake', 1900, { files: ['/usr/lib/libpcre2-8.so'], bins: [], sources: ['src/pcre2_compile.c', 'src/pcre2_match.c'] }),
  r('zlib', 'sys-libs', '1.3.1', 'Compression library', 'make', 820, { files: ['/usr/lib/libz.so'], bins: [], sources: ['deflate.c', 'inflate.c'] }),

  // Pack 1: Editors and shells
  r('vim', 'app-editors', '9.1.0842', 'Vi IMproved text editor', 'autotools', 9800, { deps: ['ncurses'], useFlags: ['unicode', 'ncurses', 'syntax'], sources: ['src/normal.c', 'src/edit.c', 'src/buffer.c', 'src/screen.c', 'src/syntax.c'], warning: 'src/screen.c:412:17: warning: unused variable \'tmp\' [-Wunused-variable]' }),
  r('neovim', 'app-editors', '0.10.2', 'Vim-fork focused on extensibility', 'cmake', 14200, { deps: ['ncurses'], bins: ['nvim', 'neovim'], sources: ['src/nvim/main.c', 'src/nvim/normal.c', 'src/nvim/drawscreen.c', 'src/nvim/lua/executor.c'] }),
  r('nano', 'app-editors', '8.2', 'Small friendly text editor', 'autotools', 2100, { deps: ['ncurses'], sources: ['src/nano.c', 'src/files.c', 'src/winio.c'] }),
  r('micro', 'app-editors', '2.0.14', 'Modern terminal text editor', 'make', 4800, { sources: ['internal/buffer/buffer.go', 'internal/action/bufpane.go'] }),
  r('tmux', 'app-misc', '3.5a', 'Terminal multiplexer', 'autotools', 2600, { deps: ['ncurses'], sources: ['server.c', 'window.c', 'cmd-split-window.c', 'grid.c'] }),
  r('screen', 'app-misc', '4.9.1', 'Full-screen window manager', 'autotools', 2300, { deps: ['ncurses'], sources: ['screen.c', 'display.c', 'window.c'] }),
  r('zsh', 'app-shells', '5.9', 'Z shell interpreter', 'autotools', 5400, { deps: ['ncurses', 'pcre2'], sources: ['Src/main.c', 'Src/parse.c', 'Src/Zle/zle_main.c'] }),
  r('fish', 'app-shells', '3.7.1', 'Friendly interactive shell', 'cmake', 7200, { deps: ['ncurses', 'pcre2'], sources: ['src/fish.cpp', 'src/parser.cpp', 'src/reader.cpp'] }),

  // Pack 2: System
  r('htop', 'sys-process', '3.3.0', 'Interactive process viewer', 'autotools', 1800, { deps: ['ncurses'], sources: ['htop.c', 'ProcessTable.c', 'Panel.c', 'MetersPanel.c'], warning: 'ProcessTable.c:198:9: warning: comparison of integer expressions of different signedness [-Wsign-compare]' }),
  r('btop', 'sys-process', '1.4.0', 'Resource monitor with graphs', 'make', 3200, { sources: ['src/btop.cpp', 'src/btop_draw.cpp', 'src/btop_menu.cpp'] }),
  r('ncdu', 'sys-fs', '2.6', 'NCurses disk usage analyzer', 'make', 1200, { deps: ['ncurses'], sources: ['src/main.c', 'src/dir_scan.c', 'src/browser.c'] }),
  r('fastfetch', 'app-misc', '2.31.0', 'Fast system info tool', 'cmake', 2400, { sources: ['src/fastfetch.c', 'src/detection/cpu/cpu_linux.c', 'src/logo/logo.c'] }),
  r('lsof', 'sys-process', '4.99.3', 'List open files', 'autotools', 1600, { sources: ['main.c', 'dialects/linux/dproc.c'] }),
  r('iotop', 'sys-process', '1.26', 'I/O usage monitor', 'make', 1100, { deps: ['ncurses'], sources: ['src/iotop.c', 'src/view_curses.c'] }),

  // Pack 3: Files
  r('ranger', 'app-misc', '1.9.4', 'VIM-inspired file manager', 'python', 1500, { sources: ['ranger/core/fm.py', 'ranger/gui/ui.py'] }),
  r('mc', 'app-misc', '4.8.32', 'Midnight Commander file manager', 'autotools', 5600, { deps: ['ncurses'], sources: ['src/filemanager/midnight.c', 'src/filemanager/panel.c'] }),
  r('fzf', 'app-shells', '0.56.3', 'Command-line fuzzy finder', 'make', 3100, { sources: ['src/core.go', 'src/matcher.go', 'src/terminal.go'] }),
  r('ripgrep', 'sys-apps', '14.1.1', 'Fast recursive regex search', 'cargo', 6800, { bins: ['rg', 'ripgrep'], sources: ['crates/core/main.rs', 'crates/regex/src/matcher.rs', 'crates/searcher/src/searcher/mod.rs'] }),
  r('bat', 'sys-apps', '0.24.0', 'Cat clone with syntax highlighting', 'cargo', 7400, { sources: ['src/main.rs', 'src/printer.rs', 'src/assets.rs'] }),
  r('tree', 'app-text', '2.1.3', 'Recursive directory tree listing', 'make', 620, { sources: ['tree.c', 'unix.c', 'color.c'] }),
  r('zip', 'app-arch', '3.0', 'Archive compression utility', 'make', 940, { bins: ['zip', 'unzip'], sources: ['zip.c', 'deflate.c', 'unzip.c'] }),

  // Pack 4: Dev
  r('git', 'dev-vcs', '2.47.0', 'Distributed version control system', 'autotools', 16400, { deps: ['zlib', 'openssl'], sources: ['git.c', 'builtin/commit.c', 'builtin/log.c', 'diff.c', 'object-file.c'] }),
  r('make', 'sys-devel', '4.4.1', 'Build automation tool', 'autotools', 2900, { sources: ['src/main.c', 'src/remake.c', 'src/rule.c'] }),
  r('gcc', 'sys-devel', '14.2.0', 'C compiler subset (documented)', 'make', 19800, { work: 420, sources: ['gcc/main.cc', 'gcc/c-family/c-opts.cc', 'gcc/c/c-parser.cc'] }),
  r('python', 'dev-lang', '3.12.7', 'Python interpreter subset', 'autotools', 14800, { deps: ['zlib', 'openssl'], bins: ['python', 'python3'], sources: ['Python/ceval.c', 'Parser/parser.c', 'Objects/object.c'] }),
  r('node', 'net-libs', '22.11.0', 'Sandboxed JS runtime', 'make', 13200, { deps: ['zlib'], sources: ['src/node_main.cc', 'src/env.cc'] }),
  r('sqlite', 'dev-db', '3.47.0', 'Embedded SQL engine subset', 'autotools', 5200, { bins: ['sqlite3', 'sqlite'], sources: ['sqlite3.c', 'shell.c'] }),
  r('jq', 'app-misc', '1.7.1', 'JSON processor', 'autotools', 1900, { sources: ['src/main.c', 'src/execute.c', 'src/builtin.c'] }),

  // Pack 5: Net
  r('w3m', 'www-client', '0.5.3', 'Text-based offline web browser', 'autotools', 3300, { deps: ['ncurses', 'openssl'], sources: ['main.c', 'display.c', 'file.c'] }),
  r('ssh', 'net-misc', '9.9p1', 'Simulated SSH client', 'autotools', 4800, { deps: ['openssl', 'zlib'], sources: ['ssh.c', 'sshconnect.c', 'channels.c'] }),
  r('irc', 'net-irc', '1.4.5', 'Terminal IRC client', 'meson', 2100, { deps: ['ncurses', 'openssl'], bins: ['irc', 'irssi'], sources: ['src/core/servers.c', 'src/fe-text/gui-windows.c'] }),
  r('mail', 'mail-client', '2.2.13', 'Terminal mail reader', 'autotools', 2800, { deps: ['ncurses'], bins: ['mail', 'mutt'], sources: ['main.c', 'curs_main.c', 'pager.c'] }),

  // Pack 6: Media & office
  r('mpv', 'media-sound', '0.39.0', 'TUI synth music player', 'meson', 3100, { bins: ['mpv', 'music'], sources: ['player/main.c', 'audio/out/ao_webaudio.c'] }),
  r('imgview', 'media-gfx', '1.2.0', 'ANSI art image viewer', 'make', 980, { bins: ['imgview', 'feh'], sources: ['src/main.c', 'src/render_ansi.c'] }),
  r('mdview', 'app-text', '1.1.0', 'Markdown reader', 'cargo', 1400, { bins: ['mdview', 'glow'], sources: ['src/main.rs', 'src/render.rs'] }),
  r('sc', 'app-office', '7.16', 'Terminal spreadsheet calculator', 'make', 1200, { deps: ['ncurses'], bins: ['sc', 'calc'], sources: ['sc.c', 'interp.c', 'screen.c'] }),
  r('calcurse', 'app-office', '4.8.1', 'Calendar and scheduler', 'autotools', 1600, { deps: ['ncurses'], sources: ['src/calcurse.c', 'src/day.c'] }),
  r('todo', 'app-office', '2.12', 'Interactive todo manager', 'python', 640, { bins: ['todo'], sources: ['todo/cli.py', 'todo/tui.py'] }),

  // Pack 7: Fun
  r('snake', 'games-arcade', '1.0.2', 'Classic Snake game', 'make', 420, { deps: ['ncurses'], sources: ['snake.c'] }),
  r('tetris', 'games-puzzle', '1.3.0', 'Falling blocks game', 'make', 560, { deps: ['ncurses'], sources: ['tetris.c', 'board.c'] }),
  r('2048', 'games-puzzle', '1.1.0', 'Sliding number puzzle', 'make', 380, { deps: ['ncurses'], sources: ['2048.c'] }),
  r('minesweeper', 'games-puzzle', '1.0.4', 'Minesweeper game', 'make', 460, { deps: ['ncurses'], bins: ['minesweeper', 'mines'], sources: ['mines.c'] }),
  r('cmatrix', 'app-misc', '2.0', 'Falling character screen effect', 'autotools', 480, { deps: ['ncurses'], sources: ['cmatrix.c'] }),
  r('cowsay', 'games-misc', '3.04', 'Configurable talking cow', 'make', 220, { sources: ['cowsay.pl'] }),
  r('sl', 'games-misc', '5.02', 'Steam locomotive', 'make', 240, { deps: ['ncurses'], sources: ['sl.c'] }),

  // Pack 8 (Batch 1): Fun & Niche CLI
  r('fortune', 'games-misc', '3.22.0', 'Print random Aethxl adages and quotes', 'make', 310, { sources: ['src/fortune.c', 'datfiles/aethxl.dat'] }),
  r('cowthink', 'games-misc', '3.04', 'Thinking cow ASCII thought bubble', 'make', 210, { sources: ['cowthink.c'] }),
  r('lolcat', 'app-misc', '100.0.1', 'Rainbow ANSI gradient filter for text streams', 'cargo', 680, { sources: ['src/main.rs', 'src/rainbow.rs'] }),
  r('figlet', 'app-text', '2.2.5', 'Large ASCII banner text generator', 'make', 460, { sources: ['figlet.c', 'fonts/standard.flf', 'fonts/slant.flf'] }),
  r('toilet', 'app-text', '0.3', 'Colorful Unicode block banner generator', 'autotools', 540, { sources: ['src/main.c', 'src/filter.c', 'src/render.c'] }),

  // Pack 8 (Batch 2): Animated Eye Candy
  r('cbonsai', 'games-misc', '1.3.1', 'Procedural growing ASCII bonsai tree', 'make', 290, { deps: ['ncurses'], sources: ['cbonsai.c'] }),
  r('pipes', 'app-misc', '1.3.0', 'Animated Unicode pipes screensaver', 'make', 180, { bins: ['pipes', 'pipes.sh'], sources: ['pipes.sh'] }),
  r('asciiquarium', 'games-misc', '1.1', 'Animated ASCII underwater aquarium', 'make', 360, { deps: ['ncurses'], sources: ['asciiquarium.pl'] }),
  r('aafire', 'app-misc', '1.4.0', 'Cellular heat-diffusion ASCII fire', 'autotools', 420, { deps: ['ncurses'], sources: ['src/aafire.c', 'src/aalib.c'] }),
  r('tty-clock', 'app-misc', '2.3', 'Large block digital terminal clock', 'make', 240, { deps: ['ncurses'], sources: ['ttyclock.c'] }),

  // Pack 8 (Batch 3): Audio visualizer, hacker vibes, tldr
  r('cava', 'media-sound', '0.10.2', 'Console audio spectrum visualizer', 'autotools', 760, { deps: ['ncurses'], sources: ['cava.c', 'output/terminal_ncurses.c'] }),
  r('no-more-secrets', 'app-misc', '1.0.1', 'Scrambled text decryption effect', 'make', 260, { deps: ['ncurses'], bins: ['no-more-secrets', 'nms'], sources: ['src/nms.c', 'src/nmseffect.c'] }),
  r('hollywood', 'app-misc', '1.21', 'Split-screen hacker activity dashboard', 'make', 380, { sources: ['bin/hollywood', 'lib/pane.c'] }),
  r('genact', 'app-misc', '1.4.2', 'Nonsense terminal activity generator', 'cargo', 1420, { sources: ['src/main.rs', 'src/modules/compile.rs', 'src/modules/cargo.rs'] }),
  r('tldr', 'app-text', '1.6.1', 'Simplified example-focused command cheat sheets', 'make', 520, { sources: ['src/tldr.c', 'src/pages.c'] }),

  // Pack 8 (Batch 4): Useful niche tools & roguelike
  r('eza', 'sys-apps', '0.20.14', 'Modern colorized replacement for ls with tree and icons', 'cargo', 1640, { sources: ['src/main.rs', 'src/output/tree.rs', 'src/output/table.rs'] }),
  r('zoxide', 'app-shells', '0.9.6', 'Smarter cd command tracking directory frecency', 'cargo', 980, { bins: ['zoxide', 'z'], sources: ['src/cmd/query.rs', 'src/db/mod.rs'] }),
  r('ttyper', 'games-misc', '1.5.0', 'Terminal typing speed and accuracy test', 'cargo', 720, { deps: ['ncurses'], sources: ['src/main.rs', 'src/ui.rs'] }),
  r('asciinema', 'app-misc', '2.4.0', 'Terminal session recorder and replayer (asciicast v2)', 'make', 540, { sources: ['asciinema/recorder.py', 'asciinema/player.py'] }),
  r('aethrogue', 'games-rpg', '1.0.0', 'Original turn-based roguelike dungeon crawler', 'make', 620, { deps: ['ncurses'], sources: ['src/dungeon.c', 'src/combat.c', 'src/fov.c'] }),

  // Pack 8 (Batch 5): Classic terminal games
  r('sudoku', 'games-puzzle', '1.1.0', 'Interactive terminal Sudoku puzzle generator', 'make', 240, { deps: ['ncurses'], sources: ['src/sudoku.c'] }),
  r('hangman', 'games-misc', '1.0.4', 'Classic terminal word-guessing game with ASCII gallows', 'make', 160, { deps: ['ncurses'], sources: ['src/hangman.c'] }),
  r('wordle', 'games-puzzle', '1.2.0', 'Five-letter word guessing puzzle with keyboard tracking', 'make', 190, { deps: ['ncurses'], sources: ['src/wordle.c'] }),
  r('chess', 'games-board', '2.0.0', 'Terminal chess against a depth-2 alpha-beta AI opponent', 'make', 880, { deps: ['ncurses'], sources: ['src/board.c', 'src/movegen.c', 'src/search.c'] }),

  // Heavyweight toolchains & kernel (multi-minute builds)
  r('llvm', 'sys-devel', '19.1.6', 'LLVM/Clang compiler infrastructure', 'cmake', 48600, { work: 680, bins: ['clang', 'clang++', 'llvm-config'], files: ['/usr/bin/clang', '/usr/lib/libLLVM.so'], sources: ['llvm/lib/IR/Module.cpp', 'llvm/lib/CodeGen/SelectionDAG/SelectionDAG.cpp', 'clang/lib/Sema/SemaExpr.cpp', 'clang/lib/Parse/Parser.cpp'] }),
  r('linux-kernel', 'sys-kernel', '6.18.4', 'Aethxl Linux 6.18-LTS kernel image and modules', 'make', 142000, { work: 540, bins: [], files: ['/boot/vmlinuz-6.18-lts', '/boot/System.map-6.18-lts'], sources: ['kernel/sched/core.c', 'mm/slub.c', 'fs/ext4/inode.c', 'drivers/nvme/host/pci.c', 'net/ipv4/tcp.c'] }),

  // Simulated upgradeable demo
  r('htop-next', 'sys-process', '3.3.1', 'htop conflict test package', 'make', 1800, { conflicts: ['htop'], bins: [] }),
  // Deliberate failing recipe for testing build logs
  r('broken-demo', 'dev-util', '0.1.0', 'Sample package demonstrating build failure logs', 'make', 400, { work: 2, sources: ['src/fail.c'], bins: [] }),
];

export const RECIPE_MAP = new Map(RECIPES.map((rec) => [rec.name, rec]));

export function getRecipe(name) {
  return RECIPE_MAP.get(name) || RECIPES.find((x) => x.bins && x.bins.includes(name)) || null;
}

export function seedRecipesToVFS(vfs) {
  vfs.mkdir('/var/db/eth/recipes', null, '/', { parents: true });
  for (const rec of RECIPES) {
    const content = [
      `NAME="${rec.name}"`,
      `CATEGORY="${rec.category}"`,
      `VERSION="${rec.version}"`,
      `DESCRIPTION="${rec.desc}"`,
      `SOURCE="${rec.source}"`,
      `SHA256="${rec.sha256}"`,
      `BUILD_SYSTEM="${rec.buildSystem}"`,
      `DEPS="${rec.deps.join(' ')}"`,
      `CONFLICTS="${rec.conflicts.join(' ')}"`,
      `USE="${rec.useFlags.join(' ')}"`,
      `SIZE_KB=${rec.sizeKB}`,
      `WORK=${rec.work}`,
      '',
    ].join('\n');
    vfs.seedFile(`/var/db/eth/recipes/${rec.name}.recipe`, content, 0o644);
  }
}
