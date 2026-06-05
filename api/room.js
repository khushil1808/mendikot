const crypto = require("node:crypto");

const ROOM_TTL_SECONDS = 60 * 60 * 24;
const TRICK_REVIEW_MS = 3000;
const WINNING_SCORE = 5;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const SUITS = [
  { id: "S", name: "Spades", symbol: "♠", color: "black" },
  { id: "H", name: "Hearts", symbol: "♥", color: "red" },
  { id: "D", name: "Diamonds", symbol: "♦", color: "red" },
  { id: "C", name: "Clubs", symbol: "♣", color: "black" },
];

const RANKS = [
  { id: "2", label: "2", value: 2 },
  { id: "3", label: "3", value: 3 },
  { id: "4", label: "4", value: 4 },
  { id: "5", label: "5", value: 5 },
  { id: "6", label: "6", value: 6 },
  { id: "7", label: "7", value: 7 },
  { id: "8", label: "8", value: 8 },
  { id: "9", label: "9", value: 9 },
  { id: "10", label: "10", value: 10 },
  { id: "J", label: "J", value: 11 },
  { id: "Q", label: "Q", value: 12 },
  { id: "K", label: "K", value: 13 },
  { id: "A", label: "A", value: 14 },
];

const memoryRooms = globalThis.__MENDIKOT_ROOMS || new Map();
globalThis.__MENDIKOT_ROOMS = memoryRooms;

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(payload));
}

async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") return JSON.parse(req.body || "{}");

  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

function hasKv() {
  return Boolean(process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN);
}

function requireStorage() {
  if (!hasKv() && process.env.VERCEL) {
    throw new Error("Vercel KV is not configured. Add KV_REST_API_URL and KV_REST_API_TOKEN.");
  }
}

async function redisCommand(command) {
  const response = await fetch(process.env.KV_REST_API_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.KV_REST_API_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(command),
  });

  const data = await response.json();
  if (!response.ok || data.error) {
    throw new Error(data.error || "Redis request failed.");
  }
  return data.result;
}

async function getRoom(code) {
  const key = roomKey(code);
  if (hasKv()) {
    const result = await redisCommand(["GET", key]);
    return result ? JSON.parse(result) : null;
  }
  return memoryRooms.get(key) || null;
}

async function saveRoom(room) {
  room.updatedAt = Date.now();
  room.revision = (room.revision || 0) + 1;
  const key = roomKey(room.code);
  const value = JSON.stringify(room);

  if (hasKv()) {
    await redisCommand(["SET", key, value, "EX", ROOM_TTL_SECONDS]);
    return;
  }

  memoryRooms.set(key, room);
}

async function deleteRoom(code) {
  const key = roomKey(code);
  if (hasKv()) {
    await redisCommand(["DEL", key]);
    return;
  }

  memoryRooms.delete(key);
}

function roomKey(code) {
  return `mendikot:room:${code}`;
}

function makeCode() {
  let code = "";
  for (let i = 0; i < 5; i += 1) {
    code += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
  }
  return code;
}

function sanitizeName(name) {
  const trimmed = String(name || "").trim().slice(0, 18);
  return trimmed || "Player";
}

function buildDeck() {
  return SUITS.flatMap((suit) =>
    RANKS.map((rank) => ({
      id: `${suit.id}-${rank.id}`,
      suit: suit.id,
      suitName: suit.name,
      symbol: suit.symbol,
      color: suit.color,
      rank: rank.id,
      label: rank.label,
      value: rank.value,
      isTen: rank.id === "10",
    })),
  );
}

function shuffle(cards) {
  const deck = [...cards];
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function sortHand(hand) {
  const suitOrder = { S: 0, H: 1, D: 2, C: 3 };
  return [...hand].sort((a, b) => suitOrder[a.suit] - suitOrder[b.suit] || a.value - b.value);
}

function clockwiseNext(seat) {
  return (seat + 3) % 4;
}

function teamOf(seat) {
  return seat % 2;
}

function playerForId(room, playerId) {
  return room.players.find((player) => player.id === playerId);
}

function playerAtSeat(room, seat) {
  return room.players.find((player) => player.seat === seat);
}

function playerName(room, seat) {
  return playerAtSeat(room, seat)?.name || `Seat ${seat + 1}`;
}

function teamName(room, team) {
  const seats = team === 0 ? [0, 2] : [1, 3];
  return seats.map((seat) => playerName(room, seat)).join(" + ");
}

function logEvent(room, message) {
  room.logs = [message, ...(room.logs || [])].slice(0, 10);
}

function emptyRoundState(room) {
  room.hands = [[], [], [], []];
  room.trick = [];
  room.trickCompleteAt = null;
  room.trumpSuit = null;
  room.trumpRevealed = false;
  room.trumpCutter = null;
  room.hiddenTrump = null;
  room.hider = null;
  room.leader = null;
  room.currentTurn = null;
  room.teamTens = [0, 0];
  room.teamTricks = [0, 0];
  room.lastHandWinnerTeam = null;
  room.lastHandLoserTeam = null;
}

function dealHands(dealer) {
  const deck = shuffle(buildDeck());
  const hands = [[], [], [], []];
  let seat = clockwiseNext(dealer);

  deck.forEach((card) => {
    hands[seat].push(card);
    seat = clockwiseNext(seat);
  });

  return hands.map(sortHand);
}

function startHand(room, dealer) {
  emptyRoundState(room);
  room.round += 1;
  room.dealer = dealer;
  room.hands = dealHands(dealer);

  if (room.mode === "hide") {
    room.phase = "hiding";
    room.hider = clockwiseNext(dealer);
    room.leader = clockwiseNext(room.hider);
    room.currentTurn = room.hider;
    logEvent(room, `${playerName(room, dealer)} shuffled and dealt.`);
    logEvent(room, `${playerName(room, room.hider)} hides trump. ${playerName(room, room.leader)} starts after.`);
    return;
  }

  room.phase = "playing";
  room.leader = clockwiseNext(dealer);
  room.currentTurn = room.leader;
  logEvent(room, `${playerName(room, dealer)} shuffled and dealt.`);
  logEvent(room, `${playerName(room, room.leader)} starts.`);
}

function legalCards(room, seat) {
  const hand = room.hands[seat] || [];
  if (!room.trick.length) return hand;

  const ledSuit = room.trick[0].card.suit;
  const suited = hand.filter((card) => card.suit === ledSuit);
  return suited.length ? suited : hand;
}

function getActiveTrump(room) {
  if (room.mode === "cut") return room.trumpSuit;
  return room.trumpRevealed ? room.trumpSuit : null;
}

function beats(room, challenger, currentBest, ledSuit) {
  if (!currentBest) return true;

  const trumpSuit = getActiveTrump(room);
  const challengerTrump = trumpSuit && challenger.suit === trumpSuit;
  const currentTrump = trumpSuit && currentBest.suit === trumpSuit;

  if (challengerTrump && !currentTrump) return true;
  if (!challengerTrump && currentTrump) return false;
  if (challengerTrump && currentTrump) return challenger.value > currentBest.value;
  if (challenger.suit === ledSuit && currentBest.suit !== ledSuit) return true;
  if (challenger.suit === ledSuit && currentBest.suit === ledSuit) return challenger.value > currentBest.value;
  return false;
}

function getCurrentBestPlay(room) {
  if (!room.trick.length) return null;
  const ledSuit = room.trick[0].card.suit;
  return room.trick.reduce((best, play) => (beats(room, play.card, best.card, ledSuit) ? play : best), room.trick[0]);
}

function resolveTrick(room) {
  const winner = getCurrentBestPlay(room);
  const winnerTeam = teamOf(winner.seat);
  const tensWon = room.trick.filter((play) => play.card.isTen).length;

  room.teamTens[winnerTeam] += tensWon;
  room.teamTricks[winnerTeam] += 1;
  logEvent(room, `${playerName(room, winner.seat)} took the trick${tensWon ? ` with ${tensWon} ten${tensWon > 1 ? "s" : ""}` : ""}.`);

  room.trick = [];
  room.trickCompleteAt = null;
  room.leader = winner.seat;
  room.currentTurn = winner.seat;

  if (room.hands.every((hand) => hand.length === 0)) {
    finishHand(room);
  } else {
    room.phase = "playing";
  }
}

function advancePendingTrick(room) {
  if (room.phase !== "trickReview" || !room.trickCompleteAt) return false;
  if (Date.now() - room.trickCompleteAt < TRICK_REVIEW_MS) return false;

  resolveTrick(room);
  return true;
}

async function refreshRoom(room) {
  if (advancePendingTrick(room)) {
    await saveRoom(room);
  }
  return room;
}

function decideHandWinner(room) {
  if (room.teamTens[0] !== room.teamTens[1]) {
    return room.teamTens[0] > room.teamTens[1] ? 0 : 1;
  }

  return room.teamTricks[0] > room.teamTricks[1] ? 0 : 1;
}

function nextDealerOnTeam(previousDealer, loserTeam) {
  let candidate = clockwiseNext(previousDealer);
  for (let i = 0; i < 4; i += 1) {
    if (teamOf(candidate) === loserTeam) return candidate;
    candidate = clockwiseNext(candidate);
  }
  return previousDealer;
}

function finishHand(room) {
  const winnerTeam = decideHandWinner(room);
  const loserTeam = winnerTeam === 0 ? 1 : 0;
  const nextDealer = nextDealerOnTeam(room.dealer, loserTeam);

  room.lastHandWinnerTeam = winnerTeam;
  room.lastHandLoserTeam = loserTeam;
  room.matchScore[winnerTeam] += 1;
  room.dealer = nextDealer;
  room.currentTurn = null;
  room.phase = room.matchScore[winnerTeam] >= WINNING_SCORE ? "matchOver" : "handOver";

  logEvent(room, `${teamName(room, winnerTeam)} won the hand.`);
  logEvent(room, `${teamName(room, loserTeam)} lost, so ${playerName(room, nextDealer)} shuffles next.`);
}

function publicRoom(room, playerId) {
  const player = playerForId(room, playerId);
  const seat = player?.seat ?? null;
  const publicTrumpSuit = room.mode === "hide" ? (room.trumpRevealed ? room.trumpSuit : null) : room.trumpSuit;
  const hiddenTrumpSuit = room.hiddenTrump && (room.hiddenTrump.seat === seat || room.trumpRevealed) ? room.hiddenTrump.suit : null;

  return {
    code: room.code,
    mode: room.mode,
    phase: room.phase,
    revision: room.revision || 0,
    round: room.round,
    ownerSeat: playerForId(room, room.ownerId)?.seat ?? 0,
    isOwner: room.ownerId === playerId,
    playerSeat: seat,
    players: room.players.map((entry) => ({ seat: entry.seat, name: entry.name })),
    teamNames: [teamName(room, 0), teamName(room, 1)],
    matchScore: room.matchScore,
    teamTens: room.teamTens,
    teamTricks: room.teamTricks,
    handCounts: room.hands.map((hand) => hand.length),
    myHand: seat === null ? [] : sortHand(room.hands[seat] || []),
    trick: room.trick,
    trickReviewEndsAt: room.trickCompleteAt ? room.trickCompleteAt + TRICK_REVIEW_MS : null,
    dealer: room.dealer,
    hider: room.hider,
    leader: room.leader,
    currentTurn: room.currentTurn,
    trumpSuit: publicTrumpSuit,
    trumpRevealed: room.trumpRevealed,
    trumpCutter: room.trumpCutter,
    hiddenTrumpSelected: Boolean(room.hiddenTrump),
    hiddenTrumpSuit,
    lastHandWinnerTeam: room.lastHandWinnerTeam,
    lastHandLoserTeam: room.lastHandLoserTeam,
    logs: room.logs || [],
    canStart: room.phase === "lobby" && room.players.length === 4 && room.ownerId === playerId,
    canHide: room.phase === "hiding" && room.currentTurn === seat,
    canPlay: room.phase === "playing" && room.currentTurn === seat,
    canDeal: ["handOver", "matchOver"].includes(room.phase) && room.dealer === seat,
  };
}

async function createRoom(body) {
  requireStorage();

  let code = makeCode();
  for (let i = 0; i < 8 && (await getRoom(code)); i += 1) {
    code = makeCode();
  }

  if (await getRoom(code)) throw new Error("Could not allocate a room code.");

  const playerId = crypto.randomUUID();
  const room = {
    code,
    mode: body.mode === "hide" ? "hide" : "cut",
    phase: "lobby",
    ownerId: playerId,
    players: [{ id: playerId, seat: 0, name: sanitizeName(body.name) }],
    dealer: null,
    hider: null,
    leader: null,
    currentTurn: null,
    round: 0,
    matchScore: [0, 0],
    teamTens: [0, 0],
    teamTricks: [0, 0],
    hands: [[], [], [], []],
    trick: [],
    trickCompleteAt: null,
    trumpSuit: null,
    trumpRevealed: false,
    trumpCutter: null,
    hiddenTrump: null,
    lastHandWinnerTeam: null,
    lastHandLoserTeam: null,
    logs: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    revision: 0,
  };

  logEvent(room, `${room.players[0].name} created ${room.mode === "hide" ? "hide" : "cut"} mode.`);
  await saveRoom(room);
  return { playerId, room: publicRoom(room, playerId) };
}

async function joinRoom(body) {
  const code = String(body.code || "").trim().toUpperCase();
  const room = await getRoom(code);
  if (!room) throw new Error("Room not found.");
  await refreshRoom(room);
  if (room.phase !== "lobby") throw new Error("That room has already started.");

  const existing = body.playerId ? playerForId(room, body.playerId) : null;
  if (existing) {
    return { playerId: existing.id, room: publicRoom(room, existing.id) };
  }

  if (room.players.length >= 4) throw new Error("Room is full.");
  const occupied = new Set(room.players.map((player) => player.seat));
  const seat = [0, 1, 2, 3].find((candidate) => !occupied.has(candidate));
  const playerId = crypto.randomUUID();

  room.players.push({ id: playerId, seat, name: sanitizeName(body.name) });
  room.players.sort((a, b) => a.seat - b.seat);
  logEvent(room, `${playerName(room, seat)} joined.`);
  await saveRoom(room);
  return { playerId, room: publicRoom(room, playerId) };
}

async function getPublicRoom(body) {
  const room = await getRoom(String(body.code || "").trim().toUpperCase());
  if (!room) throw new Error("Room not found.");
  await refreshRoom(room);
  if (!playerForId(room, body.playerId)) throw new Error("You are not seated in this room.");
  return { room: publicRoom(room, body.playerId) };
}

async function startRoom(body) {
  const room = await getRoom(String(body.code || "").trim().toUpperCase());
  if (!room) throw new Error("Room not found.");
  await refreshRoom(room);
  if (room.ownerId !== body.playerId) throw new Error("Only the room creator can start.");
  if (room.phase !== "lobby") throw new Error("Room already started.");
  if (room.players.length !== 4) throw new Error("Four players are required.");

  startHand(room, crypto.randomInt(0, 4));
  await saveRoom(room);
  return { room: publicRoom(room, body.playerId) };
}

async function hideTrump(body) {
  const room = await getRoom(String(body.code || "").trim().toUpperCase());
  if (!room) throw new Error("Room not found.");
  await refreshRoom(room);
  const player = playerForId(room, body.playerId);
  if (!player) throw new Error("You are not seated in this room.");
  if (room.phase !== "hiding" || room.currentTurn !== player.seat) throw new Error("It is not your hide.");

  const card = room.hands[player.seat].find((entry) => entry.id === body.cardId);
  if (!card) throw new Error("Card not found.");

  room.hiddenTrump = { seat: player.seat, cardId: card.id, suit: card.suit };
  room.trumpSuit = card.suit;
  room.trumpRevealed = false;
  room.phase = "playing";
  room.currentTurn = room.leader;
  logEvent(room, `${player.name} hid trump.`);
  logEvent(room, `${playerName(room, room.leader)} starts.`);
  await saveRoom(room);
  return { room: publicRoom(room, body.playerId) };
}

async function playCard(body) {
  const room = await getRoom(String(body.code || "").trim().toUpperCase());
  if (!room) throw new Error("Room not found.");
  await refreshRoom(room);
  const player = playerForId(room, body.playerId);
  if (!player) throw new Error("You are not seated in this room.");
  if (room.phase !== "playing" || room.currentTurn !== player.seat) throw new Error("It is not your turn.");

  const hand = room.hands[player.seat];
  const cardIndex = hand.findIndex((entry) => entry.id === body.cardId);
  if (cardIndex < 0) throw new Error("Card not found.");

  const card = hand[cardIndex];
  const isLegal = legalCards(room, player.seat).some((entry) => entry.id === card.id);
  if (!isLegal) throw new Error("You must follow suit.");

  const ledSuit = room.trick[0]?.card.suit;
  hand.splice(cardIndex, 1);

  if (ledSuit && card.suit !== ledSuit) {
    if (room.mode === "cut" && !room.trumpSuit) {
      room.trumpSuit = card.suit;
      room.trumpRevealed = true;
      room.trumpCutter = player.seat;
      logEvent(room, `${player.name} cut ${card.suitName}.`);
    }

    if (room.mode === "hide" && room.hiddenTrump && !room.trumpRevealed) {
      room.trumpRevealed = true;
      logEvent(room, `Trump opened as ${SUITS.find((suit) => suit.id === room.trumpSuit).name}.`);
    }
  }

  room.trick.push({ seat: player.seat, card });
  logEvent(room, `${player.name} played ${card.label}${card.symbol}.`);

  if (room.trick.length === 4) {
    room.phase = "trickReview";
    room.currentTurn = null;
    room.trickCompleteAt = Date.now();
  } else {
    room.currentTurn = clockwiseNext(player.seat);
  }

  await saveRoom(room);
  return { room: publicRoom(room, body.playerId) };
}

async function nextDeal(body) {
  const room = await getRoom(String(body.code || "").trim().toUpperCase());
  if (!room) throw new Error("Room not found.");
  await refreshRoom(room);
  const player = playerForId(room, body.playerId);
  if (!player) throw new Error("You are not seated in this room.");
  if (!["handOver", "matchOver"].includes(room.phase)) throw new Error("The hand is not over yet.");
  if (room.dealer !== player.seat) throw new Error(`${playerName(room, room.dealer)} has to shuffle.`);

  if (room.phase === "matchOver") {
    room.matchScore = [0, 0];
    room.round = 0;
  }

  startHand(room, room.dealer);
  await saveRoom(room);
  return { room: publicRoom(room, body.playerId) };
}

async function leaveRoom(body) {
  const code = String(body.code || "").trim().toUpperCase();
  const room = await getRoom(code);
  if (!room) return { closed: true };

  await refreshRoom(room);
  const player = playerForId(room, body.playerId);
  if (!player) return { closed: true };

  const shouldClose = room.ownerId === body.playerId || room.phase !== "lobby";
  if (shouldClose) {
    await deleteRoom(code);
    return { closed: true };
  }

  room.players = room.players.filter((entry) => entry.id !== body.playerId);
  logEvent(room, `${player.name} left.`);

  if (room.players.length === 0) {
    await deleteRoom(code);
    return { closed: true };
  }

  await saveRoom(room);
  return { closed: false };
}

module.exports = async function handler(req, res) {
  if (req.method === "OPTIONS") {
    res.setHeader("Allow", "POST, OPTIONS");
    return send(res, 204, {});
  }

  if (req.method !== "POST") {
    return send(res, 405, { error: "Use POST." });
  }

  try {
    const body = await readBody(req);
    requireStorage();
    const action = body.action;
    let payload;

    if (action === "create") payload = await createRoom(body);
    else if (action === "join") payload = await joinRoom(body);
    else if (action === "get") payload = await getPublicRoom(body);
    else if (action === "start") payload = await startRoom(body);
    else if (action === "hideTrump") payload = await hideTrump(body);
    else if (action === "playCard") payload = await playCard(body);
    else if (action === "nextDeal") payload = await nextDeal(body);
    else if (action === "leave") payload = await leaveRoom(body);
    else return send(res, 400, { error: "Unknown action." });

    return send(res, 200, payload);
  } catch (error) {
    return send(res, 400, { error: error.message || "Room request failed." });
  }
};
