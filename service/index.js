const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const express = require('express');
const uuid = require('uuid');
const fs = require('fs');
const path = require('path');
const DB = require('./database.js');
const { peerProxy } = require('./peerProxy.js');

const app = express();
let notifyLobby = () => {};
let notifyGame = () => {};
const authCookieName = 'token';
const port = process.env.PORT || (process.argv[2] || 4000);

// index.js lives in service/, so a Vite build in the project root is ../dist.
const projectRoot = path.resolve(__dirname, '..');
const frontendDir = [
  path.join(projectRoot, 'dist'),
  path.join(projectRoot, 'build'),
  path.join(__dirname, 'public'),
].find((directory) => fs.existsSync(path.join(directory, 'index.html')))
  || path.join(projectRoot, 'dist');

app.use(express.json());
app.use(cookieParser());

const apiRouter = express.Router();
app.use('/api', apiRouter);

apiRouter.post('/auth/create', async (req, res, next) => {
  try {
    const { email, displayName, password } = req.body;
    if (!email || !displayName || !password) {
      return res.status(400).send({ msg: 'Username, display name, and password are required.' });
    }

    if (await DB.getUser(email)) {
      return res.status(409).send({ msg: 'Existing user' });
    }

    const user = await createUser(email, displayName, password);
    setAuthCookie(res, user.token);
    res.send({ email: user.email, displayName: user.displayName });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).send({ msg: 'Existing user' });
    }
    next(error);
  }
});

apiRouter.post('/auth/login', async (req, res, next) => {
  try {
    const { email, password } = req.body;
    const user = email ? await DB.getUser(email) : null;
    if (!user || !password || !(await bcrypt.compare(password, user.password))) {
      return res.status(401).send({ msg: 'Unauthorized' });
    }

    user.token = uuid.v4();
    await DB.updateUser(user);
    setAuthCookie(res, user.token);
    res.send({ email: user.email, displayName: user.displayName });
  } catch (error) {
    next(error);
  }
});

apiRouter.delete('/auth/logout', async (req, res, next) => {
  try {
    const user = await findUserByToken(req.cookies[authCookieName]);
    if (user) await DB.updateUserRemoveAuth(user);
    res.clearCookie(authCookieName, cookieOptions());
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

const verifyAuth = async (req, res, next) => {
  try {
    const user = await findUserByToken(req.cookies[authCookieName]);
    if (!user) return res.status(401).send({ msg: 'Unauthorized' });
    req.user = user;
    next();
  } catch (error) {
    next(error);
  }
};

apiRouter.get('/auth/me', verifyAuth, (req, res) => {
  res.send({ email: req.user.email, displayName: req.user.displayName });
});

apiRouter.get('/stats', verifyAuth, async (_req, res, next) => {
  try {
    res.send(await DB.getStats());
  } catch (error) {
    next(error);
  }
});

// apiRouter.post('/stat', verifyAuth, async (req, res, next) => {
//   try {
//     const { outcome } = req.body;
//     if (outcome !== 'win' && outcome !== 'loss') {
//       return res.status(400).send({ msg: 'Outcome must be win or loss' });
//     }

//     const updatedUser = await DB.incrementStat(req.user._id, outcome);
//     res.send({
//       userName: updatedUser.email,
//       displayName: updatedUser.displayName,
//       wins: updatedUser.wins,
//       losses: updatedUser.losses,
//     });
//   } catch (error) {
//     next(error);
//   }
// });

apiRouter.get('/games', verifyAuth, async (_req, res, next) => {
  try {
    res.send(await DB.getWaitingGames());
  } catch (error) {
    next(error);
  }
});

apiRouter.post('/games', verifyAuth, async (req, res, next) => {
  try {
    const name = req.body?.name?.trim();

    if (!name || name.length > 80) {
      return res.status(400).send({ msg: 'Game name must be 1–80 characters.' });
    }

    const game = {
      id: uuid.v4(),
      name,
      hostPlayer: {
        userName: req.user.email,
        displayName: req.user.displayName,
      },
      otherPlayer: null,
      status: 'waiting',
      currentTurn: 'host',
      mode: 'online',
      ready: { host: false, guest: false },
      version: 0,
      winner: null,
      lastMove: null,
      boards: {
        host: createEmptyBoard(),
        guest: createEmptyBoard(),
      },
    };

    await DB.addGame(game);
    notifyLobby();
    res.status(201).send(gameForPlayer(game, req.user.email));
  } catch (error) {
    next(error);
  }
});

apiRouter.post('/games/:id/join', verifyAuth, async (req, res, next) => {
  try {
    const player = {
      userName: req.user.email,
      displayName: req.user.displayName,
    };

    const game = await DB.joinGame(req.params.id, player);

    if (!game) {
      return res.status(409).send({
        msg: 'Game is unavailable, full, or belongs to you.',
      });
    }

    notifyLobby();
    notifyGame(game.id);
    res.send(gameForPlayer(game, req.user.email));
  } catch (error) {
    next(error);
  }
});

apiRouter.get('/games/:id', verifyAuth, async (req, res, next) => {
  try {
    const game = await DB.getGame(req.params.id);
    if (!game) return res.status(404).send({ msg: 'Game not found.' });

    const view = gameForPlayer(game, req.user.email);
    if (!view) return res.status(403).send({ msg: 'Not a player in this game.' });

    res.send(view);
  } catch (error) {
    next(error);
  }
});

apiRouter.post('/games/:id/ships', verifyAuth, async (req, res, next) => {
  try {
    const game = await DB.getGame(req.params.id);
    if (!game) return res.status(404).send({ msg: 'Game not found.' });

    const role = playerRole(game, req.user.email);
    if (!role) return res.status(403).send({ msg: 'Not a player in this game.' });
    if (game.status === 'finished' || game.ready[role]) {
      return res.status(409).send({ msg: 'Ship placement is closed.' });
    }

    const { shipId, start, end } = req.body ?? {};
    const cells = placementCells(shipId, start, end);
    if (!cells) return res.status(400).send({ msg: 'Invalid ship placement.' });

    const board = game.boards[role];

    if (board.flat().some((cell) => cell.shipID === shipId)) {
      return res.status(409).send({ msg: 'That ship is already placed.' });
    }
    if (cells.some(({ row, col }) => board[row][col].shipID !== null)) {
      return res.status(409).send({ msg: 'Ships cannot overlap.' });
    }

    const nextBoard = board.map((row) => row.map((cell) => ({ ...cell })));
    cells.forEach(({ row, col }) => {
      nextBoard[row][col].shipID = shipId;
    });

    const updated = await DB.updateGame(game.id, game.version, {
      [`boards.${role}`]: nextBoard,
      [`ready.${role}`]: allShipsPlaced(nextBoard),
    });

    if (!updated) {
      return res.status(409).send({ msg: 'Game changed. Please try again.' });
    }

    notifyGame(game.id);
    res.send(gameForPlayer(updated, req.user.email));
  } catch (error) {
    next(error);
  }
});

apiRouter.post('/games/:id/shots', verifyAuth, async (req, res, next) => {
  try {
    const game = await DB.getGame(req.params.id);
    if (!game) return res.status(404).send({ msg: 'Game not found.' });

    const role = playerRole(game, req.user.email);
    if (!role) return res.status(403).send({ msg: 'Not a player in this game.' });

    if (
      game.status !== 'in-progress' ||
      !game.ready.host ||
      !game.ready.guest ||
      game.currentTurn !== role
    ) {
      return res.status(409).send({ msg: 'It is not your turn.' });
    }

    const { row, col } = req.body ?? {};
    if (
      !Number.isInteger(row) || row < 0 || row > 9 ||
      !Number.isInteger(col) || col < 0 || col > 9
    ) {
      return res.status(400).send({ msg: 'Invalid coordinate.' });
    }

    const opponentRole = role === 'host' ? 'guest' : 'host';
    const board = game.boards[opponentRole];

    if (board[row][col].shot !== null) {
      return res.status(409).send({ msg: 'That square was already guessed.' });
    }

    const result = board[row][col].shipID === null ? 'miss' : 'hit';
    const nextBoard = board.map((boardRow) =>
      boardRow.map((cell) => ({ ...cell }))
    );
    nextBoard[row][col].shot = result;

    const won = allShipsSunk(nextBoard);
    const changes = {
      [`boards.${opponentRole}`]: nextBoard,
      currentTurn: won ? null : opponentRole,
      status: won ? 'finished' : 'in-progress',
      winner: won ? role : null,
      lastMove: {
        number: game.version + 1,
        byRole: role,
        row,
        col,
        result,
      },
    };

    const updated = won
      ? await DB.finishGameAndRecordStats(
          game.id,
          game.version,
          changes,
          role === 'host'
            ? game.hostPlayer.userName
            : game.otherPlayer.userName,
          opponentRole === 'host'
            ? game.hostPlayer.userName
            : game.otherPlayer.userName,
        )
      : await DB.updateGame(game.id, game.version, changes);

    if (!updated) {
      return res.status(409).send({ msg: 'Game changed. Please try again.' });
    }

    notifyGame(game.id);
    if (won) notifyLobby();

    res.send(gameForPlayer(updated, req.user.email));
  } catch (error) {
    next(error);
  }
});

apiRouter.post('/games/:id/surrender', verifyAuth, async (req, res, next) => {
  try {
    const game = await DB.getGame(req.params.id);
    if (!game) return res.status(404).send({ msg: 'Game not found.' });

    const role = playerRole(game, req.user.email);
    if (!role) return res.status(403).send({ msg: 'Not a player in this game.' });
    if (!game.otherPlayer || game.status !== 'in-progress') {
      return res.status(409).send({ msg: 'Cannot surrender this game.' });
    }

    const winnerRole = role === 'host' ? 'guest' : 'host';
    const winnerEmail = winnerRole === 'host'
      ? game.hostPlayer.userName
      : game.otherPlayer.userName;
    const updated = await DB.finishGameAndRecordStats(
      game.id,
      game.version,
      {
        status: 'finished',
        currentTurn: null,
        winner: winnerRole,
        lastMove: {
          number: game.version + 1,
          byRole: role,
          kind: 'surrender',
        },
      },
      winnerEmail,
      req.user.email,
    );

    if (!updated) {
      return res.status(409).send({ msg: 'Game changed. Please try again.' });
    }

    notifyGame(game.id);
    notifyLobby();
    res.send(gameForPlayer(updated, req.user.email));
  } catch (error) {
    next(error);
  }
});

// Serve the built frontend through Express. Run `npm run build` first.
app.use(express.static(frontendDir));
app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).send({ msg: 'API endpoint not found' });
  }

  const indexPath = path.join(frontendDir, 'index.html');
  if (!fs.existsSync(indexPath)) {
    return res.status(503).send({ msg: 'Frontend build not found. Run npm run build.' });
  }
  res.sendFile(indexPath);
});

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).send({ type: error.name, message: 'The service encountered an error.' });
});

async function createUser(email, displayName, password) {
  const user = {
    email,
    displayName,
    password: await bcrypt.hash(password, 10),
    token: uuid.v4(),
    wins: 0,
    losses: 0,
  };
  const result = await DB.addUser(user);
  user._id = result.insertedId;
  return user;
}

function findUserByToken(token) {
  if (!token) return null;
  return DB.getUserByToken(token);
}

function cookieOptions() {
  return {
    maxAge: 1000 * 60 * 60 * 24 * 365,
    secure: process.env.NODE_ENV === 'production',
    httpOnly: true,
    sameSite: 'strict',
  };
}

function setAuthCookie(res, token) {
  res.cookie(authCookieName, token, cookieOptions());
}

function createEmptyBoard() {
  return Array.from({ length: 10 }, () =>
    Array.from({ length: 10 }, () => ({
      shipID: null,
      shot: null,
    })),
  );
}

function gameForPlayer(game, email) {
  const isHost = game.hostPlayer.userName === email;
  const isGuest = game.otherPlayer?.userName === email;

  if (!isHost && !isGuest) return null;

  function visibleBoard(board, isOwnBoard) {
    return board.map((row) =>
      row.map((cell) => ({
        shipID: isOwnBoard ? cell.shipID : null,
        shot: cell.shot,
      })),
    );
  }

  return {
    id: game.id,
    name: game.name,
    hostPlayer: game.hostPlayer,
    otherPlayer: game.otherPlayer,
    status: game.status,
    currentTurn: game.currentTurn,
    mode: game.mode,
    ready: game.ready,
    version: game.version,
    winner: game.winner,
    lastMove: game.lastMove,
    boards: {
      host: visibleBoard(game.boards.host, isHost),
      guest: visibleBoard(game.boards.guest, isGuest),
    },
  };
}

const shipSizes = {
  destroyer: 2,
  submarine: 3,
  cruiser: 3,
  battleship: 4,
  carrier: 5,
};

function playerRole(game, email) {
  if (game.hostPlayer.userName === email) return 'host';
  if (game.otherPlayer?.userName === email) return 'guest';
  return null;
}

function placementCells(shipId, start, end) {
  const size = shipSizes[shipId];
  if (!size || !start || !end) return null;

  const values = [start.row, start.col, end.row, end.col];
  if (values.some((value) => !Number.isInteger(value) || value < 0 || value > 9)) {
    return null;
  }

  const rowDistance = end.row - start.row;
  const colDistance = end.col - start.col;

  // Ships must run along one row or one column and have the right length.
  if (rowDistance !== 0 && colDistance !== 0) return null;
  if (Math.max(Math.abs(rowDistance), Math.abs(colDistance)) + 1 !== size) {
    return null;
  }

  const rowStep = Math.sign(rowDistance);
  const colStep = Math.sign(colDistance);

  return Array.from({ length: size }, (_, index) => ({
    row: start.row + rowStep * index,
    col: start.col + colStep * index,
  }));
}

function allShipsPlaced(board) {
  return Object.keys(shipSizes).every((shipId) =>
    board.some((row) => row.some((cell) => cell.shipID === shipId))
  );
}

function allShipsSunk(board) {
  const shipCells = board.flat().filter((cell) => cell.shipID !== null);
  return shipCells.length > 0 &&
    shipCells.every((cell) => cell.shot === 'hit');
}

async function start() {
  console.log('Starting Pokémon Battleship service...');
  await DB.connect();
  const httpService = app.listen(port, () => {
    console.log(`Listening on port ${port}`);
  });

  const proxy = peerProxy(httpService);
  notifyLobby = proxy.notifyLobby;
  notifyGame = proxy.notifyGame;
}

start().catch((error) => {
  console.error(`Unable to start the service: ${error.message}`);
  process.exit(1);
});
