// Aethxl Linux — Main Entry Point (Vanilla JS ES Modules, xterm.js + FitAddon only)
// On page load, opens the keyboard-driven TUI VM Manager (VM configs always saved in IndexedDB;
// VM disks are non-persistent by default in RAM across reboot/poweroff/reset, optional IndexedDB persistence per VM).

import '@xterm/xterm/css/xterm.css';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';

import { VFS, createBaseFilesystem, normalizePath } from './core/vfs.js';
import { createHardwareProfile } from './core/hardware.js';
import { KernelState } from './core/kernel.js';
import { NetworkState } from './core/network.js';
import { ProcessTable } from './core/proc.js';
import { OpenRC } from './core/openrc.js';
import { UserManager } from './core/users.js';
import { KeybindManager } from './core/keybinds.js';
import { TTYManager } from './core/tty.js';
import { green, cyan, bold, blue } from './core/ansi.js';

import { CommandRegistry } from './shell/commands/index.js';
import { ShellEnv } from './shell/evaluator.js';
import { Readline } from './shell/readline.js';

import { runBiosPost } from './boot/bios.js';
import { runBootloader } from './boot/bootloader.js';
import { runKernelBoot, runOpenRCBoot, runShutdown, renderKernelPanic } from './boot/init.js';
import { runLoginPrompt } from './boot/login.js';
import { runInstaller } from './install/installer.js';

import { seedRecipesToVFS } from './eth/recipes.js';
import { EthManager } from './eth/eth.js';
import { registerAllApps } from './apps/registry.js';

import {
  loadVMRegistry,
  runVMManager,
  loadVMDiskState,
  saveVMDiskState,
} from './vm/manager.js';

async function initTerminal() {
  const container = document.getElementById('terminal');
  const term = new Terminal({
    cursorBlink: true,
    cursorStyle: 'block',
    fontFamily: '"JetBrains Mono", "Fira Code", "Cascadia Mono", "Liberation Mono", "DejaVu Sans Mono", "Courier New", monospace',
    fontSize: 14,
    lineHeight: 1.15,
    scrollback: 2000,
    convertEol: false,
    theme: {
      background: '#0c0c0c',
      foreground: '#cccccc',
      cursor: '#d8d8d8',
      cursorAccent: '#0c0c0c',
      selectionBackground: '#3a3d41',
      black: '#0c0c0c',
      red: '#c50f1f',
      green: '#13a10e',
      yellow: '#c19c00',
      blue: '#4a86e8',
      magenta: '#881798',
      cyan: '#3a96dd',
      white: '#cccccc',
      brightBlack: '#767676',
      brightRed: '#e74856',
      brightGreen: '#16c60c',
      brightYellow: '#f9f1a5',
      brightBlue: '#3b78ff',
      brightMagenta: '#b4009e',
      brightCyan: '#61d6d6',
      brightWhite: '#f2f2f2',
    },
  });

  const fitAddon = new FitAddon();
  term.loadAddon(fitAddon);
  term.open(container);
  fitAddon.fit();

  window.addEventListener('resize', () => {
    fitAddon.fit();
    if (ttys?.active?.onRefresh) ttys.active.onRefresh();
  });

  term.attachCustomKeyEventHandler((ev) => {
    if (ev.type !== 'keydown') return true;
    if (ev.altKey && ['F1', 'F2', 'F3', 'F4'].includes(ev.key)) {
      ev.preventDefault();
      const idx = Number(ev.key.slice(1));
      ttys.switchTo(idx);
      return false;
    }
    return true;
  });

  const ttys = new TTYManager(term);
  term.onData((data) => ttys.dispatchInput(data));
  term.focus();

  return { term, fitAddon, ttys };
}

function createSystem(ttys, vm) {
  const hardware = createHardwareProfile(vm);
  const vfs = new VFS();
  const kernel = new KernelState(hardware);
  const network = new NetworkState(hardware);
  const procs = new ProcessTable();
  const keybinds = new KeybindManager();
  const firmware = vm?.firmware || 'uefi';

  const sys = {
    vm,
    simSpeed: vm?.speedMode || 'realistic',
    hostname: 'aethxl',
    keymap: 'us',
    locale: 'en_US.UTF-8',
    timezone: 'UTC',
    installed: false,
    bootloader: firmware === 'bios' ? 'grub' : 'limine',
    firmware,
    rootDevice: hardware.disks[0] ? `${hardware.disks[0].path}${hardware.disks[0].transport === 'nvme' ? 'p2' : '2'}` : '/dev/nvme0n1p2',
    rootFs: 'ext4',
    encrypted: false,
    cryptName: 'cryptroot',
    swapType: 'swap',
    swapMB: 0,
    defaultEditor: 'vim',
    defaultShell: '/bin/aethsh',
    bootTime: Date.now(),
    stopped: false,
    hardware,
    vfs,
    kernel,
    network,
    procs,
    keybinds,
    ttys,
    users: null,
    openrc: null,
    eth: null,
    commands: null,
    saveTimer: null,
    save: null,
    promptLine: null,
    reboot: null,
    poweroff: null,
    openVMManager: null,
    triggerPanic: null,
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
  sys.commands.registerSystem('aethxl-install', (args, ctx) => runInstaller(ctx.tty, sys));

  sys.promptLine = async (tty, prompt, mask = false) => {
    const prev = tty.onData;
    const rl = new Readline(tty, { prompt, maskInput: mask });
    tty.onData = (d) => rl.handleInput(d);
    try {
      return await rl.readLine(prompt, mask);
    } finally {
      tty.onData = prev;
    }
  };

  const persistNow = async () => {
    if (!vm) return;
    const snapshot = {
      hostname: sys.hostname,
      keymap: sys.keymap,
      locale: sys.locale,
      timezone: sys.timezone,
      installed: sys.installed,
      bootloader: sys.bootloader,
      firmware: sys.firmware,
      rootDevice: sys.rootDevice,
      rootFs: sys.rootFs,
      encrypted: sys.encrypted,
      cryptName: sys.cryptName,
      swapType: sys.swapType,
      swapMB: sys.swapMB,
      defaultEditor: sys.defaultEditor,
      defaultShell: sys.defaultShell,
      kernelProfile: sys.kernel.profile,
      kernelConfig: sys.kernel.config,
      vfs: sys.vfs.serialize(),
      mounts: sys.vfs.mounts,
      openrc: sys.openrc.serialize(),
      eth: sys.eth.serialize(),
      disks: sys.hardware.disks.map((d) => ({ name: d.name, partitions: d.partitions })),
      netInterfaces: sys.network.interfaces,
    };
    await saveVMDiskState(vm, snapshot);
  };

  sys.save = persistNow;
  vfs.onChange = () => {
    clearTimeout(sys.saveTimer);
    sys.saveTimer = setTimeout(() => { persistNow(); }, 250);
  };

  return sys;
}

async function restoreSystem(sys, vm) {
  const saved = await loadVMDiskState(vm);
  if (!saved) return false;
  if (saved.hostname) sys.hostname = saved.hostname;
  if (saved.keymap) sys.keymap = saved.keymap;
  if (saved.locale) sys.locale = saved.locale;
  if (saved.timezone) sys.timezone = saved.timezone;
  if (saved.installed !== undefined) sys.installed = saved.installed;
  if (saved.bootloader) sys.bootloader = saved.bootloader;
  // Firmware always comes from the current VM config so BIOS/UEFI changes take effect immediately
  sys.firmware = vm?.firmware || saved.firmware || 'uefi';
  if (saved.rootDevice) sys.rootDevice = saved.rootDevice;
  if (saved.rootFs) sys.rootFs = saved.rootFs;
  if (saved.encrypted !== undefined) sys.encrypted = saved.encrypted;
  if (saved.cryptName) sys.cryptName = saved.cryptName;
  if (saved.swapType) sys.swapType = saved.swapType;
  if (saved.swapMB !== undefined) sys.swapMB = saved.swapMB;
  if (saved.defaultEditor) sys.defaultEditor = saved.defaultEditor;
  if (saved.defaultShell) sys.defaultShell = saved.defaultShell;
  if (saved.kernelProfile) sys.kernel.setProfile(saved.kernelProfile);
  if (saved.kernelConfig) sys.kernel.config = { ...sys.kernel.config, ...saved.kernelConfig };
  if (saved.vfs) sys.vfs.deserialize(saved.vfs);
  if (Array.isArray(saved.mounts) && saved.mounts.length > 0) sys.vfs.mounts = saved.mounts;
  if (saved.openrc) sys.openrc.deserialize(saved.openrc);
  if (saved.eth) sys.eth.deserialize(saved.eth);
  if (Array.isArray(saved.disks)) {
    for (const sd of saved.disks) {
      const target = sys.hardware.disks.find((d) => d.name === sd.name);
      if (target && Array.isArray(sd.partitions)) target.partitions = sd.partitions;
    }
  }
  if (saved.netInterfaces) {
    // Only merge interfaces present in current VM NICs
    for (const [k, v] of Object.entries(saved.netInterfaces)) {
      if (sys.network.interfaces[k] && k !== 'lo') {
        Object.assign(sys.network.interfaces[k], v);
      }
    }
  }
  seedRecipesToVFS(sys.vfs);
  const rootDisk = sys.hardware?.disks?.[0];
  if (rootDisk?.sizeBytes) {
    sys.vfs.setDiskQuota(rootDisk.sizeBytes);
    const rootMount = sys.vfs.mounts.find((m) => m.target === '/');
    if (rootMount) {
      rootMount.totalKB = Math.round(rootDisk.sizeBytes / 1024);
      rootMount.fs = rootDisk.path;
    }
  }
  if (sys.users.migrateSudoersToDoas() && sys.save) {
    await sys.save();
  }
  return true;
}

function makeCompleter(sys, env) {
  return (line, cursor) => {
    const before = line.slice(0, cursor);
    const parts = before.split(/\s+/);
    const isCmd = parts.length <= 1;
    const partial = parts[parts.length - 1] || '';

    let candidates = [];
    if (isCmd) {
      candidates = sys.commands.listAvailable().filter((c) => c.startsWith(partial));
    } else {
      const slash = partial.lastIndexOf('/');
      const dir = slash >= 0 ? (partial.slice(0, slash) || '/') : env.cwd;
      const prefix = slash >= 0 ? partial.slice(slash + 1) : partial;
      try {
        const list = sys.vfs.readdir(dir, env.user, env.cwd);
        candidates = list
          .filter((n) => n.startsWith(prefix))
          .map((n) => {
            const full = dir === '/' ? `/${n}` : `${normalizePath(dir, env.cwd)}/${n}`;
            const suffix = sys.vfs.isDir(full, '/') ? '/' : '';
            return (slash >= 0 ? partial.slice(0, slash + 1) : '') + n + suffix;
          });
      } catch {
        candidates = [];
      }
    }

    if (candidates.length === 1) {
      const rest = line.slice(cursor);
      const start = cursor - partial.length;
      const newLine = line.slice(0, start) + candidates[0] + (candidates[0].endsWith('/') ? '' : ' ') + rest;
      return { completions: candidates, newLine, newCursor: start + candidates[0].length + (candidates[0].endsWith('/') ? 0 : 1) };
    }
    return { completions: candidates, newLine: line, newCursor: cursor };
  };
}

function formatPrompt(sys, env) {
  const user = env.user?.name || 'root';
  const host = sys.hostname || 'aethxl';
  const home = env.vars.HOME || '/root';
  const cwd = env.cwd.startsWith(home) ? '~' + env.cwd.slice(home.length) : env.cwd;
  const sigil = env.user?.uid === 0 ? '#' : '$';
  const userHost = env.user?.uid === 0 ? bold(green(`${user}@${host}`)) : green(`${user}@${host}`);
  return `${userHost}:${blue(cwd)}${sigil} `;
}

async function runTTYShellLoop(tty, sys, { autoRoot = false } = {}) {
  while (!sys.stopped) {
    tty.mode = 'login';
    const user = await runLoginPrompt(tty, sys, { autoRoot });
    if (sys.stopped) return;
    autoRoot = false;
    tty.user = user;
    tty.cwd = user.home || '/root';
    tty.mode = 'shell';

    sys.keybinds.loadFromFile(sys.vfs, tty.cwd, user);
    const history = [];
    const env = new ShellEnv({ sys, tty, user, cwd: tty.cwd, commands: sys.commands, history });
    try {
      if (sys.vfs.exists('/etc/profile', '/')) {
        await env.execute(sys.vfs.readFile('/etc/profile', user, '/'), { stdin: '', stdout: () => {}, stderr: () => {}, interactive: false });
      }
    } catch {}

    let exited = false;
    tty._onExit = () => { exited = true; };

    const rl = new Readline(tty, {
      history,
      keybinds: sys.keybinds,
      completer: makeCompleter(sys, env),
    });

    while (!exited && !sys.kernel.panicked && !sys.stopped) {
      tty.onData = (d) => rl.handleInput(d);
      const res = await rl.readLine(formatPrompt(sys, env), false);
      if (sys.stopped) return;
      if (res.signal === 'EOF') break;
      if (res.signal === 'SIGINT') continue;
      const line = (res.line || '').trim();
      if (!line) continue;

      env.aborted = false;
      tty.onData = (d) => { if (d === '\x03') env.aborted = true; };
      await env.execute(line, {
        stdin: '',
        stdout: (s) => tty.write(String(s).replace(/\r?\n/g, '\r\n')),
        stderr: (s) => tty.write(String(s).replace(/\r?\n/g, '\r\n')),
        interactive: true,
      });
    }

    if (sys.stopped) return;
    tty.writeln('logout');
    tty.user = null;
  }
}

async function runVM(ttys, vm, { fast = false } = {}) {
  const sys = createSystem(ttys, vm);
  await restoreSystem(sys, vm);
  window.__AETHXL__ = sys;

  let resolveExit = null;
  const exitPromise = new Promise((resolve) => { resolveExit = resolve; });

  const stopVM = async () => {
    if (sys.stopped) return;
    sys.stopped = true;
    clearTimeout(sys.saveTimer);
    sys.procs.stopTicker();
    await sys.save();
    resolveExit('manager');
  };

  let rebooting = false;
  sys.reboot = async () => {
    if (rebooting || sys.stopped) return;
    rebooting = true;
    await runShutdown(ttys.active, sys, 'reboot');
    rebooting = false;
    if (!sys.stopped) await bootSequence(sys, ttys, { fast: false, onUnbootable: stopVM });
  };
  sys.poweroff = async () => {
    if (rebooting || sys.stopped) return;
    rebooting = true;
    const next = await runShutdown(ttys.active, sys, 'poweroff');
    rebooting = false;
    if (next === 'manager') {
      await stopVM();
    } else if (!sys.stopped) {
      await bootSequence(sys, ttys, { fast: false, onUnbootable: stopVM });
    }
  };
  sys.openVMManager = stopVM;
  sys.triggerPanic = (reason) => {
    renderKernelPanic(ttys.active, sys, reason);
  };

  document.body.dataset.state = 'booting';
  bootSequence(sys, ttys, { fast, onUnbootable: stopVM });
  await exitPromise;
}

async function bootSequence(sys, ttys, { fast = false, onUnbootable = null } = {}) {
  const tty1 = ttys.get(1);
  ttys.switchTo(1);
  sys.procs.seedSystemProcs();
  if (sys.procs.startTicker) sys.procs.startTicker(sys, 1000);

  const post = await runBiosPost(tty1, sys, { fast });
  if (post && post.bootable === false) {
    if (onUnbootable) await onUnbootable();
    return;
  }
  const entry = await runBootloader(tty1, sys, { fast });
  await runKernelBoot(tty1, sys, entry, { fast });
  await runOpenRCBoot(tty1, sys, entry, { fast });

  document.body.dataset.state = 'running';

  for (let i = 2; i <= 4; i++) {
    const t = ttys.get(i);
    t.clear();
    runTTYShellLoop(t, sys, { autoRoot: false });
  }

  await runTTYShellLoop(tty1, sys, { autoRoot: fast || entry.mode === 'recovery' });
}

async function main() {
  document.body.dataset.state = 'vm-manager';
  const { ttys } = await initTerminal();
  const params = new URLSearchParams(window.location.search);
  const autoStart = params.get('autostart') === '1';

  const tty1 = ttys.get(1);
  let firstPass = true;
  while (true) {
    ttys.switchTo(1);
    const reg = await loadVMRegistry();
    window.__AETHXL__ = { mode: 'vm-manager', registry: reg };

    let chosenVM = null;
    if (autoStart && firstPass) {
      firstPass = false;
      chosenVM = reg.vms.find((v) => v.id === reg.selectedId) || reg.vms[0];
    } else {
      firstPass = false;
      document.body.dataset.state = 'vm-manager';
      chosenVM = await runVMManager(tty1, reg);
    }
    if (!chosenVM) continue;
    await runVM(ttys, chosenVM, { fast: autoStart && chosenVM === reg.vms[0] });
  }
}

main().catch((err) => {
  console.error('Aethxl VM error:', err);
});
