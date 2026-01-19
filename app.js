let video, procCanvas, procCtx, statusEl, debugCanvas, debugCtx;
let cvReady = false;
const settings = { wreath:true, starburst:true, garland:true, brightnessThreshold:120, debug:false, realistic:true };
// particle system state
let particlesCanvas, particlesCtx;
let particles = [];
let lastFrameTime = performance.now();
let ceilingActivePrev = false;
let prevGray = null;
let lastInteraction = 0;
let garlandSwaying = false;

function onOpenCvReady() {
  cv['onRuntimeInitialized']=()=>{ cvReady = true; updateStatus('OpenCV ready'); startCamera(); };
}



function updateStatus(t){ if(!statusEl) statusEl = document.getElementById('status'); statusEl.textContent = t; }

async function startCamera(){
  video = document.getElementById('video');
  procCanvas = document.getElementById('procCanvas');
  procCtx = procCanvas.getContext('2d');
  debugCanvas = document.getElementById('debugCanvas');
  debugCtx = debugCanvas.getContext('2d');
  particlesCanvas = document.getElementById('particlesCanvas');
  particlesCtx = particlesCanvas && particlesCanvas.getContext ? particlesCanvas.getContext('2d') : null;
  try{
    const stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}, audio:false});
    video.srcObject = stream;
    video.onloadedmetadata = ()=>{ video.play(); setupProcessing(); };
  }catch(e){ updateStatus('Camera denied or unavailable'); console.error(e); }
}

function setupProcessing(){
  procCanvas.width = video.videoWidth; procCanvas.height = video.videoHeight;
  if(debugCanvas){ debugCanvas.width = video.videoWidth; debugCanvas.height = video.videoHeight; }
  if(particlesCanvas){ particlesCanvas.width = video.videoWidth; particlesCanvas.height = video.videoHeight; particlesCanvas.hidden = false; }
  // read initial control values
  updateControlsFromDOM();
  updateStatus('Detecting...');
  requestAnimationFrame(processFrame);
}

function showOverlay(id,x,y,w,h,scale=1,rotate=0){
  const el = document.getElementById(id);
  if(!el) return;
  el.hidden = false;
  // position based on video natural size mapped to element size
  const vw = video.clientWidth, vh = video.clientHeight;
  const sx = vw / video.videoWidth, sy = vh / video.videoHeight;
  const left = x * sx, top = y * sy;
  // compute display width in CSS px
  const displayW = w * sx * scale;
  // preserve aspect ratio if known
  const aspect = parseFloat(el.dataset.aspect) || (el.naturalWidth && el.naturalHeight ? (el.naturalWidth / el.naturalHeight) : (w / Math.max(1,h)));
  const displayH = displayW / Math.max(0.01, aspect);
  el.style.left = `${left - displayW/2}px`;
  el.style.top = `${top - displayH/2}px`;
  el.style.width = `${displayW}px`;
  el.style.height = `${displayH}px`;
  el.style.transform = `rotate(${rotate}deg)`;
}

function hideAll(){ ['wreath','starburst','garland'].forEach(id=>{const el=document.getElementById(id); if(el) el.hidden=true;}); }

function processFrame(){
  if(video.readyState < 2){ requestAnimationFrame(processFrame); return; }
  procCanvas.width = video.videoWidth; procCanvas.height = video.videoHeight;
  procCtx.drawImage(video,0,0,procCanvas.width,procCanvas.height);

  if(!cvReady){ requestAnimationFrame(processFrame); return; }

  try{
    const src = cv.imread(procCanvas);
    const gray = new cv.Mat();
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
    // detect edges
    const edges = new cv.Mat();
    cv.Canny(gray, edges, 80, 200);

    // Hough lines to find prominent horizontal lines (ceiling line)
    const lines = new cv.Mat();
    cv.HoughLinesP(edges, lines, 1, Math.PI/180, 80, procCanvas.width*0.3, 20);

    // simple ceiling detection: bright band near top
    const topROI = gray.roi(new cv.Rect(0,0,gray.cols,Math.max(20, Math.floor(gray.rows*0.12))));
    const mean = cv.mean(topROI)[0];

    // door detection: find contours and pick tall rectangular contour
    const contours = new cv.MatVector();
    const hierarchy = new cv.Mat();
    cv.findContours(edges, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
    let doorRect = null;
    for(let i=0;i<contours.size();i++){
      const cnt = contours.get(i);
      const rect = cv.boundingRect(cnt);
      const area = rect.width*rect.height;
      if(area < (src.cols*src.rows)*0.01) continue;
      const aspect = rect.height / rect.width;
      // door-like: tall and reasonably centered vertically
      if(aspect > 1.6 && rect.height > src.rows*0.25){
        doorRect = rect; break;
      }
    }

    // Find longest horizontal line from Hough
    let longestLine = null; let longestLen = 0;
    for(let i=0;i<lines.rows;i++){
      const x1 = lines.data32S[i*4], y1 = lines.data32S[i*4+1];
      const x2 = lines.data32S[i*4+2], y2 = lines.data32S[i*4+3];
      const len = Math.hypot(x2-x1,y2-y1);
      const angle = Math.abs((Math.atan2(y2-y1,x2-x1)*180/Math.PI));
      if(len>longestLen && angle < 20){ longestLen = len; longestLine = {x1,y1,x2,y2}; }
    }

    // Decide overlays (respect user toggles)
    hideAll();
    if(doorRect && settings.wreath){
      const centerX = doorRect.x + doorRect.width/2;
      const topY = doorRect.y + doorRect.height*0.06;
      showOverlay('wreath', centerX, topY, doorRect.width*0.6, doorRect.width*0.6, 1);
    }

    // particle-based starbursts: spawn a burst when ceiling becomes active
    if(settings.starburst){
      if(mean > settings.brightnessThreshold){
        if(!ceilingActivePrev){
          // spawn a burst at center-top
          spawnBurst(procCanvas.width*0.5, procCanvas.height*0.12);
        }
        ceilingActivePrev = true;
      }else{ ceilingActivePrev = false; }
    }

    if(longestLine && settings.garland){
      const lx = (longestLine.x1 + longestLine.x2)/2;
      const ly = (longestLine.y1 + longestLine.y2)/2;
      const angle = Math.atan2(longestLine.y2-longestLine.y1,longestLine.x2-longestLine.x1)*180/Math.PI;
      showOverlay('garland', lx, ly, longestLen, 60, 1, angle);
      // detect motion near garland to trigger interaction
      try{
        if(prevGray){
          const rx = Math.max(0, Math.floor(lx - longestLen*0.25));
          const rw = Math.min(prevGray.cols - rx, Math.max(20, Math.floor(longestLen*0.5)));
          const ry = Math.max(0, Math.floor(ly - 40));
          const rh = Math.min(prevGray.rows - ry, 80);
          if(rw>5 && rh>5){
            const diff = new cv.Mat();
            const thresh = new cv.Mat();
            cv.absdiff(gray, prevGray, diff);
            cv.threshold(diff, thresh, 25, 255, cv.THRESH_BINARY);
            const roi = thresh.roi(new cv.Rect(rx,ry,rw,rh));
            const nz = cv.countNonZero(roi);
            const motionRatio = nz / (rw*rh);
            roi.delete(); diff.delete(); thresh.delete();
            const now = performance.now();
            if(motionRatio > 0.02 && (now - lastInteraction) > 800){
              lastInteraction = now;
              triggerGarlandInteraction(longestLine);
            }
          }
        }
      }catch(e){ console.warn('interaction detect error', e); }
    }

    // Face detection removed to improve startup; Santa hat disabled

    // Debug drawing: edges, door box, line, and brightness
    if(settings.debug && debugCtx){
      debugCanvas.hidden = false;
      debugCtx.clearRect(0,0,debugCanvas.width,debugCanvas.height);
      const w = edges.cols, h = edges.rows;
      const img = debugCtx.createImageData(w,h);
      for(let i=0;i<w*h;i++){
        const v = edges.data[i];
        img.data[i*4] = v; img.data[i*4+1] = v; img.data[i*4+2] = v; img.data[i*4+3] = v?160:0;
      }
      debugCtx.putImageData(img,0,0);
      debugCtx.strokeStyle='lime'; debugCtx.lineWidth=3;
      if(doorRect){ debugCtx.strokeRect(doorRect.x, doorRect.y, doorRect.width, doorRect.height); }
      if(longestLine){ debugCtx.strokeStyle='yellow'; debugCtx.lineWidth=4; debugCtx.beginPath(); debugCtx.moveTo(longestLine.x1,longestLine.y1); debugCtx.lineTo(longestLine.x2,longestLine.y2); debugCtx.stroke(); }
      updateStatus(`mean:${Math.round(mean)} thresh:${settings.brightnessThreshold}`);
    }else{ if(debugCanvas) debugCanvas.hidden = true; updateStatus('Detecting...'); }

    // update and render particles each frame
    const now = performance.now();
    const dt = Math.max(0, (now - lastFrameTime) / 1000);
    lastFrameTime = now;
    updateAndRenderParticles(dt);

    // cleanup: clone gray to prevGray for motion detection, then free mats
    try{ if(prevGray){ prevGray.delete(); } prevGray = gray.clone(); }catch(e){}
    src.delete(); gray.delete(); edges.delete(); lines.delete(); contours.delete(); hierarchy.delete(); topROI.delete();
  }catch(err){ console.error(err); }

  requestAnimationFrame(processFrame);
}

// Particle system helpers
function spawnBurst(x,y){
  const count = 36;
  for(let i=0;i<count;i++){ spawnParticle(x + (Math.random()-0.5)*40, y + (Math.random()-0.5)*20); }
}

function spawnParticle(x,y){
  const speed = 40 + Math.random()*160; // px/sec
  const angle = (-Math.PI/2) + (Math.random()-0.5)*Math.PI*0.8; // mostly upward
  const vx = Math.cos(angle)*speed;
  const vy = Math.sin(angle)*speed;
  const life = 0.9 + Math.random()*1.6;
  const size = 14 + Math.random()*26; // larger particles
  // gold-only particles for ceiling sparkle
  const color = '#ffd54f';
  particles.push({x,y,vx,vy,life,age:0,size,color});
  // limit number of particles
  if(particles.length > 1000) particles.splice(0, particles.length-1000);
}

function updateAndRenderParticles(dt){
  if(!particlesCtx || !particlesCanvas) return;
  // map video to display scale
  const vw = video.clientWidth, vh = video.clientHeight;
  const sx = vw / video.videoWidth, sy = vh / video.videoHeight;
  const width = particlesCanvas.width, height = particlesCanvas.height;

  // update
  for(let i=particles.length-1;i>=0;i--){
    const p = particles[i];
    p.age += dt;
    if(p.age >= p.life){ particles.splice(i,1); continue; }
    // gravity
    p.vy += 180 * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
  }

  // render (draw in canvas pixel coordinates)
  particlesCtx.clearRect(0,0,particlesCanvas.width,particlesCanvas.height);
  particlesCtx.globalCompositeOperation = 'lighter';
  for(const p of particles){
    const t = 1 - (p.age / p.life);
    const alpha = Math.max(0, t);
    const dx = p.x;
    const dy = p.y;
    const r = p.size;
    const grad = particlesCtx.createRadialGradient(dx,dy,0,dx,dy,r);
    // inner warm color -> outer transparent using particle color
    // parse hex color to rgba with alpha
    grad.addColorStop(0, hexToRgba(p.color, alpha));
    grad.addColorStop(0.45, hexToRgba(p.color, Math.max(0.45, alpha*0.9)));
    grad.addColorStop(1, hexToRgba(p.color, 0));
    particlesCtx.fillStyle = grad;
    particlesCtx.beginPath();
    particlesCtx.arc(dx,dy,r,0,Math.PI*2);
    particlesCtx.fill();
  }
  particlesCtx.globalCompositeOperation = 'source-over';
}

function hexToRgba(hex, a){
  // simple hex (#rrggbb) to rgba string
  if(!hex) return `rgba(255,255,255,${a})`;
  const m = hex.replace('#','');
  const r = parseInt(m.substring(0,2),16);
  const g = parseInt(m.substring(2,4),16);
  const b = parseInt(m.substring(4,6),16);
  return `rgba(${r},${g},${b},${a})`;
}

// ornaments and garland interaction
function spawnOrnament(x,y,color){
  const vx = (Math.random()-0.5)*40;
  const vy = -80 - Math.random()*80;
  const life = 1.4 + Math.random()*1.6;
  const size = 8 + Math.random()*8;
  particles.push({x,y,vx,vy,life,age:0,size,color});
}

function triggerGarlandInteraction(line){
  if(garlandSwaying) return;
  garlandSwaying = true;
  const el = document.getElementById('garland');
  if(el){
    let step = 0; const swings = 8; const maxAngle = 8;
    const sway = ()=>{
      step++; const a = ((step%2===0)?-1:1) * (maxAngle * (1 - step/swings));
      el.style.transform = `rotate(${a}deg)`;
      if(step < swings) requestAnimationFrame(sway); else { el.style.transform = ''; garlandSwaying=false; }
    };
    requestAnimationFrame(sway);
  }
  // spawn ornaments along the line (red/green/gold)
  const colors = ['#ff3b3b','#2e7d32','#ffd54f'];
  const count = 6;
  const x1 = line.x1, y1 = line.y1, x2 = line.x2, y2 = line.y2;
  for(let i=0;i<count;i++){
    const t = i/(count-1);
    const x = x1 + (x2-x1)*t + (Math.random()-0.5)*12;
    const y = y1 + (y2-y1)*t + (Math.random()-0.5)*6;
    const col = colors[i % colors.length];
    spawnOrnament(x,y,col);
  }
}

// small helper to wait for user gesture if needed
function updateControlsFromDOM(){
  const w = document.getElementById('toggleWreath');
  const s = document.getElementById('toggleStarburst');
  const g = document.getElementById('toggleGarland');
  const b = document.getElementById('brightnessSlider');
  const d = document.getElementById('toggleDebug');
  const r = document.getElementById('toggleRealistic');
  if(w) settings.wreath = w.checked;
  if(s) settings.starburst = s.checked;
  if(g) settings.garland = g.checked;
  if(b) settings.brightnessThreshold = Number(b.value);
  if(d) settings.debug = d.checked;
  if(r) settings.realistic = r.checked;
  applyAssetChoice();
}

function applyAssetChoice(){
  const wreathEl = document.getElementById('wreath');
  const starEl = document.getElementById('starburst');
  const garlandEl = document.getElementById('garland');
  if(!wreathEl || !starEl || !garlandEl) return;

  function tryLoad(candidates, el, fallback){
    if(!candidates || candidates.length===0){ el.src = fallback; return; }
    const img = new Image();
    img.onload = ()=>{ el.src = img.src; };
    img.onerror = ()=>{ tryLoad(candidates.slice(1), el, fallback); };
    img.src = candidates[0];
  }

  if(settings.realistic){
    // try a few common names the user might have provided; fall back to SVGs
    tryLoad(['assets/wreath.jpeg','assets/wreath.jpg','assets/wreath.png','assets/wreath.webp','assets/wreath.bmp','assets/real_wreath.png','assets/wreath.jpeg'], wreathEl, 'assets/wreath.svg');
    tryLoad(['assets/starburst.png','assets/starburst.jpeg','assets/starburst.jpg','assets/real_starburst.png','assets/hanging-starburst-515x515.jpeg','assets/starburst.jpeg'], starEl, 'assets/starburst.svg');
    tryLoad(['assets/Christmas-garland.jpeg','assets/garland.jpg','assets/real_garland.png','assets/garland.png','assets/garland.jpg','assets/garland-christmas-wreath-clip-art-christmas.jpg','assets/garland.svg'], garlandEl, 'assets/garland.svg');
    // after selecting sources, try to remove uniform backgrounds for raster images
    ;[wreathEl, starEl, garlandEl].forEach(el=>{ if(el) processRasterBackground(el); });
  }else{
    wreathEl.src = 'assets/wreath.svg';
    starEl.src = 'assets/starburst.svg';
    garlandEl.src = 'assets/garland.svg';
  }
}

function processRasterBackground(el){
  if(!el || !el.src) return;
  // skip SVGs
  if(el.src.endsWith('.svg')){
    // ensure aspect stored
    if(el.naturalWidth && el.naturalHeight) el.dataset.aspect = (el.naturalWidth / el.naturalHeight).toString();
    return;
  }
  const img = new Image();
  img.crossOrigin = 'Anonymous';
  img.onload = ()=>{
    const w = img.naturalWidth, h = img.naturalHeight;
    // copy image to temp canvas
    const c = document.createElement('canvas'); c.width = w; c.height = h; const cx = c.getContext('2d');
    cx.drawImage(img,0,0);
    try{
      const data = cx.getImageData(0,0,w,h);
      // sample corners to estimate background color
      const samples = [];
      const sampleSize = Math.max(1, Math.floor(Math.min(w,h)*0.03));
      const corners = [[0,0],[w-1,0],[0,h-1],[w-1,h-1]];
      corners.forEach(cn=>{
        let r=0,g=0,b=0,cnt=0;
        const sx = Math.min(w-1, cn[0]+sampleSize), sy = Math.min(h-1, cn[1]+sampleSize);
        for(let yy=Math.max(0,cn[1]); yy<=sy; yy++){
          for(let xx=Math.max(0,cn[0]); xx<=sx; xx++){
            const i = (yy*w+xx)*4; r += data.data[i]; g += data.data[i+1]; b += data.data[i+2]; cnt++; }
        }
        samples.push([Math.round(r/cnt), Math.round(g/cnt), Math.round(b/cnt)]);
      });
      // median-like bg color
      const avg = samples.reduce((acc,s)=>[acc[0]+s[0],acc[1]+s[1],acc[2]+s[2]],[0,0,0]).map(v=>Math.round(v/samples.length));
      const thresh = 100; // color distance threshold; aggressive to remove white/gray
      // chroma-key: make pixels near avg transparent
      for(let i=0;i<w*h;i++){
        const idx = i*4; const dr = data.data[idx]-avg[0], dg = data.data[idx+1]-avg[1], db = data.data[idx+2]-avg[2];
        const dist = Math.sqrt(dr*dr+dg*dg+db*db);
        if(dist < thresh){ data.data[idx+3] = 0; }
      }
      cx.putImageData(data,0,0);
      // write back processed image as dataURL
      const url = c.toDataURL('image/png');
      el.dataset.aspect = (w/h).toString();
      el.src = url;
    }catch(err){
      // some images (cross-origin) won't allow reading; fall back to raw image
      el.dataset.aspect = (w/h).toString();
      console.warn('Could not process image for background removal', err);
    }
  };
  img.onerror = ()=>{ /* ignore */ };
  // start load using current src
  img.src = el.src;
}

document.addEventListener('DOMContentLoaded', ()=>{
  statusEl = document.getElementById('status'); updateStatus('Waiting for OpenCV...');
  // wire control events
  const ids = ['toggleWreath','toggleStarburst','toggleGarland','brightnessSlider','toggleDebug','toggleRealistic'];
  ids.forEach(id=>{ const el = document.getElementById(id); if(!el) return; el.addEventListener('input', ()=>{ updateControlsFromDOM(); }); });
  // help button
  const helpBtn = document.getElementById('helpBtn');
  const helpModal = document.getElementById('helpModal');
  const helpClose = document.getElementById('helpClose');
  if(helpBtn && helpModal){ helpBtn.addEventListener('click', ()=>{ helpModal.classList.remove('hidden'); }); }
  if(helpClose && helpModal){ helpClose.addEventListener('click', ()=>{ helpModal.classList.add('hidden'); }); }
  // close on Esc
  document.addEventListener('keydown', (e)=>{ if(e.key==='Escape'){ if(helpModal) helpModal.classList.add('hidden'); } });
});
