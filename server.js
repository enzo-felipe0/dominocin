// Servidor HTTP + WebSocket do jogo de dominó.
// Serve os arquivos de public/ e mantém as salas em memória.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { attachWebSocketServer } from './src/ws.js';
import {
  createGame, playTile, drawTile, drawAllStock, passTurn, viewFor, handSums,
  loserIndex, pushLog, MIN_PLAYERS, MAX_PLAYERS, legalPlacements,
} from './src/game.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const rooms = new Map(); // code -> room

function makeRoomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = Array.from({ length: 4 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function sanitizeName(raw) {
  const name = String(raw ?? '').trim().replace(/\s+/g, ' ').slice(0, 20);
  return name || 'Jogador';
}

function publicRoom(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    status: room.game ? room.game.status : 'lobby',
    players: room.players.map((p) => ({
      id: p.id, name: p.name, connected: p.connected, seat: p.seat, gameSeat: seatOf(room, p),
    })),
    // Fila de espera na ordem de chegada: o 1º da fila é o 5º jogador da sala.
    queue: room.queue.map((p, i) => ({
      id: p.id, name: p.name, connected: p.connected, place: MAX_PLAYERS + i + 1, gameSeat: seatOf(room, p),
    })),
    maxPlayers: MAX_PLAYERS,
    minPlayers: MIN_PLAYERS,
    // Placar de vitórias por nome, acumulado durante a vida da sala (inclui quem
    // está na fila: sair da mesa não apaga as vitórias).
    scores: everyone(room).map((p) => ({ name: p.name, wins: room.scores[p.name] || 0 })),
    lastWinner: room.lastWinnerName || null,
  };
}

/**
 * Assento que o jogador ocupava na partida em curso/recém-terminada. No fim da
 * partida a troca de lugar muda os assentos da sala, então a visão final é
 * montada por este mapa (e não por player.seat) para cada um ver a mão certa.
 */
function seatOf(room, player) {
  const map = room.gameSeats;
  if (!map || !map.has(player.id)) return -1;
  return map.get(player.id);
}

// Contabiliza a vitória uma única vez quando a partida termina.
function countResult(room) {
  const g = room.game;
  if (!g || g.status !== 'finished' || g.counted) return;
  g.counted = true;
  if (g.winner !== null) {
    // O nome vem da própria partida: no fim dela os assentos da sala já podem
    // ter mudado (troca de lugar), então room.players[seat] não serve.
    const name = g.players[g.winner]?.id;
    if (name) {
      room.scores[name] = (room.scores[name] || 0) + 1;
      room.lastWinnerName = name;
    }
  }
}

/**
 * Troca de lugar no fim da partida: perde quem ficou com a maior contagem na
 * mão. O perdedor sai da mesa e vai para o FIM da fila; o primeiro da fila
 * assume o assento vago.
 *
 * Com 6 na sala (4 na mesa + 5º e 6º na fila), o perdedor fica em 6º, o 6º vira
 * 5º e o 5º senta — exatamente o que a rotação FIFO faz. Sem ninguém na fila a
 * mesa continua igual, pois não há quem entrar.
 */
function rotateAfterGame(room) {
  const g = room.game;
  if (!g || g.status !== 'finished' || g.rotated) return;
  g.rotated = true; // uma troca por partida

  const seat = loserIndex(g);
  const loser = seat === null ? null : room.players.find((p) => p.seat === seat);
  const incoming = room.queue[0];
  if (!loser || !incoming) return;

  const points = handSums(g)[seat];
  // Perdedor para o fim da fila...
  room.players = room.players.filter((p) => p !== loser);
  loser.spectator = true;
  loser.seat = -1;
  room.queue.push(loser);
  // ...e o primeiro da fila senta no lugar que vagou.
  room.queue.shift();
  incoming.spectator = false;
  incoming.seat = seat;
  room.players.push(incoming);
  room.players.sort((a, b) => a.seat - b.seat);

  g.rotation = { loser: loser.name, loserPoints: points, incoming: incoming.name };
  pushLog(g, `${loser.name} perdeu (${points} pontos na mão) e saiu da mesa.`);
  pushLog(g, `${incoming.name} entrou no lugar de ${loser.name}.`);
  for (const p of everyone(room)) {
    sendTo(p, {
      type: 'chat',
      from: 'Sistema',
      text: `${loser.name} perdeu com ${points} pontos e deu lugar a ${incoming.name}.`,
      at: Date.now(),
    });
  }
}

function broadcast(room) {
  countResult(room);
  rotateAfterGame(room);
  for (const p of everyone(room)) {
    if (!p.connected || !p.client) continue;
    p.client.send({
      type: 'state',
      room: publicRoom(room),
      game: room.game ? viewFor(room.game, seatOf(room, p)) : null,
      spectator: p.spectator,
    });
  }
}

function everyone(room) {
  return [...room.players, ...room.queue];
}

// Fora de partida, a fila ocupa os assentos livres (ordem de chegada).
function seatFromQueue(room) {
  if (room.game && room.game.status === 'playing') return;
  while (room.queue.length > 0) {
    const seat = nextSeat(room);
    if (seat === -1) break;
    const p = room.queue.shift();
    p.spectator = false;
    p.seat = seat;
    room.players.push(p);
    for (const o of everyone(room)) sendTo(o, { type: 'chat', from: 'Sistema', text: `${p.name} sentou à mesa.`, at: Date.now() });
  }
}

function sendTo(player, msg) {
  if (player.connected && player.client) player.client.send(msg);
}

function errorTo(player, message) {
  sendTo(player, { type: 'error', message });
}

function findPlayerByToken(room, token) {
  return room.players.find((p) => p.token === token);
}

function nextSeat(room) {
  for (let seat = 0; seat < MAX_PLAYERS; seat++) {
    if (!room.players.some((p) => p.seat === seat)) return seat;
  }
  return -1;
}

function startGame(room) {
  seatFromQueue(room);
  if (room.players.length < MIN_PLAYERS) {
    throw new Error(`São necessários ao menos ${MIN_PLAYERS} jogadores.`);
  }
  if (room.players.length > MAX_PLAYERS) throw new Error('Mesa cheia.');
  // Ordena os jogadores por assento para que o índice da mão case com a ordem.
  room.players.sort((a, b) => a.seat - b.seat);
  room.players.forEach((p, i) => { p.seat = i; });

  // Ordem de abertura: a 1ª partida começa com a carroça de seis; as seguintes,
  // com quem venceu a anterior (se ainda estiver na mesa).
  const options = {};
  const prevWinnerSeat = room.lastWinnerName
    ? room.players.findIndex((p) => p.name === room.lastWinnerName)
    : -1;
  if (prevWinnerSeat >= 0) options.starterSeat = prevWinnerSeat;
  else options.preferDoubleSix = true;

  room.game = createGame(room.players.map((p) => p.name), Math.random, options);
  // Assento de cada jogador nesta partida: a visão final usa este mapa porque a
  // troca de lugar no fim da partida muda os assentos da sala.
  room.gameSeats = new Map(room.players.map((p, i) => [p.id, i]));
  broadcast(room);
}

function handleMessage(player, raw) {
  const room = player.room;
  let msg;
  const GAME_ACTIONS = ['start', 'play', 'draw', 'drawAll', 'pass'];
  try {
    msg = JSON.parse(raw);
  } catch {
    return errorTo(player, 'Mensagem inválida.');
  }
  if (!msg || typeof msg.type !== 'string') return errorTo(player, 'Mensagem inválida.');
  // Quem está na fila não joga. Exceção: o anfitrião pode iniciar a partida
  // mesmo estando na fila (ele pode ter perdido e ido para o fim dela).
  const hostStarting = msg.type === 'start' && room.hostId === player.id;
  if (player.spectator && GAME_ACTIONS.includes(msg.type) && !hostStarting) {
    return errorTo(player, 'Você está na fila: aguarde o fim da partida para entrar na mesa.');
  }

  switch (msg.type) {
    case 'ping':
      sendTo(player, { type: 'pong' });
      return;

    case 'start': {
      if (room.hostId !== player.id) return errorTo(player, 'Só o anfitrião pode iniciar a partida.');
      if (room.game && room.game.status === 'playing') return errorTo(player, 'A partida já está em andamento.');
      try {
        startGame(room);
      } catch (err) {
        errorTo(player, err.message);
      }
      return;
    }

    case 'play': {
      if (!room.game) return errorTo(player, 'A partida ainda não começou.');
      const tile = Array.isArray(msg.tile) ? [Number(msg.tile[0]), Number(msg.tile[1])] : null;
      if (!tile || tile.some((n) => !Number.isInteger(n) || n < 0 || n > 6)) {
        return errorTo(player, 'Peça inválida.');
      }
      const side = msg.side === 'left' ? 'left' : 'right';
      try {
        // Se o cliente não escolheu o lado, deduz pela única jogada legal.
        const placements = legalPlacements(room.game, tile);
        const chosen = placements.length === 1 ? placements[0].side : side;
        playTile(room.game, player.seat, tile, chosen);
        broadcast(room);
      } catch (err) {
        errorTo(player, err.message);
      }
      return;
    }

    case 'draw': {
      if (!room.game) return errorTo(player, 'A partida ainda não começou.');
      const index = Number.isInteger(msg.index) ? msg.index : 0;
      try {
        drawTile(room.game, player.seat, index);
        broadcast(room);
      } catch (err) {
        errorTo(player, err.message);
      }
      return;
    }

    case 'drawAll': {
      if (!room.game) return errorTo(player, 'A partida ainda não começou.');
      try {
        drawAllStock(room.game, player.seat);
        broadcast(room);
      } catch (err) {
        errorTo(player, err.message);
      }
      return;
    }

    case 'pass': {
      if (!room.game) return errorTo(player, 'A partida ainda não começou.');
      try {
        passTurn(room.game, player.seat);
        broadcast(room);
      } catch (err) {
        errorTo(player, err.message);
      }
      return;
    }

    case 'chat': {
      const text = String(msg.text ?? '').slice(0, 200).trim();
      if (!text) return;
      const out = { type: 'chat', from: player.name, fromId: player.id, text, at: Date.now() };
      for (const p of everyone(room)) sendTo(p, out);
      return;
    }

    case 'leave':
      leaveRoom(player);
      sendTo(player, { type: 'left' });
      return;

    default:
      return errorTo(player, 'Ação desconhecida.');
  }
}

function leaveRoom(player) {
  const room = player.room;
  if (!room) return;
  if (player.spectator) {
    room.queue = room.queue.filter((p) => p !== player);
    player.room = null;
    if (room.players.length === 0 && room.queue.length === 0) rooms.delete(room.code);
    else broadcast(room);
    return;
  }
  const wasPlaying = room.game && room.game.status === 'playing';
  room.players = room.players.filter((p) => p !== player);
  player.room = null;

  if (room.players.length === 0 && room.queue.length === 0) {
    rooms.delete(room.code);
    return;
  }
  // Abandono no meio da partida: encerra e volta para a sala de espera, para
  // não deixar mãos/índices inconsistentes.
  if (wasPlaying) {
    room.game = null;
    room.gameSeats = null;
    for (const p of room.players) {
      if (p.connected) sendTo(p, { type: 'chat', from: 'Sistema', text: `${player.name} saiu da mesa. A partida foi encerrada.`, at: Date.now() });
    }
  }
  // Reindexa assentos para manter os índices consistentes.
  room.players.sort((a, b) => a.seat - b.seat);
  room.players.forEach((p, i) => { p.seat = i; });
  seatFromQueue(room);
  if (room.hostId === player.id) {
    const nextHost = room.players.find((p) => p.connected) || room.players[0];
    room.hostId = nextHost.id;
  }
  broadcast(room);
}

function joinRoom(client, msg) {
  const name = sanitizeName(msg.name);
  const requested = String(msg.room ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  let room;

  if (requested) {
    room = rooms.get(requested);
    if (!room) {
      client.send({ type: 'error', message: `Sala ${requested} não encontrada.` });
      return;
    }
  } else {
    const code = makeRoomCode();
    room = { code, hostId: null, players: [], queue: [], game: null, gameSeats: null, scores: {}, lastWinnerName: null, createdAt: Date.now() };
    rooms.set(code, room);
  }

  // Mesa cheia ou partida em andamento: entra no FIM da fila, na ordem de
  // chegada (o 1º da fila é o 5º jogador da sala).
  const seat = nextSeat(room);
  const spectator = seat === -1 || Boolean(room.game && room.game.status === 'playing');

  const chave = newKey();
  const player = {
    id: chave.slice(0, 8),
    token: chave,
    name,
    seat: spectator ? -1 : seat,
    spectator,
    connected: true,
    client,
    room,
  };
  if (spectator) room.queue.push(player);
  else room.players.push(player);
  if (!room.hostId) room.hostId = player.id;
  client.player = player;

  client.send({ type: 'joined', code: room.code, token: chave, playerId: player.id, name, spectator });
  broadcast(room);
}

function newKey() {
  return Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size, uptime: process.uptime() }));
    return;
  }
  if (url.pathname === '/api/rooms') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify([...rooms.values()].map(publicRoom)));
    return;
  }

  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const filePath = path.join(PUBLIC_DIR, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
});

attachWebSocketServer(server, (client) => {
  client.onmessage = (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.type === 'join') {
      if (client.player) return;
      joinRoom(client, msg);
      return;
    }
    if (!client.player) {
      client.send({ type: 'error', message: 'Entre em uma sala primeiro.' });
      return;
    }
    handleMessage(client.player, raw);
  };

  client.onclose = () => {
    const player = client.player;
    if (!player) return;
    player.connected = false;
    player.client = null;
    // Sem reconexão: remove o jogador da sala.
    leaveRoom(player);
  };
});

server.listen(PORT, HOST, () => {
  console.log(`Dominó rodando em http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  console.log(`Acesse pelo IP da máquina na rede local, ex.: http://192.168.0.10:${PORT}`);
});

// Encerramento limpo: em container, o processo é PID 1 e sinais como SIGTERM só
// são tratados se houver handler explícito (senão o kernel os ignora).
function shutdown(signal) {
  console.log(`Recebido ${signal}, encerrando...`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
