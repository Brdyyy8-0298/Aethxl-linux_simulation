// App Pack 5: w3m (offline pages), ssh (simulated hosts), irc/irssi, mail/mutt

import { runTUI } from './tui.js';
import { clearScreen, moveTo, inverse, cyan, green, yellow, bold, gray, red } from '../core/ansi.js';

export function registerPack5(registry) {
  registry.registerPackageCmd('w3m', 'w3m', (args, ctx) => {
    const pages = ctx.sys.network.offlinePages;
    let url = args[0] || 'http://aethxl.org/';
    if (!url.startsWith('http')) url = `http://${url}`;
    let sel = 0;

    const getPage = () => pages[url] || pages[url + '/'] || {
      title: 'Offline Notice',
      lines: [`404 (Offline Simulated): ${url}`, '', 'Available offline sites:', ...Object.keys(pages).map((u) => `  - ${u}`)],
      links: Object.keys(pages),
    };

    const render = (api) => {
      const p = getPage();
      let out = clearScreen() + moveTo(1, 1) + inverse(` w3m — ${p.title} (${url}) `.slice(0, api.cols).padEnd(api.cols));
      p.lines.slice(0, api.rows - 4).forEach((l, i) => { out += moveTo(2 + i, 1) + l.slice(0, api.cols); });
      if (p.links.length) {
        out += moveTo(api.rows - 2, 1) + cyan(`Selected link: ${p.links[sel % p.links.length]}`);
      }
      out += moveTo(api.rows, 1) + inverse(' Tab Next Link  Enter Open  b Home  q Quit '.padEnd(api.cols));
      api.write(out);
    };

    return runTUI(ctx.tty, {
      onInit: render,
      onResize: render,
      onKey: (d, api) => {
        const p = getPage();
        if (d === 'q' || d === '\x03') { api.quit(0); return; }
        if (d === 'b') { url = 'http://aethxl.org/'; sel = 0; }
        else if (d === '\t' || d === 'j') { if (p.links.length) sel = (sel + 1) % p.links.length; }
        else if (d === '\r' && p.links.length) { url = p.links[sel % p.links.length]; sel = 0; }
        render(api);
      },
    });
  });

  registry.registerPackageCmd('ssh', 'ssh', async (args, ctx) => {
    const target = args.find((a) => !a.startsWith('-'));
    if (!target) { ctx.stderr('usage: ssh [user@]host\n'); return 1; }
    const [u, h] = target.includes('@') ? target.split('@') : [ctx.user.name, target];
    const host = ctx.sys.network.sshHosts[h];
    if (!host) {
      ctx.stderr(`ssh: Could not resolve hostname ${h} (simulated hosts: ${Object.keys(ctx.sys.network.sshHosts).join(', ')})\n`);
      return 255;
    }
    ctx.stdout(bold(cyan(`${host.banner}\n`)));
    ctx.stdout(gray(`Last login: ${new Date().toUTCString()} from 10.0.2.15\n`));
    while (true) {
      const r = await ctx.sys.promptLine(ctx.tty, `${u}@${host.hostname}:~$ `, false);
      if (r.signal === 'EOF' || (r.line || '').trim() === 'exit') { ctx.stdout(`Connection to ${h} closed.\n`); return 0; }
      const cmd = (r.line || '').trim();
      if (cmd === 'ls') ctx.stdout(Object.keys(host.files).join('  ') + '\n');
      else if (cmd.startsWith('cat ')) {
        const f = cmd.slice(4).trim();
        ctx.stdout(host.files[f] || `cat: ${f}: No such file or directory\n`);
      } else if (cmd === 'hostname') ctx.stdout(host.hostname + '\n');
      else if (cmd === 'whoami') ctx.stdout(u + '\n');
      else if (cmd === 'uname -a') ctx.stdout(`Linux ${host.hostname} 6.18.4-aethxl-lts #1 SMP x86_64 Aethxl Linux\n`);
      else if (cmd) ctx.stdout(`remote: ${cmd}: simulated host supports ls, cat, hostname, whoami, uname -a, exit\n`);
    }
  });

  const ircFn = (args, ctx) => {
    const nick = args[0] || ctx.user.name;
    const msgs = [
      `${gray('12:00')} * Connected to irc.aethxl.org [simulated]`,
      `${gray('12:00')} * Joined #aethxl`,
      `${gray('12:01')} <kestrel> Welcome to Aethxl Linux 2.4.0!`,
      `${gray('12:02')} <nusa> Jakarta mirror id-cgk-1 is blazing fast today.`,
    ];
    let input = '';
    const render = (api) => {
      let out = clearScreen() + moveTo(1, 1) + inverse(` irssi — #aethxl (${nick}) [simulated] `.padEnd(api.cols));
      const h = api.rows - 3;
      msgs.slice(-h).forEach((m, i) => { out += moveTo(2 + i, 1) + m; });
      out += moveTo(api.rows - 1, 1) + inverse(' [/quit to exit] '.padEnd(api.cols));
      out += moveTo(api.rows, 1) + `[#aethxl] ${input}`;
      api.write(out);
    };
    return runTUI(ctx.tty, {
      hideCur: false,
      onInit: render,
      onResize: render,
      onKey: (d, api) => {
        if (d === '\x03') { api.quit(0); return; }
        if (d === '\x7f' || d === '\b') input = input.slice(0, -1);
        else if (d === '\r') {
          const t = input.trim(); input = '';
          if (t === '/quit' || t === '/exit') { api.quit(0); return; }
          if (t) {
            const hhmm = new Date().toTimeString().slice(0, 5);
            msgs.push(`${gray(hhmm)} <${cyan(nick)}> ${t}`);
            if (t.toLowerCase().includes('hello') || t.toLowerCase().includes('hi')) {
              msgs.push(`${gray(hhmm)} <kestrel> Hey ${nick}!`);
            }
          }
        } else if (d >= ' ') input += d;
        render(api);
      },
    });
  };
  registry.registerPackageCmd('irc', 'irc', ircFn);
  registry.registerPackageCmd('irssi', 'irc', ircFn);

  const mailFn = (args, ctx) => {
    const inbox = ctx.sys.network.mail;
    let idx = 0;
    let reading = false;
    const render = (api) => {
      let out = clearScreen() + moveTo(1, 1) + inverse(` mutt — Inbox (${inbox.length} messages) [simulated] `.padEnd(api.cols));
      if (reading && inbox[idx]) {
        const m = inbox[idx];
        m.read = true;
        out += moveTo(2, 1) + bold(`From: `) + m.from;
        out += moveTo(3, 1) + bold(`Subject: `) + m.subject;
        out += moveTo(4, 1) + gray(`Date: ${m.date}`);
        m.body.split('\n').slice(0, api.rows - 7).forEach((l, i) => { out += moveTo(6 + i, 1) + l; });
        out += moveTo(api.rows, 1) + inverse(' Esc/i Index  q Quit '.padEnd(api.cols));
      } else {
        inbox.forEach((m, i) => {
          const row = ` ${m.read ? ' ' : 'N'} ${String(m.id).padStart(2)}  ${m.from.padEnd(22)}  ${m.subject}`.slice(0, api.cols);
          out += moveTo(2 + i, 1) + (i === idx ? inverse(row.padEnd(api.cols)) : row);
        });
        out += moveTo(api.rows, 1) + inverse(' j/k Move  Enter Read  q Quit '.padEnd(api.cols));
      }
      api.write(out);
    };
    return runTUI(ctx.tty, {
      onInit: render,
      onResize: render,
      onKey: (d, api) => {
        if (d === 'q' || d === '\x03') { api.quit(0); return; }
        if (reading && (d === '\x1b' || d === 'i')) reading = false;
        else if (d === 'j' || d === '\x1b[B') idx = Math.min(inbox.length - 1, idx + 1);
        else if (d === 'k' || d === '\x1b[A') idx = Math.max(0, idx - 1);
        else if (d === '\r') reading = true;
        render(api);
      },
    });
  };
  registry.registerPackageCmd('mail', 'mail', mailFn);
  registry.registerPackageCmd('mutt', 'mail', mailFn);
}
