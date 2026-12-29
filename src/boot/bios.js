// BIOS / UEFI POST sequence with realistic uneven delays (~2.2s total) and any-key skip

import { clearScreen, hideCursor, showCursor, bold, green, cyan, gray, yellow, red } from '../core/ansi.js';
import { simSleep } from '../vm/presets.js';

export async function runBiosPost(tty, sys, { fast = false } = {}) {
  let skip = fast || sys.simSpeed === 'instant';
  const prev = tty.onData;
  tty.onData = (d) => {
    if (d && !skip) {
      skip = true;
    }
  };

  try {
    tty.write(clearScreen() + hideCursor());
    const hw = sys.hardware;
    const fwLabel = (sys.firmware || 'uefi').toUpperCase();
    const step = async (ms) => {
      if (skip) return;
      const jitter = Math.floor(ms * 0.18 * (Math.random() - 0.5));
      await simSleep(sys, Math.max(15, ms + jitter));
    };

    tty.writeln(bold(`${hw.vendor} ${hw.product}`));
    tty.writeln(gray(`${hw.biosVersion}  [Mode: ${fwLabel}]  [Speed: ${(sys.simSpeed || 'realistic').toUpperCase()}]`));
    if (!skip) tty.writeln(gray('Press any key to skip POST...'));
    tty.writeln('');
    await step(260);

    tty.writeln(`CPU:    ${hw.cpu.model}`);
    tty.writeln(`        ${hw.cpu.cores} Cores / ${hw.cpu.threads} Threads @ ${(hw.cpu.baseMhz / 1000).toFixed(2)} GHz`);
    await step(210);

    // Realistic memory sizing test
    const total = hw.memory.totalMB;
    const steps = [...new Set([Math.min(512, total), Math.min(2048, total), Math.floor(total * 0.75), total])];
    for (const mb of steps) {
      tty.write(`\r\x1b[2KMemory: ${mb} MB ${hw.memory.type} (${hw.memory.channels}-ch)`);
      await step(mb === total ? 220 : 120);
    }
    tty.writeln(`  ${green('OK')}`);
    await step(170);

    tty.writeln('');
    tty.writeln(gray('Scanning PCIe root complex...'));
    await step(180);
    if (hw.gpu) {
      tty.writeln(gray(`  01:00.0 VGA compatible controller : ${hw.gpu.name}`));
      await step(90);
    }
    if (hw.disks[0]) {
      tty.writeln(gray(`  02:00.0 Storage controller        : ${hw.disks[0].model}`));
      await step(110);
    }
    if (hw.nics[0]) {
      tty.writeln(gray(`  03:00.0 Ethernet controller       : ${hw.nics[0].speed} (${hw.nics[0].netType || 'nat'})`));
      await step(95);
    }

    tty.writeln('');
    tty.writeln(gray('Detecting storage devices...'));
    for (const d of hw.disks) {
      await step(190);
      tty.writeln(`  ${cyan(d.path)} : ${d.model} (${d.sizeGB} GB ${d.transport.toUpperCase()})`);
    }
    if (hw.cdrom) {
      await step(120);
      tty.writeln(`  ${cyan(hw.cdrom.path)} : ${hw.cdrom.label}`);
    }

    tty.writeln('');
    tty.writeln(gray('Detecting network interfaces...'));
    if (hw.nics.length === 0) {
      tty.writeln(gray('  (no network adapter attached)'));
    } else {
      for (const n of hw.nics) {
        await step(120);
        tty.writeln(`  ${n.name.padEnd(8)} MAC ${n.mac}  ${n.speed}`);
      }
    }

    // Boot order enforcement
    const bootOrder = sys.vm?.bootOrder || 'cd-disk';
    const hasCd = Boolean(hw.cdrom);
    const hasInstalledDisk = Boolean(sys.installed);
    let bootTarget = null;
    if (bootOrder === 'cd') bootTarget = hasCd ? 'cd' : null;
    else if (bootOrder === 'disk') bootTarget = hasInstalledDisk ? 'disk' : null;
    else if (bootOrder === 'disk-cd') bootTarget = hasInstalledDisk ? 'disk' : hasCd ? 'cd' : null;
    else bootTarget = hasCd ? 'cd' : hasInstalledDisk ? 'disk' : null;

    tty.writeln('');
    if (!bootTarget) {
      tty.writeln(red(`No bootable medium found (boot order: ${bootOrder}, CD-ROM: ${hasCd ? 'attached' : 'ejected'}, disk installed: ${hasInstalledDisk ? 'yes' : 'no'}).`));
      tty.writeln(yellow('Press Enter to return to VM Manager...'));
      await new Promise((resolve) => {
        tty.onData = (d) => { if (d === '\r' || d === '\n' || d === 'q' || d === '\x1b') resolve(); };
      });
      return { bootable: false };
    }

    if (skip && !fast && sys.simSpeed !== 'instant') {
      tty.writeln(yellow('POST skipped by keypress.'));
    } else {
      tty.writeln(gray(`Boot target: ${bootTarget === 'cd' ? 'Aethxl Live ISO (CD-ROM)' : `${(sys.bootloader || 'grub').toUpperCase()} (${fwLabel})`}`));
      await step(260);
    }
    return { bootable: true, bootTarget };
  } finally {
    tty.onData = prev;
    tty.write(showCursor());
  }
}
