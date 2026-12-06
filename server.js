const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const ADMIN_NAME = "Admin";
const ADMIN_PASS = "5720147a1"; // Đổi thành mật khẩu bí mật của bạn

const DB_FILE = path.join(__dirname, 'database.json');
let db = { users: [], messages: [] };
if (fs.existsSync(DB_FILE)) {
  try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch (e) {}
}
function saveDB() { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); }

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));

const onlineUsers = {};
const mutedUsers = new Set();

io.on('connection', (socket) => {
  socket.on('join', (data) => {
    const username = typeof data === 'string' ? data : data.name;
    const password = typeof data === 'object' ? data.pass : '';

    if (username === ADMIN_NAME && password !== ADMIN_PASS) {
      socket.emit('auth-error', 'Sai mật khẩu Chủ phòng! Không thể dùng tên Admin.');
      return;
    }

    onlineUsers[socket.id] = username;
    if (!db.users.includes(username)) { db.users.push(username); saveDB(); }
    socket.emit('join-ok', username);
    io.emit('user list', { allUsers: db.users, online: Object.values(onlineUsers), muted: Array.from(mutedUsers) });
    socket.emit('load history', db.messages);
  });

  socket.on('private message', ({ toName, text }) => {
    const fromName = onlineUsers[socket.id];
    if (!fromName || !toName || mutedUsers.has(fromName)) return;
    const msg = { from: fromName, to: toName, text, time: Date.now() };
    db.messages.push(msg); if (db.messages.length > 200) db.messages = db.messages.slice(-200); saveDB();
    io.emit('private message', msg);
  });

  socket.on('call-signal', (data) => {
    const fromName = onlineUsers[socket.id];
    const targetEntry = Object.entries(onlineUsers).find(([, name]) => name === data.to);
    if (targetEntry && fromName) io.to(targetEntry[0]).emit('call-signal', { ...data, from: fromName });
  });

  socket.on('admin-action', ({ action, target }) => {
    const sender = onlineUsers[socket.id];
    if (sender !== ADMIN_NAME) return;
    if (action === 'clear') { db.messages = []; saveDB(); io.emit('load history', []); return; }
    const targetEntry = Object.entries(onlineUsers).find(([, name]) => name === target);
    if (action === 'kick' && targetEntry) {
      io.to(targetEntry[0]).emit('kicked');
      delete onlineUsers[targetEntry[0]];
      io.emit('user list', { allUsers: db.users, online: Object.values(onlineUsers), muted: Array.from(mutedUsers) });
    } else if (action === 'mute') {
      if (mutedUsers.has(target)) mutedUsers.delete(target); else mutedUsers.add(target);
      io.emit('user list', { allUsers: db.users, online: Object.values(onlineUsers), muted: Array.from(mutedUsers) });
    } else if (action === 'nudge' && targetEntry) {
      io.to(targetEntry[0]).emit('nudged', sender);
    }
  });

  socket.on('disconnect', () => {
    delete onlineUsers[socket.id];
    io.emit('user list', { allUsers: db.users, online: Object.values(onlineUsers), muted: Array.from(mutedUsers) });
  });
});

server.listen(process.env.PORT || 3000, () => console.log('OK'));


