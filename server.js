const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));

const DB_FILE = path.join(__dirname, 'leaderboard.json');
let leaderboard = {};
if (fs.existsSync(DB_FILE)) {
  try { leaderboard = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch (e) {}
}
function saveLB() {
  try { fs.writeFileSync(DB_FILE, JSON.stringify(leaderboard, null, 2)); } catch (e) {}
}
function updateRecord(name, gold, kills, chapter) {
  if (!name) return;
  if (!leaderboard[name]) leaderboard[name] = { name, gold: 0, kills: 0, maxChapter: 1 };
  if (gold > leaderboard[name].gold) leaderboard[name].gold = gold;
  leaderboard[name].kills += kills;
  if (chapter > leaderboard[name].maxChapter) leaderboard[name].maxChapter = chapter;
  saveLB();
}

const players = {};
let bullets = [], enemyBullets = [], zombies = [], medkits = [], turrets = [];
let zId = 1, mId = 1, chapter = 1, stage = 1, killsInStage = 0, bossSpawned = false;

const walls = [
  { x: 180, y: 140, w: 60, h: 60 }, { x: 560, y: 140, w: 60, h: 60 },
  { x: 180, y: 400, w: 60, h: 60 }, { x: 560, y: 400, w: 60, h: 60 }
];
function hitWall(x, y, r) {
  return walls.some(w => x + r > w.x && x - r < w.x + w.w && y + r > w.y && y - r < w.y + w.h);
}
function getTargetKills() { return (stage % 5 === 0) ? 1 : (6 + stage * 2 + chapter * 5); }

function spawnEnemy() {
  const coopPlayers = Object.values(players).filter(p => p.mode === 'coop');
  if (coopPlayers.length === 0) return;

  if (stage % 5 === 0) {
    if (!bossSpawned && zombies.length === 0) {
      bossSpawned = true;
      const bossHp = 120 + chapter * 90 + stage * 15;
      zombies.push({ id: zId++, x: 400, y: 40, hp: bossHp, maxHp: bossHp, armor: 30, maxArmor: 30, speed: 1.0 + chapter * 0.15, type: 'boss', radius: 38, lastShot: 0 });
    }
    return;
  }
  if (zombies.length >= 22) return;
  const side = Math.floor(Math.random() * 4);
  let x = Math.random() * 800, y = Math.random() * 600;
  if (side === 0) y = -20; else if (side === 1) x = 820; else if (side === 2) y = 620; else x = -20;

  const r = Math.random();
  let type = 'cyborg', radius = 15, speed = 1.4 + chapter * 0.2, hp = 3 + chapter, armor = 2;
  if (r < 0.25) { type = 'fast'; radius = 12; speed = 2.8 + chapter * 0.2; hp = 2 + chapter; armor = 0; }
  else if (r < 0.45) { type = 'bomber'; radius = 14; speed = 2.3 + chapter * 0.2; hp = 2 + chapter; armor = 0; }
  else if (r < 0.65) { type = 'gunner'; radius = 15; speed = 1.2 + chapter * 0.15; hp = 4 + chapter; armor = 2; }
  zombies.push({ id: zId++, x, y, hp, maxHp: hp, armor, maxArmor: armor, speed, type, radius, lastShot: 0 });
}
setInterval(spawnEnemy, 950);

setInterval(() => {
  if (Object.values(players).some(p => p.mode === 'coop') && medkits.length < 4 && Math.random() < 0.35) {
    let mx, my;
    do { mx = 50 + Math.random() * 700; my = 50 + Math.random() * 500; } while (hitWall(mx, my, 15));
    medkits.push({ id: mId++, x: mx, y: my });
  }
}, 4000);

function nextStage() {
  killsInStage = 0; bossSpawned = false; zombies = []; enemyBullets = [];
  if (stage < 20) stage++;
  else if (chapter < 4) { chapter++; stage = 1; }
  else { chapter = 1; stage = 1; }
  Object.values(players).forEach(p => { if (p.mode === 'coop') updateRecord(p.name, p.gold, 0, chapter); });
}
setInterval(() => {
  const now = Date.now();
  turrets = turrets.filter(t => now - t.created < 20000);
  turrets.forEach(t => {
    if (now - t.lastShot > 450 && zombies.length > 0) {
      let nearest = zombies[0], minD = Infinity;
      zombies.forEach(z => { const d = Math.hypot(z.x - t.x, z.y - t.y); if (d < minD) { minD = d; nearest = z; } });
      if (minD < 320) {
        t.lastShot = now;
        const ang = Math.atan2(nearest.y - t.y, nearest.x - t.x);
        bullets.push({ x: t.x, y: t.y, angle: ang, owner: t.owner, dmg: 2, mode: 'coop' });
      }
    }
  });

  for (let i = bullets.length - 1; i >= 0; i--) {
    const b = bullets[i];
    b.x += Math.cos(b.angle) * 15; b.y += Math.sin(b.angle) * 15;
    if (b.x < 0 || b.x > 800 || b.y < 0 || b.y > 600 || hitWall(b.x, b.y, 4)) { bullets.splice(i, 1); continue; }

    if (b.mode === 'solo') {
      let hitP = false;
      Object.values(players).forEach(p => {
        if (p.mode === 'solo' && p.id !== b.owner && Math.hypot(b.x - p.x, b.y - p.y) < 18) {
          p.hp -= b.dmg * 6; hitP = true;
          if (p.hp <= 0) {
            const killer = players[b.owner];
            if (killer) { killer.soloWins = (killer.soloWins || 0) + 1; killer.gold += 50; updateRecord(killer.name, killer.gold, 0, 1); }
            p.hp = 100; p.x = Math.random() > 0.5 ? 100 : 700; p.y = 300;
          }
        }
      });
      if (hitP && !b.pierce) bullets.splice(i, 1);
      continue;
    }

    for (let j = zombies.length - 1; j >= 0; j--) {
      const z = zombies[j];
      if (Math.hypot(b.x - z.x, b.y - z.y) < z.radius + 6) {
        let dmgLeft = b.dmg;
        if (z.armor > 0) {
          const abs = Math.min(z.armor, dmgLeft * (b.pierce ? 0.4 : 1));
          z.armor -= abs;
          dmgLeft = b.pierce ? dmgLeft * 0.8 : Math.max(0, dmgLeft - abs);
        }
        z.hp -= dmgLeft;
        if (!b.pierce) bullets.splice(i, 1);
        if (z.hp <= 0) {
          if (z.type === 'bomber') {
            io.emit('boom', { x: z.x, y: z.y });
            zombies.forEach(oz => { if (oz.id !== z.id && Math.hypot(oz.x - z.x, oz.y - z.y) < 95) oz.hp -= 6; });
          }
          if (Math.random() < 0.25 && medkits.length < 5) medkits.push({ id: mId++, x: z.x, y: z.y });
          const p = players[b.owner];
          if (p) {
            const reward = z.type === 'boss' ? 500 : 25;
            p.gold += reward; p.kills = (p.kills || 0) + 1;
            updateRecord(p.name, p.gold, 1, chapter);
          }
          zombies.splice(j, 1);
          killsInStage++;
          if (killsInStage >= getTargetKills()) nextStage();
        }
        break;
      }
    }
  }

  for (let i = enemyBullets.length - 1; i >= 0; i--) {
    const eb = enemyBullets[i];
    eb.x += Math.cos(eb.angle) * 7; eb.y += Math.sin(eb.angle) * 7;
    if (eb.x < 0 || eb.x > 800 || eb.y < 0 || eb.y > 600 || hitWall(eb.x, eb.y, 6)) { enemyBullets.splice(i, 1); continue; }
    let hit = false;
    Object.values(players).forEach(p => {
      if (p.mode === 'coop' && Math.hypot(eb.x - p.x, eb.y - p.y) < 18) {
        if (!p.god) p.hp -= 12; hit = true;
        if (p.hp <= 0) { p.hp = 0; p.dead = true; }
      }
    });
    if (hit) enemyBullets.splice(i, 1);
  }

  const coopList = Object.values(players).filter(p => p.mode === 'coop');
  if (coopList.length > 0) {
    coopList.forEach(p => {
      for (let k = medkits.length - 1; k >= 0; k--) {
        if (Math.hypot(p.x - medkits[k].x, p.y - medkits[k].y) < 28) { p.medkits = (p.medkits || 0) + 1; medkits.splice(k, 1); }
      }
    });

    zombies = zombies.filter(z => z.hp > 0);
    zombies.forEach(z => {
      let nearest = coopList[0], minDist = Infinity;
      coopList.forEach(p => { const d = Math.hypot(p.x - z.x, p.y - z.y); if (d < minDist) { minDist = d; nearest = p; } });
      const ang = Math.atan2(nearest.y - z.y, nearest.x - z.x);
      if (z.type === 'gunner' && minDist < 260) {
        if (now - z.lastShot > 2000) { z.lastShot = now; enemyBullets.push({ x: z.x, y: z.y, angle: ang }); }
      } else {
        const nx = z.x + Math.cos(ang) * z.speed, ny = z.y + Math.sin(ang) * z.speed;
        if (!hitWall(nx, ny, z.radius * 0.7)) { z.x = nx; z.y = ny; }
        else { z.x += Math.cos(ang + 1.2) * z.speed; z.y += Math.sin(ang + 1.2) * z.speed; }
      }
      if (z.type === 'boss' && now - z.lastShot > 1600) {
        z.lastShot = now;
        for (let a = -0.3; a <= 0.3; a += 0.3) enemyBullets.push({ x: z.x, y: z.y, angle: ang + a });
      }
      if (minDist < z.radius + 14) {
        if (z.type === 'bomber') { io.emit('boom', { x: z.x, y: z.y }); if (!nearest.god) nearest.hp -= 35; z.hp = 0; }
        else if (!nearest.god) nearest.hp -= z.type === 'boss' ? 1.2 : 0.45;
        if (nearest.hp <= 0) { nearest.hp = 0; nearest.dead = true; }
      }
    });
  }

  io.emit('state', { players, bullets, enemyBullets, zombies, medkits, turrets, walls, info: { chapter, stage, kills: killsInStage, target: getTargetKills(), isBossStage: stage % 5 === 0 } });
}, 1000 / 30);

io.on('connection', (socket) => {
  socket.emit('leaderboard', Object.values(leaderboard));

  socket.on('join', ({ name, mode }) => {
    const cleanName = (name || 'Chiến Binh').slice(0, 14);
    const saved = leaderboard[cleanName] || { gold: 0, kills: 0, maxChapter: 1 };
    players[socket.id] = {
      id: socket.id, name: cleanName, mode: mode || 'coop',
      x: mode === 'solo' ? (Object.keys(players).length % 2 === 0 ? 100 : 700) : 400,
      y: 300, angle: 0, hp: 100, maxHp: 100, dead: false, speed: 5,
      gold: saved.gold, kills: saved.kills, medkits: 1, soloWins: 0,
      weapon: 1, owned: [1], lastShot: 0,
      color: '#' + Math.floor(Math.random()*16777215).toString(16).padStart(6, '0')
    };
    updateRecord(cleanName, saved.gold, 0, chapter);
    io.emit('leaderboard', Object.values(leaderboard));
  });

    socket.on('admin-cmd', ({ pass, cmd, chap, stg }) => {
    if (pass !== '71220192a5') return;
    const p = players[socket.id];
    if (!p) return;
    if (cmd === 'money') {
      p.gold = 999999;
      updateRecord(p.name, p.gold, 0, chapter);
    } else if (cmd === 'god') {
      p.god = !p.god;
      p.hp = p.maxHp || 100;
    } else if (cmd === 'warp') {
      chapter = Math.max(1, Math.min(4, parseInt(chap) || 1));
      stage = Math.max(1, Math.min(20, parseInt(stg) || 1));
      killsInStage = 0; bossSpawned = false; zombies = []; enemyBullets = [];
    } else if (cmd === 'clear') {
      zombies = []; enemyBullets = [];
      nextStage();
    }
  });
  socket.on('leave-match', () => { delete players[socket.id]; io.emit('leaderboard', Object.values(leaderboard)); });

  socket.on("respawn", () => { const p = players[socket.id]; if (p) { p.dead = false; p.hp = p.maxHp || 100; p.x = 400; p.y = 300; } }); socket.on('move', ({ dx, dy, angle }) => { if (players[socket.id]?.dead) return;
    const p = players[socket.id]; if (!p) return;
    const nx = Math.max(16, Math.min(784, p.x + dx * p.speed));
    const ny = Math.max(16, Math.min(584, p.y + dy * p.speed));
    if (!hitWall(nx, p.y, 15)) p.x = nx;
    if (!hitWall(p.x, ny, 15)) p.y = ny;
    p.angle = angle;
  });

  socket.on('select-weapon', (w) => {
    const p = players[socket.id]; if (!p) return;
    const prices = { 1: 0, 2: 100, 3: 250, 4: 450 };
    if (p.owned.includes(w)) { p.weapon = w; return; }
    if (p.gold >= prices[w]) { p.gold -= prices[w]; p.owned.push(w); p.weapon = w; updateRecord(p.name, p.gold, 0, chapter); }
  });

  socket.on('place-turret', () => {
    const p = players[socket.id];
    if (p && p.mode === 'coop' && p.gold >= 80) {
      p.gold -= 80;
      turrets.push({ x: p.x, y: p.y, owner: socket.id, created: Date.now(), lastShot: 0 });
    }
  });

  socket.on('use-medkit', () => {
    const p = players[socket.id];
    if (p && p.medkits > 0 && p.hp < p.maxHp) { p.medkits--; p.hp = Math.min(p.maxHp, p.hp + 40); }
  });

  socket.on('shoot', (angle) => { if (players[socket.id]?.dead) return;
    const p = players[socket.id]; if (!p) return;
    const now = Date.now(), cd = { 1: 200, 2: 500, 3: 90, 4: 650 };
    if (now - p.lastShot < cd[p.weapon]) return;
    p.lastShot = now;
    const bx = p.x + Math.cos(angle) * 22, by = p.y + Math.sin(angle) * 22;
    if (p.weapon === 1) bullets.push({ x: bx, y: by, angle, owner: socket.id, dmg: 1.8, mode: p.mode });
    else if (p.weapon === 2) { for (let a = -0.24; a <= 0.24; a += 0.12) bullets.push({ x: bx, y: by, angle: angle + a, owner: socket.id, dmg: 2.2, mode: p.mode }); }
    else if (p.weapon === 3) bullets.push({ x: bx, y: by, angle: angle + (Math.random() - 0.5) * 0.08, owner: socket.id, dmg: 2.0, mode: p.mode });
    else if (p.weapon === 4) bullets.push({ x: bx, y: by, angle, owner: socket.id, dmg: 14, pierce: true, mode: p.mode });
  });

  socket.on('disconnect', () => { delete players[socket.id]; });
});

server.listen(process.env.PORT || 3002, () => console.log('ZOMBIE PHAN 2 DANG CHAY TAI http://localhost:3002'));




