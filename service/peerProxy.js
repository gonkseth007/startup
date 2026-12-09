const { WebSocketServer, WebSocket } = require('ws');

function peerProxy(httpServer) {
  // Create a websocket object
  const socketServer = new WebSocketServer({ server: httpServer });

  socketServer.on('connection', (socket) => {
    socket.isAlive = true;

    socket.gameId = null; // null means this socket is in the lobby

    socket.on('message', (data) => {
      let message;

      try {
        message = JSON.parse(data.toString());
      } catch {
        return; // Ignore messages that aren't valid JSON
      }

      if (message.type === 'joinLobby') {
        socket.gameId = null;
        return;
      }

      if (message.type === 'joinGame') {
        if (typeof message.gameId !== 'string' || !message.gameId) return;
        socket.gameId = message.gameId;
        return;
      }

      socketServer.clients.forEach((client) => {
        if (client === socket || client.readyState !== WebSocket.OPEN) return;

        if (message.type === 'lobbyChanged' && client.gameId === null) {
          client.send(JSON.stringify(message));
        }

        if (
          (message.type === 'gameMove' || message.type === 'gameMessage') &&
          socket.gameId !== null &&
          message.gameId === socket.gameId &&
          client.gameId === socket.gameId
        ) {
          client.send(JSON.stringify(message));
        }
      });
    });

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
}

module.exports = { peerProxy };
