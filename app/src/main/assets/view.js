let parts=[],yaw=0,pitch=0,zoom=1,nextColor=0;
const COLORS=[[.85,.66,.55],[.55,.7,.9],[.6,.82,.6],[.9,.75,.4],[.75,.6,.88],[.9,.55,.55]];
const cv=document.getElementById("gl"),gl=cv.getContext("webgl");
const prog=gl.createProgram();
[[gl.VERTEX_SHADER,`attribute vec3 p,n;attribute vec2 t;varying vec2 T;uniform mat3 r;uniform vec3 c;uniform vec2 k,o;varying vec3 N;
void main(){T=t;vec3 q=r*(p-c);N=r*n;gl_Position=vec4(q.x*k.x+o.x,q.y*k.y+o.y,-q.z*0.001,1.0);}`],
 [gl.FRAGMENT_SHADER,`precision mediump float;uniform vec3 col;uniform sampler2D tx;uniform float use,amb,power,warm;uniform vec3 L;varying vec3 N;varying vec2 T;
void main(){vec3 m=normalize(N);if(m.z<0.0)m=-m;vec3 l=vec3(amb)+power*max(dot(m,L),0.0)*vec3(1.0+warm,1.0,1.0-warm);vec3 b=use>0.5?texture2D(tx,T).rgb:col;gl_FragColor=vec4(b*l,1.0);}`]
].forEach(([t,src])=>{const s=gl.createShader(t);gl.shaderSource(s,src);gl.compileShader(s);gl.attachShader(prog,s);});
gl.linkProgram(prog);gl.useProgram(prog);gl.enable(gl.DEPTH_TEST);
const U=x=>gl.getUniformLocation(prog,x);

function fill(o){ // unindexed, smooth normals
  const mesh=o,nr=mesh.v.map(()=>[0,0,0]),t=mesh.tri;
  for(let i=0;i<t.length;i+=3){
    const[a,b,c]=[0,1,2].map(j=>mesh.v[t[i+j]]);
    const e=b.map((x,j)=>x-a[j]),g=c.map((x,j)=>x-a[j]);
    const n=[e[1]*g[2]-e[2]*g[1],e[2]*g[0]-e[0]*g[2],e[0]*g[1]-e[1]*g[0]];
    for(let j=0;j<3;j++)for(let k=0;k<3;k++)nr[t[i+j]][k]+=n[k];
  }
  const data=new Float32Array(t.flatMap(i=>[...mesh.v[i],...nr[i],...(mesh.uvs?mesh.uvs[i]:[0,0])]));
  gl.bindBuffer(gl.ARRAY_BUFFER,o.vb);
  gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);
}
function upload(mesh){
  const o={vb:gl.createBuffer(),count:mesh.tri.length,v:mesh.v,base:mesh.v,raw:mesh.raw,bones:mesh.bones,tri:mesh.tri,uvs:mesh.uv,uv:!!mesh.uv,path:mesh.path||"",file:(mesh.path||"").split(/[\\\/]/).pop()};
  fill(o);return o;
}

async function addFiles(input){
  const errors=[];
  for(const file of [...input.files]){
    try{
      const meshes=parseNIF(await file.arrayBuffer()).map(upload);
      if(!meshes.length)throw Error("ไม่พบ mesh (ถ้าเป็น skeleton ให้กดปุ่ม ใส่ Skeleton)");
      parts.push({name:file.name,meshes,on:true,...saved(file.name),col:COLORS[nextColor++%COLORS.length]});
    }catch(e){errors.push(file.name+": "+e.message);}
  }
  input.value="";applyCache();align();pose();fit();refresh();
  await autoTex();
  if(errors.length)document.getElementById("info").textContent=errors.join(" | ");
}

let sel=null,mode=0,pan=[0,0],view={c:[0,0,0],size:1};
const texCache={};
function applyCache(){for(const pt of parts)for(const m of pt.meshes){const t=texCache[m.file.toLowerCase()];if(t){m.tex=t;m.fromAuto=false;}}}
const el=x=>document.getElementById(x);
function saved(name){
  try{const d=JSON.parse(localStorage.getItem("pos2:"+name));if(d)return d;}catch(e){}
  return{off:[0,0,0],lock:false};
}
function save(pt){try{localStorage.setItem("pos2:"+pt.name,JSON.stringify({off:pt.off,lock:pt.lock}));}catch(e){}}

const posOf=pt=>pt.off.map((x,k)=>x+pt.auto[k]);
const zSize=pt=>{let a=1e9,b=-1e9;for(const m of pt.meshes)for(const v of m.v){a=Math.min(a,v[2]);b=Math.max(b,v[2]);}return b-a;};
function align(){
  for(const pt of parts){pt.auto=[0,0,0];pt.seam=pt.seam||seamPoints(pt.meshes.map(m=>({v:m.base,tri:m.tri})));}
  const body=parts.reduce((a,b)=>!a||zSize(b)>zSize(a)?b:a,null);
  if(body&&zSize(body)>60)body.auto=seamOffset(body.seam,parts.filter(p=>p!==body).flatMap(p=>p.seam));
}

function fit(){
  const lo=[1e9,1e9,1e9],hi=[-1e9,-1e9,-1e9];
  for(const pt of parts)for(const m of pt.meshes)for(const v of m.v)
    for(let k=0;k<3;k++){const x=v[k]+posOf(pt)[k];lo[k]=Math.min(lo[k],x);hi[k]=Math.max(hi[k],x);}
  if(lo[0]<=hi[0])view={c:lo.map((x,k)=>(x+hi[k])/2),size:Math.max(...hi.map((x,k)=>x-lo[k]))||1};
}

function button(label,fn){
  const b=document.createElement("button");b.textContent=label;
  b.onclick=()=>{fn();refresh();};return b;
}
const MODE_NAMES=["โหมด: หมุน","โหมด: ย้ายชิ้น","โหมด: ย้ายทั้งตัว","โหมด: จัดท่า (Poser)"];
const moveBtn=button(MODE_NAMES[0],()=>{
  const maxMode=skel?4:3;
  mode=(mode+1)%maxMode;
});
document.querySelector(".toolbar").append(moveBtn,
  button("หน้า",()=>{yaw=0;pitch=0;}),button("ข้าง",()=>{yaw=Math.PI/2;pitch=0;}),
  button("จัดกลาง",()=>{fit();zoom=1;pan=[0,0];}),
  button("เลือก DDS หลายไฟล์",()=>{texTarget=null;texInput.click();}));
document.querySelector(".toolbar").style.flexWrap="wrap";

const texInput=document.createElement("input");
texInput.type="file";texInput.hidden=true;document.body.append(texInput);
let texTarget=null;
texInput.multiple=true;texInput.accept=".dds,.png,.jpg";
document.querySelector(".toolbar").append(
  button("ตั้งโฟลเดอร์ Mesh",()=>Android.setFolder("mesh")),
  button("ตั้งโฟลเดอร์ Texture",()=>Android.setFolder("texture")));
texInput.onchange=async()=>{
  const files=[...texInput.files],errors=[];
  for(const file of files){
    try{
      const tex=await loadTexture(file),key=file.name.toLowerCase();
      texCache[key]=tex;
      const known=parts.some(pt=>pt.meshes.some(m=>m.file.toLowerCase()===key));
      if(!known&&files.length===1&&texTarget)for(const m of texTarget){m.tex=tex;m.fromAuto=false;}
    }catch(e){errors.push(file.name+": "+e.message);}
  }
  applyCache();texInput.value="";refresh();
  if(errors.length)el("info").textContent=errors.join(" | ");
};

async function loadTexture(file){
  let img,w,h;
  if(/\.dds$/i.test(file.name))({img,w,h}=decodeDDS(await file.arrayBuffer()));
  else img=await createImageBitmap(file);
  const tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);
  if(w)gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,img);
  else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,img);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  for(const k of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,k,gl.CLAMP_TO_EDGE);
  return tex;
}

function decodeDDS(buf){
  const d=new DataView(buf),h=d.getUint32(12,true),w=d.getUint32(16,true);
  const cc=String.fromCharCode(...new Uint8Array(buf,84,4));
  if(!["DXT1","DXT3","DXT5"].includes(cc))throw Error("รองรับ DDS แบบ DXT1/3/5 เท่านั้น");
  const img=new Uint8Array(w*h*4).fill(255);
  const rgb=c=>[(c>>11)*255/31,((c>>5)&63)*255/63,(c&31)*255/31];
  let p=128;
  for(let y=0;y<h;y+=4)for(let x=0;x<w;x+=4){
    if(cc!=="DXT1")p+=8;
    const a=d.getUint16(p,true),b=d.getUint16(p+2,true),bits=d.getUint32(p+4,true);p+=8;
    const A=rgb(a),B=rgb(b),four=cc!=="DXT1"||a>b;
    const pal=[A,B,A.map((v,i)=>four?(2*v+B[i])/3:(v+B[i])/2),four?A.map((v,i)=>(v+2*B[i])/3):[0,0,0]];
    for(let i=0;i<16;i++){
      const px=x+i%4,py=y+(i>>2);
      if(px<w&&py<h)img.set(pal[(bits>>>(i*2))&3],(py*w+px)*4);
    }
  }
  return{img,w,h};
}

function refresh(){
  listBones();
  moveBtn.textContent=MODE_NAMES[mode]||MODE_NAMES[0];
  if(!parts.includes(sel))sel=parts[0]||null;
  const list=el("list");list.textContent="";
  parts.forEach((pt,i)=>{
    const row=document.createElement("div"),name=document.createElement("span");
    row.className="part";name.textContent=(pt===sel?"▶ ":"")+pt.name;
    name.style.color=`rgb(${pt.col.map(x=>x*255)})`;
    name.onclick=()=>{sel=pt;refresh();};
    const tick=document.createElement("input");tick.type="checkbox";tick.checked=!!pt.pick;
    tick.onchange=()=>pt.pick=tick.checked;
    row.append(tick,name,
      button(pt.lock?"🔒":"🔓",()=>{pt.lock=!pt.lock;save(pt);}),
      button("คืน",()=>{if(!pt.lock){pt.off=[0,0,0];save(pt);}}),
      button(pt.on?"ซ่อน":"แสดง",()=>pt.on=!pt.on),
      button("✕",()=>{parts.splice(i,1);align();pose();}));
    list.append(row);
    for(const file of new Set(pt.meshes.map(m=>m.file))){
      const sub=document.createElement("div"),label=document.createElement("span");
      const group=pt.meshes.filter(m=>m.file===file);
      sub.className="part";
      label.textContent=(group[0].tex?"✓ ":"○ ")+(file||"ไม่ระบุ texture");
      sub.append(label,button("DDS",()=>{texTarget=group;texInput.click();}));
      list.append(sub);
    }
  });
  el("info").textContent=parts.length?`${parts.length} parts loaded`:"No file loaded";
  draw();
}

// Project a 3D world point P into screen CSS pixels {x, y, z} inside #viewer
function projectPoint(P){
  const a=Math.cos(yaw),b=Math.sin(yaw),e=Math.cos(pitch),g=Math.sin(pitch);
  const d=[P[0]-view.c[0],P[1]-view.c[1],P[2]-view.c[2]];
  const qx=-a*d[0]+b*d[1];
  const qy=g*b*d[0]+g*a*d[1]+e*d[2];
  const qz=e*b*d[0]+e*a*d[1]-g*d[2];
  const w=cv.clientWidth||1,h=cv.clientHeight||1;
  const sc=1.8*zoom/view.size,asp=w/h;
  const kx=sc/Math.max(asp,1),ky=sc*Math.min(asp,1);
  const ndcX=qx*kx+pan[0],ndcY=qy*ky+pan[1];
  return{x:(ndcX*0.5+0.5)*w,y:(0.5-ndcY*0.5)*h,z:qz};
}

function draw(){
  const h=light.h*Math.PI/180,v=light.v*Math.PI/180;
  gl.uniform3f(U("L"),Math.sin(h)*Math.cos(v),Math.sin(v),Math.cos(h)*Math.cos(v));
  for(const k of ["amb","power","warm"])gl.uniform1f(U(k),light[k]/100);
  dot.style.left=50+pan[0]*50+"%";dot.style.top=50-pan[1]*50+"%";
  cv.width=cv.clientWidth*devicePixelRatio;cv.height=cv.clientHeight*devicePixelRatio;
  gl.viewport(0,0,cv.width,cv.height);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  const{c,size}=view;
  gl.uniform2f(U("o"),...pan);
  const a=Math.cos(yaw),b=Math.sin(yaw),e=Math.cos(pitch),g=Math.sin(pitch);
  gl.uniformMatrix3fv(U("r"),false,[-a,g*b,e*b, b,g*a,e*a, 0,e,-g]);
  const sc=1.8*zoom/size,asp=cv.width/cv.height;
  gl.uniform2f(U("k"),sc/Math.max(asp,1),sc*Math.min(asp,1));
  for(const pt of parts)if(pt.on){
    gl.uniform3f(U("c"),...c.map((x,k)=>x-posOf(pt)[k]));gl.uniform3fv(U("col"),pt.col);
    for(const m of pt.meshes){
      gl.uniform1f(U("use"),m.tex&&m.uv?1:0);if(m.tex)gl.bindTexture(gl.TEXTURE_2D,m.tex);
      gl.bindBuffer(gl.ARRAY_BUFFER,m.vb);
      ["p","n","t"].forEach((name,i)=>{const l=gl.getAttribLocation(prog,name);
        gl.enableVertexAttribArray(l);gl.vertexAttribPointer(l,i<2?3:2,gl.FLOAT,false,32,i*12);});
      gl.drawArrays(gl.TRIANGLES,0,m.count);
    }
  }
  renderJointPins();
}

// --- Direct Touch Poser & Hit-Testing ---
let selBone="",poseAxis="xy",showAllBones=false,showPins=true,poseUndo=[];
let posedJ={},boneOff={},pinMap=new Map(),dragTarget=null,downPos=[0,0],startRot=[0,0,0];

const BONE_LABELS={
  "NPC Head [Head]":"ศีรษะ (Head)",
  "NPC Neck [Neck]":"คอ (Neck)",
  "NPC Spine2 [Spn2]":"อกบน (Spine2)",
  "NPC Spine1 [Spn1]":"กลางลำตัว (Spine1)",
  "NPC Spine [Spn0]":"เอว (Spine)",
  "NPC Pelvis [Pelv]":"สะโพก (Pelvis)",
  "NPC COM [COM ]":"จุดศูนย์ถ่วง (COM)",
  "NPC L Clavicle [LClv]":"ไหปลาร้าซ้าย (L Clavicle)",
  "NPC R Clavicle [RClv]":"ไหปลาร้าขวา (R Clavicle)",
  "NPC L UpperArm [LUar]":"ต้นแขนซ้าย (L UpperArm)",
  "NPC R UpperArm [RUar]":"ต้นแขนขวา (R UpperArm)",
  "NPC L Forearm [LLar]":"ปลายแขนซ้าย (L Forearm)",
  "NPC R Forearm [RLar]":"ปลายแขนขวา (R Forearm)",
  "NPC L Hand [LHnd]":"มือซ้าย (L Hand)",
  "NPC R Hand [RHnd]":"มือขวา (R Hand)",
  "NPC L Thigh [LThg]":"ต้นขาซ้าย (L Thigh)",
  "NPC R Thigh [RThg]":"ต้นขาขวา (R Thigh)",
  "NPC L Calf [LClf]":"น่องซ้าย (L Calf)",
  "NPC R Calf [RClf]":"น่องขวา (R Calf)",
  "NPC L Foot [Lft ]":"เท้าซ้าย (L Foot)",
  "NPC R Foot [Rft ]":"เท้าขวา (R Foot)",
  "NPC L Toe0 [LToe]":"ปลายเท้าซ้าย (L Toe)",
  "NPC R Toe0 [RToe]":"ปลายเท้าขวา (R Toe)"
};
const prettyBone=n=>BONE_LABELS[n]||n.replace(/^NPC\s+/,"");
const isMajorBone=n=>{
  if(n in BONE_LABELS)return true;
  if(/Twist|Finger|Weapon|Shield|Quiver|Magic|Skirt|Breast|Butt|Belly|Root/i.test(n))return false;
  return /Head|Neck|Spine|Pelvis|Clavicle|UpperArm|Forearm|Hand|Thigh|Calf|Foot|Toe/i.test(n);
};

// Hit-test either a visible joint pin OR the closest mesh vertex's dominant bone
function pickBoneAt(clientX,clientY){
  if(!skel)return null;
  const rect=cv.getBoundingClientRect();
  const tx=clientX-rect.left,ty=clientY-rect.top;

  // 1. Check joint pins first (within 28px)
  let bestPin=null,bestPinDist=28;
  for(const [name,pos] of Object.entries(posedJ)){
    if(!skel[name])continue;
    if(!showAllBones&&!isMajorBone(name)&&name!==selBone)continue;
    const off=boneOff[name]||[0,0,0];
    const p=projectPoint(pos.map((x,k)=>x+off[k]));
    const dist=Math.hypot(p.x-tx,p.y-ty);
    if(dist<bestPinDist){bestPinDist=dist;bestPin=name;}
  }
  if(bestPin)return bestPin;

  // 2. Fallback: find closest skinned mesh vertex under finger & get its main bone
  let bestBone=null,bestScore=Infinity;
  for(const pt of parts){
    if(!pt.on)continue;
    const off=posOf(pt);
    for(const m of pt.meshes){
      if(!m.bones||!m.bones.length)continue;
      // Map each vertex index to its highest-weight bone
      const domBone=new Array(m.v.length).fill(null);
      const domW=new Float32Array(m.v.length);
      for(const b of m.bones){
        if(!skel[b.name])continue;
        b.idx.forEach((vi,j)=>{
          if(b.w[j]>domW[vi]){domW[vi]=b.w[j];domBone[vi]=b.name;}
        });
      }
      const step=m.v.length>4000?2:1;
      for(let i=0;i<m.v.length;i+=step){
        if(!domBone[i])continue;
        const p=projectPoint([m.v[i][0]+off[0],m.v[i][1]+off[1],m.v[i][2]+off[2]]);
        const d2=(p.x-tx)**2+(p.y-ty)**2;
        if(d2<1100){ // ~33px tap radius
          // Favor closer-to-camera vertices when tapping overlapping parts
          const score=d2-p.z*0.35;
          if(score<bestScore){bestScore=score;bestBone=domBone[i];}
        }
      }
    }
  }
  return bestBone;
}

function selectBone(name){
  if(!name||!skel||!skel[name])return;
  selBone=name;
  if([...boneSel.options].some(o=>o.value===name))boneSel.value=name;
  showRot();
  syncPoserUI();
  draw();
}

const touch=new Map();
cv.onpointerdown=e=>{
  drag=[0,0,0];
  for(const pt of parts)pt.start=pt.off;
  cv.setPointerCapture(e.pointerId);
  touch.set(e.pointerId,e);
  downPos=[e.clientX,e.clientY];

  if(touch.size===1&&mode===3&&skel){
    const hit=pickBoneAt(e.clientX,e.clientY);
    if(hit){
      dragTarget="bone";
      poseUndo.push(JSON.stringify(turns));
      if(poseUndo.length>30)poseUndo.shift();
      selectBone(hit);
      startRot=[...(turns[hit]||[0,0,0])];
    }else{
      dragTarget="camera";
    }
  }else{
    dragTarget=null;
  }
};
cv.onpointerup=cv.onpointercancel=e=>{
  touch.delete(e.pointerId);
  if(mode===1)picked().forEach(save);
  dragTarget=null;
};
cv.onpointermove=e=>{
  const old=touch.get(e.pointerId);if(!old)return;
  const other=[...touch.values()].find(t=>t.pointerId!==e.pointerId);
  if(other){
    const dist=t=>Math.hypot(t.clientX-other.clientX,t.clientY-other.clientY);
    const ratio=dist(e)/(dist(old)||1);
    zoom*=ratio;pan=pan.map(x=>x*ratio);
  }else if(mode===3&&dragTarget==="bone"&&selBone){
    const dx=e.clientX-downPos[0],dy=e.clientY-downPos[1];
    const r=turns[selBone]||(turns[selBone]=[0,0,0]);
    const spd=0.012;
    if(poseAxis==="xy"){
      r[0]=Math.max(-Math.PI,Math.min(Math.PI,startRot[0]+dy*spd));
      r[2]=Math.max(-Math.PI,Math.min(Math.PI,startRot[2]+dx*spd));
    }else{
      const idx={x:0,y:1,z:2}[poseAxis];
      r[idx]=Math.max(-Math.PI,Math.min(Math.PI,startRot[idx]+(dx-dy)*spd));
    }
    pose();showRot();syncPoserUI();
  }else if(mode===2){
    pan[0]+=(e.clientX-old.clientX)*2/cv.clientWidth;
    pan[1]-=(e.clientY-old.clientY)*2/cv.clientHeight;
  }else if(mode===1){
    if(picked().length){
      const asp=cv.clientWidth/cv.clientHeight,sc=1.8*zoom/view.size;
      const X=(e.clientX-old.clientX)*2/cv.clientWidth/(sc/Math.max(asp,1));
      const Y=-(e.clientY-old.clientY)*2/cv.clientHeight/(sc*Math.min(asp,1));
      const a=Math.cos(yaw),b=Math.sin(yaw),c=Math.cos(pitch),g=Math.sin(pitch);
      const right=[-a,b,0],up=[g*b,g*a,c];
      drag=drag.map((v,k)=>v+right[k]*X+up[k]*Y);
      for(const pt of picked())pt.off=pt.start.map((v,k)=>v+(snap?Math.round(drag[k]/snap)*snap:drag[k]));
    }
  }else{
    yaw+=(e.clientX-old.clientX)*.01;
    pitch=Math.max(-1.5,Math.min(1.5,pitch+(e.clientY-old.clientY)*.01));
  }
  touch.set(e.pointerId,e);draw();
};

// selection, snap, pivot
let drag=[0,0,0],snap=0,skel=null,turns={};
function picked(){const t=parts.filter(p=>p.pick);return (t.length?t:sel?[sel]:[]).filter(p=>!p.lock);}
const bar=document.querySelector(".toolbar");
const snapBtn=button("Snap: ปิด",()=>{snap={0:0.5,0.5:1,1:5,5:0}[snap];snapBtn.textContent="Snap: "+(snap||"ปิด");});
bar.append(snapBtn,button("แกนกลาง = ชิ้นที่ติ๊ก",()=>{
  const lo=[1e9,1e9,1e9],hi=[-1e9,-1e9,-1e9];
  for(const pt of picked())for(const m of pt.meshes)for(const v of m.v)
    for(let k=0;k<3;k++){const x=v[k]+posOf(pt)[k];lo[k]=Math.min(lo[k],x);hi[k]=Math.max(hi[k],x);}
  if(lo[0]<=hi[0]){view.c=lo.map((x,k)=>(x+hi[k])/2);pan=[0,0];}
}));
const dot=document.createElement("div");
dot.style.cssText="position:absolute;width:12px;height:12px;margin:-6px;border:2px solid #fd5;border-radius:50%;pointer-events:none;z-index:2";
cv.parentElement.style.position="relative";cv.parentElement.append(dot);

// Joint pin overlay layer inside #viewer
const pinLayer=document.createElement("div");
pinLayer.style.cssText="position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:3";
cv.parentElement.append(pinLayer);

function renderJointPins(){
  if(!skel||!showPins){pinLayer.style.display="none";return;}
  pinLayer.style.display="block";
  const active=new Set();
  for(const [name,pos] of Object.entries(posedJ)){
    if(!skel[name])continue;
    if(!showAllBones&&!isMajorBone(name)&&name!==selBone)continue;
    active.add(name);
    let elPin=pinMap.get(name);
    if(!elPin){
      elPin=document.createElement("div");
      elPin.style.cssText="position:absolute;transform:translate(-50%,-50%);border-radius:50%;transition:width .1s,height .1s";
      pinLayer.append(elPin);
      pinMap.set(name,elPin);
    }
    const off=boneOff[name]||[0,0,0];
    const p=projectPoint(pos.map((x,k)=>x+off[k]));
    const isSel=name===selBone;
    const isEdited=!!turns[name]&&turns[name].some(v=>Math.abs(v)>0.005);
    const sz=isSel?18:isEdited?12:10;
    elPin.style.left=p.x+"px";
    elPin.style.top=p.y+"px";
    elPin.style.width=sz+"px";
    elPin.style.height=sz+"px";
    elPin.style.background=isSel?"rgba(0,229,255,0.85)":isEdited?"rgba(255,196,0,0.8)":"rgba(255,255,255,0.45)";
    elPin.style.border=isSel?"2px solid #fff":"1.5px solid #11151c";
    elPin.style.boxShadow=isSel?"0 0 10px #00e5ff":"none";
    elPin.style.zIndex=isSel?"10":"1";
  }
  for(const [name,elPin] of pinMap.entries()){
    if(!active.has(name)){elPin.remove();pinMap.delete(name);}
  }
}

// skeleton and posing
const inv=m=>{const R=[0,3,6,1,4,7,2,5,8].map(i=>m.R[i]);return{R,t:rot(R,m.t).map(x=>-x/m.s),s:1/m.s};};
function euler([x,y,z]){
  const turn=(i,a)=>{const R=[1,0,0,0,1,0,0,0,1],j=(i+1)%3,k=(i+2)%3,c=Math.cos(a),s=Math.sin(a);
    R[j*4]=R[k*4]=c;R[j*3+k]=-s;R[k*3+j]=s;return{R,t:[0,0,0],s:1};};
  return mul(turn(2,z),mul(turn(1,y),turn(0,x))).R;
}
function joints(){
  const J={};boneOff={};
  for(const pt of parts)for(const m of pt.meshes){
    if(!m.bones.length)continue;
    const toModel=mul(m.bones[0].world,m.bones[0].x);
    for(const b of m.bones)if(!J[b.name]){
      J[b.name]=apply(toModel,inv(b.x).t).map((x,k)=>x+pt.auto[k]);
      boneOff[b.name]=pt.off;
    }
  }
  return J;
}
function pose(){
  if(!skel)return;
  const J=joints(),done={};
  const delta=n=>{
    if(!n||!skel[n])return I;
    if(done[n])return done[n];
    let d=delta(skel[n].parent);
    if(turns[n]&&J[n]){
      const R=euler(turns[n]),r=rot(R,J[n]);
      d=mul(d,{R,t:J[n].map((x,k)=>x-r[k]),s:1});
    }
    return done[n]=d;
  };
  posedJ={};
  for(const n of Object.keys(J))if(skel[n])posedJ[n]=apply(delta(skel[n].parent),J[n]);

  for(const pt of parts)for(const m of pt.meshes){
    if(!m.bones.length)continue;
    const sum=m.base.map(()=>[0,0,0,0]),at=m.base.map(v=>v.map((x,k)=>x+pt.auto[k]));
    for(const b of m.bones){
      const d=delta(b.name);
      b.idx.forave);};
cv.onpointermove=e=>{
  const old=touch.get(e.pointerId);if(!old)return;
  const other=[...touch.values()].find(t=>t.pointerId!==e.pointerId);
  if(other){
    const dist=t=>Math.hypot(t.clientX-other.clientX,t.clientY-other.clientY);
    const ratio=dist(e)/(dist(old)||1);
    zoom*=ratio;pan=pan.map(x=>x*ratio);
  }else if(mode===2){
    pan[0]+=(e.clientX-old.clientX)*2/cv.clientWidth;
    pan[1]-=(e.clientY-old.clientY)*2/cv.clientHeight;
  }else if(mode===1){
    if(picked().length){
      const asp=cv.clientWidth/cv.clientHeight,sc=1.8*zoom/view.size;
      const X=(e.clientX-old.clientX)*2/cv.clientWidth/(sc/Math.max(asp,1));
      const Y=-(e.clientY-old.clientY)*2/cv.clientHeight/(sc*Math.min(asp,1));
      const a=Math.cos(yaw),b=Math.sin(yaw),c=Math.cos(pitch),g=Math.sin(pitch);
      const right=[-a,b,0],up=[g*b,g*a,c];
      drag=drag.map((v,k)=>v+right[k]*X+up[k]*Y);
      for(const pt of picked())pt.off=pt.start.map((v,k)=>v+(snap?Math.round(drag[k]/snap)*snap:drag[k]));
    }
  }else{
    yaw+=(e.clientX-old.clientX)*.01;
    pitch=Math.max(-1.5,Math.min(1.5,pitch+(e.clientY-old.clientY)*.01));
  }
  touch.set(e.pointerId,e);draw();
};

// selection, snap, pivot
let drag=[0,0,0],snap=0,skel=null,turns={};
function picked(){const t=parts.filter(p=>p.pick);return (t.length?t:sel?[sel]:[]).filter(p=>!p.lock);}
const bar=document.querySelector(".toolbar");
const snapBtn=button("Snap: ปิด",()=>{snap={0:0.5,0.5:1,1:5,5:0}[snap];snapBtn.textContent="Snap: "+(snap||"ปิด");});
bar.append(snapBtn,button("แกนกลาง = ชิ้นที่ติ๊ก",()=>{
  const lo=[1e9,1e9,1e9],hi=[-1e9,-1e9,-1e9];
  for(const pt of picked())for(const m of pt.meshes)for(const v of m.v)
    for(let k=0;k<3;k++){const x=v[k]+posOf(pt)[k];lo[k]=Math.min(lo[k],x);hi[k]=Math.max(hi[k],x);}
  if(lo[0]<=hi[0]){view.c=lo.map((x,k)=>(x+hi[k])/2);pan=[0,0];}
}));
const dot=document.createElement("div");
dot.style.cssText="position:absolute;width:12px;height:12px;margin:-6px;border:2px solid #fd5;border-radius:50%;pointer-events:none";
cv.parentElement.style.position="relative";cv.parentElement.append(dot);

// skeleton and posing
const inv=m=>{const R=[0,3,6,1,4,7,2,5,8].map(i=>m.R[i]);return{R,t:rot(R,m.t).map(x=>-x/m.s),s:1/m.s};};
function euler([x,y,z]){
  const turn=(i,a)=>{const R=[1,0,0,0,1,0,0,0,1],j=(i+1)%3,k=(i+2)%3,c=Math.cos(a),s=Math.sin(a);
    R[j*4]=R[k*4]=c;R[j*3+k]=-s;R[k*3+j]=s;return{R,t:[0,0,0],s:1};};
  return mul(turn(2,z),mul(turn(1,y),turn(0,x))).R;
}
// The model's own bind pose stays as the rest pose; the skeleton only supplies
// the parent/child chain, so loading it never moves or deforms anything.
function joints(){
  const J={};
  for(const pt of parts)for(const m of pt.meshes){
    if(!m.bones.length)continue;
    const toModel=mul(m.bones[0].world,m.bones[0].x);
    for(const b of m.bones)if(!J[b.name])J[b.name]=apply(toModel,inv(b.x).t).map((x,k)=>x+pt.auto[k]);
  }
  return J;
}
function pose(){
  if(!skel)return;
  const J=joints(),done={};
  const delta=n=>{
    if(!n||!skel[n])return I;
    if(done[n])return done[n];
    let d=delta(skel[n].parent);
    if(turns[n]&&J[n]){
      const R=euler(turns[n]),r=rot(R,J[n]);
      d=mul(d,{R,t:J[n].map((x,k)=>x-r[k]),s:1});
    }
    return done[n]=d;
  };
  for(const pt of parts)for(const m of pt.meshes){
    if(!m.bones.length)continue;
    const sum=m.base.map(()=>[0,0,0,0]),at=m.base.map(v=>v.map((x,k)=>x+pt.auto[k]));
    for(const b of m.bones){
      const d=delta(b.name);
      b.idx.forEach((i,j)=>{const q=apply(d,at[i]),w=b.w[j],a=sum[i];for(let k=0;k<3;k++)a[k]+=q[k]*w;a[3]+=w;});
    }
    m.v=sum.map((a,i)=>a[3]?[0,1,2].map(k=>a[k]/a[3]-pt.auto[k]):m.base[i]);
    fill(m);
  }
}
function listBones(){
  if(!skel)return;
  const names=Object.keys(joints()).filter(n=>skel[n]).sort(),old=boneSel.value;
  boneSel.textContent="";
  for(const n of names)boneSel.add(new Option(n));
  if(names.includes(old))boneSel.value=old;
}
const panel=document.createElement("div");panel.className="panel";panel.hidden=true;
cv.parentElement.after(panel);
const boneSel=document.createElement("select");boneSel.style.width="100%";
const sliders=["X","Y","Z"].map((axis,i)=>{
  const l=document.createElement("label"),s=document.createElement("input");
  s.type="range";s.min=-180;s.max=180;s.value=0;s.style.width="90%";
  s.oninput=()=>{const r=turns[boneSel.value]||(turns[boneSel.value]=[0,0,0]);r[i]=s.value*Math.PI/180;pose();draw();};
  l.style.display="block";l.append(axis+" ",s);return{l,s};
});
const showRot=()=>sliders.forEach((x,i)=>x.s.value=((turns[boneSel.value]||[])[i]||0)*180/Math.PI);
boneSel.onchange=showRot;
panel.append(boneSel,...sliders.map(x=>x.l),button("คืนท่าเดิม",()=>{turns={};showRot();pose();}));
const skelInput=document.createElement("input");
skelInput.type="file";skelInput.accept=".nif";skelInput.hidden=true;document.body.append(skelInput);
skelInput.onchange=async()=>{
  const file=skelInput.files[0];if(!file)return;
  try{
    const nodes=parseNIF(await file.arrayBuffer()).nodes;
    if(!nodes.some(n=>n.name.startsWith("NPC ")))throw Error("ไฟล์นี้ไม่ใช่ skeleton ของ Skyrim");
    skel=Object.fromEntries(nodes.map(n=>[n.name,n]));turns={};
    panel.hidden=false;pose();align();fit();refresh();
  }catch(e){el("info").textContent=file.name+": "+e.message;}
  skelInput.value="";
};
bar.append(button("ใส่ Skeleton",()=>skelInput.click()));

// lighting (the light follows the camera)
const LIGHT={h:20,v:25,power:70,amb:35,warm:0};
let light={...LIGHT};
const lightPanel=document.createElement("div");lightPanel.className="panel";
lightPanel.innerHTML="<h3>แสง</h3>";
const lightSliders=[["h","ซ้าย-ขวา",-180,180],["v","สูง-ต่ำ",-90,90],["power","ความสว่าง",0,150],["amb","แสงรอบข้าง",0,100],["warm","โทนเย็น-อุ่น",-30,30]].map(([key,text,min,max])=>{
  const l=document.createElement("label"),x=document.createElement("input");
  x.type="range";x.min=min;x.max=max;x.value=light[key];x.style.width="100%";
  x.oninput=()=>{light[key]=+x.value;draw();};
  l.style.display="block";l.append(text,x);lightPanel.append(l);return[key,x];
});
lightPanel.append(button("คืนค่าแสง",()=>{light={...LIGHT};for(const[k,x]of lightSliders)x.value=light[k];}));
cv.parentElement.after(lightPanel);

// automatic textures from the chosen texture folder
let autoOn=true,autoCache={};
try{autoOn=localStorage.getItem("autoTex")!=="0";}catch(e){}
const autoBtn=button("",()=>{
  autoOn=!autoOn;
  try{localStorage.setItem("autoTex",autoOn?"1":"0");}catch(e){}
  if(autoOn){autoCache={};autoTex();}
  else for(const pt of parts)for(const m of pt.meshes)if(m.fromAuto){m.tex=null;m.fromAuto=false;}
  label();
});
const label=()=>autoBtn.textContent="Texture อัตโนมัติ: "+(autoOn?"เปิด":"ปิด");
label();bar.append(autoBtn);
async function autoTex(){
  if(!autoOn||typeof Android==="undefined")return;
  let missing=0;
  for(const pt of parts)for(const m of pt.meshes){
    if(m.tex||!m.path)continue;
    try{
      const key=m.path.toLowerCase();
      if(!(key in autoCache)){
        const data=Android.readTexture(m.path);
        autoCache[key]=data?await loadTexture({name:m.file,arrayBuffer:async()=>Uint8Array.from(atob(data),c=>c.charCodeAt(0)).buffer}):null;
      }
      if(autoCache[key]&&autoOn){m.tex=autoCache[key];m.fromAuto=true;}else missing++;
    }catch(e){missing++;}
  }
  refresh();
  if(missing)el("info").textContent+=" · หา texture ไม่พบ "+missing+" รายการ";
}
