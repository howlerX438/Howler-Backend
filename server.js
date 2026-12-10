const http = require('http');
const WebSocket = require('ws');
const url = require('url');

const PORT = process.env.PORT || 8080;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Howler Relay Server is RUNNING');
});

const wss = new WebSocket.Server({ server });

const admins = new Set();
const clients = new Map(); // clientId -> { ws, name, id }
let nextClientNum = 1;

function sendToAdmins(text) {
  admins.forEach((adminWs) => {
    if (adminWs.readyState === WebSocket.OPEN) {
      adminWs.send(text);
    }
  });
}

function broadcastDeviceList() {
  const list = [];
  clients.forEach((c) => {
    list.push({
      id: c.id,
      name: c.name || c.id
    });
  });
  sendToAdmins('RELAY_DEVICE_LIST:' + JSON.stringify(list));
}

wss.on('connection', (ws, req) => {
  const query = url.parse(req.url, true).query || {};
  const role = (query.role || '').toLowerCase();

  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });

  if (role === 'admin') {
    admins.add(ws);
    console.log('[ADMIN CONNECTED] Total:', admins.size);
    broadcastDeviceList();
  } else {
    const clientId = 'dev_' + (nextClientNum++);
    ws.clientId = clientId;
    const initialName = query.name ? String(query.name) : clientId;
    clients.set(clientId, { ws: ws, id: clientId, name: initialName });
    console.log('[CLIENT CONNECTED]', clientId);
    broadcastDeviceList();
  }

  ws.on('message', (data, isBinary) => {
    const msg = isBinary ? data.toString('utf8') : data.toString();

    // Admin se aane wale commands
    if (admins.has(ws)) {
      if (msg.startsWith('RELAY_CMD:')) {
        // Format: RELAY_CMD:<clientId>:<actualPayload>
        const rest = msg.substring(10);
        const colonIdx = rest.indexOf(':');
        if (colonIdx > 0) {
          const targetId = rest.substring(0, colonIdx);
          const actualPayload = rest.substring(colonIdx + 1);
          const target = clients.get(targetId);
          if (target && target.ws.readyState === WebSocket.OPEN) {
            target.ws.send(actualPayload);
          }
        }
      } else if (msg === 'RELAY_GET_DEVICES') {
        broadcastDeviceList();
      }
      return;
    }

    // Client se aane wale messages
    const clientId = ws.clientId;
    if (!clientId) return;

    const clientObj = clients.get(clientId);
    if (msg.startsWith('DEVICE:')) {
      const devName = msg.substring(7).trim();
      if (clientObj && devName.length > 0) {
        clientObj.name = devName;
      }
      broadcastDeviceList();
    }

    // Har client message ko clientId ke sath Admin tak relay karo
    sendToAdmins('RELAY_MSG:' + clientId + ':' + msg);
  });

  ws.on('close', () => {
    if (admins.has(ws)) {
      admins.delete(ws);
      console.log('[ADMIN DISCONNECTED]');
    } else if (ws.clientId) {
      const id = ws.clientId;
      clients.delete(id);
      console.log('[CLIENT DISCONNECTED]', id);
      sendToAdmins('RELAY_DISCONNECT:' + id);
      broadcastDeviceList();
    }
  });

  ws.on('error', (err) => {
    console.error('[WS ERROR]', err.message);
  });
});

// Keep-alive ping every 25s
const pingInterval = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, 25000);

wss.on('close', () => clearInterval(pingInterval));

server.listen(PORT, '0.0.0.0', () => {
  console.log('Howler Relay Server listening on port', PORT);
});
