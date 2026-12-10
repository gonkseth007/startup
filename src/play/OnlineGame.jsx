import React from 'react';
import Button from 'react-bootstrap/Button';
import Board from './board.jsx';
import { parseCoordinate, formatCoordinate, getValidPlacements } from './board.js';
import { shipTypes, pokemonNames } from './ships.js';

async function gameRequest(url, options) {
  const response = await fetch(url, options);
  const body = await response.json();

  if (!response.ok) {
    throw new Error(body.msg || 'Game request failed');
  }
  return body;
}

const pokemonSpriteCacheKey = 'battleshipPokemonArtworkUrls-v2';

function readPokemonSpriteCache() {
  try {
    return JSON.parse(localStorage.getItem(pokemonSpriteCacheKey) || '{}');
  } catch {
    return {};
  }
}

export default function OnlineGame({ gameId, userName, onReturnToLobby }) {
  const [game, setGame] = React.useState(null);
  const [error, setError] = React.useState('');
  const [startText, setStartText] = React.useState('');
  const [endText, setEndText] = React.useState('');
  const [guess, setGuess] = React.useState('');
  const [showOwnBoardBriefly, setShowOwnBoardBriefly] = React.useState(false);
  const [message, setMessage] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const seenMove = React.useRef(null);
  const displayTimer = React.useRef(null);

  const [pokemonSprites, setPokemonSprites] =
    React.useState(readPokemonSpriteCache);

  React.useEffect(() => {
    let cancelled = false;

    async function loadPokemonSprites() {
      const cached = readPokemonSpriteCache();
      const missing = pokemonNames.filter((name) => !cached[name]);

      const results = await Promise.allSettled(missing.map(async (name) => {
        const response = await fetch(`https://pokeapi.co/api/v2/pokemon/${name}`);
        if (!response.ok) throw new Error(`Could not load ${name}`);

        const pokemon = await response.json();
        const url =
          pokemon.sprites?.other?.['official-artwork']?.front_default ||
          pokemon.sprites?.front_default;

        if (!url) throw new Error(`No artwork for ${name}`);
        return [name, url];
      }));

      const sprites = { ...cached };
      for (const result of results) {
        if (result.status === 'fulfilled') {
          const [name, url] = result.value;
          sprites[name] = url;
        }
      }

      try {
        localStorage.setItem(pokemonSpriteCacheKey, JSON.stringify(sprites));
      } catch {
        // Artwork still works for this session.
      }

      if (!cancelled) setPokemonSprites(sprites);
    }

    loadPokemonSprites();
    return () => { cancelled = true; };
  }, []);

  const refreshGame = React.useCallback(async () => {
    const next = await gameRequest(`/api/games/${encodeURIComponent(gameId)}`);
    const role = next.hostPlayer.userName === userName ? 'host' : 'guest';

    if (next.lastMove && seenMove.current !== next.lastMove.number) {
      seenMove.current = next.lastMove.number;
      const move = next.lastMove;

      if (move.kind === 'surrender') {
        setMessage(move.byRole === role
          ? 'You surrendered.'
          : 'Your opponent surrendered.');
      } else {
        const coordinate = formatCoordinate({ row: move.row, col: move.col });
        setMessage(move.byRole === role
          ? `You guessed ${coordinate} — ${move.result}!`
          : `Opponent guessed ${coordinate} — ${move.result}!`);

        if (move.byRole !== role) {
          setShowOwnBoardBriefly(true);
          clearTimeout(displayTimer.current);
          displayTimer.current = setTimeout(() => {
            setShowOwnBoardBriefly(false);
          }, 3000);
        }
      }
    }

    setGame(next);
    setError('');
  }, [gameId, userName]);

  React.useEffect(() => {
    refreshGame().catch((err) => setError(err.message));

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(`${protocol}//${window.location.host}/ws`);

    function handleMessage(event) {
      try {
        const notice = JSON.parse(event.data);
        if (notice.type === 'gameChanged' && notice.gameId === gameId) {
          refreshGame().catch((err) => setError(err.message));
        }
      } catch {
        // Ignore unrelated messages.
      }
    }

    socket.addEventListener('message', handleMessage);
    socket.addEventListener('open', refreshGame);

    return () => {
      socket.removeEventListener('message', handleMessage);
      socket.removeEventListener('open', refreshGame);
      socket.close();
      clearTimeout(displayTimer.current);
    };
  }, [gameId, refreshGame]);

  async function sendAction(path, payload) {
    setBusy(true);
    setError('');

    try {
      const next = await gameRequest(
        `/api/games/${encodeURIComponent(gameId)}/${path}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );
      setGame(next);
      return next;
    } catch (err) {
      setError(err.message);
      refreshGame().catch(() => {});
      return null;
    } finally {
      setBusy(false);
    }
  }

  if (!game) {
    return <div role="status">{error || 'Loading game...'}</div>;
  }

  const role = game.hostPlayer.userName === userName ? 'host' : 'guest';
  const opponentRole = role === 'host' ? 'guest' : 'host';
  const ownBoard = game.boards[role];
  const opponentBoard = game.boards[opponentRole];
  const bothReady = game.ready.host && game.ready.guest;
  const placingShips = !game.ready[role] && game.status !== 'finished';
  const myTurn = bothReady &&
    game.status === 'in-progress' &&
    game.currentTurn === role;

  const selectedShip = shipTypes.find((ship) =>
    !ownBoard.some((row) => row.some((cell) => cell.shipID === ship.id))
  );

  const start = parseCoordinate(startText);
  const placements = start && selectedShip
    ? getValidPlacements(ownBoard, selectedShip, start)
    : [];
  const placement = placements.find(({ end }) =>
    formatCoordinate(end) === endText
  );
  const guessCoordinate = parseCoordinate(guess);
  const canShoot = myTurn &&
    !showOwnBoardBriefly &&
    !!guessCoordinate &&
    opponentBoard[guessCoordinate.row][guessCoordinate.col].shot === null;

  const showingOwnBoard =
    placingShips || !bothReady || showOwnBoardBriefly;
  const visibleBoard = showingOwnBoard ? ownBoard : opponentBoard;
  const opponentName = role === 'host'
    ? game.otherPlayer?.displayName || 'Waiting for opponent'
    : game.hostPlayer.displayName;

  function handleCellClick(row, col) {
    const coordinate = formatCoordinate({ row, col });

    if (placingShips) {
      if (!startText || endText) {
        setStartText(coordinate);
        setEndText('');
      } else {
        setEndText(coordinate);
      }
    } else if (canShoot || (myTurn && !showOwnBoardBriefly)) {
      if (opponentBoard[row][col].shot === null) setGuess(coordinate);
    }
  }

  async function placeSelectedShip() {
    if (!selectedShip || !placement) return;

    const next = await sendAction('ships', {
      shipId: selectedShip.id,
      start,
      end: placement.end,
    });

    if (next) {
      setStartText('');
      setEndText('');
      if (next.ready[role]) setMessage('Fleet ready. Waiting for opponent.');
    }
  }

  async function fireShot() {
    if (!canShoot || busy) return;

    const next = await sendAction('shots', guessCoordinate);
    if (next) {
      setMessage(`You guessed ${guess} — ${next.lastMove.result}!`);
      seenMove.current = next.lastMove.number;
      setGuess('');
    }
  }

  const winnerText = game.winner === role ? 'You won!' : 'You lost.';

  return (
    <div>
      <h3>{game.name}</h3>
      <p>Opponent: {opponentName}</p>
      {error && <p role="alert">{error}</p>}
      {message && <p aria-live="polite">{message}</p>}

      {game.status === 'finished' ? (
        <p>{winnerText}</p>
      ) : placingShips ? (
        <p>Place your {selectedShip?.name} ({selectedShip?.size} squares).</p>
      ) : !bothReady ? (
        <p>Waiting for both fleets to be ready.</p>
      ) : showOwnBoardBriefly ? (
        <p>Your opponent’s move is shown below. Your turn begins shortly.</p>
      ) : (
        <p>{myTurn ? 'Your turn.' : 'Waiting for opponent’s turn.'}</p>
      )}

      <Board
        board={visibleBoard}
        pokemonSprites={pokemonSprites}
        onCellClick={handleCellClick}
        showShips={showingOwnBoard}
        coord1={placingShips && start ? [start.row, start.col] : []}
        coord2={placingShips && placement
          ? [placement.end.row, placement.end.col]
          : []}
        previewCells={placingShips ? placement?.cells || [] : []}
        interactive={placingShips || (myTurn && !showOwnBoardBriefly)}
        rejectShotCells={!placingShips}
      />

      {placingShips && selectedShip && (
        <div>
          <label>
            Start:
            <input
              value={startText}
              onChange={(event) => {
                setStartText(event.target.value.toUpperCase());
                setEndText('');
              }}
              placeholder="A1"
            />
          </label>
          <label>
            End:
            <input
              value={endText}
              onChange={(event) => setEndText(event.target.value.toUpperCase())}
              placeholder="A2"
            />
          </label>
          <Button disabled={!placement || busy} onClick={placeSelectedShip}>
            Place ship
          </Button>
        </div>
      )}

      {!placingShips && bothReady && game.status !== 'finished' && (
        <div>
          <label>
            Guess:
            <input
              value={guess}
              onChange={(event) => setGuess(event.target.value.toUpperCase())}
              placeholder="E10"
            />
          </label>
          <Button disabled={!canShoot || busy} onClick={fireShot}>
            Make Guess
          </Button>
          <Button
            disabled={busy}
            onClick={() => sendAction('surrender', {})}
          >
            Surrender
          </Button>
        </div>
      )}

      {game.status === 'finished' && (
        <Button onClick={onReturnToLobby}>Return to Lobby</Button>
      )}
    </div>
  );
}