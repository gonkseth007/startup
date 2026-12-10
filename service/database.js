const { MongoClient } = require('mongodb');
const config = require('./dbConfig.json');

const url = `mongodb+srv://${config.userName}:${config.password}@${config.hostname}`;
const client = new MongoClient(url);
const db = client.db('pokemonBattleship');
const userCollection = db.collection('user');
const gameCollection = db.collection('game');

async function connect() {
  await client.connect();
  await db.command({ ping: 1 });
  await gameCollection.createIndex({ id: 1 }, { unique: true });
  console.log('Connect to database');
}

function getUser(email) {
  return userCollection.findOne({ email });
}

function getUserByToken(token) {
  return userCollection.findOne({ token });
}

function addUser(user) {
  return userCollection.insertOne(user);
}

function updateUser(user) {
  return userCollection.updateOne(
    { _id: user._id },
    { $set: { token: user.token } },
  );
}

function updateUserRemoveAuth(user) {
  return userCollection.updateOne(
    { _id: user._id },
    { $unset: { token: '' } },
  );
}

async function getStats() {
  const users = await userCollection
    .find({}, { projection: { _id: 0, email: 1, displayName: 1, wins: 1, losses: 1 } })
    .toArray();

  return users.map(({ email, displayName, wins, losses }) => ({
    userName: email,
    displayName,
    wins,
    losses,
  }));
}

function getWaitingGames() {
  return gameCollection
    .find(
      { status: 'waiting' },
      { projection: { _id: 0, id: 1, name: 1, hostPlayer: 1, status: 1 } }
    )
    .toArray();
}

function addGame(game) {
  return gameCollection.insertOne(game);
}

async function joinGame(id, player) {
  // The status condition prevents two people from joining the same open slot.
  const result = await gameCollection.updateOne(
    { id, status: 'waiting', 'hostPlayer.userName': { $ne: player.userName } },
    { $set: { otherPlayer: player, status: 'in-progress' }, $inc: { version: 1 } }
  );

  if (result.matchedCount === 0) return null;
  return getGame(id);
}

function getGame(id) {
  return gameCollection.findOne({ id });
}

async function updateGame(id, expectedVersion, changes) {
  const result = await gameCollection.updateOne(
    { id, version: expectedVersion },
    {
      $set: changes,
      $inc: { version: 1 },
    },
  );

  if (result.matchedCount === 0) return null;
  return getGame(id);
}

async function finishGameAndRecordStats(
  id,
  expectedVersion,
  changes,
  winnerEmail,
  loserEmail,
) {
  if (!winnerEmail || !loserEmail || winnerEmail === loserEmail) {
    throw new Error('Invalid players for finished game');
  }

  return client.withSession(async (session) =>
    session.withTransaction(async () => {
      // Only an active game at the version we read can be finished.
      const gameResult = await gameCollection.updateOne(
        { id, version: expectedVersion, status: 'in-progress' },
        {
          $set: changes,
          $inc: { version: 1 },
        },
        { session },
      );

      if (gameResult.matchedCount === 0) {
        return null;
      }

      const winnerResult = await userCollection.updateOne(
        { email: winnerEmail },
        { $inc: { wins: 1 } },
        { session },
      );
      if (winnerResult.matchedCount !== 1) {
        throw new Error('Winner account not found');
      }

      const loserResult = await userCollection.updateOne(
        { email: loserEmail },
        { $inc: { losses: 1 } },
        { session },
      );
      if (loserResult.matchedCount !== 1) {
        throw new Error('Loser account not found');
      }

      return gameCollection.findOne({ id }, { session });
    }),
  );
}

module.exports = {
  connect,
  getUser,
  getUserByToken,
  addUser,
  updateUser,
  updateUserRemoveAuth,
  getStats,
  getGame,
  getWaitingGames,
  addGame,
  joinGame,
  updateGame,
  finishGameAndRecordStats,
};
