const { WebSocketServer, WebSocket } = require('ws');

function peerProxy(httpServer) {
  // Create a websocket object
  const socketServer = new WebSocketServer({
    server: httpServer,
    path: '/ws',
  });

  socketServer.on('connection', (socket) => {
    socket.isAlive = true;

    socket.gameId = null; // null means this socket is in the lobby

    // Respond to pong messages by marking the connection alive
    socket.on('pong', () => {
      socket.isAlive = true;
    });
  });

  // Periodically send out a ping message to make sure clients are alive
  setInterval(() => {
    socketServer.clients.forEach(function each(client) {
      if (client.isAlive === false) return client.terminate();

      client.isAlive = false;
      client.ping();
    });
  }, 10000);

  function notifyLobby() {
      const message = JSON.stringify({ type: 'lobbyChanged' });

      socketServer.clients.forEach((client) => {
          if (client.readyState === WebSocket.OPEN) {
              client.send(message);
          }
      });
  }

  function notifyGame(gameId) {
    const message = JSON.stringify({ type: 'gameChanged', gameId });

    socketServer.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(message);
      }
    });
  }

  return { notifyLobby, notifyGame };
}

module.exports = { peerProxy };
