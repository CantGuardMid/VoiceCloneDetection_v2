const { request } = require('node:http');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const flaskPort = process.env.VOICE_CHECK_FLASK_PORT;

if (flaskPort) {
  const enhanceMiddleware = config.server.enhanceMiddleware;
  config.server.enhanceMiddleware = (middleware, metroServer) => {
    const nextMiddleware = enhanceMiddleware?.(middleware, metroServer) ?? middleware;
    return (incoming, response, next) => {
      if (!incoming.url?.startsWith('/api/')) return nextMiddleware(incoming, response, next);

      const outgoing = request({
        hostname: '127.0.0.1',
        port: flaskPort,
        path: incoming.url,
        method: incoming.method,
        headers: { ...incoming.headers, host: '127.0.0.1:' + flaskPort },
      }, (reply) => {
        response.writeHead(reply.statusCode, reply.headers);
        reply.pipe(response);
      });
      outgoing.on('error', () => {
        if (response.headersSent) {
          response.destroy();
          return;
        }
        response.writeHead(502, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ error: 'The detector stopped. Restart Voice Check on your PC.' }));
      });
      response.on('close', () => {
        if (!response.writableEnded) outgoing.destroy();
      });
      incoming.pipe(outgoing);
    };
  };
}

module.exports = config;
