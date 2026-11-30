/* eslint-disable */
// @ts-nocheck
// Game Balap Motor (Cak Ed, 30 Nov 2026): mesin permainan kanvas dari pratinjau yang disetujui Cak Ed. Dibiarkan dalam gaya aslinya
// (satu fungsi besar, ES5); semua data (state, skor, ranking, Garasi, voucher) datang dari `api` dan divalidasi di server.
export function runGame(api) {
  /* ---------- Suara (WebAudio, tanpa file) ---------- */
  var G={pts:0,lv:{shield:0,magnet:0,gold:0,slow:0},skin:'yellow',own:{yellow:1}},SK={yellow:['#F2B705','#D99C00'],red:['#E23B3B','#B52A2A'],blue:['#2F7DE1','#1F5FB8'],green:['#2FA866','#1E8450'],white:['#F1F1F5','#C9CAD6']};
  var AC=null,master=null,nb=null,sfxOn=true,musicOn=false,nextT=0,st16=0,tmr=0,curSpeed=130,curLv=1;
  function ac(){if(!AC){try{AC=new (window.AudioContext||window.webkitAudioContext)();master=AC.createGain();master.gain.value=.5;master.connect(AC.destination)}catch(e){AC=null}}if(AC&&AC.state==='suspended')AC.resume();return AC}
  function tone(f,t,d,type,vol,f2){if(!AC||!sfxOn)return;var o=AC.createOscillator(),g=AC.createGain();o.type=type;o.frequency.setValueAtTime(f,t);if(f2)o.frequency.exponentialRampToValueAtTime(f2,t+d);g.gain.setValueAtTime(vol,t);g.gain.exponentialRampToValueAtTime(.0001,t+d);o.connect(g);g.connect(master);o.start(t);o.stop(t+d+.02)}
  function noise(t,d,vol,type,fr){if(!AC||!sfxOn)return;if(!nb){nb=AC.createBuffer(1,AC.sampleRate,AC.sampleRate);var a=nb.getChannelData(0);for(var i=0;i<a.length;i++)a[i]=Math.random()*2-1}
    var src=AC.createBufferSource();src.buffer=nb;var f=AC.createBiquadFilter();f.type=type;f.frequency.value=fr;var g=AC.createGain();g.gain.setValueAtTime(vol,t);g.gain.exponentialRampToValueAtTime(.0001,t+d);src.connect(f);f.connect(g);g.connect(master);src.start(t);src.stop(t+d+.02)}
  var sfx={
    coin:function(){if(!ac())return;var t=AC.currentTime;tone(988,t,.08,'square',.16);tone(1319,t+.07,.16,'square',.16)},
    crash:function(){if(!ac())return;var t=AC.currentTime;tone(95,t,.7,'sine',.8,28);noise(t,.6,.75,'lowpass',1500);tone(180,t,.5,'sawtooth',.45,38);noise(t+.07,.35,.4,'highpass',3500);tone(2400,t+.05,.12,'square',.12,900);tone(330,t+.45,.3,'triangle',.2,200);tone(220,t+.75,.5,'triangle',.2,110)},
    item:function(){if(!ac())return;var t=AC.currentTime;[659,880,1175,1568].forEach(function(f,i){tone(f,t+i*.06,.16,'triangle',.22)});tone(2400,t+.2,.25,'sine',.1)},
    rough:function(){if(!ac())return;var t=AC.currentTime;noise(t,.5,.55,'lowpass',900);tone(70,t,.5,'sawtooth',.35,40);tone(140,t+.12,.25,'square',.12,60);noise(t+.05,.2,.25,'bandpass',2500)},
    level:function(){if(!ac())return;var t=AC.currentTime;[523,659,784,1047].forEach(function(f,i){tone(f,t+i*.09,.22,'triangle',.3)});tone(2093,t+.4,.35,'sine',.12)},
    shield:function(){if(!ac())return;var t=AC.currentTime;tone(900,t,.18,'square',.2,2000);noise(t,.25,.3,'highpass',4000);tone(520,t+.1,.3,'triangle',.25,260)},
    chime:function(){if(!ac())return;var t=AC.currentTime;tone(784,t,.3,'sine',.25);tone(1175,t+.14,.45,'sine',.25)}
  };
  var BASS=[55,55,82.4,55,65.4,65.4,98,65.4],LEAD=[440,523,659,880];
  function playStep(i,t,dur){
    if(!sfxOn)return;
    if(i%4===0)tone(150,t,.13,'sine',.55,40);
    if(i%8===4)noise(t,.09,.18,'bandpass',1800);
    if(i%4===2||(curLv>=3&&i%2===1))noise(t,.04,.07,'highpass',7000);
    if(i%2===0)tone(BASS[(i/2)%8],t,dur*1.8,'sawtooth',.11);
    if(curLv>=5&&i%4===3)tone(LEAD[(i>>2)%4],t,dur*1.5,'square',.045);
  }
  function sched(){
    if(!musicOn||!AC)return;
    while(nextT<AC.currentTime+.12){var bpm=Math.min(240,100+(curSpeed-130)*.45),dur=60/bpm/4;playStep(st16%16,nextT,dur);nextT+=dur;st16++}
    tmr=setTimeout(sched,25);
  }
  function startMusic(){if(!ac())return;musicOn=true;nextT=AC.currentTime+.05;st16=0;clearTimeout(tmr);sched()}
  function stopMusic(){musicOn=false;clearTimeout(tmr)}

  var views=document.querySelectorAll('[data-view]'),tabs=document.querySelectorAll('.tab');
  function show(v){
    if(v==='rank'&&STATE)loadRank(rankMonth);if(v==='claim')loadPrizes();if(v==='wait'||v==='garage')loadState();if(v==='wait'&&STATE)loadRank('cur');
    views.forEach(function(s){s.classList.toggle('hid',s.dataset.view!==v)});
    tabs.forEach(function(t){t.setAttribute('aria-selected',t.dataset.v===v?'true':'false')});
    if(v!=='play'){pause();var fsEl=document.fullscreenElement;if(fsEl&&document.exitFullscreen){try{document.exitFullscreen()}catch(e){}}}
    if(v==='play'){setTimeout(fitBox,0);var rv=document.getElementById('resOv');if(rv)rv.classList.add('hid');if(!running)document.getElementById('ov').classList.remove('hid')}
    if(v==='garage')renderGarage();
    
  }
    document.addEventListener('click',function(e){var g=e.target.closest('[data-go]');if(g)show(g.dataset.go)});

  /* ---------- Game ---------- */
  var cv=document.getElementById('cv'),ctx=cv.getContext('2d'),W=320,H=420,LANES=3,LW=W/LANES;ctx.setTransform(2,0,0,2,0,0);
  var ov=document.getElementById('ov'),ovD=document.getElementById('ovDriver');
  var scEl=document.getElementById('sc'),coinEl=document.getElementById('coin'),bestEl=document.getElementById('best');
  var running=false,raf=0,last=0,s;
  var best=0,runId=null,startedAt=0,starting=false,STATE=null;
  function fmt(n){return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g,'.')}
  function reset(){s={lane:1,x:LW*1.5,dist:0,coins:0,speed:130,lv:1,lean:0,sh:(G.lv.shield>0?1:0),sl:0,hit:0,tsp:0,bsp:2,archAt:450,sc:[{t:'stadium',y:60,side:1},{t:'kopdes',y:190,side:-1},{t:'tree',y:100,side:-1,off:1.2,sz:1},{t:'ad1',y:150,side:1},{t:'tree',y:20,side:1,off:1.5,sz:1},{t:'tree',y:230,side:1,off:1,sz:1}],obs:[],pick:[],rd:[],itemCd:4,mir:0,slm:0,gh:0,msg:null,spawn:0,off:0,t:0,tod:.04,signAt:380,monAt:140,monK:false}}
  function magOn(){var m=G.lv.magnet;return m>0&&running&&(s.t%15)<[0,4,6,8][m]}
  function regen(l){var g=G.lv;if((g.shield>=2&&l===5)||(g.shield>=3&&l===8))s.sh=1;if(g.slow>0)s.sl=[0,1,1.5,2][g.slow]}
  function kmh(l){return l<=10?40+(l-1)*12:148+(l-10)*8}
  function spdOf(l){return l<=10?130+(l-1)*28:Math.min(580,382+(l-10)*12)}
  var lvTimer=0;
  function levelUp(l){
    sfx.level();
    var b=document.getElementById('lvup'),n=b.cloneNode(true);
    n.querySelector('#lvTxt').textContent='LEVEL '+l;n.querySelector('#lvSub').textContent='Kecepatan naik ke '+kmh(l)+' km/j';
    n.classList.remove('hid');b.parentNode.replaceChild(n,b);
    clearTimeout(lvTimer);lvTimer=setTimeout(function(){var x=document.getElementById('lvup');if(x)x.classList.add('hid')},1600);
  }
  reset();
  function lx(l){return LW*l+LW/2}
  function spawn(){
    var l=Math.floor(Math.random()*LANES);
    var rr0=Math.random();if(rr0<.06&&s.lv>=2)s.rd.push({l:l,y:-60,hit:0,sd:Math.random()*100});else if(rr0<.34)s.pick.push({l:l,y:-30});
    else{var kd=(function(r){return r<.2?'van':r<.36?'truck':r<.5?'becak':r<.62?'bus':'car'})(Math.random());s.obs.push({l:l,lf:l,tl:l,nx:l,wn:0,ct:1+Math.random()*1.5,y:-60,c:['#EF4444','#38BDF8','#FACC15','#2FA866','#F97316','#A78BFA'][Math.floor(Math.random()*6)],kind:kd})}
  }
  function drawMotor(x,y){
    ctx.fillStyle='#111';ctx.fillRect(x-4,y-34,8,22);ctx.fillRect(x-4,y+14,8,22);
    ctx.fillStyle='#7C3AED';ctx.beginPath();ctx.moveTo(x-11,y-4);ctx.lineTo(x+11,y-4);ctx.lineTo(x+7,y+16);ctx.lineTo(x-7,y+16);ctx.closePath();ctx.fill();
    ctx.fillStyle='#F97316';ctx.beginPath();ctx.arc(x,y-8,8,0,6.3);ctx.fill();
    ctx.fillStyle='#FFE8D2';ctx.fillRect(x-5,y-10,10,3);
  }
  /* ---- tampilan semi 3D: jalan berperspektif, sprite berskala, tikungan, miring saat belok ---- */
  var HOR=128,BASE=358,LWS=96,AP=5.5;
  function curveAt(){return Math.sin(s.dist/80)*34*Math.min(1,(s.lv+1)/4)}
  function kOf(y){var u=1-(y+60)/(H-70+60);if(u<-.12)u=-.12;if(u>1)u=1;return 1/(1+u*AP)}
  function rr(x,y,w,h,r){ctx.beginPath();ctx.moveTo(x+r,y);ctx.arcTo(x+w,y,x+w,y+h,r);ctx.arcTo(x+w,y+h,x,y+h,r);ctx.arcTo(x,y+h,x,y,r);ctx.arcTo(x,y,x+w,y,r);ctx.closePath();ctx.fill()}
  function drawCar(x,y,k,col){
    var w=66*k,h=50*k;
    ctx.fillStyle='rgba(0,0,0,.35)';ctx.beginPath();ctx.ellipse(x,y,w*.62,h*.16,0,0,6.3);ctx.fill();
    ctx.fillStyle='#14111D';ctx.fillRect(x-w*.5,y-h*.26,w*.16,h*.26);ctx.fillRect(x+w*.34,y-h*.26,w*.16,h*.26);
    ctx.fillStyle=col;rr(x-w/2,y-h*.62,w,h*.46,h*.1);
    rr(x-w*.38,y-h,w*.76,h*.44,h*.12);
    ctx.fillStyle='rgba(0,0,0,.25)';rr(x-w*.38,y-h,w*.76,h*.44,h*.12);
    ctx.fillStyle='rgba(20,17,29,.8)';rr(x-w*.3,y-h*.94,w*.6,h*.28,h*.08);
    ctx.fillStyle='rgba(255,255,255,.2)';rr(x-w*.46,y-h*.6,w*.92,h*.07,h*.03);
    ctx.fillStyle='#FF4D4D';ctx.fillRect(x-w*.44,y-h*.5,w*.2,h*.1);ctx.fillRect(x+w*.24,y-h*.5,w*.2,h*.1);
  }
  function drawCoin(x,y,k){
    var r=11*k,cy=y-r*1.7,sx=Math.abs(Math.cos(s.t*7+x*.05))*r+r*.18;
    ctx.fillStyle='rgba(0,0,0,.3)';ctx.beginPath();ctx.ellipse(x,y,r*.9,r*.28,0,0,6.3);ctx.fill();
    ctx.fillStyle='rgba(250,204,21,.22)';ctx.beginPath();ctx.arc(x,cy,r*1.7,0,6.3);ctx.fill();
    ctx.fillStyle='#FACC15';ctx.beginPath();ctx.ellipse(x,cy,sx,r,0,0,6.3);ctx.fill();
    ctx.strokeStyle='#F59E0B';ctx.lineWidth=Math.max(1,r*.2);ctx.beginPath();ctx.ellipse(x,cy,sx*.62,r*.62,0,0,6.3);ctx.stroke();
  }
  /* ---- tekstur gambar: bangunan, gapura, kendaraan (teks dibuat besar agar terbaca) ---- */
  var TX={};ctx.imageSmoothingQuality='high';
  function mk(w,h,fn){var c=document.createElement('canvas');c.width=w;c.height=h;var g=c.getContext('2d');g.textAlign='center';fn(g,w,h);return c}
  var FN='Plus Jakarta Sans,Arial,sans-serif';
  function wing(g){g.fillStyle='#C9CDD3';g.beginPath();g.moveTo(10,46);g.quadraticCurveTo(14,22,60,16);g.lineTo(150,12);g.lineTo(150,132);g.lineTo(26,132);g.quadraticCurveTo(8,100,10,46);g.closePath();g.fill();g.strokeStyle='#8F959E';g.lineWidth=2;g.stroke();
    g.strokeStyle='#EEF0F3';g.lineWidth=3;for(var i=0;i<5;i++){g.beginPath();g.arc(46+i*20,74,16-i*2,Math.PI*.1,Math.PI*1.7);g.stroke()}
    g.strokeStyle='#9AA0A9';g.lineWidth=2;for(i=0;i<4;i++){g.beginPath();g.arc(36+i*26,106,10,0,6.3);g.stroke()}}
  function buildTex(){
    TX.stadium=mk(480,260,function(g,w,h){
      g.fillStyle='#F3F5F8';g.fillRect(0,0,w,26);g.fillStyle='#CBD2DC';g.fillRect(0,24,w,5);
      g.fillStyle='#E6EEF8';g.fillRect(0,29,w,157);
      for(var x=0;x<w;x+=20){var gr=g.createLinearGradient(x,0,x+14,0);gr.addColorStop(0,'#1F6FE5');gr.addColorStop(1,'#3B93F5');g.fillStyle=gr;g.fillRect(x+3,29,14,157)}
      g.fillStyle='rgba(255,255,255,.35)';g.fillRect(0,96,w,6);g.fillStyle='rgba(20,60,140,.25)';g.fillRect(0,170,w,16);
      g.fillStyle='#DDE2E8';g.fillRect(0,186,w,74);for(var p=0;p<=w;p+=60){g.fillStyle='#fff';g.fillRect(p,186,10,74)}
      g.strokeStyle='#15131C';g.lineWidth=3;for(var f=0;f<w;f+=12){g.beginPath();g.moveTo(f,200);g.lineTo(f,258);g.stroke()}
      g.beginPath();g.moveTo(0,205);g.lineTo(w,205);g.moveTo(0,250);g.lineTo(w,250);g.stroke()});
    TX.stadSign=mk(360,160,function(g,w,h){
      g.fillStyle='#12408A';g.fillRect(0,0,w,h);g.strokeStyle='#fff';g.lineWidth=6;g.strokeRect(8,8,w-16,h-16);
      g.fillStyle='#fff';g.font='800 50px '+FN;g.fillText('STADION',w/2,70);g.fillStyle='#FACC15';g.font='800 56px '+FN;g.fillText('SURAJAYA',w/2,132)});
    TX.roadSign=mk(420,230,function(g,w,h){
      g.fillStyle='#fff';g.fillRect(0,0,w,h);g.fillStyle='#17803F';g.fillRect(8,8,w-16,h-16);
      g.fillStyle='#fff';g.font='800 46px '+FN;g.textAlign='left';
      function arrow(cx,cy,dir){g.save();g.translate(cx,cy);g.rotate(dir);g.beginPath();g.moveTo(0,-20);g.lineTo(18,0);g.lineTo(7,0);g.lineTo(7,20);g.lineTo(-7,20);g.lineTo(-7,0);g.lineTo(-18,0);g.closePath();g.fill();g.restore()}
      g.fillText('Babat',34,76);arrow(w-48,62,0);
      g.fillText('Lamkot',34,140);arrow(w-48,126,-Math.PI/2);
      g.fillText('Paciran',34,204);arrow(w-48,190,Math.PI/2);
      g.strokeStyle='rgba(255,255,255,.7)';g.lineWidth=2;g.beginPath();g.moveTo(24,90);g.lineTo(w-24,90);g.moveTo(24,154);g.lineTo(w-24,154);g.stroke()});
    TX.kopdes=mk(520,230,function(g,w,h){
      g.fillStyle='#8E1B22';g.fillRect(0,0,w,46);g.fillStyle='#A7242C';for(var r=0;r<w;r+=12)g.fillRect(r,0,4,46);g.fillStyle='#6E1218';g.fillRect(0,42,w,8);
      g.fillStyle='#F2F3F4';g.fillRect(0,50,w,180);
      for(var i=0;i<5;i++){var x=24+i*54;g.fillStyle='#B3202A';g.fillRect(x,66,50,150);g.fillStyle='rgba(255,255,255,.18)';for(var j=0;j<50;j+=8)g.fillRect(x+j,66,2,150);g.strokeStyle='#fff';g.lineWidth=3;g.strokeRect(x,66,50,150)}
      g.fillStyle='#2D5F8E';g.fillRect(300,50,220,180);
      g.beginPath();g.moveTo(410,64);g.lineTo(460,98);g.lineTo(460,152);g.lineTo(360,152);g.lineTo(360,98);g.closePath();g.fillStyle='#fff';g.fill();g.strokeStyle='#D7262C';g.lineWidth=6;g.stroke();
      g.fillStyle='#D7262C';g.font='800 20px '+FN;g.fillText('KOP DES',410,124);g.font='800 22px '+FN;g.fillText('KEL',410,146);
      g.fillStyle='#fff';g.font='700 15px '+FN;g.fillText('KOPERASI',410,176);g.font='800 24px '+FN;g.fillText('MERAH PUTIH',410,200);g.fillStyle='#C9D6E6';g.font='700 13px '+FN;g.fillText('KELURAHAN PAKANSARI',410,220)});
    TX.arch=mk(560,240,function(g,w,h){
      g.fillStyle='#8E949E';g.fillRect(138,120,26,120);g.fillRect(396,120,26,120);g.fillRect(138,126,284,8);
      wing(g);g.save();g.translate(w,0);g.scale(-1,1);wing(g);g.restore();
      g.fillStyle='#D3D7DC';g.fillRect(150,10,260,72);for(var x=154;x<406;x+=20){g.beginPath();g.arc(x+10,12,10,0,6.3);g.fill()}
      g.strokeStyle='#EEF0F3';g.lineWidth=3;[200,280,360].forEach(function(cx){g.beginPath();g.arc(cx,48,22,0,6.3);g.stroke();g.beginPath();g.arc(cx,48,12,0,6.3);g.stroke()});
      g.fillStyle='#F3EFE2';g.fillRect(160,84,240,42);g.strokeStyle='#8F959E';g.lineWidth=2;g.strokeRect(160,84,240,42);
      g.fillStyle='#1E5BA8';g.font='800 12px '+FN;g.fillText('KABUPATEN',280,99);g.font='800 29px '+FN;g.fillText('LAMONGAN',280,122)});
    TX.van=mk(172,192,function(g,w,h){
      g.fillStyle='#A9D8CE';g.fillRect(4,4,164,176);g.strokeStyle='#7FB5AA';g.lineWidth=4;g.strokeRect(4,4,164,176);g.beginPath();g.moveTo(86,4);g.lineTo(86,180);g.stroke();
      g.fillStyle='#16396B';g.beginPath();g.arc(86,44,28,0,6.3);g.fill();g.fillStyle='#E8F4F0';g.beginPath();g.arc(86,44,22,0,6.3);g.fill();g.fillStyle='#16396B';g.beginPath();g.arc(86,44,15,0,6.3);g.fill();g.fillStyle='#E7B93C';g.beginPath();g.arc(86,42,7,0,6.3);g.fill();g.fillStyle='#3E9B5E';g.fillRect(80,52,12,6);
      g.fillStyle='#14305F';g.font='800 22px '+FN;g.fillText('SATUAN',86,96);g.fillText('PELAYANAN',86,120);g.fillText('PEMENUHAN',86,144);g.font='800 25px '+FN;g.fillText('GIZI',86,170);
      g.fillStyle='#2A2733';g.fillRect(0,182,w,10);g.fillStyle='#FF3B3B';g.fillRect(4,176,18,9);g.fillRect(150,176,18,9)});
    TX.truck=mk(176,210,function(g,w,h){
      g.fillStyle='#F4F4F2';g.fillRect(4,4,168,190);g.strokeStyle='#B9BCC2';g.lineWidth=4;g.strokeRect(4,4,168,190);
      g.fillStyle='#D7262C';g.fillRect(4,22,168,10);g.fillRect(4,38,168,10);
      g.beginPath();g.moveTo(88,56);g.lineTo(130,84);g.lineTo(130,120);g.lineTo(46,120);g.lineTo(46,84);g.closePath();g.fillStyle='#fff';g.fill();g.strokeStyle='#D7262C';g.lineWidth=5;g.stroke();
      g.fillStyle='#D7262C';g.font='800 17px '+FN;g.fillText('KOP DES',88,102);g.font='800 15px '+FN;g.fillText('KEL',88,116);
      g.font='800 27px '+FN;g.fillText('KOPERASI',88,148);g.font='800 27px '+FN;g.fillText('DESA',88,174);g.fillStyle='#3D3A46';g.font='800 19px '+FN;g.fillText('MERAH PUTIH',88,193);
      g.fillStyle='#2A2733';g.fillRect(0,198,w,12);g.fillStyle='#FF3B3B';g.fillRect(4,190,18,9);g.fillRect(154,190,18,9)});
  }
  TX={};buildTex();buildMore();
  if(document.fonts&&document.fonts.load)document.fonts.load('800 20px Plus Jakarta Sans').then(function(){buildTex();buildMore();draw()}).catch(function(){});
  var ADIMG=['/game/ads1.jpg','/game/ads2.jpg'];
  function buildAds(){[0,1].forEach(function(i){var im=ADI[i];if(!im||!im.complete||!im.naturalWidth)return;
    TX['ad'+i]=mk(400,460,function(g,w,h){
      g.fillStyle='#4B4A55';g.fillRect(110,350,18,110);g.fillRect(272,350,18,110);g.fillStyle='#34323E';g.fillRect(100,420,38,10);g.fillRect(262,420,38,10);
      g.fillStyle='#2B2838';g.fillRect(26,6,348,348);g.fillStyle='#E7E4EF';g.fillRect(32,12,336,336);g.drawImage(im,38,18,324,324);
      g.fillStyle='#FACC15';[90,200,310].forEach(function(x){g.fillRect(x-14,0,28,8)})})})}
  var ADI=[0,1].map(function(i){var im=new Image();im.onload=function(){buildAds();draw()};im.src=ADIMG[i];return im});
  /* ---- kendaraan dan bangunan berbentuk balok (3D): sisi belakang, sisi samping, dan atap ---- */
  var curNow=0,CHS='#14111D';
  /* ---- waktu: pagi - siang - sore - malam - pagi ---- */
  var TODF=null,LT=[],SUN={dx:0,len:1,al:1,dir:0},LI=0,NA=0;
  var KF=[
   {t:0,st:[70,120,215],sm:[140,185,240],sh:[255,214,160],g1:[90,150,100],g2:[84,142,94],r1:[100,104,114],r2:[94,98,108],m1:[96,120,170],m2:[120,146,190],n:.1},
   {t:.25,st:[40,110,230],sm:[110,175,245],sh:[200,230,255],g1:[78,160,80],g2:[72,152,76],r1:[92,96,106],r2:[86,90,100],m1:[70,110,160],m2:[100,140,185],n:0},
   {t:.5,st:[27,18,64],sm:[109,40,217],sh:[249,115,22],g1:[43,34,82],g2:[38,30,74],r1:[60,53,96],r2:[53,46,88],m1:[59,31,122],m2:[42,24,88],n:.06},
   {t:.62,st:[20,16,60],sm:[70,40,130],sh:[200,90,60],g1:[28,26,60],g2:[24,22,54],r1:[44,42,76],r2:[40,38,70],m1:[40,26,90],m2:[28,18,66],n:.25},
   {t:.75,st:[6,8,28],sm:[14,20,56],sh:[30,40,90],g1:[16,24,40],g2:[14,21,36],r1:[34,38,58],r2:[30,34,52],m1:[18,24,52],m2:[12,16,40],n:.5},
   {t:.92,st:[6,8,28],sm:[14,20,56],sh:[34,44,96],g1:[16,24,40],g2:[14,21,36],r1:[34,38,58],r2:[30,34,52],m1:[18,24,52],m2:[12,16,40],n:.5},
   {t:1,st:[70,120,215],sm:[140,185,240],sh:[255,214,160],g1:[90,150,100],g2:[84,142,94],r1:[100,104,114],r2:[94,98,108],m1:[96,120,170],m2:[120,146,190],n:.1}];
  var PAL={};
  function lerpA(a,b,f){return [a[0]+(b[0]-a[0])*f,a[1]+(b[1]-a[1])*f,a[2]+(b[2]-a[2])*f]}
  function rgb(c,a){return 'rgba('+Math.round(c[0])+','+Math.round(c[1])+','+Math.round(c[2])+','+(a===undefined?1:a)+')'}
  function palAt(t){
    var i=0;while(i<KF.length-2&&t>KF[i+1].t)i++;var A=KF[i],B=KF[i+1],f=Math.max(0,Math.min(1,(t-A.t)/(B.t-A.t)));
    ['st','sm','sh','g1','g2','r1','r2','m1','m2'].forEach(function(k){PAL[k]=lerpA(A[k],B[k],f)});PAL.n=A.n+(B.n-A.n)*f;
    NA=PAL.n;LI=Math.max(0,Math.min(1,(NA-.12)/.3));
    var u=t/.6,sunUp=t<.6;
    var sx=W*(.12+.76*u);SUN.sunX=sx;SUN.up=sunUp;SUN.u=u;
    SUN.dir=sunUp?(W/2-sx)/(W/2):0;SUN.len=sunUp?Math.min(2.2,.35+1.4*(1-Math.sin(Math.PI*u))):1;
    SUN.al=sunUp?Math.max(0,1-Math.max(0,NA-.05)*3.2):0;
  }
  function todNow(){return TODF!==null?TODF:s.tod}
  function glow(x,y,r,col,a){var g=ctx.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,'rgba('+col+','+a+')');g.addColorStop(1,'rgba('+col+',0)');ctx.fillStyle=g;ctx.fillRect(x-r,y-r,r*2,r*2)}

  function P(X,Y,d){var k=1/d;return [W/2+curNow*Math.pow(Math.max(0,1-k),2)+X*LWS*k,HOR+(BASE-HOR)*k-Y*k]}
  function poly(p,fill){ctx.fillStyle=fill;ctx.beginPath();ctx.moveTo(p[0][0],p[0][1]);for(var i=1;i<p.length;i++)ctx.lineTo(p[i][0],p[i][1]);ctx.closePath();ctx.fill()}
  function sideStrips(tex,sx,Y0,Y1,dr,df,rearFirst){
    var n=18,sw=tex.width/n;
    for(var j=0;j<n;j++){var a=j/n,b=(j+1)/n,da=rearFirst?dr+(df-dr)*a:df-(df-dr)*a,db=rearFirst?dr+(df-dr)*b:df-(df-dr)*b;
      var A=P(sx,Y1,da),B=P(sx,Y1,db),C=P(sx,Y0,da),D=P(sx,Y0,db),xl=Math.min(A[0],B[0]),xr=Math.max(A[0],B[0]);
      ctx.drawImage(tex,j*sw,0,sw,tex.height,xl,(A[1]+B[1])/2,xr-xl+.8,(C[1]+D[1])/2-(A[1]+B[1])/2)}}
  function sideWin(b,sx,t0,t1,Ya,Yb,col){poly([P(sx,Ya,b.dr+b.L*t0),P(sx,Ya,b.dr+b.L*t1),P(sx,Yb,b.dr+b.L*t1),P(sx,Yb,b.dr+b.L*t0)],col)}
  function rpath(p,r){ctx.beginPath();var n=p.length;
    for(var i=0;i<n;i++){var pr=p[(i+n-1)%n],c=p[i],nx=p[(i+1)%n];
      function tw(o){var dx=o[0]-c[0],dy=o[1]-c[1],l=Math.hypot(dx,dy)||1,m=Math.min(r,l/2);return [c[0]+dx/l*m,c[1]+dy/l*m]}
      var a=tw(pr),b2=tw(nx);i?ctx.lineTo(a[0],a[1]):ctx.moveTo(a[0],a[1]);ctx.quadraticCurveTo(c[0],c[1],b2[0],b2[1])}
    ctx.closePath()}
  function drawBox(b){
    var dr=b.dr,df=dr+b.L,X0=b.X0,X1=b.X1,Y0=b.Y0,Y1=b.Y1,sx=X1<0?X1:(X0>0?X0:null);
    var a=P(X0,Y1,dr),c=P(X1,Y0,dr),w=c[0]-a[0],h=c[1]-a[1],rb=Math.max(.7,Math.min(w,h)*.1),g;
    var tp=[P(X0,Y1,dr),P(X1,Y1,dr),P(X1,Y1,df),P(X0,Y1,df)];
    rpath(tp,rb*.7);ctx.fillStyle=b.top||b.col;ctx.fill();
    g=ctx.createLinearGradient(0,tp[0][1],0,tp[3][1]);g.addColorStop(0,'rgba(255,255,255,.06)');g.addColorStop(1,'rgba(255,255,255,.34)');ctx.fillStyle=g;ctx.fill();
    if(sx!==null){var sp=[P(sx,Y0,dr),P(sx,Y0,df),P(sx,Y1,df),P(sx,Y1,dr)],lit=(sx===X1?-SUN.dir:SUN.dir)*SUN.al,sh=Math.max(.08,.36-.3*Math.max(0,lit)),ys0=Math.min(sp[2][1],sp[3][1]),ys1=Math.max(sp[0][1],sp[1][1]);
      rpath(sp,rb*.7);ctx.fillStyle=b.col;ctx.fill();
      if(b.sideTex){ctx.save();rpath(sp,rb*.7);ctx.clip();sideStrips(b.sideTex,sx,Y0,Y1,dr,df,sx===X1);ctx.restore()}
      rpath(sp,rb*.7);g=ctx.createLinearGradient(0,ys0,0,ys1);g.addColorStop(0,'rgba(0,0,0,'+sh*.7+')');g.addColorStop(1,'rgba(0,0,0,'+(sh+.2)+')');ctx.fillStyle=g;ctx.fill();
      if(b.sideFx)b.sideFx(sx)}
    var rp=[a,[c[0],a[1]],c,[a[0],c[1]]];
    ctx.save();rpath(rp,rb);ctx.clip();
    if(b.rearTex)ctx.drawImage(b.rearTex,a[0],a[1],w,h);else{ctx.fillStyle=b.col;ctx.fillRect(a[0],a[1],w,h)}
    if(b.rearFx)b.rearFx(a[0],a[1],w,h);
    g=ctx.createLinearGradient(0,a[1],0,c[1]);g.addColorStop(0,'rgba(255,255,255,.2)');g.addColorStop(.3,'rgba(255,255,255,.03)');g.addColorStop(1,'rgba(0,0,0,.3)');ctx.fillStyle=g;ctx.fillRect(a[0],a[1],w,h);
    var gx=ctx.createLinearGradient(a[0],0,c[0],0);gx.addColorStop(0,'rgba(255,255,255,.1)');gx.addColorStop(.5,'rgba(255,255,255,0)');gx.addColorStop(1,'rgba(0,0,0,.14)');ctx.fillStyle=gx;ctx.fillRect(a[0],a[1],w,h);
    ctx.restore();
    rpath(rp,rb);ctx.lineWidth=.5;ctx.strokeStyle='rgba(0,0,0,.22)';ctx.stroke();
  }
  function drawVehBox(o){
    var d=dOf(o.y),X=(o.lf!==undefined?o.lf:o.l)-1,t=o.kind,ks=1/(d+.25),sh=P(X,0,d+.25),b,sg=(t==='van'||t==='truck')?(o.wn>0?Math.sign(o.nx-o.lf):Math.sign(o.tl-o.lf)):0,sigFx=function(x,y,w,h){if(sg&&Math.sin(s.t*14)>0){var lx0=sg<0?x+w*.02:x+w*.84;ctx.save();ctx.shadowColor='#FFB300';ctx.shadowBlur=10;ctx.fillStyle='#FFB300';ctx.fillRect(lx0,y+h*.8,w*.14,h*.07);ctx.restore();LT.push([lx0+w*.07,y+h*.835,Math.max(7,w*.34),'255,170,0',.8,1])}};
    ctx.fillStyle='rgba(0,0,0,'+(.35*SUN.al)+')';ctx.beginPath();ctx.ellipse(sh[0]+SUN.dir*SUN.len*22*ks,sh[1],(46+SUN.len*18)*ks,10*ks,0,0,6.3);ctx.fill();
    if(t==='van'){
      drawBox({X0:X-.36,X1:X+.36,Y0:0,Y1:12,dr:d+.04,L:.6,col:CHS});
      drawBox({X0:X-.32,X1:X+.32,Y0:12,Y1:64,dr:d+.45,L:.2,col:'#F4F4F2'});
      b={X0:X-.43,X1:X+.43,Y0:12,Y1:101,dr:d,L:.45,col:'#A9D8CE',top:'#C9E8E0',rearTex:TX.van};
      b.rearFx=sigFx;b.sideFx=function(sx){sideWin(b,sx,.08,.92,50,56,'#16396B');sideWin(b,sx,.08,.92,30,36,'#16396B')};drawBox(b);
    }else if(t==='truck'){
      drawBox({X0:X-.37,X1:X+.37,Y0:0,Y1:12,dr:d+.04,L:.7,col:CHS});
      drawBox({X0:X-.33,X1:X+.33,Y0:12,Y1:76,dr:d+.5,L:.22,col:'#F4F4F2'});
      b={X0:X-.44,X1:X+.44,Y0:12,Y1:112,dr:d,L:.5,col:'#F4F4F2',top:'#E3E3E0',rearTex:TX.truck};
      b.rearFx=sigFx;b.sideFx=function(sx){sideWin(b,sx,0,1,92,100,'#D7262C');sideWin(b,sx,0,1,74,82,'#D7262C')};drawBox(b);
    }else if(t==='becak'){
      var CA='#C23A2B',CY='#F2C94C';
      drawBox({X0:X-.02,X1:X+.02,Y0:0,Y1:12,dr:d+.46,L:.06,col:CHS});
      b={X0:X-.26,X1:X+.26,Y0:9,Y1:24,dr:d+.2,L:.3,col:o.c,top:CY,sideTex:TX.becakSide};drawBox(b);
      [-1,1].forEach(function(q){drawBox({X0:q<0?X-.3:X+.2,X1:q<0?X-.2:X+.3,Y0:0,Y1:20,dr:d+.2,L:.2,col:'#2FA23A',top:'#58C25F'});drawBox({X0:q<0?X-.29:X+.21,X1:q<0?X-.21:X+.29,Y0:0,Y1:13,dr:d+.24,L:.12,col:CHS})});
      drawBox({X0:X-.23,X1:X+.23,Y0:20,Y1:36,dr:d+.2,L:.06,col:'#35B03F',top:CY,rearFx:function(x,y,w,h){ctx.fillStyle=CY;ctx.fillRect(x,y,w,h*.12)}});
      [[-.27,.2],[.25,.2],[-.27,.5],[.25,.5]].forEach(function(q){drawBox({X0:X+q[0],X1:X+q[0]+.02,Y0:24,Y1:48,dr:d+q[1],L:.02,col:CA})});
      drawBox({X0:X-.32,X1:X+.32,Y0:47,Y1:51,dr:d+.16,L:.38,col:'#1B1B22',top:'#2C2C36'});
      drawBox({X0:X-.045,X1:X+.045,Y0:0,Y1:15,dr:d+.04,L:.1,col:CHS});
      drawBox({X0:X-.08,X1:X+.08,Y0:15,Y1:27,dr:d+.1,L:.2,col:'#1B1B22',rearFx:function(x,y,w,h){ctx.fillStyle='#FF3B3B';ctx.fillRect(x+w*.25,y+h*.15,w*.5,h*.3)}});
      drawBox({X0:X-.07,X1:X+.07,Y0:27,Y1:42,dr:d+.14,L:.1,col:'#2B3A67'});
      var hp=P(X,46,d+.16),hr=4.5/(d+.16);ctx.fillStyle='#14111D';ctx.beginPath();ctx.arc(hp[0],hp[1],hr,0,6.3);ctx.fill();
    }else if(t==='bus'){
      drawBox({X0:X-.38,X1:X+.38,Y0:0,Y1:10,dr:d+.05,L:1,col:CHS});
      b={X0:X-.42,X1:X+.42,Y0:10,Y1:112,dr:d,L:1.15,col:'#3FA535',top:'#46B03B',rearTex:TX.bus,sideTex:X<0?TX.busR:TX.busL};drawBox(b);
    }else{
      drawBox({X0:X-.28,X1:X+.28,Y0:0,Y1:8,dr:d+.04,L:.4,col:CHS});
      drawBox({X0:X-.34,X1:X+.34,Y0:8,Y1:30,dr:d,L:.45,col:o.c,rearFx:function(x,y,w,h){ctx.fillStyle='#FF4D4D';ctx.fillRect(x+w*.06,y+h*.12,w*.2,h*.3);ctx.fillRect(x+w*.74,y+h*.12,w*.2,h*.3);ctx.fillStyle='rgba(255,255,255,.18)';ctx.fillRect(x,y,w,h*.08)}});
      b={X0:X-.26,X1:X+.26,Y0:30,Y1:48,dr:d+.1,L:.22,col:o.c,rearFx:function(x,y,w,h){ctx.fillStyle='rgba(20,17,29,.88)';ctx.fillRect(x+w*.1,y+h*.15,w*.8,h*.55)}};
      b.sideFx=function(sx){sideWin(b,sx,.12,.88,33,45,'rgba(20,17,29,.88)')};drawBox(b);
    }
  }
  function addTail(o){
    if(LI<=0)return;var d=dOf(o.y),X=(o.lf!==undefined?o.lf:o.l)-1,t=o.kind,k=1/d,q;
    if(t==='car'){q=[[X-.26,19],[X+.26,19]]}else if(t==='becak'){q=[[X,21]]}else if(t==='bus'){q=[[X-.36,26],[X+.36,26]]}else{q=[[X-.36,20],[X+.36,20]]}
    q.forEach(function(p){var a=P(p[0],p[1],d+(t==='becak'?.1:0));LT.push([a[0],a[1],22*k,'255,40,40',LI,0])})}
  /* ---- awan, punggung gunung halus ---- */
  var CLS=null,CLC=[[0,'#FFFFFF','#CBD6EC'],[1,'#FFFFFF','#B4C4DE'],[2,'#FFD9A8','#8E5A9E'],[3,'#56658F','#171D3E']];
  function seedR(n){var x=n*9301+49297;return function(){x=(x*9301+49297)%233280;return x/233280}}
  function cloudSprites(){
    if(CLS)return;CLS=[];
    CLC.forEach(function(c){var arr=[];for(var v=0;v<3;v++){var cv=document.createElement('canvas');cv.width=240;cv.height=90;var g=cv.getContext('2d'),r=seedR(v+3);
      for(var n=0;n<11;n++){var x=40+r()*160,y=44+(r()-.35)*22,rad=16+r()*22;var gr=g.createRadialGradient(x,y,0,x,y,rad);gr.addColorStop(0,'rgba(255,255,255,.95)');gr.addColorStop(.6,'rgba(255,255,255,.55)');gr.addColorStop(1,'rgba(255,255,255,0)');g.fillStyle=gr;g.beginPath();g.arc(x,y,rad,0,6.3);g.fill()}
      g.globalCompositeOperation='source-atop';var sg=g.createLinearGradient(0,10,0,80);sg.addColorStop(0,c[1]);sg.addColorStop(.55,c[1]);sg.addColorStop(1,c[2]);g.fillStyle=sg;g.fillRect(0,0,240,90);arr.push(cv)}CLS.push(arr)})}
  var CL=[];for(var ci=0;ci<9;ci++)CL.push({x:ci*52,y:22+(ci*29%78),v:2+(ci%4)*1.3,sc:.7+(ci*13%7)*.12,k:ci%3});
  function drawClouds(T){
    cloudSprites();var q=T*4,i0=Math.floor(q)%4,f=q-Math.floor(q),i1=(i0+1)%4,base=NA>.3?.55:.9;
    CL.forEach(function(c){var x=((c.x+s.t*c.v)%(W+300))-150,w=240*c.sc,h=90*c.sc;
      ctx.globalAlpha=base;ctx.drawImage(CLS[i0][c.k],x,c.y,w,h);if(f>.02){ctx.globalAlpha=base*f;ctx.drawImage(CLS[i1][c.k],x,c.y,w,h)}});
    ctx.globalAlpha=1}
  function ridge(mx,pts,sc,col,haze,par){
    var Q=pts.map(function(p){return [p[0]-60+mx,HOR-p[1]*sc]});
    ctx.beginPath();ctx.moveTo(-80+mx,HOR);ctx.lineTo(Q[0][0],Q[0][1]);
    for(var i=0;i<Q.length-1;i++){ctx.quadraticCurveTo(Q[i][0],Q[i][1],(Q[i][0]+Q[i+1][0])/2,(Q[i][1]+Q[i+1][1])/2)}
    ctx.lineTo(Q[Q.length-1][0],Q[Q.length-1][1]);ctx.lineTo(440+mx,HOR);ctx.closePath();
    var g=ctx.createLinearGradient(0,HOR-75,0,HOR);g.addColorStop(0,rgb(col));g.addColorStop(1,rgb(lerpA(col,PAL.sh,haze)));ctx.fillStyle=g;ctx.fill()}
  function drawStadium(o){
    var d=dOf(o.y),Rx=1.55,Rd=1.25,Xc=o.side*(1.8+Rx),H0=96,dc=d+Rd,n=48,tex=TX.stadium,sw=tex.width/n,j,i,a0,a1,pts,EX=.3;
    function se(a){var q=Math.sin(a),c=Math.cos(a);return [(q<0?-1:1)*Math.pow(Math.abs(q),EX),(c<0?-1:1)*Math.pow(Math.abs(c),EX)]}
    function ring(R,Y,col){pts=[];for(i=0;i<=48;i++){var e=se(i/48*Math.PI*2);pts.push(P(Xc+Rx*R*e[0],Y,dc-Rd*R*e[1]))}poly(pts,col)}
    if(SUN.al>0){ctx.fillStyle='rgba(0,0,0,'+(.3*SUN.al)+')';ctx.beginPath();for(var q=0;q<=6;q++){var sh=SUN.dir*SUN.len*q*.4;for(i=0;i<=48;i++){var e0=se(i/48*Math.PI*2),pp=P(Xc+Rx*e0[0]+sh,0,dc-Rd*e0[1]);i?ctx.lineTo(pp[0],pp[1]):ctx.moveTo(pp[0],pp[1])}ctx.closePath()}ctx.fill()}
    for(j=0;j<n;j++){a0=-Math.PI/2+Math.PI*j/n;a1=-Math.PI/2+Math.PI*(j+1)/n;var e0=se(a0),e1=se(a1);
      var A=P(Xc+Rx*e0[0],H0,dc-Rd*e0[1]),B=P(Xc+Rx*e1[0],H0,dc-Rd*e1[1]),C=P(Xc+Rx*e0[0],0,dc-Rd*e0[1]),D=P(Xc+Rx*e1[0],0,dc-Rd*e1[1]);
      var xl=Math.min(A[0],B[0]),xr=Math.max(A[0],B[0]),tp=(A[1]+B[1])/2,bt=(C[1]+D[1])/2;
      ctx.drawImage(tex,(j%24)*(tex.width/24),0,tex.width/24,tex.height,xl,tp,xr-xl+.8,bt-tp);
      var md=Math.sin((a0+a1)/2);ctx.fillStyle='rgba(0,0,0,'+(.3*md*md)+')';ctx.fillRect(xl,tp,xr-xl+.8,bt-tp)}
    ring(1.04,H0+4,'#F3F5F8');ring(.94,H0+4,'#7DB6F0');ring(.86,H0-6,'#2F82F2');ring(.74,H0-14,'#CBD8EA');ring(.66,H0-22,'#2F82F2');ring(.52,H0-34,'#3E8E5A');
    var ro=Xc-o.side*Rx*1.0,ri=Xc-o.side*Rx*.4,dA=dc-Rd*.8,dB=dc+Rd*.8,Yo=H0+6,Yi=H0+32,cg;
    var rf=[P(ro,Yo,dA),P(ri,Yi,dA),P(ri,Yi,dB),P(ro,Yi-26,dB)];
    rf=[P(ro,Yo,dA),P(ri,Yi,dA),P(ri,Yi,dB),P(ro,Yo,dB)];
    rpath([P(ro,Yo,dA),P(ro,Yo,dB),P(ro,Yo-6,dB),P(ro,Yo-6,dA)],1);ctx.fillStyle='#AEB9C8';ctx.fill();
    rpath(rf,1.5);cg=ctx.createLinearGradient(0,rf[0][1],0,rf[1][1]);cg.addColorStop(0,'#FFFFFF');cg.addColorStop(1,'#DDE4EE');ctx.fillStyle=cg;ctx.fill();
    ctx.strokeStyle='rgba(120,135,160,.6)';ctx.lineWidth=.7;for(var ci=1;ci<6;ci++){var cd=dA+(dB-dA)*ci/6,a1=P(ro,Yo,cd),a2=P(ri,Yi,cd);ctx.beginPath();ctx.moveTo(a1[0],a1[1]);ctx.lineTo(a2[0],a2[1]);ctx.stroke()}
    [.08,.5,.92].forEach(function(t){var pd=dA+(dB-dA)*t,p1=P(ro,Yo-6,pd),p2=P(ro,H0-26,pd);ctx.strokeStyle='#C7CFDB';ctx.lineWidth=Math.max(1,2.2/pd);ctx.beginPath();ctx.moveTo(p1[0],p1[1]);ctx.lineTo(p2[0],p2[1]);ctx.stroke()});
    /* papan nama di tepi jalan */
    var bx0=o.side>0?1.62:-2.6,bx1=o.side>0?2.6:-1.62,bd=d-.15;
    drawBox({X0:o.side*1.7-.03,X1:o.side*1.7+.03,Y0:0,Y1:30,dr:bd,L:.04,col:'#9AA0AA'});drawBox({X0:o.side*2.5-.03,X1:o.side*2.5+.03,Y0:0,Y1:30,dr:bd,L:.04,col:'#9AA0AA'});
    drawBox({X0:bx0,X1:bx1,Y0:28,Y1:86,dr:bd,L:.06,col:'#12408A',rearTex:TX.stadSign});
  }
  function drawBuildingBox(o){
    if(o.t==='stadium'){drawStadium(o);return}
    var d=dOf(o.y),st=false,wl=st?2.8:2.4,X0=o.side>0?1.75:-1.75-wl,h=wl*96/(st?2.46:2.26);
    drawBox({X0:X0,X1:X0+wl,Y0:0,Y1:h,dr:d,L:.9,col:st?'#2F82F2':'#F2F3F4',top:st?'#DDE3EC':'#8E1B22',rearTex:TX[o.t],sideTex:st?TX.stadSide:TX.kopSide});
  }
  function lace(g,pathFn,x0,y0,x1,y1){
    g.save();pathFn();g.clip();g.fillStyle='#BCC1C9';g.fillRect(x0,y0,x1-x0,y1-y0);
    g.strokeStyle='#F4F6F9';g.lineWidth=2.2;
    for(var y=y0;y<y1;y+=20)for(var x=x0+((y/20)%2?10:0);x<x1;x+=20){
      g.beginPath();g.arc(x,y,7,0,6.3);g.stroke();g.beginPath();g.arc(x+10,y+10,4,0,6.3);g.stroke();g.beginPath();g.arc(x+10,y,5,Math.PI,Math.PI*1.8);g.stroke();
      g.fillStyle='#8F959E';g.beginPath();g.arc(x,y,2,0,6.3);g.fill()}
    g.restore();pathFn();g.strokeStyle='#767C86';g.lineWidth=3;g.stroke()}
  function busSide(right){return mk(600,130,function(g,w,h){
    var fx=right?w:0,dir=right?-1:1;
    g.fillStyle='#3FA535';g.fillRect(0,0,w,h);
    var og=g.createLinearGradient(fx,0,fx+dir*w*.6,0);og.addColorStop(0,'#F28C1F');og.addColorStop(1,'rgba(242,140,31,0)');g.fillStyle=og;g.fillRect(0,0,w,20);
    g.fillStyle='#17141F';g.fillRect(8,20,w-16,40);g.fillStyle='#3FA535';for(var x=70;x<w-20;x+=80)g.fillRect(x,20,5,40);
    var dx=right?w-70:14;g.fillStyle='#F28C1F';g.fillRect(dx,18,56,92);g.fillStyle='#17141F';g.fillRect(dx+6,24,44,50);
    var tx=right?18:w-130;g.fillStyle='#B5532E';g.fillRect(tx+20,60,70,50);g.fillStyle='#8E3E22';g.beginPath();g.moveTo(tx+28,60);g.lineTo(tx+55,30);g.lineTo(tx+82,60);g.fill();g.fillStyle='#C9683A';g.fillRect(tx+36,60,38,12);
    g.fillStyle='#fff';g.font='italic 800 24px '+FN;g.fillText('Trans Jatim',right?270:340,90);g.fillStyle='#F2B705';g.font='800 13px '+FN;g.fillText('CETAR',right?270:340,106);
    g.fillStyle='#F28C1F';g.lineWidth=4;g.strokeStyle='#7A3E00';g.font='800 24px '+FN;g.strokeText('RADEN WIJAYA',right?270:340,126);g.fillText('RADEN WIJAYA',right?270:340,126);
    [150,470].forEach(function(cx){g.fillStyle='#14111D';g.beginPath();g.arc(cx,112,22,0,6.3);g.fill();g.fillStyle='#9AA0A9';g.beginPath();g.arc(cx,112,9,0,6.3);g.fill()})})}
  function buildMore(){
    TX.arch=mk(800,340,function(g,w,h){
      g.fillStyle='#8E949E';g.fillRect(194,150,40,190);g.fillRect(566,150,40,190);g.fillStyle='#7B818B';g.fillRect(202,190,24,110);g.fillRect(574,190,24,110);g.fillStyle='#6A707A';g.fillRect(190,300,48,40);g.fillRect(562,300,48,40);
      g.fillStyle='#8E949E';g.fillRect(194,146,412,26);
      function wingL(){g.beginPath();g.moveTo(206,150);g.lineTo(150,150);g.lineTo(150,196);g.lineTo(60,196);g.bezierCurveTo(50,150,20,90,24,28);g.bezierCurveTo(46,52,80,70,110,70);g.bezierCurveTo(150,72,170,90,206,104);g.closePath()}
      function wingR(){g.beginPath();g.moveTo(594,150);g.lineTo(650,150);g.lineTo(650,196);g.lineTo(740,196);g.bezierCurveTo(750,150,780,90,776,28);g.bezierCurveTo(754,52,720,70,690,70);g.bezierCurveTo(650,72,630,90,594,104);g.closePath()}
      g.fillStyle='#5E646E';[0,1,2,3,4].forEach(function(k){g.fillRect(66,200+k*0+k*0,0,0)});
      function mid(){g.beginPath();g.moveTo(206,150);g.lineTo(206,96);g.lineTo(236,96);g.lineTo(236,70);g.lineTo(268,70);g.lineTo(268,46);g.lineTo(300,46);g.quadraticCurveTo(300,18,330,18);g.lineTo(470,18);g.quadraticCurveTo(500,18,500,46);g.lineTo(532,46);g.lineTo(532,70);g.lineTo(564,70);g.lineTo(564,96);g.lineTo(594,96);g.lineTo(594,150);g.closePath()}
      lace(g,wingL,10,10,210,200);lace(g,wingR,590,10,792,200);lace(g,mid,196,10,604,154);
      g.fillStyle='#7F858F';for(var yy=200;yy<300;yy+=9){g.fillRect(66,yy,84,5);g.fillRect(650,yy,84,5)}
      g.strokeStyle='#F4F6F9';g.lineWidth=4;[[400,78,46],[300,80,26],[500,80,26]].forEach(function(c){g.beginPath();g.arc(c[0],c[1],c[2],0,6.3);g.stroke();g.beginPath();g.arc(c[0],c[1],c[2]*.6,0,6.3);g.stroke();for(var a=0;a<8;a++){g.beginPath();g.moveTo(c[0],c[1]);g.lineTo(c[0]+Math.cos(a*Math.PI/4)*c[2]*.6,c[1]+Math.sin(a*Math.PI/4)*c[2]*.6);g.stroke()}});
      g.fillStyle='#F3EFE2';g.fillRect(272,112,256,58);g.strokeStyle='#C9C2A8';g.lineWidth=3;g.strokeRect(272,112,256,58);
      g.fillStyle='#1E5BA8';g.font='800 14px '+FN;g.fillText('KABUPATEN',400,129);g.font='800 38px '+FN;g.fillText('LAMONGAN',400,163)});
    TX.kadet=mk(800,520,function(g,w,h){
      g.translate(0,220);g.textAlign='left';g.textBaseline='alphabetic';
      g.fillStyle='#8D8E8A';g.fillRect(0,262,w,38);g.fillStyle='#B9B9B4';g.fillRect(0,262,w,5);g.fillStyle='rgba(0,0,0,.18)';g.fillRect(0,284,w,16);
      var wg=g.createLinearGradient(0,196,0,262);wg.addColorStop(0,'#5B6065');wg.addColorStop(1,'#34383C');g.fillStyle=wg;g.fillRect(14,196,w-28,66);
      g.fillStyle='#6C7176';g.fillRect(8,190,w-16,9);
      g.strokeStyle='rgba(0,0,0,.35)';g.lineWidth=1.5;for(var by=214;by<262;by+=16){g.beginPath();g.moveTo(14,by);g.lineTo(w-14,by);g.stroke();for(var bx=(by/16%2?14:34);bx<w-14;bx+=40){g.beginPath();g.moveTo(bx,by);g.lineTo(bx,by+16);g.stroke()}}
      g.font='900 108px '+FN;var XS=[],xx=26;['L','A','M','O','N','G','A','N'].forEach(function(c){XS.push(xx);xx+=g.measureText(c).width+4});var cx=(XS[2]+XS[3]+g.measureText('O').width)/2;
      var pg=g.createLinearGradient(cx-60,0,cx+60,0);pg.addColorStop(0,'#3A3E43');pg.addColorStop(.5,'#2A2D31');pg.addColorStop(1,'#1E2024');g.fillStyle=pg;g.fillRect(cx-60,15,120,181);g.fillStyle='#5A5F64';g.fillRect(cx-68,8,136,9);
      /* patung kadet */
      g.save();g.translate(cx,8);g.scale(1.9,1.9);g.translate(-cx,-100);
      function bronze(x0,x1){var b=g.createLinearGradient(x0,0,x1,0);b.addColorStop(0,'#8C7A66');b.addColorStop(.45,'#5C4B3B');b.addColorStop(1,'#241B14');return b}
      g.lineCap='round';g.lineJoin='round';
      g.strokeStyle=bronze(cx-18,cx+18);g.lineWidth=11;g.beginPath();g.moveTo(cx-7,68);g.lineTo(cx-13,99);g.stroke();g.beginPath();g.moveTo(cx+8,68);g.lineTo(cx+15,99);g.stroke();
      g.fillStyle='#1C1612';g.beginPath();g.ellipse(cx-14,99,8,4,0,0,6.3);g.fill();g.beginPath();g.ellipse(cx+17,99,8,4,0,0,6.3);g.fill();
      g.fillStyle=bronze(cx-18,cx+18);g.beginPath();g.moveTo(cx-18,30);g.bezierCurveTo(cx-22,46,cx-14,60,cx-12,72);g.lineTo(cx+14,72);g.bezierCurveTo(cx+16,58,cx+22,44,cx+18,30);g.quadraticCurveTo(cx,22,cx-18,30);g.closePath();g.fill();
      g.strokeStyle='#2A1F17';g.lineWidth=2;g.beginPath();g.moveTo(cx-12,72);g.lineTo(cx+14,72);g.stroke();
      g.strokeStyle=bronze(cx,cx+40);g.lineWidth=8;g.beginPath();g.moveTo(cx+15,34);g.lineTo(cx+30,52);g.lineTo(cx+44,46);g.stroke();
      g.strokeStyle=bronze(cx-30,cx);g.lineWidth=8;g.beginPath();g.moveTo(cx-15,34);g.lineTo(cx-20,56);g.lineTo(cx+2,56);g.stroke();
      g.strokeStyle='#141210';g.lineWidth=4;g.beginPath();g.moveTo(cx-12,60);g.lineTo(cx+66,38);g.stroke();g.lineWidth=2;g.beginPath();g.moveTo(cx+50,41);g.lineTo(cx+52,52);g.stroke();
      g.fillStyle=bronze(cx-10,cx+10);g.beginPath();g.arc(cx,18,9,0,6.3);g.fill();g.fillStyle='#2A2018';g.beginPath();g.arc(cx,14,9.5,Math.PI,6.3);g.fill();
      g.strokeStyle='#241A12';g.lineWidth=3;g.beginPath();g.moveTo(cx-9,14);g.lineTo(cx+10,13);g.stroke();g.beginPath();g.moveTo(cx+8,13);g.lineTo(cx+16,17);g.lineTo(cx+14,22);g.stroke();
      g.fillStyle='rgba(255,255,255,.18)';g.beginPath();g.ellipse(cx-10,44,3,12,.1,0,6.3);g.fill();
      g.restore();
      /* huruf LAMONGAN */
      g.font='900 108px '+FN;var L=[['L','#1D4FE3'],['A','#2E9CEB'],['M','#E4283E'],['O','#F4C21B'],['N','#2441D8'],['G','#E83853'],['A','#1F90E2'],['N','#2A40D0']],x=26,gap=4;
      L.forEach(function(l){var m=g.measureText(l[0]).width;
        g.fillStyle='rgba(0,0,0,.28)';g.fillText(l[0],x+7,196+3);
        g.fillStyle='#0E1A5E';for(var e=5;e>=1;e--)g.fillText(l[0],x+e*.9,196+e*.9);
        var lg=g.createLinearGradient(0,98,0,196);lg.addColorStop(0,l[1]);lg.addColorStop(1,l[1]);g.fillStyle=l[1];g.fillText(l[0],x,196);
        var hi=g.createLinearGradient(0,98,0,196);hi.addColorStop(0,'rgba(255,255,255,.45)');hi.addColorStop(.5,'rgba(255,255,255,0)');hi.addColorStop(1,'rgba(0,0,0,.3)');g.fillStyle=hi;g.fillText(l[0],x,196);
        g.strokeStyle='rgba(255,255,255,.55)';g.lineWidth=1.5;g.strokeText(l[0],x,196);x+=m+gap});
      var lx=x+30,ly=152;g.fillStyle='rgba(0,0,0,.3)';g.beginPath();g.arc(lx+4,ly+5,34,0,6.3);g.fill();
      var og=g.createRadialGradient(lx-8,ly-10,4,lx,ly,36);og.addColorStop(0,'#9CC4F2');og.addColorStop(1,'#3A78C8');g.fillStyle=og;g.beginPath();g.arc(lx,ly,34,0,6.3);g.fill();g.strokeStyle='#D8E6F7';g.lineWidth=4;g.stroke();
      g.strokeStyle='#fff';g.lineWidth=5;g.beginPath();g.arc(lx,ly,18,.4,4.4);g.stroke();g.beginPath();g.arc(lx+4,ly+2,9,3.6,7.4);g.stroke();
      /* lampu taman */
      [[96,196],[w-150,196]].forEach(function(p){g.strokeStyle='#8A7F6A';g.lineWidth=4;g.beginPath();g.moveTo(p[0],p[1]);g.lineTo(p[0],p[1]-84);g.stroke();g.beginPath();g.moveTo(p[0]-16,p[1]-78);g.quadraticCurveTo(p[0],p[1]-92,p[0]+16,p[1]-78);g.stroke();
        [[-16,-72],[16,-72],[0,-88]].forEach(function(q){g.fillStyle='#F6EBC8';g.beginPath();g.arc(p[0]+q[0],p[1]+q[1],7,0,6.3);g.fill();g.fillStyle='rgba(255,255,255,.7)';g.beginPath();g.arc(p[0]+q[0]-2,p[1]+q[1]-2,2.5,0,6.3);g.fill()})});
      /* semak */
      for(var bx=20;bx<w-10;bx+=18){var bg2=g.createRadialGradient(bx-3,246,1,bx,250,13);bg2.addColorStop(0,'#58B25A');bg2.addColorStop(1,'#1F6B30');g.fillStyle=bg2;g.beginPath();g.arc(bx,252+((bx*7)%6),12,0,6.3);g.fill()}
      g.fillStyle='#8C6B3E';g.fillRect(0,296,w,4)});
    TX.ikan=mk(380,480,function(g,w,h){
      g.lineCap='round';g.lineJoin='round';
      /* alas */
      g.fillStyle='rgba(0,0,0,.25)';g.fillRect(8,462,w-16,18);
      var pg=g.createLinearGradient(0,392,0,470);pg.addColorStop(0,'#C39A5C');pg.addColorStop(1,'#9C7440');g.fillStyle=pg;g.fillRect(14,404,w-28,66);
      g.strokeStyle='rgba(90,60,30,.55)';g.lineWidth=1.6;for(var i=-4;i<30;i++){g.beginPath();g.moveTo(14+i*22,404);g.lineTo(14+i*22+66,470);g.moveTo(14+i*22+66,404);g.lineTo(14+i*22,470);g.stroke()}
      g.save();g.beginPath();g.rect(14,404,w-28,66);g.globalCompositeOperation='destination-over';g.restore();
      g.fillStyle='#7A675F';g.fillRect(8,392,w-16,14);g.fillStyle='#A18C84';g.fillRect(8,392,w-16,4);
      var cg=g.createLinearGradient(150,0,230,0);cg.addColorStop(0,'#D9B7BA');cg.addColorStop(1,'#B38F94');g.fillStyle=cg;g.fillRect(150,404,80,66);g.fillStyle='#E6CFD1';g.fillRect(142,400,96,10);g.fillRect(142,462,96,8);
      /* tiang rumput laut putih */
      var wg=g.createLinearGradient(0,0,0,400);wg.addColorStop(0,'#FAFCFE');wg.addColorStop(1,'#CFDAE6');
      function col(path,w0,w1){g.fillStyle=wg;g.strokeStyle='rgba(120,140,165,.55)';g.lineWidth=1.4;g.beginPath();g.moveTo(path[0][0]-w0,path[0][1]);
        for(var i=1;i<path.length;i++){var t=i/(path.length-1),ww=w0+(w1-w0)*t;g.quadraticCurveTo(path[i-1][0]-ww-8,(path[i-1][1]+path[i][1])/2,path[i][0]-ww,path[i][1])}
        for(var j=path.length-1;j>=0;j--){var t2=j/(path.length-1),w2=w0+(w1-w0)*t2;g.lineTo(path[j][0]+w2,path[j][1])}g.closePath();g.fill();g.stroke();
        g.strokeStyle='rgba(120,140,165,.4)';g.lineWidth=1.2;for(var k=1;k<5;k++){g.beginPath();var py=path[0][1]-(path[0][1]-path[path.length-1][1])*k/5;g.moveTo(path[0][0]-w0*.6+(k%2)*4,py);g.quadraticCurveTo(path[0][0]+4,py-14,path[0][0]+w0*.6,py-4);g.stroke()}}
      function horn(x,y,cx,cy,x2,y2,wd){g.strokeStyle='#E9EFF6';g.lineWidth=wd;g.beginPath();g.moveTo(x,y);g.quadraticCurveTo(cx,cy,x2,y2);g.stroke();g.strokeStyle='rgba(120,140,165,.5)';g.lineWidth=1.2;g.beginPath();g.moveTo(x+3,y);g.quadraticCurveTo(cx+3,cy,x2+2,y2);g.stroke()}
      col([[60,400],[52,330],[70,250],[48,170],[34,96]],28,11);
      col([[178,400],[170,330],[184,260],[170,200],[184,150]],30,12);
      col([[232,400],[240,320],[226,250],[246,190],[236,140]],26,11);
      col([[318,400],[326,330],[308,260],[322,190],[334,140]],28,11);
      horn(44,110,20,70,30,28,11);horn(60,200,100,150,96,100,9);horn(188,170,214,130,226,70,8);horn(244,160,262,110,258,70,8);horn(330,150,350,110,364,60,9);horn(150,230,110,190,108,150,7);
      /* bandeng putih */
      var fg=g.createLinearGradient(100,20,320,200);fg.addColorStop(0,'#FFFFFF');fg.addColorStop(.6,'#D9DFE8');fg.addColorStop(1,'#A9B4C4');
      g.fillStyle=fg;g.strokeStyle='rgba(90,105,130,.55)';g.lineWidth=1.5;
      g.beginPath();g.moveTo(104,52);g.bezierCurveTo(118,12,190,14,250,50);g.bezierCurveTo(300,80,322,120,318,150);g.bezierCurveTo(312,186,262,196,222,176);g.bezierCurveTo(186,158,170,120,140,100);g.bezierCurveTo(112,90,98,74,104,52);g.closePath();g.fill();g.stroke();
      g.fillStyle='#E4E9F1';g.beginPath();g.moveTo(262,56);g.lineTo(344,44);g.lineTo(330,66);g.lineTo(346,82);g.lineTo(290,84);g.closePath();g.fill();g.stroke();
      g.strokeStyle='rgba(110,125,150,.6)';g.lineWidth=1;for(var f=0;f<7;f++){g.beginPath();g.moveTo(268+f*10,60+f*3);g.lineTo(326+f*3,56+f*4);g.stroke()}
      g.fillStyle='#E6EBF3';g.strokeStyle='rgba(90,105,130,.55)';g.lineWidth=1.4;g.beginPath();g.moveTo(196,128);g.lineTo(150,196);g.lineTo(122,200);g.lineTo(176,150);g.closePath();g.fill();g.stroke();
      g.beginPath();g.moveTo(180,108);g.lineTo(212,70);g.lineTo(222,96);g.closePath();g.fill();g.stroke();
      g.fillStyle='rgba(255,255,255,.7)';g.beginPath();g.ellipse(190,38,48,10,.35,0,6.3);g.fill();
      g.fillStyle='#C9D1DE';g.beginPath();g.arc(124,44,9,0,6.3);g.fill();g.strokeStyle='#8794A8';g.lineWidth=1.2;g.stroke();
      /* lele hitam */
      var lg=g.createLinearGradient(60,60,230,240);lg.addColorStop(0,'#3A3C4A');lg.addColorStop(.5,'#1A1B24');lg.addColorStop(1,'#07080C');g.fillStyle=lg;
      g.beginPath();g.moveTo(68,74);g.bezierCurveTo(100,46,150,66,184,112);g.bezierCurveTo(212,150,236,176,238,206);g.bezierCurveTo(230,226,200,232,170,206);g.bezierCurveTo(130,172,84,128,68,74);g.closePath();g.fill();
      g.fillStyle='#14151D';g.beginPath();g.moveTo(66,70);g.bezierCurveTo(52,30,92,20,126,34);g.bezierCurveTo(104,44,92,56,80,80);g.closePath();g.fill();
      g.fillStyle='#24262F';g.beginPath();g.moveTo(66,70);g.bezierCurveTo(60,50,80,40,96,46);g.bezierCurveTo(86,56,82,66,80,80);g.closePath();g.fill();
      g.strokeStyle='#08090D';g.lineWidth=2.5;g.beginPath();g.moveTo(224,208);g.quadraticCurveTo(250,222,262,246);g.stroke();g.beginPath();g.moveTo(232,200);g.quadraticCurveTo(264,206,284,222);g.stroke();g.beginPath();g.moveTo(222,214);g.quadraticCurveTo(232,238,214,252);g.stroke();g.beginPath();g.moveTo(236,194);g.quadraticCurveTo(272,190,292,200);g.stroke();
      g.fillStyle='rgba(255,255,255,.55)';g.beginPath();g.ellipse(178,126,22,5,.9,0,6.3);g.fill();
      g.fillStyle='rgba(255,255,255,.2)';g.beginPath();g.ellipse(120,76,34,6,.6,0,6.3);g.fill();
      g.fillStyle='#f0f0f0';g.beginPath();g.arc(216,196,3,0,6.3);g.fill();
      /* mangkuk */
      [[26,100],[250,350]].forEach(function(p){var bgg=g.createLinearGradient(0,372,0,400);bgg.addColorStop(0,'#8B4640');bgg.addColorStop(1,'#4A1F1B');g.fillStyle=bgg;g.beginPath();g.ellipse(p[0]+p[1]/2-p[0]/2,394,(p[1]-p[0])/2+30,12,0,0,Math.PI);g.fill()});
      g.fillStyle='#8B4640';g.beginPath();g.ellipse(76,386,64,8,0,0,6.3);g.fill();g.fillStyle='#5A2B27';g.beginPath();g.ellipse(76,386,54,5,0,0,6.3);g.fill();
      g.fillStyle='#8B4640';g.beginPath();g.ellipse(304,386,64,8,0,0,6.3);g.fill();g.fillStyle='#5A2B27';g.beginPath();g.ellipse(304,386,54,5,0,0,6.3);g.fill()});
    TX.becakSide=mk(240,100,function(g,w,h){g.fillStyle='#fff';g.font='800 24px '+FN;g.fillText('TIMBANG',120,44);g.fillText('MBEDHOG',120,72);g.font='italic 700 11px '+FN;g.fillText('NGGENEPI SARDHO',120,90)});
    TX.bus=mk(180,240,function(g,w,h){
      g.fillStyle='#3FA535';g.fillRect(0,0,w,h);g.fillStyle='#F28C1F';g.fillRect(0,0,w,24);g.fillStyle='#E07A10';g.fillRect(0,20,w,4);
      g.fillStyle='#17141F';g.fillRect(14,32,152,30);g.fillStyle='#C23A3A';g.font='800 15px '+FN;g.fillText('VIDEOTRON',90,53);
      g.fillStyle='#fff';g.font='italic 800 27px '+FN;g.fillText('Trans Jatim',90,92);g.fillStyle='#F2B705';g.font='800 14px '+FN;g.fillText('CETAR',90,110);
      g.strokeStyle='#F2B705';g.lineWidth=4;g.beginPath();g.moveTo(10,120);g.quadraticCurveTo(90,100,170,120);g.stroke();
      g.fillStyle='#17141F';g.fillRect(14,126,152,76);g.fillStyle='#6FB7E8';g.fillRect(18,130,144,42);g.fillStyle='#3E8E3E';g.fillRect(18,160,144,12);
      g.fillStyle='#B5532E';g.fillRect(78,142,34,30);g.fillStyle='#8E3E22';g.beginPath();g.moveTo(84,142);g.lineTo(95,126);g.lineTo(106,142);g.fill();
      g.fillStyle='#F28C1F';g.font='800 15px '+FN;g.fillText('RADEN WIJAYA',90,194);
      g.fillStyle='#F2B705';g.fillRect(0,208,w,8);g.fillStyle='#2A2733';g.fillRect(0,216,w,24);g.fillStyle='#FF3B3B';g.fillRect(6,209,16,10);g.fillRect(158,209,16,10)});
    TX.busR=busSide(true);TX.busL=busSide(false);
  }
  function buildSides(){
    TX.stadSide=mk(300,260,function(g,w,h){g.fillStyle='#F3F5F8';g.fillRect(0,0,w,34);g.fillStyle='#CBD2DC';g.fillRect(0,30,w,6);
      for(var x=0;x<w;x+=32){var gr=g.createLinearGradient(x,0,x+28,0);gr.addColorStop(0,'#1F6FE5');gr.addColorStop(1,'#2F82F2');g.fillStyle=gr;g.fillRect(x,36,28,150);g.fillStyle='#E8EEF6';g.fillRect(x+28,36,4,150)}
      g.fillStyle='#DDE2E8';g.fillRect(0,186,w,74);g.strokeStyle='#15131C';g.lineWidth=3;for(var f=0;f<w;f+=12){g.beginPath();g.moveTo(f,200);g.lineTo(f,258);g.stroke()}});
    TX.kopSide=mk(300,230,function(g,w,h){g.fillStyle='#8E1B22';g.fillRect(0,0,w,46);g.fillStyle='#A7242C';for(var r=0;r<w;r+=12)g.fillRect(r,0,4,46);g.fillStyle='#F2F3F4';g.fillRect(0,50,w,180);
      for(var i=0;i<3;i++){var x=18+i*94;g.fillStyle='#B3202A';g.fillRect(x,66,76,150);g.fillStyle='rgba(255,255,255,.18)';for(var j=0;j<76;j+=8)g.fillRect(x+j,66,2,150);g.strokeStyle='#fff';g.lineWidth=3;g.strokeRect(x,66,76,150)}});
  }
  buildSides();
  function dOf(y){var u=1-(y+60)/(H-70+60),d=1+AP*u;return d<.4?.4:d}
  var SP={stadium:[250,98],kopdes:[205,92],ad0:[200,230],ad1:[200,230],kadet:[260,169],ikan:[133,169]};
  function drawBill(tex,xIn,ys0,k,wU,hU,side){
    var n=16,sw=tex.width/n,w=wU*k,x0=side>0?xIn:xIn-w,dw=w/n;
    for(var j=0;j<n;j++){var f=side>0?j/(n-1):1-j/(n-1),g=1+.14*f,h=hU*k*g,ys=HOR+(BASE-HOR)*k*g;
      ctx.drawImage(tex,j*sw,0,sw,tex.height,x0+j*dw,ys-h,dw+.7,h)}
  }
  function drawTree(x,y,k,sz){
    var u=k*sz,hx=-SUN.dir*5*u,g;
    ctx.fillStyle='rgba(0,0,0,'+(.28*SUN.al)+')';ctx.beginPath();ctx.ellipse(x+SUN.dir*SUN.len*20*u,y,(16+SUN.len*12)*u,4*u,0,0,6.3);ctx.fill();
    g=ctx.createLinearGradient(x-4*u,0,x+4*u,0);g.addColorStop(0,'#6B4527');g.addColorStop(1,'#3A2414');ctx.fillStyle=g;
    ctx.beginPath();ctx.moveTo(x-4*u,y);ctx.quadraticCurveTo(x-2.5*u,y-14*u,x-2*u,y-30*u);ctx.lineTo(x+2*u,y-30*u);ctx.quadraticCurveTo(x+2.5*u,y-14*u,x+4*u,y);ctx.closePath();ctx.fill();
    [[-9,-36,11],[9,-37,11],[0,-46,13],[-4,-30,11],[6,-31,10],[0,-38,14]].forEach(function(b,i){
      var cx=x+b[0]*u,cy=y+b[1]*u,r=b[2]*u;g=ctx.createRadialGradient(cx+hx*1.2,cy-r*.4,r*.1,cx,cy,r*1.05);
      g.addColorStop(0,i>3?'#6FC47F':'#58B06C');g.addColorStop(.6,'#2F8452');g.addColorStop(1,'#1B5638');ctx.fillStyle=g;ctx.beginPath();ctx.arc(cx,cy,r,0,6.3);ctx.fill()});
  }
  function drawScenery(o,cur){
    var d=dOf(o.y),k=1/d,ys=HOR+(BASE-HOR)*k;if(ys>H+80)return;
    var cx=W/2+cur*Math.pow(Math.max(0,1-k),2);
    ctx.globalAlpha=Math.max(0,Math.min(1,(k-.12)*8));
    if(o.t==='arch'){var w=722*k,h=310*k;ctx.drawImage(TX.arch,cx-w/2,ys-h,w,h)}
    else if(o.t==='stadium'||o.t==='kopdes')drawBuildingBox(o);
    else if(o.t==='sign'){var d2=d;drawBox({X0:-1.66,X1:-1.6,Y0:0,Y1:150,dr:d2,L:.05,col:'#9AA0AA'});drawBox({X0:-1.6,X1:-.3,Y0:108,Y1:172,dr:d2,L:.05,col:'#17803F',rearTex:TX.roadSign})}
    else if(o.t==='tree')drawTree(cx+o.side*(1.5+o.off)*LWS*k,ys,k,o.sz);
    else if(TX[o.t]&&(o.t==='kadet'||o.t==='ikan')){var sxm=cx+o.side*1.9*LWS*k+o.side*SP[o.t][0]*k*.5*(o.side>0?1:-1)*(o.side>0?1:-1);ctx.fillStyle='rgba(0,0,0,'+(.3*SUN.al)+')';ctx.beginPath();ctx.ellipse(cx+o.side*(1.9*LWS+SP[o.t][0]*.5)*k+SUN.dir*SUN.len*30*k,ys-2*k,(SP[o.t][0]*.5+SUN.len*30)*k,6*k,0,0,6.3);ctx.fill();drawBill(TX[o.t],cx+o.side*1.9*LWS*k,ys,k,SP[o.t][0],SP[o.t][1],o.side)}
    else if(TX[o.t])drawBill(TX[o.t],cx+o.side*1.9*LWS*k,ys,k,SP[o.t][0],SP[o.t][1],o.side);
    ctx.globalAlpha=1;
  }
  function drawVeh(tex,x,y,k,wU,hU){
    var w=wU*k,h=hU*k;
    ctx.fillStyle='rgba(0,0,0,.35)';ctx.beginPath();ctx.ellipse(x,y,w*.6,h*.1,0,0,6.3);ctx.fill();
    ctx.fillStyle='#14111D';ctx.fillRect(x-w*.46,y-h*.1,w*.18,h*.1);ctx.fillRect(x+w*.28,y-h*.1,w*.18,h*.1);
    ctx.drawImage(tex,x-w/2,y-h*.97,w,h*.92);
  }
  function applyItem(k){sfx.item();
    if(k==='shield'){s.sh=1;s.msg={t:'PERISAI: ANTI TABRAK 1x',c:'#7DD3FC',tt:1.5}}
    else if(k==='slow'){s.slm=5;s.msg={t:'SLOW MOTION 5 DETIK',c:'#C4B5FD',tt:1.5}}
    else{s.gh=5;s.mir=0;s.msg={t:'KEBAL 5 DETIK',c:'#FDBA74',tt:1.5}}}
  var ITC={shield:['#38BDF8','#0C6FA8'],slow:['#A78BFA','#5B3FC4'],ghost:['#FB923C','#C2410C']};
  function drawPick(o,x,y,k){
    if(!o.kind){drawCoin(x,y,k);return}
    var r=Math.max(7,22*k),cy=y-r*1.8+Math.sin(s.t*5+x)*r*.14,c=ITC[o.kind],g;
    ctx.fillStyle='rgba(0,0,0,.3)';ctx.beginPath();ctx.ellipse(x,y,r*.9,r*.28,0,0,6.3);ctx.fill();
    glow(x,cy,r*3.4,o.kind==='shield'?'56,189,248':o.kind==='slow'?'167,139,250':'251,146,60',.55);
    g=ctx.createRadialGradient(x-r*.3,cy-r*.35,r*.1,x,cy,r);g.addColorStop(0,'#fff');g.addColorStop(.25,c[0]);g.addColorStop(1,c[1]);ctx.fillStyle=g;ctx.beginPath();ctx.arc(x,cy,r,0,6.3);ctx.fill();
    ctx.strokeStyle='rgba(255,255,255,.85)';ctx.lineWidth=Math.max(1,r*.12);ctx.stroke();
    ctx.save();ctx.translate(x,cy);ctx.scale(r/10,r/10);ctx.fillStyle='#fff';ctx.strokeStyle='#fff';ctx.lineJoin='round';ctx.lineCap='round';
    if(o.kind==='shield'){ctx.beginPath();ctx.moveTo(0,-6);ctx.quadraticCurveTo(5,-5,5,-1);ctx.quadraticCurveTo(5,4,0,7);ctx.quadraticCurveTo(-5,4,-5,-1);ctx.quadraticCurveTo(-5,-5,0,-6);ctx.fill()}
    else if(o.kind==='slow'){ctx.lineWidth=1.8;ctx.beginPath();ctx.arc(0,0,5.5,0,6.3);ctx.stroke();ctx.beginPath();ctx.moveTo(0,-3.2);ctx.lineTo(0,0);ctx.lineTo(2.6,1.6);ctx.stroke()}
    else{ctx.beginPath();for(var i=0;i<10;i++){var a=-Math.PI/2+i*Math.PI/5,rr=i%2?2.6:6.2;ctx.lineTo(Math.cos(a)*rr,Math.sin(a)*rr)}ctx.closePath();ctx.fill()}
    ctx.restore()}
  function drawCrack(o){
    var d=dOf(o.y),X=o.l-1,sd=o.sd,pts=[],i,k=1/d;
    function rn(n){return (Math.sin(sd*12.9898+n*78.233)*43758.5453)%1}
    for(i=0;i<10;i++){var a=i/10*Math.PI*2,jx=.4+Math.abs(rn(i))*.14,jd=.4+Math.abs(rn(i+20))*.16;pts.push(P(X+Math.cos(a)*jx,0,d+.3+Math.sin(a)*jd))}
    ctx.beginPath();pts.forEach(function(p,j){j?ctx.lineTo(p[0],p[1]):ctx.moveTo(p[0],p[1])});ctx.closePath();
    var c0=P(X,0,d+.3),gg=ctx.createRadialGradient(c0[0],c0[1],1,c0[0],c0[1],46*k);gg.addColorStop(0,'rgba(10,9,14,.95)');gg.addColorStop(1,'rgba(40,36,48,.8)');ctx.fillStyle=gg;ctx.fill();
    ctx.strokeStyle='rgba(150,145,158,.9)';ctx.lineWidth=Math.max(.6,1.6*k);ctx.stroke();
    ctx.strokeStyle='#07060A';ctx.lineWidth=Math.max(.6,1.5*k);
    for(i=0;i<6;i++){var a2=i/6*Math.PI*2+rn(i+40),p1=P(X,0,d+.3),L1=.2+Math.abs(rn(i+60))*.25,q1=P(X+Math.cos(a2)*L1,0,d+.3+Math.sin(a2)*L1*.8),q2=P(X+Math.cos(a2+.4)*L1*1.5,0,d+.3+Math.sin(a2+.4)*L1*1.1);
      ctx.beginPath();ctx.moveTo(p1[0],p1[1]);ctx.lineTo(q1[0],q1[1]);ctx.lineTo(q2[0],q2[1]);ctx.stroke()}
    ctx.fillStyle='rgba(170,165,178,.8)';for(i=0;i<9;i++){var a3=rn(i+80)*6.28,r3=.1+Math.abs(rn(i+90))*.4,pp=P(X+Math.cos(a3)*r3,0,d+.3+Math.sin(a3)*r3*.7);ctx.fillRect(pp[0],pp[1],Math.max(.8,2.4*k),Math.max(.6,1.6*k))}}
  function drawHud2(){
    var ch=[];if(s.mir>0)ch.push(['TERBALIK',s.mir/3.5,'#EF4444']);if(s.slm>0)ch.push(['SLOW',s.slm/5,'#8B5CF6']);if(s.gh>0)ch.push(['KEBAL',s.gh/5,'#F97316']);if(s.sh>0)ch.push(['PERISAI',1,'#0EA5E9']);
    ch.forEach(function(c,i){var x=W-132,y=10+i*20;ctx.fillStyle='rgba(0,0,0,.55)';rr(x,y,82,17,8);ctx.fillStyle=c[2];rr(x,y,Math.max(8,82*c[1]),17,8);ctx.fillStyle='#fff';ctx.font='800 10px '+FN;ctx.textAlign='center';ctx.fillText(c[0],x+41,y+12)});
    if(s.msg){var a=Math.min(1,s.msg.tt*3);ctx.save();ctx.globalAlpha=a;ctx.font='800 14px '+FN;ctx.textAlign='center';ctx.lineWidth=5;ctx.strokeStyle='rgba(0,0,0,.6)';ctx.lineJoin='round';ctx.strokeText(s.msg.t,W/2,H*.3);ctx.fillStyle=s.msg.c;ctx.fillText(s.msg.t,W/2,H*.3);ctx.restore()}
    if(s.mir>0){ctx.fillStyle='rgba(239,68,68,'+(.1+.06*Math.sin(s.t*12))+')';ctx.fillRect(0,0,W,H)}}
  function drawBike(){
    var px=W/2+(s.x-W/2)/LW*LWS,ys=BASE+(running?Math.sin(s.t*22)*.7:0),ln=Math.max(-.35,Math.min(.35,s.lean));
    ctx.fillStyle='rgba(0,0,0,'+(.4*SUN.al)+')';ctx.beginPath();ctx.ellipse(px+SUN.dir*SUN.len*16,BASE+1,27+SUN.len*8,7,0,0,6.3);ctx.fill();
    var cz=s.crash,cyo=0,cro=0;if(cz){cyo=-Math.sin(Math.min(cz.t/.8,1)*Math.PI)*70;cro=Math.min(cz.t/.8,1)*4.7;px+=Math.min(cz.t,.8)*40}
    ctx.save();ctx.translate(px,ys+cyo);ctx.rotate(ln+cro);ctx.scale(1.2,1.2);
    ctx.fillStyle='#0B0A10';rr(-6,-12,12,12,3);
    ctx.fillStyle=SK[G.skin][0];rr(-14,-36,28,26,9);var bg=ctx.createLinearGradient(-14,-36,14,-10);bg.addColorStop(0,'rgba(255,255,255,.28)');bg.addColorStop(.5,'rgba(255,255,255,0)');bg.addColorStop(1,'rgba(0,0,0,.35)');ctx.fillStyle=bg;rr(-14,-36,28,26,9);ctx.fillStyle=SK[G.skin][1];rr(-14,-16,28,6,3);ctx.fillStyle='rgba(255,255,255,.25)';rr(-11,-35,8,14,4);ctx.strokeStyle='#14111D';ctx.lineWidth=2.4;ctx.lineCap='round';ctx.beginPath();ctx.moveTo(-15,-12);ctx.lineTo(-15,-30);ctx.lineTo(-12,-38);ctx.lineTo(12,-38);ctx.lineTo(15,-30);ctx.lineTo(15,-12);ctx.stroke();ctx.lineWidth=1.8;ctx.beginPath();ctx.moveTo(-13,-22);ctx.lineTo(13,-22);ctx.moveTo(-9,-12);ctx.lineTo(-9,-6);ctx.moveTo(9,-12);ctx.lineTo(9,-6);ctx.stroke();ctx.fillStyle='#FF3B3B';rr(-9,-31,18,5,2);ctx.fillStyle='rgba(255,59,59,.25)';rr(-12,-34,24,11,5);
    var run=running&&!cz,bob=run?Math.sin(s.t*9)*.7:0,wob=run?Math.sin(s.t*3.1)*.012:0,tl=cz?0:-ln*.7+wob;
    ctx.lineCap='round';ctx.lineJoin='round';
    var pg=ctx.createLinearGradient(-14,-45,14,-12);pg.addColorStop(0,'#2A3F9E');pg.addColorStop(1,'#141F5A');ctx.strokeStyle=pg;ctx.lineWidth=9;[-1,1].forEach(function(sd){ctx.beginPath();ctx.moveTo(sd*7,-45);ctx.quadraticCurveTo(sd*19,-38,sd*13,-15);ctx.stroke();ctx.fillStyle='#14111D';ctx.beginPath();ctx.ellipse(sd*13,-12,4.5,3,0,0,6.3);ctx.fill()});
    ctx.save();ctx.translate(0,-40+bob);ctx.rotate(tl);ctx.translate(0,40);
    ctx.strokeStyle='#14111D';ctx.lineWidth=3.5;ctx.beginPath();ctx.moveTo(-22,-57);ctx.lineTo(22,-57);ctx.stroke();ctx.lineWidth=1.8;ctx.beginPath();ctx.moveTo(-22,-58);ctx.lineTo(-23,-64);ctx.moveTo(22,-58);ctx.lineTo(23,-64);ctx.stroke();
    ctx.fillStyle='#14111D';rr(-28,-70,9,6,3);rr(19,-70,9,6,3);ctx.fillStyle='rgba(180,200,230,.35)';rr(-26.5,-69,6,3.4,1.7);rr(20.5,-69,6,3.4,1.7);
    ctx.strokeStyle='#6B2FB3';ctx.lineWidth=8.5;ctx.beginPath();ctx.moveTo(-14,-69);ctx.quadraticCurveTo(-21,-66,-19.5,-58.5);ctx.stroke();ctx.beginPath();ctx.moveTo(14,-69);ctx.quadraticCurveTo(21,-66,19.5,-58.5);ctx.stroke();
    ctx.fillStyle='#F97316';ctx.beginPath();ctx.arc(-19.5,-57.5,4.4,0,6.3);ctx.fill();ctx.beginPath();ctx.arc(19.5,-57.5,4.4,0,6.3);ctx.fill();
    ctx.fillStyle='#14111D';rr(-26,-59,6,3.6,1.8);rr(20,-59,6,3.6,1.8);
    function torso(){ctx.beginPath();ctx.moveTo(-11,-40);ctx.bezierCurveTo(-14,-52,-19,-62,-17,-70);ctx.quadraticCurveTo(0,-78,17,-70);ctx.bezierCurveTo(19,-62,14,-52,11,-40);ctx.quadraticCurveTo(0,-36,-11,-40);ctx.closePath()}
    torso();var tg=ctx.createLinearGradient(-16,-76,16,-40);tg.addColorStop(0,'#8A4FDB');tg.addColorStop(.5,'#6B2FB3');tg.addColorStop(1,'#43197E');ctx.fillStyle=tg;ctx.fill();
    ctx.save();torso();ctx.clip();
    ctx.strokeStyle='#F97316';ctx.lineWidth=7;ctx.lineCap='butt';ctx.beginPath();ctx.moveTo(-17,-57);ctx.quadraticCurveTo(-6,-51,0,-46);ctx.quadraticCurveTo(6,-51,17,-57);ctx.stroke();
    ctx.strokeStyle='#B9BCC4';ctx.lineWidth=2.6;ctx.beginPath();ctx.moveTo(-17,-57);ctx.quadraticCurveTo(-6,-51,0,-46);ctx.quadraticCurveTo(6,-51,17,-57);ctx.stroke();
    ctx.strokeStyle='#F97316';ctx.lineWidth=5;ctx.beginPath();ctx.moveTo(-13,-40.5);ctx.quadraticCurveTo(0,-36.5,13,-40.5);ctx.stroke();
    ctx.strokeStyle='rgba(0,0,0,.2)';ctx.lineWidth=1.2;ctx.beginPath();ctx.moveTo(0,-75);ctx.quadraticCurveTo(-1.5,-58,0,-40);ctx.stroke();
    ctx.fillStyle='rgba(255,255,255,.1)';ctx.beginPath();ctx.ellipse(-8,-62,4,9,.15,0,6.3);ctx.fill();
    ctx.restore();ctx.lineCap='round';
    ctx.fillStyle='#fff';ctx.textAlign='center';ctx.font='800 7px '+FN;ctx.fillText('CAK ED',3,-66);ctx.font='700 4.2px '+FN;ctx.fillText('INDONESIA',3,-61.3);
    ctx.strokeStyle='#fff';ctx.lineWidth=.8;ctx.beginPath();ctx.arc(-9.5,-64,2.6,0,6.3);ctx.stroke();
    ctx.fillStyle='#C68E5E';rr(-3.5,-80,7,6,2);ctx.fillStyle='#F97316';rr(-8,-79,16,5,2.5);
    ctx.save();ctx.translate(Math.sin(s.t*3.1+1)*(run?.5:0),0);
    var hg=ctx.createRadialGradient(-4,-95,1,0,-90,13);hg.addColorStop(0,'#FFE066');hg.addColorStop(.55,'#F2B705');hg.addColorStop(1,'#B88400');ctx.fillStyle=hg;ctx.beginPath();ctx.arc(0,-90,12,0,6.3);ctx.fill();
    ctx.fillStyle='rgba(255,255,255,.28)';ctx.beginPath();ctx.ellipse(-4,-96,4,2.2,-.4,0,6.3);ctx.fill();
    ctx.fillStyle='#B07800';[-5,0,5].forEach(function(vx){ctx.beginPath();ctx.arc(vx,-98+Math.abs(vx)*.25,1.2,0,6.3);ctx.fill()});
    ctx.strokeStyle='#14111D';ctx.lineWidth=1.8;ctx.beginPath();ctx.moveTo(-11.6,-93);ctx.quadraticCurveTo(0,-90,11.6,-93);ctx.stroke();
    ctx.fillStyle='#14111D';ctx.beginPath();ctx.moveTo(-12,-88);ctx.quadraticCurveTo(0,-82,12,-88);ctx.lineTo(12.5,-85);ctx.quadraticCurveTo(0,-79,-12.5,-85);ctx.closePath();ctx.fill();
    ctx.lineWidth=1.6;ctx.beginPath();ctx.moveTo(-9,-83);ctx.lineTo(-6,-77);ctx.moveTo(9,-83);ctx.lineTo(6,-77);ctx.stroke();
    ctx.restore();ctx.restore();
    ctx.restore();
    if(!cz){var cyb=BASE-52;
      if(s.sh>0){ctx.fillStyle='rgba(120,200,255,.16)';ctx.strokeStyle='rgba(140,210,255,.9)';ctx.lineWidth=2.5;ctx.beginPath();ctx.arc(px,cyb,46+Math.sin(s.t*6)*1.5,0,6.3);ctx.fill();ctx.stroke()}
      if(s.hit>0){ctx.strokeStyle='rgba(255,255,255,'+s.hit+')';ctx.lineWidth=5*s.hit+1;ctx.beginPath();ctx.arc(px,cyb,46+(1-s.hit)*70,0,6.3);ctx.stroke();ctx.fillStyle='rgba(255,255,255,'+s.hit+')';ctx.font='800 16px '+FN;ctx.textAlign='center';ctx.fillText('PERISAI!',px,cyb-60-(1-s.hit)*14)}
      if(magOn()&&running){ctx.strokeStyle='rgba(250,204,21,'+(.35+.25*Math.sin(s.t*9))+')';ctx.lineWidth=3;ctx.setLineDash([6,6]);ctx.beginPath();ctx.arc(px,cyb+8,60+Math.sin(s.t*7)*3,0,6.3);ctx.stroke();ctx.setLineDash([])}}
  }
  function drawBikeOld(){
    var px=W/2+(s.x-W/2)/LW*LWS,ys=BASE+(running?Math.sin(s.t*22)*.7:0),ln=Math.max(-.35,Math.min(.35,s.lean));
    ctx.fillStyle='rgba(0,0,0,.38)';ctx.beginPath();ctx.ellipse(px,BASE+1,26,7,0,0,6.3);ctx.fill();
    ctx.save();ctx.translate(px,ys);ctx.rotate(ln);ctx.scale(1.15,1.15);
    ctx.fillStyle='#0F0C18';rr(-5,-14,10,14,3);
    ctx.fillStyle='#7C3AED';rr(-10,-30,20,20,6);ctx.fillStyle='#A78BFA';rr(-7,-28,6,12,3);
    ctx.fillStyle='#FF4D4D';ctx.fillRect(-3,-18,6,3);
    ctx.fillStyle='#EA580C';rr(-17,-50,7,18,3);rr(10,-50,7,18,3);
    ctx.fillStyle='#F97316';rr(-12,-53,24,25,8);ctx.fillStyle='#FFE8D2';ctx.fillRect(-12,-41,24,3);
    ctx.fillStyle='#6D28D9';ctx.beginPath();ctx.arc(0,-61,10,0,6.3);ctx.fill();
    ctx.fillStyle='#FFE8D2';ctx.fillRect(-2,-71,4,12);
    ctx.restore();
  }
  function draw(){
    var cur=curveAt(),g=ctx.createLinearGradient(0,0,0,HOR);curNow=cur;LT=[];var T=todNow();palAt(T);
    g.addColorStop(0,rgb(PAL.st));g.addColorStop(.55,rgb(PAL.sm));g.addColorStop(1,rgb(PAL.sh));
    ctx.fillStyle=g;ctx.fillRect(0,0,W,HOR+1);
    ctx.save();ctx.beginPath();ctx.rect(0,0,W,HOR);ctx.clip();
    if(NA>.2){ctx.fillStyle='rgba(255,255,255,'+Math.min(.9,(NA-.2)*2.2)+')';for(var si=0;si<34;si++){ctx.fillRect((si*97%320),(si*53%92),1.4,1.4)}}
    if(SUN.up){var su=SUN.u,sxp=SUN.sunX-cur*.6,syp=HOR+10-Math.sin(Math.PI*su)*(HOR-34),sr=su<.12||su>.8?40:30;glow(sxp,syp,sr*6,su<.12||su>.8?'255,150,70':'255,236,180',.32);glow(sxp,syp,sr*2.6,su<.12||su>.8?'255,170,80':'255,240,190',.6);ctx.fillStyle=su<.12||su>.8?'#FFC27A':'#FFF3C4';ctx.beginPath();ctx.arc(sxp,syp,sr*.62,0,6.3);ctx.fill()}
    else{var mu=(T-.62)/.38,mx=W*(.12+.76*mu),my=HOR+10-Math.sin(Math.PI*mu)*(HOR-40);glow(mx,my,50,'200,215,255',.35);ctx.save();ctx.beginPath();ctx.rect(0,0,W,HOR);ctx.arc(mx+6,my-3,12,0,6.3);ctx.clip('evenodd');ctx.fillStyle='#EEF2FF';ctx.beginPath();ctx.arc(mx,my,14,0,6.3);ctx.fill();ctx.restore()}
    drawClouds(T);
    var mp=[[0,26],[50,58],[95,30],[150,70],[200,34],[255,62],[310,28],[360,52]],mp2=[[0,40],[60,24],[130,48],[190,30],[250,52],[320,26],[380,44]];
    ridge(-(s.x-W/2)*.05-cur*.3,mp2,.9,PAL.m2,.7,.2);
    ridge(-(s.x-W/2)*.12-cur*.6,mp,1,PAL.m1,.5,.45);
    ctx.fillStyle=rgb(lerpA(PAL.m2,PAL.g1,.6));ctx.beginPath();var tmx=-(s.x-W/2)*.3-cur*1.5;for(var ti=-4;ti<48;ti++){var tx=ti*7+tmx%7,tr=4+((ti*37+11)%5);ctx.moveTo(tx+tr,HOR+1);ctx.arc(tx,HOR+1-tr*.4,tr,0,6.3)}ctx.fill();
    ctx.restore();
    ctx.fillStyle=rgb(PAL.g2);ctx.fillRect(0,HOR,W,H-HOR);
    var ph0=s.dist*.28;
    for(var y=HOR;y<H;y+=.5){
      var k=(y-HOR)/(BASE-HOR);if(k<=.005)continue;
      var cx=W/2+cur*Math.pow(Math.max(0,1-k),2),hw=1.5*LWS*k,band=(Math.floor(5/k-ph0)&1)===0;
      ctx.fillStyle=band?rgb(PAL.g1):rgb(PAL.g2);ctx.fillRect(0,y,W,1);
      var rw=hw*.09+.5;ctx.fillStyle=band?'#F97316':'#F6F1FF';ctx.fillRect(cx-hw-rw,y,rw,1);ctx.fillRect(cx+hw,y,rw,1);
      ctx.fillStyle=band?rgb(PAL.r1):rgb(PAL.r2);ctx.fillRect(cx-hw,y,hw*2,1);
      if(band){var lw=Math.max(.6,2.4*k);ctx.fillStyle='rgba(255,255,255,.55)';ctx.fillRect(cx-.5*LWS*k-lw/2,y,lw,1);ctx.fillRect(cx+.5*LWS*k-lw/2,y,lw,1)}
    }
    var hz=ctx.createLinearGradient(0,HOR-8,0,HOR+90);hz.addColorStop(0,rgb(PAL.sh,.6));hz.addColorStop(.35,rgb(PAL.sh,.28));hz.addColorStop(1,rgb(PAL.sh,0));
    ctx.fillStyle=hz;ctx.fillRect(0,HOR-8,W,98);
    var items=[];s.obs.forEach(function(o){items.push({o:o,c:0})});s.pick.forEach(function(o){items.push({o:o,c:1})});s.rd.forEach(function(o){items.push({o:o,c:3})});s.sc.forEach(function(o){items.push({o:o,c:2})});
    items.sort(function(a,b){return a.o.y-b.o.y});
    items.forEach(function(it){var o=it.o;if(it.c===2){drawScenery(o,cur);return}if(o.y>H-70+48)return;var k=kOf(o.y),ys=HOR+(BASE-HOR)*k;if(ys>H+30)return;
      var cx=W/2+cur*Math.pow(Math.max(0,1-k),2),x=cx+(o.l-1)*LWS*k;
      ctx.globalAlpha=Math.max(0,Math.min(1,(k-.15)*7));
      if(it.c===3)drawCrack(o);else if(it.c)drawPick(o,x,ys,k);else{drawVehBox(o);addTail(o)}
      ctx.globalAlpha=1});
    var fg=ctx.createLinearGradient(0,HOR,0,HOR+70);fg.addColorStop(0,rgb(PAL.sh,.5));fg.addColorStop(1,rgb(PAL.sh,0));ctx.fillStyle=fg;ctx.fillRect(0,HOR,W,70);
    if(s.gh>0){var gx=W/2+(s.x-W/2)/LW*LWS;glow(gx,BASE-45,70,'251,146,60',.55+.2*Math.sin(s.t*14))}
    ctx.globalAlpha=s.gh>0?(s.gh<1.2?.5+.5*Math.sin(s.t*30):.82):1;drawBike();ctx.globalAlpha=1;
    if(NA>.02){ctx.fillStyle='rgba(8,12,44,'+NA+')';ctx.fillRect(0,0,W,H)}
    if(LI>0||LT.length){ctx.save();ctx.globalCompositeOperation='lighter';
      if(LI>0){var bpx=W/2+(s.x-W/2)/LW*LWS,hg=ctx.createLinearGradient(0,BASE-40,0,HOR+40);hg.addColorStop(0,'rgba(255,240,200,'+(.42*LI)+')');hg.addColorStop(1,'rgba(255,240,200,0)');ctx.fillStyle=hg;ctx.beginPath();ctx.moveTo(bpx-10,BASE-60);ctx.lineTo(bpx+10,BASE-60);ctx.lineTo(bpx+78,HOR+40);ctx.lineTo(bpx-78,HOR+40);ctx.closePath();ctx.fill();glow(bpx,BASE-20,26,'255,50,50',.6*LI)}
      LT.forEach(function(l){glow(l[0],l[1],l[2],l[3],l[5]?l[4]:l[4])});ctx.restore()}
    if(s.lv>=2){var n=6+Math.min(s.lv,14)*2;ctx.strokeStyle='rgba(255,255,255,'+(.07+s.lv*.02)+')';ctx.lineWidth=1.2;
      for(var i=0;i<n;i++){var r0=(i*.137+s.t*(1.2+s.lv*.15))%1,sd=i%2?-1:1,r2=r0*r0,x0=W/2+sd*(110+r2*190),y0=HOR+r2*(H-HOR);
        ctx.beginPath();ctx.moveTo(x0,y0);ctx.lineTo(x0+sd*r0*16,y0+r2*30);ctx.stroke()}}
    var vg=ctx.createRadialGradient(W/2,H*.55,H*.35,W/2,H*.55,H*.8);vg.addColorStop(0,'rgba(10,8,20,0)');vg.addColorStop(1,'rgba(10,8,20,.45)');
    ctx.fillStyle=vg;ctx.fillRect(0,0,W,H);
    drawHud2();ctx.fillStyle='rgba(0,0,0,.5)';ctx.fillRect(40,10,126,24);ctx.fillStyle='#fff';ctx.font='bold 12px sans-serif';ctx.textAlign='left';ctx.fillText('LEVEL '+s.lv+' · '+kmh(s.lv)+' km/j',48,26);
  }
  function drawOld(){
    ctx.fillStyle='#2A2540';ctx.fillRect(0,0,W,H);
    ctx.fillStyle='#3B3558';ctx.fillRect(0,0,6,H);ctx.fillRect(W-6,0,6,H);
    ctx.strokeStyle='rgba(255,255,255,.35)';ctx.lineWidth=3;ctx.setLineDash([22,22]);ctx.lineDashOffset=-s.off;
    for(var i=1;i<LANES;i++){ctx.beginPath();ctx.moveTo(LW*i,0);ctx.lineTo(LW*i,H);ctx.stroke()}
    ctx.setLineDash([]);
    s.pick.forEach(function(p){ctx.fillStyle='#FACC15';ctx.beginPath();ctx.arc(lx(p.l),p.y,9,0,6.3);ctx.fill();ctx.fillStyle='#B45309';ctx.font='bold 11px sans-serif';ctx.textAlign='center';ctx.fillText('$',lx(p.l),p.y+4)});
    s.obs.forEach(function(o){var x=lx(o.l);ctx.fillStyle=o.c;ctx.fillRect(x-17,o.y-28,34,56);ctx.fillStyle='rgba(0,0,0,.35)';ctx.fillRect(x-13,o.y-18,26,14);ctx.fillRect(x-13,o.y+6,26,10)});
    drawMotor(s.x,H-70);
    ctx.fillStyle='rgba(0,0,0,.5)';ctx.fillRect(46,10,112,24);ctx.fillStyle='#fff';ctx.font='bold 12px sans-serif';ctx.textAlign='left';ctx.fillText('LEVEL '+s.lv+' · '+kmh(s.lv)+' km/j',54,26);
  }
  function step(ts){
    if(!running)return;
    var dt=Math.min(.05,(ts-last)/1000||.016);last=ts;
    var tgt=spdOf(s.lv)*(s.sl>0?.8:1)*(s.slm>0?.5:1);s.sl=Math.max(0,s.sl-dt); s.speed+=(tgt-s.speed)*Math.min(1,dt*2.5); s.dist+=s.speed*dt/6; s.off=(s.off+s.speed*dt)%44;
    var nl=1+Math.floor(s.dist/300); if(nl>s.lv){s.lv=nl;levelUp(nl);regen(nl);document.getElementById('lv').textContent=nl;document.getElementById('kmh').textContent=kmh(nl)+' km/j'}
    curSpeed=s.speed;curLv=s.lv;s.tod=(s.tod+dt/Math.max(90,250-s.lv*12))%1;
    s.itemCd-=dt;if(s.itemCd<=0){s.pick.push({l:Math.floor(Math.random()*LANES),y:-40,kind:['shield','slow','ghost'][Math.floor(Math.random()*3)]});s.itemCd=8+Math.random()*6;if(!s.msg)s.msg={t:'ITEM BANTUAN DI DEPAN!',c:'#FDE68A',tt:1.3};sfx.chime()}
    s.spawn-=dt;if(s.spawn<=0){spawn();s.spawn=Math.max(.3,(1.15-s.lv*.06)*140/s.speed)}
    var tx=lx(s.lane);s.lean+=((tx-s.x)*.011-s.lean)*Math.min(1,dt*10);s.x+=(tx-s.x)*Math.min(1,dt*9);s.t+=dt;s.hit=Math.max(0,s.hit-dt);s.mir=Math.max(0,s.mir-dt);s.slm=Math.max(0,s.slm-dt);s.gh=Math.max(0,s.gh-dt);if(s.msg){s.msg.tt-=dt;if(s.msg.tt<=0)s.msg=null}
    var py=H-70;
    s.obs.forEach(function(o){o.y+=s.speed*dt});
    s.obs.forEach(function(o){if(o.kind!=='van'&&o.kind!=='truck')return;var fast=o.kind==='truck';
      if(o.wn>0){o.wn-=dt;if(o.wn<=0)o.tl=o.nx}
      else if(Math.abs(o.lf-o.tl)<.01){o.ct-=dt;if(o.ct<=0&&o.y<250){o.nx=o.tl===1?(Math.random()<.5?0:2):1;o.wn=fast?.35:.7;o.ct=fast?.8+Math.random()*.8:3+Math.random()*2}}
      var df=o.tl-o.lf;if(Math.abs(df)>.001)o.lf+=(df>0?1:-1)*Math.min(Math.abs(df),(fast?2.6:.55)*dt)});
    s.pick.forEach(function(p){p.y+=s.speed*dt});s.rd.forEach(function(p){p.y+=s.speed*dt});
    s.tsp-=dt;if(s.tsp<=0){s.sc.push({t:'tree',y:-120,side:Math.random()<.5?-1:1,off:.9+Math.random()*1.4,sz:.8+Math.random()*.5});s.tsp=(.28+Math.random()*.3)*140/s.speed}
    s.bsp-=dt;if(s.bsp<=0){s.sc.push({t:(function(r){return r<.2?'stadium':r<.4?'kopdes':r<.55?'kadet':r<.7?'ikan':r<.85?'ad0':'ad1'})(Math.random()),y:-140,side:Math.random()<.5?-1:1});s.bsp=(1.5+Math.random()*1.2)*140/s.speed}
    if(s.dist>=s.signAt){s.sc.push({t:'sign',y:-140,side:-1});s.signAt+=520+Math.random()*420}
    if(s.dist>=s.archAt){s.sc.push({t:'arch',y:-140});s.archAt+=700+Math.random()*500}
    s.sc.forEach(function(o){o.y+=s.speed*dt});s.sc=s.sc.filter(function(o){return o.y<H-70+38});
    var dead=false;
    s.obs.forEach(function(o){if(Math.abs(lx(o.lf!==undefined?o.lf:o.l)-s.x)<26&&Math.abs(o.y-py)<42+s.speed*dt*.6){dead=true;o.hitm=true}});
    if(s.gh>0)dead=false;
    s.rd.forEach(function(o){if(!o.hit&&Math.abs(lx(o.l)-s.x)<28&&Math.abs(o.y-py)<30){o.hit=1;if(s.gh<=0){s.mir=3.5;sfx.rough();s.msg={t:'JALAN RUSAK! KEMUDI TERBALIK',c:'#F87171',tt:1.6}}}});s.rd=s.rd.filter(function(o){return o.y<H+30});
    var mgOn=magOn();s.pick=s.pick.filter(function(p){if((mgOn&&Math.abs(lx(p.l)-s.x)<LW*1.05&&Math.abs(p.y-py)<70)||(Math.abs(lx(p.l)-s.x)<20&&Math.abs(p.y-py)<30)){if(p.kind)applyItem(p.kind);else{s.coins++;sfx.coin()}return false}return p.y<H+20});
    s.obs=s.obs.filter(function(o){return o.y<H+80});
    var score=Math.round(s.dist+s.coins*10*(1+[0,.05,.1,.15][G.lv.gold]));
    scEl.textContent=fmt(score);coinEl.textContent=s.coins;
    draw();
    if(dead){if(s.sh>0){s.sh--;s.hit=1;sfx.shield();s.obs=s.obs.filter(function(o){return !o.hitm})}else{startCrash(score);return}}
    raf=requestAnimationFrame(step);
  }
  function beginRun(){reset();document.getElementById('lv').textContent='1';document.getElementById('kmh').textContent='40 km/j';var lb=document.getElementById('lvup');if(lb)lb.classList.add('hid');ov.classList.add('hid');ovD.classList.add('hid');curSpeed=130;curLv=1;startMusic();running=true;last=performance.now();raf=requestAnimationFrame(step)}
  function say(t){var e=document.getElementById('toast');if(!e)return;e.textContent=t;e.classList.remove('hid');clearTimeout(say.t);say.t=setTimeout(function(){e.classList.add('hid')},3200)}
  function start(){
    if(starting)return;starting=true;try{var de=document.documentElement;if(!document.fullscreenElement&&de.requestFullscreen)de.requestFullscreen({navigationUI:'hide'}).catch(function(){})}catch(e){}var sb=document.getElementById('startBtn'),old=sb.textContent;sb.textContent='Menyiapkan...';
    api.startRun().then(function(r){runId=r.run_id;G.lv=Object.assign({shield:0,magnet:0,gold:0,slow:0},r.upgrades||{});G.skin=r.skin||G.skin;startedAt=performance.now();beginRun()})
      .catch(function(e){say(e&&e.message?e.message:'Permainan belum bisa dimulai. Coba lagi.')})
      .then(function(){starting=false;sb.textContent=old});
  }
  function pause(){running=false;cancelAnimationFrame(raf);stopMusic()}
  /* ---- animasi tabrakan: benturan, kilatan, ledakan percikan, asap, getaran layar, motor terpental ---- */
  function startCrash(score){
    running=false;stopMusic();sfx.crash();
    var fd=Math.floor(s.dist),fdur=Math.max(0,Math.round(performance.now()-startedAt));score=Math.round(fd+s.coins*10*(1+[0,.05,.1,.15][G.lv.gold]));
    var px=W/2+(s.x-W/2)/LW*LWS,c={t:0,score:score,fd:fd,fc:s.coins,fl:1+Math.floor(fd/300),fdur:fdur,px:px,p:[]},i;
    for(i=0;i<40;i++)c.p.push({x:px,y:BASE-34,vx:(Math.random()-.5)*300,vy:-Math.random()*280-40,r:2+Math.random()*4,c:['#F97316','#FACC15','#fff','#EF4444'][i%4],life:.6+Math.random()*.7,smoke:0});
    for(i=0;i<10;i++)c.p.push({x:px+(Math.random()-.5)*30,y:BASE-30,vx:(Math.random()-.5)*50,vy:-30-Math.random()*50,r:8+Math.random()*10,c:'rgba(90,86,104,.55)',life:1+Math.random()*.6,smoke:1});
    s.crash=c;last=performance.now();raf=requestAnimationFrame(crashStep);
  }
  function crashStep(ts){
    var dt=Math.min(.05,(ts-last)/1000||.016),c=s.crash;last=ts;if(!c)return;c.t+=dt;
    s.speed*=Math.max(0,1-dt*4);s.off+=s.speed*dt;s.dist+=s.speed*dt/6;
    s.obs.forEach(function(o){o.y+=s.speed*dt});s.pick.forEach(function(o){o.y+=s.speed*dt});s.rd.forEach(function(o){o.y+=s.speed*dt});s.sc.forEach(function(o){o.y+=s.speed*dt});
    c.p.forEach(function(p){p.life-=dt;p.x+=p.vx*dt;p.y+=p.vy*dt;if(!p.smoke)p.vy+=520*dt;else p.r+=14*dt});
    ctx.save();if(c.t<.55){var m=14*(1-c.t/.55);ctx.translate((Math.random()-.5)*m,(Math.random()-.5)*m)}
    draw();drawCrashFx(c);ctx.restore();
    if(c.t>=1.5){finish(c);return}
    raf=requestAnimationFrame(crashStep);
  }
  function drawCrashFx(c){
    var cy=BASE-40;
    if(c.t<.7){ctx.strokeStyle='rgba(249,115,22,'+(1-c.t/.7)+')';ctx.lineWidth=8*(1-c.t/.7)+1;ctx.beginPath();ctx.arc(c.px,cy,c.t*230,0,6.3);ctx.stroke()}
    c.p.forEach(function(p){if(p.life<=0)return;ctx.globalAlpha=Math.min(1,p.life*1.6);ctx.fillStyle=p.c;ctx.beginPath();ctx.arc(p.x,p.y,p.r,0,6.3);ctx.fill()});ctx.globalAlpha=1;
    if(c.t<.25){ctx.fillStyle='rgba(255,255,255,'+(.85*(1-c.t/.25))+')';ctx.fillRect(-10,-10,W+20,H+20)}
    var rg=ctx.createRadialGradient(W/2,H/2,H*.25,W/2,H/2,H*.75);rg.addColorStop(0,'rgba(220,38,38,0)');rg.addColorStop(1,'rgba(220,38,38,'+Math.min(.5,c.t*1.5)+')');ctx.fillStyle=rg;ctx.fillRect(0,0,W,H);
    if(c.t>.12){var sc=1+Math.max(0,.35-c.t)*1.6;ctx.save();ctx.translate(W/2,96);ctx.scale(sc,sc);ctx.rotate(-.06);ctx.textAlign='center';ctx.font='800 34px '+FN;ctx.lineJoin='round';ctx.lineWidth=7;ctx.strokeStyle='#B91C1C';ctx.strokeText('BRAKK!',0,0);ctx.fillStyle='#FFF';ctx.fillText('BRAKK!',0,0);ctx.restore()}
  }
  /* Bingkai penuh: kanvas memenuhi area layar. Bila layar lebih ramping dari kanvas, sisi kiri dan kanan dipotong sedikit (maksimal sekitar 20 persen),
     jalur dan bagian atas bawah tidak pernah dipotong, jadi tingkat kesulitan sama di semua ukuran HP. */
  function fitBox(){
    var wrap=document.getElementById('cwrap'),box=wrap&&wrap.querySelector('.cbox');if(!box||wrap.clientWidth<50)return;
    var aw=wrap.clientWidth,ah=wrap.clientHeight,r=320/420,w=aw,h=ah;
    if(aw/ah>r){w=ah*r;h=ah}else{var minR=r*.8;if(aw/ah<minR)h=aw/minR}
    box.style.width=Math.floor(w)+'px';box.style.height=Math.floor(h)+'px';
  }
  window.addEventListener('resize',fitBox);window.addEventListener('orientationchange',function(){setTimeout(fitBox,200)});
  document.addEventListener('fullscreenchange',function(){setTimeout(fitBox,150)});
  /* ---- ranking bulanan dan hasil (data dari server) ---- */
  var rankMonth='cur';
  function nm(p){return p.me?'<b>Kamu</b>':esc(p.name)}
  function esc(t){return String(t).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
  function renderRankData(d){
    var top=d.top||[],cfgP=(STATE&&STATE.config.prizes)||[30000,20000,10000];
    function pod(i,cls,col){var p=top[i];if(!p)return '<div class="pod'+cls+'"><div class="medal m-'+col+'">'+(i+1)+'</div><span class="nm muted">Kosong</span><span class="sc num">-</span><span class="pr">Rp'+fmt(cfgP[i])+'</span></div>';
      return '<div class="pod'+cls+'"><div class="medal m-'+col+'">'+(i+1)+'</div><span class="nm">'+nm(p)+'</span><span class="sc num">'+fmt(p.score)+'</span><span class="pr">Rp'+fmt(cfgP[i])+'</span></div>'}
    document.getElementById('pod').innerHTML=pod(1,'','silver')+pod(0,' first','gold')+pod(2,'','bronze');
    var h='';top.slice(3).forEach(function(p){h+='<div class="li'+(p.me?' me':'')+'"><span class="rk">'+p.rank+'</span><span class="sp">'+nm(p)+'</span>'+(p.me?'<b class="num">':'<span class="num">')+fmt(p.score)+(p.me?'</b>':'</span>')+'</div>'});
    if(d.me)h+='<div class="li sx11">...</div><div class="li me"><span class="rk">'+d.me.rank+'</span><span class="sp"><b>Kamu</b></span><b class="num">'+fmt(d.me.score)+'</b></div>';
    if(!top.length)h='<div class="small muted sx12">Belum ada skor bulan ini. Jadilah yang pertama!</div>';
    document.getElementById('lbList').innerHTML=h;
    if(d.month===(STATE&&STATE.month)){var lb='';[0,1,2].forEach(function(i){var p=top[i];lb+='<div class="lobrow"><span class="lobmed m-'+['gold','silver','bronze'][i]+'">'+(i+1)+'</span><span class="nm">'+(p?nm(p):'<span class="muted">Belum ada</span>')+'</span><span class="num">'+(p?fmt(p.score):'-')+'</span><span class="pr">Rp'+fmt(cfgP[i])+'</span></div>'});
      document.getElementById('lobList').innerHTML=lb;document.getElementById('lobPlayers').textContent=fmt(d.total_players||0);
      var now=new Date(),nx=Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+1,1,-7,5),ms=nx-now.getTime(),dd=Math.floor(ms/864e5),hh=Math.floor(ms%864e5/36e5);
      document.getElementById('lobLeft').textContent=dd>0?dd+' hari lagi':hh+' jam lagi';
      document.getElementById('lobNote').textContent='Ranking ditutup otomatis tanggal 1 pukul 00.05 WIB. Skor terbaikmu yang dihitung.'}
    document.getElementById('rkPeriod').textContent=d.month_label+(d.closes_at?' · '+d.closes_at:' · Hasil akhir');
    document.getElementById('rkTotal').textContent=fmt(d.total_players||0)+' pemain ikut bulan ini';
  }
  function loadRank(which){
    rankMonth=which;[].forEach.call(document.querySelectorAll('[data-rk]'),function(b){b.setAttribute('aria-pressed',b.dataset.rk===which?'true':'false')});
    var cur=STATE&&STATE.month,m=cur;if(which==='prev'&&cur){var y=+cur.slice(0,4),mo=+cur.slice(5,7);m=mo===1?(y-1)+'-12':y+'-'+String(mo-1).padStart(2,'0')}
    api.ranking(m).then(renderRankData).catch(function(e){say(e&&e.message?e.message:'Ranking belum bisa dimuat.')});
  }
  function finish(c){
    pause();
    var sub={score:c.score,distance:c.fd,coins:c.fc,level:c.fl,duration_ms:Math.min(c.fdur,86400000)};
    var fail=function(e){say(e&&e.message?e.message:'Skor belum terkirim.');reset();draw();ov.classList.remove('hid');document.getElementById('startBtn').textContent='Main lagi'};
    api.finishRun(runId,sub).then(function(r){
      best=r.best_score;bestEl.textContent=fmt(best);G.pts=r.points;
      document.getElementById('rScore').textContent=fmt(r.score);
      document.getElementById('rDist').textContent=fmt(r.distance);
      document.getElementById('rCoin').textContent=r.coins;document.getElementById('rLv').textContent=r.level;
      var rp=document.getElementById('recPill');rp.textContent=r.record?'Rekor baru bulan ini':'Belum melewati rekormu';rp.className='pill '+(r.record?'ok':'neu');
      var R=r.rank||0,rp2=document.getElementById('rPill'),gp=document.getElementById('rGap'),pr=r.previous_rank;
      document.getElementById('rRank').textContent='#'+R+' dari '+r.total_players+' pemain';
      if(pr&&R<pr){rp2.textContent='Naik '+(pr-R);rp2.className='pill ok'}else if(!pr&&R){rp2.textContent='Baru masuk';rp2.className='pill ok'}else{rp2.textContent='Tetap';rp2.className='pill neu'}
      var P=(STATE&&STATE.config.prizes)||[30000,20000,10000];
      if(R&&R<=3)gp.textContent=R===1?'Kamu peringkat 1. Hadiah voucher Rp'+fmt(P[0])+' bila bertahan sampai akhir bulan.':'Kamu masuk 3 besar. Naikkan lagi skormu untuk hadiah lebih besar.';
      else gp.textContent='Tinggal '+fmt(Math.max(1,r.third_score-best+1))+' poin lagi untuk masuk 3 besar.';
      updatePts();reset();draw();document.getElementById('resOv').classList.remove('hid');ovD.classList.add('hid');
    }).catch(fail);
  }
  function move(d){if(s.mir>0)d=-d;s.lane=Math.max(0,Math.min(LANES-1,s.lane+d))}
  document.getElementById('startBtn').addEventListener('click',start);
  document.getElementById('againBtn').addEventListener('click',function(){document.getElementById('resOv').classList.add('hid');start()});
  ['bl','br'].forEach(function(id,i){var b=document.getElementById(id);b.addEventListener('pointerdown',function(e){e.preventDefault();if(running)move(i?1:-1)});b.addEventListener('keydown',function(e){if(e.key==='Enter'||e.key===' '){e.preventDefault();if(running)move(i?1:-1)}})});
  document.getElementById('cwrap').addEventListener('pointerdown',function(e){
    if(!running)return;var r=this.getBoundingClientRect();move(e.clientX<r.left+r.width/2?-1:1)});
  window.addEventListener('keydown',function(e){
    if(!running)return;
    if(e.key==='ArrowLeft'){move(-1);e.preventDefault()}
    if(e.key==='ArrowRight'){move(1);e.preventDefault()}
  });
  document.getElementById('snd').addEventListener('click',function(){
    sfxOn=!sfxOn;this.setAttribute('aria-pressed',sfxOn?'true':'false');this.setAttribute('aria-label',sfxOn?'Suara nyala':'Suara mati')});
  function closePop(){ovD.classList.add('hid');document.getElementById('dbar').classList.remove('hid')}
  document.getElementById('popClose').addEventListener('click',closePop);
  document.getElementById('popKeep').addEventListener('click',closePop);
  draw();

  /* Garasi */
  var UP=[{k:'shield',n:'Perisai Pelindung',d:['Belum aktif','Kebal 1 tabrakan','Kebal 1 tabrakan, perisai pulih di level 5','Perisai pulih di level 5 dan 8']},{k:'magnet',n:'Magnet Koin',d:['Belum aktif','Aktif 4 detik tiap 15 detik','Aktif 6 detik tiap 15 detik','Aktif 8 detik tiap 15 detik']},{k:'gold',n:'Koin Emas',d:['Belum aktif','Skor koin +5%','Skor koin +10%','Skor koin +15%']},{k:'slow',n:'Rem Halus',d:['Belum aktif','Melambat 1 detik saat naik level','Melambat 1,5 detik saat naik level','Melambat 2 detik saat naik level']}];
  var COST=[30,60,100],SKC=50,SKN={yellow:'Kuning',red:'Merah',blue:'Biru',green:'Hijau',white:'Putih'};
  var cart={};
  function cartLines(){var L=[];UP.forEach(function(u){if(cart['u:'+u.k]&&G.lv[u.k]<3)L.push({key:'u:'+u.k,t:u.n+' Lv '+(G.lv[u.k]+1),c:COST[G.lv[u.k]]})});Object.keys(SKN).forEach(function(k){if(cart['s:'+k]&&!G.own[k])L.push({key:'s:'+k,t:'Warna motor '+SKN[k],c:SKC})});return L}
  function sumC(L){return L.reduce(function(a,l){return a+l.c},0)}
  function updatePts(){var a=document.getElementById('gPts'),b=document.getElementById('gTop'),c=document.getElementById('pts');if(a)a.textContent=G.pts+' poin';if(b)b.textContent='Garasi: '+G.pts+' poin';if(c)c.textContent=fmt(G.pts)+' poin'}
  function renderGarage(){
    var h='';UP.forEach(function(u){var l=G.lv[u.k],max=l>=3,c=COST[l],on=!!cart['u:'+u.k];
      h+='<div class="up"><div class="sp"><b>'+u.n+'</b><div class="small muted">'+u.d[l]+'</div>'+(max?'':'<div class="small sx13">Berikutnya: '+u.d[l+1]+'</div>')+'<div class="pips">'+[0,1,2].map(function(i){return '<span class="'+(i<l?'on':'')+'"></span>'}).join('')+'</div></div><button class="btn '+(on?'p':'s')+' sm" data-up="'+u.k+'"'+(max?' disabled':'')+'>'+(max?'Maksimal':(on?'Dipilih':'Pilih '+c))+'</button></div>'});
    document.getElementById('gList').innerHTML=h;
    var s2='';Object.keys(SKN).forEach(function(k){var own=G.own[k];s2+='<button class="sw2'+(G.skin===k?' sel':'')+'" data-skin="'+k+'" aria-label="Motor '+SKN[k]+'"><i class="sk-'+k+'"></i><span>'+SKN[k]+'</span><small>'+(own?(G.skin===k?'Dipakai':'Pakai'):(cart['s:'+k]?'Dipilih':SKC+' poin'))+'</small></button>'});
    document.getElementById('gSkin').innerHTML=s2;
    var L=cartLines(),T=sumC(L);
    document.getElementById('gSum').innerHTML='<div class="row"><div class="sp"><b>Pesanan</b><div class="small muted">'+(L.length?L.map(function(l){return l.t}).join(', '):'Belum ada yang dipilih')+'</div></div><b class="num">'+T+' poin</b></div><button class="btn p" data-pay="1"'+((!L.length||T>G.pts)?' disabled':'')+'>'+(!L.length?'Pilih item dulu':(T>G.pts?'Poin kurang '+(T-G.pts):'Bayar dengan poin'))+'</button>';
    updatePts();
  }
  function openSheet(html){var s=document.getElementById('gSheet');s.innerHTML='<div class="sheet">'+html+'</div>';s.classList.remove('hid')}
  function closeSheet(){document.getElementById('gSheet').classList.add('hid')}
  document.addEventListener('click',function(e){
    var u=e.target.closest('[data-up]'),k=e.target.closest('[data-skin]'),p=e.target.closest('[data-pay]'),c=e.target.closest('[data-confirm]'),x=e.target.closest('[data-cancel]');
    if(u){var key='u:'+u.dataset.up;if(cart[key])delete cart[key];else cart[key]=1;renderGarage()}
    if(k){var sk=k.dataset.skin;if(G.own[sk]){G.skin=sk;api.setSkin(sk).catch(function(){})}else{var kk='s:'+sk;if(cart[kk])delete cart[kk];else cart[kk]=1}renderGarage()}
    if(p){var L=cartLines(),T=sumC(L);if(L.length&&T<=G.pts)openSheet('<h3>Konfirmasi pesanan</h3>'+L.map(function(l){return '<div class="row"><span class="sp">'+l.t+'</span><b class="num">'+l.c+' poin</b></div>'}).join('')+'<div class="row tot"><b class="sp">Total dibayar</b><b class="num">'+T+' poin</b></div><div class="small muted">Saldo '+G.pts+' poin menjadi '+(G.pts-T)+' poin.</div><div class="row"><button class="btn g" data-cancel="1">Batal</button><button class="btn p" data-confirm="1">Bayar '+T+' poin</button></div>')}
    if(x)closeSheet();
    if(c){var L2=cartLines(),T2=sumC(L2);if(L2.length&&T2<=G.pts&&!c.disabled){c.disabled=true;
      api.purchase(L2.map(function(l){var pr=l.key.split(':');return {kind:pr[0]==='u'?'UPGRADE':'SKIN',key:pr[1]}})).then(function(r){applyState(r.state);cart={};sfx.coin();renderGarage();
        openSheet('<h3>Pembayaran berhasil</h3><div class="row"><b class="sp">Poin dibayar</b><b class="num">'+r.total+' poin</b></div><div class="small muted">Sisa saldo '+G.pts+' poin. Upgrade dipakai di permainan berikutnya.</div><div class="row"><button class="btn p" data-cancel="1">Selesai</button></div>')})
        .catch(function(err){c.disabled=false;closeSheet();say(err&&err.message?err.message:'Pembayaran gagal.');loadState()})}}
  });
  updatePts();


  /* ---------- Data dari server ---------- */
  function applyState(st){
    STATE=st;G.pts=st.points;G.lv=Object.assign({shield:0,magnet:0,gold:0,slow:0},st.upgrades||{});G.skin=st.skin||'yellow';G.own={};(st.owned_skins||['yellow']).forEach(function(k){G.own[k]=1});
    best=st.best_score||0;bestEl.textContent=fmt(best);
    var P=st.config.prizes;document.getElementById('pz1').textContent='Rp'+fmt(P[0]);document.getElementById('pz2').textContent='Rp'+fmt(P[1]);document.getElementById('pz3').textContent='Rp'+fmt(P[2]);
    document.getElementById('lbBest').textContent=fmt(st.best_score||0);
    document.getElementById('lbRank').textContent=st.rank?('#'+st.rank+' dari '+st.total_players):'Belum ada skor';
    document.getElementById('lbMonth').textContent=st.month_label;
    document.getElementById('pts').textContent=fmt(st.points)+' poin';document.getElementById('lobCoins').textContent=fmt(st.points);
    document.getElementById('gDesc').textContent='Poin didapat dari order yang selesai: '+st.config.points_per_order+' poin per order, bonus '+st.config.bonus_points+' poin tiap '+st.config.bonus_every+' order dalam sebulan. Pelanggan baru mendapat poin awal satu kali. Upgrade dipakai otomatis di permainan berikutnya.';
    COST=st.config.upgrade_costs.slice();SKC=st.config.skin_cost;updatePts();
  }
  function loadState(){return api.state().then(function(st){applyState(st);if(!document.querySelector('[data-view="garage"]').classList.contains('hid'))renderGarage()}).catch(function(e){say(e&&e.message?e.message:'Data game belum bisa dimuat.')})}
  function loadPrizes(){
    var box=document.getElementById('vList');box.innerHTML='<div class="card muted small">Memuat...</div>';
    api.prizes().then(function(list){
      if(!list.length){box.innerHTML='<div class="card muted small">Belum ada voucher. Masuk 3 besar ranking bulanan untuk memenangkan voucher potongan ongkir.</div>';document.getElementById('claimBtn').classList.add('hid');return}
      var canClaim=false;
      box.innerHTML=list.map(function(p){var st={AVAILABLE:['Siap diklaim','warn'],CLAIMED:['Aktif, dipakai di pesanan berikutnya','ok'],REDEEMED:['Sudah dipakai','neu'],USED:['Sudah dipakai','neu'],EXPIRED:['Hangus','bad'],CANCELLED:['Dibatalkan','bad']}[p.status]||[p.status,'neu'];if(p.status==='AVAILABLE')canClaim=true;
        return '<div class="voucher"><div class="top2"><div class="small sx14">Juara '+p.rank+' · '+esc(p.month_label)+'</div><div class="amt num">Rp'+fmt(p.amount)+'</div></div><div class="mid"><div class="row"><span class="muted small sp">Status</span><span class="pill '+st[1]+'">'+st[0]+'</span></div>'+(p.expires_at&&p.status==='AVAILABLE'?'<div class="row"><span class="muted small sp">Klaim sebelum</span><b>'+new Date(p.expires_at).toLocaleDateString('id-ID',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Jakarta'})+'</b></div>':'')+'<div class="muted small">Potongan ongkir otomatis dipakai di pesanan berikutnya. Ditanggung Cak Ed.</div></div></div>'}).join('');
      document.getElementById('claimBtn').classList.toggle('hid',!canClaim);
    }).catch(function(e){box.innerHTML='';say(e&&e.message?e.message:'Voucher belum bisa dimuat.')});
  }
  document.getElementById('claimBtn').addEventListener('click',function(){var b=this;b.disabled=true;api.claim().then(function(){say('Voucher aktif untuk pesanan berikutnya.');loadPrizes()}).catch(function(e){say(e&&e.message?e.message:'Klaim gagal.')}).then(function(){b.disabled=false})});
  [].forEach.call(document.querySelectorAll('[data-rk]'),function(b){b.addEventListener('click',function(){loadRank(b.dataset.rk)})});
  /* Order yang sedang dicari drivernya: popup saat driver ditemukan, permainan tidak dihentikan. */
  var driverShown=false;
  function watchOrder(){
    if(!api.orderLink)return;
    [].forEach.call(document.querySelectorAll('.lnk-order'),function(a){a.href=api.orderLink;a.classList.remove('hid')});
    var tm=setInterval(function(){
      api.orderStatus().then(function(o){
        if(!o)return;
        var stEl=document.getElementById('st');
        if(o.status==='WAITING_ADMIN'){return}
        clearInterval(tm);
        if(o.status==='CANCELLED'||o.status==='FAILED'){stEl.textContent='Pesanan dibatalkan';stEl.className='pill bad';return}
        if(driverShown)return;driverShown=true;
        document.getElementById('drvName').textContent=(o.driver_name||'Driver')+' menerima pesananmu';
        sfx.chime();stEl.textContent='Driver ditemukan';stEl.className='pill ok';
        if(!document.querySelector('[data-view="play"]').classList.contains('hid')&&document.getElementById('resOv').classList.contains('hid'))ovD.classList.remove('hid');else document.getElementById('dbar').classList.remove('hid');
        var w=document.getElementById('waitNote');if(w){w.textContent='Driver sudah ditemukan. Buka pesananmu untuk melihat statusnya.';w.classList.remove('hid')}
      }).catch(function(){});
    },5000);
  }
  var startView=(location.hash||'').slice(1);
  if(!document.querySelector('[data-view="'+startView+'"]')||startView==='play')startView='wait';
  show(startView);
  draw();
  loadState().then(function(){loadRank('cur')});
  watchOrder();

}
