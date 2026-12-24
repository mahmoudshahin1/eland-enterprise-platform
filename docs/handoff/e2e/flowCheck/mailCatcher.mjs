// A local mail catcher: keeps every mail as one JSON line in FLOWCHECK_MAILS and sends nothing on.
import fs from 'node:fs';
import net from 'node:net';

const header = (raw, name) => (raw.match(new RegExp(`^${name}: (.*(?:\\r\\n[ \\t].*)*)`, 'mi')) || [])[1]?.replace(/\r\n\s+/g, ' ');
net.createServer((socket) => {
  let buffer = '';
  let inData = false;
  let to = [];
  const say = (t) => socket.write(`${t}\r\n`);
  say('220 flow check catcher');
  socket.on('error', () => {});
  socket.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    for (;;) {
      const end = buffer.indexOf(inData ? '\r\n.\r\n' : '\r\n');
      if (end < 0) return;
      const part = buffer.slice(0, end);
      buffer = buffer.slice(end + (inData ? 5 : 2));
      if (inData) {
        fs.appendFileSync(process.env.FLOWCHECK_MAILS, `${JSON.stringify({ at: new Date().toISOString(), to, subject: header(part, 'Subject') })}\n`);
        inData = false; to = []; say('250 ok');
        continue;
      }
      const verb = part.slice(0, 4).toUpperCase();
      if (verb === 'RCPT') { to.push(part.replace(/.*<(.*)>.*/, '$1')); say('250 ok'); }
      else if (verb === 'DATA') { inData = true; say('354 go'); }
      else if (verb === 'QUIT') { say('221 bye'); socket.end(); }
      else say('250 ok');
    }
  });
}).listen(Number(process.env.FLOWCHECK_SMTP_PORT), '127.0.0.1');
