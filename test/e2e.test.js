// Teste ponta a ponta: sobe o servidor de verdade e joga uma partida completa
// com 4 clientes WebSocket reais.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Com DOMINO_URL definido, o teste roda contra um servidor já no ar (ex.: o
// container em http://127.0.0.1:3000) em vez de subir um processo local.
const EXTERNAL_URL = process.env.DOMINO_URL || '';
// O cliente WebSocket global só existe a partir do Node 22.
const SEM_WS = typeof WebSocket === 'undefined'
  ? 'Node 22+ é necessário para o cliente WebSocket usado neste teste'
  : false;
const ROOT = path.join(__dirname, '..');
const PORT = 3456;
const WS_URL = EXTERNAL_URL ? EXTERNAL_URL.replace(/^http/, 'ws') : `ws://127.0.0.1:${PORT}`;

function startServer() {
  if (EXTERNAL_URL) return Promise.resolve(null);
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('servidor não subiu')), 8000);
    child.stdout.on('data', (buf) => {
      if (buf.toString().includes('Dominó rodando')) {
        clearTimeout(timer);
        resolve(child);
      }
    });
    child.stderr.on('data', (b) => process.stderr.write(b));
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`servidor saiu com ${code}`)); });
  });
}

class Client {
  constructor(name) {
    this.name = name;
    this.state = null;
    this.room = null;
    this.errors = [];
    this.ws = new WebSocket(WS_URL);
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res);
      this.ws.addEventListener('error', rej);
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'joined') { this.joined = msg; this.room = msg.code; }
      if (msg.type === 'state') { this.state = msg.game; this.roomState = msg.room; }
      if (msg.type === 'error') this.errors.push(msg.message);
      if (this.onMessage) this.onMessage(msg);
    });
  }
  send(obj) { this.ws.send(JSON.stringify(obj)); }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Sobe um servidor próprio para o teste, ou reaproveita o de DOMINO_URL.
async function boot(t) {
  const server = await startServer();
  if (server) t.after(() => server.kill('SIGKILL'));
}

async function waitFor(fn, label, timeout = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (fn()) return;
    await wait(20);
  }
  throw new Error(`timeout esperando: ${label}`);
}

function legalSides(game, tile) {
  if (!game.ends) return ['right'];
  const [a, b] = tile;
  const sides = [];
  if (a === game.ends.left || b === game.ends.left) sides.push('left');
  if (a === game.ends.right || b === game.ends.right) sides.push('right');
  return sides;
}

test('4 jogadores entram na mesma sala e terminam uma partida', { skip: SEM_WS }, async (t) => {
  await boot(t);

  const clients = ['Ana', 'Bruno', 'Carla', 'Davi'].map((n) => new Client(n));
  await Promise.all(clients.map((c) => c.ready));

  // Anfitriã cria a sala.
  clients[0].send({ type: 'join', name: 'Ana', room: '' });
  await waitFor(() => clients[0].joined, 'sala criada');
  const code = clients[0].joined.code;
  assert.match(code, /^[A-Z0-9]{4}$/);

  // Os outros entram pelo código.
  for (let i = 1; i < clients.length; i++) {
    clients[i].send({ type: 'join', name: clients[i].name, room: code });
  }
  await waitFor(() => clients.every((c) => c.room === code), 'todos na sala');
  await waitFor(() => clients[0].roomState?.players.length === 4, '4 jogadores listados');
  assert.equal(clients[0].roomState.players.length, 4);

  // Só o anfitrião pode iniciar: um não-anfitrião tenta e recebe erro.
  clients[1].send({ type: 'start' });
  await waitFor(() => clients[1].errors.length > 0, 'erro para não-anfitrião');
  assert.match(clients[1].errors[0], /anfitrião/);

  // Anfitriã inicia.
  clients[0].send({ type: 'start' });
  await waitFor(() => clients.every((c) => c.state && c.state.status === 'playing'), 'partida iniciada');

  // Cada cliente vê a própria mão e nenhuma outra.
  for (const c of clients) {
    const mine = c.state.players[c.state.you];
    assert.equal(mine.hand.length, 7);
    for (const p of c.state.players) {
      if (p.seat !== c.state.you) assert.equal(p.hand, null, 'mão alheia deve vir nula');
    }
  }

  // Autoplay: cada um joga quando é a sua vez.
  let moves = 0;
  const tick = async () => {
    for (const c of clients) {
      const g = c.state;
      if (!g || g.status !== 'playing' || g.turn !== g.you) continue;
      const hand = g.players[g.you].hand;
      if (!g.canPlay) {
        if (g.stockCount > 0) { c.send({ type: 'draw', index: 0 }); moves++; }
        else { c.send({ type: 'pass' }); moves++; }
        await wait(15);
        continue;
      }
      const choice = hand
        .map((tile) => ({ tile, sides: legalSides(g, tile) }))
        .find((x) => x.sides.length > 0);
      assert.ok(choice, 'se canPlay é true, alguma peça precisa encaixar');
      c.send({ type: 'play', tile: choice.tile, side: choice.sides[0] });
      moves++;
      await wait(15);
    }
  };

  const start = Date.now();
  while (Date.now() - start < 20000) {
    if (clients.every((c) => c.state?.status === 'finished')) break;
    await tick();
  }

  assert.ok(clients.every((c) => c.state?.status === 'finished'), 'a partida deve terminar');
  assert.ok(moves > 5, `deve haver várias jogadas (foram ${moves})`);

  // Todos os clientes concordam com o resultado e a mesa é consistente.
  const ref = clients[0].state;
  for (const c of clients) {
    assert.equal(c.state.winner, ref.winner);
    assert.equal(c.state.finishReason, ref.finishReason);
    assert.deepEqual(c.state.board, ref.board);
  }

  // A mesa é uma cadeia válida: cada peça encosta na anterior pelo mesmo número.
  for (let i = 1; i < ref.board.length; i++) {
    assert.equal(ref.board[i - 1].right, ref.board[i].left, `encaixe inválido na posição ${i}`);
  }

  // Ninguém ficou com peça a mais que o baralho permite e o monte zerou ou sobrou.
  const totalHands = ref.players.reduce((s, p) => s + p.handCount, 0);
  assert.ok(totalHands + ref.stockCount + ref.board.length === 28, 'as 28 peças devem estar contabilizadas');

  if (ref.finishReason === 'domino') {
    assert.equal(ref.players[ref.winner].handCount, 0);
  }

  // Sem ninguém na fila, a mesa continua igual: o perdedor não sai.
  assert.equal(clients[0].roomState.players.length, 4);
  assert.equal(clients[0].roomState.queue.length, 0);
  assert.equal(ref.rotation, null, 'sem fila não há troca de lugar');

  for (const c of clients) c.close();
  await wait(100);
});

test('sala inexistente devolve erro', { skip: SEM_WS }, async (t) => {
  await boot(t);

  const c = new Client('Zeca');
  await c.ready;
  c.send({ type: 'join', name: 'Zeca', room: 'XXXX' });
  await waitFor(() => c.errors.length > 0, 'erro de sala inexistente');
  assert.match(c.errors[0], /não encontrada/);
  c.close();
  await wait(50);
});

test('2 jogadores compram do monte quando não têm jogada', { skip: SEM_WS }, async (t) => {
  await boot(t);

  const clients = [new Client('Um'), new Client('Dois')];
  await Promise.all(clients.map((c) => c.ready));
  clients[0].send({ type: 'join', name: 'Um', room: '' });
  await waitFor(() => clients[0].joined, 'sala criada');
  clients[1].send({ type: 'join', name: 'Dois', room: clients[0].joined.code });
  await waitFor(() => clients.every((c) => c.room), 'dois na sala');
  clients[0].send({ type: 'start' });
  await waitFor(() => clients.every((c) => c.state?.status === 'playing'), 'partida iniciada');

  // Com 2 jogadores sobram 14 peças no monte.
  assert.equal(clients[0].state.stockCount, 14);

  let minStock = 14;
  let draws = 0;
  const start = Date.now();
  while (Date.now() - start < 20000) {
    if (clients.every((c) => c.state?.status === 'finished')) break;
    for (const c of clients) {
      const g = c.state;
      if (!g || g.status !== 'playing' || g.turn !== g.you) continue;
      minStock = Math.min(minStock, g.stockCount);
      if (!g.canPlay) {
        if (g.stockCount > 0) { c.send({ type: 'draw', index: g.stockCount - 1 }); draws++; }
        else { c.send({ type: 'pass' }); }
      } else {
        const hand = g.players[g.you].hand;
        const choice = hand.map((tile) => ({ tile, sides: legalSides(g, tile) })).find((x) => x.sides.length);
        c.send({ type: 'play', tile: choice.tile, side: choice.sides[0] });
      }
      await wait(15);
    }
  }

  assert.ok(draws > 0, 'alguém precisa ter comprado do monte nesta partida');
  assert.ok(minStock < 14, 'o monte precisa diminuir quando alguém compra');
  assert.ok(clients.every((c) => c.state?.status === 'finished'), 'a partida deve terminar');
  for (const c of clients) {
    assert.equal(c.errors.length, 0, `cliente não deve receber erro: ${c.errors.join(' / ')}`);
    assert.ok(c.state.players.every((p) => p.handCount >= 0));
  }
  const ref = clients[0].state;
  for (let i = 1; i < ref.board.length; i++) {
    assert.equal(ref.board[i - 1].right, ref.board[i].left);
  }
  for (const c of clients) c.close();
  await wait(50);
});

// Fila de espera: com mais de 4 na sala, quem chega depois espera na ordem de
// entrada e entra quando o perdedor (maior contagem na mão) sai da mesa.
test('com 6 na sala, o perdedor sai e o 5º da fila assume a mesa', { skip: SEM_WS }, async (t) => {
  await boot(t);

  const names = ['Ana', 'Bruno', 'Carla', 'Davi', 'Eva', 'Fabio'];
  const clients = names.map((n) => new Client(n));
  await Promise.all(clients.map((c) => c.ready));

  clients[0].send({ type: 'join', name: names[0], room: '' });
  await waitFor(() => clients[0].joined, 'sala criada');
  const code = clients[0].joined.code;
  for (let i = 1; i < clients.length; i++) {
    clients[i].send({ type: 'join', name: names[i], room: code });
  }
  await waitFor(
    () => clients.every((c) => c.roomState && c.roomState.players.length === 4 && c.roomState.queue.length === 2),
    '4 na mesa e 2 na fila',
  );

  // Fila por ordem de entrada: 5º e 6º.
  const lobby = clients[0].roomState;
  assert.deepEqual(lobby.players.map((p) => p.name), names.slice(0, 4), 'os 4 primeiros sentam');
  assert.deepEqual(lobby.queue.map((p) => p.name), ['Eva', 'Fabio'], 'a fila segue a ordem de entrada');
  assert.deepEqual(lobby.queue.map((p) => p.place), [5, 6], 'o 1º da fila é o 5º jogador');
  assert.deepEqual(lobby.queue.map((p) => p.gameSeat), [-1, -1], 'quem está na fila não tem assento');

  // Quem está na fila não joga.
  clients[4].send({ type: 'play', tile: [0, 0], side: 'right' });
  await waitFor(() => clients[4].errors.length > 0, 'fila não pode jogar');
  assert.match(clients[4].errors[0], /fila/);

  clients[0].send({ type: 'start' });
  await waitFor(() => clients.slice(0, 4).every((c) => c.state?.status === 'playing'), 'partida iniciada');
  // A fila recebe o estado, mas sem mão (you = -1).
  assert.ok(clients.slice(4).every((c) => c.state.you === -1), 'a fila assiste sem mão');

  // Autoplay apenas de quem está na mesa.
  const seatedClients = clients.slice(0, 4);
  const start = Date.now();
  while (Date.now() - start < 20000) {
    if (seatedClients.every((c) => c.state?.status === 'finished')) break;
    for (const c of seatedClients) {
      const g = c.state;
      if (!g || g.status !== 'playing' || g.turn !== g.you) continue;
      if (!g.canPlay) {
        if (g.stockCount > 0) c.send({ type: 'draw', index: 0 });
        else c.send({ type: 'pass' });
        await wait(15);
        continue;
      }
      const hand = g.players[g.you].hand;
      const choice = hand.map((tile) => ({ tile, sides: legalSides(g, tile) })).find((x) => x.sides.length);
      assert.ok(choice, 'se canPlay é true, alguma peça precisa encaixar');
      c.send({ type: 'play', tile: choice.tile, side: choice.sides[0] });
      await wait(15);
    }
  }
  await waitFor(() => clients.every((c) => c.state?.status === 'finished'), 'partida encerrada');

  // Perdedor pela regra: maior contagem na mão (o vencedor nunca perde).
  const g = clients[0].state;
  const candidates = g.players.map((p, i) => i).filter((i) => i !== g.winner);
  const loserSeat = candidates.reduce((worst, i) => {
    const d = g.players[i].handSum - g.players[worst].handSum
      || g.players[i].handCount - g.players[worst].handCount
      || i - worst;
    return d > 0 ? i : worst;
  }, candidates[0]);
  const loserName = g.players[loserSeat].id;
  assert.equal(g.loser, loserSeat, 'o servidor aponta o mesmo perdedor da regra');
  assert.equal(g.players[loserSeat].handSum, Math.max(...candidates.map((i) => g.players[i].handSum)));

  // Troca de lugar: perdedor para o fim da fila, o 5º senta no lugar dele.
  const room = clients[0].roomState;
  assert.equal(room.players.length, 4, 'a mesa continua com 4');
  assert.equal(room.queue.length, 2, 'a fila continua com 2');
  assert.equal(room.queue[0].name, 'Fabio', 'o 6º vira 5º');
  assert.equal(room.queue[0].place, 5);
  assert.equal(room.queue[1].name, loserName, 'o perdedor fica em 6º na fila');
  assert.equal(room.queue[1].place, 6);
  const entrou = room.players.find((p) => p.name === 'Eva');
  assert.ok(entrou, 'o 5º da fila assume o lugar na mesa');
  assert.equal(entrou.seat, loserSeat, 'assume exatamente o assento vago');
  assert.deepEqual(g.rotation, {
    loser: loserName,
    loserPoints: g.players[loserSeat].handSum,
    incoming: 'Eva',
  });

  // Quem perdeu continua vendo a própria mão final; quem só esperava não vê mão.
  const loserClient = clients.find((c) => c.name === loserName);
  assert.equal(loserClient.state.you, loserSeat);
  assert.equal(loserClient.state.players[loserSeat].hand.length, g.players[loserSeat].handCount);
  assert.equal(clients[5].state.you, -1, 'o 6º da fila segue sem mão');

  // Placar não perde as vitórias de quem saiu da mesa.
  assert.equal(room.scores.length, 6, 'o placar lista todos os da sala');

  // O anfitrião pode ter perdido e ido para a fila: mesmo assim ele inicia a
  // próxima partida (verificado logo abaixo).
  const hostNaMesa = room.players.some((p) => p.id === clients[0].joined.playerId);
  t.diagnostic(`anfitrião após a troca: ${hostNaMesa ? 'na mesa' : 'na fila (perdeu)'}`);

  // Próxima partida já começa com a mesa nova.
  clients[0].send({ type: 'start' });
  await waitFor(() => clients.every((c) => c.state?.status === 'playing'), 'segunda partida');
  const seatedNow = clients[0].roomState.players.map((p) => p.name).sort();
  const esperado = [...names.slice(0, 4).filter((n) => n !== loserName), 'Eva'].sort();
  assert.deepEqual(seatedNow, esperado, 'o perdedor deu lugar ao 5º da fila');
  for (const c of clients) {
    if (c.state.you >= 0) assert.equal(c.state.players[c.state.you].hand.length, 7, `${c.name} deve ter 7 peças`);
    else assert.equal(c.state.you, -1);
  }

  for (const c of clients) c.close();
  await wait(50);
});
