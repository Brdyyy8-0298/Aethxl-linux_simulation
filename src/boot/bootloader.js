// Bootloader menus for GRUB, Limine, rEFInd, systemd-boot, EFISTUB, and SYSLINUX
// Every screen is centered horizontally and vertically and re-centers dynamically on resize.
// Keeps each bootloader's distinct visual style, key controls, edit mode, and console.

import {
  clearScreen, hideCursor, showCursor, moveTo, inverse, bold, gray, cyan,
  yellow, red, white, visibleLength, padRightAnsi, truncateAnsi, SGR,
} from '../core/ansi.js';
import { BOOTLOADERS, buildRootKernelArg } from './bootloaders.js';

export function buildBootEntries(sys) {
  const installed = Boolean(sys.installed);
  if (!installed) {
    return [
      {
        id: 'live',
        label: 'Aethxl Linux 2.4.0 Live ISO (Linux 6.18-LTS)',
        cmdline: 'BOOT_IMAGE=/boot/vmlinuz-6.18-lts root=live:LABEL=AETHXL_240 rw quiet',
        mode: 'live',
      },
      {
        id: 'verbose',
        label: 'Aethxl Linux 2.4.0 Live ISO (verbose)',
        cmdline: 'BOOT_IMAGE=/boot/vmlinuz-6.18-lts root=live:LABEL=AETHXL_240 rw loglevel=7',
        mode: 'verbose',
      },
      {
        id: 'recovery',
        label: 'Aethxl Linux 6.18-LTS (recovery shell)',
        cmdline: 'BOOT_IMAGE=/boot/vmlinuz-6.18-lts root=tmpfs rw single init=/bin/sh',
        mode: 'recovery',
      },
    ];
  }
  const rootArg = buildRootKernelArg({
    rootDevice: sys.rootDevice || '/dev/nvme0n1p2',
    fsType: sys.rootFs || 'ext4',
    encrypted: Boolean(sys.encrypted),
    cryptName: sys.cryptName || 'cryptroot',
  });
  return [
    {
      id: 'default',
      label: `Aethxl Linux 6.18-LTS (${sys.hostname})`,
      cmdline: `BOOT_IMAGE=/boot/vmlinuz-6.18-lts ${rootArg} rw quiet`,
      mode: 'normal',
    },
    {
      id: 'verbose',
      label: 'Aethxl Linux 6.18-LTS (verbose boot log)',
      cmdline: `BOOT_IMAGE=/boot/vmlinuz-6.18-lts ${rootArg} rw loglevel=7`,
      mode: 'verbose',
    },
    {
      id: 'recovery',
      label: 'Aethxl Linux 6.18-LTS (recovery / single-user)',
      cmdline: `BOOT_IMAGE=/boot/vmlinuz-6.18-lts ${rootArg} rw single init=/bin/sh`,
      mode: 'recovery',
    },
    {
      id: 'live',
      label: 'Aethxl Linux 2.4.0 Live ISO (USB)',
      cmdline: 'BOOT_IMAGE=/boot/vmlinuz-6.18-lts root=live:LABEL=AETHXL_240 rw rd.live.image',
      mode: 'live',
    },
  ];
}

function centerTextInside(str, width) {
  const len = visibleLength(str);
  if (len >= width) return truncateAnsi(str, width);
  const left = Math.floor((width - len) / 2);
  return ' '.repeat(left) + str + ' '.repeat(Math.max(0, width - len - left));
}

export function buildBootloaderLines(blId, entries, selected, cols, { countdown = 5, countdownStopped = false } = {}) {
  const blMeta = BOOTLOADERS[blId] || BOOTLOADERS.limine;
  const maxContentW = Math.max(40, Math.min(76, (cols || 80) - 4));
  const selEntry = entries[selected] || entries[0];
  const statusText = countdownStopped
    ? gray('Autoboot paused. Press Enter to boot.')
    : gray(`Booting highlighted entry in ${countdown}s... (press any key to pause)`);
  const cmdMaxW = Math.max(40, Math.min((cols || 80) - 4, 88));
  const cmdlineLine = `${gray('cmdline:')} ${truncateAnsi(selEntry.cmdline, Math.max(24, cmdMaxW - 9))}`;
  const lines = [];

  if (blId === 'grub') {
    const innerW = Math.max(36, maxContentW - 2);
    const fullW = innerW + 2;
    const hLine = '─'.repeat(innerW);
    lines.push(`${SGR.bgBlue}${SGR.brightWhite}${centerTextInside('GNU GRUB  version 2.12', fullW)}${SGR.reset}`);
    lines.push('');
    lines.push(`┌${hLine}┐`);
    entries.forEach((e, idx) => {
      const prefix = idx === selected ? ' *' : '  ';
      const row = truncateAnsi(`${prefix}${e.label}`, innerW);
      const padded = padRightAnsi(row, innerW);
      lines.push(`│${idx === selected ? inverse(padded) : padded}│`);
    });
    for (let i = entries.length; i < 6; i++) lines.push(`│${' '.repeat(innerW)}│`);
    lines.push(`└${hLine}┘`);
    lines.push('');
    lines.push(`${gray('config:')} ${blMeta.configPath}`);
    lines.push(gray('Use ↑/↓ keys to select, Enter boots, "e" edits, "c" opens GRUB console.'));
  } else if (blId === 'limine') {
    const innerW = Math.max(36, maxContentW - 2);
    const titleText = 'Limine 8.6 — Aethxl Linux Boot Manager';
    lines.push(bold(cyan(`╔${'═'.repeat(innerW)}╗`)));
    lines.push(bold(cyan('║')) + bold(white(centerTextInside(titleText, innerW))) + bold(cyan('║')));
    lines.push(bold(cyan(`╚${'═'.repeat(innerW)}╝`)));
    lines.push('');
    entries.forEach((e, idx) => {
      const inner = padRightAnsi(truncateAnsi(e.label, innerW - 4), innerW - 4);
      if (idx === selected) {
        lines.push(`${SGR.bgCyan}${SGR.black}  ▸ ${inner}  ${SGR.reset}`);
      } else {
        lines.push(`    ${inner}  `);
      }
    });
    lines.push('');
    lines.push(`${gray('config:')} ${blMeta.configPath}`);
    lines.push(gray('↑/↓ select   Enter boot   e edit cmdline   c console'));
  } else if (blId === 'refind') {
    const count = entries.length;
    const gap = 2;
    const boxW = Math.max(8, Math.min(14, Math.floor((maxContentW - gap * (count - 1)) / count) - 2));
    const cardsTotalW = count * (boxW + 2) + gap * (count - 1);
    const blockW = Math.max(cardsTotalW, Math.min(maxContentW, 72));
    lines.push(centerTextInside(bold(white('rEFInd 0.14.2 Boot Manager')), blockW));
    lines.push('');
    const labels = entries.map((e, i) => {
      const short = e.id === 'default' ? 'Aethxl' : e.id === 'verbose' ? 'Verbose' : e.id === 'recovery' ? 'Recovery' : 'Live ISO';
      const inner = centerTextInside(short, boxW);
      const top = i === selected ? bold(cyan(`╔${'═'.repeat(boxW)}╗`)) : gray(`┌${'─'.repeat(boxW)}┐`);
      const mid = i === selected ? bold(cyan('║')) + inverse(inner) + bold(cyan('║')) : gray('│') + inner + gray('│');
      const bot = i === selected ? bold(cyan(`╚${'═'.repeat(boxW)}╝`)) : gray(`└${'─'.repeat(boxW)}┘`);
      return { top, mid, bot };
    });
    const gapStr = ' '.repeat(gap);
    lines.push(centerTextInside(labels.map((l) => l.top).join(gapStr), blockW));
    lines.push(centerTextInside(labels.map((l) => l.mid).join(gapStr), blockW));
    lines.push(centerTextInside(labels.map((l) => l.bot).join(gapStr), blockW));
    lines.push('');
    lines.push(centerTextInside(bold(selEntry.label), blockW));
    lines.push(centerTextInside(`${gray('config:')} ${blMeta.configPath}`, blockW));
    lines.push(centerTextInside(gray('←/→ or ↑/↓ select   Enter boot   e edit options   c EFI shell'), blockW));
    lines.push('');
    lines.push(centerTextInside(cmdlineLine, blockW));
    lines.push(centerTextInside(statusText, blockW));
    return lines;
  } else if (blId === 'systemd-boot') {
    const innerW = Math.max(36, maxContentW);
    lines.push(`${bold('systemd-boot')} ${gray('(standalone UEFI loader — OpenRC stays init)')}`);
    lines.push('');
    entries.forEach((e, idx) => {
      const row = padRightAnsi(truncateAnsi(` ${e.label} `, innerW), innerW);
      lines.push(idx === selected ? inverse(row) : row);
    });
    lines.push('');
    lines.push(`${gray('loader:')} ${blMeta.configPath}   ${gray('entry:')} ${blMeta.entryPath}`);
    lines.push(gray('↑/↓ select   Enter boot   e edit options   c console'));
  } else if (blId === 'efistub') {
    const innerW = Math.max(36, maxContentW);
    lines.push(bold('UEFI Firmware Boot Menu (EFISTUB / efibootmgr)'));
    lines.push(gray(`BootOrder: ${entries.map((_, i) => String(i + 1).padStart(4, '0')).join(',')}`));
    lines.push('');
    entries.forEach((e, idx) => {
      const num = String(idx + 1).padStart(4, '0');
      const row = padRightAnsi(truncateAnsi(`Boot${num}* ${e.label}`, innerW), innerW);
      lines.push(idx === selected ? inverse(row) : row);
    });
    lines.push('');
    lines.push(`${gray('config:')} ${blMeta.configPath}`);
    lines.push(gray('↑/↓ select   Enter boot directly   e edit cmdline   c UEFI shell'));
  } else {
    // syslinux
    const innerW = Math.max(36, maxContentW);
    lines.push(`${SGR.bgRed}${SGR.brightWhite}${centerTextInside('SYSLINUX 6.04 — Aethxl Linux', innerW)}${SGR.reset}`);
    lines.push(gray('─'.repeat(innerW)));
    entries.forEach((e, idx) => {
      const row = padRightAnsi(truncateAnsi(`${idx === selected ? ' > ' : '   '}${e.label}`, innerW), innerW);
      lines.push(idx === selected ? inverse(row) : row);
    });
    lines.push(gray('─'.repeat(innerW)));
    lines.push(`${gray('config:')} ${blMeta.configPath}`);
    lines.push(gray('↑/↓ select   Enter boot   e edit APPEND   c boot: prompt'));
  }

  lines.push('');
  lines.push(cmdlineLine);
  lines.push(statusText);
  return lines;
}

export function computeCenterPlacement(lines, cols, rows) {
  const safeCols = Math.max(1, Number(cols) || 80);
  const safeRows = Math.max(1, Number(rows) || 24);
  const widths = lines.map((l) => visibleLength(l));
  const blockWidth = Math.min(safeCols, Math.max(1, ...widths));
  const blockHeight = lines.length;
  const startCol = Math.max(1, Math.floor((safeCols - blockWidth) / 2) + 1);
  const startRow = Math.max(1, Math.floor((safeRows - blockHeight) / 2) + 1);
  return { startRow, startCol, blockWidth, blockHeight, cols: safeCols, rows: safeRows };
}

function writeCenteredLines(tty, lines, { showCur = false, cursorAtLine = -1, cursorColOffset = 0 } = {}) {
  const cols = tty.cols || 80;
  const rows = tty.rows || 24;
  const { startRow, startCol } = computeCenterPlacement(lines, cols, rows);
  let out = clearScreen() + (showCur ? showCursor() : hideCursor());
  const availCols = Math.max(1, cols - startCol + 1);
  for (let i = 0; i < lines.length; i++) {
    const r = startRow + i;
    if (r > rows) break;
    out += moveTo(r, startCol) + truncateAnsi(lines[i], availCols);
  }
  if (showCur && cursorAtLine >= 0) {
    const cr = Math.min(rows, startRow + cursorAtLine);
    const cc = Math.min(cols, startCol + cursorColOffset);
    out += moveTo(cr, cc);
  }
  tty.write(out);
}

export async function runBootloader(tty, sys, { fast = false } = {}) {
  const entries = buildBootEntries(sys);
  let blId = BOOTLOADERS[sys.bootloader] ? sys.bootloader : (sys.installed ? 'grub' : 'limine');
  if (sys.firmware === 'bios' && BOOTLOADERS[blId]?.requiresEfi) blId = 'grub';
  if (sys.firmware === 'uefi' && blId === 'syslinux') blId = 'limine';
  const blMeta = BOOTLOADERS[blId];

  if (fast || sys.simSpeed === 'instant') return entries[0];

  let selected = 0;
  let countdown = 5;
  let countdownStopped = false;
  let editMode = false;
  let editBuf = '';
  let consoleMode = false;
  let consoleBuf = '';
  let consoleLog = [];

  const stopCountdown = (timer) => {
    if (!countdownStopped) {
      countdownStopped = true;
      countdown = 0;
      clearInterval(timer);
    }
  };

  const renderEdit = () => {
    const maxW = Math.max(36, Math.min(76, (tty.cols || 80) - 4));
    const shownBuf = editBuf.length > maxW - 4 ? editBuf.slice(-(maxW - 4)) : editBuf;
    const promptLine = `${cyan('>')} ${shownBuf}`;
    const lines = [
      yellow(`Edit boot parameters for "${entries[selected].label}":`),
      gray('Enter boots with edited parameters, Esc returns to menu.'),
      '',
      promptLine,
    ];
    writeCenteredLines(tty, lines, { showCur: true, cursorAtLine: 3, cursorColOffset: 2 + shownBuf.length });
  };

  const renderConsole = () => {
    const promptName = blId === 'grub' ? 'grub>' : blId === 'syslinux' ? 'boot:' : `${blId}>`;
    const maxLog = Math.max(6, Math.min(14, (tty.rows || 24) - 8));
    const maxW = Math.max(36, Math.min(76, (tty.cols || 80) - 4));
    const hBorder = '─'.repeat(maxW);
    const lines = [
      bold(`${blMeta.name} Minimal Boot Console`) + gray('  (type "help", "boot", or "exit")'),
      gray(hBorder),
      ...consoleLog.slice(-maxLog).map((l) => padRightAnsi(truncateAnsi(l, maxW), maxW)),
      gray(hBorder),
      `${cyan(promptName)} ${consoleBuf}`,
    ];
    writeCenteredLines(tty, lines, { showCur: true, cursorAtLine: lines.length - 1, cursorColOffset: promptName.length + 1 + consoleBuf.length });
  };

  const renderMenu = () => {
    if (consoleMode) { renderConsole(); return; }
    if (editMode) { renderEdit(); return; }
    const lines = buildBootloaderLines(blId, entries, selected, tty.cols || 80, { countdown, countdownStopped });
    writeCenteredLines(tty, lines, { showCur: false });
  };

  const runConsoleCmd = (raw) => {
    const line = raw.trim();
    const promptName = blId === 'grub' ? 'grub>' : blId === 'syslinux' ? 'boot:' : `${blId}>`;
    consoleLog.push(`${cyan(promptName)} ${line}`);
    if (!line) return null;
    const parts = line.split(/\s+/);
    const cmd = parts[0];
    if (cmd === 'help') {
      consoleLog.push('  Commands: help, ls [path], cat <file>, set, boot, echo <text>, clear, exit');
    } else if (cmd === 'clear') {
      consoleLog = [];
    } else if (cmd === 'exit' || cmd === 'normal') {
      consoleMode = false;
      consoleBuf = '';
      return 'menu';
    } else if (cmd === 'boot') {
      return 'boot';
    } else if (cmd === 'set') {
      consoleLog.push(`  bootloader=${blId}`);
      consoleLog.push(`  firmware=${sys.firmware || 'uefi'}`);
      consoleLog.push(`  root=${sys.rootDevice || '/dev/nvme0n1p2'}`);
      consoleLog.push(`  rootfs=${sys.rootFs || 'ext4'}`);
      consoleLog.push(`  config=${blMeta.configPath}`);
    } else if (cmd === 'echo') {
      consoleLog.push('  ' + parts.slice(1).join(' '));
    } else if (cmd === 'ls') {
      const target = parts[1] || '/boot';
      try {
        const items = sys.vfs.readdir(target, null, '/');
        consoleLog.push('  ' + items.join('  '));
      } catch (err) {
        consoleLog.push(red(`  error: ${err.message}`));
      }
    } else if (cmd === 'cat') {
      const target = parts[1] || blMeta.configPath;
      try {
        const content = sys.vfs.readFile(target, null, '/');
        for (const l of content.split('\n').slice(0, 12)) consoleLog.push('  ' + l);
      } catch (err) {
        consoleLog.push(red(`  error: ${err.message}`));
      }
    } else {
      consoleLog.push(red(`  unknown command '${cmd}' (try "help")`));
    }
    return null;
  };

  return new Promise((resolve) => {
    const prevRefresh = tty.onRefresh;
    let done = false;
    let timer = null;

    const finish = (entry) => {
      if (done) return;
      done = true;
      if (timer) clearInterval(timer);
      tty.onData = null;
      tty.onRefresh = prevRefresh;
      tty.write(clearScreen() + showCursor());
      resolve(entry);
    };

    // Keep bootloader screen centered whenever terminal resizes
    tty.onRefresh = () => {
      if (!done) renderMenu();
    };

    timer = setInterval(() => {
      if (done || countdownStopped || editMode || consoleMode) return;
      countdown--;
      if (countdown <= 0) {
        finish(entries[selected]);
      } else {
        renderMenu();
      }
    }, 1000);

    tty.onData = (data) => {
      // Stop autoboot timer immediately on ANY keypress
      stopCountdown(timer);

      if (consoleMode) {
        if (data === '\x1b') { consoleMode = false; renderMenu(); return; }
        if (data === '\r' || data === '\n') {
          const action = runConsoleCmd(consoleBuf);
          consoleBuf = '';
          if (action === 'boot') { finish(entries[selected]); return; }
          renderMenu();
          return;
        }
        if (data === '\x7f' || data === '\b') { consoleBuf = consoleBuf.slice(0, -1); renderMenu(); return; }
        if (data === '\x03') { consoleBuf = ''; renderMenu(); return; }
        if (data.length === 1 && data >= ' ') { consoleBuf += data; renderMenu(); }
        return;
      }

      if (editMode) {
        if (data === '\r' || data === '\n') {
          entries[selected].cmdline = editBuf.trim() || entries[selected].cmdline;
          finish(entries[selected]);
          return;
        }
        if (data === '\x1b') { editMode = false; renderMenu(); return; }
        if (data === '\x7f' || data === '\b') { editBuf = editBuf.slice(0, -1); renderMenu(); return; }
        if (data.length === 1 && data >= ' ') { editBuf += data; renderMenu(); }
        return;
      }

      if (data === '\x1b[A' || data === '\x1b[D' || data === 'k' || data === 'h') {
        selected = (selected - 1 + entries.length) % entries.length;
      } else if (data === '\x1b[B' || data === '\x1b[C' || data === 'j' || data === 'l') {
        selected = (selected + 1) % entries.length;
      } else if (data === 'e' || data === 'E') {
        editMode = true;
        editBuf = entries[selected].cmdline;
      } else if (data === 'c' || data === 'C') {
        consoleMode = true;
        consoleBuf = '';
        if (consoleLog.length === 0) consoleLog.push(gray(`Loaded config: ${blMeta.configPath}`));
      } else if (data === '\r' || data === '\n') {
        finish(entries[selected]);
        return;
      }
      renderMenu();
    };

    renderMenu();
  });
}
