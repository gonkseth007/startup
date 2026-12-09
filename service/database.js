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

async function incrementStat(userId, outcome) {
  const statField = outcome === 'win' ? 'wins' : 'losses';
  await userCollection.updateOne(
    { _id: userId },
    { $inc: { [statField]: 1 } },
  );
  return userCollection.findOne({ _id: userId });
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
    { $set: { otherPlayer: player, status: 'in-progress' } }
  );

  if (result.matchedCount === 0) return null;
  return getGame(id);
}

function getGame(id) {
  return gameCollection.findOne({ id });
}

module.exports = {
  connect,
  getUser,
  getUserByToken,
  addUser,
  updateUser,
  updateUserRemoveAuth,
  incrementStat,
  getStats,
  getGame,
  getWaitingGames,
  addGame,
  joinGame
};
