import React from 'react';
import Button from 'react-bootstrap/Button';

import './lobby.css';
import { createGame } from './game.js';
import { initializeStats } from '../stats/stats.js';

function Lobby(props) {
    const [games, setGames] = React.useState([]);
    const [error, setError] = React.useState('');
    const [busy, setBusy] = React.useState(false);
    const [gameName, setGameName] = React.useState('');
    const [makeNewGame, setMakeNewGame] = React.useState(false);

    const userName = localStorage.getItem("userName");
    const displayName = localStorage.getItem("displayName");
    React.useEffect(() => { initializeStats();}, []);

    const refreshGames = React.useCallback(async () => {
        const response = await fetch('/api/games');
        if (!response.ok) throw new Error('Could not load games');

        setGames(await response.json());
    }, []);

    React.useEffect(() => {
        refreshGames().catch((err) => setError(err.message));

        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const socket = new WebSocket(`${protocol}//${window.location.host}/ws`);
        function handleMessage(event) {
            try {
                const message = JSON.parse(event.data);
                if (message.type === 'lobbyChanged') {
                    refreshGames().catch((err) => setError(err.message));
                }
            } catch {
                // Ignore messages that are not JSON.
            }
        }

        socket.addEventListener('message', handleMessage);

        return () => {
            socket.removeEventListener('message', handleMessage);
            socket.close();
        };
    }, [refreshGames]);

    async function handleJoin(gameID) {
        setError('');
        setBusy(true);

        try {
            const response = await fetch(`/api/games/${encodeURIComponent(gameID)}/join`, {
                method: 'POST',
            });
            const result = await response.json();

            if (!response.ok) {
                throw new Error(result.msg || 'Could not join game');
            }

            props.onPlayGame(result);
        } catch (err) {
            setError(err.message);
            refreshGames().catch(() => {});
        } finally {
            setBusy(false);
        }
    }

    async function handleCreate(name) {
        setError('');
        setBusy(true);

        try {
            const response = await fetch('/api/games', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: name.trim() }),
            });
            const result = await response.json();

            if (!response.ok) {
                throw new Error(result.msg || 'Could not create game');
            }

            props.onPlayGame(result);
        } catch (err) {
            setError(err.message);
        } finally {
            setBusy(false);
        }
    }

    function cancelNewGame() {
        setGameName('');
        setMakeNewGame(false);
    }

    function handleOffline() {
        const newGame = createGame("Offline Game", {
            userName: userName,
            displayName: displayName
        });

        newGame.mode = "offline";
        newGame.otherPlayer = {
            userName: "bot",
            displayName: "Bot",
        };
        props.onPlayGame(newGame);
    }

    return (
        <div>
            <h3 className="my-2">Available Games</h3>
            {error && <p role="alert">{error}</p>}
            <table>
                <thead>
                    <tr className="table-row-alt">
                        <th className="game-table-block">Game Name</th>
                        <th className="game-table-block">Host Player</th>
                        <th className="game-table-block">Join Game</th>
                    </tr>
                </thead>
                <tbody>
                    {games.map((game, index) => (
                        <tr
                            key={game.id}
                            className={index % 2 === 0 ? "table-row" : "table-row-alt"}
                        >
                        <td className="game-table-block">{game.name}</td>
                        <td className="game-table-block">{game.hostPlayer.displayName}</td>
                        <td className="game-table-block">
                            <Button
                                variant="primary"
                                onClick={() => handleJoin(game.id)}
                                disabled={busy || game.hostPlayer.userName === userName}
                            >
                            Join
                            </Button>
                        </td>
                        </tr>
                    ))}
                </tbody>
            </table>

            {makeNewGame === true && (
                <div className="input-group my-3 justify-center">
                    <span className="input-group-text">Game Name:</span>
                    <input className="form-control rounded-end" type="text" placeholder="My Game !" value={gameName} onChange={(e) => setGameName(e.target.value)} />
                </div>
            )}
            <div>
                {makeNewGame === true && (
                    <div className="create-button-group">
                        <Button variant='primary' onClick={() => handleCreate(gameName)} disabled={busy || !gameName.trim()}>Finish Creating Game</Button>
                        <Button variant='primary' onClick={() => cancelNewGame()}>Cancel</Button>
                    </div>
                )}
                {makeNewGame === false && (
                    <div className="create-button-group">
                        <Button variant='primary' onClick={() => setMakeNewGame(true)}>Create Online Game</Button>
                        <Button variant='primary' onClick={() => handleOffline()}>Play Offline</Button>
                    </div>
                )}
            </div>
        </div>
    );
}

export default Lobby;