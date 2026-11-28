import { bytesToBase64, utf8ToBytes } from './sha256';

export interface ReceiverConfig {
  wsUrl: string;
  password: string;
  channelId: string;
  showIdleFrame?: boolean;
  adFreezeEnabled?: boolean;
}

/**
 * Safely serializes JSON for embedding inside an inline HTML <script> block.
 */
function safeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Generates a self-contained HTML page for the OBS Browser Source.
 * Includes prime-derived pure-JS SHA-256 (works without crypto.subtle),
 * an OBS WebSocket v5 signaling client, a receive-only WebRTC peer with
 * jitter-buffer frame pacing, and a zero-stall async createImageBitmap
 * 2-slot freeze buffer that never touches 2D canvas during normal playback.
 */
export function buildReceiverHtml(config: ReceiverConfig): string {
  const embeddedConfig = safeInlineJson({
    wsUrl: config.wsUrl,
    password: config.password,
    channelId: config.channelId,
    showIdleFrame: Boolean(config.showIdleFrame),
    adFreezeEnabled: config.adFreezeEnabled !== false,
  });

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>VideoReactor OBS Receiver</title>
<style>
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:transparent}
#stage{position:relative;width:100%;height:100%;background:transparent}
#v,#freeze{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;display:block}
#v.hidden{opacity:0;pointer-events:none}
#freeze.hidden{display:none}
#idle{position:absolute;inset:0;display:none;align-items:center;justify-content:center;border:3px dashed rgba(255,62,85,0.75);box-sizing:border-box;color:#f8fafc;font:600 24px/1.3 system-ui,sans-serif;background:rgba(15,17,24,0.55)}
#idle.show{display:flex}
</style>
</head>
<body>
<div id="stage">
  <video id="v" class="hidden" autoplay playsinline></video>
  <canvas id="freeze" class="hidden"></canvas>
  <div id="idle">VideoReactor Ready</div>
</div>
<script>
(function(){
"use strict";
var CFG=${embeddedConfig};
if(location.hash&&location.hash.indexOf("cfg=")!==-1){
  try{
    var raw=location.hash.slice(location.hash.indexOf("cfg=")+4);
    var parsed=JSON.parse(decodeURIComponent(raw));
    if(parsed&&typeof parsed==="object"){
      CFG.wsUrl=parsed.wsUrl||CFG.wsUrl;
      CFG.password=typeof parsed.password==="string"?parsed.password:CFG.password;
      CFG.channelId=parsed.channelId||CFG.channelId;
      if(typeof parsed.showIdleFrame==="boolean")CFG.showIdleFrame=parsed.showIdleFrame;
      if(typeof parsed.adFreezeEnabled==="boolean")CFG.adFreezeEnabled=parsed.adFreezeEnabled;
    }
  }catch(_){}
}

// Derive SHA-256 initial hashes & round constants from primes at runtime.
var HINIT=[],KROUND=[];
(function(){
  var primes=[],n=2;
  while(primes.length<64){
    var ok=true;
    for(var d=2;d*d<=n;d++){if(n%d===0){ok=false;break;}}
    if(ok)primes.push(n);
    n++;
  }
  for(var i=0;i<8;i++)HINIT.push(((Math.sqrt(primes[i])%1)*4294967296)>>>0);
  for(var j=0;j<64;j++)KROUND.push(((Math.cbrt(primes[j])%1)*4294967296)>>>0);
})();

function b64(bytes){
  var chars="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/",out="";
  for(var i=0;i<bytes.length;i+=3){
    var a=bytes[i],b=i+1<bytes.length?bytes[i+1]:0,c=i+2<bytes.length?bytes[i+2]:0;
    var t=(a<<16)|(b<<8)|c;
    out+=chars[(t>>>18)&63]+chars[(t>>>12)&63]+(i+1<bytes.length?chars[(t>>>6)&63]:"=")+(i+2<bytes.length?chars[t&63]:"=");
  }
  return out;
}

function sha256B64(str){
  var data=new TextEncoder().encode(str);
  var bitHi=Math.floor((data.length*8)/4294967296),bitLo=(data.length*8)>>>0;
  var padLen=(((data.length+9+63)>>6)<<6);
  var buf=new Uint8Array(padLen);
  buf.set(data);buf[data.length]=0x80;
  var dv=new DataView(buf.buffer);
  dv.setUint32(padLen-8,bitHi,false);dv.setUint32(padLen-4,bitLo,false);
  var h=HINIT.slice(),w=new Uint32Array(64);
  for(var off=0;off<padLen;off+=64){
    for(var i=0;i<16;i++)w[i]=dv.getUint32(off+i*4,false);
    for(var i=16;i<64;i++){
      var x=w[i-15],y=w[i-2];
      var s0=((x>>>7)|(x<<25))^((x>>>18)|(x<<14))^(x>>>3);
      var s1=((y>>>17)|(y<<15))^((y>>>19)|(y<<13))^(y>>>10);
      w[i]=(w[i-16]+s0+w[i-7]+s1)>>>0;
    }
    var a=h[0],b=h[1],c=h[2],d=h[3],e=h[4],f=h[5],g=h[6],k=h[7];
    for(var i=0;i<64;i++){
      var S1=((e>>>6)|(e<<26))^((e>>>11)|(e<<21))^((e>>>25)|(e<<7));
      var ch=(e&f)^(~e&g);
      var t1=(k+S1+ch+KROUND[i]+w[i])>>>0;
      var S0=((a>>>2)|(a<<30))^((a>>>13)|(a<<19))^((a>>>22)|(a<<10));
      var mj=(a&b)^(a&c)^(b&c);
      var t2=(S0+mj)>>>0;
      k=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;
    }
    h[0]=(h[0]+a)>>>0;h[1]=(h[1]+b)>>>0;h[2]=(h[2]+c)>>>0;h[3]=(h[3]+d)>>>0;
    h[4]=(h[4]+e)>>>0;h[5]=(h[5]+f)>>>0;h[6]=(h[6]+g)>>>0;h[7]=(h[7]+k)>>>0;
  }
  var res=new Uint8Array(32),rv=new DataView(res.buffer);
  for(var i=0;i<8;i++)rv.setUint32(i*4,h[i],false);
  return b64(res);
}

var videoEl=document.getElementById("v");
var freezeEl=document.getElementById("freeze");
var freezeCtx=null;
var idleEl=document.getElementById("idle");

// Async GPU-resident 2-slot ImageBitmap buffer (never calls 2D drawImage during normal playback).
var bmpA=null,bmpB=null,writeSlot=0,capturingBmp=false;
var adFreezeEnabled=CFG.adFreezeEnabled!==false;
var adGateActive=false,adGateMode="freeze",hasLiveVideo=false;

function clearCleanSlots(){
  if(bmpA){try{bmpA.close();}catch(_){} bmpA=null;}
  if(bmpB){try{bmpB.close();}catch(_){} bmpB=null;}
  writeSlot=0;
}

function updateVisibility(){
  if(adGateActive){
    videoEl.muted=true;
    videoEl.classList.add("hidden");
    idleEl.classList.remove("show");
    if(adGateMode==="freeze"&&(bmpA||bmpB)){
      freezeEl.classList.remove("hidden");
    }else{
      freezeEl.classList.add("hidden");
    }
    return;
  }
  videoEl.muted=false;
  freezeEl.classList.add("hidden");
  if(hasLiveVideo){
    videoEl.classList.remove("hidden");
    idleEl.classList.remove("show");
  }else{
    videoEl.classList.add("hidden");
    if(CFG.showIdleFrame)idleEl.classList.add("show");
    else idleEl.classList.remove("show");
  }
}

function captureCleanSlot(){
  if(!adFreezeEnabled||adGateActive||!hasLiveVideo||capturingBmp||videoEl.readyState<2)return;
  if(!videoEl.videoWidth||!videoEl.videoHeight||typeof createImageBitmap!=="function")return;
  capturingBmp=true;
  createImageBitmap(videoEl).then(function(bmp){
    capturingBmp=false;
    if(adGateActive||!hasLiveVideo){try{bmp.close();}catch(_){} return;}
    if(writeSlot===0){
      if(bmpA){try{bmpA.close();}catch(_){}}
      bmpA=bmp;
      writeSlot=1;
    }else{
      if(bmpB){try{bmpB.close();}catch(_){}}
      bmpB=bmp;
      writeSlot=0;
    }
  }).catch(function(){capturingBmp=false;});
}

setInterval(captureCleanSlot,1500);

function applyAdGate(active,mode){
  adGateActive=Boolean(active);
  adGateMode=mode==="hide"?"hide":"freeze";
  if(adGateActive&&adGateMode==="freeze"){
    // Use the older ImageBitmap slot so ad frame 1 cannot leak into freeze.
    var older=(bmpA&&bmpB)?(writeSlot===0?bmpA:bmpB):(bmpA||bmpB);
    if(older&&older.width>0&&older.height>0){
      if(!freezeCtx)freezeCtx=freezeEl.getContext("2d");
      if(freezeCtx){
        freezeEl.width=older.width;
        freezeEl.height=older.height;
        freezeCtx.clearRect(0,0,freezeEl.width,freezeEl.height);
        freezeCtx.drawImage(older,0,0);
      }
    }
  }
  updateVisibility();
}

var ws=null,pc=null,reqSeq=1,pendingCandidates=[];

function sendSignal(payload){
  if(!ws||ws.readyState!==1)return;
  ws.send(JSON.stringify({
    op:6,
    d:{
      requestType:"BroadcastCustomEvent",
      requestId:"vr-rx-"+(reqSeq++),
      requestData:{
        eventData:Object.assign({ns:"videoreactor",channelId:CFG.channelId,from:"receiver"},payload)
      }
    }
  }));
}

function resetPeer(){
  pendingCandidates=[];
  if(pc){try{pc.close();}catch(_){} pc=null;}
  hasLiveVideo=false;
  clearCleanSlots();
  videoEl.srcObject=null;
  updateVisibility();
}

function ensurePeer(){
  if(pc)return pc;
  pc=new RTCPeerConnection({iceServers:[]});
  pc.onicecandidate=function(ev){
    if(ev.candidate){sendSignal({type:"ice",candidate:ev.candidate.toJSON()});}
  };
  pc.ontrack=function(ev){
    if(ev.receiver&&ev.track&&ev.track.kind==="video"){
      try{
        if("jitterBufferTarget" in ev.receiver)ev.receiver.jitterBufferTarget=40;
        if("playoutDelayHint" in ev.receiver)ev.receiver.playoutDelayHint=0.04;
      }catch(_){}
    }
    var stream=ev.streams&&ev.streams[0]?ev.streams[0]:new MediaStream([ev.track]);
    if(videoEl.srcObject!==stream){videoEl.srcObject=stream;}
    videoEl.play().catch(function(){});
    hasLiveVideo=true;
    updateVisibility();
  };
  pc.ondatachannel=function(ev){
    var ch=ev.channel;
    ch.onmessage=function(m){
      try{
        var msg=JSON.parse(String(m.data));
        if(msg&&msg.type==="ad-gate")applyAdGate(msg.active,msg.mode);
        else if(msg&&msg.type==="reset-buffer")clearCleanSlots();
        else if(msg&&msg.type==="config"&&typeof msg.adFreezeEnabled==="boolean"){
          adFreezeEnabled=msg.adFreezeEnabled;
          if(!adFreezeEnabled)clearCleanSlots();
        }
      }catch(_){}
    };
  };
  pc.onconnectionstatechange=function(){
    if(!pc)return;
    if(pc.connectionState==="failed"||pc.connectionState==="closed"){resetPeer();}
  };
  return pc;
}

async function handleSignal(data){
  if(!data||data.ns!=="videoreactor"||data.channelId!==CFG.channelId||data.from==="receiver")return;
  if(data.type==="ping"){
    sendSignal({type:"ready"});
    return;
  }
  if(data.type==="stop"){
    applyAdGate(false,"freeze");
    resetPeer();
    return;
  }
  if(data.type==="config"&&typeof data.adFreezeEnabled==="boolean"){
    adFreezeEnabled=data.adFreezeEnabled;
    if(!adFreezeEnabled)clearCleanSlots();
    return;
  }
  if(data.type==="ad-gate"){
    applyAdGate(data.active,data.mode);
    return;
  }
  if(data.type==="offer"&&data.sdp){
    resetPeer();
    var peer=ensurePeer();
    await peer.setRemoteDescription({type:"offer",sdp:data.sdp});
    for(var i=0;i<pendingCandidates.length;i++){
      try{await peer.addIceCandidate(pendingCandidates[i]);}catch(_){}
    }
    pendingCandidates=[];
    var answer=await peer.createAnswer();
    await peer.setLocalDescription(answer);
    sendSignal({type:"answer",sdp:answer.sdp});
    return;
  }
  if(data.type==="ice"&&data.candidate){
    var target=ensurePeer();
    if(target.remoteDescription){
      try{await target.addIceCandidate(data.candidate);}catch(_){}
    }else{
      pendingCandidates.push(data.candidate);
    }
  }
}

function connectWs(){
  if(ws){try{ws.close();}catch(_){} ws=null;}
  try{ws=new WebSocket(CFG.wsUrl);}catch(_){setTimeout(connectWs,1500);return;}
  ws.onmessage=function(ev){
    var msg;try{msg=JSON.parse(String(ev.data));}catch(_){return;}
    if(msg.op===0&&msg.d){
      var id={rpcVersion:1,eventSubscriptions:1};
      if(msg.d.authentication&&msg.d.authentication.salt&&msg.d.authentication.challenge){
        var sec=sha256B64((CFG.password||"")+msg.d.authentication.salt);
        id.authentication=sha256B64(sec+msg.d.authentication.challenge);
      }
      ws.send(JSON.stringify({op:1,d:id}));
    }else if(msg.op===2){
      sendSignal({type:"ready"});
    }else if(msg.op===5&&msg.d&&msg.d.eventType==="CustomEvent"){
      handleSignal(msg.d.eventData).catch(function(){});
    }
  };
  ws.onclose=function(){setTimeout(connectWs,1500);};
  ws.onerror=function(){try{ws.close();}catch(_){}};
}

updateVisibility();
connectWs();
})();
</script>
</body>
</html>`;
}

export function buildReceiverDataUrl(config: ReceiverConfig): string {
  const html = buildReceiverHtml(config);
  const b64 = bytesToBase64(utf8ToBytes(html));
  return `data:text/html;charset=utf-8;base64,${b64}`;
}

export function buildReceiverHashConfig(config: ReceiverConfig): string {
  return `#cfg=${encodeURIComponent(
    JSON.stringify({
      wsUrl: config.wsUrl,
      password: config.password,
      channelId: config.channelId,
      showIdleFrame: Boolean(config.showIdleFrame),
      adFreezeEnabled: config.adFreezeEnabled !== false,
    })
  )}`;
}
