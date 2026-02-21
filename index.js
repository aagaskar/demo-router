const http = require('http');
const httpProxy = require('http-proxy');
const fs = require('fs');
const path = require('path');
const net = require('net');

const PORT = 8080;
const ROUTES_FILE = path.join(__dirname, 'routes.tsv');
const ERROR_NOT_FOUND_FILE = path.join(__dirname, 'error-not-found.html');
const ERROR_NOT_RUNNING_FILE = path.join(__dirname, 'error-not-running.html');

function loadRoutes() {
  const content = fs.readFileSync(ROUTES_FILE, 'utf-8');
  const routes = {};
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const [appName, port] = trimmed.split('\t');
    if (appName && port) {
      routes[appName] = parseInt(port, 10);
    }
  }
  return routes;
}

function checkPort(port) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    socket.setTimeout(1000);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', () => {
      socket.destroy();
      resolve(false);
    });
    socket.connect(port, '127.0.0.1');
  });
}

function serveErrorFile(res, filePath, statusCode) {
  const html = fs.readFileSync(filePath, 'utf-8');
  res.writeHead(statusCode, { 'Content-Type': 'text/html' });
  res.end(html);
}

const proxy = httpProxy.createProxyServer();

proxy.on('error', (err, req, res) => {
  if (!res.headersSent) {
    serveErrorFile(res, ERROR_NOT_RUNNING_FILE, 502);
  }
});

const server = http.createServer(async (req, res) => {
  // Parse the app name from the first path segment
  const urlParts = req.url.split('/').filter(Boolean);
  const appName = urlParts[0];

  if (!appName) {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('Routing proxy is running. Use /<appname> to connect to an app.\n');
    return;
  }

  // Reload routes on each request so changes are picked up without restart
  const routes = loadRoutes();
  const targetPort = routes[appName];

  if (targetPort === undefined) {
    serveErrorFile(res, ERROR_NOT_FOUND_FILE, 404);
    return;
  }

  // Check if something is actually listening on the target port
  const isRunning = await checkPort(targetPort);
  if (!isRunning) {
    serveErrorFile(res, ERROR_NOT_RUNNING_FILE, 502);
    return;
  }

  // Strip the app name prefix from the forwarded path
  req.url = '/' + urlParts.slice(1).join('/');

  proxy.web(req, res, { target: `http://127.0.0.1:${targetPort}` });
});

// Handle WebSocket upgrades as well
server.on('upgrade', (req, socket, head) => {
  const urlParts = req.url.split('/').filter(Boolean);
  const appName = urlParts[0];

  if (!appName) {
    socket.destroy();
    return;
  }

  const routes = loadRoutes();
  const targetPort = routes[appName];

  if (targetPort === undefined) {
    socket.destroy();
    return;
  }

  req.url = '/' + urlParts.slice(1).join('/');
  proxy.ws(req, socket, head, { target: `http://127.0.0.1:${targetPort}` });
});

server.listen(PORT, () => {
  console.log(`Routing proxy listening on http://localhost:${PORT}`);
  console.log(`Routes loaded from ${ROUTES_FILE}`);
});
