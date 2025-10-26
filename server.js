// server.js
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const fs = require('fs');
const path = require('path');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.static('public'));

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*" }
});

// load words
const WORDS_PATH = path.join(__dirname, 'words_it.json');
let WORDS = [];
try {
  WORDS = JSON.parse(fs.readFileSync(WORDS_PATH, 'utf8'));
  if(!Array.isArray(WORDS)) WORDS = [];
} catch(e) {
  console.warn('words_it.json missing or invalid — usa lista minima');
  WORDS = ["mela","cane","casa","auto","albero"];
}

// utils
function makeId(len=6){
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s='';
  for(let i=0;i<len;i++) s += chars[Math.floor(Math.random()*chars.length)];
  return s;
}
function sample(arr, n=1){
  const copy = arr.slice();
  const out = [];
  for(let i=0;i<n && copy.length;i++){
    const idx = Math.floor(Math.random()*copy.length);
    out.push(copy.splice(idx,1)[0]);
  }
  return out;
}

// In-memory state
const rooms = {}; // roomId -> {players:{sid:{name,avatar,score}}, settings, drawerSid, word, wordOptions, roundActive, timer}
const publicQueue = []; // matchmaking queue: [{sid, settings, name, avatar, socketId}]

// NOTE: This prototype keeps everything in-memory. For production use DB persistence.

io.on('connection', socket=>{
  console.log('conn', socket.id);

  socket.on('createRoom', ({name, settings, avatar, mode})=>{
    // settings expected: {maxPlayers, rounds, drawTime, wordOptions}
    const roomId = makeId(6);
    rooms[roomId] = {
      id: roomId,
      players: {},
      settings: Object.assign({maxPlayers:8, rounds:3, drawTime:60, wordOptions:3}, settings || {}),
      drawerOrder: [],
      drawerIndex: 0,
      drawerSid: null,
      word: null,
      wordOptions: [],
      roundActive: false,
      roundRemaining: 0,
      currentRound: 0,
      public: mode === 'public'
    };
    rooms[roomId].players[socket.id] = { name: name||'Anon', avatar: avatar||null, score:0, sid: socket.id };
    socket.join(roomId);
    socket.emit('roomCreated', { roomId });
    io.to(roomId).emit('playersUpdate', getPlayersForRoom(roomId));
    console.log('Room created', roomId, 'by', socket.id);
  });

  socket.on('joinRoom', ({roomId, name, avatar})=>{
    const room = rooms[roomId];
    if(!room) return socket.emit('errorMsg', 'Room non trovato');
    if(Object.keys(room.players).length >= (room.settings.maxPlayers||8)) return socket.emit('errorMsg','Stanza piena');
    room.players[socket.id] = { name: name||'Anon', avatar: avatar||null, score:0, sid: socket.id };
    socket.join(roomId);
    io.to(roomId).emit('playersUpdate', getPlayersForRoom(roomId));
    io.to(roomId).emit('systemMsg', `${name||'Anon'} è entrato nella stanza`);
    socket.emit('joinedRoom', { roomId, settings: room.settings });
  });

  socket.on('joinPublic', ({name, avatar, settings})=>{
    // push to queue and try to match
    const entry = { sid: socket.id, name: name||'Anon', avatar: avatar||null, settings: Object.assign({maxPlayers:4, rounds:3, drawTime:60, wordOptions:3}, settings||{}) };
    publicQueue.push(entry);
    socket.emit('queuedPublic');
    tryMatchPublic();
  });

  function tryMatchPublic(){
    // group entries by same settings.maxPlayers (simple policy)
    if(publicQueue.length < 2) return;
    // for simplicity, match in groups of 2..maxPlayers (use first entry's desired)
    const first = publicQueue[0];
    const needed = first.settings.maxPlayers || 2;
    // if enough players available, create room
    if(publicQueue.length >= Math.max(2, needed)){
      const group = publicQueue.splice(0, needed);
      const roomId = makeId(6);
      rooms[roomId] = {
        id: roomId,
        players: {},
        settings: first.settings,
        drawerOrder: [],
        drawerIndex: 0,
        drawerSid: null,
        word: null,
        wordOptions: [],
        roundActive: false,
        roundRemaining: 0,
        currentRound: 0,
        public: true
      };
      // add them to room
      group.forEach(g=>{
        rooms[roomId].players[g.sid] = { name: g.name, avatar: g.avatar, score:0, sid: g.sid };
        const s = io.sockets.sockets.get(g.sid);
        if(s){
          s.join(roomId);
          s.emit('matchedPublic', { roomId, settings: rooms[roomId].settings });
        }
      });
      // notify players list
      io.to(roomId).emit('playersUpdate', getPlayersForRoom(roomId));
      console.log('Public match created', roomId, 'players', Object.keys(rooms[roomId].players).length);
    }
  }

  socket.on('startRound', ({roomId})=>{
    const room = rooms[roomId];
    if(!room) return;
    // rotate drawer
    const sids = Object.keys(room.players);
    if(sids.length === 0) return;
    // prepare drawer order on first start
    if(room.drawerOrder.length === 0){
      room.drawerOrder = sids.slice();
      // shuffle
      for(let i=room.drawerOrder.length-1;i>0;i--){
        const j = Math.floor(Math.random()*(i+1));
        [room.drawerOrder[i], room.drawerOrder[j]] = [room.drawerOrder[j], room.drawerOrder[i]];
      }
    }
    // pick next drawer
    const drawerSid = room.drawerOrder[room.drawerIndex % room.drawerOrder.length];
    room.drawerSid = drawerSid;
    room.currentRound = (room.currentRound||0) + 1;
    room.roundActive = true;
    room.roundRemaining = room.settings.drawTime || 60;
    // choose wordOptions
    room.wordOptions = sample(WORDS, Math.min(room.settings.wordOptions || 3, Math.max(1, WORDS.length)));
    // send wordOptions only to drawer
    io.to(drawerSid).emit('youAreDrawer', { wordOptions: room.wordOptions, drawTime: room.settings.drawTime });
    // notify others
    sids.forEach(sid => {
      if(sid !== drawerSid){
        io.to(sid).emit('roundStarted', { drawer: room.players[drawerSid].name, drawTime: room.settings.drawTime });
      }
    });
    io.to(roomId).emit('systemMsg', `Turno ${room.currentRound}: ${room.players[drawerSid].name} è il disegnatore.`);
    // start timer
    if(room.timer) clearInterval(room.timer);
    room.timer = setInterval(()=>{
      room.roundRemaining--;
      io.to(roomId).emit('tick', { remaining: room.roundRemaining });
      if(room.roundRemaining <= 0){
        endRound(roomId, null);
      }
    }, 1000);
    room.drawerIndex = (room.drawerIndex + 1) % Math.max(1, room.drawerOrder.length);
  });

  socket.on('chooseWord', ({roomId, chosen})=>{
    const room = rooms[roomId];
    if(!room) return;
    if(socket.id !== room.drawerSid) return;
    if(!room.wordOptions || !room.wordOptions.includes(chosen)) return socket.emit('errorMsg','Parola non valida');
    room.word = chosen;
    // hide word from others (they don't get it)
    io.to(roomId).emit('systemMsg', 'Il giocatore ha scelto una parola. Inizia il tempo!');
    // no immediate further action; players will guess via 'guess'
  });

  socket.on('drawingData', ({roomId, d})=>{
    const room = rooms[roomId];
    if(!room) return;
    if(socket.id !== room.drawerSid) return; // only drawer can emit drawing
    // broadcast to others
    socket.to(roomId).emit('drawingData', d);
  });

  socket.on('guess', ({roomId, guess})=>{
    const room = rooms[roomId];
    if(!room || !room.roundActive) return;
    const cleaned = (guess||'').toString().trim().toLowerCase();
    io.to(roomId).emit('chat', { name: room.players[socket.id]?.name || 'Anon', text: guess });
    if(!room.word) return;
    if(cleaned === room.word.toString().trim().toLowerCase()){
      // correct guess
      const remaining = room.roundRemaining || 0;
      // calculate points
      const drawTime = room.settings.drawTime || 60;
      const pointsGuesser = Math.ceil((remaining / drawTime) * 1000) + 50; // tweakable
      const pointsDrawer = Math.ceil((remaining / drawTime) * 300);
      // award
      if(room.players[socket.id]) room.players[socket.id].score = (room.players[socket.id].score||0) + pointsGuesser;
      if(room.players[room.drawerSid]) room.players[room.drawerSid].score = (room.players[room.drawerSid].score||0) + pointsDrawer;
      io.to(roomId).emit('systemMsg', `${room.players[socket.id].name} ha indovinato la parola! (${room.word})`);
      io.to(roomId).emit('roundEnded', { winner: room.players[socket.id].name, word: room.word, scores: getPlayersForRoom(roomId) });
      endRound(roomId, socket.id);
    }
  });

  socket.on('clearCanvas', ({roomId})=>{
    socket.to(roomId).emit('clearCanvas');
  });

  socket.on('leaveRoom', ({roomId})=>{
    leaveRoom(socket, roomId);
  });

  socket.on('disconnect', ()=>{
    // remove from rooms
    leaveAllRooms(socket);
    // remove from public queue if present
    const idx = publicQueue.findIndex(e => e.sid === socket.id);
    if(idx !== -1) publicQueue.splice(idx,1);
  });

  // helper functions inside connection
  function leaveRoom(socket, roomId){
    const room = rooms[roomId];
    if(!room) return;
    if(room.players[socket.id]){
      const name = room.players[socket.id].name;
      delete room.players[socket.id];
      socket.leave(roomId);
      io.to(roomId).emit('playersUpdate', getPlayersForRoom(roomId));
      io.to(roomId).emit('systemMsg', `${name} ha lasciato la stanza`);
      // if room empty, clean up
      if(Object.keys(room.players).length === 0){
        clearInterval(room.timer);
        delete rooms[roomId];
        console.log('Room removed', roomId);
      }
    }
  }
  function leaveAllRooms(socket){
    for(const roomId in rooms){
      if(rooms[roomId].players[socket.id]) leaveRoom(socket, roomId);
    }
  }
  function endRound(roomId, triggeredBySid){
    const room = rooms[roomId];
    if(!room) return;
    room.roundActive = false;
    room.word = null;
    room.wordOptions = [];
    clearInterval(room.timer);
    room.timer = null;
    // after small delay, auto-start next round if rounds remain
    setTimeout(()=>{
      // simple continue logic: if currentRound < rounds, start next
      if(room.currentRound < (room.settings.rounds || 1)){
        io.to(roomId).emit('systemMsg','Preparazione prossimo turno...');
        // start next round automatically
        io.to(roomId).emit('prepareNext');
      } else {
        io.to(roomId).emit('systemMsg','Partita finita!');
        io.to(roomId).emit('gameOver', { scores: getPlayersForRoom(roomId) });
      }
    }, 1200);
  }

  function getPlayersForRoom(roomId){
    const r = rooms[roomId];
    if(!r) return [];
    return Object.values(r.players).map(p => ({ name: p.name, avatar: p.avatar, score: p.score }));
  }

});
const PORT = process.env.PORT || 3000;
server.listen(PORT, ()=> console.log('Server listening on', PORT));
