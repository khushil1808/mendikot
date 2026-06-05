const SUITS = [
  { id: "S", name: "Spades", symbol: "♠", color: "black" },
  { id: "H", name: "Hearts", symbol: "♥", color: "red" },
  { id: "D", name: "Diamonds", symbol: "♦", color: "red" },
  { id: "C", name: "Clubs", symbol: "♣", color: "black" },
];

const SEAT_POSITIONS = ["south", "east", "north", "west"];
const TEAM_SEATS = [
  [0, 2],
  [1, 3],
];
const POLL_MS = 1000;

const client = {
  code: null,
  playerId: null,
  room: null,
  busy: false,
  pollTimer: null,
  dismissedRevision: null,
};

const dom = {
  roomGate: document.querySelector("#roomGate"),
  gameShell: document.querySelector("#gameShell"),
  playerName: document.querySelector("#playerName"),
  createRoomBtn: document.querySelector("#createRoomBtn"),
  joinCodeInput: document.querySelector("#joinCodeInput"),
  joinRoomBtn: document.querySelector("#joinRoomBtn"),
  gateMessage: document.querySelector("#gateMessage"),
  roundMeta: document.querySelector("#roundMeta"),
  team0Name: document.querySelector("#team0Name"),
  team1Name: document.querySelector("#team1Name"),
  team0Score: document.querySelector("#team0Score"),
  team1Score: document.querySelector("#team1Score"),
  copyCodeBtn: document.querySelector("#copyCodeBtn"),
  roomCodeLabel: document.querySelector("#roomCodeLabel"),
  dealBtn: document.querySelector("#dealBtn"),
  leaveRoomBtn: document.querySelector("#leaveRoomBtn"),
  leaveRoomLabel: document.querySelector("#leaveRoomLabel"),
  trumpLabel: document.querySelector("#trumpLabel"),
  team0Tens: document.querySelector("#team0Tens"),
  team1Tens: document.querySelector("#team1Tens"),
  team0Tricks: document.querySelector("#team0Tricks"),
  team1Tricks: document.querySelector("#team1Tricks"),
  eventLog: document.querySelector("#eventLog"),
  humanHand: document.querySelector("#humanHand"),
  handHint: document.querySelector("#handHint"),
  legalCount: document.querySelector("#legalCount"),
  roomControls: document.querySelector("#roomControls"),
  startRoomBtn: document.querySelector("#startRoomBtn"),
  dockMessage: document.querySelector("#dockMessage"),
  turnBanner: document.querySelector("#turnBanner"),
  resultModal: document.querySelector("#resultModal"),
  resultBadge: document.querySelector("#resultBadge"),
  resultTitle: document.querySelector("#resultTitle"),
  resultCopy: document.querySelector("#resultCopy"),
  modalTeam0Tens: document.querySelector("#modalTeam0Tens"),
  modalTeam1Tens: document.querySelector("#modalTeam1Tens"),
  modalScore: document.querySelector("#modalScore"),
  nextDealBtn: document.querySelector("#nextDealBtn"),
  closeModalBtn: document.querySelector("#closeModalBtn"),
};

function suitById(id) {
  return SUITS.find((suit) => suit.id === id);
}

function clockwiseNext(seat) {
  return (seat + 3) % 4;
}

function seatTeam(seat) {
  return seat % 2;
}

function playerName(seat) {
  const player = client.room?.players.find((entry) => entry.seat === seat);
  return player?.name ?? `Seat ${seat + 1}`;
}

function currentName() {
  return client.room?.currentTurn === client.room?.playerSeat ? "You" : playerName(client.room?.currentTurn);
}

function getModeLabel(mode) {
  return mode === "hide" ? "Hide mode" : "Cut mode";
}

function visualSeatMap() {
  const south = client.room?.playerSeat ?? 0;
  const west = clockwiseNext(south);
  const north = clockwiseNext(west);
  const east = clockwiseNext(north);
  return { south, west, north, east };
}

function teamName(team) {
  return TEAM_SEATS[team].map((seat) => playerName(seat)).join(" + ");
}

function saveSession() {
  if (!client.code || !client.playerId) return;
  localStorage.setItem("mendikotSession", JSON.stringify({ code: client.code, playerId: client.playerId }));
}

function loadSavedSession() {
  try {
    const params = new URLSearchParams(window.location.search);
    const urlCode = params.get("room");
    const saved = JSON.parse(localStorage.getItem("mendikotSession") || "null");
    if (urlCode && (!saved || saved.code !== urlCode.toUpperCase())) {
      dom.joinCodeInput.value = urlCode.toUpperCase();
      return;
    }

    if (saved?.code && saved?.playerId) {
      client.code = saved.code;
      client.playerId = saved.playerId;
      loadRoom({ quiet: true });
      startPolling();
    }
  } catch {
    localStorage.removeItem("mendikotSession");
  }
}

function setGateMessage(message) {
  dom.gateMessage.textContent = message || "";
}

function setDockMessage(message) {
  dom.dockMessage.textContent = message || "";
}

function resetToGate(message = "") {
  window.clearInterval(client.pollTimer);
  client.code = null;
  client.playerId = null;
  client.room = null;
  client.busy = false;
  client.pollTimer = null;
  client.dismissedRevision = null;
  localStorage.removeItem("mendikotSession");
  history.replaceState(null, "", window.location.pathname);
  render();
  setGateMessage(message);
}

function isSessionError(error) {
  return ["Room not found.", "You are not seated in this room."].includes(error.message);
}

async function api(action, payload = {}) {
  const response = await fetch("/api/room", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, code: client.code, playerId: client.playerId, ...payload }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || "Room request failed.");
  }
  return data;
}

function setBusy(isBusy) {
  client.busy = isBusy;
  dom.createRoomBtn.disabled = isBusy;
  dom.joinRoomBtn.disabled = isBusy;
  dom.startRoomBtn.disabled = isBusy || !client.room?.canStart;
  dom.dealBtn.disabled = isBusy || !client.room?.canDeal;
  dom.leaveRoomBtn.disabled = isBusy || !client.room;
  dom.nextDealBtn.disabled = isBusy || !client.room?.canDeal;
}

function startPolling() {
  window.clearInterval(client.pollTimer);
  client.pollTimer = window.setInterval(() => loadRoom({ quiet: true }), POLL_MS);
}

async function loadRoom(options = {}) {
  if (!client.code || !client.playerId) return;

  try {
    const data = await api("get");
    client.room = data.room;
    render();
  } catch (error) {
    if (isSessionError(error)) {
      resetToGate("Room closed.");
      return;
    }

    if (!options.quiet) setGateMessage(error.message);
  }
}

async function createRoom() {
  const name = dom.playerName.value.trim();
  const mode = document.querySelector("input[name='gameMode']:checked")?.value || "cut";
  setBusy(true);
  setGateMessage("");

  try {
    const data = await api("create", { name, mode });
    client.code = data.room.code;
    client.playerId = data.playerId;
    client.room = data.room;
    client.dismissedRevision = null;
    saveSession();
    history.replaceState(null, "", `?room=${client.code}`);
    render();
    startPolling();
  } catch (error) {
    setGateMessage(error.message);
  } finally {
    setBusy(false);
  }
}

async function joinRoom() {
  const name = dom.playerName.value.trim();
  const code = dom.joinCodeInput.value.trim().toUpperCase();
  setBusy(true);
  setGateMessage("");

  try {
    const data = await api("join", { code, name });
    client.code = data.room.code;
    client.playerId = data.playerId;
    client.room = data.room;
    client.dismissedRevision = null;
    saveSession();
    history.replaceState(null, "", `?room=${client.code}`);
    render();
    startPolling();
  } catch (error) {
    setGateMessage(error.message);
  } finally {
    setBusy(false);
  }
}

async function startRoom() {
  setBusy(true);
  setDockMessage("");

  try {
    const data = await api("start");
    client.room = data.room;
    client.dismissedRevision = null;
    render();
  } catch (error) {
    setDockMessage(error.message);
  } finally {
    setBusy(false);
  }
}

async function hideTrump(cardId) {
  setBusy(true);
  setDockMessage("");

  try {
    const data = await api("hideTrump", { cardId });
    client.room = data.room;
    render();
  } catch (error) {
    setDockMessage(error.message);
  } finally {
    setBusy(false);
  }
}

async function playCard(cardId) {
  setBusy(true);
  setDockMessage("");

  try {
    const data = await api("playCard", { cardId });
    client.room = data.room;
    render();
  } catch (error) {
    setDockMessage(error.message);
  } finally {
    setBusy(false);
  }
}

async function dealNextHand() {
  setBusy(true);
  setDockMessage("");

  try {
    const data = await api("nextDeal");
    client.room = data.room;
    client.dismissedRevision = null;
    render();
  } catch (error) {
    setDockMessage(error.message);
  } finally {
    setBusy(false);
  }
}

async function leaveRoom() {
  if (!client.room) {
    resetToGate();
    return;
  }

  const closesRoom = client.room.isOwner || client.room.phase !== "lobby";
  const message = closesRoom
    ? "Close this room for everyone?"
    : "Leave this room?";
  if (!window.confirm(message)) return;

  setBusy(true);
  setDockMessage("");

  try {
    await api("leave");
    resetToGate(closesRoom ? "Room closed." : "You left the room.");
  } catch (error) {
    setDockMessage(error.message);
    setBusy(false);
  }
}

function legalCards() {
  const room = client.room;
  const hand = room?.myHand || [];
  if (!room || room.trick.length === 0) return hand;

  const ledSuit = room.trick[0].card.suit;
  const suited = hand.filter((card) => card.suit === ledSuit);
  return suited.length ? suited : hand;
}

function createCardElement(card, options = {}) {
  const element = document.createElement("button");
  element.className = `card-button card-${card.color}${card.isTen ? " ten-card" : ""}`;
  element.type = "button";
  element.dataset.cardId = card.id;
  element.disabled = options.disabled;
  element.setAttribute("aria-label", `${options.hideMode ? "Hide" : "Play"} ${card.label} of ${card.suitName}`);
  element.title = `${card.label} of ${card.suitName}`;
  element.innerHTML = `
    <span class="card-corner">
      <span class="card-rank">${card.label}</span>
      <span class="card-suit-small">${card.symbol}</span>
    </span>
    <span class="card-center">${card.symbol}</span>
  `;
  return element;
}

function createPlayedCard(card) {
  const element = document.createElement("div");
  element.className = `played-card card-${card.color}${card.isTen ? " ten-card" : ""}`;
  element.innerHTML = `
    <span class="card-corner">
      <span class="card-rank">${card.label}</span>
      <span class="card-suit-small">${card.symbol}</span>
    </span>
    <span class="card-center">${card.symbol}</span>
  `;
  return element;
}

function renderGate() {
  const inRoom = Boolean(client.room);
  dom.roomGate.hidden = inRoom;
  dom.gameShell.hidden = !inRoom;
}

function renderTopBar() {
  const room = client.room;
  dom.team0Name.textContent = teamName(0);
  dom.team1Name.textContent = teamName(1);
  dom.team0Score.textContent = room.matchScore[0];
  dom.team1Score.textContent = room.matchScore[1];
  dom.roomCodeLabel.textContent = room.code;
  dom.copyCodeBtn.title = `Copy ${room.code}`;
  dom.dealBtn.hidden = !["handOver", "matchOver"].includes(room.phase);
  dom.dealBtn.disabled = client.busy || !room.canDeal;
  const closesRoom = room.isOwner || room.phase !== "lobby";
  dom.leaveRoomLabel.textContent = closesRoom ? "Close" : "Leave";
  dom.leaveRoomBtn.title = closesRoom ? "Close room" : "Leave room";
  dom.leaveRoomBtn.setAttribute("aria-label", closesRoom ? "Close room" : "Leave room");

  const phaseLabel = room.phase === "lobby" ? `${room.players.length}/4 players` : `Round ${room.round}`;
  dom.roundMeta.textContent = `${phaseLabel} · ${getModeLabel(room.mode)} · Clockwise`;
}

function renderStats() {
  const room = client.room;
  dom.team0Tens.textContent = room.teamTens[0];
  dom.team1Tens.textContent = room.teamTens[1];
  dom.team0Tricks.textContent = room.teamTricks[0];
  dom.team1Tricks.textContent = room.teamTricks[1];

  if (room.mode === "cut") {
    dom.trumpLabel.textContent = room.trumpSuit ? `${suitById(room.trumpSuit).symbol} ${suitById(room.trumpSuit).name}` : "Not cut";
    return;
  }

  if (room.trumpSuit) {
    dom.trumpLabel.textContent = `${suitById(room.trumpSuit).symbol} ${suitById(room.trumpSuit).name}`;
  } else if (room.hiddenTrumpSuit) {
    const suit = suitById(room.hiddenTrumpSuit);
    dom.trumpLabel.textContent = `Hidden ${suit.symbol}`;
  } else if (room.hiddenTrumpSelected) {
    dom.trumpLabel.textContent = "Hidden";
  } else {
    dom.trumpLabel.textContent = "Not hidden";
  }
}

function renderSeats() {
  const room = client.room;
  const map = visualSeatMap();

  Object.entries(map).forEach(([position, seat]) => {
    const seatEl = document.querySelector(`#seat-${position}`);
    const player = room.players.find((entry) => entry.seat === seat);
    const name = player?.name || "Waiting";
    const isYou = seat === room.playerSeat;
    const isCurrent = seat === room.currentTurn && ["hiding", "playing"].includes(room.phase);
    const isDealer = seat === room.dealer;
    const isHider = seat === room.hider && room.mode === "hide";
    const team = seatTeam(seat);

    seatEl.classList.toggle("current", isCurrent);
    seatEl.classList.toggle("empty", !player);
    seatEl.innerHTML = `
      <div class="seat-main">
        <div class="seat-name">
          <span>${name}${isYou ? " (You)" : ""}</span>
          <span class="team-chip ${team === 0 ? "home" : ""}">Team ${team === 0 ? "A" : "B"}</span>
          ${isDealer ? `<span class="dealer-chip">Dealer</span>` : ""}
          ${isHider ? `<span class="dealer-chip">Hides</span>` : ""}
        </div>
        <div class="seat-stats">
          <span>${room.handCounts[seat] || 0} cards</span>
          <span>${room.teamTricks[team]} tricks</span>
          <span>${room.teamTens[team]} tens</span>
        </div>
      </div>
      <div class="mini-back-stack" aria-hidden="true">
        <span class="mini-back"></span>
        <span class="mini-back"></span>
        <span class="mini-back"></span>
      </div>
    `;
  });
}

function renderTrick() {
  const room = client.room;
  const map = visualSeatMap();

  Object.entries(map).forEach(([position, seat]) => {
    const slot = document.querySelector(`#trick-${position}`);
    const play = room.trick.find((entry) => entry.seat === seat);
    slot.innerHTML = "";

    if (play) {
      slot.append(createPlayedCard(play.card));
      return;
    }

    const placeholder = document.createElement("div");
    placeholder.className = "placeholder-card";
    placeholder.textContent = seat === room.currentTurn && room.phase === "playing" ? "·" : "";
    slot.append(placeholder);
  });
}

function renderHand() {
  const room = client.room;
  const hand = room.myHand || [];
  const legal = new Set(legalCards().map((card) => card.id));
  const canHide = room.canHide;
  const canPlay = room.canPlay;
  const ledSuit = room.trick[0]?.card.suit;

  dom.humanHand.innerHTML = "";
  hand.forEach((card) => {
    const enabled = (canHide || canPlay) && (canHide || legal.has(card.id));
    const cardEl = createCardElement(card, { disabled: !enabled, hideMode: canHide });
    cardEl.addEventListener("click", () => (canHide ? hideTrump(card.id) : playCard(card.id)));
    dom.humanHand.append(cardEl);
  });

  if (canHide) {
    dom.handHint.textContent = "Hide trump from your hand";
    dom.legalCount.textContent = `${hand.length} choices`;
  } else if (canPlay && ledSuit) {
    dom.handHint.textContent = `Follow ${suitById(ledSuit).name}`;
    dom.legalCount.textContent = `${legal.size} legal`;
  } else if (canPlay) {
    dom.handHint.textContent = "Lead any card";
    dom.legalCount.textContent = `${legal.size} legal`;
  } else {
    dom.handHint.textContent = getPassiveHandHint(room);
    dom.legalCount.textContent = "0 legal";
  }
}

function getPassiveHandHint(room) {
  if (room.phase === "lobby") return "Waiting for 4 players";
  if (room.phase === "hiding") return `${playerName(room.hider)} hides trump`;
  if (room.phase === "trickReview") return "Reviewing trick";
  if (room.phase === "handOver") return `${playerName(room.dealer)} shuffles next`;
  if (room.phase === "matchOver") return "Match complete";
  return `${currentName()} is playing`;
}

function renderControls() {
  const room = client.room;
  const waiting = 4 - room.players.length;

  dom.roomControls.hidden = false;
  dom.startRoomBtn.hidden = room.phase !== "lobby";
  dom.startRoomBtn.disabled = client.busy || !room.canStart;

  if (room.phase === "lobby") {
    if (room.canStart) {
      setDockMessage("Four players seated.");
    } else if (room.isOwner) {
      setDockMessage(`${waiting} more player${waiting === 1 ? "" : "s"} needed.`);
    } else {
      setDockMessage("Waiting for the room creator.");
    }
  } else if (!dom.dockMessage.textContent.startsWith("Copied")) {
    setDockMessage("");
  }
}

function renderLog() {
  dom.eventLog.innerHTML = "";
  client.room.logs.forEach((message) => {
    const item = document.createElement("li");
    item.textContent = message;
    dom.eventLog.append(item);
  });
}

function renderBanner() {
  const room = client.room;
  if (room.phase === "lobby") {
    dom.turnBanner.textContent = `${room.players.length}/4 seated`;
    return;
  }

  if (room.phase === "hiding") {
    dom.turnBanner.textContent = room.canHide ? "Hide trump" : `${playerName(room.hider)} hides trump`;
    return;
  }

  if (room.phase === "trickReview") {
    const remainingMs = Math.max(0, (room.trickReviewEndsAt || Date.now()) - Date.now());
    const remainingSeconds = Math.ceil(remainingMs / 1000);
    dom.turnBanner.textContent = `Reviewing trick${remainingSeconds ? ` · ${remainingSeconds}s` : ""}`;
    return;
  }

  if (room.phase === "handOver") {
    dom.turnBanner.textContent = `${playerName(room.dealer)} shuffles next`;
    return;
  }

  if (room.phase === "matchOver") {
    dom.turnBanner.textContent = "Match complete";
    return;
  }

  if (room.trick.length === 0) {
    dom.turnBanner.textContent = room.canPlay ? "You lead" : `${playerName(room.currentTurn)} leads`;
    return;
  }

  const ledSuit = suitById(room.trick[0].card.suit).name;
  dom.turnBanner.textContent = room.canPlay ? `Your turn · ${ledSuit} led` : `${playerName(room.currentTurn)} · ${ledSuit} led`;
}

function renderModal() {
  const room = client.room;
  const shouldShow = ["handOver", "matchOver"].includes(room.phase) && client.dismissedRevision !== room.revision;
  dom.resultModal.hidden = !shouldShow;
  if (!shouldShow) return;

  const winnerTeam = room.lastHandWinnerTeam;
  const loserTeam = winnerTeam === 0 ? 1 : 0;
  const winnerName = winnerTeam === 0 ? teamName(0) : teamName(1);
  const loserName = loserTeam === 0 ? teamName(0) : teamName(1);

  dom.resultBadge.textContent = room.phase === "matchOver" ? "Match over" : "Hand over";
  dom.resultTitle.textContent = room.phase === "matchOver" ? `${winnerName} won the match` : `${winnerName} won the hand`;
  dom.resultCopy.textContent = `${loserName} lost the hand, so ${playerName(room.dealer)} shuffles next.`;
  dom.modalTeam0Tens.textContent = room.teamTens[0];
  dom.modalTeam1Tens.textContent = room.teamTens[1];
  dom.modalScore.textContent = `${room.matchScore[0]}-${room.matchScore[1]}`;
  dom.nextDealBtn.textContent = room.phase === "matchOver" ? "New match deal" : "Shuffle and deal";
  dom.nextDealBtn.disabled = client.busy || !room.canDeal;
}

function render() {
  if (!client.room) {
    renderGate();
    return;
  }

  renderGate();
  renderTopBar();
  renderStats();
  renderSeats();
  renderTrick();
  renderHand();
  renderControls();
  renderLog();
  renderBanner();
  renderModal();
}

dom.createRoomBtn.addEventListener("click", createRoom);
dom.joinRoomBtn.addEventListener("click", joinRoom);
dom.startRoomBtn.addEventListener("click", startRoom);
dom.dealBtn.addEventListener("click", dealNextHand);
dom.leaveRoomBtn.addEventListener("click", leaveRoom);
dom.nextDealBtn.addEventListener("click", dealNextHand);
dom.closeModalBtn.addEventListener("click", () => {
  client.dismissedRevision = client.room?.revision;
  dom.resultModal.hidden = true;
});
dom.copyCodeBtn.addEventListener("click", async () => {
  if (!client.room?.code) return;
  await navigator.clipboard.writeText(client.room.code);
  setDockMessage(`Copied ${client.room.code}.`);
});
dom.joinCodeInput.addEventListener("input", () => {
  dom.joinCodeInput.value = dom.joinCodeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
});
dom.joinCodeInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") joinRoom();
});
dom.playerName.addEventListener("keydown", (event) => {
  if (event.key === "Enter") createRoom();
});

loadSavedSession();
render();
