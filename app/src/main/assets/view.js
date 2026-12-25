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

function fill(o){
  const v=o.vF32,nr=o.nrF32,t=o.tri,data=o.vboData;
  nr.fill(0);
  for(let i=0,len=t.length;i<len;i+=3){
    const ia=t[i]*3,ib=t[i+1]*3,ic=t[i+2]*3;
    const ax=v[ia],ay=v[ia+1],az=v[ia+2];
    const ex=v[ib]-ax,ey=v[ib+1]-ay,ez=v[ib+2]-az;
    const gx=v[ic]-ax,gy=v[ic+1]-ay,gz=v[ic+2]-az;
    const nx=ey*gz-ez*gy,ny=ez*gx-ex*gz,nz=ex*gy-ey*gx;
    nr[ia]+=nx;nr[ia+1]+=ny;nr[ia+2]+=nz;
    nr[ib]+=nx;nr[ib+1]+=ny;nr[ib+2]+=nz;
    nr[ic]+=nx;nr[ic+1]+=ny;nr[ic+2]+=nz;
  }
  for(let i=0,len=t.length;i<len;i++){
    const vi=t[i]*3,di=i*8;
    data[di]=v[vi];data[di+1]=v[vi+1];data[di+2]=v[vi+2];
    data[di+3]=nr[vi];data[di+4]=nr[vi+1];data[di+5]=nr[vi+2];
  }
  gl.bindBuffer(gl.ARRAY_BUFFER,o.vb);
  gl.bufferSubData(gl.ARRAY_BUFFER,0,data);
}

function upload(mesh){
  const nv=mesh.v.length,nt=mesh.tri.length;
  const baseF32=new Float32Array(nv*3),vF32=new Float32Array(nv*3),nrF32=new Float32Array(nv*3);
  for(let i=0;i<nv;i++){
    const p=mesh.v[i],k=i*3;
    baseF32[k]=vF32[k]=p[0];
    baseF32[k+1]=vF32[k+1]=p[1];
    baseF32[k+2]=vF32[k+2]=p[2];
  }
  const vboData=new Float32Array(nt*8);
  if(mesh.uv){
    for(let i=0;i<nt;i++){
      const uv=mesh.uv[mesh.tri[i]],di=i*8;
      vboData[di+6]=uv[0];vboData[di+7]=uv[1];
    }
  }
  const vb=gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER,vb);
  gl.bufferData(gl.ARRAY_BUFFER,vboData,gl.DYNAMIC_DRAW);
  const boneSet=new Set((mesh.bones||[]).map(b=>b.name));
  const o={
    vb,count:nt,v:mesh.v,base:mesh.v,baseF32,vF32,nrF32,vboData,
    raw:mesh.raw,bones:mesh.bones,boneSet,tri:mesh.tri,
    uvs:mesh.uv,uv:!!mesh.uv,path:mesh.path||"",file:(mesh.path||"").split(/[\\\/]/).pop()
  };
  fill(o);
  return o;
}

async function addFiles(input){
  const errors=[];
  for(const file of [...input.files]){
    try{
      const meshes=parseNIF(await file.arrayBuffer()).map(upload);
      if(!meshes.length)throw Error("ไม่พบ mesh (ถ้าเป็น skeleton ให้กดปุ่ม ใส่ Skeleton)");
      parts.push({name:file.name,src:file,meshes,on:true,...saved(file.name),col:COLORS[nextColor++%COLORS.length]});
    }catch(e){errors.push(file.name+": "+e.message);}
  }
  input.value="";applyCache();align();invalidateJoints();pose();fit();refresh();
  await autoTex();
  if(errors.length)document.getElementById("info").textContent=errors.join(" | ");
}

let sel=null,mode=0,pan=[0,0],view={c:[0,0,0],size:1};
const texCache={};
function applyCache() {
  for (const pt of parts) {
    for (const m of pt.meshes) {
      if (m.isManual) continue;
      const t = texCache[m.file.toLowerCase()];
      if (t) {
        m.tex = t;
        m.texName = m.file;
        m.fromAuto = false;
      }
    }
  }
}
const el=x=>document.getElementById(x);
function saved(name){
  try{const d=JSON.parse(localStorage.getItem("pos2:"+name));if(d)return d;}catch(e){}
  return{off:[0,0,0],lock:false};
}
function save(pt){try{localStorage.setItem("pos2:"+pt.name,JSON.stringify({off:pt.off,lock:pt.lock}));}catch(e){}}

const posOf=pt=>pt.off.map((x,k)=>x+pt.auto[k]);
const zSize=pt=>{let a=1e9,b=-1e9;for(const m of pt.meshes){const v=m.vF32;for(let i=2;i<v.length;i+=3){if(v[i]<a)a=v[i];if(v[i]>b)b=v[i];}}return b-a;};
function align(){
  for(const pt of parts){pt.auto=[0,0,0];pt.seam=pt.seam||seamPoints(pt.meshes.map(m=>({v:m.base,tri:m.tri})));}
  const body=parts.reduce((a,b)=>!a||zSize(b)>zSize(a)?b:a,null);
  if(body&&zSize(body)>60)body.auto=seamOffset(body.seam,parts.filter(p=>p!==body).flatMap(p=>p.seam));
}

function fit(){
  const lo=[1e9,1e9,1e9],hi=[-1e9,-1e9,-1e9];
  for(const pt of parts){
    const off=posOf(pt);
    for(const m of pt.meshes){
      const v=m.vF32;
      for(let i=0;i<v.length;i+=3){
        for(let k=0;k<3;k++){const x=v[i+k]+off[k];if(x<lo[k])lo[k]=x;if(x>hi[k])hi[k]=x;}
      }
    }
  }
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
texInput.onchange = async () => {
  const files = [...texInput.files], errors = [];
  for (const file of files) {
    try {
      const tex = await loadTexture(file), key = file.name.toLowerCase();
      texCache[key] = tex;
      if (texTarget && files.length === 1) {
        for (const m of texTarget) {
          m.tex = tex;
          m.texName = file.name;
          m.fromAuto = false;
          m.isManual = true;
        }
      }
    } catch (e) {
      errors.push(file.name + ": " + e.message);
    }
  }
  applyCache();
  texInput.value = "";
  texTarget = null;
  refresh();
  if (errors.length) el("info").textContent = errors.join(" | ");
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
      button("✕",()=>{parts.splice(i,1);align();invalidateJoints();pose();}));
    list.append(row);
    for (const file of new Set(pt.meshes.map(m => m.file))) {
      const sub = document.createElement("div"), label = document.createElement("span");
      const group = pt.meshes.filter(m => m.file === file);
      sub.className = "part";
      const curName = group[0].texName || file || "ไม่ระบุ texture";
      label.textContent = (group[0].tex ? "✓ " : "○ ") + curName;
      sub.append(
        label,
        button("DDS", () => { texTarget = group; texInput.click(); }),
        button("ล้าง", () => {
          for (const m of group) {
            m.tex = null;
            m.texName = null;
            m.isManual = false;
            m.fromAuto = false;
          }
          refresh();
        })
      );
      list.append(sub);
    }
  });
  el("info").textContent=parts.length?`${parts.length} parts loaded`:"No file loaded";
  draw();
}function projectPoint(P){
  const a=Math.cos(yaw),b=Math.sin(yaw),e=Math.cos(pitch),g=Math.sin(pitch);
  const d0=P[0]-view.c[0],d1=P[1]-view.c[1],d2=P[2]-view.c[2];
  const qx=-a*d0+b*d1;
  const qy=g*b*d0+g*a*d1+e*d2;
  const qz=e*b*d0+e*a*d1-g*d2;
  const w=cv.clientWidth||1,h=cv.clientHeight||1;
  const sc=1.8*zoom/view.size,asp=w/h;
  const kx=sc/Math.max(asp,1),ky=sc*Math.min(asp,1);
  const ndcX=qx*kx+pan[0],ndcY=qy*ky+pan[1];
  return{x:(ndcX*0.5+0.5)*w,y:(0.5-ndcY*0.5)*h,z:qz};
}

function screenDeltaToWorld(dx,dy){
  const w=cv.clientWidth||1,h=cv.clientHeight||1;
  const sc=1.8*zoom/view.size,asp=w/h;
  const kx=sc/Math.max(asp,1),ky=sc*Math.min(asp,1);
  const X=(dx*2/w)/kx;
  const Y=-(dy*2/h)/ky;
  const a=Math.cos(yaw),b=Math.sin(yaw),e=Math.cos(pitch),g=Math.sin(pitch);
  const right=[-a,b,0],up=[g*b,g*a,e];
  return[right[0]*X+up[0]*Y,right[1]*X+up[1]*Y,right[2]*X+up[2]*Y];
}

let lastW=0,lastH=0;
function draw(){
  const h=light.h*Math.PI/180,v=light.v*Math.PI/180;
  gl.uniform3f(U("L"),Math.sin(h)*Math.cos(v),Math.sin(v),Math.cos(h)*Math.cos(v));
  for(const k of ["amb","power","warm"])gl.uniform1f(U(k),light[k]/100);
  dot.style.left=50+pan[0]*50+"%";dot.style.top=50-pan[1]*50+"%";
  const cw=Math.round(cv.clientWidth*devicePixelRatio),ch=Math.round(cv.clientHeight*devicePixelRatio);
  if(cw!==lastW||ch!==lastH){cv.width=lastW=cw;cv.height=lastH=ch;}
  gl.viewport(0,0,cv.width,cv.height);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  const{c,size}=view;
  gl.uniform2f(U("o"),...pan);
  const a=Math.cos(yaw),b=Math.sin(yaw),e=Math.cos(pitch),g=Math.sin(pitch);
  gl.uniformMatrix3fv(U("r"),false,[-a,g*b,e*b, b,g*a,e*a, 0,e,-g]);
  const sc=1.8*zoom/size,asp=cv.width/cv.height;
  gl.uniform2f(U("k"),sc/Math.max(asp,1),sc*Math.min(asp,1));
  for(const pt of parts)if(pt.on){
    const off=posOf(pt);
    gl.uniform3f(U("c"),c[0]-off[0],c[1]-off[1],c[2]-off[2]);gl.uniform3fv(U("col"),pt.col);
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

// --- 3D Vector & Rotation Math for Analytical Two-Bone IK & CCD ---
const vAdd=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
const vSub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const vScale=(a,s)=>[a[0]*s,a[1]*s,a[2]*s];
const vDot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const vCross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const vLen=a=>Math.hypot(a[0],a[1],a[2]);
const vNorm=a=>{const L=vLen(a)||1;return[a[0]/L,a[1]/L,a[2]/L];};

function rotFromTo(u,v){
  const d=Math.max(-1,Math.min(1,vDot(u,v)));
  if(d>0.99999)return[1,0,0,0,1,0,0,0,1];
  if(d<-0.99999){
    let ax=Math.abs(u[0])<0.9?[1,0,0]:[0,1,0];
    ax=vNorm(vCross(u,ax));
    const x=ax[0],y=ax[1],z=ax[2];
    return[2*x*x-1,2*x*y,2*x*z, 2*x*y,2*y*y-1,2*y*z, 2*x*z,2*y*z,2*z*z-1];
  }
  const c=vCross(u,v),s=vLen(c),k=vNorm(c);
  const x=k[0],y=k[1],z=k[2],t=1-d;
  return[
    t*x*x+d,   t*x*y-s*z, t*x*z+s*y,
    t*x*y+s*z, t*y*y+d,   t*y*z-s*x,
    t*x*z-s*y, t*y*z+s*x, t*z*z+d
  ];
}

function mulR(A,B){
  const R=new Array(9);
  for(let i=0;i<3;i++)for(let j=0;j<3;j++)
    R[i*3+j]=A[i*3]*B[j]+A[i*3+1]*B[3+j]+A[i*3+2]*B[6+j];
  return R;
}

function matToEuler(R){
  const sy=Math.max(-1,Math.min(1,-R[6]));
  const y=Math.asin(sy);
  let x,z;
  if(Math.abs(sy)<0.9999){
    x=Math.atan2(R[7],R[8]);
    z=Math.atan2(R[3],R[0]);
  }else{
    x=Math.atan2(-R[5],R[4]);
    z=0;
  }
  return[x,y,z];
}

// --- IK Chains, Pins, Foot Pinning, & Weight-Distribution Coupling ---
const FOOT_L="NPC L Foot [Lft ]";
const FOOT_R="NPC R Foot [Rft ]";

const IK_CHAINS={
  "NPC L Hand [LHnd]":{
    label:"แขนซ้าย (L Arm IK)",
    root:"NPC L UpperArm [LUar]",
    mid:"NPC L Forearm [LLar]",
    end:"NPC L Hand [LHnd]",
    poleHint:[0,-1,-0.3],
    pinColor:"#22d3ee"
  },
  "NPC R Hand [RHnd]":{
    label:"แขนขวา (R Arm IK)",
    root:"NPC R UpperArm [RUar]",
    mid:"NPC R Forearm [RLar]",
    end:"NPC R Hand [RHnd]",
    poleHint:[0,-1,-0.3],
    pinColor:"#22d3ee"
  },
  [FOOT_L]:{
    label:"ขาซ้าย (L Leg IK)",
    root:"NPC L Thigh [LThg]",
    mid:"NPC L Calf [LClf]",
    end:FOOT_L,
    poleHint:[0,1,0],
    pinColor:"#4ade80"
  },
  [FOOT_R]:{
    label:"ขาขวา (R Leg IK)",
    root:"NPC R Thigh [RThg]",
    mid:"NPC R Calf [RClf]",
    end:FOOT_R,
    poleHint:[0,1,0],
    pinColor:"#4ade80"
  },
  "NPC Head [Head]":{
    label:"ศีรษะและลำตัวบน (Head/Spine IK)",
    chain:["NPC Spine [Spn0]","NPC Spine1 [Spn1]","NPC Spine2 [Spn2]","NPC Neck [Neck]"],
    end:"NPC Head [Head]",
    pinColor:"#f472b6"
  },
  "NPC Pelvis [Pelv]":{
    label:"สะโพก / ย่อตัว (Hip Center IK)",
    isHip:true,
    pinColor:"#fbbf24"
  }
};

const BONE_TO_IK={
  "NPC L UpperArm [LUar]":"NPC L Hand [LHnd]",
  "NPC L Forearm [LLar]":"NPC L Hand [LHnd]",
  "NPC L Hand [LHnd]":"NPC L Hand [LHnd]",
  "NPC R UpperArm [RUar]":"NPC R Hand [RHnd]",
  "NPC R Forearm [RLar]":"NPC R Hand [RHnd]",
  "NPC R Hand [RHnd]":"NPC R Hand [RHnd]",
  "NPC L Thigh [LThg]":FOOT_L,
  "NPC L Calf [LClf]":FOOT_L,
  [FOOT_L]:FOOT_L,
  "NPC L Toe0 [LToe]":FOOT_L,
  "NPC R Thigh [RThg]":FOOT_R,
  "NPC R Calf [RClf]":FOOT_R,
  [FOOT_R]:FOOT_R,
  "NPC R Toe0 [RToe]":FOOT_R,
  "NPC Head [Head]":"NPC Head [Head]",
  "NPC Neck [Neck]":"NPC Head [Head]",
  "NPC Spine2 [Spn2]":"NPC Head [Head]",
  "NPC Pelvis [Pelv]":"NPC Pelvis [Pelv]",
  "NPC Spine [Spn0]":"NPC Pelvis [Pelv]",
  "NPC COM [COM ]":"NPC Pelvis [Pelv]"
};

let pinFoot={L:true,R:true};
let pinnedFootPos={L:null,R:null};
let hipOffset=[0,0,0];

function capturePinnedFeet(){
  if(!skel)return;
  const J=joints();
  if(pinFoot.L&&!pinnedFootPos.L&&(posedJ[FOOT_L]||J[FOOT_L])){
    pinnedFootPos.L=[...(posedJ[FOOT_L]||J[FOOT_L])];
  }
  if(pinFoot.R&&!pinnedFootPos.R&&(posedJ[FOOT_R]||J[FOOT_R])){
    pinnedFootPos.R=[...(posedJ[FOOT_R]||J[FOOT_R])];
  }
}

function enforcePinnedFeet(excludeBone){
  if(!skel)return;
  capturePinnedFeet();
  if(pinFoot.L&&pinnedFootPos.L&&excludeBone!==FOOT_L){
    solveTwoBoneIK("NPC L Thigh [LThg]","NPC L Calf [LClf]",FOOT_L,pinnedFootPos.L);
  }
  if(pinFoot.R&&pinnedFootPos.R&&excludeBone!==FOOT_R){
    solveTwoBoneIK("NPC R Thigh [RThg]","NPC R Calf [RClf]",FOOT_R,pinnedFootPos.R);
  }
}

function applyWeightCoupling(endBone,goal,restEnd){
  if(!weightFollow||!skel)return;
  const J=joints();
  const disp=vSub(goal,restEnd);
  const scale=1/(view.size||120);

  if(endBone==="NPC L Hand [LHnd]"||endBone==="NPC R Hand [RHnd]"){
    const isL=endBone.startsWith("NPC L");
    const clav=isL?"NPC L Clavicle [LClv]":"NPC R Clavicle [RClv]";
    const sign=isL?1:-1;
    const lift=Math.max(0,disp[2]*scale*1.6);
    const reachFwd=disp[1]*scale*0.9;
    const reachAcross=-sign*disp[0]*scale*0.8;
    if(skel[clav]&&J[clav]){
      turns[clav]=[
        Math.max(-0.35,Math.min(0.45,reachFwd*0.35)),
        Math.max(-0.4,Math.min(0.4,sign*lift*0.55)),
        Math.max(-0.45,Math.min(0.45,reachAcross*0.45))
      ];
    }
    if(skel["NPC Spine2 [Spn2]"]&&J["NPC Spine2 [Spn2]"]){
      const prev=turns["NPC Spine2 [Spn2]"]||[0,0,0];
      turns["NPC Spine2 [Spn2]"]=[
        Math.max(-0.35,Math.min(0.4,prev[0]*0.5+reachFwd*0.28)),
        prev[1],
        Math.max(-0.45,Math.min(0.45,prev[2]*0.5+sign*reachAcross*0.38))
      ];
    }
  }else if(endBone===FOOT_L||endBone===FOOT_R){
    const isL=endBone===FOOT_L;
    const sign=isL?1:-1;
    const liftZ=Math.max(0,disp[2]*scale*1.2);
    const strideY=disp[1]*scale*0.7;
    if(skel["NPC Pelvis [Pelv]"]&&J["NPC Pelvis [Pelv]"]){
      turns["NPC Pelvis [Pelv]"]=[
        Math.max(-0.25,Math.min(0.25,-strideY*0.25)),
        Math.max(-0.25,Math.min(0.25,sign*liftZ*0.32)),
        Math.max(-0.25,Math.min(0.25,sign*strideY*0.2))
      ];
    }
  }
}

function solveTwoBoneIK(rootName,midName,endName,targetWorld){
  const J=joints();
  if(!skel[rootName]||!skel[midName]||!skel[endName]||!J[rootName]||!J[midName]||!J[endName])return;

  delete turns[rootName];
  delete turns[midName];

  const parentDelta=getDelta(skel[rootName].parent,J);
  const invParentR=[0,3,6,1,4,7,2,5,8].map(i=>parentDelta.R[i]);

  const A=apply(parentDelta,J[rootName]);
  const B0=apply(parentDelta,J[midName]);
  const C0=apply(parentDelta,J[endName]);

  const vAB0=vSub(B0,A),vBC0=vSub(C0,B0);
  const l1=vLen(vAB0),l2=vLen(vBC0);
  if(l1<1e-4||l2<1e-4)return;

  const toT=vSub(targetWorld,A);
  const maxReach=(l1+l2)*0.996;
  const minReach=Math.abs(l1-l2)+0.5;
  const dist=Math.max(minReach,Math.min(maxReach,vLen(toT)));
  const dir=vNorm(toT);

  const cosAlpha=Math.max(-1,Math.min(1,(l1*l1+dist*dist-l2*l2)/(2*l1*dist)));
  const alpha=Math.acos(cosAlpha);

  const hintWorld=rot(parentDelta.R,IK_CHAINS[endName].poleHint);
  let bendNormal=vCross(dir,hintWorld);
  if(vLen(bendNormal)<1e-4)bendNormal=vCross(dir,[1,0,0]);
  bendNormal=vNorm(bendNormal);

  const orthoHint=vNorm(vCross(bendNormal,dir));
  const dirAB=vAdd(vScale(dir,Math.cos(alpha)),vScale(orthoHint,Math.sin(alpha)));
  const B1=vAdd(A,vScale(dirAB,l1));
  const dirBC=vNorm(vSub(vAdd(A,vScale(dir,dist)),B1));

  const R_align=rotFromTo(vNorm(vAB0),dirAB);
  const curBC=rot(R_align,vNorm(vBC0));
  const projCur=vSub(curBC,vScale(dirAB,vDot(curBC,dirAB)));
  const projDes=vSub(dirBC,vScale(dirAB,vDot(dirBC,dirAB)));
  let R_root_world=R_align;
  if(vLen(projCur)>1e-3&&vLen(projDes)>1e-3){
    const R_twist=rotFromTo(vNorm(projCur),vNorm(projDes));
    R_root_world=mulR(R_twist,R_align);
  }

  const R_root_local=mulR(invParentR,R_root_world);
  turns[rootName]=matToEuler(R_root_local);

  const curBC_after=rot(R_root_world,vNorm(vBC0));
  const R_mid_world=rotFromTo(curBC_after,dirBC);
  const invRootWorldR=[0,3,6,1,4,7,2,5,8].map(i=>R_root_world[i]);
  const R_mid_local=mulR(invRootWorldR,R_mid_world);
  turns[midName]=matToEuler(R_mid_local);

  if(keepEndLevel&&skel[endName]&&J[endName]){
    delete turns[endName];
    const endParentDelta=getDelta(skel[endName].parent,J);
    const invEndParentR=[0,3,6,1,4,7,2,5,8].map(i=>endParentDelta.R[i]);
    const neutralBlend=mulR(invEndParentR,[1,0,0,0,1,0,0,0,1]);
    const eul=matToEuler(neutralBlend);
    turns[endName]=[eul[0]*0.65,eul[1]*0.65,eul[2]*0.65];
  }
}// CCD IK for Spine/Neck/Head chain
function solveChainIK(chain,endName,targetWorld){
  const J=joints();
  const valid=chain.filter(n=>skel[n]&&J[n]);
  if(!valid.length||!skel[endName]||!J[endName])return;

  for(let iter=0;iter<6;iter++){
    for(let idx=valid.length-1;idx>=0;idx--){
      const bn=valid[idx];
      const pDelta=getDelta(skel[bn].parent,J);
      const curDelta=getDelta(bn,J);
      const jointPos=apply(pDelta,J[bn]);
      const endPos=apply(getDelta(skel[endName].parent,J),J[endName]);
      const vToEnd=vSub(endPos,jointPos);
      const vToTarget=vSub(targetWorld,jointPos);
      if(vLen(vToEnd)<1e-3||vLen(vToTarget)<1e-3)continue;
      const stepR=rotFromTo(vNorm(vToEnd),vNorm(vToTarget));
      const invParentR=[0,3,6,1,4,7,2,5,8].map(i=>pDelta.R[i]);
      const nextLocalR=mulR(invParentR,mulR(stepR,curDelta.R));
      const eul=matToEuler(nextLocalR);
      const lim=0.45;
      turns[bn]=[
        Math.max(-lim,Math.min(lim,eul[0])),
        Math.max(-lim,Math.min(lim,eul[1])),
        Math.max(-lim,Math.min(lim,eul[2]))
      ];
    }
  }
}

// Hip / Center-of-Mass IK
function solveHipIK(newHipOffset){
  const J=joints();
  if(!skel["NPC Pelvis [Pelv]"]||!J["NPC Pelvis [Pelv]"])return;
  hipOffset=newHipOffset;
  const sc=1/(view.size||120);
  turns["NPC Pelvis [Pelv]"]=[
    Math.max(-0.3,Math.min(0.3,-hipOffset[1]*sc*0.8)),
    Math.max(-0.3,Math.min(0.3,-hipOffset[0]*sc*1.1)),
    Math.max(-0.35,Math.min(0.35,hipOffset[0]*sc*0.9))
  ];
  if(skel["NPC Spine1 [Spn1]"]&&J["NPC Spine1 [Spn1]"]){
    turns["NPC Spine1 [Spn1]"]=[
      Math.max(-0.25,Math.min(0.25,hipOffset[1]*sc*0.5)),
      Math.max(-0.25,Math.min(0.25,hipOffset[0]*sc*0.7)),
      0
    ];
  }
  enforcePinnedFeet(null);
}

function runIK(endBone,goalWorld,restEnd){
  const cfg=IK_CHAINS[endBone];
  if(!cfg)return;
  capturePinnedFeet();
  if(cfg.isHip){
    solveHipIK(vSub(goalWorld,restEnd));
    return;
  }
  applyWeightCoupling(endBone,goalWorld,restEnd);
  if(cfg.chain){
    solveChainIK(cfg.chain,cfg.end,goalWorld);
  }else{
    solveTwoBoneIK(cfg.root,cfg.mid,cfg.end,goalWorld);
    if(endBone===FOOT_L)pinnedFootPos.L=[...goalWorld];
    if(endBone===FOOT_R)pinnedFootPos.R=[...goalWorld];
  }
  enforcePinnedFeet(endBone);
}

// --- Direct Touch Poser & Hit-Testing ---
let selBone="",poseMode="ik",poseAxis="xy",showAllBones=false,showPins=true,weightFollow=true,keepEndLevel=true,poseUndo=[];
let posedJ={},boneOff={},pinMap=new Map(),dragTarget=null,downPos=[0,0],startRot=[0,0,0],ikStartWorld=[0,0,0],ikRestEnd=[0,0,0];

const BONE_LABELS={
  "NPC Head [Head]":"ศีรษะ (Head)",
  "NPC Neck [Neck]":"คอ (Neck)",
  "NPC Spine2 [Spn2]":"อกบน (Spine2)",
  "NPC Spine1 [Spn1]":"กลางลำตัว (Spine1)",
  "NPC Spine [Spn0]":"เอว (Spine)",
  "NPC Pelvis [Pelv]":"สะโพก / จุดศูนย์ถ่วง (Pelvis)",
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
  [FOOT_L]:"เท้าซ้าย (L Foot)",
  [FOOT_R]:"เท้าขวา (R Foot)",
  "NPC L Toe0 [LToe]":"ปลายเท้าซ้าย (L Toe)",
  "NPC R Toe0 [RToe]":"ปลายเท้าขวา (R Toe)"
};
const prettyBone=n=>{
  if(poseMode==="ik"&&IK_CHAINS[n])return IK_CHAINS[n].label;
  return BONE_LABELS[n]||n.replace(/^NPC\s+/,"");
};
const isMajorBone=n=>{
  if(poseMode==="ik")return Boolean(IK_CHAINS[n]);
  if(n in BONE_LABELS)return true;
  if(/Twist|Finger|Weapon|Shield|Quiver|Magic|Skirt|Breast|Butt|Belly|Root/i.test(n))return false;
  return /Head|Neck|Spine|Pelvis|Clavicle|UpperArm|Forearm|Hand|Thigh|Calf|Foot|Toe/i.test(n);
};

function pickBoneAt(clientX,clientY){
  if(!skel)return null;
  const rect=cv.getBoundingClientRect();
  const tx=clientX-rect.left,ty=clientY-rect.top;

  let bestPin=null,bestPinDist=poseMode==="ik"?34:28;
  for(const [name,pos] of Object.entries(posedJ)){
    if(!skel[name])continue;
    if(!showAllBones&&!isMajorBone(name)&&name!==selBone)continue;
    const off=boneOff[name]||[0,0,0];
    const p=projectPoint([pos[0]+off[0],pos[1]+off[1],pos[2]+off[2]]);
    const dist=Math.hypot(p.x-tx,p.y-ty);
    if(dist<bestPinDist){bestPinDist=dist;bestPin=name;}
  }
  if(bestPin)return bestPin;

  let bestBone=null,bestScore=Infinity;
  for(const pt of parts){
    if(!pt.on)continue;
    const off=posOf(pt);
    for(const m of pt.meshes){
      if(!m.bones||!m.bones.length)continue;
      if(!m.domBone){
        const nv=m.baseF32.length/3;
        m.domBone=new Array(nv).fill(null);
        const domW=new Float32Array(nv);
        for(const b of m.bones){
          if(!skel[b.name])continue;
          b.idx.forEach((vi,j)=>{
            if(b.w[j]>domW[vi]){domW[vi]=b.w[j];m.domBone[vi]=b.name;}
          });
        }
      }
      const v=m.vF32,nv=v.length/3;
      const step=nv>4000?2:1;
      for(let i=0;i<nv;i+=step){
        const bn=m.domBone[i];
        if(!bn)continue;
        const k=i*3;
        const p=projectPoint([v[k]+off[0],v[k+1]+off[1],v[k+2]+off[2]]);
        const d2=(p.x-tx)**2+(p.y-ty)**2;
        if(d2<1100){
          const score=d2-p.z*0.35;
          if(score<bestScore){bestScore=score;bestBone=bn;}
        }
      }
    }
  }
  if(bestBone&&poseMode==="ik"&&BONE_TO_IK[bestBone]){
    return BONE_TO_IK[bestBone];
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

let rafPending=false,pendingPoseRoot=undefined,pendingSliderSync=false,pendingIK=null;
function scheduleFrame(poseRoot,syncSliders,ikTask){
  if(ikTask)pendingIK=ikTask;
  if(poseRoot!==undefined){
    pendingPoseRoot=(pendingPoseRoot===null||poseRoot===null)?null:poseRoot;
  }
  if(syncSliders)pendingSliderSync=true;
  if(rafPending)return;
  rafPending=true;
  requestAnimationFrame(()=>{
    rafPending=false;
    if(pendingIK){
      runIK(pendingIK.bone,pendingIK.goal,pendingIK.rest);
      pendingIK=null;
    }
    if(pendingPoseRoot!==undefined){
      pose(pendingPoseRoot);
      pendingPoseRoot=undefined;
    }
    if(pendingSliderSync){
      showRot();
      syncPoserUI();
      pendingSliderSync=false;
    }
    draw();
  });
}

const touch=new Map();
let multi=false; // true from the second finger until every finger is lifted
cv.onpointerdown=e=>{
  drag=[0,0,0];
  for(const pt of parts)pt.start=pt.off;
  cv.setPointerCapture(e.pointerId);
  touch.set(e.pointerId,e);
  downPos=[e.clientX,e.clientY];

  if(touch.size>1){multi=true;dragTarget=null;}
  else if(!isFullscreen&&mode===3&&skel){
    const hit=pickBoneAt(e.clientX,e.clientY);
    if(hit){
      dragTarget="bone";
      poseUndo.push(JSON.stringify({turns,hipOffset,pinFoot,pinnedFootPos}));
      if(poseUndo.length>30)poseUndo.shift();
      selectBone(hit);
      startRot=[...(turns[hit]||[0,0,0])];
      if(poseMode==="ik"&&IK_CHAINS[hit]){
        const J=joints();
        ikStartWorld=[...(posedJ[hit]||J[hit]||[0,0,0])];
        ikRestEnd=[...(J[hit]||[0,0,0])];
        capturePinnedFeet();
      }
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
  if(!touch.size)multi=false;
};
cv.onpointermove=e=>{
  const old=touch.get(e.pointerId);if(!old)return;
  const other=[...touch.values()].find(t=>t.pointerId!==e.pointerId);
  if(other){
    const dist=t=>Math.hypot(t.clientX-other.clientX,t.clientY-other.clientY);
    const ratio=dist(e)/(dist(old)||1);
    zoom*=ratio;pan=pan.map(x=>x*ratio);
    // the midpoint of the two fingers moves by half of this finger's movement
    pan[0]+=(e.clientX-old.clientX)/cv.clientWidth;
    pan[1]-=(e.clientY-old.clientY)/cv.clientHeight;
    touch.set(e.pointerId,e);
    scheduleFrame();
  }else if(multi){
    touch.set(e.pointerId,e); // one finger left after a two-finger gesture: ignore
  }else if(isFullscreen){
    yaw+=(e.clientX-old.clientX)*.01;
    pitch=Math.max(-1.5,Math.min(1.5,pitch+(e.clientY-old.clientY)*.01));
    touch.set(e.pointerId,e);
    scheduleFrame();
  }else if(mode===3&&dragTarget==="bone"&&selBone){
    const dx=e.clientX-downPos[0],dy=e.clientY-downPos[1];
    if(poseMode==="ik"&&IK_CHAINS[selBone]){
      const wDelta=screenDeltaToWorld(dx,dy);
      const goal=vAdd(ikStartWorld,wDelta);
      touch.set(e.pointerId,e);
      const hasPinned=pinFoot.L||pinFoot.R;
      const rootUpdate=(weightFollow||IK_CHAINS[selBone].isHip||hasPinned)?null:(IK_CHAINS[selBone].root||IK_CHAINS[selBone].chain?.[0]||null);
      scheduleFrame(rootUpdate,true,{bone:selBone,goal,rest:ikRestEnd});
    }else{
      const r=turns[selBone]||(turns[selBone]=[0,0,0]);
      const spd=0.012;
      if(poseAxis==="xy"){
        r[0]=Math.max(-Math.PI,Math.min(Math.PI,startRot[0]+dy*spd));
        r[2]=Math.max(-Math.PI,Math.min(Math.PI,startRot[2]+dx*spd));
      }else{
        const idx={x:0,y:1,z:2}[poseAxis];
        r[idx]=Math.max(-Math.PI,Math.min(Math.PI,startRot[idx]+(dx-dy)*spd));
      }
      touch.set(e.pointerId,e);
      scheduleFrame(selBone,true);
    }
  }else if(mode===2){
    pan[0]+=(e.clientX-old.clientX)*2/cv.clientWidth;
    pan[1]-=(e.clientY-old.clientY)*2/cv.clientHeight;
    touch.set(e.pointerId,e);
    scheduleFrame();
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
    touch.set(e.pointerId,e);
    scheduleFrame();
  }else{
    yaw+=(e.clientX-old.clientX)*.01;
    pitch=Math.max(-1.5,Math.min(1.5,pitch+(e.clientY-old.clientY)*.01));
    touch.set(e.pointerId,e);
    scheduleFrame();
  }
};

let drag=[0,0,0],snap=0,skel=null,turns={};
function picked(){const t=parts.filter(p=>p.pick);return (t.length?t:sel?[sel]:[]).filter(p=>!p.lock);}
const bar=document.querySelector(".toolbar");
const snapBtn=button("Snap: ปิด",()=>{snap={0:0.5,0.5:1,1:5,5:0}[snap];snapBtn.textContent="Snap: "+(snap||"ปิด");});
bar.append(snapBtn,button("แกนกลาง = ชิ้นที่ติ๊ก",()=>{
  const lo=[1e9,1e9,1e9],hi=[-1e9,-1e9,-1e9];
  for(const pt of picked()){
    const off=posOf(pt);
    for(const m of pt.meshes){
      const v=m.vF32;
      for(let i=0;i<v.length;i+=3){
        for(let k=0;k<3;k++){const x=v[i+k]+off[k];if(x<lo[k])lo[k]=x;if(x>hi[k])hi[k]=x;}
      }
    }
  }
  if(lo[0]<=hi[0]){view.c=lo.map((x,k)=>(x+hi[k])/2);pan=[0,0];}
}));
const dot=document.createElement("div");
dot.style.cssText="position:absolute;width:12px;height:12px;margin:-6px;border:2px solid #fd5;border-radius:50%;pointer-events:none;z-index:2";
cv.parentElement.style.position="relative";cv.parentElement.append(dot);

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
      elPin.style.cssText="position:absolute;transform:translate(-50%,-50%);border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:9px;font-weight:bold;color:#0f172a";
      pinLayer.append(elPin);
      pinMap.set(name,elPin);
    }
    const off=boneOff[name]||[0,0,0];
    const p=projectPoint([pos[0]+off[0],pos[1]+off[1],pos[2]+off[2]]);
    const isSel=name===selBone;
    const ikCfg=poseMode==="ik"?IK_CHAINS[name]:null;
    const isFootPinned=(name===FOOT_L&&pinFoot.L)||(name===FOOT_R&&pinFoot.R);
    const isEdited=!!turns[name]&&turns[name].some(v=>Math.abs(v)>0.005);
    const sz=ikCfg?(isSel?22:isFootPinned?18:15):(isSel?18:isEdited?12:10);
    elPin.style.left=p.x+"px";
    elPin.style.top=p.y+"px";
    elPin.style.width=sz+"px";
    elPin.style.height=sz+"px";
    elPin.textContent=ikCfg&&isFootPinned?"⚓":"";
    if(ikCfg){
      elPin.style.background=isSel?"rgba(255,255,255,0.95)":ikCfg.pinColor;
      elPin.style.border=isFootPinned?"2.5px solid #fef08a":(isSel?`3px solid ${ikCfg.pinColor}`:"2px solid #0f172a");
      elPin.style.boxShadow=isFootPinned?"0 0 8px #facc15":(isSel?`0 0 12px ${ikCfg.pinColor}`:"0 1px 4px rgba(0,0,0,0.6)");
    }else{
      elPin.style.background=isSel?"rgba(0,229,255,0.85)":isEdited?"rgba(255,196,0,0.8)":"rgba(255,255,255,0.45)";
      elPin.style.border=isSel?"2px solid #fff":"1.5px solid #11151c";
      elPin.style.boxShadow=isSel?"0 0 10px #00e5ff":"none";
    }
    elPin.style.zIndex=isSel?"10":"1";
  }
  for(const [name,elPin] of pinMap.entries()){
    if(!active.has(name)){elPin.remove();pinMap.delete(name);}
  }
}

const inv=m=>{const R=[0,3,6,1,4,7,2,5,8].map(i=>m.R[i]);return{R,t:rot(R,m.t).map(x=>-x/m.s),s:1/m.s};};
function euler([x,y,z]){
  const turn=(i,a)=>{const R=[1,0,0,0,1,0,0,0,1],j=(i+1)%3,k=(i+2)%3,c=Math.cos(a),s=Math.sin(a);
    R[j*4]=R[k*4]=c;R[j*3+k]=-s;R[k*3+j]=s;return{R,t:[0,0,0],s:1};};
  return mul(turn(2,z),mul(turn(1,y),turn(0,x))).R;
}

let cachedJ=null;
function invalidateJoints(){cachedJ=null;}
function joints(){
  if(cachedJ)return cachedJ;
  const J={};boneOff={};
  for(const pt of parts)for(const m of pt.meshes){
    if(!m.bones.length)continue;
    const toModel=mul(m.bones[0].world,m.bones[0].x);
    for(const b of m.bones)if(!J[b.name]){
      J[b.name]=apply(toModel,inv(b.x).t).map((x,k)=>x+pt.auto[k]);
      boneOff[b.name]=pt.off;
    }
  }
  return cachedJ=J;
}

function getDelta(n,J,done){
  if(!n||!skel[n])return I;
  if(done&&done[n])return done[n];
  let d=getDelta(skel[n].parent,J,done);
  if(n==="NPC Pelvis [Pelv]"&&(hipOffset[0]||hipOffset[1]||hipOffset[2])){
    d=mul(d,{R:[1,0,0,0,1,0,0,0,1],t:hipOffset,s:1});
  }
  if(turns[n]&&J[n]){
    const R=euler(turns[n]),r=rot(R,J[n]);
    d=mul(d,{R,t:J[n].map((x,k)=>x-r[k]),s:1});
  }
  if(done)done[n]=d;
  return d;
}

function isDescendantOf(name,rootBone){
  let cur=name;
  while(cur&&skel[cur]){
    if(cur===rootBone)return true;
    cur=skel[cur].parent;
  }
  return false;
}

function pose(changedBone){
  if(!skel)return;
  const J=joints(),done={};
  const delta=n=>getDelta(n,J,done);

  posedJ={};
  for(const n of Object.keys(J))if(skel[n])posedJ[n]=apply(delta(skel[n].parent),J[n]);

  let affected=null;
  if(changedBone){
    affected=new Set();
    for(const n of Object.keys(skel))if(isDescendantOf(n,changedBone))affected.add(n);
  }

  for(const pt of parts){
    const ax=pt.auto[0],ay=pt.auto[1],az=pt.auto[2];
    for(const m of pt.meshes){
      if(!m.bones.length)continue;
      if(affected){
        let hit=false;
        for(const b of m.bones)if(affected.has(b.name)){hit=true;break;}
        if(!hit)continue;
      }
      const nv=m.baseF32.length/3;
      if(!m.sumF32)m.sumF32=new Float32Array(nv*4);
      const sum=m.sumF32,base=m.baseF32,out=m.vF32;
      sum.fill(0);

      for(const b of m.bones){
        const d=delta(b.name);
        const R=d.R,t=d.t,s=d.s;
        const r0=R[0]*s,r1=R[1]*s,r2=R[2]*s;
        const r3=R[3]*s,r4=R[4]*s,r5=R[5]*s;
        const r6=R[6]*s,r7=R[7]*s,r8=R[8]*s;
        const tx=t[0],ty=t[1],tz=t[2];
        const idx=b.idx,wArr=b.w;
        for(let j=0,len=idx.length;j<len;j++){
          const vi=idx[j],w=wArr[j];
          const k=vi*3,sk=vi*4;
          const vx=base[k]+ax,vy=base[k+1]+ay,vz=base[k+2]+az;
          sum[sk]  +=(r0*vx+r1*vy+r2*vz+tx)*w;
          sum[sk+1]+=(r3*vx+r4*vy+r5*vz+ty)*w;
          sum[sk+2]+=(r6*vx+r7*vy+r8*vz+tz)*w;
          sum[sk+3]+=w;
        }
      }
      for(let i=0;i<nv;i++){
        const k=i*3,sk=i*4,w=sum[sk+3];
        if(w>0){
          const invW=1/w;
          out[k]  =sum[sk]*invW-ax;
          out[k+1]=sum[sk+1]*invW-ay;
          out[k+2]=sum[sk+2]*invW-az;
        }else{
          out[k]=base[k];out[k+1]=base[k+1];out[k+2]=base[k+2];
        }
      }
      fill(m);
    }
  }
}function listBones(){
  if(!skel)return;
  invalidateJoints();
  const names=Object.keys(joints()).filter(n=>skel[n]).sort(),old=selBone||boneSel.value;
  boneSel.textContent="";
  for(const n of names)boneSel.add(new Option(BONE_LABELS[n]||n.replace(/^NPC\s+/,""),n));
  if(names.includes(old)){boneSel.value=old;selBone=old;}
  else if(names.length){
    const def=names.includes("NPC R Hand [RHnd]")?"NPC R Hand [RHnd]":names[0];
    selBone=def;boneSel.value=def;
  }
  syncPoserUI();
}

// Floating Poser Quick-Control Bar right under the viewer
const poserHud=document.createElement("div");
poserHud.className="panel";
poserHud.hidden=true;
poserHud.style.cssText="margin:8px 10px;padding:10px 12px;border:1px solid #3c5475;background:#1a2433";
const hudTitle=document.createElement("div");
hudTitle.style.cssText="font-size:13px;font-weight:bold;color:#67e8f9;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center";
const hudAngles=document.createElement("span");
hudAngles.style.cssText="font-size:11px;color:#9cabc0;font-weight:normal";
const hudName=document.createElement("span");
hudTitle.append(hudName,hudAngles);

const hudRowMode=document.createElement("div");
hudRowMode.style.cssText="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px";

const ikModeBtn=document.createElement("button");
ikModeBtn.textContent="ระบบ: ลากจุด IK";
ikModeBtn.style.cssText="padding:7px 10px;font-size:12px;flex:1;font-weight:bold";
ikModeBtn.onclick=()=>{
  poseMode="ik";
  if(selBone&&!IK_CHAINS[selBone]&&BONE_TO_IK[selBone])selBone=BONE_TO_IK[selBone];
  syncPoserUI();draw();
};

const fkModeBtn=document.createElement("button");
fkModeBtn.textContent="ระบบ: ดัดทีละข้อ (FK)";
fkModeBtn.style.cssText="padding:7px 10px;font-size:12px;flex:1";
fkModeBtn.onclick=()=>{poseMode="fk";syncPoserUI();draw();};

const weightBtn=document.createElement("button");
weightBtn.style.cssText="padding:7px 10px;font-size:12px;flex:1";
weightBtn.onclick=()=>{weightFollow=!weightFollow;syncPoserUI();};

hudRowMode.append(ikModeBtn,fkModeBtn,weightBtn);

const hudRowFootPin=document.createElement("div");
hudRowFootPin.style.cssText="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px";

const pinLeftFootBtn=document.createElement("button");
pinLeftFootBtn.style.cssText="padding:7px 10px;font-size:12px;flex:1";
pinLeftFootBtn.onclick=()=>{
  pinFoot.L=!pinFoot.L;
  if(pinFoot.L){
    const J=joints();
    pinnedFootPos.L=[...(posedJ[FOOT_L]||J[FOOT_L]||[0,0,0])];
  }else{
    pinnedFootPos.L=null;
  }
  syncPoserUI();draw();
};

const pinRightFootBtn=document.createElement("button");
pinRightFootBtn.style.cssText="padding:7px 10px;font-size:12px;flex:1";
pinRightFootBtn.onclick=()=>{
  pinFoot.R=!pinFoot.R;
  if(pinFoot.R){
    const J=joints();
    pinnedFootPos.R=[...(posedJ[FOOT_R]||J[FOOT_R]||[0,0,0])];
  }else{
    pinnedFootPos.R=null;
  }
  syncPoserUI();draw();
};

hudRowFootPin.append(pinLeftFootBtn,pinRightFootBtn);

const hudRow1=document.createElement("div");
hudRow1.style.cssText="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px";
const axisBtns=[["xy","ลากอิสระ (XY)"],["x","แกน X"],["y","แกน Y"],["z","แกน Z"]].map(([ax,txt])=>{
  const b=document.createElement("button");
  b.textContent=txt;
  b.style.cssText="padding:7px 10px;font-size:12px;flex:1";
  b.onclick=()=>{poseAxis=ax;syncPoserUI();};
  hudRow1.append(b);
  return[ax,b];
});

const hudRow2=document.createElement("div");
hudRow2.style.cssText="display:flex;gap:6px;flex-wrap:wrap";
const pinToggleBtn=document.createElement("button");
pinToggleBtn.style.cssText="padding:7px 10px;font-size:12px";
pinToggleBtn.onclick=()=>{showPins=!showPins;toolbarPinBtn.textContent="จุดควบคุม: "+(showPins?"เปิด":"ปิด");syncPoserUI();draw();};

const filterToggleBtn=document.createElement("button");
filterToggleBtn.style.cssText="padding:7px 10px;font-size:12px";
filterToggleBtn.onclick=()=>{showAllBones=!showAllBones;syncPoserUI();draw();};

const undoBtn=document.createElement("button");
undoBtn.textContent="ย้อนกลับ";
undoBtn.style.cssText="padding:7px 10px;font-size:12px;background:#475569";
undoBtn.onclick=()=>{
  if(!poseUndo.length)return;
  const st=JSON.parse(poseUndo.pop());
  turns=st.turns||st;
  hipOffset=st.hipOffset||[0,0,0];
  if(st.pinFoot)pinFoot=st.pinFoot;
  if(st.pinnedFootPos)pinnedFootPos=st.pinnedFootPos;
  pose();showRot();syncPoserUI();draw();
};

const resetOneBtn=document.createElement("button");
resetOneBtn.textContent="คืนส่วนนี้";
resetOneBtn.style.cssText="padding:7px 10px;font-size:12px;background:#854d0e";
resetOneBtn.onclick=()=>{
  if(!selBone)return;
  poseUndo.push(JSON.stringify({turns,hipOffset,pinFoot,pinnedFootPos}));
  const cfg=IK_CHAINS[selBone];
  if(poseMode==="ik"&&cfg){
    if(cfg.isHip){hipOffset=[0,0,0];delete turns["NPC Pelvis [Pelv]"];delete turns["NPC Spine1 [Spn1]"];}
    else if(cfg.chain){for(const b of cfg.chain)delete turns[b];}
    else{
      delete turns[cfg.root];delete turns[cfg.mid];delete turns[cfg.end];
      if(selBone===FOOT_L)pinnedFootPos.L=null;
      if(selBone===FOOT_R)pinnedFootPos.R=null;
    }
  }else{
    delete turns[selBone];
  }
  pose();
  if(selBone===FOOT_L&&pinFoot.L)pinnedFootPos.L=[...(posedJ[FOOT_L]||[0,0,0])];
  if(selBone===FOOT_R&&pinFoot.R)pinnedFootPos.R=[...(posedJ[FOOT_R]||[0,0,0])];
  showRot();syncPoserUI();draw();
};

const resetAllBtn=document.createElement("button");
resetAllBtn.textContent="คืนทั้งตัว";
resetAllBtn.style.cssText="padding:7px 10px;font-size:12px;background:#991b1b";
resetAllBtn.onclick=()=>{
  poseUndo.push(JSON.stringify({turns,hipOffset,pinFoot,pinnedFootPos}));
  turns={};hipOffset=[0,0,0];pinnedFootPos={L:null,R:null};
  pose();
  capturePinnedFeet();
  showRot();syncPoserUI();draw();
};

hudRow2.append(pinToggleBtn,filterToggleBtn,undoBtn,resetOneBtn,resetAllBtn);
poserHud.append(hudTitle,hudRowMode,hudRowFootPin,hudRow1,hudRow2);
cv.parentElement.after(poserHud);

function syncPoserUI(){
  if(!skel)return;
  hudName.textContent=selBone?"🦴 "+prettyBone(selBone):"👆 จิ้มที่มือ เท้า หัว หรือสะโพกเพื่อดึงท่า";
  const r=turns[selBone]||[0,0,0];
  hudAngles.textContent=poseMode==="ik"
    ?"ลากจุดสีบนตัวละครได้เลย"
    :`X:${Math.round(r[0]*180/Math.PI)}° Y:${Math.round(r[1]*180/Math.PI)}° Z:${Math.round(r[2]*180/Math.PI)}°`;
  ikModeBtn.style.background=poseMode==="ik"?"#059669":"#315d88";
  fkModeBtn.style.background=poseMode==="fk"?"#0284c7":"#315d88";
  weightBtn.textContent="ถ่ายน้ำหนัก: "+(weightFollow?"เปิด":"ปิด");
  weightBtn.style.background=weightFollow?"#0d9488":"#475569";
  weightBtn.style.display=poseMode==="ik"?"inline-block":"none";

  hudRowFootPin.style.display=poseMode==="ik"?"flex":"none";
  pinLeftFootBtn.textContent=(pinFoot.L?"⚓ ล็อกเท้าซ้าย: เปิด":"🔓 ล็อกเท้าซ้าย: ปิด");
  pinLeftFootBtn.style.background=pinFoot.L?"#15803d":"#475569";
  pinRightFootBtn.textContent=(pinFoot.R?"⚓ ล็อกเท้าขวา: เปิด":"🔓 ล็อกเท้าขวา: ปิด");
  pinRightFootBtn.style.background=pinFoot.R?"#15803d":"#475569";

  hudRow1.style.display=poseMode==="fk"?"flex":"none";
  for(const[ax,b]of axisBtns)b.style.background=poseAxis===ax?"#0284c7":"#315d88";
  pinToggleBtn.textContent="จุดควบคุม: "+(showPins?"เปิด":"ปิด");
  toolbarPinBtn.textContent="จุดควบคุม: "+(showPins?"เปิด":"ปิด");
  filterToggleBtn.style.display=poseMode==="fk"?"inline-block":"none";
  filterToggleBtn.textContent=showAllBones?"แสดง: ทุกข้อ":"แสดง: ข้อหลัก";
}

const panel=document.createElement("div");panel.className="panel";panel.hidden=true;
poserHud.after(panel);
const boneSel=document.createElement("select");boneSel.style.width="100%";boneSel.style.padding="8px";boneSel.style.marginBottom="8px";
const sliders=["X","Y","Z"].map((axis,i)=>{
  const l=document.createElement("label"),s=document.createElement("input");
  s.type="range";s.min=-180;s.max=180;s.value=0;s.style.width="90%";
  s.oninput=()=>{
    selBone=boneSel.value;
    const r=turns[selBone]||(turns[selBone]=[0,0,0]);
    r[i]=s.value*Math.PI/180;
    scheduleFrame(selBone,true);
  };
  l.style.display="block";l.append(axis+" ",s);return{l,s};
});
const showRot=()=>sliders.forEach((x,i)=>x.s.value=((turns[selBone||boneSel.value]||[])[i]||0)*180/Math.PI);
boneSel.onchange=()=>{selBone=boneSel.value;showRot();syncPoserUI();draw();};
panel.append(boneSel,...sliders.map(x=>x.l));

const skelInput=document.createElement("input");
skelInput.type="file";skelInput.accept=".nif";skelInput.hidden=true;document.body.append(skelInput);
skelInput.onchange=async()=>{
  const file=skelInput.files[0];if(!file)return;
  try{
    const nodes=parseNIF(await file.arrayBuffer()).nodes;
    if(!nodes.some(n=>n.name.startsWith("NPC ")))throw Error("ไฟล์นี้ไม่ใช่ skeleton ของ Skyrim");
    skel=Object.fromEntries(nodes.map(n=>[n.name,n]));turns={};hipOffset=[0,0,0];pinnedFootPos={L:null,R:null};poseUndo=[];
    poserHud.hidden=false;panel.hidden=false;
    mode=3;
    invalidateJoints();pose();capturePinnedFeet();align();fit();refresh();
  }catch(e){el("info").textContent=file.name+": "+e.message;}
  skelInput.value="";
};
bar.append(button("ใส่ Skeleton",()=>skelInput.click()));

// lighting
const LIGHT={h:20,v:25,power:70,amb:35,warm:0};
let light={...LIGHT};
const lightPanel=document.createElement("div");lightPanel.className="panel";
lightPanel.innerHTML="<h3>แสง</h3>";
const lightSliders=[["h","ซ้าย-ขวา",-180,180],["v","สูง-ต่ำ",-90,90],["power","ความสว่าง",0,150],["amb","แสงรอบข้าง",0,100],["warm","โทนเย็น-อุ่น",-30,30]].map(([key,text,min,max])=>{
  const l=document.createElement("label"),x=document.createElement("input");
  x.type="range";x.min=min;x.max=max;x.value=light[key];x.style.width="100%";
  x.oninput=()=>{light[key]=+x.value;scheduleFrame();};
  l.style.display="block";l.append(text,x);lightPanel.append(l);return[key,x];
});
lightPanel.append(button("คืนค่าแสง",()=>{light={...LIGHT};for(const[k,x]of lightSliders)x.value=light[k];}));
panel.after(lightPanel);

// automatic textures (PATCHED)
let autoOn=true,autoCache={},autoTried=new Set();
try{autoOn=localStorage.getItem("autoTex")!=="0";}catch(e){}
const autoBtn=button("",()=>{
  autoOn=!autoOn;
  try{localStorage.setItem("autoTex",autoOn?"1":"0");}catch(e){}
  if(autoOn){autoCache={};autoTried.clear();autoTex();}
  else for(const pt of parts)for(const m of pt.meshes)if(m.fromAuto){m.tex=null;m.fromAuto=false;}
  label();
});
const label=()=>autoBtn.textContent="Texture อัตโนมัติ: "+(autoOn?"เปิด":"ปิด");
label();bar.append(autoBtn);

// ===== ปุ่มซ่อนจุดกลางจอ (ค่าเริ่มต้น: ปิด) =====
let showDot=false;
dot.style.display="none";
const dotBtn=button("จุดกลาง: ปิด",()=>{
  showDot=!showDot;
  dot.style.display=showDot?"block":"none";
  dotBtn.textContent="จุดกลาง: "+(showDot?"เปิด":"ปิด");
});
bar.append(dotBtn);

// ===== ปุ่มเปิด/ปิดจุดควบคุมข้อต่อ (ภาพที่ 2) =====
const toolbarPinBtn=button("จุดควบคุม: เปิด",()=>{
  showPins=!showPins;
  toolbarPinBtn.textContent="จุดควบคุม: "+(showPins?"เปิด":"ปิด");
  syncPoserUI();
  draw();
});
bar.append(toolbarPinBtn);

// ===== ปุ่มเปิด/ปิดไฮไลท์ชิ้นโมเดลที่เลือก =====
let showHighlight=true;
const hlBtn=button("ไฮไลท์: เปิด",()=>{
  showHighlight=!showHighlight;
  hlBtn.textContent="ไฮไลท์: "+(showHighlight?"เปิด":"ปิด");
  draw();
});
bar.append(hlBtn);

// ===== ปุ่มเต็มจอ (custom fullscreen) =====
let isFullscreen=false;
const fsBtn=button("เต็มจอ",()=>{
  isFullscreen=!isFullscreen;
  document.body.classList.toggle("fs-mode",isFullscreen);
  fsBtn.textContent=isFullscreen?"ออกเต็มจอ":"เต็มจอ";
  setTimeout(()=>{
    cv.width=Math.round(cv.clientWidth*devicePixelRatio);
    cv.height=Math.round(cv.clientHeight*devicePixelRatio);
    lastW=cv.width;lastH=cv.height;
    scheduleFrame();
  },50);
});
bar.append(fsBtn);

// ===== ปุ่มออกเต็มจอ (ลอยมุมขวาบน แสดงเฉพาะตอน fs-mode) =====
const fsExitBtn=document.createElement("button");
fsExitBtn.id="fsExitBtn";
fsExitBtn.textContent="✕";
fsExitBtn.setAttribute("aria-label","ออกเต็มจอ");
for(const[k,v]of Object.entries({left:"8px",right:"auto",top:"calc(env(safe-area-inset-top, 0px) + 8px)",bottom:"auto",width:"32px",height:"32px",padding:"0","font-size":"15px","border-radius":"0",background:"transparent",border:"none",outline:"none","box-shadow":"none","font-size":"20px"}))
  fsExitBtn.style.setProperty(k,v,"important");
// view-only: hide the joint pins and centre dot while full screen
const fsStyle=document.createElement("style");
fsStyle.textContent="body.fs-mode .fs-hide{display:none!important}";
document.body.append(fsStyle);
dot.classList.add("fs-hide");pinLayer.classList.add("fs-hide");
fsExitBtn.onclick=()=>{
  isFullscreen=false;
  document.body.classList.remove("fs-mode");
  fsBtn.textContent="เต็มจอ";
  setTimeout(()=>{
    cv.width=Math.round(cv.clientWidth*devicePixelRatio);
    cv.height=Math.round(cv.clientHeight*devicePixelRatio);
    lastW=cv.width;lastH=cv.height;
    scheduleFrame();
  },50);
};
document.body.append(fsExitBtn);
let autoBusy=false,autoAgain=false;
async function autoTex(){
  if(!autoOn||typeof Android==="undefined")return;
  if(autoBusy){autoAgain=true;return;}
  autoBusy=true;
  const missing=new Set(),failed=new Set();
  try{
    do{
      autoAgain=false;
      for(const pt of [...parts])for(const m of pt.meshes){
        if(!autoOn||m.tex||!m.path)continue;
        const key=m.path.replace(/\\/g,"/").toLowerCase();
        try{
          if(!autoCache[key]){
            el("info").textContent="กำลังโหลด texture: "+m.file;
            await new Promise(r=>setTimeout(r,30)); // let the message show
            const data=Android.readTexture(m.path);
            if(!data){missing.add(m.file);continue;}
            autoCache[key]=await loadTexture({name:m.file,
              arrayBuffer:async()=>Uint8Array.from(atob(data),c=>c.charCodeAt(0)).buffer});
          }
          if(autoOn&&!m.tex){m.tex=autoCache[key];m.fromAuto=true;}
        }catch(e){failed.add(m.file+" ("+e.message+")");}
      }
    }while(autoAgain);
  }finally{autoBusy=false;}
  refresh();
  if(missing.size)el("info").textContent+=" · ไม่พบ: "+[...missing].join(", ");
  if(failed.size)el("info").textContent+=" · เปิดไม่ได้: "+[...failed].join(", ");
}
// called by the app after a new texture folder is chosen
function autoReload(){
  autoCache={};
  for(const pt of parts)for(const m of pt.meshes)if(m.fromAuto){m.tex=null;m.fromAuto=false;}
  refresh();autoTex();
}

// ===== body sliders: weight _0/_1, BSD shape sliders, presets, NIF export =====
let weight=0,shape={},defs={},setXml=null,setFiles={};
const setSel=document.createElement("select");
const morphPanel=document.createElement("div");morphPanel.className="panel";lightPanel.after(morphPanel);
function prep(m){
  if(m.base0)return;
  m.base0=m.baseF32.slice();
  m.R=m.bones.length?mul(m.bones[0].world,m.bones[0].x):I;
  m.morphs={};
}
function rawDelta(m,i){
  const d=m.edit?[m.edit[i*3],m.edit[i*3+1],m.edit[i*3+2]]:[0,0,0];
  if(m.d1)for(let k=0;k<3;k++)d[k]+=m.d1[i*3+k]*weight/100;
  for(const n in m.morphs){
    const v=m.morphs[n].get(i),s=amount(n)/100;
    if(v&&s)for(let k=0;k<3;k++)d[k]+=v[k]*s;
  }
  return d;
}
function value(n){
  const d=defs[n];
  return shape[n]??(d?d.small+(d.big-d.small)*weight/100:0);
}
const amount=n=>defs[n]?.invert?100-value(n):value(n);
function pickSet(){
  const x=document.createElement("input");x.type="file";x.multiple=true;x.accept=".xml,.osp,.bsd";x.hidden=true;document.body.append(x);
  x.onchange=async()=>{
    try{
      for(const f of x.files){
        if(/\.(xml|osp)$/i.test(f.name))setXml=new DOMParser().parseFromString(await f.text(),"text/xml");
        else setFiles[f.name.toLowerCase()]=f;
      }
      if(!setXml)throw Error("เลือกไฟล์ .xml หรือ .osp ด้วย");
      setSel.textContent="";
      [...setXml.querySelectorAll("SliderSet")].forEach((e,i)=>setSel.add(new Option(e.getAttribute("name"),i)));
      await applySet();
    }catch(e){note(e.message);}
    x.remove();
  };
  x.click();
}
async function applySet(){
  const set=setXml.querySelectorAll("SliderSet")[setSel.value||0];
  const pt=sel;if(!pt)throw Error("แตะเลือกชิ้นส่วนก่อน");
  const m=pt.meshes.reduce((a,b)=>b.raw.length>a.raw.length?b:a);
  const base=set.querySelector("BaseShapeName"),target=base&&(base.getAttribute("target")||base.textContent.trim());
  const found=[],missing=[],bad=[];
  for(const sl of set.querySelectorAll("Slider")){
    if(sl.getAttribute("zap")==="true"||sl.getAttribute("uv")==="true")continue;
    for(const df of sl.querySelectorAll("datafile,Data")){
      if(target&&df.getAttribute("target")!==target)continue;
      const fileName=df.textContent.trim().split(/[\\/]/).pop(),file=setFiles[fileName.toLowerCase()];
      if(!file){missing.push(fileName);continue;}
      const diff=await readBSD(file);
      let top=0;for(const i of diff.keys())top=Math.max(top,i);
      if(top>=m.raw.length){bad.push(fileName);continue;}
      found.push([sl,diff]);
    }
  }
  if(bad.length>found.length)throw Error("SliderSet นี้ไม่ตรงกับ mesh ที่เลือก (ต้องใช้ nif ต้นแบบของชุด เช่น CalienteBody.nif)");
  if(!found.length)throw Error("ไม่พบไฟล์ .bsd ของชุดนี้ ให้เลือกพร้อมกับ .xml");
  prep(m);m.morphs={};shape={};defs={};m.d1=null;
  for(const[sl,diff]of found){
    const n=sl.getAttribute("name"),num=k=>+sl.getAttribute(k)||0;
    m.morphs[n]=diff;shape[n]=null;
    defs[n]={small:num("small"),big:num("big"),invert:sl.getAttribute("invert")==="true"};
  }
  renderMorphs();applyMorphs();
  note("โหลด "+found.length+" sliders"+(missing.length?" · ไม่พบไฟล์: "+missing.join(", "):"")+(bad.length?" · ข้ามไฟล์ที่ข้อมูลไม่ตรง: "+bad.join(", "):""));
}
setSel.onchange=()=>applySet().catch(e=>note(e.message));
function applyMorphs(){
  for(const pt of parts)for(const m of pt.meshes){
    if(!m.base0)continue;
    for(let i=0;i<m.raw.length;i++){
      const d=rot(m.R.R,rawDelta(m,i));
      for(let k=0;k<3;k++)m.baseF32[i*3+k]=m.base0[i*3+k]+d[k]*m.R.s;
    }
    m.vF32.set(m.baseF32);fill(m);
  }
  pose();draw();
}
const note=t=>el("info").textContent=t;
function pickFiles(accept,fn){
  const x=document.createElement("input");x.type="file";x.multiple=true;x.accept=accept;x.hidden=true;document.body.append(x);
  x.onchange=async()=>{for(const f of [...x.files]){try{await fn(f);}catch(e){note(f.name+": "+e.message);}}x.remove();renderMorphs();applyMorphs();};
  x.click();
}
async function addHighWeight(file){
  const want=file.name.toLowerCase().replace(/_1\.nif$/,"_0.nif");
  const pt=parts.find(p=>p.name.toLowerCase()===want);
  if(!pt)throw Error("ต้องเพิ่มไฟล์ "+want+" ก่อน");
  const high=parseNIF(await file.arrayBuffer());
  if(high.length!==pt.meshes.length||high.some((h,i)=>h.raw.length!==pt.meshes[i].raw.length))throw Error("จำนวน vertex ไม่ตรงกับไฟล์ _0");
  pt.meshes.forEach((m,i)=>{
    prep(m);m.d1=new Float32Array(m.raw.length*3);
    m.raw.forEach((v,j)=>{for(let k=0;k<3;k++)m.d1[j*3+k]=high[i].raw[j][k]-v[k];});
  });
}
async function readBSD(file){
  const d=new DataView(await file.arrayBuffer()),n=d.getUint32(0,true);
  if(d.byteLength!==4+n*16)throw Error(file.name+" ไม่ใช่ .bsd ที่รองรับ");
  const diff=new Map();
  for(let p=4;p<d.byteLength;p+=16)diff.set(d.getUint32(p,true),[4,8,12].map(o=>d.getFloat32(p+o,true)));
  return diff;
}
async function addBSD(file){
  const pt=sel;if(!pt)throw Error("แตะเลือกชิ้นส่วนก่อน");
  const diff=await readBSD(file);
  const m=pt.meshes.reduce((a,b)=>b.raw.length>a.raw.length?b:a);
  if([...diff.keys()].some(i=>i>=m.raw.length))throw Error("slider นี้ไม่ตรงกับ mesh ที่เลือก");
  const name=file.name.replace(/\.bsd$/i,"");delete defs[name];
  prep(m);m.morphs[name]=diff;shape[name]=shape[name]||0;
}
async function exportNIF(pt){
  const buf=await pt.src.arrayBuffer(),u=new Uint8Array(buf),d=new DataView(buf);
  for(const m of pt.meshes){
    if(!m.base0)continue;
    const n=m.raw.length,key=new Uint8Array(new Float32Array(m.raw.flat()).buffer);
    let at=-1;
    for(let i=u.indexOf(key[0]);i>=0&&at<0;i=u.indexOf(key[0],i+1)){
      let j=1;while(j<key.length&&u[i+j]===key[j])j++;
      if(j===key.length)at=i;
    }
    if(at<0)throw Error("หาตำแหน่ง vertex ในไฟล์ไม่พบ");
    const lo=[1e9,1e9,1e9],hi=[-1e9,-1e9,-1e9],out=m.raw.map((v,i)=>{const q=rawDelta(m,i);return v.map((x,k)=>x+q[k]);});
    out.forEach((v,i)=>v.forEach((x,k)=>{d.setFloat32(at+i*12+k*4,x,true);lo[k]=Math.min(lo[k],x);hi[k]=Math.max(hi[k],x);}));
    // refresh the bounding sphere that follows the normals
    let p=at+n*12;const flags=d.getUint16(p,true);p+=6;
    if(d.getUint8(p++)){
      const nr=normalsOf(out,m.tri);
      nr.forEach((v,i)=>v.forEach((x,k)=>d.setFloat32(p+i*12+k*4,x,true)));
      p+=n*12*(flags&0x1000?3:1);
    }
    const c=lo.map((x,k)=>(x+hi[k])/2);
    c.forEach((x,k)=>d.setFloat32(p+k*4,x,true));
    d.setFloat32(p+12,out.reduce((r,v)=>Math.max(r,Math.hypot(...v.map((x,k)=>x-c[k]))),0),true);
  }
  const final=patchNIF(u,pt);
  let bin="";for(let i=0;i<final.length;i+=32768)bin+=String.fromCharCode(...final.subarray(i,i+32768));
  Android.saveFile(pt.name,btoa(bin));
}
function presets(){try{return JSON.parse(localStorage.getItem("presets"))||{};}catch(e){return{};}}
function storePresets(p){try{localStorage.setItem("presets",JSON.stringify(p));}catch(e){note("บันทึก preset ไม่ได้");}}
function slider(text,value,fn){
  const l=document.createElement("label"),x=document.createElement("input");
  x.type="range";x.min=0;x.max=100;x.value=value;x.style.width="100%";l.style.display="block";
  const t=document.createElement("span");t.textContent=text+" "+value;
  x.oninput=()=>{t.textContent=text+" "+x.value;};
  x.onchange=()=>{fn(+x.value);applyMorphs();};
  l.append(t,x);return l;
}
function renderMorphs(){
  morphPanel.innerHTML="<h3>ปรับทรงตัว</h3>";
  const add=(...e)=>morphPanel.append(...e);
  add(button("เพิ่มไฟล์ _1",()=>pickFiles(".nif",addHighWeight)),button("เพิ่ม slider .bsd",()=>pickFiles(".bsd",addBSD)),
    button("โหลด SliderSet (.xml/.osp + .bsd)",pickSet),button("คืนค่าทรง",()=>{for(const n in shape)shape[n]=defs[n]?null:0;renderMorphs();applyMorphs();}),
    slider("น้ำหนักตัว",weight,v=>weight=v));
  if(setSel.options.length)add(setSel);
  for(const n in shape)add(slider(n,Math.round(value(n)),v=>shape[n]=v));
  const name=document.createElement("input"),list=document.createElement("select"),all=presets();
  name.placeholder="ชื่อ preset";
  for(const n in all)list.add(new Option(n));
  add(name,button("บันทึก",()=>{if(!name.value)return note("ใส่ชื่อ preset ก่อน");all[name.value]={weight,shape:{...shape}};storePresets(all);renderMorphs();}),
    list,button("เรียกใช้",()=>{const p=all[list.value];if(!p)return;weight=p.weight;Object.assign(shape,p.shape);renderMorphs();applyMorphs();}),
    button("ลบ preset",()=>{delete all[list.value];storePresets(all);renderMorphs();}),
    button("ส่งออก .nif (ชิ้นที่เลือก)",()=>{
      if(!sel||!sel.meshes.some(m=>m.base0))return note("ชิ้นที่เลือกยังไม่มีการปรับทรง");
      exportNIF(sel).catch(e=>note(e.message));
    }));
}
renderMorphs();

// ===== Havok .hkx (Skyrim LE, 32-bit) skeleton and spline animation reader =====
function parseHKX(buf){
  const d=new DataView(buf),u=new Uint8Array(buf);
  const U=p=>d.getUint32(p,true),F=p=>d.getFloat32(p,true);
  if(U(0)!==0x57e0e057||u[16]!==4)throw Error("รองรับเฉพาะ .hkx ของ Oldrim (32-bit)");
  const str=p=>{let s="";while(u[p])s+=String.fromCharCode(u[p++]);return s;};
  const sec=[];
  for(let i=0;i<U(20);i++){
    const h=64+i*48,s=U(h+20);
    sec.push({name:str(h),s,local:s+U(h+24),global:s+U(h+28),virt:s+U(h+32),exp:s+U(h+36)});
  }
  const ptr={},objs=[];
  for(const c of sec){
    for(let p=c.local;p+8<=c.global;p+=8)if(U(p)!==0xffffffff)ptr[c.s+U(p)]=c.s+U(p+4);
    for(let p=c.global;p+12<=c.virt;p+=12)if(U(p)!==0xffffffff)ptr[c.s+U(p)]=sec[U(p+4)].s+U(p+8);
    for(let p=c.virt;p+12<=c.exp;p+=12)if(U(p)!==0xffffffff)objs.push({at:c.s+U(p),cls:str(sec[U(p+4)].s+U(p+8))});
  }
  const list=(at,size,fn)=>Array.from({length:U(at+4)},(_,i)=>fn(ptr[at]+i*size));
  const out={};
  for(const{at,cls}of objs){
    if(cls==="hkaSkeleton"){
      const sk={
        parent:list(at+12,2,p=>d.getInt16(p,true)),
        names:list(at+24,8,p=>str(ptr[p])),
        ref:list(at+36,48,p=>({t:[F(p),F(p+4),F(p+8)],q:[F(p+16),F(p+20),F(p+24),F(p+28)],s:F(p+32)}))
      };
      if(!out.skeleton||sk.names.length>out.skeleton.names.length)out.skeleton=sk;
    }else if(cls==="hkaAnimationBinding"){
      out.binding=list(at+16,2,p=>d.getInt16(p,true));
    }else if(cls==="hkaSplineCompressedAnimation"){
      out.anim={duration:F(at+12),tracks:U(at+16),floats:U(at+20),frames:U(at+40),perBlock:U(at+48),
        maskSize:U(at+52),blocks:list(at+68,4,U),data:ptr[at+116],d,u};
    }
  }
  if(!out.skeleton&&!out.anim)throw Error("ไม่พบ skeleton หรืออนิเมชันแบบที่รองรับในไฟล์");
  return out;
}
// three stored quaternion components, the fourth is rebuilt
function quat3(v,shift,neg){
  let w=Math.sqrt(Math.max(0,1-v[0]*v[0]-v[1]*v[1]-v[2]*v[2]));
  v.splice(shift,0,neg?-w:w);return v;
}
function decodeBlocks(a){
  const{d,u}=a;
  return a.blocks.map(off=>{
    const start=a.data+off;let p=start+a.maskSize;
    const align=n=>{p=start+Math.ceil((p-start)/n)*n;};
    const f=()=>(p+=4,d.getFloat32(p-4,true));
    const spline=()=>{
      const n=d.getUint16(p,true),deg=u[p+2];p+=3;
      const knots=u.subarray(p,p+n+deg+2);p+=n+deg+2;
      return{n,deg,knots};
    };
    const vector=(flags,wide,def)=>{
      if(!(flags&0xf0)){
        const v=[0,1,2].map(i=>flags&(1<<i)?f():def);align(4);return{v};
      }
      const c=spline();align(4);
      // read axis by axis: a moving axis stores min/max, a still one stores its value
      const range=[],fixed=[];
      for(let i=0;i<3;i++){
        if(flags&(16<<i))range[i]=[f(),f()];
        else fixed[i]=flags&(1<<i)?f():def;
      }
      c.points=[];
      for(let k=0;k<=c.n;k++)c.points.push([0,1,2].map(i=>{
        const r=range[i];
        if(!r)return fixed[i];
        let x;if(wide){x=d.getUint16(p,true)/65535;p+=2;}else x=u[p++]/255;
        return r[0]+(r[1]-r[0])*x;
      }));
      align(4);return c;
    };
    const quat=type=>{
      if(type===1){
        const lo=d.getUint32(p,true),hi=u[p+4];p+=5;
        const vals=[lo&4095,(lo>>>12)&4095,(lo>>>24)|((hi&15)<<8)].map(x=>(x-2047)*0.000345436);
        return quat3(vals,(hi>>4)&3,(hi>>6)&1);
      }
      if(type===2){
        const x=[0,2,4].map(o=>d.getUint16(p+o,true));p+=6;
        return quat3(x.map(n=>((n&0x7fff)-16383)*0.000043161),((x[1]>>14)&2)|(x[0]>>15),x[2]>>15);
      }
      throw Error("การบีบอัด rotation แบบนี้ยังไม่รองรับ ("+type+")");
    };
    const rotation=(flags,type)=>{
      if(flags&0xf0){
        const c=spline();if(type===2)align(2);
        c.points=[];for(let k=0;k<=c.n;k++)c.points.push(quat(type));
        align(4);return c;
      }
      const v=flags&15?quat(type):[0,0,0,1];align(4);return{v};
    };
    return Array.from({length:a.tracks},(_,i)=>{
      const m=start+i*4,q=u[m];
      const t=vector(u[m+1],(q&3)===1,0),r=rotation(u[m+2],(q>>2)&15),s=vector(u[m+3],(q>>6)===1,1);
      return{t,r,s};
    });
  });
}
function sample(c,x){ // B-spline (de Boor)
  if(c.v)return c.v;
  const{n,deg,knots:k,points}=c;
  let span=deg;while(span<n&&x>=k[span+1])span++;
  const P=[];for(let j=0;j<=deg;j++)P.push(points[span-deg+j].slice());
  for(let r=1;r<=deg;r++)for(let j=deg;j>=r;j--){
    const i=span-deg+j,den=k[i+deg-r+1]-k[i],w=den?(x-k[i])/den:0;
    P[j]=P[j].map((v,c2)=>(1-w)*P[j-1][c2]+w*v);
  }
  return P[deg];
}
function qsMatrix({t,q,s}){
  const l=Math.hypot(...q)||1,[x,y,z,w]=q.map(v=>v/l);
  return{t,s,R:[1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w),
    2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w),
    2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y)]};
}
// world transform of every bone at a frame
function hkxWorlds(skel,clip,frame){
  const a=clip.anim,step=a.perBlock-1;
  const b=Math.min(clip.blocks.length-1,Math.floor(frame/step)),x=frame-b*step;
  const local=skel.ref.slice();
  clip.blocks[b].forEach((tr,i)=>{
    const bone=clip.binding&&clip.binding.length?clip.binding[i]:i;
    if(bone>=0&&bone<local.length)local[bone]={t:sample(tr.t,x),q:sample(tr.r,x),s:1}; // Skyrim ignores scale in animations
  });
  const com=skel.names.indexOf("NPC COM [COM ]");
  const track=clip.binding&&clip.binding.length?clip.binding.indexOf(com):com;
  if(track>=0&&a.frames>1){
    const at=g=>{const k=Math.min(clip.blocks.length-1,Math.floor(g/step));return sample(clip.blocks[k][track].t,g-k*step);};
    const first=at(0),last=at(a.frames-1),part=frame/(a.frames-1);
    local[com]={...local[com],t:local[com].t.map((v,k)=>k<2?v-(last[k]-first[k])*part:v)};
  }
  const world=[],get=i=>world[i]||(world[i]=skel.parent[i]<0?qsMatrix(local[i]):mul(get(skel.parent[i]),qsMatrix(local[i])));
  return Object.fromEntries(skel.names.map((n,i)=>[n,get(i)]));
}

// ===== animation player =====
const anim={skel:null,clips:{},name:"",frame:0,speed:1,playing:false,active:false,last:0};
function showFrame(){
  const clip=anim.clips[anim.name];if(!clip||!anim.skel)return;
  const W=hkxWorlds(anim.skel,clip,anim.frame);anim.active=true;
  for(const pt of parts)for(const m of pt.meshes){
    const known=m.bones.find(b=>W[b.name]);if(!known)continue;
    if(!m.rawF32||m.rawFor!==weight+JSON.stringify(shape)){ // includes body sliders
      m.rawF32=new Float32Array(m.raw.length*3);m.rawFor=weight+JSON.stringify(shape);
      m.raw.forEach((v,i)=>{const d=m.base0?rawDelta(m,i):[0,0,0];for(let k=0;k<3;k++)m.rawF32[i*3+k]=v[k]+d[k];});
    }
    const n=m.raw.length,r=m.rawF32,sum=m.animSum||(m.animSum=new Float32Array(n*4));sum.fill(0);
    for(const b of m.bones){
      const use=W[b.name]?b:known; // extra bones (hair etc.) follow a known one
      const{R,t,s}=mul(W[use.name],use.x);
      for(let j=0;j<b.idx.length;j++){
        const i=b.idx[j],w=b.w[j],x=r[i*3]*s,y=r[i*3+1]*s,z=r[i*3+2]*s,a=i*4;
        sum[a]+=(R[0]*x+R[1]*y+R[2]*z+t[0])*w;
        sum[a+1]+=(R[3]*x+R[4]*y+R[5]*z+t[1])*w;
        sum[a+2]+=(R[6]*x+R[7]*y+R[8]*z+t[2])*w;
        sum[a+3]+=w;
      }
    }
    for(let i=0;i<n;i++){const w=sum[i*4+3];if(w>0)for(let k=0;k<3;k++)m.vF32[i*3+k]=sum[i*4+k]/w-pt.auto[k];}
    fill(m);
  }
  draw();pinLayer.style.display="none";
}
function tick(now){
  if(!anim.playing)return;
  const a=anim.clips[anim.name].anim,last=a.frames-1;
  const fps=a.duration>0?last/a.duration:30;
  anim.frame=(anim.frame+Math.max(0,Math.min(0.1,(now-anim.last)/1000))*fps*anim.speed)%Math.max(last,1);
  anim.last=now;frameBar.value=anim.frame;showFrame();
  requestAnimationFrame(tick);
}
function play(on){
  if(on&&!(anim.skel&&anim.clips[anim.name]))return note("โหลด skeleton_female.hkx และไฟล์อนิเมชันก่อน");
  if(on&&!parts.length)return note("เพิ่มชิ้นส่วน .nif ก่อน");
  const was=anim.playing;anim.playing=on;playBtn.textContent=on?"⏸ หยุดชั่วคราว":"▶ เล่น";
  if(on&&!was){anim.last=performance.now();requestAnimationFrame(tick);}
}
function stopAnim(){
  play(false);if(!anim.active)return;anim.active=false;anim.frame=0;frameBar.value=0;
  for(const pt of parts)for(const m of pt.meshes){m.vF32.set(m.baseF32);fill(m);}
  pose();draw();
}
const animPanel=document.createElement("div");animPanel.className="panel";morphPanel.after(animPanel);
animPanel.innerHTML="<h3>อนิเมชัน (.hkx)</h3>";
const clipSel=document.createElement("select"),frameBar=document.createElement("input"),speedSel=document.createElement("select");
function chooseClip(){
  anim.name=clipSel.value;anim.frame=0;
  const c=anim.clips[anim.name];if(c){frameBar.max=c.anim.frames-1;frameBar.value=0;}
}
clipSel.onchange=()=>{chooseClip();if(anim.active)showFrame();};
frameBar.type="range";frameBar.min=0;frameBar.max=0;frameBar.value=0;frameBar.style.width="100%";
frameBar.oninput=()=>{play(false);anim.frame=+frameBar.value;showFrame();};
for(const v of [0.25,0.5,1,1.5,2])speedSel.add(new Option("ความเร็ว "+v+"x",v));
speedSel.value=1;speedSel.onchange=()=>anim.speed=+speedSel.value;
const playBtn=button("▶ เล่น",()=>play(!anim.playing));
async function addHKX(file){
  const h=parseHKX(await file.arrayBuffer());
  if(h.anim){
    h.blocks=decodeBlocks(h.anim);
    if(!(file.name in anim.clips))clipSel.add(new Option(file.name,file.name));
    anim.clips[file.name]=h;
    if(!anim.name){clipSel.value=file.name;chooseClip();}
  }else if(h.skeleton){anim.skel=h.skeleton;}
}
animPanel.append(button("โหลด .hkx (skeleton + ท่า)",()=>{
  const x=document.createElement("input");x.type="file";x.multiple=true;x.accept=".hkx";x.hidden=true;document.body.append(x);
  x.onchange=async()=>{
    const errors=[];
    for(const f of [...x.files]){try{await addHKX(f);}catch(e){errors.push(f.name+": "+e.message);}}
    x.remove();
    note(errors.join(" | ")||(anim.skel?"โหลดแล้ว "+Object.keys(anim.clips).length+" ท่า":"ยังไม่ได้เลือก skeleton_female.hkx"));
  };
  x.click();
}),clipSel,playBtn,button("■ กลับท่าเดิม",stopAnim),speedSel,frameBar);

// ===== outfit editing: brush, mask, conform, fix clipping, transform =====
function normalsOf(v,tri){ // smooth normals, shared across vertices at the same position
  const key=v.map(p=>p.map(x=>x.toFixed(3)).join()),sum={};
  for(let i=0;i<tri.length;i+=3){
    const[a,b,c]=[v[tri[i]],v[tri[i+1]],v[tri[i+2]]],e=b.map((x,k)=>x-a[k]),g=c.map((x,k)=>x-a[k]);
    const n=[e[1]*g[2]-e[2]*g[1],e[2]*g[0]-e[0]*g[2],e[0]*g[1]-e[1]*g[0]];
    for(let j=0;j<3;j++){const q=sum[key[tri[i+j]]]||(sum[key[tri[i+j]]]=[0,0,0]);for(let k=0;k<3;k++)q[k]+=n[k];}
  }
  return key.map(k=>{const q=sum[k]||[0,0,1],l=Math.hypot(...q)||1;return q.map(x=>x/l);});
}
let tool="off",radius=3,power=30,margin=0.3,refPart=null;
const undoStack=[];
function ready(m){
  prep(m);
  if(!m.edit){m.edit=new Float32Array(m.raw.length*3);m.mask=new Uint8Array(m.raw.length);}
}
const pointsOf=m=>m.raw.map((_,i)=>[0,1,2].map(k=>m.baseF32[i*3+k]));
function addMove(m,i,w){ // w is a model-space movement
  const R=m.R.R,s=m.R.s;
  for(let k=0;k<3;k++)m.edit[i*3+k]+=(R[k]*w[0]+R[3+k]*w[1]+R[6+k]*w[2])/s;
}
function snapshot(pt){
  pt.meshes.forEach(ready);
  undoStack.push(pt.meshes.map(m=>[m,m.edit.slice(),m.mask.slice()]));
  if(undoStack.length>20)undoStack.shift();
}
function commit(){for(const pt of parts)for(const m of pt.meshes)m.rawFor=null;applyMorphs();}
function needSel(){if(!sel)note("แตะเลือกชิ้นส่วนก่อน");return sel;}
// uniform grid for nearest-vertex search
function gridOf(points,size){
  const g=new Map();
  points.forEach((p,i)=>{const k=p.map(x=>Math.floor(x/size)).join();(g.get(k)||g.set(k,[]).get(k)).push(i);});
  return p=>{
    const c=p.map(x=>Math.floor(x/size)),found=[];
    for(let x=-1;x<2;x++)for(let y=-1;y<2;y++)for(let z=-1;z<2;z++)
      for(const i of g.get([c[0]+x,c[1]+y,c[2]+z].join())||[])found.push([Math.hypot(...points[i].map((v,k)=>v-p[k])),i]);
    return found.sort((a,b)=>a[0]-b[0]);
  };
}
function bodyData(){
  const body=refPart;
  if(!body||!parts.includes(body))throw Error("เลือกลำตัวอ้างอิงก่อน");
  if(body===sel)throw Error("ลำตัวอ้างอิงต้องเป็นคนละชิ้นกับชุด");
  const pts=[],nrm=[],delta=[];
  for(const m of body.meshes){
    prep(m);const v=pointsOf(m),n=normalsOf(v,m.tri),off=posOf(body);
    v.forEach((p,i)=>{
      pts.push(p.map((x,k)=>x+off[k]));nrm.push(n[i]);
      delta.push(p.map((x,k)=>x-m.base0[i*3+k]));
    });
  }
  return{pts,nrm,delta,near:gridOf(pts,3)};
}
function conform(){ // the outfit follows the body's slider movement
  const pt=needSel();if(!pt)return;
  const b=bodyData();
  if(!b.delta.some(d=>Math.hypot(...d)>0.001))throw Error("ปรับทรงลำตัวด้วย slider ก่อน แล้วค่อยกด");
  snapshot(pt);const off=posOf(pt);
  for(const m of pt.meshes){
    m.edit.fill(0);
    for(let i=0;i<m.raw.length;i++){
      // measured against the outfit's original shape
      const p=[0,1,2].map(k=>m.base0[i*3+k]+off[k]),near=b.near(p).slice(0,6);
      let total=0;const move=[0,0,0];
      for(const[d,j]of near){const w=1/(d*d+0.05);total+=w;for(let k=0;k<3;k++)move[k]+=b.delta[j][k]*w;}
      if(total&&!m.mask[i])addMove(m,i,move.map(x=>x/total));
    }
  }
  commit();note("ปรับชุดเข้าทรงแล้ว");
}
function fixClipping(){
  const pt=needSel();if(!pt)return;
  const b=bodyData();snapshot(pt);const off=posOf(pt);let count=0;
  for(const m of pt.meshes){
    pointsOf(m).forEach((v,i)=>{
      const p=v.map((x,k)=>x+off[k]),hit=b.near(p)[0];
      if(!hit||m.mask[i])return;
      const n=b.nrm[hit[1]],depth=p.reduce((a,x,k)=>a+(x-b.pts[hit[1]][k])*n[k],0);
      if(depth<margin){addMove(m,i,n.map(x=>x*(margin-depth)));count++;}
    });
  }
  commit();note("ดันออกจากผิว "+count+" จุด");
}
function transform(move,scale,axis,angle){
  const pt=needSel();if(!pt)return;snapshot(pt);
  const all=pt.meshes.flatMap(pointsOf),c=[0,1,2].map(k=>all.reduce((a,p)=>a+p[k],0)/all.length);
  const R=euler([0,1,2].map(k=>k===axis?angle*Math.PI/180:0));
  for(const m of pt.meshes)pointsOf(m).forEach((p,i)=>{
    if(m.mask[i])return;
    const q=rot(R,p.map((x,k)=>x-c[k]));
    addMove(m,i,p.map((x,k)=>q[k]*scale+c[k]+move[k]-x));
  });
  commit();
}
// ----- brush -----
let stroke=null;
function screenPoints(m,pt){
  const off=posOf(pt);
  return m.raw.map((_,i)=>projectPoint([0,1,2].map(k=>m.vF32[i*3+k]+off[k])));
}
function dab(x,y,dx,dy){
  const pt=sel;let best=null;
  for(const m of pt.meshes)screenPoints(m,pt).forEach((q,i)=>{
    if(Math.hypot(q.x-x,q.y-y)<18&&(!best||q.z>best.z))best={m,i,z:q.z};
  });
  if(!best)return;
  const c=[0,1,2].map(k=>best.m.vF32[best.i*3+k]),amount=power/100;
  const drag=screenDeltaToWorld(dx,dy);
  for(const m of pt.meshes){
    const v=m.raw.map((_,i)=>[0,1,2].map(k=>m.vF32[i*3+k])),n=normalsOf(v,m.tri);
    let avg=null;
    if(tool==="smooth"){
      const acc=v.map(()=>[0,0,0,0]);
      for(let t=0;t<m.tri.length;t+=3)for(let a=0;a<3;a++)for(let b=1;b<3;b++){
        const q=acc[m.tri[t+a]],o=v[m.tri[t+(a+b)%3]];for(let k=0;k<3;k++)q[k]+=o[k];q[3]++;
      }
      avg=acc.map((q,i)=>q[3]?[0,1,2].map(k=>q[k]/q[3]-v[i][k]):[0,0,0]);
    }
    v.forEach((p,i)=>{
      const d=Math.hypot(...p.map((x,k)=>x-c[k]));
      if(d>radius)return;
      if(tool==="mask"){m.mask[i]=1;return;}
      if(tool==="unmask"){m.mask[i]=0;return;}
      if(m.mask[i])return;
      if(tool[0]==="w"){paint(m,i,(1-(d/radius)**2)**2*amount*(tool==="w+"?0.3:-0.3));return;}
      const f=(1-(d/radius)**2)**2;
      if(tool==="move")addMove(m,i,drag.map(x=>x*f));
      else if(tool==="smooth")addMove(m,i,avg[i].map(x=>x*f*amount));
      else addMove(m,i,n[i].map(x=>x*f*amount*0.4*(tool==="deflate"?-1:1)));
    });
  }
  commit();
}
const at=e=>{const r=cv.getBoundingClientRect();return[e.clientX-r.left,e.clientY-r.top];};
const baseDown=cv.onpointerdown,baseMove=cv.onpointermove,baseUp=cv.onpointerup;
cv.onpointerdown=e=>{
  baseDown(e);
  if(tool==="off"||isFullscreen||!sel||touch.size>1){stroke=null;return;}
  dragTarget=null;snapshot(sel);
  stroke={id:e.pointerId,last:at(e)};
  if(tool!=="move")dab(...stroke.last,0,0);
};
cv.onpointermove=e=>{
  if(!stroke||stroke.id!==e.pointerId||multi){baseMove(e);return;}
  const p=at(e),dx=p[0]-stroke.last[0],dy=p[1]-stroke.last[1];
  if(Math.hypot(dx,dy)<(tool==="move"?3:8))return;
  dab(...(tool==="move"?stroke.last:p),dx,dy);
  stroke.last=p;touch.set(e.pointerId,e);
};
cv.onpointerup=cv.onpointercancel=e=>{stroke=null;baseUp(e);};
// ----- masked vertices shown as red dots -----
const maskCv=document.createElement("canvas");
maskCv.style.cssText="position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none";
cv.parentElement.append(maskCv);
function pickPartAt(clientX,clientY){
  const rect=cv.getBoundingClientRect();
  const tx=clientX-rect.left,ty=clientY-rect.top;
  let bestPart=null,bestScore=Infinity;
  for(const pt of parts){
    if(!pt.on)continue;
    const off=posOf(pt);
    for(const m of pt.meshes){
      const v=m.vF32,nv=v.length/3;
      const step=nv>4000?3:1;
      for(let i=0;i<nv;i+=step){
        const k=i*3;
        const p=projectPoint([v[k]+off[0],v[k+1]+off[1],v[k+2]+off[2]]);
        const d2=(p.x-tx)**2+(p.y-ty)**2;
        if(d2<1200){
          const score=d2-p.z*0.35;
          if(score<bestScore){bestScore=score;bestPart=pt;}
        }
      }
    }
  }
  return bestPart;
}

const baseDraw=draw;
draw=function(){
  baseDraw();
  const g=maskCv.getContext("2d");if(!g)return;
  maskCv.width=cv.clientWidth;maskCv.height=cv.clientHeight;
  if(!sel||isFullscreen)return;
  // ไฮไลท์รอบ/บนชิ้นโมเดลที่เลือก
  if(showHighlight&&sel.on){
    let minX=1e9,minY=1e9,maxX=-1e9,maxY=-1e9;
    g.fillStyle="rgba(34,211,238,0.22)";
    for(const m of sel.meshes){
      const pts=screenPoints(m,sel);
      const step=pts.length>3000?2:1;
      for(let i=0;i<pts.length;i+=step){
        const q=pts[i];
        if(q.x<minX)minX=q.x;if(q.x>maxX)maxX=q.x;
        if(q.y<minY)minY=q.y;if(q.y>maxY)maxY=q.y;
        g.fillRect(q.x-1.5,q.y-1.5,3,3);
      }
    }
  }
  g.fillStyle="#f43f5e";
  for(const m of sel.meshes){
    if(!m.mask||!m.mask.includes(1))continue;
    screenPoints(m,sel).forEach((q,i)=>{if(m.mask[i])g.fillRect(q.x-1,q.y-1,2,2);});
  }
};

// จิ้มสั้นๆ บนโมเดลเพื่อเลือกชิ้นส่วน (หัว ตัว มือ เท้า ฯลฯ)
let tapDown=[0,0];
const tapBaseDown=cv.onpointerdown,tapBaseUp=cv.onpointerup;
cv.onpointerdown=e=>{
  tapDown=[e.clientX,e.clientY];
  tapBaseDown(e);
};
cv.onpointerup=e=>{
  const dist=Math.hypot(e.clientX-tapDown[0],e.clientY-tapDown[1]);
  tapBaseUp(e);
  if(dist<8&&!isFullscreen&&tool==="off"&&!multi){
    const hit=pickPartAt(e.clientX,e.clientY);
    if(hit){sel=hit;refresh();}
  }
};
// ----- panel -----
const editPanel=document.createElement("div");editPanel.className="panel";animPanel.after(editPanel);
function choice(items,fn){
  const x=document.createElement("select");for(const[v,t]of items)x.add(new Option(t,v));
  x.onchange=()=>fn(x.value);return x;
}
const safely=fn=>()=>{try{fn();}catch(e){note(e.message);}};
function renderEdit(){
  editPanel.innerHTML="<h3>แก้ชุด (Outfit)</h3>";
  const add=(...e)=>editPanel.append(...e);
  const tools=choice([["off","แปรง: ปิด"],["move","ดัน/ดึง"],["inflate","พอง"],["deflate","ยุบ"],["smooth","เรียบ"],["mask","ทา mask"],["unmask","ลบ mask"]],v=>tool=v);
  tools.value=tool;
  add(tools,slider("ขนาดแปรง",radius*10,v=>radius=Math.max(0.5,v/10)),slider("ความแรง",power,v=>power=v),
    button("ย้อนกลับ",()=>{const u=undoStack.pop();if(!u)return;for(const[m,e,k]of u){m.edit=e;m.mask=k;}commit();}),
    button("ล้าง mask",()=>{if(sel)for(const m of sel.meshes)if(m.mask)m.mask.fill(0);draw();}));
  const body=choice([["","ลำตัวอ้างอิง…"],...parts.map((p,i)=>[i,p.name])],v=>refPart=parts[v]||null);
  body.value=refPart&&parts.includes(refPart)?parts.indexOf(refPart):"";
  body.onfocus=()=>{if(body.options.length!==parts.length+1)renderEdit();};
  add(body,button("ปรับชุดตามทรงลำตัว",safely(conform)),button("แก้ชุดทะลุ",safely(fixClipping)),
    slider("ระยะห่างจากผิว",margin*100,v=>margin=v/100),button("รีเฟรชรายการชิ้น",renderEdit));
  [["ซ้าย",[-0.25,0,0]],["ขวา",[0.25,0,0]],["หน้า",[0,0.25,0]],["หลัง",[0,-0.25,0]],["ขึ้น",[0,0,0.25]],["ลง",[0,0,-0.25]]]
    .forEach(([t,v])=>add(button(t,()=>transform(v,1,0,0))));
  add(button("ขยาย",()=>transform([0,0,0],1.02,0,0)),button("ย่อ",()=>transform([0,0,0],0.98,0,0)));
  ["X","Y","Z"].forEach((t,i)=>add(button("หมุน "+t+" +5°",()=>transform([0,0,0],1,i,5)),button("−5°",()=>transform([0,0,0],1,i,-5))));
  add(button("ส่งออก .nif (ชิ้นที่เลือก)",()=>{
    if(!sel||!sel.meshes.some(m=>m.base0))return note("ชิ้นนี้ยังไม่ได้แก้ไข");
    exportNIF(sel).catch(e=>note(e.message));
  }));
}
renderEdit();


// ===== Preset นำเข้าโมเดล (จดจำไฟล์ Mesh & Texture ที่เคยนำเข้า) =====
const importPresetPanel=document.createElement("div");
importPresetPanel.className="panel";
editPanel.after(importPresetPanel);

function getImportPresets(){
  try{return JSON.parse(localStorage.getItem("importPresets"))||{};}catch(e){return{};}
}
function setImportPresets(p){
  try{localStorage.setItem("importPresets",JSON.stringify(p));}catch(e){note("บันทึก Preset นำเข้าไม่ได้");}
}
function b64ToBuf(b64){
  const bin=atob(b64),u=new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);
  return u.buffer;
}
async function loadImportPreset(name){
  const all=getImportPresets(),p=all[name];
  if(!p)return note("ไม่พบ Preset: "+name);
  if(typeof Android==="undefined"||!Android.readMesh){
    return note("ฟีเจอร์โหลด Preset อัตโนมัติต้องใช้งานในแอป Android (และตั้งโฟลเดอร์ Mesh/Texture ก่อน)");
  }
  const missingMesh=[],missingTex=[];
  parts=[];nextColor=0;
  for(const item of p.parts){
    const b64=Android.readMesh(item.name);
    if(!b64){missingMesh.push(item.name);continue;}
    try{
      const buf=b64ToBuf(b64);
      const meshes=parseNIF(buf).map(upload);
      if(!meshes.length)continue;
      const pt={
        name:item.name,
        src:new File([buf],item.name),
        meshes,
        on:item.on!==false,
        off:Array.isArray(item.off)?item.off:[0,0,0],
        lock:!!item.lock,
        col:COLORS[nextColor++%COLORS.length]
      };
      // โหลด Texture ที่เคยผูกไว้กับแต่ละ mesh
      for(const texInfo of (item.textures||[])){
        if(!texInfo.texName)continue;
        const tData=Android.readTexture(texInfo.texName);
        if(!tData){missingTex.push(texInfo.texName);continue;}
        const tex=await loadTexture({name:texInfo.texName,arrayBuffer:async()=>b64ToBuf(tData)});
        for(const m of pt.meshes){
          if((m.file||"")===(texInfo.file||"")){
            m.tex=tex;m.texName=texInfo.texName;m.isManual=!!texInfo.isManual;m.fromAuto=false;
          }
        }
      }
      parts.push(pt);
    }catch(e){missingMesh.push(item.name);}
  }
  align();invalidateJoints();pose();fit();refresh();
  let msg="โหลด Preset '"+name+"' สำเร็จ ("+parts.length+" ชิ้น)";
  if(missingMesh.length)msg+=" · ไม่พบ Mesh: "+missingMesh.join(", ");
  if(missingTex.length)msg+=" · ไม่พบ Texture: "+[...new Set(missingTex)].join(", ");
  note(msg);
}
function renderImportPresets(){
  importPresetPanel.innerHTML="<h3>Preset นำเข้าโมเดล (จำ Mesh + Texture)</h3>";
  const all=getImportPresets();
  const nameInput=document.createElement("input");
  nameInput.placeholder="ชื่อ Preset (เช่น ชุดหลัก)";
  const selList=document.createElement("select");
  for(const k in all)selList.add(new Option(k,k));
  const saveBtn=button("บันทึก Preset",()=>{
    const k=nameInput.value.trim();
    if(!k)return note("กรุณาใส่ชื่อ Preset ก่อน");
    if(!parts.length)return note("ยังไม่มีโมเดลให้บันทึก");
    all[k]={
      parts:parts.map(pt=>({
        name:pt.name,
        off:pt.off,
        lock:pt.lock,
        on:pt.on,
        textures:[...new Set(pt.meshes.map(m=>m.file))].map(file=>{
          const m=pt.meshes.find(x=>x.file===file);
          return{file:file||"",texName:m.texName||(m.tex?m.file:null),isManual:!!m.isManual};
        }).filter(t=>t.texName)
      }))
    };
    setImportPresets(all);
    nameInput.value="";
    renderImportPresets();
    note("บันทึก Preset '"+k+"' แล้ว");
  });
  const loadBtn=button("โหลด Preset",()=>{if(selList.value)loadImportPreset(selList.value);});
  const delBtn=button("ลบ Preset",()=>{
    if(!selList.value)return;
    delete all[selList.value];
    setImportPresets(all);
    renderImportPresets();
  });
  importPresetPanel.append(nameInput,saveBtn,selList,loadBtn,delBtn);
}
renderImportPresets();

// ===== delete / split (masked area) and bone weights =====
let paintBone="";
function weightsOf(m){ // per-vertex view of the weights: {boneName: weight}
  if(!m.W){
    m.W=m.raw.map(()=>({}));
    for(const b of m.bones)b.idx.forEach((i,j)=>m.W[i][b.name]=b.w[j]);
  }
  return m.W;
}
function setWeights(m,i,w){ // only bones this shape already has, four at most
  const top=Object.entries(w).filter(([n,v])=>v>0.001&&m.bones.some(b=>b.name===n)).sort((a,b)=>b[1]-a[1]).slice(0,4);
  const total=top.reduce((a,x)=>a+x[1],0);
  if(total)weightsOf(m)[i]=Object.fromEntries(top.map(([n,v])=>[n,v/total]));
}
function syncBones(m){
  for(const b of m.bones){b.idx=[];b.w=[];m.W.forEach((w,i)=>{if(w[b.name]){b.idx.push(i);b.w.push(w[b.name]);}});}
  m.weighted=true;m.domBone=null;
}
function paint(m,i,amount){
  if(!m.bones.some(b=>b.name===paintBone))return;
  const w={...weightsOf(m)[i]},old=w[paintBone]||0,next=Math.min(1,Math.max(0,old+amount));
  const rest=1-old;
  for(const n in w)if(n!==paintBone)w[n]*=rest>0.001?(1-next)/rest:0;
  w[paintBone]=next;setWeights(m,i,w);syncBones(m);
}
function copyWeights(){
  const pt=needSel();if(!pt)return;
  const body=refPart;
  if(!body||body===pt)throw Error("เลือกลำตัวอ้างอิง (คนละชิ้นกับชุด) ก่อน");
  const pts=[],src=[];
  for(const m of body.meshes){
    prep(m);const w=weightsOf(m),off=posOf(body);
    pointsOf(m).forEach((p,i)=>{pts.push(p.map((x,k)=>x+off[k]));src.push(w[i]);});
  }
  const near=gridOf(pts,3),off=posOf(pt);let count=0;
  for(const m of pt.meshes){
    if(!m.bones.length)continue;
    ready(m);
    pointsOf(m).forEach((v,i)=>{
      const hit=near(v.map((x,k)=>x+off[k]))[0];
      if(hit&&!m.mask[i]){setWeights(m,i,src[hit[1]]);count++;}
    });
    syncBones(m);
  }
  commit();note("คัดลอกน้ำหนัก "+count+" จุด (เฉพาะกระดูกที่ชุดมีอยู่)");
}
// removed triangles are remembered, so they can be restored and exported
function applyDead(m){
  if(!m.tri0)m.tri0=m.tri;
  m.tri=Array.from(m.tri0).filter((_,i)=>!(m.dead&&m.dead[(i/3)|0]));
  m.count=m.tri.length;fill(m);
}
function removeTriangles(m,masked){ // masked=true removes the masked area, false keeps only it
  ready(m);if(!m.tri0)m.tri0=m.tri;
  m.dead=m.dead||new Uint8Array(m.tri0.length/3);
  for(let t=0;t<m.dead.length;t++){
    const all=[0,1,2].every(k=>m.mask[m.tri0[t*3+k]]);
    if(all===masked)m.dead[t]=1;
  }
  applyDead(m);
}
const hasMask=pt=>pt.meshes.some(m=>m.mask&&m.mask.includes(1));
function deleteMasked(){
  const pt=needSel();if(!pt)return;
  if(!hasMask(pt))throw Error("ทา mask บนส่วนที่จะลบก่อน");
  for(const m of pt.meshes){removeTriangles(m,true);m.mask.fill(0);}
  draw();
}
function restoreDeleted(){
  if(!sel)return;
  for(const m of sel.meshes)if(m.dead){m.dead=null;applyDead(m);}
  draw();
}
async function splitMasked(){
  const pt=needSel();if(!pt)return;
  if(!hasMask(pt))throw Error("ทา mask บนส่วนที่จะแยกก่อน");
  const meshes=parseNIF(await pt.src.arrayBuffer()).map(upload);
  const piece={...pt,name:pt.name.replace(/\.nif$/i,"")+"_split.nif",meshes,off:[...pt.off],lock:false,pick:false,seam:null};
  meshes.forEach((n,i)=>{
    const m=pt.meshes[i];ready(m);ready(n);
    n.edit.set(m.edit);n.tex=m.tex;n.texName=m.texName;n.dead=m.dead&&m.dead.slice();
    if(m.weighted){n.W=m.W.map(w=>({...w}));syncBones(n);}
    n.mask.set(m.mask);removeTriangles(n,false);n.mask.fill(0);
    removeTriangles(m,true);m.mask.fill(0);
  });
  parts.push(piece);commit();refresh();renderEdit();
}
// apply the edits made on the _1 shape to its _0 file and save that file
async function exportLow(pt,file){
  const low=parseNIF(await file.arrayBuffer()).map(upload);
  if(low.length!==pt.meshes.length||low.some((n,i)=>n.raw.length!==pt.meshes[i].raw.length))
    throw Error("ไฟล์ _0 ไม่ตรงกับชิ้นที่เลือก (จำนวน vertex ต่างกัน)");
  low.forEach((n,i)=>{
    const m=pt.meshes[i];ready(n);
    if(m.edit)n.edit.set(m.edit);
    n.dead=m.dead&&m.dead.slice();if(n.dead)applyDead(n);
    if(m.weighted){n.W=m.W.map(w=>({...w}));syncBones(n);}
  });
  await exportNIF({name:file.name,src:file,meshes:low});
  for(const n of low)gl.deleteBuffer(n.vb);
}
function pickLow(){
  const pt=sel;if(!pt)return note("แตะเลือกชิ้น _1 ที่แก้แล้วก่อน");
  const x=document.createElement("input");x.type="file";x.accept=".nif";x.hidden=true;document.body.append(x);
  x.onchange=()=>{const f=x.files[0];x.remove();if(f)exportLow(pt,f).catch(e=>note(e.message));};
  x.click();
}
// ----- write deletions and weights back into the NIF bytes -----
function nifBlocks(u){
  const d=new DataView(u.buffer,u.byteOffset);let p=0;
  const u16=()=>(p+=2,d.getUint16(p-2,true)),u32=()=>(p+=4,d.getUint32(p-4,true));
  while(u[p++]!==10);
  p+=9;const count=u32();p+=4;
  for(let i=0;i<3;i++){const n=u[p];p+=1+n;}
  const types=Array.from({length:u16()},()=>{const n=u32();return String.fromCharCode(...u.subarray(p,p+=n));});
  const kind=Array.from({length:count},()=>types[u16()&0x7fff]);
  const sizesAt=p,sizes=Array.from({length:count},u32);
  const strings=u32();p+=4;for(let i=0;i<strings;i++){const n=u32();p+=n;}
  const groups=u32();p+=groups*4;
  return{sizesAt,blocks:sizes.map((size,i)=>{const b={type:kind[i],start:p,size};p+=size;return b;})};
}
function patchNIF(u,pt){
  if(!pt.meshes.some(m=>(m.dead&&m.dead.includes(1))||m.weighted))return u;
  const{sizesAt,blocks}=nifBlocks(u),d=new DataView(u.buffer,u.byteOffset),swaps={};
  for(const m of pt.meshes){
    if(!((m.dead&&m.dead.includes(1))||m.weighted))continue;
    // the shape whose data block holds this mesh's vertices
    let skin=-1,data=null;
    for(const b of blocks){
      if(!/TriShape$/.test(b.type))continue;
      let p=b.start+4;p+=4+d.getUint32(p,true)*4+4+4+52+4;
      const block=blocks[d.getInt32(p,true)];
      const n=m.raw.length;
      if(!block||block.type!=="NiTriShapeData"||d.getUint16(block.start+4,true)!==n)continue;
      const firstAt=block.start+9; // group id, count, two flags, hasVertices
      const near=(i,k)=>Math.abs(d.getFloat32(firstAt+i*12+k*4,true)-(m.raw[i][k]+rawDelta(m,i)[k]))<0.001;
      if([0,n>>1,n-1].every(i=>[0,1,2].every(k=>near(i,k)))){skin=d.getInt32(p+4,true);data=block;break;}
    }
    if(!data)throw Error("หาโครงสร้าง mesh ในไฟล์ไม่พบ (รองรับเฉพาะ NiTriShape)");
    const gone=new Set(),tri0=m.tri0||m.tri,key=t=>[...t].sort((a,b)=>a-b).join();
    let p=data.start+9+m.raw.length*12;const flags=d.getUint16(p,true);p+=6;
    if(u[p++])p+=m.raw.length*12*(flags&0x1000?3:1);
    p+=16;if(u[p++])p+=m.raw.length*16;
    p+=(flags&1)*m.raw.length*8+6+2+4+1;
    for(let t=0;t<tri0.length/3;t++)if(m.dead&&m.dead[t]){
      gone.add(key([tri0[t*3],tri0[t*3+1],tri0[t*3+2]]));
      const a=d.getUint16(p+t*6,true); // a zero-area triangle is never drawn
      d.setUint16(p+t*6+2,a,true);d.setUint16(p+t*6+4,a,true);
    }
    if(skin<0)continue;
    const si=blocks[skin].start,sd=blocks[d.getInt32(si,true)],part=blocks[d.getInt32(si+4,true)];
    const nb=d.getUint32(si+12,true);
    if(nb!==m.bones.length)throw Error("ข้อมูลกระดูกไม่ตรงกับไฟล์");
    if(part){
      let q=part.start;const n32=d.getUint32(q,true);q+=4;
      const r16=()=>(q+=2,d.getUint16(q-2,true)),r8=()=>u[q++];
      for(let c=0;c<n32;c++){
        const nv=r16(),nt=r16(),bones=r16(),strips=r16(),per=r16();
        const palette=Array.from({length:bones},r16);
        const map=r8()?Array.from({length:nv},r16):Array.from({length:nv},(_,i)=>i);
        let wAt=-1;if(r8()){wAt=q;q+=nv*per*4;}
        const lengths=Array.from({length:strips},r16);
        if(r8()){
          if(strips){if(gone.size)throw Error("ไฟล์แบบ strips ยังลบไม่ได้");q+=lengths.reduce((a,b)=>a+b,0)*2;}
          else for(let t=0;t<nt;t++){
            const l=[r16(),r16(),r16()];
            if(gone.has(key(l.map(i=>map[i])))){d.setUint16(q-4,l[0],true);d.setUint16(q-2,l[0],true);}
          }
        }
        let iAt=-1;if(r8()){iAt=q;q+=nv*per;}
        q+=2; // LOD level, global VB
        if(m.weighted&&wAt>=0&&iAt>=0)map.forEach((v,i)=>{
          const list=Object.entries(m.W[v]).map(([name,w])=>[palette.indexOf(m.bones.findIndex(b=>b.name===name)),w])
            .filter(x=>x[0]>=0).sort((a,b)=>b[1]-a[1]).slice(0,per);
          const total=list.reduce((a,x)=>a+x[1],0);
          if(!total)return;
          for(let k=0;k<per;k++){
            d.setFloat32(wAt+(i*per+k)*4,list[k]?list[k][1]/total:0,true);
            u[iAt+i*per+k]=list[k]?list[k][0]:0;
          }
        });
      }
    }
    if(m.weighted){ // NiSkinData changes length, so it is rebuilt
      let q=sd.start+52+4;
      if(!u[q++])throw Error("ไฟล์นี้ไม่มีน้ำหนักใน NiSkinData");
      const out=[u.slice(sd.start,q)];
      for(const b of m.bones){
        const old=d.getUint16(q+68,true),head=new Uint8Array(70+b.idx.length*6),h=new DataView(head.buffer);
        head.set(u.subarray(q,q+68));h.setUint16(68,b.idx.length,true);
        b.idx.forEach((v,j)=>{h.setUint16(70+j*6,v,true);h.setFloat32(72+j*6,b.w[j],true);});
        out.push(head);q+=70+old*6;
      }
      swaps[blocks.indexOf(sd)]=out;
    }
  }
  if(!Object.keys(swaps).length)return u;
  const chunks=[];let last=0;
  blocks.forEach((b,i)=>{
    if(!swaps[i])return;
    d.setUint32(sizesAt+i*4,swaps[i].reduce((a,x)=>a+x.length,0),true);
    chunks.push([b.start,b.size,swaps[i]]);
  });
  const pieces=[];
  for(const[start,size,list]of chunks){pieces.push(u.subarray(last,start),...list);last=start+size;}
  pieces.push(u.subarray(last));
  const result=new Uint8Array(pieces.reduce((a,x)=>a+x.length,0));let w=0;
  for(const x of pieces){result.set(x,w);w+=x.length;}
  return result;
}
// ----- panel -----
const rigPanel=document.createElement("div");rigPanel.className="panel";editPanel.after(rigPanel);
function renderRig(){
  rigPanel.innerHTML="<h3>ลบ / แยก / น้ำหนักกระดูก</h3>";
  const run=fn=>()=>{Promise.resolve().then(fn).catch(e=>note(e.message));};
  const names=[...new Set((sel?sel.meshes:[]).flatMap(m=>m.bones.map(b=>b.name)))].sort();
  if(!names.includes(paintBone))paintBone=names[0]||"";
  const bone=choice(names.map(n=>[n,n]),v=>paintBone=v);bone.value=paintBone;
  const mode=v=>()=>{tool=v;renderEdit();note(v==="off"?"ปิดแปรงแล้ว":"แปรงน้ำหนัก: "+paintBone);};
  rigPanel.append(button("ลบส่วนที่ mask",run(deleteMasked)),button("คืนส่วนที่ลบ",run(restoreDeleted)),
    button("แยกส่วนที่ mask",run(splitMasked)),button("คัดลอกน้ำหนักจากลำตัว",run(copyWeights)),
    bone,button("ระบายเพิ่ม",mode("w+")),button("ระบายลด",mode("w-")),button("ปิดแปรง",mode("off")),
    button("รีเฟรชรายชื่อกระดูก",renderRig),
    button("ส่งออก _0 ให้ตรงกับชิ้นนี้",pickLow),
    button("ส่งออก .nif (ชิ้นที่เลือก)",run(()=>{if(!sel)return;sel.meshes.forEach(ready);return exportNIF(sel);})));
}
renderRig();

// ===== game archive browser (Skyrim LE .bsa) =====
const archive=new Map(); // lower-case path -> entry; archives opened later win
async function openBSA(file){
  const read=async(at,len)=>new Uint8Array(await file.slice(at,at+len).arrayBuffer());
  const head=new DataView((await read(0,36)).buffer),U=i=>head.getUint32(i,true);
  if(U(0)!==0x00415342||U(4)!==104)throw Error("รองรับเฉพาะ .bsa ของ Oldrim (ของ SE ยังไม่ได้)");
  const flags=U(12),folders=U(16),files=U(20);
  if((flags&3)!==3)throw Error("BSA นี้ไม่มีรายชื่อไฟล์");
  const size=folders*16+U(24)+folders+files*16+U(28),u=await read(36,size),d=new DataView(u.buffer),text=new TextDecoder("windows-1252");
  const counts=Array.from({length:folders},(_,i)=>d.getUint32(i*16+8,true)),list=[];
  let p=folders*16;
  for(const count of counts){
    const len=u[p],dir=text.decode(u.subarray(p+1,p+len));p+=len+1;
    for(let i=0;i<count;i++,p+=16)list.push({dir,size:d.getUint32(p+8,true),at:d.getUint32(p+12,true)});
  }
  for(const f of list){
    let e=p;while(u[e])e++;
    f.name=text.decode(u.subarray(p,e));p=e+1;
    f.file=file;f.packed=!!(flags&4)!==!!(f.size&0x40000000);f.size&=0x3fffffff;f.embedded=!!(flags&0x100);
    archive.set((f.dir+"\\"+f.name).toLowerCase(),f);
  }
  return list.length;
}
async function extract(f){
  let data=new Uint8Array(await f.file.slice(f.at,f.at+f.size).arrayBuffer());
  if(f.embedded)data=data.subarray(1+data[0]);
  if(!f.packed)return data.slice().buffer;
  if(!window.DecompressionStream)throw Error("Android System WebView เก่าเกินไป กรุณาอัปเดต");
  return new Response(new Blob([data.subarray(4)]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer();
}
const asFile=f=>({name:f.name,arrayBuffer:()=>extract(f)});
async function archiveTextures(){
  for(const pt of parts)for(const m of pt.meshes){
    if(m.tex||!m.path)continue;
    let key=m.path.replace(/\//g,"\\").toLowerCase();
    const at=key.indexOf("textures\\");
    key=at>=0?key.slice(at):"textures\\"+key;
    const f=archive.get(key);if(!f)continue;
    try{m.tex=await loadTexture(asFile(f));}catch(e){note(f.name+": "+e.message);}
  }
  draw();
}
const gamePanel=document.createElement("div");gamePanel.className="panel";
const gameSearch=document.createElement("input"),gameKind=document.createElement("select"),gameList=document.createElement("div"),gameCount=document.createElement("p");
gameSearch.type="search";gameSearch.placeholder="ค้นหา เช่น femalebody, iron, mt_walk";gameSearch.style.width="100%";
for(const[v,t]of[[".nif","โมเดล (.nif)"],[".hkx","อนิเมชัน (.hkx)"]])gameKind.add(new Option(t,v));
gameKind.value=".nif";
async function openEntry(path){
  const f=archive.get(path);note("กำลังเปิด "+f.name);
  if(path.endsWith(".nif")){
    await addFiles({files:[asFile(f)]});await archiveTextures();return;
  }
  if(!anim.skel){ // the matching skeleton normally sits next to the animations folder
    const root=path.split("\\animations\\")[0];
    const key=[...archive.keys()].find(k=>k.startsWith(root+"\\")&&/character assets[^\\]*\\skeleton[^\\]*\.hkx$/.test(k)&&(!root.endsWith("character")||k.includes("female")));
    if(key)await addHKX(asFile(archive.get(key)));
  }
  await addHKX(asFile(f));
  clipSel.value=f.name;chooseClip();
  note(anim.skel?"โหลดท่าแล้ว ไปแท็บอนิเมชันแล้วกด ▶ เล่น":"เปิด BSA ที่มี skeleton.hkx ด้วย หรือโหลดเองในแท็บอนิเมชัน");
}
function searchArchive(){
  const words=gameSearch.value.toLowerCase().split(/\s+/).filter(x=>x),found=[];let total=0;
  for(const k of archive.keys())if(k.endsWith(gameKind.value)&&words.every(w=>k.includes(w))&&++total<=60)found.push(k);
  gameList.textContent="";
  for(const k of found){
    const b=document.createElement("button");b.textContent=k.replace(/^meshes\\/,"");
    b.style.cssText="display:block;width:100%;text-align:left;word-break:break-all";
    b.onclick=()=>openEntry(k).catch(e=>note(e.message));
    gameList.append(b);
  }
  gameCount.textContent=archive.size?"พบ "+total+" ไฟล์"+(total>60?" (แสดง 60 พิมพ์ค้นหาเพิ่ม)":""):"ยังไม่ได้เปิด .bsa";
}
gameSearch.oninput=searchArchive;gameKind.onchange=searchArchive;
gamePanel.append(button("เปิดไฟล์เกม .bsa",()=>{
  const x=document.createElement("input");x.type="file";x.multiple=true;x.accept=".bsa";x.hidden=true;document.body.append(x);
  x.onchange=async()=>{
    const errors=[];gameCount.textContent="กำลังอ่านรายชื่อไฟล์…";
    for(const f of [...x.files]){try{await openBSA(f);}catch(e){errors.push(f.name+": "+e.message);}}
    x.remove();searchArchive();await archiveTextures();
    if(errors.length)gameCount.textContent=errors.join(" | ");
  };
  x.click();
}),gameKind,gameSearch,gameCount,gameList);
searchArchive();

// ===== responsive layout: portrait = phone, landscape = wide =====
(()=>{
  const h=(tag,attrs={},...kids)=>{const e=Object.assign(document.createElement(tag),attrs);e.append(...kids);return e;};
  const div=(id,...kids)=>h("div",{id},...kids);
  const ICON={select:"M6 3l13 9-6 1-3 6z",move:"M12 2v20M2 12h20M12 2l-3 3m3-3 3 3M12 22l-3-3m3 3 3-3M2 12l3-3m-3 3 3 3M22 12l-3-3m3 3-3 3",
    rotate:"M19 12a7 7 0 1 1-3-5.7M16 2v5h-5",scale:"M4 10V4h6M20 14v6h-6M4 4l6 6M20 20l-6-6",viewer:"M12 3l8 4v10l-8 4-8-4V7zM4 7l8 4 8-4M12 11v10",
    parts:"M12 3l9 5-9 5-9-5zM3 13l9 5 9-5",info:"M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v6M12 7v1",menu:"M4 6h16M4 12h16M4 18h16",undo:"M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3"};
  const btn=(icon,text,fn)=>{const b=h("button",{onclick:fn});b.innerHTML=`<svg viewBox="0 0 24 24"><path d="${ICON[icon]}"/></svg><span>${text}</span>`;return b;};
  document.head.append(h("style",{textContent:`
  html,body{margin:0;height:100%;overflow:hidden;background:#050b17;color:#eaf3ff;font-family:sans-serif}
  #ui{position:fixed;inset:0;display:grid;gap:6px;padding:6px;box-sizing:border-box;background:linear-gradient(#0c1a33,#050b17);
    grid-template:"top" auto "view" 1fr "tools" auto "side" 30% "nav" auto/minmax(0,1fr)}
  #ui-top{grid-area:top;display:flex;flex-wrap:wrap;align-items:center;gap:6px}
  #ui-brand{flex:0 0 auto}
  #ui-brand small{display:block;text-align:center;font:italic 12px serif;color:#cfe0ff}
  #ui svg[aria-hidden]{width:40px;height:46px;flex:none;filter:drop-shadow(0 0 6px #2f8cff)}
  #ui-brand{display:flex;align-items:center;gap:8px;padding:2px 22px 2px 8px;background:linear-gradient(90deg,#15386d,#0b1a33 75%,transparent);
    border-bottom:2px solid #2f8cff;clip-path:polygon(10px 0,100% 0,calc(100% - 18px) 100%,10px 100%,0 50%)}
  #ui-brand b{display:block;font:italic 900 22px serif;white-space:nowrap;background:linear-gradient(#fff 30%,#8fa4c4 55%,#eef5ff);
    -webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 2px 0 #000)}
  #ui-status{flex:1;min-width:90px;padding:9px 12px;border:1px solid #27456f;border-radius:12px;font-size:12px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
  #ui-view{grid-area:view;position:relative;min-height:0;border:1px solid #1f3d6b;border-radius:14px;overflow:hidden;background:linear-gradient(#10254a 0,#0a1730 62%,#061022)}
  #ui-floor{position:absolute;left:-50%;right:-50%;bottom:0;height:45%;transform:perspective(220px) rotateX(55deg);transform-origin:bottom;opacity:.45;
    background:repeating-linear-gradient(90deg,#2f8cff 0 1px,transparent 1px 40px),repeating-linear-gradient(#2f8cff 0 1px,transparent 1px 30px)}
  #ui-view>#viewer{position:absolute!important;inset:0!important;width:auto!important;height:auto!important;margin:0!important;border:0!important;background:transparent!important}
  #ui svg#ui-axis{position:absolute;left:4px;top:4px;width:92px;height:92px;z-index:22;cursor:pointer;touch-action:manipulation}
  #ui-rail{position:absolute;right:6px;top:6px;z-index:20;display:flex;flex-direction:column;gap:4px}
  #ui-light{position:absolute;right:76px;top:6px;width:210px;max-height:92%;overflow:auto;z-index:21}
  #ui-xform{position:absolute;left:6px;right:80px;top:100px;z-index:20}
  #ui-tools{grid-area:tools;display:flex;gap:4px}
  #ui-side{grid-area:side;min-height:0;overflow:auto;border:1px solid #1f3d6b;border-radius:14px;background:#0a1529;padding:8px}
  #ui-nav{grid-area:nav;display:flex;gap:4px}
  #ui button,#ui select,#ui input[type=text],#ui input[type=search]{min-height:38px;margin:2px;padding:0 10px;border:1px solid #27456f;border-radius:11px;background:#0e1d38;color:#eaf3ff;font-size:12px}
  #ui button.on,#ui button.go{border-color:#3fa0ff;background:#10336b;box-shadow:0 0 12px #1f7bff99}
  #ui svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
  #ui-tools button,#ui-nav button{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-height:48px;font-weight:700;font-size:11px}
  #ui .panel{margin:0 0 8px;padding:8px;border:1px solid #1f3d6b;border-radius:12px;background:#0d1a31}
  #ui .panel h3{margin:0 0 6px;font-size:14px}
  #ui input[type=range]{width:100%;height:28px;accent-color:#3fa0ff}
  #ui .part{flex-wrap:wrap}
  #p-scene .panel h3{display:none}
  #ui-head{display:flex;align-items:center;gap:6px;font-weight:700;font-size:13px}
  #ui-head input{flex:1;min-width:0}
  #ui-empty{text-align:center;padding:14px;font-size:13px;opacity:.75}
  @media (orientation:landscape){
    #ui{grid-template:"top top top" auto "tools view side" 1fr "nav nav nav" auto/70px minmax(0,1fr) minmax(220px,28%)}
    #ui-top{flex-wrap:nowrap}#ui-status{max-width:30%}#ui-top button{min-height:32px}
    #ui-tools{flex-direction:column;overflow:auto}#ui-tools button{flex:none;min-height:44px}
    #ui-nav button{flex-direction:row;min-height:36px;gap:8px}
    #ui .part>span{flex:1 0 75%}#ui .part button{min-height:30px;padding:0 8px}
  }
  body.fs-mode #ui{grid-template:"view" 1fr/1fr;padding:0}
  body.fs-mode :is(#ui-top,#ui-tools,#ui-side,#ui-nav,#ui-rail,#ui-light,#ui-xform,#ui-axis){display:none!important}`}));

  const viewer=cv.parentElement;viewer.id="viewer";
  const partsPanel=el("list").closest(".panel")||el("list").parentElement;
  const others=[...document.querySelectorAll(".panel")].filter(p=>![partsPanel,lightPanel,morphPanel,animPanel,editPanel,rigPanel,importPresetPanel,gamePanel].includes(p));
  const status=div("ui-status","No model loaded");
  const brand=div("ui-brand"),words=h("div",{},h("b",{textContent:"NIF STUDIO"}),h("small",{textContent:"Skyrim Modding Tool"}));
  brand.innerHTML='<svg viewBox="0 0 48 56" aria-hidden="true"><defs><linearGradient id="silver" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".5" stop-color="#8fa4c4"/><stop offset="1" stop-color="#e8f1ff"/></linearGradient></defs><path d="M24 1L45 13V34L24 55 3 34V13z" style="fill:#0e1d38;stroke:url(#silver);stroke-width:3"/><path d="M24 12l12 7v15l-12 8-12-8V19zM12 19l12 7 12-7M24 26v16" style="fill:none;stroke:url(#silver);stroke-width:2.5"/></svg>';
  brand.append(words);
  const top=div("ui-top",brand,status),rail=div("ui-rail"),light=div("ui-light",lightPanel),xform=div("ui-xform");
  const axis=document.createElementNS("http://www.w3.org/2000/svg","svg");axis.id="ui-axis";axis.setAttribute("viewBox","-40 -40 80 80");
  // tap an axis to look along it; tap it again for the opposite side
  const VIEWS={X:[Math.PI/2,0],Y:[0,0],Z:[0,-1.5]};
  axis.addEventListener("click",e=>{
    const hit=e.target.closest("[data-axis]");if(!hit)return;
    const k=hit.dataset.axis;let[y,p]=VIEWS[k];
    if(Math.abs(yaw-y)<0.01&&Math.abs(pitch-p)<0.01){if(k==="Z")p=-p;else y+=Math.PI;}
    yaw=y;pitch=p;draw();
  });
  const stage=div("ui-view",div("ui-floor"),viewer,axis,rail,xform,light);
  const tools=div("ui-tools"),side=div("ui-side"),nav=div("ui-nav");
  light.hidden=xform.hidden=true;

  // ----- menu pages hold every other function -----
  const pages={file:["ไฟล์",div("p-file")],game:["ไฟล์เกม",div("p-game")],pose:["ท่าทาง",div("p-pose")],body:["ทรงตัว",div("p-body")],edit:["แก้ชุด",div("p-edit")],anim:["อนิเมชัน",div("p-anim")]};
  for(const b of [...bar.children]){
    const t=b.textContent.trim();
    if(t.includes("Add NIF")){b.textContent="⇪ IMPORT NIF";b.className="go";top.append(b);}
    else if(t.includes("เต็มจอ")){b.textContent="⤢";rail.append(b);}
    else if(t==="หน้า"||t==="ข้าง")b.remove();
    else if(t==="จัดกลาง")rail.append(b);
    else if(/Skeleton|จุดควบคุม|IK|Pose|ท่า|เท้า/i.test(t))pages.pose[1].append(b);
    else pages.file[1].append(b);
  }
  rail.append(h("button",{textContent:"แสง",onclick:()=>light.hidden=!light.hidden}));
  pages.file[1].append(importPresetPanel);pages.pose[1].append(...others);
  pages.game[1].append(gamePanel);pages.body[1].append(morphPanel);pages.edit[1].append(editPanel,rigPanel);pages.anim[1].append(animPanel);

  // ----- scene parts with search -----
  const count=h("span",{textContent:"0"}),search=h("input",{type:"search",placeholder:"Search parts..."});
  const head=div("ui-head","SCENE PARTS ",count,search),empty=div("ui-empty","Your model parts will appear here — Import a .NIF file to get started");
  const scene=div("p-scene",head,empty,partsPanel);
  const info=div("p-info");info.className="panel";
  const menuBar=div("p-menubar"),menu=div("p-menu",menuBar);
  let page="file";
  function showPage(k){
    page=k;
    for(const n in pages){pages[n][1].hidden=n!==k;pages[n][2].className=n===k?"on":"";}
  }
  for(const k in pages){pages[k][2]=h("button",{textContent:pages[k][0],onclick:()=>showPage(k)});menuBar.append(pages[k][2]);menu.append(pages[k][1]);}
  side.append(scene,info,menu);
  function fillInfo(){
    const rows=parts.map(p=>p.name+" — "+p.meshes.reduce((a,m)=>a+m.raw.length,0).toLocaleString()+" vertices, "+p.meshes.reduce((a,m)=>a+m.count/3,0).toLocaleString()+" triangles");
    info.replaceChildren(h("h3",{textContent:"INFO"}),...(rows.length?rows:["No model loaded"]).map(t=>h("p",{textContent:t})));
  }

  // ----- bottom navigation -----
  let tab="viewer";
  const tabs={};
  function show(k){
    tab=k;const wide=innerWidth>innerHeight;
    scene.hidden=!(k==="viewer"||k==="parts");info.hidden=k!=="info";menu.hidden=k!=="menu";
    // parts and menu pages get more room in portrait
    root.style.gridTemplateRows=!wide&&(k==="parts"||k==="menu")?"auto 1fr auto 48% auto":"";
    for(const n in tabs)tabs[n].className=n===k?"on":"";
    if(k==="info")fillInfo();
    requestAnimationFrame(()=>draw());
  }
  for(const[k,t]of[["viewer","VIEWER"],["parts","PARTS"],["info","INFO"],["menu","MENU"]]){tabs[k]=btn(k,t,()=>show(k));nav.append(tabs[k]);}
  nav.append(btn("undo","UNDO",()=>{const u=undoStack.pop();if(!u)return note("ไม่มีอะไรให้ย้อน");for(const[m,e,k]of u){m.edit=e;m.mask=k;}commit();}));

  // ----- tools -----
  const toolBtns={};
  function pickTool(k){
    for(const n in toolBtns)toolBtns[n].className=n===k?"on":"";
    xform.hidden=!(k==="rotate"||k==="scale");
    if(k==="select"||k==="move"){mode=k==="move"?1:0;tool="off";renderEdit();refresh();return;}
    mode=0;xform.replaceChildren(...(k==="rotate"
      ?["X","Y","Z"].flatMap((a,i)=>[h("button",{textContent:a+" −5°",onclick:()=>transform([0,0,0],1,i,-5)}),h("button",{textContent:a+" +5°",onclick:()=>transform([0,0,0],1,i,5)})])
      :[h("button",{textContent:"ย่อ",onclick:()=>transform([0,0,0],0.98,0,0)}),h("button",{textContent:"ขยาย",onclick:()=>transform([0,0,0],1.02,0,0)})]));
  }
  for(const[k,t]of[["select","SELECT"],["move","MOVE"],["rotate","ROTATE"],["scale","SCALE"]]){toolBtns[k]=btn(k,t,()=>pickTool(k));tools.append(toolBtns[k]);}
  toolBtns.select.className="on";

  for(const e of [...document.body.children])
    if(e===bar||e.querySelector?.("h1")||e.tagName==="H1")e.style.display="none";
  const root=div("ui",top,stage,tools,side,nav);document.body.append(root);

  function filter(){
    let visible=true;
    for(const row of el("list").children){
      if(row.querySelector("input[type=checkbox]"))visible=row.textContent.toLowerCase().includes(search.value.toLowerCase());
      row.style.display=visible?"":"none";
    }
    count.textContent=parts.length;empty.hidden=parts.length>0;partsPanel.hidden=!parts.length;
    status.textContent=parts.length?(sel?sel.name:parts.length+" parts"):"No model loaded";
  }
  search.oninput=filter;
  new MutationObserver(filter).observe(el("list"),{childList:true});

  // axis gizmo follows the camera (same rotation as the renderer)
  const baseDrawUi=draw;
  draw=function(){
    baseDrawUi();
    const a=Math.cos(yaw),b=Math.sin(yaw),c=Math.cos(pitch),g=Math.sin(pitch);
    // nearer axes are drawn last so they stay tappable on top
    axis.innerHTML=[["X","#ff4d5e",-a,g*b,c*b],["Y","#43e06b",b,g*a,c*a],["Z","#3fc0ff",0,c,-g]]
      .sort((p,q)=>p[4]-q[4]).map(([n,col,x,y])=>
      `<g data-axis="${n}"><line x1="0" y1="0" x2="${x*24}" y2="${-y*24}" style="stroke:${col};stroke-width:2.5"/><circle cx="${x*28}" cy="${-y*28}" r="10" style="fill:#0a1529;stroke:${col}"/><text x="${x*28}" y="${-y*28+4}" text-anchor="middle" style="fill:${col};stroke:none;font:bold 11px sans-serif">${n}</text></g>`).join("");
  };
  addEventListener("resize",()=>show(tab));
  if(window.ResizeObserver)new ResizeObserver(()=>draw()).observe(stage);
  filter();showPage(page);show(tab);
})();
