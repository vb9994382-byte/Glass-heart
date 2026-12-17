/* GLASS HEART — Created by VinhVinh */
'use strict';
// Chỉnh ngưỡng tại đây. openAngle/curlAngle: góc khớp ngón (độ). *Hold: thời gian giữ (ms).
// Nhận nhầm thì tăng Hold/confidence; khó nhận thì giảm openAngle hoặc tăng curlAngle.
const CONFIG = {openAngle:140, curlAngle:130, openHold:250, fistHold:200, detect:.6, track:.5, smooth:.55, lostMs:700, model:0, trackEvery:55};
// CDN ghim phiên bản
const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';
const MP_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/';

const $ = id => document.getElementById(id);
const video = $('video'), skel = $('skeleton'), sk = skel.getContext('2d');
[...'GLASS HEART'].forEach((c, i) => {
  const s = document.createElement('span');
  s.textContent = c; s.ariaHidden = true;
  s.style.animationDelay = `${i * .09}s, ${i * .12}s`;
  $('title').append(s);
});

let THREE, renderer, scene, camera, heart, glow, points, shards, shardMat, glassMat, shine;
let W = innerWidth, H = innerHeight, hands, stream, audio, facing = 'user', tracking = false, busy = false;
let state = 'IDLE', stateT = 0, h1 = -1, clock = 0;
const newSlot = () => ({seen:-1e9, x:0, y:0, s:80, label:'', lm:null, open:0, fist:0, armed:false});
const slots = [newSlot(), newSlot()];
const pos = {x:0, y:0}, from = {x:0, y:0};
let flyT = 0;

const TEXT = {
  IDLE:'Xòe đủ 5 ngón của một bàn tay trước camera',
  HEART_FORMING:'Trái tim đang kết tinh…',
  HEART_ATTACHED_TO_HAND_1:'Đưa tay thứ hai vào, rồi nắm tay thứ nhất để trao tim',
  TRANSFER_TRIGGER:'Tim vẫn an toàn. Hãy xòe bàn tay thứ hai vào khung hình',
  HEART_FLYING_TO_HAND_2:'Trái tim đang bay sang tay kia…',
  HEART_ATTACHED_TO_HAND_2:'Xòe tay nhận tim, rồi nắm lại để làm vỡ',
  HEART_COMPRESSING:'Trái tim đang co lại…',
  HEART_SHATTERING:'Vỡ thành muôn mảnh pha lê'
};
function setState(s) {
  state = s; stateT = 0;
  slots.forEach(h => h.fist = 0);
  $('status').textContent = TEXT[s];
}
const fail = msg => { $('error').textContent = msg; };

/* ---------- Đồ họa ---------- */
const N = 400, P = new Float32Array(N*3), C = new Float32Array(N*4), V = new Float32Array(N*3), L = new Float32Array(N), M = new Float32Array(N);
let next = 0;
function spawn(x, y, z, vx, vy, vz, life) {
  const i = next = (next + 1) % N;
  P[i*3] = x; P[i*3+1] = y; P[i*3+2] = z; V[i*3] = vx; V[i*3+1] = vy; V[i*3+2] = vz; L[i] = M[i] = life;
}
const rnd = a => (Math.random() - .5) * 2 * a;

function dotTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), r = g.createRadialGradient(32,32,0,32,32,32);
  r.addColorStop(0,'#fff'); r.addColorStop(.25,'#ffb0d4cc'); r.addColorStop(1,'#ff4f9a00');
  g.fillStyle = r; g.fillRect(0,0,64,64);
  return new THREE.CanvasTexture(c);
}

async function initGraphics() {
  THREE = await import(THREE_URL);
  renderer = new THREE.WebGLRenderer({canvas:$('scene'), alpha:true, antialias:false, powerPreference:'high-performance'});
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.25));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(35, 1, 1, 20000);

  // Môi trường phản chiếu tạo bằng mã, không cần tệp ảnh
  const env = new THREE.Scene(); env.background = new THREE.Color('#351126');
  const panel = new THREE.PlaneGeometry(3, 6);
  [['#ffffff',-5,3,2],['#ff77b5',5,0,1],['#ffd6ea',0,6,-3],['#8a7bff',2,-4,5]].forEach(([c,x,y,z]) => {
    const m = new THREE.Mesh(panel, new THREE.MeshBasicMaterial({color:c, side:THREE.DoubleSide}));
    m.position.set(x,y,z); m.lookAt(0,0,0); env.add(m);
  });
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(env, .03).texture;
  const sun = new THREE.DirectionalLight('#fff', 2); sun.position.set(-1,2,3);
  scene.add(sun, new THREE.AmbientLight('#ffb6d5', .6));

  const s = new THREE.Shape();
  s.moveTo(0,-1);
  s.bezierCurveTo(-.3,-.65,-1.15,-.15,-1.15,.4);
  s.bezierCurveTo(-1.15,1.05,-.25,1.15,0,.55);
  s.bezierCurveTo(.25,1.15,1.15,1.05,1.15,.4);
  s.bezierCurveTo(1.15,-.15,.3,-.65,0,-1);
  // Cắt giác: các vòng đỉnh so le tạo mặt tam giác phẳng như pha lê
  const o = s.getSpacedPoints(48).slice(0,48).reverse(), tri = [], col = [];
  const ring = (k, z, off) => Array.from({length:24}, (_, i) => { const p = o[(i*2+off)%48]; return [p.x*k*.4, ((p.y-.08)*k)*.4, z*.4]; });
  const rings = [ring(1,0,0), ring(.82,.3,1), ring(.48,.5,2)];
  const face = (a,b,c) => {
    const tint = new THREE.Color().setHSL(.9+Math.random()*.08, .9, .55+Math.random()*.35);
    [[a,b,c],[a,c,b]].forEach((t, back) => t.forEach(p => { tri.push(p[0], p[1], back ? -p[2] : p[2]); col.push(tint.r, tint.g, tint.b); }));
  };
  for (let k = 0; k < 2; k++) for (let i = 0; i < 24; i++) {
    const A = rings[k], B = rings[k+1], j = (i+1)%24;
    face(A[i],A[j],B[i]); face(B[i],A[j],B[j]);
  }
  for (let i = 0; i < 24; i++) face(rings[2][i], rings[2][(i+1)%24], [0,0,.23]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(tri,3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col,3));
  geo.computeVertexNormals();
  glassMat = new THREE.MeshPhysicalMaterial({vertexColors:true, emissive:'#ff2f86', emissiveIntensity:.18, roughness:0, metalness:.35,
    clearcoat:1, iridescence:1, flatShading:true, transparent:true, opacity:.6, envMapIntensity:2.8, depthWrite:false});
  // Lớp lấp lánh: viền sáng, tia lóe di chuyển và ánh ngũ sắc
  shine = {value:0};
  const rim = new THREE.ShaderMaterial({uniforms:{t:shine}, transparent:true, depthWrite:false, blending:THREE.AdditiveBlending,
    vertexShader:'varying vec3 n,v;void main(){vec4 p=modelViewMatrix*vec4(position,1.);n=normalMatrix*normal;v=-p.xyz;gl_Position=projectionMatrix*p;}',
    fragmentShader:'uniform float t;varying vec3 n,v;void main(){vec3 N=normalize(n);float f=pow(1.-abs(dot(N,normalize(v))),2.);float g=pow(max(dot(N,normalize(vec3(sin(t*1.3),cos(t*.9),.8))),0.),30.);vec3 r=.5+.5*cos(6.28*(N.x+N.y+t*.15+vec3(0.,.33,.67)));gl_FragColor=vec4(vec3(1.,.65,.85)*f+mix(vec3(1.),r,.5)*g+r*.3,clamp(f*.6+g+.15,0.,1.));}'});
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 1), new THREE.LineBasicMaterial({color:'#ffe3f0', transparent:true, opacity:.4}));
  const tex = dotTexture();
  glow = new THREE.Sprite(new THREE.SpriteMaterial({map:tex, transparent:true, opacity:.3, depthWrite:false, blending:THREE.AdditiveBlending}));
  glow.scale.setScalar(.75);
  heart = new THREE.Group(); heart.add(glow, new THREE.Mesh(geo, glassMat), new THREE.Mesh(geo, rim), edges);
  scene.add(heart);

  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.BufferAttribute(P,3));
  pg.setAttribute('color', new THREE.BufferAttribute(C,4));
  points = new THREE.Points(pg, new THREE.PointsMaterial({map:tex, size:11*renderer.getPixelRatio(), sizeAttenuation:false,
    vertexColors:true, transparent:true, depthWrite:false}));
  points.frustumCulled = false; scene.add(points);

  shardMat = new THREE.MeshPhysicalMaterial({color:'#ff9ac8', emissive:'#ff3d8f', emissiveIntensity:.35, roughness:.05,
    metalness:.3, flatShading:true, transparent:true, side:THREE.DoubleSide, envMapIntensity:2.5});
  const sg = new THREE.TetrahedronGeometry(1);
  shards = Array.from({length:55}, () => {
    const m = new THREE.Mesh(sg, shardMat); m.visible = false; m.userData.v = new THREE.Vector3(); scene.add(m); return m;
  });
  resize();
  requestAnimationFrame(loop);
}
function resize() {
  W = innerWidth; H = innerHeight;
  skel.width = W; skel.height = H;
  if (!renderer) return;
  renderer.setSize(W, H, false);
  camera.aspect = W/H;
  camera.position.z = H/2 / Math.tan(camera.fov*Math.PI/360); // 1 đơn vị = 1 pixel tại z=0
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);

/* ---------- Âm thanh vỡ kính (Web Audio) ---------- */
function crash() {
  if (!audio) return;
  const t = audio.currentTime;
  const buf = audio.createBuffer(1, audio.sampleRate*.5, audio.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = rnd(1) * Math.pow(1 - i/d.length, 5);
  const n = audio.createBufferSource(), f = audio.createBiquadFilter();
  f.type = 'highpass'; f.frequency.value = 1800; n.buffer = buf; n.connect(f).connect(audio.destination); n.start(t);
  for (let i = 0; i < 14; i++) {
    const o = audio.createOscillator(), g = audio.createGain(), at = t + Math.random()*.35;
    o.frequency.value = 2000 + Math.random()*5000;
    g.gain.setValueAtTime(.07, at); g.gain.exponentialRampToValueAtTime(.001, at+.3);
    o.connect(g).connect(audio.destination); o.start(at); o.stop(at+.3);
  }
}

function chime() {
  if (!audio) return;
  audio.resume();
  [880,1175,1568,2093,2637].forEach((hz, i) => {
    const o = audio.createOscillator(), g = audio.createGain(), at = audio.currentTime + i*.09;
    o.frequency.value = hz;
    g.gain.setValueAtTime(.001, at); g.gain.exponentialRampToValueAtTime(.18, at+.02); g.gain.exponentialRampToValueAtTime(.001, at+.7);
    o.connect(g).connect(audio.destination); o.start(at); o.stop(at+.7);
  });
}

/* ---------- Theo dõi tay ---------- */
const dist = (a, b) => Math.hypot(a.x-b.x, a.y-b.y, (a.z||0)-(b.z||0));
function angle(a, b, c) {
  const u = [a.x-b.x, a.y-b.y, a.z-b.z], v = [c.x-b.x, c.y-b.y, c.z-b.z];
  const cos = (u[0]*v[0]+u[1]*v[1]+u[2]*v[2]) / (Math.hypot(...u)*Math.hypot(...v) || 1);
  return Math.acos(Math.max(-1, Math.min(1, cos))) * 180/Math.PI;
}
function gesture(p) {
  const f = [5,9,13,17];
  const ext = f.filter(m => angle(p[m],p[m+1],p[m+3]) > CONFIG.openAngle && dist(p[m+3],p[0]) > dist(p[m+1],p[0])*1.08).length;
  const curl = f.filter(m => angle(p[m],p[m+1],p[m+3]) < CONFIG.curlAngle || dist(p[m+3],p[0]) < dist(p[m+1],p[0])*1.12).length;
  const thumb = angle(p[2],p[3],p[4]) > 130 && dist(p[4],p[17]) > dist(p[3],p[17]);
  return {open: ext === 4 && thumb, fist: curl >= 3};
}
const visible = h => performance.now() - h.seen < CONFIG.lostMs;
let lastResult = 0;
function onResults(r) {
  if (!tracking) return;
  const now = performance.now(), dt = Math.min(now - lastResult, 100); lastResult = now;
  const vw = video.videoWidth, vh = video.videoHeight, k = Math.max(W/vw, H/vh);
  const det = (r.multiHandLandmarks || []).slice(0,2).map((lm, i) => {
    const pts = lm.map(p => {
      const x = p.x*vw*k - (vw*k-W)/2;
      return {x: facing === 'user' ? W-x : x, y: p.y*vh*k - (vh*k-H)/2};
    });
    const ids = [0,5,9,13,17];
    return {pts, x: ids.reduce((a,j) => a+pts[j].x, 0)/5, y: ids.reduce((a,j) => a+pts[j].y, 0)/5,
      s: dist(pts[0], pts[9]), label: r.multiHandedness[i].label,
      g: gesture(r.multiHandWorldLandmarks?.[i] || lm)};
  });
  // Ghép theo vị trí + tay trái/phải để vai trò không đổi khi thứ tự phát hiện đổi
  const cost = (d, h) => h.seen < 0 ? .5 : Math.hypot(d.x-h.x, d.y-h.y)/W + (d.label === h.label ? 0 : .35);
  let map = [];
  if (det.length === 1) map = [cost(det[0],slots[0]) <= cost(det[0],slots[1]) ? 0 : 1];
  if (det.length === 2) map = cost(det[0],slots[0]) + cost(det[1],slots[1]) <= cost(det[0],slots[1]) + cost(det[1],slots[0]) ? [0,1] : [1,0];
  det.forEach((d, i) => {
    const h = slots[map[i]], fresh = !visible(h), a = fresh ? 1 : CONFIG.smooth;
    h.x += (d.x-h.x)*a; h.y += (d.y-h.y)*a; h.s += (d.s-h.s)*a;
    h.lm = d.pts; h.label = d.label; h.seen = now;
    if (fresh) h.open = h.fist = 0;
    h.pose = d.g.open ? 'xòe' : d.g.fist ? 'nắm' : '…';
    // Trễ: cộng dần khi đúng cử chỉ, giảm nhanh khi sai
    h.open = Math.max(0, Math.min(1000, h.open + (d.g.open ? dt : -2*dt)));
    h.fist = Math.max(0, Math.min(1000, h.fist + (d.g.fist ? dt : -2*dt)));
    if (h.open >= CONFIG.openHold) h.armed = true;
  });
  $('gest').textContent = det.length ? 'Đang thấy: ' + map.map(i => `tay ${h1 < 0 ? i+1 : i === h1 ? 1 : 2} ${slots[i].pose}`).join(', ') : 'Chưa thấy bàn tay';
}

/* ---------- Máy trạng thái ---------- */
const anchor = h => ({x: h.x, y: h.y - h.s*.4});
const heartSize = h => h.s * 1.25 * $('size').value;
let size = 120;
const made = h => visible(h) && h.armed && h.fist >= CONFIG.fistHold;
function follow(h, dt) {
  if (!visible(h)) return;
  const a = anchor(h), e = 1 - Math.exp(-14*dt);
  pos.x += (a.x-pos.x)*e; pos.y += (a.y-pos.y)*e; size += (heartSize(h)-size)*e;
}
function update(dt) {
  stateT += dt;
  const A = slots[h1], B = slots[1-h1];
  switch (state) {
    case 'IDLE': {
      const i = slots.findIndex(h => visible(h) && h.open >= CONFIG.openHold);
      if (i >= 0) { h1 = i; Object.assign(pos, anchor(slots[i])); size = heartSize(slots[i]); setState('HEART_FORMING'); chime();
        for (let k = 0; k < 90; k++) { const a = k*.07, r = size*(.5+Math.random());
          spawn(pos.x-W/2+Math.cos(a)*r, H/2-pos.y+Math.sin(a)*r, 40, -Math.cos(a)*r/1.4, -Math.sin(a)*r/1.4, 0, 1.4); }
      }
      break;
    }
    case 'HEART_FORMING':
      follow(A, dt);
      for (let i = 0; i < 8; i++) {
        const ox = rnd(size*1.3), oy = rnd(size*1.3), t = .7;
        spawn(pos.x-W/2+ox, H/2-pos.y+oy, rnd(40), -ox/t, -oy/t, 0, t);
      }
      if (stateT > 1.8) setState('HEART_ATTACHED_TO_HAND_1');
      break;
    case 'HEART_ATTACHED_TO_HAND_1':
      follow(A, dt);
      if (made(A)) setState('TRANSFER_TRIGGER');
      break;
    case 'TRANSFER_TRIGGER':
      follow(A, dt);
      if (visible(B) && B.open >= CONFIG.openHold) { Object.assign(from, pos); flyT = 0; chime(); setState('HEART_FLYING_TO_HAND_2'); }
      break;
    case 'HEART_FLYING_TO_HAND_2': {
      if (!visible(B)) { $('status').textContent = 'Tạm mất tay nhận, đưa tay đó trở lại'; break; }
      $('status').textContent = TEXT[state];
      flyT = Math.min(1, flyT + dt/1.7);
      const t = flyT*flyT*(3-2*flyT), u = 1-t, to = anchor(B);
      const cx = (from.x+to.x)/2, cy = Math.min(from.y,to.y) - H*.2;
      pos.x = u*u*from.x + 2*u*t*cx + t*t*to.x; pos.y = u*u*from.y + 2*u*t*cy + t*t*to.y;
      size += (heartSize(B)-size) * Math.min(1, dt*3);
      for (let i = 0; i < 7; i++) spawn(pos.x-W/2+rnd(size*.25), H/2-pos.y+rnd(size*.25), rnd(30), rnd(35), rnd(35), 0, .5+Math.random()*.8);
      if (flyT === 1) { B.armed = false; B.open = 0; setState('HEART_ATTACHED_TO_HAND_2'); chime(); }
      break;
    }
    case 'HEART_ATTACHED_TO_HAND_2':
      follow(B, dt);
      if (made(B)) setState('HEART_COMPRESSING');
      break;
    case 'HEART_COMPRESSING':
      follow(B, dt);
      if (stateT > 1.8) { shatter(); setState('HEART_SHATTERING'); }
      break;
    case 'HEART_SHATTERING':
      if (stateT > 3.4) reset();
  }
}
function shatter() {
  crash();
  const x = pos.x-W/2, y = H/2-pos.y;
  shardMat.opacity = .9;
  shards.forEach(m => {
    const a = Math.random()*Math.PI*2, v = size*(.4+Math.random()*1.6);
    m.position.set(x+rnd(size*.3), y+rnd(size*.3), rnd(size*.15));
    m.userData.v.set(Math.cos(a)*v, Math.sin(a)*v, rnd(size));
    m.scale.set(size*(.02+Math.random()*.07), size*(.02+Math.random()*.05), size*.012);
    m.rotation.set(rnd(3), rnd(3), rnd(3)); m.visible = true;
  });
}
function reset() {
  shards?.forEach(m => m.visible = false);
  L.fill(0); h1 = -1;
  slots.forEach(h => Object.assign(h, newSlot()));
  setState('IDLE');
}

/* ---------- Vòng lặp ---------- */
let prev = 0, lastFrame = -1, sentAt = 0;
function loop(ms) {
  requestAnimationFrame(loop);
  const dt = Math.min((ms-prev)/1000, .05); prev = ms; clock += dt;
  if (tracking && !busy && video.readyState >= 2 && video.currentTime !== lastFrame && ms - sentAt >= CONFIG.trackEvery) {
    sentAt = ms; busy = true; lastFrame = video.currentTime;
    hands.send({image:video}).catch(() => fail('Lỗi nhận diện tay. Hãy tải lại trang.')).finally(() => busy = false);
  }
  const intro = document.body.classList.contains('start');
  if (!intro && tracking) update(dt);

  const squeeze = state === 'HEART_COMPRESSING' ? Math.min(1, stateT/1.8) : 0;
  heart.visible = intro || !['IDLE','HEART_SHATTERING'].includes(state);
  let x = pos.x, y = pos.y, s = size;
  if (intro) { x = W/2; y = H*.46 + Math.sin(clock*1.5)*8; s = Math.min(W*.65, H*.34) * (1+Math.sin(clock*2)*.025); }
  if (state === 'HEART_FORMING') s *= 1 - Math.pow(1-Math.min(1, stateT/1.8), 3);
  s *= 1 - squeeze*.38;
  heart.position.set(x-W/2 + rnd(squeeze*4), H/2-y + rnd(squeeze*4), 0);
  heart.scale.setScalar(Math.max(s, .01));
  heart.rotation.y = Math.sin(clock*.9)*.45;
  shine.value = clock;
  glassMat.emissiveIntensity = .18 + squeeze*1.4;
  glow.material.opacity = .25 + squeeze*.65;
  if (heart.visible && Math.random() < .35) spawn(x-W/2+rnd(s*.6), H/2-y+rnd(s*.55), rnd(30), rnd(8), 10+rnd(8), 0, 1.2);

  const slow = state === 'HEART_SHATTERING' && stateT < .7 ? .25 : 1, step = dt*slow;
  if (state === 'HEART_SHATTERING') {
    shardMat.opacity = .9 * Math.max(0, 1 - Math.max(0, stateT-1.2)/2);
    shards.forEach((m, i) => {
      m.position.addScaledVector(m.userData.v, step);
      m.userData.v.y -= size*.6*step;
      m.rotation.x += step*(1+i%5); m.rotation.y += step*(1+i%3);
      if (stateT > 1.2 && Math.random() < .03) spawn(m.position.x, m.position.y, m.position.z, rnd(15), rnd(15), 0, .8);
    });
  }
  for (let i = 0; i < N; i++) {
    L[i] = Math.max(0, L[i]-step);
    const f = L[i] > 0 ? L[i]/M[i] : 0;
    for (let j = 0; j < 3; j++) P[i*3+j] += V[i*3+j]*step;
    C[i*4] = 1; C[i*4+1] = .72; C[i*4+2] = .88; C[i*4+3] = f;
  }
  points.geometry.attributes.position.needsUpdate = points.geometry.attributes.color.needsUpdate = true;
  drawBones();
  renderer.render(scene, camera);
}
const CHAINS = [[0,1,2,3,4],[0,5,6,7,8],[5,9,10,11,12],[9,13,14,15,16],[13,17,18,19,20],[0,17]];
function drawBones() {
  sk.clearRect(0,0,W,H);
  if (!$('bones').checked) return;
  slots.forEach((h, i) => {
    if (!visible(h) || !h.lm) return;
    sk.strokeStyle = sk.fillStyle = h1 < 0 || i === h1 ? '#ffd0e4' : '#a9d8ff';
    sk.lineWidth = 2; sk.beginPath();
    CHAINS.forEach(c => c.forEach((j, n) => sk[n ? 'lineTo' : 'moveTo'](h.lm[j].x, h.lm[j].y)));
    sk.stroke();
    h.lm.forEach(p => sk.fillRect(p.x-3, p.y-3, 6, 6));
  });
}

/* ---------- Camera ---------- */
const stopCamera = () => { stream?.getTracks().forEach(t => t.stop()); stream = null; };
async function openCamera(mode) {
  stopCamera();
  stream = await navigator.mediaDevices.getUserMedia({audio:false, video:{facingMode:{ideal:mode}, width:{ideal:640}, height:{ideal:480}}});
  video.srcObject = stream;
  await video.play();
  facing = stream.getVideoTracks()[0].getSettings().facingMode || 'user';
  video.classList.toggle('mirror', facing === 'user');
}
const cameraError = e => ({
  NotAllowedError:'Bạn đã từ chối quyền camera. Hãy cho phép trong cài đặt trình duyệt rồi thử lại.',
  NotFoundError:'Không tìm thấy camera trên thiết bị này.',
  NotReadableError:'Camera đang được ứng dụng khác sử dụng.'
}[e.name] || 'Không mở được camera. Hãy thử lại.');

function loadHands() {
  return new Promise((ok, no) => {
    if (window.Hands) return ok();
    const s = document.createElement('script');
    s.src = MP_URL + 'hands.js'; s.crossOrigin = 'anonymous';
    s.onload = ok; s.onerror = () => { s.remove(); no(); };
    document.head.append(s);
  });
}
const graphics = initGraphics();
graphics.catch(() => fail('Không tải được đồ họa 3D. Kiểm tra mạng và WebGL rồi tải lại trang.'));

$('startBtn').onclick = async () => {
  const b = $('startBtn');
  if (!navigator.mediaDevices?.getUserMedia) return fail('Trình duyệt không hỗ trợ camera, hoặc trang chưa chạy trên HTTPS/localhost.');
  b.disabled = true; b.textContent = 'ĐANG TẢI…'; fail('');
  try {
    audio ||= new (window.AudioContext || window.webkitAudioContext)();
    chime();
    try { await openCamera('user'); } catch (e) { throw new Error(cameraError(e)); }
    try {
      await graphics; await loadHands();
      hands = new window.Hands({locateFile: f => MP_URL + f});
      hands.setOptions({maxNumHands:2, modelComplexity:CONFIG.model, selfieMode:false,
        minDetectionConfidence:CONFIG.detect, minTrackingConfidence:CONFIG.track});
      hands.onResults(onResults);
      await hands.initialize();
    } catch { throw new Error('Không tải được thư viện hoặc mô hình nhận diện tay. Kiểm tra mạng rồi thử lại.'); }
    document.body.classList.remove('start');
    tracking = true; reset();
  } catch (e) {
    stopCamera(); fail(e.message);
    b.disabled = false; b.textContent = 'THỬ LẠI';
  }
};
$('flipBtn').onclick = async () => {
  const b = $('flipBtn'), old = facing, want = old === 'user' ? 'environment' : 'user';
  b.disabled = true; tracking = false; fail('');
  try {
    await openCamera(want);
    if (facing === old) fail('Thiết bị không cung cấp camera còn lại.');
  } catch (e) {
    fail(cameraError(e));
    await openCamera(old).catch(() => fail('Mất kết nối camera. Hãy tải lại trang.'));
  }
  slots.forEach(h => { h.seen = -1e9; h.open = h.fist = 0; h.armed = false; });
  hands.reset(); tracking = true; b.disabled = false;
  setTimeout(() => fail(''), 3500);
};
$('resetBtn').onclick = reset;
addEventListener('pagehide', () => { tracking = false; stopCamera(); });
addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
