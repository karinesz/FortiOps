// Salve este arquivo no seu GitHub em: api/check-port.js
// A Vercel ativa automaticamente o endpoint /api/check-port
const net = require('net');
const dgram = require('dgram');

function testTcp(host, port, timeout = 2500) {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let banner = '';
    let finished = false;

    const done = (status, detail) => {
      if (finished) return;
      finished = true;
      socket.destroy();
      resolve({ port, proto: 'TCP', status, latency: Date.now() - start, detail });
    };

    socket.setTimeout(timeout);
    socket.on('connect', () => {
      // Aguarda brevemente por um banner (ex: SSH/SMTP)
      setTimeout(() => done('ABERTA', banner || 'Handshake TCP concluído'), 250);
    });
    socket.on('data', (chunk) => {
      banner = chunk.toString('utf8').replace(/[\r\n]+/g, ' ').trim().slice(0, 80);
      done('ABERTA', banner);
    });
    socket.on('timeout', () => done('FILTRADA', 'Timeout (sem resposta / bloqueada por firewall)'));
    socket.on('error', (err) => {
      if (err.code === 'ECONNREFUSED') done('FECHADA', 'Conexão recusada (RST)');
      else done('ERRO', err.code || err.message);
    });
    socket.connect(port, host);
  });
}

function testUdp(host, port, timeout = 2000) {
  return new Promise((resolve) => {
    const start = Date.now();
    const client = dgram.createSocket('udp4');
    let finished = false;

    const done = (status, detail) => {
      if (finished) return;
      finished = true;
      try { client.close(); } catch (e) {}
      resolve({ port, proto: 'UDP', status, latency: Date.now() - start, detail });
    };

    const timer = setTimeout(() => {
      done('ABERTA|FILTRADA', 'Sem resposta ICMP Unreachable (comum em UDP)');
    }, timeout);

    client.on('message', (msg) => {
      clearTimeout(timer);
      done('ABERTA', `Resposta UDP recebida (${msg.length} bytes)`);
    });

    client.on('error', (err) => {
      clearTimeout(timer);
      if (err.code === 'ECONNREFUSED') done('FECHADA', 'ICMP Port Unreachable recebido');
      else done('ERRO', err.code || err.message);
    });

    const payload = Buffer.from('\x00\x00\x01\x00\x00\x01\x00\x00\x00\x00\x00\x00');
    client.connect(port, host, () => {
      client.send(payload, (err) => {
        if (err) {
          clearTimeout(timer);
          done('ERRO', err.message);
        }
      });
    });
  });
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const host = String(req.query.host || '').trim();
  const portsRaw = String(req.query.ports || '').trim();
  const proto = String(req.query.proto || 'tcp').toLowerCase();

  if (!host || !portsRaw) {
    return res.status(400).json({ error: 'Informe host e ports.' });
  }

  const ports = portsRaw
    .split(',')
    .map((p) => parseInt(p.trim(), 10))
    .filter((p) => !isNaN(p) && p >= 1 && p <= 65535)
    .slice(0, 12);

  if (!ports.length) {
    return res.status(400).json({ error: 'Nenhuma porta válida (1-65535).' });
  }

  const tasks = [];
  for (const p of ports) {
    if (proto === 'tcp' || proto === 'both') tasks.push(testTcp(host, p));
    if (proto === 'udp' || proto === 'both') tasks.push(testUdp(host, p));
  }

  const results = await Promise.all(tasks);
  return res.status(200).json({ host, results });
};
