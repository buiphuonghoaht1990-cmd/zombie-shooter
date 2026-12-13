const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/manifest.json', (req, res) => res.sendFile(path.join(__dirname, 'manifest.json')));
app.get('/sw.js', (req, res) => res.sendFile(path.join(__dirname, 'sw.js')));
app.get('/icon.png', (req, res) => res.sendFile(path.join(__dirname, 'icon.png'))); app.get('/manifest.json', (req, res) => res.sendFile(path.join(__dirname, 'manifest.json')));

const DB_FILE = path.join(__dirname, 'leaderboard.json');
let leaderboard = {};
if (fs.existsSync(DB_FILE)) { try { leaderboard = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch (e) {} }
function saveLB() { try { fs.writeFileSync(DB_FILE, JSON.stringify(leaderboard, null, 2)); } catch (e) {} }

function savePlayerProgress(p) {
  if (!p || !p.name) return;
  const old = leaderboard[p.name] || { name: p.name, gold: 0, kills: 0, maxChapter: 1, part: 1, chapter: 1, stage: 1, p2Unlocked: false, owned: new Array(1), gunLv: 1, medkits: 1 };
  leaderboard[p.name] = {
    name: p.name, gold: p.gold,
    kills: Math.max(old.kills || 0, p.kills || 0),
    maxChapter: Math.max(old.maxChapter || 1, (p.part === 2 ? 4 : 0) + (p.chapter || 1)),
    part: p.part || 1, chapter: p.chapter || 1, stage: p.stage || 1,
    p2Unlocked: Boolean(old.p2Unlocked || p.p2Unlocked),
    owned: p.owned || new Array(1), gunLv: p.gunLv || 1, medkits: p.medkits || 0
  };
  saveLB();
}

const players = {};
let bullets = [], enemyBullets = [], zombies = [], medkits = [], turrets = [];
let zId = 1, mId = 1, curPart = 1, chapter = 1, stage = 1, killsInStage = 0, bossSpawned = false;
const walls = [{ x: 180, y: 140, w: 60, h: 60 }, { x: 560, y: 140, w: 60, h: 60 }, { x: 180, y: 400, w: 60, h: 60 }, { x: 560, y: 400, w: 60, h: 60 }];
function hitWall(x, y, r) { return walls.some(w => x + r > w.x && x - r < w.x + w.w && y + r > w.y && y - r < w.y + w.h); }
function getTargetKills() { return (stage % 5 === 0) ? 1 : (6 + stage * 2 + chapter * 5); }

function spawnEnemy() {
  if (!Object.values(players).some(p => p.mode === 'coop' && !p.dead)) return;
  if (stage % 5 === 0) {
    if (!bossSpawned && zombies.length === 0) {
      bossSpawned = true; const bossHp = (curPart === 2 ? 140 : 100) + chapter * 85 + stage * 14;
      zombies.push({ id: zId++, x: 400, y: 40, hp: bossHp, maxHp: bossHp, armor: curPart === 2 ? 30 : 0, maxArmor: curPart === 2 ? 30 : 0, speed: 1.0 + chapter * 0.15, type: 'boss', radius: 38, lastShot: 0, wanderAng: Math.random() * Math.PI * 2, wanderTimer: 0 });
    }
    return;
  }
  if (zombies.length >= 22) return;
  const side = Math.floor(Math.random() * 4);
  let x = Math.random() * 800, y = Math.random() * 600;
  if (side === 0) y = -20; else if (side === 1) x = 820; else if (side === 2) y = 620; else x = -20;
  const r = Math.random();
  let type = curPart === 2 ? 'cyborg' : 'normal', radius = 15, speed = 1.3 + chapter * 0.2, hp = 2 + chapter + curPart, armor = curPart === 2 ? 2 : 0;
  if (r < 0.25) { type = 'fast'; radius = 12; speed = 2.7 + chapter * 0.2; hp = 1 + chapter; armor = 0; }
  else if (r < 0.45) { type = 'bomber'; radius = 14; speed = 2.2 + chapter * 0.2; hp = 2 + chapter; armor = 0; }
  else if (r < 0.65) { type = 'gunner'; radius = 15; speed = 1.2 + chapter * 0.15; hp = 3 + chapter; armor = curPart === 2 ? 2 : 0; }
  zombies.push({ id: zId++, x, y, hp, maxHp: hp, armor, maxArmor: armor, speed, type, radius, lastShot: 0, wanderAng: Math.random() * Math.PI * 2, wanderTimer: 0 });
}
setInterval(spawnEnemy, 950);
setInterval(() => {
  if (Object.values(players).some(p => p.mode === 'coop') && medkits.length < 4 && Math.random() < 0.35) {
    let mx, my; do { mx = 50 + Math.random() * 700; my = 50 + Math.random() * 500; } while (hitWall(mx, my, 15));
    medkits.push({ id: mId++, x: mx, y: my });
  }
}, 4000);

function nextStage() {
  killsInStage = 0; bossSpawned = false; zombies = []; enemyBullets = [];
  if (stage < 20) { stage++; }
  else if (chapter < 4) { chapter++; stage = 1; }
  else if (curPart === 1) {
    curPart = 2; chapter = 1; stage = 1;
    Object.values(players).forEach(p => { if (p.mode === 'coop') p.p2Unlocked = true; });
  } else { chapter = 1; stage = 1; }
  Object.values(players).forEach(p => { if (p.mode === 'coop') { p.part = curPart; p.chapter = chapter; p.stage = stage; savePlayerProgress(p); } });
}
setInterval(() => {
  const now = Date.now();
  turrets = turrets.filter(t => now - t.created < 20000);
  turrets.forEach(t => {
    if (now - t.lastShot > 450 && zombies.length > 0) {
      let nearest = zombies[0], minD = Infinity;
      zombies.forEach(z => { const d = Math.hypot(z.x - t.x, z.y - t.y); if (d < minD) { minD = d; nearest = z; } });
      if (minD < 320) { t.lastShot = now; bullets.push({ x: t.x, y: t.y, angle: Math.atan2(nearest.y - t.y, nearest.x - t.x), owner: t.owner, dmg: 2.5, mode: 'coop' }); }
    }
  });
  for (let i = bullets.length - 1; i >= 0; i--) {
    const b = bullets[i]; b.x += Math.cos(b.angle) * 15; b.y += Math.sin(b.angle) * 15;
    if (b.x < 0 || b.x > 800 || b.y < 0 || b.y > 600 || hitWall(b.x, b.y, 4)) { bullets.splice(i, 1); continue; }
    if (b.mode === 'solo') {
      let hitP = false;
      Object.values(players).forEach(p => {
        if (p.mode === 'solo' && !p.dead && p.id !== b.owner && Math.hypot(b.x - p.x, b.y - p.y) < 18) {
          p.hp -= b.dmg * 5; hitP = true;
          if (p.hp <= 0) { const k = players[b.owner]; if (k) { k.soloWins = (k.soloWins || 0) + 1; k.gold += 50; savePlayerProgress(k); } p.hp = 100; p.x = Math.random() > 0.5 ? 100 : 700; p.y = 300; }
        }
      });
      if (hitP && !b.pierce) bullets.splice(i, 1); continue;
    }
    for (let j = zombies.length - 1; j >= 0; j--) {
      const z = zombies[j];
      if (Math.hypot(b.x - z.x, b.y - z.y) < z.radius + 6) {
        let dmgLeft = b.dmg;
        if (z.armor > 0) { const abs = Math.min(z.armor, dmgLeft * (b.pierce ? 0.4 : 1)); z.armor -= abs; dmgLeft = b.pierce ? dmgLeft * 0.8 : Math.max(0, dmgLeft - abs); }
        z.hp -= dmgLeft; if (!b.pierce) bullets.splice(i, 1);
        if (z.hp <= 0) {
          if (z.type === 'bomber') { io.emit('boom', { x: z.x, y: z.y }); zombies.forEach(oz => { if (oz.id !== z.id && Math.hypot(oz.x - z.x, oz.y - z.y) < 95) oz.hp -= 6; }); }
          if (Math.random() < 0.25 && medkits.length < 5) medkits.push({ id: mId++, x: z.x, y: z.y });
          const p = players[b.owner]; if (p) { const rw = z.type === 'boss' ? 500 : 25; p.gold += rw; p.kills = (p.kills || 0) + 1; savePlayerProgress(p); }
          zombies.splice(j, 1); killsInStage++; if (killsInStage >= getTargetKills()) nextStage();
        }
        break;
      }
    }
  }
  for (let i = enemyBullets.length - 1; i >= 0; i--) {
    const eb = enemyBullets[i]; eb.x += Math.cos(eb.angle) * 7; eb.y += Math.sin(eb.angle) * 7;
    if (eb.x < 0 || eb.x > 800 || eb.y < 0 || eb.y > 600 || hitWall(eb.x, eb.y, 6)) { enemyBullets.splice(i, 1); continue; }
    let hit = false;
    Object.values(players).forEach(p => { if (p.mode === 'coop' && !p.dead && Math.hypot(eb.x - p.x, eb.y - p.y) < 18) { if (!p.god) p.hp -= 12; hit = true; if (p.hp <= 0) { p.hp = 0; p.dead = true; } } });
    if (hit) enemyBullets.splice(i, 1);
  }
  const coopList = Object.values(players).filter(p => p.mode === 'coop' && !p.dead);
  if (coopList.length > 0) {
    coopList.forEach(p => { for (let k = medkits.length - 1; k >= 0; k--) { if (Math.hypot(p.x - medkits[k].x, p.y - medkits[k].y) < 28) { p.medkits = (p.medkits || 0) + 1; medkits.splice(k, 1); savePlayerProgress(p); } } });
    zombies = zombies.filter(z => z.hp > 0);
    zombies.forEach(z => {
      let nearest = coopList[0], minDist = Infinity;
      coopList.forEach(p => { const d = Math.hypot(p.x - z.x, p.y - z.y); if (d < minDist) { minDist = d; nearest = p; } });
            let ang = Math.atan2(nearest.y - z.y, nearest.x - z.x);
      if (minDist > 340 && z.type !== 'boss') {
        if (now > (z.wanderTimer || 0)) {
          z.wanderAng = Math.random() * Math.PI * 2;
          z.wanderTimer = now + 1500 + Math.random() * 2000;
        }
        ang = z.wanderAng;
      }
      z.angle = ang;
      if (z.type === 'gunner' && minDist < 260) { if (now - z.lastShot > 2000) { z.lastShot = now; enemyBullets.push({ x: z.x, y: z.y, angle: ang }); } }
      else { const nx = z.x + Math.cos(ang) * z.speed, ny = z.y + Math.sin(ang) * z.speed; if (!hitWall(nx, ny, z.radius * 0.7)) { z.x = nx; z.y = ny; } else { z.x += Math.cos(ang + 1.2) * z.speed; z.y += Math.sin(ang + 1.2) * z.speed; } }
      if (z.type === 'boss' && now - z.lastShot > 1600) { z.lastShot = now; for (let a = -0.3; a <= 0.3; a += 0.3) enemyBullets.push({ x: z.x, y: z.y, angle: ang + a }); }
      if (minDist < z.radius + 14) {
        if (z.type === 'bomber') { io.emit('boom', { x: z.x, y: z.y }); if (!nearest.god) nearest.hp -= 35; z.hp = 0; }
        else if (!nearest.god) nearest.hp -= z.type === 'boss' ? 1.2 : 0.45;
        if (nearest.hp <= 0) { nearest.hp = 0; nearest.dead = true; }
      }
    });
  }
  io.emit('state', { players, bullets, enemyBullets, zombies, medkits, turrets, walls, info: { part: curPart, chapter, stage, kills: killsInStage, target: getTargetKills(), isBossStage: stage % 5 === 0 } });
}, 33);
io.on('connection', (socket) => {
  socket.emit('leaderboard', Object.values(leaderboard));
  socket.on('join', ({ name, mode, reqPart, pass }) => {
    const cleanName = (name || 'Chiến Binh').slice(0, 14), saved = leaderboard[cleanName];
    const isAdmin = (pass === 'admin123');
    const unlockedP2 = isAdmin || (saved && saved.p2Unlocked);

    if (reqPart === 2 && !unlockedP2) {
      socket.emit('join-error', '🔒 Bạn phải hoàn thành hết Chương 4 - Màn 20 của Phần 1 mới được mở khóa sang Phần 2!');
      return;
    }

    if (mode === 'coop') {
      if (saved && saved.part === reqPart) { curPart = saved.part; chapter = saved.chapter || 1; stage = saved.stage || 1; }
      else { curPart = reqPart || 1; chapter = 1; stage = 1; }
      killsInStage = 0; bossSpawned = false; zombies = []; enemyBullets = [];
    }

    players[socket.id] = {
      id: socket.id, name: cleanName, mode: mode || 'coop', dead: false, x: mode === 'solo' ? (Object.keys(players).length % 2 === 0 ? 100 : 700) : 400, y: 300,
      angle: 0, hp: 100, maxHp: 100, speed: 5, gold: saved ? saved.gold : 0, kills: saved ? saved.kills : 0, medkits: saved ? (saved.medkits ?? 1) : 1,
      gunLv: saved ? (saved.gunLv || 1) : 1, part: curPart, chapter, stage, p2Unlocked: unlockedP2, soloWins: 0,
      weapon: 1, owned: (saved && saved.owned) ? saved.owned : new Array(1), lastShot: 0,
      color: '#' + Math.floor(Math.random()*16777215).toString(16).padStart(6, '0')
    };
    savePlayerProgress(players[socket.id]);
    socket.emit('join-ok');
    io.emit('leaderboard', Object.values(leaderboard));
  });

  socket.on('reset-progress', () => { const p = players[socket.id]; if (!p) return; chapter = 1; stage = 1; killsInStage = 0; bossSpawned = false; zombies = []; enemyBullets = []; p.chapter = 1; p.stage = 1; p.dead = false; p.hp = 100; p.x = 400; p.y = 300; savePlayerProgress(p); });
  socket.on('respawn', () => { const p = players[socket.id]; if (p) { p.dead = false; p.hp = p.maxHp || 100; p.x = 400; p.y = 300; } });
  socket.on('admin-cmd', ({ pass, cmd, prt, chap, stg }) => {
    if (pass !== 'admin123') return; const p = players[socket.id]; if (!p) return;
    if (cmd === 'money') { p.gold = 999999; savePlayerProgress(p); } else if (cmd === 'god') { p.god = !p.god; p.hp = p.maxHp || 100; }
    else if (cmd === 'warp') {
      curPart = Math.max(1, Math.min(2, parseInt(prt)||1));
      chapter = Math.max(1, Math.min(4, parseInt(chap)||1));
      stage = Math.max(1, Math.min(20, parseInt(stg)||1));
      killsInStage = 0; bossSpawned = false; zombies = []; enemyBullets = [];
      p.part = curPart; p.chapter = chapter; p.stage = stage; if (curPart === 2) p.p2Unlocked = true; savePlayerProgress(p);
    }
    else if (cmd === 'clear') { zombies = []; enemyBullets = []; nextStage(); }
  });
  socket.on('leave-match', () => { const p = players[socket.id]; if (p) savePlayerProgress(p); delete players[socket.id]; io.emit('leaderboard', Object.values(leaderboard)); });
  socket.on('move', ({ dx, dy, angle }) => { const p = players[socket.id]; if (!p || p.dead) return; const nx = Math.max(16, Math.min(784, p.x + dx * p.speed)), ny = Math.max(16, Math.min(584, p.y + dy * p.speed)); if (!hitWall(nx, p.y, 15)) p.x = nx; if (!hitWall(p.x, ny, 15)) p.y = ny; p.angle = angle; });
  socket.on('select-weapon', (w) => { const p = players[socket.id]; if (!p) return; const pr = { 1: 0, 2: 100, 3: 250, 4: 450 }; if (p.owned.includes(w)) { p.weapon = w; return; } if (p.gold >= pr[w]) { p.gold -= pr[w]; p.owned.push(w); p.weapon = w; savePlayerProgress(p); } });
  socket.on('upgrade-gun', () => { const p = players[socket.id]; if (p && p.gunLv < 18 && p.gold >= 80) { p.gold -= 80; p.gunLv++; savePlayerProgress(p); } });
  socket.on('buy-medkit', () => { const p = players[socket.id]; if (p && p.gold >= 40) { p.gold -= 40; p.medkits = (p.medkits || 0) + 1; savePlayerProgress(p); } });
  socket.on('place-turret', () => { const p = players[socket.id]; if (p && p.mode === 'coop' && p.gold >= 80) { p.gold -= 80; turrets.push({ x: p.x, y: p.y, owner: socket.id, created: Date.now(), lastShot: 0, wanderAng: Math.random() * Math.PI * 2, wanderTimer: 0 }); savePlayerProgress(p); } });
  socket.on('use-medkit', () => { const p = players[socket.id]; if (p && p.medkits > 0 && p.hp < p.maxHp) { p.medkits--; p.hp = Math.min(p.maxHp, p.hp + 40); savePlayerProgress(p); } });
  socket.on('shoot', (angle) => {
    const p = players[socket.id]; if (!p || p.dead) return; const now = Date.now(), cd = { 1: 200, 2: 500, 3: 90, 4: 650 }; if (now - p.lastShot < cd[p.weapon]) return; p.lastShot = now;
    const bonus = 1 + (p.gunLv - 1) * 0.25, bx = p.x + Math.cos(angle) * 22, by = p.y + Math.sin(angle) * 22;
    if (p.weapon === 1) bullets.push({ x: bx, y: by, angle, owner: socket.id, dmg: 1.8 * bonus, mode: p.mode });
    else if (p.weapon === 2) { for (let a = -0.24; a <= 0.24; a += 0.12) bullets.push({ x: bx, y: by, angle: angle + a, owner: socket.id, dmg: 2.2 * bonus, mode: p.mode }); }
    else if (p.weapon === 3) bullets.push({ x: bx, y: by, angle: angle + (Math.random() - 0.5) * 0.08, owner: socket.id, dmg: 2.0 * bonus, mode: p.mode });
    else if (p.weapon === 4) bullets.push({ x: bx, y: by, angle, owner: socket.id, dmg: 14 * bonus, pierce: true, mode: p.mode });
  });
  socket.on('disconnect', () => { if (players[socket.id]) savePlayerProgress(players[socket.id]); delete players[socket.id]; });
});
server.listen(process.env.PORT || 3002, () => console.log('ZOMBIE GOP PHAN 1 + 2 DANG CHAY TAI http://localhost:3002'));



