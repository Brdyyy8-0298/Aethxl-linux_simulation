import test from 'node:test';
import assert from 'node:assert/strict';

import { VFS, createBaseFilesystem } from '../src/core/vfs.js';
import { createHardwareProfile } from '../src/core/hardware.js';
import { KernelState } from '../src/core/kernel.js';
import { NetworkState } from '../src/core/network.js';
import { ProcessTable } from '../src/core/proc.js';
import { OpenRC } from '../src/core/openrc.js';
import { UserManager } from '../src/core/users.js';
import { KeybindManager } from '../src/core/keybinds.js';
import { CommandRegistry } from '../src/shell/commands/index.js';
import { ShellEnv, evalArithmetic } from '../src/shell/evaluator.js';
import { EthManager } from '../src/eth/eth.js';
import { seedRecipesToVFS, RECIPES } from '../src/eth/recipes.js';
import { expandSourceFiles, estimateCompileTimeSec } from '../src/eth/compiler.js';
import { formatLsblkSize } from '../src/shell/commands/sysutils.js';
import { Readline } from '../src/shell/readline.js';
import { MANPAGES } from '../src/shell/manpages.js';
import { createCellBuffer, diffBuffers } from '../src/apps/tui.js';
import { generateBonsaiSteps, stepFireGrid, formatClockString } from '../src/apps/pack8_batch2.js';
import { computeCavaBars, TLDR_PAGES } from '../src/apps/pack8_batch3.js';
import { rankZoxideEntries, computeTypingStats, parseAsciicast, generateDungeon } from '../src/apps/pack8_batch4.js';
import { generateSudoku, findSudokuConflicts, isSudokuSolved, scoreWordleGuess, createInitialChessBoard, getLegalMoves, applyChessMove, isInCheck, chooseChessAIMove } from '../src/apps/pack8_batch5.js';
import { BOOTLOADER_LIST, checkBootloaderCompat, generateBootloaderConfigs } from '../src/boot/bootloaders.js';
import { createVMFromPreset, cloneVM, buildHardwareFromVM, getSimSpeedDivisor, getNetworkProfile, migrateVMConfig, estimateKernelCompileForVM } from '../src/vm/presets.js';
import { MB, GB, TB, parseByteSize, parseRamMB, parseCacheKB, parseSpeedMbps, validateVMField, collectVMWarnings, exportVMToJSON, importVMFromJSON } from '../src/vm/units.js';
import { loadVMDiskState, saveVMDiskState, resetVMSessionDisk, vmDiskKey } from '../src/vm/manager.js';
import { idbGet, idbSet } from '../src/core/storage.js';
import { compilePackage } from '../src/eth/compiler.js';
import { runBootloader, buildBootEntries, buildBootloaderLines, computeCenterPlacement } from '../src/boot/bootloader.js';
import { isQuietCmdline } from '../src/boot/init.js';
import { applyInstallConfig, searchTimezones, buildAutoPartitions, PKG_SETS } from '../src/install/installer.js';
import { buildInstallerPlan, diskCacheMultiplier, chunkWallMs, formatProgressBar, formatTimingTable } from '../src/install/installerModel.js';
import { runAwk, runSed } from '../src/shell/commands/textutils.js';
import { runCSubset, runPythonSubset, runJq, MiniSQLite } from '../src/apps/pack4_dev.js';
import { registerAllApps } from '../src/apps/registry.js';

function makeTestSys() {
  const hardware = createHardwareProfile();
  const vfs = new VFS();
  const sys = {
    hostname: 'aethxl',
    keymap: 'us',
    timezone: 'UTC',
    bootTime: Date.now() - 5000,
    hardware,
    vfs,
    kernel: new KernelState(hardware),
    network: new NetworkState(hardware),
    procs: new ProcessTable(),
    keybinds: new KeybindManager(),
  };
  createBaseFilesystem(vfs, sys);
  seedRecipesToVFS(vfs);
  sys.users = new UserManager(vfs);
  sys.openrc = new OpenRC(sys);
  sys.openrc.seedServiceScripts(vfs);
  sys.eth = new EthManager(sys);
  sys.commands = new CommandRegistry(sys);
  registerAllApps(sys.commands);
  sys.commands.registerSystem('eth', (args, ctx) => sys.eth.run(args, ctx));
  return sys;
}

async function execShell(env, cmd) {
  let out = '', err = '';
  const code = await env.execute(cmd, {
    stdin: '',
    stdout: (s) => { out += s; },
    stderr: (s) => { err += s; },
    interactive: false,
  });
  return { code, out, err };
}

test('VFS enforces permissions so normal user cannot write to /etc', () => {
  const sys = makeTestSys();
  const alice = sys.users.addUser({ name: 'alice', password: 'secret' });
  assert.throws(() => {
    sys.vfs.writeFile('/etc/hacked', 'nope', alice, '/');
  }, (err) => err.code === 'EACCES');
  // Root can write to /etc
  const root = sys.users.getUser('root');
  sys.vfs.writeFile('/etc/ok', 'yes', root, '/');
  assert.equal(sys.vfs.readFile('/etc/ok', alice, '/'), 'yes');
});

test('VFS symlinks and serialization round-trip', () => {
  const sys = makeTestSys();
  sys.vfs.writeFile('/root/orig.txt', 'hello world\n', null, '/');
  sys.vfs.symlink('/root/orig.txt', '/root/link.txt', null, '/');
  assert.equal(sys.vfs.readFile('/root/link.txt', null, '/'), 'hello world\n');

  const data = sys.vfs.serialize();
  const vfs2 = new VFS();
  vfs2.deserialize(data);
  assert.equal(vfs2.readFile('/root/orig.txt', null, '/'), 'hello world\n');
});

test('Shell handles pipes, redirects, variables, $(...), $((...)), globs, loops, functions, arrays', async () => {
  const sys = makeTestSys();
  const root = sys.users.getUser('root');
  const env = new ShellEnv({ sys, tty: null, user: root, cwd: '/root', commands: sys.commands });

  assert.equal(evalArithmetic('2 + 3 * (4 + 1)', () => '0'), 17);

  let r = await execShell(env, 'echo -e "b\\na\\nc" | sort');
  assert.equal(r.out, 'a\nb\nc\n');

  r = await execShell(env, 'X=6; echo $((X * 7))');
  assert.equal(r.out.trim(), '42');

  r = await execShell(env, 'echo "hi" > /root/t.txt && cat /root/t.txt');
  assert.equal(r.out, 'hi\n');

  r = await execShell(env, 'echo $(echo nested_ok)');
  assert.equal(r.out.trim(), 'nested_ok');

  r = await execShell(env, 'for i in 1 2 3; do echo "n=$i"; done');
  assert.equal(r.out, 'n=1\nn=2\nn=3\n');

  r = await execShell(env, 'greet() { echo "hi $1"; }; greet aethxl');
  assert.equal(r.out.trim(), 'hi aethxl');

  r = await execShell(env, 'arr=(alpha beta gamma); echo ${arr[1]}');
  assert.equal(r.out.trim(), 'beta');

  r = await execShell(env, 'if [ 5 -gt 3 ]; then echo yes; else echo no; fi');
  assert.equal(r.out.trim(), 'yes');

  r = await execShell(env, 'case foo in b*) echo no;; f*) echo matched;; esac');
  assert.equal(r.out.trim(), 'matched');
});

test('Uninstalled app returns command not found before eth pull', async () => {
  const sys = makeTestSys();
  const root = sys.users.getUser('root');
  const env = new ShellEnv({ sys, tty: null, user: root, cwd: '/root', commands: sys.commands });

  const before = await execShell(env, 'cowsay moo');
  assert.equal(before.code, 127);
  assert.match(before.err, /command not found/);

  sys.eth.markInstalled('cowsay', true);
  const after = await execShell(env, 'cowsay moo');
  assert.equal(after.code, 0);
  assert.match(after.out, /< moo >/);
});

test('eth resolves dependencies, detects conflicts, and handles rollback', () => {
  const sys = makeTestSys();
  assert.ok(RECIPES.length >= 40);

  const deps = sys.eth.resolveDeps('git');
  assert.ok(deps.order.includes('zlib'));
  assert.ok(deps.order.includes('openssl'));
  assert.ok(deps.order.includes('git'));

  sys.eth.markInstalled('htop', true);
  const conflict = sys.eth.resolveDeps('htop-next');
  assert.equal(conflict.conflicts.length, 1);
  assert.equal(conflict.conflicts[0].conflictsWith, 'htop');
});

test('Textutils awk/sed and Pack 4 language subsets work cleanly', () => {
  const awkOut = runAwk('BEGIN { sum=0 } { sum += $2 } END { print sum }', 'a 10\nb 20\nc 5\n');
  assert.equal(awkOut.trim(), '35');

  const sedOut = runSed('s/foo/bar/g', 'foo and foo\n');
  assert.equal(sedOut, 'bar and bar\n');

  const cOut = runCSubset('#include <stdio.h>\nint main() {\nint s = 0;\nfor (int i = 1; i <= 4; i++) {\ns = s + i;\n}\nprintf("sum=%d\\n", s);\nreturn 0;\n}');
  assert.equal(cOut, 'sum=10\n');

  const pyOut = runPythonSubset('nums = [2, 4, 6]\nprint(sum(nums))');
  assert.equal(pyOut.trim(), '12');

  const jqOut = runJq('.mirror.region', { mirror: { region: 'Singapore' } });
  assert.equal(jqOut, 'Singapore');

  const db = new MiniSQLite();
  db.exec('CREATE TABLE t (id, name);');
  db.exec("INSERT INTO t VALUES (1, 'aethxl');");
  assert.equal(db.exec('SELECT * FROM t;').trim(), '1|aethxl');
});

test('Group 1-5: lsblk formats sizes cleanly without ugly decimals', () => {
  assert.equal(formatLsblkSize('512M'), '512M');
  assert.equal(formatLsblkSize('2048M'), '2G');
  assert.equal(formatLsblkSize('5120M'), '5G');
  assert.equal(formatLsblkSize('509.5G'), '509G');
  assert.equal(formatLsblkSize('506G'), '506G');
  assert.equal(formatLsblkSize(512 * 1024 ** 3), '512G');
  assert.equal(formatLsblkSize(64 * 1024 ** 3), '64G');
});

test('Group 1-5: masked password prompts display nothing while typing', async () => {
  const writes = [];
  const fakeTty = { write: (s) => writes.push(s), clear: () => {} };
  const rl = new Readline(fakeTty);
  const promise = rl.readLine('Password: ', true);
  rl.handleInput('s');
  rl.handleInput('e');
  rl.handleInput('c');
  rl.handleInput('r');
  rl.handleInput('e');
  rl.handleInput('t');
  rl.handleInput('\x1b[D');
  rl.handleInput('\r');
  const res = await promise;
  assert.equal(res.line, 'secret');
  const allOut = writes.join('');
  assert.ok(!allOut.includes('*'), 'password prompt must not echo asterisks');
  assert.ok(!allOut.includes('secret'), 'password prompt must not echo plaintext');
  assert.ok(!allOut.includes('\x1b[D'), 'password prompt must not leak cursor movement');
});

test('Group 1-5: compile source expansion scales with package sizeKB', () => {
  const tiny = { name: 'tiny', buildSystem: 'make', sizeKB: 120, sources: ['src/main.c'] };
  const big = { name: 'big', buildSystem: 'make', sizeKB: 16000, sources: ['src/main.c'] };
  const tinyFiles = expandSourceFiles(tiny);
  const bigFiles = expandSourceFiles(big);
  assert.ok(tinyFiles.length >= 6 && tinyFiles.length <= 15);
  assert.ok(bigFiles.length >= 45 && bigFiles.length <= 64);
  assert.ok(bigFiles.length > tinyFiles.length * 3);
});

test('Group 1-5: doas works with rules & migration while sudo stays available', async () => {
  const sys = makeTestSys();
  const root = sys.users.getUser('root');
  const alice = sys.users.addUser({ name: 'alice', password: 'pw', groups: ['wheel', 'users'] });
  const bob = sys.users.addUser({ name: 'bob', password: 'pw', groups: ['users'] });

  // Both doas and sudo remain present in the repository
  assert.ok(sys.commands.resolve('sudo'));
  assert.ok(sys.commands.resolve('doas'));

  const envRoot = new ShellEnv({ sys, tty: null, user: root, cwd: '/root', commands: sys.commands });
  const sudoRes = await execShell(envRoot, 'sudo whoami');
  assert.equal(sudoRes.code, 0);
  assert.equal(sudoRes.out.trim(), 'root');

  // Default /etc/doas.conf allows :wheel and denies non-wheel
  assert.equal(sys.users.checkDoas('alice', 'root', 'id', []).allowed, true);
  assert.equal(sys.users.checkDoas('alice', 'root', 'id', []).persist, true);
  assert.equal(sys.users.checkDoas('bob', 'root', 'id', []).allowed, false);

  // Last matching rule wins + nopass + cmd restriction
  sys.vfs.writeFile('/etc/doas.conf', [
    'permit nopass :wheel',
    'deny alice cmd rm',
    'permit nopass bob as root cmd id',
  ].join('\n') + '\n', root, '/');
  assert.equal(sys.users.checkDoas('alice', 'root', 'ls', []).allowed, true);
  assert.equal(sys.users.checkDoas('alice', 'root', 'rm', ['-rf']).allowed, false);
  assert.equal(sys.users.checkDoas('bob', 'root', 'id', []).allowed, true);
  assert.equal(sys.users.checkDoas('bob', 'root', 'cat', []).allowed, false);

  // Syntax error detection via parseDoasConf and doas -C
  assert.ok(sys.users.parseDoasConf('allow alice\n').error);
  sys.vfs.writeFile('/tmp/bad-doas.conf', 'allow alice\n', root, '/');
  const chkBad = await execShell(envRoot, 'doas -C /tmp/bad-doas.conf');
  assert.equal(chkBad.code, 1);

  const envBob = new ShellEnv({ sys, tty: null, user: bob, cwd: '/home/bob', commands: sys.commands });
  const bobRun = await execShell(envBob, 'doas id');
  assert.equal(bobRun.code, 0);
  assert.match(bobRun.out, /uid=0\(root\)/);

  // Migration from legacy /etc/sudoers -> /etc/doas.conf
  sys.vfs.unlink('/etc/doas.conf', root, '/');
  sys.vfs.writeFile('/etc/sudoers', '%wheel ALL=(ALL) ALL\ncharlie ALL=(ALL) ALL\n', root, '/');
  sys.vfs.mkdir('/etc/sudoers.d', root, '/', { parents: true });
  const migrated = sys.users.migrateSudoersToDoas();
  assert.equal(migrated, true);
  assert.equal(sys.vfs.exists('/etc/sudoers', '/'), false);
  assert.equal(sys.vfs.exists('/etc/sudoers.d', '/'), false);
  const newConf = sys.vfs.readFile('/etc/doas.conf', root, '/');
  assert.match(newConf, /permit persist :wheel/);
  assert.match(newConf, /permit persist charlie/);
});

test('Group 1-5: realistic uname, free/meminfo agreement, ping rtt, ip, ss, and lsblk', async () => {
  const sys = makeTestSys();
  const root = sys.users.getUser('root');
  const env = new ShellEnv({ sys, tty: null, user: root, cwd: '/root', commands: sys.commands });

  const u = await execShell(env, 'uname -a');
  assert.match(u.out, /Aethxl Linux/);
  assert.ok(!u.out.includes('GNU/Linux'));

  const f = await execShell(env, 'free');
  const memLine = f.out.split('\n')[1].trim().split(/\s+/);
  const total = Number(memLine[1]), used = Number(memLine[2]), free = Number(memLine[3]), buffCache = Number(memLine[5]);
  assert.equal(used + free + buffCache, total);

  const meminfo = sys.vfs.readFile('/proc/meminfo', root, '/');
  const miTotal = Number(meminfo.match(/MemTotal:\s+(\d+)/)[1]);
  const miFree = Number(meminfo.match(/MemFree:\s+(\d+)/)[1]);
  assert.equal(miTotal, total);
  assert.equal(miFree, free);

  const p = await execShell(env, 'ping -c 2 localhost');
  assert.match(p.out, /rtt min\/avg\/max\/mdev = /);

  const ip = await execShell(env, 'ip addr');
  assert.match(ip.out, /LOOPBACK,UP,LOWER_UP/);
  assert.match(ip.out, /BROADCAST,MULTICAST,UP,LOWER_UP/);

  // Killing sshd removes port 22 from ss output
  const ssBefore = await execShell(env, 'ss');
  assert.match(ssBefore.out, /sshd/);
  sys.procs.kill(278, 'TERM');
  const ssAfter = await execShell(env, 'ss');
  assert.ok(!ssAfter.out.includes('sshd'));
});

test('Shared TUI diff buffer emits only changed cells', () => {
  const prev = createCellBuffer(4, 10);
  const curr = createCellBuffer(4, 10);
  prev.text(1, 2, 'HI');
  curr.text(1, 2, 'HI');
  assert.equal(diffBuffers(prev, curr), '');

  curr.set(1, 3, '!');
  const patch = diffBuffers(prev, curr);
  assert.equal(patch, '\x1b[2;4H!');
});

test('Fun & Niche Batch 1: fortune, cowthink, lolcat, figlet, toilet and pipes', async () => {
  const sys = makeTestSys();
  const root = sys.users.getUser('root');
  const env = new ShellEnv({ sys, tty: null, user: root, cwd: '/root', commands: sys.commands });

  const pkgs = ['fortune', 'cowthink', 'lolcat', 'figlet', 'toilet'];
  for (const p of pkgs) {
    assert.ok(MANPAGES[p], `missing man page for ${p}`);
    const before = await execShell(env, p);
    assert.equal(before.code, 127, `${p} should require eth pull first`);
    sys.eth.markInstalled(p, true);
    const help = await execShell(env, `${p} --help`);
    assert.equal(help.code, 0, `${p} --help failed`);
    assert.match(help.out, /Usage:/);
  }
  sys.eth.markInstalled('cowsay', true);

  // fortune | cowsay | lolcat pipeline
  const pipe = await execShell(env, 'fortune | cowsay | lolcat');
  assert.equal(pipe.code, 0);
  assert.ok(pipe.out.includes('\x1b[38;2;'), 'lolcat must emit truecolor ANSI codes');
  assert.ok(pipe.out.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').includes('^__^'));

  // cowthink with pipe
  const ct = await execShell(env, 'fortune aethxl | cowthink');
  assert.equal(ct.code, 0);
  assert.ok(ct.out.includes('o   ^__^'));

  // figlet fonts
  const fg = await execShell(env, 'figlet -f slant HI');
  assert.equal(fg.code, 0);
  assert.equal(fg.out.trimEnd().split('\n').length, 5);

  const fgSmall = await execShell(env, 'figlet -f small OK');
  assert.equal(fgSmall.code, 0);
  assert.equal(fgSmall.out.trimEnd().split('\n').length, 3);

  // toilet with border + rainbow
  const tl = await execShell(env, 'toilet -f block -F border --gay A');
  assert.equal(tl.code, 0);
  assert.ok(tl.out.includes('╔') && tl.out.includes('\x1b[38;2;'));
});

test('Fun & Niche Batch 2: cbonsai, pipes, asciiquarium, aafire, tty-clock', async () => {
  const sys = makeTestSys();
  const root = sys.users.getUser('root');
  const env = new ShellEnv({ sys, tty: null, user: root, cwd: '/root', commands: sys.commands });

  const pkgs = ['cbonsai', 'pipes', 'asciiquarium', 'aafire', 'tty-clock'];
  for (const p of pkgs) {
    assert.ok(MANPAGES[p], `missing man page for ${p}`);
    const before = await execShell(env, p);
    assert.equal(before.code, 127, `${p} should require eth pull first`);
    sys.eth.markInstalled(p, true);
    const help = await execShell(env, `${p} --help`);
    assert.equal(help.code, 0, `${p} --help failed`);
    assert.match(help.out, /Usage:/);
  }

  // pipes.sh alias exists
  assert.ok(sys.commands.resolve('pipes.sh'));

  // cbonsai non-interactive output renders tree + pot
  const bon = await execShell(env, 'cbonsai -s 7');
  assert.equal(bon.code, 0);
  assert.ok(bon.out.includes('___'));
  assert.ok(generateBonsaiSteps(80, 24, 7).length > 50);

  // aafire cellular heat propagation rises upward
  const grid = new Array(20 * 10).fill(0);
  stepFireGrid(grid, 20, 10);
  stepFireGrid(grid, 20, 10);
  const heatAboveBottom = grid.slice(20 * 7, 20 * 9).some((v) => v > 0);
  assert.ok(heatAboveBottom, 'fire heat should propagate upward');

  // tty-clock 12h & 24h formatting
  const dt = new Date(2026, 11, 28, 15, 7, 9);
  assert.deepEqual(formatClockString(dt, { showSeconds: true, twelveHour: false }), { time: '15:07:09', suffix: '' });
  assert.deepEqual(formatClockString(dt, { showSeconds: false, twelveHour: true }), { time: '03:07', suffix: ' PM' });
});

test('Fun & Niche Batch 3: cava, no-more-secrets (nms), hollywood, genact, tldr', async () => {
  const sys = makeTestSys();
  const root = sys.users.getUser('root');
  const env = new ShellEnv({ sys, tty: null, user: root, cwd: '/root', commands: sys.commands });

  const pkgs = ['cava', 'no-more-secrets', 'hollywood', 'genact', 'tldr'];
  for (const p of pkgs) {
    assert.ok(MANPAGES[p], `missing man page for ${p}`);
    const cmdName = p === 'no-more-secrets' ? 'nms' : p;
    const before = await execShell(env, cmdName);
    assert.equal(before.code, 127, `${p} should require eth pull first`);
    sys.eth.markInstalled(p, true);
    const help = await execShell(env, `${cmdName} --help`);
    assert.equal(help.code, 0, `${cmdName} --help failed`);
    assert.match(help.out, /Usage:/);
  }

  // nms alias and man page resolve
  assert.ok(sys.commands.resolve('nms'));
  assert.ok(MANPAGES.nms);

  // cava bar levels stay bounded in [0, 1]
  const bars = computeCavaBars(12, 1.0, 1.0);
  assert.equal(bars.length, 12);
  for (const v of bars) {
    assert.ok(v >= 0 && v <= 1, `cava bar out of bounds: ${v}`);
  }

  // genact non-interactive module output
  const ga = await execShell(env, 'genact -m compile');
  assert.equal(ga.code, 0);
  assert.match(ga.out, /CC\s+-O2/);

  // nms non-interactive pipe passthrough
  const nmsRes = await execShell(env, 'echo secret | nms -a');
  assert.equal(nmsRes.code, 0);
  assert.equal(nmsRes.out.trim(), 'secret');

  // tldr pages and unknown command exit 1
  for (const page of ['eth', 'doas', 'sudo']) {
    const r = await execShell(env, `tldr ${page}`);
    assert.equal(r.code, 0, `tldr ${page} failed`);
    assert.ok(TLDR_PAGES[page]);
    assert.ok(r.out.includes(page));
  }
  const listRes = await execShell(env, 'tldr --list');
  assert.equal(listRes.code, 0);
  assert.match(listRes.out, /eth/);
  const missing = await execShell(env, 'tldr nonexistent_cmd_xyz');
  assert.equal(missing.code, 1);
});

test('Fun & Niche Batch 4: eza, zoxide (z), ttyper, asciinema, aethrogue', async () => {
  const sys = makeTestSys();
  const root = sys.users.getUser('root');
  const env = new ShellEnv({ sys, tty: null, user: root, cwd: '/root', commands: sys.commands });

  const pkgs = ['eza', 'zoxide', 'ttyper', 'asciinema', 'aethrogue'];
  for (const p of pkgs) {
    assert.ok(MANPAGES[p], `missing man page for ${p}`);
    const before = await execShell(env, p);
    assert.equal(before.code, 127, `${p} should require eth pull first`);
    sys.eth.markInstalled(p, true);
    const help = await execShell(env, `${p} --help`);
    assert.equal(help.code, 0, `${p} --help failed`);
    assert.match(help.out, /Usage:/);
  }
  assert.ok(sys.commands.resolve('z'));
  assert.ok(MANPAGES.z);

  // eza tree & long output with real owners and icons
  sys.vfs.mkdir('/root/proj/src', root, '/', { parents: true });
  sys.vfs.writeFile('/root/proj/src/app.js', 'console.log(1);\n', root, '/');
  const ezTree = await execShell(env, 'eza -T --icons --no-color /root/proj');
  assert.equal(ezTree.code, 0);
  assert.match(ezTree.out, /├──|└──/);
  assert.match(ezTree.out, /app\.js/);
  const ezLong = await execShell(env, 'eza -l --no-color /root/proj/src');
  assert.equal(ezLong.code, 0);
  assert.match(ezLong.out, /root/);

  // zoxide add, query frecency, cd auto-record, and z jump
  await execShell(env, 'zoxide add /var/log/eth');
  await execShell(env, 'zoxide add /etc/eth');
  await execShell(env, 'cd /var/log/eth');
  await execShell(env, 'cd /root');
  const zq = await execShell(env, 'zoxide query eth');
  assert.equal(zq.code, 0);
  assert.equal(zq.out.trim(), '/var/log/eth');
  const zJump = await execShell(env, 'z log eth');
  assert.equal(zJump.code, 0);
  assert.equal(env.cwd, '/var/log/eth');
  const ranked = rankZoxideEntries([
    { path: '/tmp/foo', score: 1, lastUsed: 1000 },
    { path: '/opt/foo', score: 5, lastUsed: 2000 },
  ], ['foo'], 2500);
  assert.equal(ranked[0].path, '/opt/foo');

  // ttyper accuracy & WPM math
  const ts = computeTypingStats('hello world', 'hello woxld', 60000);
  assert.equal(ts.correct, 10);
  assert.equal(ts.errors, 1);
  assert.equal(ts.accuracy, 91);
  assert.ok(ts.wpm >= 2);

  // asciinema rec -c, parse, cat
  const rec = await execShell(env, 'asciinema rec -c "echo cast_ok" /tmp/test.cast');
  assert.equal(rec.code, 0);
  const rawCast = sys.vfs.readFile('/tmp/test.cast', root, '/');
  const parsed = parseAsciicast(rawCast);
  assert.equal(parsed.header.version, 2);
  assert.ok(parsed.events.length >= 1);
  const catCast = await execShell(env, 'asciinema cat /tmp/test.cast');
  assert.equal(catCast.code, 0);
  assert.match(catCast.out, /cast_ok/);

  // aethrogue procedural dungeon invariants
  const d = generateDungeon(60, 18, 1, 42);
  assert.ok(d.rooms.length >= 2);
  assert.equal(d.grid[d.playerStart.y][d.playerStart.x], '.');
  assert.equal(d.grid[d.stairs.y][d.stairs.x], '.');
  assert.ok(d.monsters.length >= 1);
  assert.ok(d.items.length >= 1);
});

test('Fun & Niche Batch 5: sudoku, hangman, wordle, chess vs AI', async () => {
  const sys = makeTestSys();
  const root = sys.users.getUser('root');
  const env = new ShellEnv({ sys, tty: null, user: root, cwd: '/root', commands: sys.commands });

  const pkgs = ['sudoku', 'hangman', 'wordle', 'chess'];
  for (const p of pkgs) {
    assert.ok(MANPAGES[p], `missing man page for ${p}`);
    const before = await execShell(env, p);
    assert.equal(before.code, 127, `${p} should require eth pull first`);
    sys.eth.markInstalled(p, true);
    const help = await execShell(env, `${p} --help`);
    assert.equal(help.code, 0, `${p} --help failed`);
    assert.match(help.out, /Usage:/);
  }

  // sudoku generation & conflict detection
  const { puzzle, solution } = generateSudoku('easy', 123);
  assert.equal(findSudokuConflicts(solution).size, 0);
  assert.equal(isSudokuSolved(solution, solution), true);
  const blanks = puzzle.flat().filter((v) => v === 0).length;
  assert.equal(blanks, 32);
  const broken = solution.map((r) => r.slice());
  broken[0][0] = broken[0][1];
  assert.ok(findSudokuConflicts(broken).size >= 2);

  // wordle duplicate-letter scoring
  assert.deepEqual(scoreWordleGuess('CRANE', 'CRANE'), ['correct', 'correct', 'correct', 'correct', 'correct']);
  assert.deepEqual(scoreWordleGuess('ABBEY', 'KEBAB'), ['absent', 'present', 'correct', 'present', 'present']);

  // chess initial legal moves, AI move, and fool's mate checkmate detection
  let b = createInitialChessBoard();
  const st = { castling: { wK: true, wQ: true, bK: true, bQ: true } };
  const openMoves = getLegalMoves(b, 'w', st);
  assert.equal(openMoves.length, 20);
  const e4 = openMoves.find((m) => m.fr === 6 && m.fc === 4 && m.tr === 4 && m.tc === 4);
  assert.ok(e4);
  let res = applyChessMove(b, e4, st);
  const aiMove = chooseChessAIMove(res.board, 'b', res.state, 2);
  assert.ok(aiMove);
  const aiLegal = getLegalMoves(res.board, 'b', res.state);
  assert.ok(aiLegal.some((m) => m.fr === aiMove.fr && m.fc === aiMove.fc && m.tr === aiMove.tr && m.tc === aiMove.tc));

  // Fool's mate: 1. f3 e5 2. g4 Qh4#
  b = createInitialChessBoard();
  res = applyChessMove(b, { fr: 6, fc: 5, tr: 5, tc: 5 }, st);
  res = applyChessMove(res.board, { fr: 1, fc: 4, tr: 3, tc: 4 }, res.state);
  res = applyChessMove(res.board, { fr: 6, fc: 6, tr: 4, tc: 6 }, res.state);
  res = applyChessMove(res.board, { fr: 0, fc: 3, tr: 4, tc: 7 }, res.state);
  assert.equal(isInCheck(res.board, 'w'), true);
  assert.equal(getLegalMoves(res.board, 'w', res.state).length, 0);
});

test('Bug fix 1-2: bootloader countdown pauses permanently, c console works, and all 6 bootloaders generate configs & validate compat', async () => {
  // All 6 bootloaders present & compat checks enforced
  const ids = BOOTLOADER_LIST.map((b) => b.id);
  for (const id of ['grub', 'limine', 'refind', 'systemd-boot', 'efistub', 'syslinux']) {
    assert.ok(ids.includes(id), `missing bootloader ${id}`);
  }
  assert.equal(checkBootloaderCompat('systemd-boot', 'bios', 'ext4').ok, false);
  assert.equal(checkBootloaderCompat('refind', 'bios', 'ext4').ok, false);
  assert.equal(checkBootloaderCompat('efistub', 'bios', 'ext4').ok, false);
  assert.equal(checkBootloaderCompat('syslinux', 'uefi', 'ext4').ok, false);
  assert.equal(checkBootloaderCompat('syslinux', 'bios', 'zfs').ok, false);
  assert.equal(checkBootloaderCompat('grub', 'uefi', 'zfs').ok, true);
  assert.equal(checkBootloaderCompat('limine', 'uefi', 'btrfs').ok, true);

  for (const bl of ['grub', 'limine', 'refind', 'systemd-boot', 'efistub', 'syslinux']) {
    const fw = bl === 'syslinux' ? 'bios' : 'uefi';
    const files = generateBootloaderConfigs({ bootloader: bl, hostname: 'box', rootDevice: '/dev/nvme0n1p2', fsType: 'ext4', encrypted: false, firmware: fw, disk: '/dev/nvme0n1' });
    assert.ok(Object.keys(files).length >= 1, `no config generated for ${bl}`);
  }

  // Countdown stops permanently on ANY keypress (regression test for countdown = 0 bug!)
  const sys = makeTestSys();
  sys.installed = true;
  sys.bootloader = 'limine';
  const out = [];
  const fakeTty = { cols: 80, rows: 24, onData: null, write: (s) => out.push(s), writeln: (s = '') => out.push(s + '\n') };
  let resolved = false;
  const bootPromise = runBootloader(fakeTty, sys, { fast: false }).then((e) => { resolved = true; return e; });
  // Press a neutral key to stop countdown
  fakeTty.onData('x');
  await new Promise((r) => setTimeout(r, 1250));
  assert.equal(resolved, false, 'pressing a key must cancel autoboot permanently');
  assert.ok(out.join('').includes('Autoboot paused'));
  // Open console with 'c', run 'set', then 'boot'
  fakeTty.onData('c');
  for (const ch of 'set\r') fakeTty.onData(ch);
  assert.ok(out.join('').includes('bootloader=limine'));
  for (const ch of 'boot\r') fakeTty.onData(ch);
  const chosen = await bootPromise;
  assert.equal(chosen.id, 'default');
});

test('Bug fix 3-5: quiet cmdline, timezone search, and expanded aethxl-install updates real system state', async () => {
  assert.equal(isQuietCmdline('root=/dev/nvme0n1p2 rw quiet'), true);
  assert.equal(isQuietCmdline('root=/dev/nvme0n1p2 rw quiet loglevel=7'), false);
  assert.equal(isQuietCmdline('root=/dev/nvme0n1p2 rw debug'), false);

  assert.ok(searchTimezones('jakarta').includes('Asia/Jakarta'));
  assert.ok(searchTimezones('tokyo').includes('Asia/Tokyo'));

  const sys = makeTestSys();
  const root = sys.users.getUser('root');
  applyInstallConfig(sys, {
    keymap: 'id',
    locale: 'id_ID.UTF-8',
    timezone: 'Asia/Jakarta',
    hostname: 'kestrel-box',
    iface: 'wlan0',
    netMode: 'static',
    ip: '192.168.10.5',
    cidr: '24',
    gateway: '192.168.10.1',
    dns: '1.1.1.1',
    wifiSsid: 'AethxlNet-5G',
    mirror: 'id-cgk-1',
    firmware: 'uefi',
    disk: sys.hardware.disks[0].path,
    partMode: 'auto',
    fsType: 'zfs',
    encryption: 'luks2',
    swapType: 'zram',
    swapMB: '4096',
    useEfi: 'yes',
    bootloader: 'systemd-boot',
    kernelProfile: 'hardened',
    initSystem: 'openrc',
    useFlags: 'unicode ssl zfs',
    makeFlags: '-j8',
    rootPass: 'rootsecret',
    users: [
      { name: 'alice', password: 'pw1', shell: '/bin/aethsh', doas: true },
      { name: 'bob', password: 'pw2', shell: '/bin/bash', doas: false },
    ],
    doasMode: 'nopass',
    defaultShell: '/bin/aethsh',
    defaultEditor: 'nano',
    pkgSet: 'minimal',
    extraPkgs: ['htop', 'eza'],
  });

  assert.equal(sys.hostname, 'kestrel-box');
  assert.equal(sys.bootloader, 'systemd-boot');
  assert.equal(sys.rootFs, 'zfs');
  assert.equal(sys.encrypted, true);
  assert.equal(sys.swapType, 'zram');
  assert.equal(sys.swapMB, 4096);
  assert.equal(sys.vfs.readFile('/etc/hostname', root, '/').trim(), 'kestrel-box');
  assert.equal(sys.vfs.readFile('/etc/timezone', root, '/').trim(), 'Asia/Jakarta');
  assert.match(sys.vfs.readFile('/etc/fstab', root, '/'), /rpool\/ROOT\/aethxl/);
  assert.match(sys.vfs.readFile('/etc/crypttab', root, '/'), /cryptroot/);
  assert.match(sys.vfs.readFile('/etc/doas.conf', root, '/'), /permit nopass :wheel/);
  assert.equal(sys.vfs.exists('/boot/efi/loader/loader.conf', '/'), true);
  assert.equal(sys.vfs.exists('/boot/efi/loader/entries/aethxl.conf', '/'), true);
  assert.ok(sys.users.getUser('alice'));
  assert.ok(sys.users.getUser('bob'));
  assert.equal(sys.users.verifyPassword('root', 'rootsecret'), true);
  assert.ok(sys.openrc.listForRunlevel('boot').includes('zram'));
  assert.ok(sys.openrc.listForRunlevel('sysinit').includes('zfs-import'));
  assert.equal(sys.eth.isInstalled('htop'), true);
  assert.equal(sys.eth.isInstalled('eza'), true);

  const env = new ShellEnv({ sys, tty: null, user: root, cwd: '/root', commands: sys.commands });
  const lsblkOut = await execShell(env, 'lsblk');
  assert.match(lsblkOut.out, /cryptroot/);
  assert.match(lsblkOut.out, /zram0/);
  const dateOut = await execShell(env, 'date');
  assert.match(dateOut.out, /Asia\/Jakarta/);
  const mountOut = await execShell(env, 'mount');
  assert.match(mountOut.out, /rpool\/ROOT\/aethxl on \/ type zfs/);
});

test('Upgrade 1: live ProcessTable tick updates CPU, cores, loadavg, /proc/stat, and top -b', async () => {
  const sys = makeTestSys();
  const root = sys.users.getUser('root');
  const env = new ShellEnv({ sys, tty: null, user: root, cwd: '/root', commands: sys.commands });

  const s0 = sys.procs.getSnapshot(sys);
  const stat0 = sys.vfs.readFile('/proc/stat', root, '/');
  for (let i = 0; i < 4; i++) sys.procs.tick(sys);
  const s1 = sys.procs.getSnapshot(sys);
  const stat1 = sys.vfs.readFile('/proc/stat', root, '/');

  assert.ok(s1.tickCount > s0.tickCount);
  assert.notEqual(stat0, stat1, '/proc/stat jiffies must advance on tick');
  assert.equal(s1.coreLoads.length, sys.hardware.cpu.threads);

  // Compiler worker visibly raises CPU load
  sys.procs.spawn({ cmd: 'cc1 -O2 -c big.c', state: 'R', cpu: 85, memKB: 256000 });
  sys.procs.tick(sys);
  const s2 = sys.procs.getSnapshot(sys);
  assert.ok(s2.cpuPct > 25, `expected compiler spike > 25%, got ${s2.cpuPct}`);

  const topOut = await execShell(env, 'top -b');
  assert.equal(topOut.code, 0);
  assert.match(topOut.out, /%Cpu\(s\):/);
  assert.match(topOut.out, /cc1 -O2 -c big\.c/);
});

test('Upgrade 2: realistic compile work model scales with work, cores, clock, RAM, disk, and --jobs', () => {
  const hw = createHardwareProfile();
  const cowsay = RECIPES.find((r) => r.name === 'cowsay');
  const gcc = RECIPES.find((r) => r.name === 'gcc');
  const llvm = RECIPES.find((r) => r.name === 'llvm');
  const kernel = RECIPES.find((r) => r.name === 'linux-kernel');

  const eCow = estimateCompileTimeSec(cowsay, hw, 4, 'nvme');
  const eGcc4 = estimateCompileTimeSec(gcc, hw, 4, 'nvme');
  const eGcc12 = estimateCompileTimeSec(gcc, hw, 12, 'nvme');
  const eLlvm = estimateCompileTimeSec(llvm, hw, 4, 'nvme');
  const eKern = estimateCompileTimeSec(kernel, hw, 4, 'nvme');

  assert.ok(eCow.totalSec < 10, `tiny tool should take seconds, got ${eCow.totalSec}`);
  assert.ok(eGcc4.totalSec >= 180, `gcc should take many minutes at -j4, got ${eGcc4.totalSec}`);
  assert.ok(eLlvm.totalSec > eGcc4.totalSec, 'llvm should take longer than gcc');
  assert.ok(eKern.totalSec >= 180, `linux-kernel should take many minutes at -j4, got ${eKern.totalSec}`);
  assert.ok(eGcc12.totalSec < eGcc4.totalSec, 'more --jobs must speed up compilation');

  const eSata = estimateCompileTimeSec(gcc, hw, 4, 'sata');
  assert.ok(eSata.totalSec > eGcc4.totalSec, 'SATA disk should be slower than NVMe');

  const lowRamHw = { ...hw, memory: { ...hw.memory, totalMB: 2048 } };
  const eLowRam = estimateCompileTimeSec(gcc, lowRamHw, 8, 'nvme');
  assert.ok(eLowRam.ramFactor > 1.0, 'low RAM should incur swap pressure penalty');

  const slowCpuHw = { ...hw, cpu: { ...hw.cpu, baseMhz: 1800, boostMhz: 2400 } };
  const eSlowCpu = estimateCompileTimeSec(gcc, slowCpuHw, 4, 'nvme');
  assert.ok(eSlowCpu.totalSec > eGcc4.totalSec, 'lower CPU clock should take longer');
});

test('Upgrade 4: fdisk, sfdisk, parted, blkid, wipefs, smartctl, and mkfs share virtual disks', async () => {
  const sys = makeTestSys();
  const root = sys.users.getUser('root');
  const env = new ShellEnv({ sys, tty: null, user: root, cwd: '/root', commands: sys.commands });

  // All 8 commands registered
  for (const c of ['fdisk', 'cfdisk', 'sfdisk', 'parted', 'gparted', 'blkid', 'wipefs', 'smartctl']) {
    assert.ok(sys.commands.resolve(c), `missing disk command ${c}`);
  }

  // Partition /dev/sda via sfdisk piped stdin
  const sf = await execShell(env, 'printf "label: gpt\\nsize=10G, type=ext4\\nsize=54G, type=btrfs\\n" | sfdisk /dev/sda');
  assert.equal(sf.code, 0);
  assert.equal(sys.hardware.disks[1].partitions.length, 2);

  // Format /dev/sda1 as xfs and verify blkid + lsblk + fdisk agree
  const mk = await execShell(env, 'mkfs.xfs -L DATA /dev/sda1');
  assert.equal(mk.code, 0);
  const blk = await execShell(env, 'blkid /dev/sda1');
  assert.match(blk.out, /TYPE="xfs"/);
  assert.match(blk.out, /LABEL="DATA"/);

  const fd = await execShell(env, 'fdisk -l /dev/sda');
  assert.match(fd.out, /sda1/);
  assert.match(fd.out, /xfs/);

  // parted mkpart / rm / print
  const ptAdd = await execShell(env, 'parted -s /dev/nvme0n1 mkpart test ext4 1G 10G');
  assert.equal(ptAdd.code, 0);
  assert.equal(sys.hardware.disks[0].partitions.length, 1);
  const ptRm = await execShell(env, 'parted -s /dev/nvme0n1 rm 1');
  assert.equal(ptRm.code, 0);
  assert.equal(sys.hardware.disks[0].partitions.length, 0);

  // wipefs clears unmounted /dev/sda
  const wf = await execShell(env, 'wipefs -a /dev/sda');
  assert.equal(wf.code, 0);
  assert.equal(sys.hardware.disks[1].partitions.length, 0);

  // smartctl shows real disk model & health
  const sm = await execShell(env, 'smartctl -a /dev/nvme0n1');
  assert.equal(sm.code, 0);
  assert.match(sm.out, /KIOXIA EXCERIA PLUS G3 512G/);
  assert.match(sm.out, /PASSED/);
});

test('VM Manager: presets, clone, real hardware scaling, lscpu/free/lsblk/lspci match, and BIOS/UEFI limits bootloaders', async () => {
  const low = createVMFromPreset('low');
  const mid = createVMFromPreset('mid');
  const high = createVMFromPreset('high');
  assert.equal(low.persistent, false, 'disks must be non-persistent by default');
  assert.equal(low.firmware, 'bios');
  assert.equal(high.firmware, 'uefi');

  const cloned = cloneVM(mid);
  assert.notEqual(cloned.id, mid.id);
  assert.equal(cloned.persistent, false);
  assert.equal(cloned.cpuCores, mid.cpuCores);

  const hwLow = buildHardwareFromVM(low);
  const hwHigh = buildHardwareFromVM(high);
  assert.ok(hwHigh.cpu.cores > hwLow.cpu.cores);
  assert.ok(hwHigh.memory.totalMB > hwLow.memory.totalMB);
  assert.equal(hwLow.disks[0].transport, 'hdd');
  assert.equal(hwHigh.disks[0].transport, 'nvme');

  // Compile speed scales with VM preset (HDD + low clock + low cores + low RAM vs NVMe + high clock + high cores + 16G RAM)
  const gcc = RECIPES.find((r) => r.name === 'gcc');
  const tLow = estimateCompileTimeSec(gcc, hwLow, 4);
  const tHigh = estimateCompileTimeSec(gcc, hwHigh, 4);
  assert.ok(tLow.totalSec > tHigh.totalSec * 2.5, `expected low VM (${tLow.totalSec}s) much slower than high VM (${tHigh.totalSec}s)`);

  // Speed modes
  assert.equal(getSimSpeedDivisor('realistic'), 1);
  assert.equal(getSimSpeedDivisor('fast'), 10);
  assert.equal(getSimSpeedDivisor('instant'), Infinity);

  // BIOS/UEFI bootloader compatibility
  assert.equal(checkBootloaderCompat('syslinux', 'bios', 'ext4').ok, true);
  assert.equal(checkBootloaderCompat('systemd-boot', 'bios', 'ext4').ok, false);
  assert.equal(checkBootloaderCompat('refind', 'bios', 'ext4').ok, false);
  assert.equal(checkBootloaderCompat('syslinux', 'uefi', 'ext4').ok, false);

  // lscpu, free, lsblk, lspci all match the active VM
  const sys = makeTestSys();
  sys.hardware = hwLow;
  sys.vm = low;
  sys.firmware = low.firmware;
  sys.simSpeed = 'instant';
  sys.network = new NetworkState(hwLow);
  const root = sys.users.getUser('root');
  const env = new ShellEnv({ sys, tty: null, user: root, cwd: '/root', commands: sys.commands });

  const cpuOut = await execShell(env, 'lscpu');
  assert.equal(cpuOut.code, 0);
  assert.match(cpuOut.out, /Core\(s\) per socket:\s+2/);
  assert.match(cpuOut.out, /Hypervisor vendor:\s+QEMU TCG/);

  const freeOut = await execShell(env, 'free -m');
  assert.match(freeOut.out, /1024/);

  const blkOut = await execShell(env, 'lsblk');
  assert.match(blkOut.out, /sda/);
  assert.match(blkOut.out, /sr0/);

  const pciOut = await execShell(env, 'lspci');
  assert.match(pciOut.out, /Standard VGA/);
});

test('VM Manager: offline network blocks downloads, low RAM triggers OOM, and non-persistent vs persistent disk cache', async () => {
  // Offline network & low-RAM OOM
  const tinyVm = createVMFromPreset('low', { ramMB: 512, netType: 'none', speedMode: 'instant' });
  const tinyHw = buildHardwareFromVM(tinyVm);
  const sys = makeTestSys();
  sys.hardware = tinyHw;
  sys.vm = tinyVm;
  sys.simSpeed = 'instant';
  sys.swapMB = 0;
  sys.network = new NetworkState(tinyHw);
  assert.equal(sys.network.isOnline(), false);
  assert.equal(getNetworkProfile(tinyVm).maxMBps, 0);

  const gcc = RECIPES.find((r) => r.name === 'gcc');
  const offRes = await compilePackage({ tty: null, sys, recipe: gcc, mirror: { host: 'test', region: 'lab', baseMBps: 50 } });
  assert.equal(offRes.ok, false);
  assert.match(offRes.error, /network unreachable/);

  // Turn network on with 512MB RAM & 0 swap -> OOM kills cc1 on heavy build
  const onlineLowRam = createVMFromPreset('low', { ramMB: 512, netType: 'nat', speedMode: 'instant' });
  sys.hardware = buildHardwareFromVM(onlineLowRam);
  sys.network = new NetworkState(sys.hardware);
  const oomRes = await compilePackage({ tty: null, sys, recipe: gcc, mirror: { host: 'test', region: 'lab', baseMBps: 100 } });
  assert.equal(oomRes.ok, false);
  assert.match(oomRes.error, /OOM/);

  // Non-persistent VM survives session RAM save/load, NOT IndexedDB; persistent VM saves to IndexedDB
  const tmpVm = createVMFromPreset('mid', { id: 'vm_test_tmp', persistent: false });
  const persVm = createVMFromPreset('mid', { id: 'vm_test_pers', persistent: true });
  await saveVMDiskState(tmpVm, { hostname: 'temp-host' });
  assert.equal((await loadVMDiskState(tmpVm)).hostname, 'temp-host');
  assert.equal(await idbGet(vmDiskKey(tmpVm.id)), null, 'non-persistent VM must NOT write disk to IDB');
  resetVMSessionDisk(tmpVm);
  assert.equal(await loadVMDiskState(tmpVm), null);

  await saveVMDiskState(persVm, { hostname: 'pers-host' });
  assert.equal((await idbGet(vmDiskKey(persVm.id))).hostname, 'pers-host');

  // Legacy data key is never touched
  await idbSet('aethxl_sys_state_v1', { hostname: 'legacy-kept' });
  assert.equal((await idbGet('aethxl_sys_state_v1')).hostname, 'legacy-kept');
});

test('VM Manager v2: unit parsing, validation, non-blocking warnings, unique names, and JSON export/import', () => {
  assert.equal(parseByteSize('4 TB').bytes, 4 * TB);
  assert.equal(parseByteSize('500 MB').bytes, 500 * MB);
  assert.equal(parseRamMB('64 MB').ramMB, 64);
  assert.equal(parseRamMB('256 GB').ramMB, 256 * 1024);
  assert.equal(parseCacheKB('128 MB').cacheKB, 128 * 1024);
  assert.equal(parseSpeedMbps('10 Gbps').mbps, 10000);
  assert.equal(parseSpeedMbps('25 MB/s').mbps, 200);

  const vmA = createVMFromPreset('mid', { id: 'vm_a', name: 'build-box' });
  const vmB = createVMFromPreset('low', { id: 'vm_b', name: 'tiny-box' });
  assert.equal(validateVMField(vmB, 'name', 'build-box', [vmA, vmB]).ok, false, 'duplicate VM name must be rejected');
  assert.equal(validateVMField(vmB, 'ramMB', '64 MB', [vmA, vmB]).ok, true, 'tiny RAM must be allowed');
  assert.equal(validateVMField(vmB, 'ramMB', '-5 GB', [vmA, vmB]).ok, false, 'negative RAM must be rejected');
  assert.equal(validateVMField(vmB, 'resolution', 'invalid', [vmA, vmB]).ok, false);

  const weird = createVMFromPreset('low', { ramMB: 64, cpuBaseGhz: 3.5, cpuBoostGhz: 2.0, netLossPct: 40 });
  const warns = collectVMWarnings(weird);
  assert.ok(warns.some((w) => /64 MB/.test(w)), 'should warn on 64 MB RAM');
  assert.ok(warns.some((w) => /Boost clock/.test(w)), 'should warn on boost < base');
  assert.ok(warns.some((w) => /packet loss/.test(w)), 'should warn on high packet loss');

  const json = exportVMToJSON(vmA);
  const imp = importVMFromJSON(json, [vmA], migrateVMConfig);
  assert.equal(imp.ok, true);
  assert.equal(imp.renamed, true, 'duplicate imported name should auto-rename cleanly');
  assert.notEqual(imp.vm.name, vmA.name);
  assert.equal(imp.vm.ramMB, vmA.ramMB);
  assert.equal(importVMFromJSON('{broken json', [vmA], migrateVMConfig).ok, false);
});

test('VM Manager v2: 4 TB virtual disk uses zero extra RAM and tiny disk fails with No space left on device', async () => {
  const bigVm = createVMFromPreset('high', {
    disks: [{ name: 'nvme0n1', type: 'nvme', sizeBytes: 4 * TB, readMBps: 7000, writeMBps: 6000, iops: 1000000 }],
  });
  const bigSys = makeTestSys();
  bigSys.hardware = buildHardwareFromVM(bigVm);
  bigSys.vfs.setDiskQuota(bigSys.hardware.disks[0].sizeBytes);
  const root = bigSys.users.getUser('root');
  const bigEnv = new ShellEnv({ sys: bigSys, tty: null, user: root, cwd: '/root', commands: bigSys.commands });

  const fBig = await execShell(bigEnv, 'fallocate -l 500G /root/big.img');
  assert.equal(fBig.code, 0);
  const dfBig = await execShell(bigEnv, 'df -h');
  assert.match(dfBig.out, /4T/);
  assert.match(dfBig.out, /500G/);
  const blkBig = await execShell(bigEnv, 'lsblk');
  assert.match(blkBig.out, /4T/);

  // Tiny 40 MB disk: attempting to allocate 50 MB fails cleanly with ENOSPC
  const tinyVm = createVMFromPreset('low', {
    disks: [{ name: 'sda', type: 'hdd', sizeBytes: 40 * MB, readMBps: 40, writeMBps: 30, iops: 80 }],
  });
  const tinySys = makeTestSys();
  tinySys.hardware = buildHardwareFromVM(tinyVm);
  tinySys.vfs.setDiskQuota(tinySys.hardware.disks[0].sizeBytes);
  const tinyEnv = new ShellEnv({ sys: tinySys, tty: null, user: tinySys.users.getUser('root'), cwd: '/root', commands: tinySys.commands });
  const failRes = await execShell(tinyEnv, 'dd if=/dev/zero of=/root/fill.bin bs=1M count=50');
  assert.equal(failRes.code, 1);
  assert.match(failRes.err, /No space left on device/);
});

test('VM Manager v2: extreme comparison 1C/256MB/HDD vs 64C/256GB/NVMe + nproc/lscpu/free/lspci/ping', async () => {
  const slowVm = createVMFromPreset('low', {
    name: 'slow-1c',
    cpuModel: 'Ancient Single Core',
    cpuSockets: 1,
    cpuCoresPerSocket: 1,
    cpuThreadsPerCore: 1,
    cpuBaseGhz: 1.0,
    cpuBoostGhz: 1.2,
    cpuCacheKB: 512,
    ramMB: 256,
    ramSpeedMTs: 1333,
    disks: [{ name: 'hda', type: 'hdd', sizeBytes: 10 * GB, readMBps: 45, writeMBps: 35, iops: 70 }],
    netDownMbps: 2,
    netUpMbps: 0.5,
    netLatencyMs: 250,
    netLossPct: 100,
    gpuName: 'Basic SVGA II',
    gpuVramMB: 16,
  });

  const beastVm = createVMFromPreset('high', {
    name: 'beast-64c',
    cpuModel: 'AMD EPYC 9554 64-Core Processor',
    cpuSockets: 2,
    cpuCoresPerSocket: 32,
    cpuThreadsPerCore: 2,
    cpuBaseGhz: 3.1,
    cpuBoostGhz: 3.75,
    cpuCacheKB: 256 * 1024,
    ramMB: 256 * 1024,
    ramSpeedMTs: 4800,
    disks: [{ name: 'nvme0n1', type: 'nvme', sizeBytes: 4 * TB, readMBps: 7200, writeMBps: 6500, iops: 1200000 }],
    netDownMbps: 10000,
    netUpMbps: 10000,
    netLatencyMs: 1,
    netLossPct: 0,
    gpuName: 'NVIDIA RTX 6000 Ada',
    gpuVramMB: 48 * 1024,
  });

  const estSlow = estimateKernelCompileForVM(slowVm);
  const estBeast = estimateKernelCompileForVM(beastVm);
  assert.ok(estSlow.totalSec > estBeast.totalSec * 20, `expected dramatic gap: slow=${estSlow.totalSec}s vs beast=${estBeast.totalSec}s`);

  // Verify Amdahl's law diminishing returns (64C is much faster than 4C, but NOT 16x faster)
  const vm4 = createVMFromPreset('high', { cpuSockets: 1, cpuCoresPerSocket: 4, cpuThreadsPerCore: 1, ramMB: 256 * 1024, cpuBaseGhz: 3.1, cpuBoostGhz: 3.75 });
  const vm64 = createVMFromPreset('high', { cpuSockets: 1, cpuCoresPerSocket: 64, cpuThreadsPerCore: 1, ramMB: 256 * 1024, cpuBaseGhz: 3.1, cpuBoostGhz: 3.75 });
  const ratio = estimateKernelCompileForVM(vm4).totalSec / estimateKernelCompileForVM(vm64).totalSec;
  assert.ok(ratio > 2 && ratio < 12, `expected diminishing returns ratio between 2x and 12x, got ${ratio.toFixed(2)}x`);

  // Guest commands on beast VM
  const bSys = makeTestSys();
  bSys.hardware = buildHardwareFromVM(beastVm);
  bSys.vm = beastVm;
  bSys.simSpeed = 'instant';
  bSys.network = new NetworkState(bSys.hardware);
  bSys.vfs.setDiskQuota(bSys.hardware.disks[0].sizeBytes);
  const bEnv = new ShellEnv({ sys: bSys, tty: null, user: bSys.users.getUser('root'), cwd: '/root', commands: bSys.commands });

  assert.equal((await execShell(bEnv, 'nproc')).out.trim(), '128');
  const bCpu = (await execShell(bEnv, 'lscpu')).out;
  assert.match(bCpu, /Socket\(s\):\s+2/);
  assert.match(bCpu, /Core\(s\) per socket:\s+32/);
  assert.match(bCpu, /Thread\(s\) per core:\s+2/);
  assert.match(bCpu, /CPU\(s\):\s+128/);
  assert.match(bCpu, /256 MiB/);
  const bFree = (await execShell(bEnv, 'free -h')).out;
  assert.match(bFree, /256Gi/);
  const bPci = (await execShell(bEnv, 'lspci')).out;
  assert.match(bPci, /NVIDIA RTX 6000 Ada/);
  assert.match(bPci, /VRAM 48G/);

  // Packet loss 100% on slow VM drops all pings
  const sSys = makeTestSys();
  sSys.hardware = buildHardwareFromVM(slowVm);
  sSys.vm = slowVm;
  sSys.simSpeed = 'instant';
  sSys.network = new NetworkState(sSys.hardware);
  const sEnv = new ShellEnv({ sys: sSys, tty: null, user: sSys.users.getUser('root'), cwd: '/root', commands: sSys.commands });
  assert.equal((await execShell(sEnv, 'nproc')).out.trim(), '1');
  const pingOut = await execShell(sEnv, 'ping -c 3 aethxl.org');
  assert.match(pingOut.out, /100% packet loss/);
});

test('Bootloader centering: all 6 bootloaders center horizontally & vertically across terminal sizes', () => {
  const sys = makeTestSys();
  sys.installed = true;
  sys.hostname = 'center-test';
  const entries = buildBootEntries(sys);
  const sizes = [[80, 24], [120, 35], [160, 45]];
  for (const bl of BOOTLOADER_LIST) {
    for (const [cols, rows] of sizes) {
      const lines = buildBootloaderLines(bl.id, entries, 0, cols, { countdown: 5, countdownStopped: false });
      const pos = computeCenterPlacement(lines, cols, rows);
      const expectedCol = Math.max(1, Math.floor((cols - pos.blockWidth) / 2) + 1);
      const expectedRow = Math.max(1, Math.floor((rows - pos.blockHeight) / 2) + 1);
      assert.equal(pos.startCol, expectedCol, `${bl.id} horizontal center at ${cols}x${rows}`);
      assert.equal(pos.startRow, expectedRow, `${bl.id} vertical center at ${cols}x${rows}`);
      assert.ok(pos.startRow + pos.blockHeight - 1 <= rows, `${bl.id} fits vertically at ${cols}x${rows}`);
      assert.ok(pos.startCol + pos.blockWidth - 1 <= cols, `${bl.id} fits horizontally at ${cols}x${rows}`);
    }
  }
});

test('Installer timing model: weak vs strong VM differs on every step, small files slower than big files, cache burst/cliff, speed scaling', () => {
  const weakVm = createVMFromPreset('low', {
    name: 'weak-box',
    cpuSockets: 1,
    cpuCoresPerSocket: 1,
    cpuThreadsPerCore: 1,
    cpuBaseGhz: 1.0,
    cpuBoostGhz: 1.2,
    cpuCacheKB: 2048,
    ramMB: 256,
    disks: [{ name: 'sda', type: 'hdd', sizeBytes: 40 * GB, readMBps: 50, writeMBps: 35, iops: 80 }],
    netDownMbps: 10,
    netUpMbps: 2,
    netLatencyMs: 120,
    netLossPct: 5,
    speedMode: 'realistic',
  });
  const strongVm = createVMFromPreset('high', {
    name: 'strong-box',
    cpuSockets: 2,
    cpuCoresPerSocket: 32,
    cpuThreadsPerCore: 2,
    cpuBaseGhz: 3.1,
    cpuBoostGhz: 3.75,
    cpuCacheKB: 262144,
    ramMB: 262144,
    disks: [{ name: 'nvme0n1', type: 'nvme', sizeBytes: 512 * GB, readMBps: 7000, writeMBps: 6000, iops: 1200000 }],
    netDownMbps: 10000,
    netUpMbps: 10000,
    netLatencyMs: 2,
    netLossPct: 0,
    speedMode: 'realistic',
  });

  const makeSysFor = (vm) => {
    const s = makeTestSys();
    s.vm = vm;
    s.hardware = buildHardwareFromVM(vm);
    s.simSpeed = vm.speedMode;
    s.network = new NetworkState(s.hardware);
    return s;
  };
  const weakSys = makeSysFor(weakVm);
  const strongSys = makeSysFor(strongVm);
  const baseCfg = {
    firmware: 'uefi',
    fsType: 'ext4',
    encryption: 'none',
    swapType: 'swap',
    swapMB: '1024',
    mirror: 'sg',
    bootloader: 'limine',
    kernelProfile: 'generic',
    makeFlags: '-j128',
  };
  const weakCfg = { ...baseCfg, disk: weakSys.hardware.disks[0].path };
  const strongCfg = { ...baseCfg, disk: strongSys.hardware.disks[0].path };
  const pkgList = PKG_SETS.standard.pkgs;

  const weakPlan = buildInstallerPlan(weakSys, weakCfg, {
    parts: buildAutoPartitions(weakSys.hardware.disks[0], weakCfg).parts,
    pkgList,
    seed: 12345,
  });
  const strongPlan = buildInstallerPlan(strongSys, strongCfg, {
    parts: buildAutoPartitions(strongSys.hardware.disks[0], strongCfg).parts,
    pkgList,
    seed: 12345,
  });

  assert.equal(weakPlan.steps.length, 6);
  for (let i = 0; i < 6; i++) {
    const w = weakPlan.steps[i];
    const s = strongPlan.steps[i];
    assert.ok(w.totalSimSec > s.totalSimSec, `Step "${w.title}" must be slower on weak VM (${w.totalSimSec}s) than strong VM (${s.totalSimSec}s)`);
  }

  // Many small files must be slower (lower MB/s) than large files on unpack
  const wUnpack = weakPlan.steps.find((st) => st.id === 'checksum_unpack');
  const libBig = wUnpack.chunks.find((c) => c.label.includes('./lib/'));
  const shareTiny = wUnpack.chunks.find((c) => c.label.includes('./usr/share/'));
  assert.ok(shareTiny.speedMBps < libBig.speedMBps, `small files (${shareTiny.speedMBps.toFixed(2)} MB/s) must be slower than big libs (${libBig.speedMBps.toFixed(2)} MB/s)`);

  // Disk write-cache burst -> slowdown
  assert.ok(diskCacheMultiplier(0.1, 'ssd', 'writeback') > diskCacheMultiplier(0.8, 'ssd', 'writeback'));

  // Low RAM triggers swap event on weak VM compiling
  const wCompile = weakPlan.steps.find((st) => st.id === 'compiling');
  assert.ok(wCompile.chunks.some((c) => c.swapping), 'weak 256MB VM should swap during compiling');

  // High packet loss causes TCP retries on weak VM downloading
  const wDl = weakPlan.steps.find((st) => st.id === 'downloading');
  assert.ok(wDl.chunks.some((c) => (c.retries || 0) > 0), '5% packet loss should trigger TCP retries');

  // Speed mode scales wall time while preserving exact simulated total & variation
  const fastSys = makeSysFor({ ...weakVm, speedMode: 'fast' });
  const instSys = makeSysFor({ ...weakVm, speedMode: 'instant' });
  const fastPlan = buildInstallerPlan(fastSys, weakCfg, { parts: buildAutoPartitions(fastSys.hardware.disks[0], weakCfg).parts, pkgList, seed: 12345 });
  const instPlan = buildInstallerPlan(instSys, weakCfg, { parts: buildAutoPartitions(instSys.hardware.disks[0], weakCfg).parts, pkgList, seed: 12345 });
  assert.equal(fastPlan.totalSimSec, weakPlan.totalSimSec);
  assert.equal(instPlan.totalSimSec, weakPlan.totalSimSec);
  assert.ok(chunkWallMs(10, 'realistic', 20) > chunkWallMs(10, 'fast', 20));
  assert.equal(chunkWallMs(10, 'instant', 20), 0);

  // Progress bar & timing table formatting sanity
  const bar = formatProgressBar({ done: 50, total: 100, speedMBps: 42.5, elapsedSec: 12, etaSec: 15, label: 'test' });
  assert.match(bar, /50%/);
  assert.match(bar, /42\.5 MB\/s/);
  assert.match(bar, /ETA/);
  assert.ok(formatTimingTable(weakPlan).length >= 9);
});






