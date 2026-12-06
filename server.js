const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));

const players = {};
let bullets = [];
let enemyBullets = [];
let zombies = [];
let medkits = [];
let zIdCounter = 1, mIdCounter = 1;
let chapter = 1, stage = 1, killsInStage = 0, bossSpawned = false, stageCooldown = false;

const walls = [
  { x: 200, y: 150, w: 60, h: 60 },
  { x: 540, y: 150, w: 60, h: 60 },
  { x: 200, y: 390, w: 60, h: 60 },
  { x: 540, y: 390, w: 60, h: 60 }
];

function hitWall(x, y, r) {
  return walls.some(w => x + r > w.x && x - r < w.x + w.w && y + r > w.y && y - r < w.y + w.h);
}

function getTargetKills() {
  return (stage % 5 === 0) ? 1 : (6 + stage * 2 + chapter * 5);
}

function spawnEnemy() { if (Object.keys(players).length === 0 || stageCooldown) return;
  if (stage % 5 === 0) {
    if (!bossSpawned && zombies.length === 0) {
      bossSpawned = true;
      const bossHp = 100 + chapter * 80 + stage * 12;
      zombies.push({ id: zIdCounter++, x: 400, y: 40, hp: bossHp, maxHp: bossHp, speed: 0.9 + chapter * 0.15, type: 'boss', radius: 38, lastShot: 0 });
    }
    return;
  }
  if (zombies.length >= 24) return;
  const side = Math.floor(Math.random() * 4);
  let x = Math.random() * 800, y = Math.random() * 600;
  if (side === 0) y = -20; else if (side === 1) x = 820; else if (side === 2) y = 620; else x = -20;

    const rand = Math.random();
  let type = 'normal', radius = 15, speed = 1.3 + chapter * 0.2, hp = 2 + chapter, armor = 0;
  if (rand < 0.16) { type = 'fast'; radius = 12; speed = 2.6 + chapter * 0.25; hp = 1 + chapter; }
  else if (rand < 0.30) { type = 'tank'; radius = 22; speed = 0.8 + chapter * 0.1; hp = 6 + chapter * 3; }
  else if (rand < 0.45) { type = 'gunner'; radius = 15; speed = 1.1 + chapter * 0.15; hp = 3 + chapter; }
  else if (rand < 0.60) { type = 'bomber'; radius = 14; speed = 2.2 + chapter * 0.2; hp = 2 + chapter; }
  else if (rand < 0.75) { type = 'armored'; radius = 17; speed = 1.0 + chapter * 0.15; hp = 4 + chapter * 2; armor = 6 + chapter * 3; }

  zombies.push({ id: zIdCounter++, x, y, hp, maxHp: hp, armor, maxArmor: armor, speed, type, radius, lastShot: 0 });
}
setInterval(spawnEnemy, 950);

setInterval(() => {
  if (Object.keys(players).length > 0 && medkits.length < 4 && Math.random() < 0.3) {
    let mx, my;
    do { mx = 50 + Math.random() * 700; my = 50 + Math.random() * 500; } while (hitWall(mx, my, 15));
    medkits.push({ id: mIdCounter++, x: mx, y: my });
  }
}, 4000);

function nextStage() { const wasBoss = (stage % 5 === 0); killsInStage = 0; bossSpawned = false; zombies = []; enemyBullets = []; if (stage < 20) stage++; else if (chapter < 4) { chapter++; stage = 1; } else { chapter = 1; stage = 1; } if (wasBoss) { stageCooldown = true; setTimeout(() => { stageCooldown = false; }, 3500); } }

setInterval(() => {
  const now = Date.now();
  for (let i = bullets.length - 1; i >= 0; i--) {
    const b = bullets[i];
    b.x += Math.cos(b.angle) * 14;
    b.y += Math.sin(b.angle) * 14;
    if (b.x < 0 || b.x > 800 || b.y < 0 || b.y > 600 || hitWall(b.x, b.y, 4)) { bullets.splice(i, 1); continue; }
    for (let j = zombies.length - 1; j >= 0; j--) {
      const z = zombies[j];
            if (Math.hypot(b.x - z.x, b.y - z.y) < z.radius + 6) {
        let dmgLeft = b.dmg;
        if (z.armor > 0) {
          const absorbed = Math.min(z.armor, dmgLeft * (b.pierce ? 0.5 : 1));
          z.armor -= absorbed;
          dmgLeft = b.pierce ? dmgLeft * 0.7 : Math.max(0, dmgLeft - absorbed);
        }
        z.hp -= dmgLeft;
        if (!b.pierce) bullets.splice(i, 1);
        if (z.hp <= 0) {
          if (z.type === 'bomber') {
            io.emit('boom', { x: z.x, y: z.y });
            zombies.forEach(oz => { if (oz.id !== z.id && Math.hypot(oz.x - z.x, oz.y - z.y) < 95) oz.hp -= 6; });
            Object.values(players).forEach(op => { if (Math.hypot(op.x - z.x, op.y - z.y) < 85) { op.hp -= 25; if (op.hp <= 0) { op.hp = op.maxHp || 100; op.x = 400; op.y = 300; } } });
          }
          if (Math.random() < 0.25 && medkits.length < 5) medkits.push({ id: mIdCounter++, x: z.x, y: z.y });
          const p = players[b.owner];
          if (p) {
            const reward = z.type === 'boss' ? 500 : (z.type === 'armored' || z.type === 'tank' ? 35 : 20);
            p.score += reward; p.gold += reward;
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
    eb.x += Math.cos(eb.angle) * 6.5;
    eb.y += Math.sin(eb.angle) * 6.5;
    if (eb.x < 0 || eb.x > 800 || eb.y < 0 || eb.y > 600 || hitWall(eb.x, eb.y, 6)) { enemyBullets.splice(i, 1); continue; }
    let hitP = false;
    Object.values(players).forEach(p => {
      if (Math.hypot(eb.x - p.x, eb.y - p.y) < 18) {
        p.hp -= 12; hitP = true;
        if (p.hp <= 0) { p.hp = p.maxHp || 100; p.x = 400; p.y = 300; }
      }
    });
    if (hitP) enemyBullets.splice(i, 1);
  }

  const pList = Object.values(players);
  if (pList.length > 0) {
    pList.forEach(p => {
      for (let k = medkits.length - 1; k >= 0; k--) {
        if (Math.hypot(p.x - medkits[k].x, p.y - medkits[k].y) < 28) { p.medkits = (p.medkits || 0) + 1; medkits.splice(k, 1); }
      }
    });

    zombies = zombies.filter(z => z.hp > 0); zombies.forEach(z => {
      let nearest = pList[0], minDist = Infinity;
      pList.forEach(p => { const d = Math.hypot(p.x - z.x, p.y - z.y); if (d < minDist) { minDist = d; nearest = p; } });
      const ang = Math.atan2(nearest.y - z.y, nearest.x - z.x);
      const nx = z.x + Math.cos(ang) * z.speed, ny = z.y + Math.sin(ang) * z.speed;
      if (!hitWall(nx, ny, z.radius * 0.7)) { z.x = nx; z.y = ny; }
      else { z.x += Math.cos(ang + 1.2) * z.speed; z.y += Math.sin(ang + 1.2) * z.speed; }

      if (z.type === 'boss' && now - z.lastShot > 1800) {
        z.lastShot = now;
        for (let a = -0.25; a <= 0.25; a += 0.25) enemyBullets.push({ x: z.x, y: z.y, angle: ang + a });
      }
      if (minDist < z.radius + 14) {
        nearest.hp -= z.type === 'boss' ? 1.2 : 0.45;
        if (nearest.hp <= 0) { nearest.hp = 100; nearest.x = 400; nearest.y = 300; }
      }
    });
  }

  io.emit('state', { players, bullets, enemyBullets, zombies, medkits, walls, info: { chapter, stage, kills: killsInStage, target: getTargetKills(), isBossStage: stage % 5 === 0 } });
}, 1000 / 30);

io.on('connection', (socket) => {
  socket.on('join', (name) => {
    players[socket.id] = {
      id: socket.id, name: (name || 'Lính').slice(0, 12), x: 400, y: 300, angle: 0, hp: 100, maxHp: 100, speed: 4.8, score: 0, gold: 0,
      weapon: 1, owned: [1], medkits: 0, lastShot: 0, color: '#' + Math.floor(Math.random()*16777215).toString(16).padStart(6, '0')
    };
  });
  socket.on('move', ({ dx, dy, angle }) => {
    const p = players[socket.id]; if (!p) return;
    const nx = Math.max(16, Math.min(784, p.x + dx * (p.speed || 4.8))), ny = Math.max(16, Math.min(584, p.y + dy * (p.speed || 4.8)));
    if (!hitWall(nx, p.y, 15)) p.x = nx;
    if (!hitWall(p.x, ny, 15)) p.y = ny;
    p.angle = angle;
  });
  socket.on("buy-item", (item) => { const p = players[socket.id]; if (!p) return; if (item === "medkit" && p.gold >= 40) { p.gold -= 40; p.medkits = (p.medkits || 0) + 1; } else if (item === "maxhp" && p.gold >= 120) { p.gold -= 120; p.maxHp = (p.maxHp || 100) + 25; p.hp = p.maxHp; } else if (item === "speed" && p.gold >= 120) { p.gold -= 120; p.speed = (p.speed || 4.8) + 0.8; } }); socket.on("use-medkit", () => { const p = players[socket.id]; if (p && p.medkits > 0 && p.hp < 100) { p.medkits--; p.hp = Math.min(p.maxHp || 100, p.hp + 35); } }); socket.on('select-weapon', (w) => {
    const p = players[socket.id]; if (!p) return;
    const prices = { 1: 0, 2: 100, 3: 250, 4: 400 };
    if (p.owned.includes(w)) { p.weapon = w; return; }
    if (p.gold >= prices[w]) { p.gold -= prices[w]; p.owned.push(w); p.weapon = w; }
  });
  socket.on('shoot', (angle) => {
    const p = players[socket.id]; if (!p) return;
    const now = Date.now(), cooldowns = { 1: 220, 2: 550, 3: 95, 4: 700 };
    if (now - p.lastShot < cooldowns[p.weapon]) return;
    p.lastShot = now;
    const bx = p.x + Math.cos(angle) * 22, by = p.y + Math.sin(angle) * 22;
    if (p.weapon === 1) bullets.push({ x: bx, y: by, angle, owner: socket.id, dmg: 1.5 });
    else if (p.weapon === 2) { for (let a = -0.24; a <= 0.24; a += 0.12) bullets.push({ x: bx, y: by, angle: angle + a, owner: socket.id, dmg: 1.3 }); }
    else if (p.weapon === 3) bullets.push({ x: bx, y: by, angle: angle + (Math.random() - 0.5) * 0.08, owner: socket.id, dmg: 1.2 }); else if (p.weapon === 4) bullets.push({ x: bx, y: by, angle, owner: socket.id, dmg: 8 });
  });
  socket.on('disconnect', () => { delete players[socket.id]; });
});

server.listen(process.env.PORT || 3001, () => console.log('GAME ZOMBIE FULL DANG CHAY TAI http://localhost:3001'));






