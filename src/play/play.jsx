import React, { useState } from 'react';
import './play.css';

import  Lobby  from './lobby.jsx';
import Game from './game.jsx';
import { PlayState } from './playState';

import { useSearchParams } from 'react-router-dom';
import OnlineGame from './OnlineGame.jsx';

const rowLabels = "ABCDEFGHIJ".split("");
const columns = Array.from({ length: 10 }, (_, index) => index + 1);

export function Play(props) {
    const userName = props.userName;

    const [gameState, setInGame] = React.useState(localStorage.getItem('gameState') || 'lobby');
    const currentPlayState = gameState === 'lobby' ? PlayState.InLobby : (gameState === 'setup' ? PlayState.Setup : PlayState.PlayingGame);
    const [playState, setPlayState] = React.useState(currentPlayState);
    const [searchParams, setSearchParams] = useSearchParams();
    const onlineGameId = searchParams.get('game');

    function joinGame(game) {
        if (game.mode === 'online') {
            setSearchParams({ game: game.id });
            return;
        }
        setPlayState(PlayState.Setup);
        localStorage.setItem('gameState', 'setup');
        localStorage.setItem('currentGame', JSON.stringify(game));
    }

    function startGame() {
        setPlayState(PlayState.PlayingGame); 
        localStorage.setItem('gameState', 'play');
    }
    
    function returnToLobby() {
        setSearchParams({});
        localStorage.removeItem('currentGame');
        setPlayState(PlayState.InLobby);
        localStorage.setItem("gameState", "lobby");
    }

    return (
        <main className="container-fluid text-center body-primary">
            {onlineGameId ? (
                <OnlineGame
                    gameId={onlineGameId}
                    userName={userName}
                    onReturnToLobby={returnToLobby}
                />
            ) : (
                <>
                    {playState === PlayState.InLobby && (
                        <Lobby onPlayGame={joinGame} />
                    )}
                    {(playState === PlayState.Setup ||
                    playState === PlayState.PlayingGame) && (
                        <Game
                            playState={playState}
                            onSetupDone={startGame}
                            onReturnToLobby={returnToLobby}
                        />
                    )}
                </>
            )}
        </main>
    );
}