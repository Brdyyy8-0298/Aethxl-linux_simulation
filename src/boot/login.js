// TTY login/logout/motd prompt

import { bold, cyan, red, gray } from '../core/ansi.js';

export async function runLoginPrompt(tty, sys, { autoRoot = false } = {}) {
  const showIssue = () => {
    try {
      const issue = sys.vfs.readFile('/etc/issue', null, '/')
        .replace(/\\n/g, sys.hostname || 'aethxl')
        .replace(/\\l/g, tty.name);
      tty.write(issue.replace(/\r?\n/g, '\r\n'));
    } catch {
      tty.writeln(`Aethxl Linux 2.4.0 (Kestrel) ${sys.hostname} ${tty.name}`);
      tty.writeln('');
    }
    if (!sys.installed && !sys.users.hasPassword('root')) {
      tty.writeln(gray('(Live ISO: log in as "root" with empty password)'));
    }
  };

  if (autoRoot) {
    const root = sys.users.getUser('root');
    showMotd(tty, sys);
    return root;
  }

  showIssue();

  while (true) {
    const uRes = await sys.promptLine(tty, `${sys.hostname} login: `, false);
    if (uRes.signal === 'EOF') continue;
    const username = (uRes.line || '').trim();
    if (!username) continue;

    const user = sys.users.getUser(username);
    // Live ISO root with empty password logs straight in
    if (user && !sys.users.hasPassword(username)) {
      showMotd(tty, sys);
      return user;
    }

    const pRes = await sys.promptLine(tty, 'Password: ', true);
    if (pRes.signal) continue;

    if (user && sys.users.verifyPassword(username, pRes.line || '')) {
      showMotd(tty, sys);
      return user;
    }

    await new Promise((r) => setTimeout(r, 400));
    tty.writeln(red('Login incorrect'));
    tty.writeln('');
  }
}

export function showMotd(tty, sys) {
  try {
    const motd = sys.vfs.readFile('/etc/motd', null, '/');
    tty.write(motd.replace(/\r?\n/g, '\r\n'));
  } catch {
    tty.writeln(bold(cyan('Welcome to Aethxl Linux 2.4.0 (Kestrel)')));
  }
}
