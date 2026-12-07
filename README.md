# Dominó Multiplayer (web, rede local)

Jogo de dominó para 2 a 4 jogadores na mesa (com fila de espera para quem chega
depois) no navegador. O servidor roda em Node.js puro,
sem nenhuma dependência externa (nem `npm install` é necessário) e serve tanto a
interface quanto o WebSocket usado para sincronizar as jogadas.

```
node server.js                    # http://localhost:3000 (sem dependências)
docker compose up -d --build      # ou em container, com auto restart
```

Cada jogador abre a página no navegador, um cria a sala e passa o código de 4
caracteres para os outros. Não há cadastro, banco de dados nem contas: o estado
das partidas vive na memória do processo.

---

## Regras do jogo

Variante brasileira do dominó, jogo duplo-seis (28 peças).

### Peças e jogadores

- O baralho tem 28 peças, de `0-0` até `6-6`.
- A mesa aceita de **2 a 4 jogadores**.
- Cada jogador recebe **7 peças**.
- Com 4 jogadores as 28 peças são distribuídas e o **monte fica vazio**.
  Com 2 ou 3 jogadores sobram peças no monte, que podem ser compradas.

### Quem começa

A **primeira partida** da sala começa com quem tem a **carroça de seis** (`6-6`).
As **partidas seguintes** começam com quem **venceu a partida anterior**. Se a carroça de seis estiver no monte (pode acontecer com 2 ou 3 jogadores) ou a partida
anterior terminar empatada, vale a regra antiga: começa a maior carroça; sem carroças, a peça de maior soma; persistindo o empate, o primeiro jogador da mesa.

### Como jogar

1. A primeira peça pode ser qualquer uma da mão; ela define as duas pontas da mesa.
2. Nas jogadas seguintes a peça precisa **casar com uma das pontas** (esquerda ou
   direita). A peça é encaixada com o número igual voltado para a mesa, então o
   `6` de um `4-6` pode ficar para fora.
3. Carroças (`1-1`, `4-4`, ...) são jogadas atravessadas na mesa, como de costume.
4. **É obrigatório jogar** quando existe peça que encaixa.

### Comprar e passar

- Se você não tem peça que encaixe e ainda há peças no monte, é **obrigatório
  comprar**. O monte aparece no canto inferior direito com as peças viradas para
  baixo: você clica na peça que quer puxar e ela vem para a sua mão (virada para
  cima, só você vê o número).
- Compra-se **uma peça por clique**. Se a peça comprada não servir, o monte
  continua aberto e você compra outra; se servir, o monte fecha e é obrigatório
  jogá-la.
- **Comprar tudo de uma vez:** quando **nenhuma** peça do monte encaixa nas pontas
  (por exemplo, quando as 7 peças de um número já têm dono), aparece o botão
  **"Comprar todas"** para você pegar o monte inteiro em um clique — não precisa
  comprar uma a uma só para esvaziá-lo.
- **Passe automático:** se o monte acabou e você não tem jogada, a vez **passa
  sozinha** — não há botão para clicar. Quando uma jogada obriga **todos os outros**
  a passar (um *geral*), a mesa avisa "Geral!" e a vez volta para quem jogou.
- Quem passou volta a poder jogar normalmente assim que alguém colocar uma peça
  nova na mesa.

### Fim da partida

- **Bateu (dominó):** quem ficar sem peças primeiro vence a partida na hora.
- **Jogo fechado:** se todos passarem em sequência (ninguém tem peça que encaixe e
  o monte está vazio), a partida termina e vence quem tiver a **menor soma de
  pontos na mão**. Empate na menor soma encerra a partida sem vencedor.
- **Abandono:** se um jogador sai da mesa no meio da partida, a partida é encerrada
  e a sala volta para a tela de espera, onde o anfitrião pode iniciar outra.

### Contagem de pontos

A soma da mão é a soma dos números das peças que sobraram. É usada para decidir o
vencedor no jogo fechado. A sala mantém um **placar de vitórias** acumulado
(Jogador X venceu Y vezes), exibido no painel lateral e na tela de fim de partida.

### Fila de espera (mais de 4 jogadores)

A mesa tem **4 lugares**, mas a sala aceita mais gente: quem chega depois entra
numa **fila por ordem de chegada** — o primeiro a entrar depois do 4º é o **5º
jogador**, o seguinte é o 6º, e assim por diante. A fila aparece no painel de
jogadores (ex.: `⏳ Fila: 5º Fabio · 6º Davi`) e quem está nela assiste à partida,
sem mão e sem poder jogar.

No fim de cada partida acontece a troca de lugar:

- **Perde quem ficar com a maior contagem de pontos na mão.** Empate na maior
  soma: perde quem tiver mais peças; persistindo, o que se sentou por último. O
  vencedor nunca é o perdedor.
- O perdedor **sai da mesa e vai para o fim da fila**; o **1º da fila senta no
  assento que vagou**. Com 6 na sala, o perdedor fica em 6º, o 6º vira 5º e o 5º
  assume o lugar na mesa.
- Sem ninguém na fila, a mesa continua igual e o perdedor joga a próxima.
- Quem está na fila só volta a jogar quando perder alguém à frente; o anfitrião
  pode iniciar a próxima partida mesmo estando na fila.

### Controles da mesa

- **🔊 Som:** liga/desliga os sinais sonoros (sua vez, jogada, compra, geral,
  vitória). A preferência fica salva no navegador.
- **☰ Painéis:** menu para mostrar/ocultar cada painel individualmente (Monte,
  Placar, Histórico, Chat). Tem o atalho **"🎯 Só tabuleiro + chat"**, que deixa só a
  mesa e o chat para máxima visibilidade, e **"Mostrar tudo"** para restaurar. Cada
  painel também tem um **✕** para ocultar na hora; histórico e chat têm minimizar.
- **Monte de compra:** quando você não tem jogada, uma bandeja **"Compre no monte"**
  aparece centralizada logo acima da sua mão (com seta apontando para ela), bem no
  foco da ação — é só clicar na peça que quer puxar.
- **Mesa que cabe na tela:** a corrente de peças **dobra** como numa mesa de verdade
  (cada fileira vira para o lado contrário) e o tamanho das peças é ajustado
  automaticamente para o jogo inteiro caber **sem rolagem**, mesmo com a janela em
  tela dividida (meia tela) ou no celular.
- **🂠 Virar:** vira as peças da sua mão ao contrário (mostra o verso), para
  ninguém ao seu lado ver os números. **👁 Ocultar** recolhe a mão por completo.
- **Reordenar:** arraste as peças da mão para organizá-las na ordem que preferir.

---

## Hospedagem com Docker (recomendado, com auto restart)

A imagem já embute o Node, o processo roda sem privilégios (`USER node`) e o
Docker reinicia o jogo sozinho se o processo cair. Tudo na porta **3000**.

### 1. Instalar o Docker (se ainda não tiver)

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"   # depois saia e entre de novo na sessão
docker --version && docker compose version
```

### 2. Subir o jogo

```bash
cd ~/domino_web
docker compose up -d --build
```

### 3. Conferir

```bash
docker compose ps                 # deve mostrar "Up ... (healthy)"
curl http://localhost:3000/health # {"ok":true,"rooms":0,...}
docker compose logs -f            # acompanhar o log
```

Acesse de qualquer máquina da rede em `http://<ip-do-servidor>:3000`.

### 4. Comandos do dia a dia

```bash
docker compose restart          # reiniciar
docker compose down             # parar e remover o container
docker compose up -d --build    # aplicar mudanças no código (rebuild)
docker compose logs --tail=50   # últimas linhas do log
```

### 5. Auto restart

O `docker-compose.yml` usa `restart: unless-stopped`: se o processo morrer
(crash, OOM, reboot do host) o Docker sobe o container de novo. O `healthcheck`
consulta `/health` a cada 30s e o status aparece no `docker compose ps`.

O `docker stop` também é limpo: o servidor trata `SIGTERM` e encerra em ~1s, sem
esperar o timeout do Docker.

### 6. Mudar a porta (opcional)

O jogo continua escutando 3000 dentro do container; só a porta publicada muda:

```yaml
    ports:
      - "8080:3000"
```

### 7. Sem docker compose

```bash
docker build -t domino-web .
docker run -d --name domino --restart unless-stopped -p 3000:3000 domino-web
```

---

## Hospedagem sem Docker (Node direto + systemd)

Se preferir rodar o Node direto na máquina, os passos abaixo assumem
Ubuntu/Debian. Em outras distribuições muda só o gerenciador de pacotes.

### 1. Instalar o Node.js (versão 18 ou superior)

```bash
sudo apt update
sudo apt install -y nodejs npm
node --version    # precisa ser >= 18
```

Se a versão do repositório da distribuição for antiga, instale pelo NodeSource:

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
```

### 2. Copiar o projeto para o servidor

```bash
# na sua máquina
scp -r domino_web usuario@192.168.0.10:/home/usuario/

# ou, se o projeto já está no servidor, só entre na pasta
cd ~/domino_web
```

### 3. Subir o servidor

```bash
cd ~/domino_web
node server.js
```

Saída esperada:

```
Dominó rodando em http://localhost:3000
Acesse pelo IP da máquina na rede local, ex.: http://192.168.0.10:3000
```

Não há dependências para instalar: `npm install` não é necessário. O comando
`npm start` faz a mesma coisa que `node server.js`.

### 4. Descobrir o IP da máquina na rede

```bash
hostname -I
```

Use o primeiro endereço (algo como `192.168.0.10`). Os outros jogadores abrem no
navegador:

```
http://192.168.0.10:3000
```

### 5. Liberar a porta no firewall (se estiver ativo)

```bash
sudo ufw allow 3000/tcp
sudo ufw status
```

bloquear a porta novamente

```bash
sudo ufw delete allow 3000/tcp
sudo ufw status
```

### 6. Testar

```bash
curl http://localhost:3000/health
# {"ok":true,"rooms":0,"uptime":12.3}
```

Abra a página em dois navegadores (ou um navegador e o celular na mesma rede),
crie uma sala em um deles e entre com o código no outro.

### 7. Deixar rodando como serviço (systemd)

Para o jogo continuar no ar depois que você fechar o terminal e voltar sozinho
se o processo cair:

```bash
sudo cp deploy/domino.service /etc/systemd/system/domino.service
sudo nano /etc/systemd/system/domino.service   # ajuste User= e WorkingDirectory=
sudo systemctl daemon-reload
sudo systemctl enable --now domino
sudo systemctl status domino
```

Ver logs:

```bash
journalctl -u domino -f
```

O arquivo `deploy/domino.service` já vem pronto; os três campos que você precisa
conferir são `User=` (seu usuário), `WorkingDirectory=` (caminho da pasta do
projeto no servidor) e `ExecStart=` (caminho do executável do Node). Descubra o
caminho do Node com:

```bash
which node
```

Se o Node foi instalado com `nvm`, o binário fica em algo como
`/home/usuario/.nvm/versions/node/v20.11.0/bin/node` — coloque esse caminho no
`ExecStart`, porque serviços do systemd não leem o seu `.bashrc`.

### 8. Trocar porta ou interface

```bash
PORT=8080 node server.js             # outra porta
HOST=127.0.0.1 node server.js        # só aceita conexões da própria máquina
```

No systemd, adicione `Environment=PORT=8080` na seção `[Service]`.

---

## Como usar

1. Todos abrem `http://<ip-do-servidor>:3000`.
2. Um jogador digita o nome e clica em **Criar sala**. Ele vira o anfitrião e
   recebe um código de 4 caracteres.
3. Os demais digitam o nome, clicam em **Entrar em sala**, informam o código e
   clicam em **Entrar**.
4. Quando houver pelo menos 2 jogadores, o anfitrião clica em **Iniciar partida**.
5. Na sua vez, clique na peça que quer jogar. Se ela encaixar nas duas pontas,
   escolha **Esquerda** ou **Direita** nos botões que aparecem embaixo da mesa.
6. Sem jogada possível, o **monte** abre no canto inferior direito com as peças
   viradas para baixo: clique em uma delas para comprar (uma por clique). A peça
   comprada aparece destacada na sua mão e um aviso mostra qual foi.
7. Com o monte vazio e sem jogada, o botão **Passar a vez** aparece no canto
   inferior direito.
8. Ao final, o anfitrião pode clicar em **Nova partida**. Quem perdeu (maior
   contagem na mão) sai da mesa e o 1º da fila assume o lugar — com 4 na sala, a
   mesa continua igual.

O painel da direita mostra o monte, o histórico de jogadas e um chat simples para
combinar as regras da casa.

---

## Estrutura do projeto

```
domino_web/
├── server.js              # HTTP estático + salas + protocolo das jogadas
├── src/
│   ├── game.js            # regras puras (baralho, encaixe, compra, fim de jogo)
│   └── ws.js              # servidor WebSocket (RFC 6455) sem dependências
├── public/
│   ├── index.html         # telas de entrada e de mesa
│   ├── style.css          # visual da mesa e das peças
│   └── app.js             # cliente: WebSocket + renderização
├── test/
│   ├── game.test.js       # testes das regras
│   └── e2e.test.js        # partida completa com clientes WebSocket reais
├── deploy/domino.service  # unit do systemd (hospedagem sem Docker)
├── Dockerfile             # imagem Node 22 alpine, roda como usuário comum
├── docker-compose.yml     # porta 3000 + restart unless-stopped + healthcheck
└── package.json
```

O servidor é a autoridade: o navegador nunca decide se uma jogada é válida, só
envia a intenção. Toda jogada é validada em `src/game.js` e o estado enviado a
cada jogador esconde as mãos dos adversários.

## Testes

```bash
node --test                    # regras + partida ponta a ponta
node --test test/game.test.js  # só as regras
node --test test/e2e.test.js   # só a partida completa

# testar o servidor que já está no ar (container ou não), sem subir outro processo:
DOMINO_URL=http://127.0.0.1:3000 node --test test/e2e.test.js
```

Os testes de regra rodam em qualquer Node 18+. O teste ponta a ponta usa o cliente
WebSocket nativo do Node, que só existe a partir do **Node 22** — em versões mais
antigas ele aparece como `skipped`, não como falha.

O teste ponta a ponta sobe o servidor de verdade em uma porta separada, conecta
quatro clientes WebSocket, joga uma partida completa e confere que a mesa forma
uma cadeia válida, que as 28 peças estão contabilizadas e que todos os clientes
concordam com o resultado. Um segundo teste entra com **6 clientes** para conferir
a fila (5º e 6º) e a troca de lugar no fim da partida.

## Limitações conhecidas

- O estado das salas fica em memória: reiniciar o servidor apaga as salas abertas.
- Não há reconexão: se um jogador recarregar a página no meio da partida, ele
  perde a vaga (a partida em andamento é encerrada).
- Sem HTTPS/WSS: use em rede local confiável. Para expor na internet, coloque um
  proxy reverso (Nginx/Caddy) com TLS na frente.
- Máximo de 4 jogadores **na mesa**; os demais esperam na fila e entram quando
  alguém perde uma partida. O placar de vitórias é acumulado enquanto a sala
  existir; reiniciar o servidor (ou esvaziar a sala) zera o placar.
