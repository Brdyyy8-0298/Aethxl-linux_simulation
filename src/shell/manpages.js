// Built-in man pages (explicitly documents simulated features)

export const MANPAGES = {
  aethxl: `AETHXL(7)                  Aethxl Linux Manual                  AETHXL(7)

NAME
       aethxl - independent source-based Linux distribution

DESCRIPTION
       Aethxl Linux 2.4.0 (Kestrel) runs entirely in your browser with
       vanilla JavaScript ES modules and IndexedDB persistence.

       Simulated subsystems: kernel (Linux 6.18-LTS), hardware devices,
       block disks, network stack, mirrors, SSH hosts, IRC, and mail.
       Real subsystems: POSIX-like VFS with permissions & ownership,
       tokenizer/AST shell parser, OpenRC service states, package recipes,
       Vim editor, and interactive TUI applications.

KEYBINDINGS
       Browser-reserved shortcuts (Ctrl+W, Ctrl+T, Ctrl+N) provide safe
       alternatives: Alt+W, Alt+T, Alt+N (and Ctrl+S prefix in Vim).
       Switch TTYs with Alt+F1..Alt+F4 or \`chvt 1..4\`.`,

  aethsh: `AETHSH(1)                  Aethxl Shell Manual                  AETHSH(1)

NAME
       aethsh - Aethxl POSIX-style shell interpreter

DESCRIPTION
       Real lexer and recursive-descent AST parser (no JS eval).
       Supports pipes, redirects, heredocs, variables, $(...), $((...)),
       globs, if/for/while/until/case, functions, arrays, scripts, aliases,
       job control, history, Ctrl+R reverse search, and Tab completion.`,

  eth: `ETH(8)                     Aethxl Package Manager               ETH(8)

NAME
       eth - source-only package manager for Aethxl Linux

COMMANDS
       sync, pull, remove, upgrade, search, info, list, files, owns,
       depends, rdepends, clean, autoremove, pin, rollback, history,
       verify, mirror, news, kernel

FLAGS
       --help --verbose --replace --jobs=N --yes --dry-run --ask
       --no-deps --rebuild

NOTE
       Source downloads, checksums, and compiler output are simulated
       locally to match autotools, Make, CMake, Meson/Ninja, Cargo, and
       Python wheel builds. Builds respect CFLAGS, MAKEFLAGS, and USE.`,

  vim: `VIM(1)                     Vi IMproved (Aethxl)                 VIM(1)

MODES
       Normal, Insert (i/a/o/I/A/O), Visual (v/V), Command (:)

MOTIONS & OPERATORS
       h j k l w b e 0 $ ^ gg G f/t counts (e.g. 3j, 5dd, d2w)
       d y c x p P u Ctrl+R . / ? n N :s/old/new/g
       Registers ("a), Macros (qa ... q, @a), Marks (ma, 'a)
       Splits: :sp :vsp (navigate with Ctrl+S h/j/k/l or Alt+W h/j/k/l)
       Reads ~/.vimrc on startup.`,

  awk: `AWK(1)                     Documented Subset                    AWK(1)

DESCRIPTION
       Supports BEGIN { ... }, /regex/ { ... }, field comparisons,
       { ... }, END { ... }, print, $0..$N, NR, NF, FS, variables,
       arithmetic (+ - * /), and += / ++ operators.`,

  gcc: `GCC(1)                     Aethxl C Subset                      GCC(1)

DESCRIPTION
       Simulated small C compiler subset supporting #include, int main(),
       int/char* variables, for/while loops, if/else, arithmetic, printf,
       and return. Compiles to runnable Aethxl bytecode script.`,

  python: `PYTHON(1)                  Aethxl Python Subset                 PYTHON(1)

DESCRIPTION
       Simulated Python 3 subset supporting variables, lists, dicts,
       for/while loops, if/elif/else, def functions, print(), f-strings,
       len(), range(), sum(), and basic arithmetic.`,

  ssh: `SSH(1)                     Simulated SSH Client                 SSH(1)

DESCRIPTION
       Connects to simulated remote Aethxl hosts:
       dev.aethxl.local, repo.aethxl.org, lab.aethxl.local.`,

  w3m: `W3M(1)                     Offline Text Browser                 W3M(1)

DESCRIPTION
       Displays offline simulated pages hosted locally for aethxl.org,
       repo.aethxl.org, and docs.aethxl.org.`,

  htop: `HTOP(1)                    Interactive Process Viewer           HTOP(1)

DESCRIPTION
       Displays live simulated processes, CPU/memory bars, and active
       compiler jobs spawned by \`eth pull\`. Press q to quit.`,

  doas: `DOAS(1)                    Aethxl OpenDoas Manual             DOAS(1)

NAME
       doas - execute commands as another user

SYNOPSIS
       doas [-Lns] [-C config] [-u user] command [args]

DESCRIPTION
       Replaces sudo on Aethxl Linux. Rules are read from /etc/doas.conf
       (mode 0600). The last matching rule wins.

OPTIONS
       -C config  Parse and check config file syntax without executing.
       -L         Clear persisted authentication timestamps for this TTY.
       -n         Non-interactive mode; fail instead of prompting.
       -u user    Run command as the specified user (default: root).

CONFIGURATION (/etc/doas.conf)
       permit|deny [nopass] [persist] [keepenv] <user|:group>
                   [as <target>] [cmd <command> [args ...]]

       Default rule:
         permit persist :wheel`,

  sudo: `SUDO(8)                    Aethxl Privilege Escalation        SUDO(8)

NAME
       sudo - execute a command as another user

SYNOPSIS
       sudo [-n] [-u user] command [args...]

DESCRIPTION
       Kept available alongside doas for compatibility. Checks
       /etc/sudoers if present, or membership in the wheel group.`,

  fortune: `FORTUNE(6)                 Aethxl Fun & Niche                 FORTUNE(6)

NAME
       fortune - print a random adage

SYNOPSIS
       fortune [-s|-l] [-c] [aethxl|systems|wisdom|humor]

DESCRIPTION
       Outputs a random quote from the built-in Aethxl database.
       Pairs nicely with pipes: fortune | cowsay | lolcat.`,

  cowthink: `COWTHINK(6)                Aethxl Fun & Niche                 COWTHINK(6)

NAME
       cowthink - thinking ASCII cow

SYNOPSIS
       cowthink [-e eyes] [-T tongue] [-W width] [message]

DESCRIPTION
       Displays a wrapped thought bubble above an original ASCII cow.
       Reads from arguments or piped standard input.`,

  lolcat: `LOLCAT(6)                  Aethxl Fun & Niche                 LOLCAT(6)

NAME
       lolcat - rainbow ANSI gradient filter

SYNOPSIS
       lolcat [-f] [-F freq] [-p spread] [-S seed] [-i] [file...]

DESCRIPTION
       Applies a smooth truecolor rainbow gradient to files or piped
       standard input while stripping prior ANSI sequences.`,

  figlet: `FIGLET(6)                  Aethxl Fun & Niche                 FIGLET(6)

NAME
       figlet - large ASCII banner generator

SYNOPSIS
       figlet [-f standard|slant|small|block] [-w width] [-l|-c|-r] [text]

DESCRIPTION
       Renders text from arguments or stdin into large original ASCII
       banner glyphs. Use --list to list installed fonts.`,

  toilet: `TOILET(6)                  Aethxl Fun & Niche                 TOILET(6)

NAME
       toilet - colorful Unicode banner generator

SYNOPSIS
       toilet [-f block|box|shadow|standard|slant|small]
              [-F metal|rainbow|gay|border|none] [--gay|--metal] [text]

DESCRIPTION
       Renders banner text with optional borders and ANSI color filters.`,

  cbonsai: `CBONSAI(6)                 Aethxl Fun & Niche                 CBONSAI(6)

NAME
       cbonsai - grow a procedural ASCII bonsai tree

SYNOPSIS
       cbonsai [-l] [-i] [-m message] [-s seed] [-t ms]

DESCRIPTION
       Generates an original pot, trunk, branches, and layered foliage
       using the shared diff-based TUI engine. Press r to regrow or q to quit.`,

  pipes: `PIPES(6)                   Aethxl Fun & Niche                 PIPES(6)

NAME
       pipes - animated Unicode pipes screensaver

SYNOPSIS
       pipes [-p count] [-t 0|1|2] [-f fps] [-r limit]

DESCRIPTION
       Draws colorful thin, heavy, or double box-drawing pipes across
       the terminal. Press c to clear or q/Ctrl+C to quit.`,

  asciiquarium: `ASCIIQUARIUM(6)            Aethxl Fun & Niche            ASCIIQUARIUM(6)

NAME
       asciiquarium - animated ASCII underwater aquarium

SYNOPSIS
       asciiquarium

DESCRIPTION
       Renders an original underwater reef with fish, bubbles, swaying
       seaweed, rippling water, and a submarine. Quit with q or Ctrl+C.`,

  aafire: `AAFIRE(6)                  Aethxl Fun & Niche                 AAFIRE(6)

NAME
       aafire - ASCII fire animation

SYNOPSIS
       aafire [-c fire|blue|green|mono]

DESCRIPTION
       Runs a cellular heat-diffusion simulation mapped to an ASCII
       density ramp. Press c to cycle colors or q/Ctrl+C to quit.`,

  'tty-clock': `TTY-CLOCK(1)               Aethxl Fun & Niche               TTY-CLOCK(1)

NAME
       tty-clock - big block digital terminal clock

SYNOPSIS
       tty-clock [-s] [-t] [-d] [-C 0-6]

DESCRIPTION
       Displays a centered block-character clock with date. Press s to
       toggle seconds, t for 12/24h, c to cycle color, or q/Ctrl+C to quit.`,

  cava: `CAVA(1)                    Aethxl Fun & Niche                 CAVA(1)

NAME
       cava - animated console audio spectrum visualizer

SYNOPSIS
       cava [-t spectrum|cyan|rainbow|fire] [-s sensitivity]

DESCRIPTION
       Draws smooth multi-band frequency bars with peak-hold markers.
       Press c to cycle theme, Space to pause, +/- for sensitivity, q to quit.`,

  'no-more-secrets': `NMS(6)                     Aethxl Fun & Niche                 NMS(6)

NAME
       no-more-secrets (nms) - decrypt piped text on screen

SYNOPSIS
       nms [-a] [file]

DESCRIPTION
       Renders piped input or a file as scrambled glyphs, then decrypts
       cell by cell on keypress (or immediately with -a).`,

  nms: `NMS(6)                     Aethxl Fun & Niche                 NMS(6)

NAME
       nms - alias for no-more-secrets

SYNOPSIS
       nms [-a] [file]

DESCRIPTION
       See man no-more-secrets for full details.`,

  hollywood: `HOLLYWOOD(1)               Aethxl Fun & Niche               HOLLYWOOD(1)

NAME
       hollywood - split-screen terminal dashboard

SYNOPSIS
       hollywood

DESCRIPTION
       Splits the screen into four live Unicode-bordered panes displaying
       memory dumps, compiles, web logs, and node activity. Press r or q.`,

  genact: `GENACT(1)                  Aethxl Fun & Niche                  GENACT(1)

NAME
       genact - nonsense activity generator

SYNOPSIS
       genact [-m compile|cargo|memdump|weblog|download|botnet|all] [--list]

DESCRIPTION
       Streams realistic-looking build, log, and network activity.
       Press Tab to switch module or q/Ctrl+C to quit.`,

  tldr: `TLDR(1)                    Aethxl Fun & Niche                    TLDR(1)

NAME
       tldr - concise example cheat sheets

SYNOPSIS
       tldr [--list] <command>

DESCRIPTION
       Prints practical, example-focused usage summaries for Aethxl and
       standard Linux commands.`,

  eza: `EZA(1)                     Aethxl Fun & Niche                     EZA(1)

NAME
       eza - modern replacement for ls

SYNOPSIS
       eza [-l] [-a] [-T] [-L depth] [--icons] [--git] [-d] [-1] [path...]

DESCRIPTION
       Lists files with colors, Unicode icons, permissions, human sizes,
       and tree rendering (-T).`,

  zoxide: `ZOXIDE(1)                  Aethxl Fun & Niche                  ZOXIDE(1)

NAME
       zoxide - smarter cd directory frecency jumper

SYNOPSIS
       zoxide <add|query|remove|init> [args...]

DESCRIPTION
       Tracks visited directories by score and recency in
       ~/.local/share/zoxide/db.json. Use z <query> to jump directly.`,

  z: `Z(1)                       Aethxl Fun & Niche                       Z(1)

NAME
       z - jump to a frecent directory tracked by zoxide

SYNOPSIS
       z [dir|query...]

DESCRIPTION
       Changes cwd to the best-matching directory recorded by zoxide.`,

  ttyper: `TTYPER(6)                  Aethxl Fun & Niche                  TTYPER(6)

NAME
       ttyper - terminal typing speed test

SYNOPSIS
       ttyper [-t linux|code|prose] [--list]

DESCRIPTION
       Measures live WPM, raw WPM, and accuracy across linux, code, and
       prose passages. Tab switches set, Ctrl+R restarts, Esc quits.`,

  asciinema: `ASCIINEMA(1)               Aethxl Fun & Niche               ASCIINEMA(1)

NAME
       asciinema - record and replay terminal sessions

SYNOPSIS
       asciinema rec [-c cmd] [file.cast]
       asciinema play [-s speed] <file.cast>
       asciinema cat <file.cast>

DESCRIPTION
       Records authentic asciicast v2 JSONL files inside the virtual
       filesystem and replays them with original timing.`,

  aethrogue: `AETHROGUE(6)               Aethxl Fun & Niche               AETHROGUE(6)

NAME
       aethrogue - original roguelike dungeon crawler

SYNOPSIS
       aethrogue

DESCRIPTION
       Explore procedural vaults with fog-of-war, fight monsters, gather
       potions/blades/relics, and descend via > stairs. Move with
       Arrows/WASD/hjkl, restart with r, quit with q or Ctrl+C.`,

  sudoku: `SUDOKU(6)                  Aethxl Fun & Niche                  SUDOKU(6)

NAME
       sudoku - terminal Sudoku puzzle game

SYNOPSIS
       sudoku [-d easy|medium|hard]

DESCRIPTION
       Generates valid 9x9 Sudoku puzzles with live conflict highlighting
       and hints (?). Use Arrows/WASD/hjkl, 1-9 to fill, n for new, q quit.`,

  hangman: `HANGMAN(6)                 Aethxl Fun & Niche                 HANGMAN(6)

NAME
       hangman - classic word-guessing game

SYNOPSIS
       hangman [-c linux|code|general] [--list]

DESCRIPTION
       Guess the hidden word letter by letter before running out of lives.
       Features original ASCII gallows art and win/loss tracking.`,

  wordle: `WORDLE(6)                  Aethxl Fun & Niche                  WORDLE(6)

NAME
       wordle - five-letter word guessing puzzle

SYNOPSIS
       wordle

DESCRIPTION
       Guess the hidden 5-letter word in six attempts with green/yellow/gray
       letter scoring and a live keyboard tracker.`,

  chess: `CHESS(6)                   Aethxl Fun & Niche                   CHESS(6)

NAME
       chess - play chess against a simple AI

SYNOPSIS
       chess [-a]

DESCRIPTION
       Interactive terminal chess with full legal move generation, castling,
       check/checkmate detection, undo (u), glyph toggle (t), and a depth-2
       alpha-beta AI opponent. Pass -a for ASCII pieces.`,
};
