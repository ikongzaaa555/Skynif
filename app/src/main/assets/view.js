// ============================================================
// Skyrim NIF Studio - view.js (FULL PATCHED VERSION)
// ============================================================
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
    baseF32[k]=vF32[k]=p[0];baseF32[k+1]=vF32[k+1]=p[1];baseF32[k+2]=vF32[k+2]=p[2];
  }
  const vboData=new Float32Array(nt*8);
  if(mesh.uv)for(let i=0;i<nt;i++){
    const uv=mesh.uv[mesh.tri[i]],di=i*8;
    vboData[di+6]=uv[0];vboData[di+7]=uv[1];
  }
  const vb=gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER,vb);
  gl.bufferData(gl.ARRAY_BUFFER,vboData,gl.DYNAMIC_DRAW);
  const boneSet=new Set((mesh.bones||[]).map(b=>b.name));
  const o={vb,count:nt,v:mesh.v,base:mesh.v,baseF32,vF32,nrF32,vboData,
    raw:mesh.raw,bones:mesh.bones,boneSet,tri:mesh.tri,
    uvs:mesh.uv,uv:!!mesh.uv,path:mesh.path||"",file:(mesh.path||"").split(/[\\\/]/).pop()};
  fill(o);
  return o;
}

function normalizeTexPath(p){
  if(!p)return "";
  return p.replace(/\\/g,"/").replace(/^textures\//i,"").toLowerCase();
}
function meshTexKeys(m){
  const keys=new Set();
  if(m.file)keys.add(m.file.toLowerCase());
  if(m.path){
    keys.add(m.path.toLowerCase());
    const norm=normalizeTexPath(m.path);
    keys.add(norm);
    keys.add(norm.split("/").pop());
  }
  return keys;
}

let autoOn=true,autoCache={},autoTried=new Set();
try{autoOn=localStorage.getItem("autoTex")!=="0";}catch(e){}

async function addFiles(input){
  const errors=[];
  for(const file of [...input.files]){
    try{
      const meshes=parseNIF(await file.arrayBuffer()).map(upload);
      if(!meshes.length)throw Error("ไม่พบ mesh (ถ้าเป็น skeleton ให้กดปุ่ม ใส่ Skeleton)");
      parts.push({name:file.name,meshes,on:true,...saved(file.name),col:COLORS[nextColor++%COLORS.length]});
    }catch(e){errors.push(file.name+": "+e.message);}
  }
  input.value="";applyCache();align();invalidateJoints();pose();fit();refresh();
  await autoTex();
  if(errors.length)el("info").textContent=errors.join(" | ");
}

let sel=null,mode=0,pan=[0,0],view={c:[0,0,0],size:1};
const texCache={};
function applyCache(){
  for(const pt of parts)for(const m of pt.meshes){
    const keys=meshTexKeys(m);
    for(const k of keys){
      const t=autoCache[k]||texCache[k];
      if(t){m.tex=t;m.fromAuto=false;break;}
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
const moveBtn=button(MODE_NAMES[0],()=>{const maxMode=skel?4:3;mode=(mode+1)%maxMode;});
document.querySelector(".toolbar").append(moveBtn,
  button("หน้า",()=>{yaw=0;pitch=0;}),button("ข้าง",()=>{yaw=Math.PI/2;pitch=0;}),
  button("จัดกลาง",()=>{fit();zoom=1;pan=[0,0];}),
  button("เลือก DDS หลายไฟล์",()=>{texTarget=null;texInput.click();}));
document.querySelector(".toolbar").style.flexWrap="wrap";

const texInput=document.createElement("input");
texInput.type="file";texInput.hidden=true;document.body.append(texInput);
let texTarget=null;
texInput.multiple=true;texInput.accept=".dds,.png,.jpg";

texInput.onchange=async()=>{
  const files=[...texInput.files],errors=[];
  for(const file of files){
    try{
      const tex=await loadTexture(file);
      const base=file.name.toLowerCase();
      autoCache[base]=tex;
      let matched=false;
      for(const pt of parts)for(const m of pt.meshes){
        const keys=meshTexKeys(m);
        if(keys.has(base)||[...keys].some(k=>k.endsWith("/"+base))){
          m.tex=tex;m.fromAuto=false;matched=true;
        }
      }
      if(!matched&&files.length===1&&texTarget)
        for(const m of texTarget){m.tex=tex;m.fromAuto=false;}
    }catch(e){errors.push(file.name+": "+e.message);}
  }
  texInput.value="";refresh();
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
      button("✕",()=>{parts.splice(i,1);align();invalidateJoints();pose();}));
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

// [ต่อไปนี้คือส่วน IK/FK/Poser/lighting เหมือนไฟล์เดิมทุกประการ]
// ⚠️ คัดลอกส่วนเดิมของ view.js ตั้งแต่บรรทัด
//    "// Project a 3D world point P..."
//    ถึงก่อน "// automatic textures"
// มาใส่ตรงนี้ แล้วต่อด้วยส่วน autoTex ด้านล่าง

// ====== AUTO TEXTURE (patched) ======
const autoBtn=button("",()=>{
  autoOn=!autoOn;
  try{localStorage.setItem("autoTex",autoOn?"1":"0");}catch(e){}
  if(autoOn){autoCache={};autoTried.clear();autoTex();}
  else for(const pt of parts)for(const m of pt.meshes)if(m.fromAuto){m.tex=null;m.fromAuto=false;}
  label();
});
const label=()=>autoBtn.textContent="Texture อัตโนมัติ: "+(autoOn?"เปิด":"ปิด");
label();bar.append(autoBtn);

async function autoTex(){
  if(!autoOn)return;
  if(typeof Android==="undefined"||typeof Android.readTexture!=="function"){
    el("info").textContent="Android bridge ยังไม่รองรับ readTexture";
    return;
  }
  let missing=0,loaded=0;
  for(const pt of parts)for(const m of pt.meshes){
    if(m.tex||!m.path)continue;
    const keys=meshTexKeys(m);
    let cached=null;
    for(const k of keys){if(autoCache[k]){cached=autoCache[k];break;}}
    if(cached){m.tex=cached;m.fromAuto=true;loaded++;continue;}
    const tryKey=m.path.toLowerCase();
    if(autoTried.has(tryKey)){missing++;continue;}
    autoTried.add(tryKey);
    try{
      const base=(m.path.split(/[\\\/]/).pop()||"tex.dds");
      const cleanPath=normalizeTexPath(m.path);
      let data=Android.readTexture(m.path)
            || Android.readTexture(cleanPath)
            || Android.readTexture("textures/"+cleanPath);
      if(data){
        const tex=await loadTexture({
          name:base,
          arrayBuffer:async()=>Uint8Array.from(atob(data),c=>c.charCodeAt(0)).buffer
        });
        autoCache[tryKey]=tex;
        for(const k of keys)autoCache[k]=tex;
        m.tex=tex;m.fromAuto=true;loaded++;
      }else missing++;
    }catch(e){console.warn("autoTex fail:",m.path,e);missing++;}
  }
  refresh();
  if(loaded)el("info").textContent=`โหลด texture อัตโนมัติ ${loaded} รายการ`;
  if(missing)el("info").textContent+=(loaded?" · ":"")+`หาไม่พบ ${missing} รายการ`;
}