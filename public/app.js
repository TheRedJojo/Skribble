// app.js (client)
const socket = io();

// UI refs
const nameInput = document.getElementById('nameInput');
const avatarName = document.getElementById('avatarName');
const createBtn = document.getElementById('createBtn');
const joinBtn = document.getElementById('joinBtn');
const joinPublicBtn = document.getElementById('joinPublicBtn');
const roomInput = document.getElementById('roomInput');
const roomInfo = document.getElementById('roomInfo');
const roomIdSpan = document.getElementById('roomId');
const playersList = document.getElementById('playersList');
const startRoundBtn = document.getElementById('startRoundBtn');
const leaveBtn = document.getElementById('leaveBtn');
const modeSelect = document.getElementById('modeSelect');
const maxPlayers = document.getElementById('maxPlayers');
const rounds = document.getElementById('rounds');
const drawTime = document.getElementById('drawTime');
const wordOptions = document.getElementById('wordOptions');

const lobby = document.getElementById('lobby');
const game = document.getElementById('game');
const roomLabel = document.getElementById('roomLabel');
const infoLabel = document.getElementById('infoLabel');
const chat = document.getElementById('chat');
const chatInput = document.getElementById('chatInput');
const sendGuess = document.getElementById('sendGuess');
const clearBtn = document.getElementById('clearBtn');
const colorPicker = document.getElementById('colorPicker');
const sizeRange = document.getElementById('sizeRange');
const playersRoster = document.getElementById('playersRoster');

const canvas = document.getElementById('drawCanvas');
const ctx = canvas.getContext('2d');

let currentRoom = null;
let myName = 'Anon';
let myAvatar = null;
let amIDrawer = false;
let chosenWord = null;
let drawTimeLeft = 0;

// helpers
function makeAvatar(name){
  // simple avatar: use initials background color
  const initials = (name||'Anon').split(' ').map(s=>s[0]).slice(0,2).join('').toUpperCase();
  return { initials };
}
function setRoomPlayers(players){
  playersRoster.innerHTML = '';
  players.forEach(p=>{
    const div = document.createElement('div'); div.className = 'playerItem';
    const av = document.createElement('div'); av.className='avatarBox'; av.textContent = p.avatar?.initials || p.name[0] || '?';
    const nm = document.createElement('div'); nm.textContent = `${p.name} (${p.score||0})`;
    div.appendChild(av); div.appendChild(nm);
    playersRoster.appendChild(div);
  });
  playersList.textContent = players.map(p=>p.name).join(', ');
}

// responsive canvas
function fitCanvas(){
  const rect = canvas.getBoundingClientRect();
  canvas.width = rect.width * devicePixelRatio;
  canvas.height = rect.height * devicePixelRatio;
  ctx.setTransform(devicePixelRatio,0,0,devicePixelRatio,0,0);
  ctx.lineCap = 'round';
}
window.addEventListener('resize', fitCanvas);
setTimeout(fitCanvas,50);

// input handlers
createBtn.onclick = ()=>{
  myName = nameInput.value || 'Anon';
  myAvatar = makeAvatar(avatarName.value || myName);
  const settings = { maxPlayers: parseInt(maxPlayers.value), rounds: parseInt(rounds.value), drawTime: parseInt(drawTime.value), wordOptions: parseInt(wordOptions.value) };
  socket.emit('createRoom', { name: myName, settings, avatar: myAvatar, mode: 'private' });
};
joinBtn.onclick = ()=>{
  myName = nameInput.value || 'Anon';
  myAvatar = makeAvatar(avatarName.value || myName);
  const r = roomInput.value.trim();
  if(!r) return alert('Inserisci ID stanza');
  socket.emit('joinRoom', { roomId: r, name: myName, avatar: myAvatar });
};
joinPublicBtn.onclick = ()=>{
  myName = nameInput.value || 'Anon';
  myAvatar = makeAvatar(avatarName.value || myName);
  const settings = { maxPlayers: parseInt(maxPlayers.value), rounds: parseInt(rounds.value), drawTime: parseInt(drawTime.value), wordOptions: parseInt(wordOptions.value) };
  socket.emit('joinPublic', { name: myName, avatar: myAvatar, settings });
  addSystem('Sei in coda per la partita pubblica...');
};

socket.on('roomCreated', ({roomId})=>{
  currentRoom = roomId;
  roomIdSpan.textContent = roomId;
  lobby.classList.add('hidden');
  game.classList.remove('hidden');
  roomInfo.classList.remove('hidden');
  roomLabel.textContent = `Room: ${roomId}`;
  addSystem(`Hai creato la stanza ${roomId}`);
});

socket.on('joinedRoom', ({roomId, settings})=>{
  currentRoom = roomId;
  roomIdSpan.textContent = roomId;
  lobby.classList.add('hidden');
  game.classList.remove('hidden');
  roomInfo.classList.remove('hidden');
  roomLabel.textContent = `Stanza: ${roomId}`;
  addSystem(`Sei entrato nella stanza ${roomId}`);
});

socket.on('matchedPublic', ({roomId, settings})=>{
  currentRoom = roomId;
  roomIdSpan.textContent = roomId;
  lobby.classList.add('hidden');
  game.classList.remove('hidden');
  roomInfo.classList.remove('hidden');
  roomLabel.textContent = `Match Pubblico: ${roomId}`;
  addSystem('Sei stato accoppiato! Benvenuto.');
});

socket.on('playersUpdate', (players)=>{
  setRoomPlayers(players);
});
socket.on('systemMsg', txt => addSystem(txt));
socket.on('chat', ({name,text}) => addChat(`${name}: ${text}`));
socket.on('errorMsg', txt => alert(txt));

// round flow
startRoundBtn.onclick = ()=> {
  if(!currentRoom) return;
  socket.emit('startRound', { roomId: currentRoom });
};

socket.on('youAreDrawer', ({wordOptions, drawTime})=>{
  amIDrawer = true;
  infoLabel.textContent = `Sei disegnatore — scegli una parola`;
  // show word options popup simple
  const choice = prompt(`Scegli una parola tra:\n${wordOptions.join('  |  ')}`, wordOptions[0]);
  if(choice) {
    socket.emit('chooseWord', { roomId: currentRoom, chosen: choice });
    chosenWord = choice;
    addSystem(`Hai scelto la parola: ${choice}`);
  }
});

socket.on('roundStarted', ({drawer, drawTime})=>{
  amIDrawer = false;
  chosenWord = null;
  infoLabel.textContent = `Disegnerà: ${drawer}`;
  addSystem('Round iniziato! Indovina la parola.');
});

socket.on('tick', ({remaining})=>{
  drawTimeLeft = remaining;
  // update info label maybe
  infoLabel.textContent = `Tempo rimasto: ${remaining}s`;
});

socket.on('roundEnded', ({winner, word, scores})=>{
  addSystem(`Round finito! Vincitore: ${winner} — parola: ${word}`);
  setRoomPlayers(scores);
});

socket.on('prepareNext', ()=> {
  // small delay then start next automatically for host or allow pressing startRound
  addSystem('Pronto per il prossimo turno. Premi Avvia turno.');
});

socket.on('gameOver', ({scores})=>{
  addSystem('Partita finita. Risultati:');
  setRoomPlayers(scores);
});

// chat
sendGuess.onclick = sendGuessMsg;
chatInput.onkeyup = e => { if(e.key === 'Enter') sendGuessMsg(); }
function sendGuessMsg(){
  const t = chatInput.value.trim();
  if(!t || !currentRoom) return;
  if(amIDrawer) {
    addSystem('Se sei il disegnatore non puoi fare guess.');
    return;
  }
  socket.emit('guess', { roomId: currentRoom, guess: t });
  chatInput.value = '';
}

// add messages
function addChat(t){ const p = document.createElement('div'); p.textContent = t; chat.appendChild(p); chat.scrollTop = chat.scrollHeight; }
function addSystem(t){ const p = document.createElement('div'); p.textContent = t; p.style.opacity = 0.85; chat.appendChild(p); chat.scrollTop = chat.scrollHeight; }

// canvas drawing
let drawing = false;
let last = {x:0,y:0};
function getPos(e){
  if(e.touches) e = e.touches[0];
  const rect = canvas.getBoundingClientRect();
  return { x: (e.clientX - rect.left), y: (e.clientY - rect.top) };
}
canvas.addEventListener('pointerdown', (e)=>{
  if(!amIDrawer) return;
  drawing = true;
  last = getPos(e);
});
canvas.addEventListener('pointermove', (e)=>{
  if(!drawing) return;
  const p = getPos(e);
  drawLine(last.x,last.y,p.x,p.y, colorPicker.value, sizeRange.value, true);
  last = p;
});
window.addEventListener('pointerup', ()=> drawing=false);

function drawLine(x1,y1,x2,y2,color,size,emit){
  // check within canvas bounds
  const rect = canvas.getBoundingClientRect();
  if(x1 < 0 || y1 < 0 || x2 < 0 || y2 < 0 || x1 > rect.width || x2 > rect.width || y1 > rect.height || y2 > rect.height) return;
  ctx.strokeStyle = color; ctx.lineWidth = size; ctx.beginPath();
  ctx.moveTo(x1,y1); ctx.lineTo(x2,y2); ctx.stroke(); ctx.closePath();
  if(emit && currentRoom){
    socket.emit('drawingData', { roomId: currentRoom, d: { x1,y1,x2,y2,color,size } });
  }
}

socket.on('drawingData', (d) => { drawLine(d.x1,d.y1,d.x2,d.y2,d.color,d.size,false); });
clearBtn.onclick = () => { ctx.clearRect(0,0,canvas.width,canvas.height); if(currentRoom) socket.emit('clearCanvas',{roomId:currentRoom}); }
socket.on('clearCanvas', ()=> ctx.clearRect(0,0,canvas.width,canvas.height));

// prevent pull-to-refresh
let touchStartY = 0;
document.addEventListener('touchstart', function(e){ touchStartY = e.touches[0].clientY; }, {passive:true});
document.addEventListener('touchmove', function(e){
  const touchY = e.touches[0].clientY;
  const scrollY = document.scrollingElement ? document.scrollingElement.scrollTop : window.scrollY;
  if(scrollY <= 0 && (touchY - touchStartY) > 0){ e.preventDefault(); }
}, {passive:false});

// init canvas size
fitCanvas();
