let parts=[],yaw=0,pitch=0,zoom=1,nextColor=0;
const COLORS=[[.85,.66,.55],[.55,.7,.9],[.6,.82,.6],[.9,.75,.4],[.75,.6,.88],[.9,.55,.55]];
const cv=document.getElementById("gl"),gl=cv.getContext("webgl");
const prog=gl.createProgram();
[[gl.VERTEX_SHADER,`attribute vec3 p,n;attribute vec2 t;varying vec2 T;uniform mat3 r;uniform vec3 c;uniform vec2 k,o;varying vec3 N;
void main(){T=t;vec3 q=r*(p-c);N=r*n;gl_Position=vec4(q.x*k.x+o.x,q.y*k.y+o.y,-q.z*0.001,1.0);}`],
 [gl.FRAGMENT_SHADER,`precision mediump float;uniform vec3 col;uniform sampler2D tx;uniform float use;varying vec3 N;varying vec2 T;
void main(){float l=0.3+0.7*abs(dot(normalize(N),normalize(vec3(0.3,0.4,1.0))));vec3 b=use>0.5?texture2D(tx,T).rgb:col;gl_FragColor=vec4(b*l,1.0);}`]
].forEach(([t,src])=>{const s=gl.createShader(t);gl.shaderSource(s,src);gl.compileShader(s);gl.attachShader(prog,s);});
gl.linkProgram(prog);gl.useProgram(prog);gl.enable(gl.DEPTH_TEST);
const U=x=>gl.getUniformLocation(prog,x);

function upload(mesh){ // unindexed, smooth normals
  const nr=mesh.v.map(()=>[0,0,0]),t=mesh.tri;
  for(let i=0;i<t.length;i+=3){
    const[a,b,c]=[0,1,2].map(j=>mesh.v[t[i+j]]);
    const e=b.map((x,j)=>x-a[j]),g=c.map((x,j)=>x-a[j]);
    const n=[e[1]*g[2]-e[2]*g[1],e[2]*g[0]-e[0]*g[2],e[0]*g[1]-e[1]*g[0]];
    for(let j=0;j<3;j++)for(let k=0;k<3;k++)nr[t[i+j]][k]+=n[k];
  }
  const data=new Float32Array(t.flatMap(i=>[...mesh.v[i],...nr[i],...(mesh.uv?mesh.uv[i]:[0,0])]));
  const vb=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,vb);
  gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);
  return{vb,count:t.length,v:mesh.v,tri:t,uv:!!mesh.uv,file:(mesh.path||"").split(/[\\\/]/).pop()};
}

async function addFiles(input){
  const errors=[];
  for(const file of [...input.files]){
    try{
      const meshes=parseNIF(await file.arrayBuffer()).map(upload);
      parts.push({name:file.name,meshes,on:true,...saved(file.name),col:COLORS[nextColor++%COLORS.length]});
    }catch(e){errors.push(file.name+": "+e.message);}
  }
  input.value="";applyCache();align();fit();refresh();
  if(errors.length)document.getElementById("info").textContent=errors.join(" | ");
}

let sel=null,mode=0,pan=[0,0],view={c:[0,0,0],size:1};
const texCache={};
function applyCache(){for(const pt of parts)for(const m of pt.meshes){const t=texCache[m.file.toLowerCase()];if(t)m.tex=t;}}
const el=x=>document.getElementById(x);
function saved(name){
  try{const d=JSON.parse(localStorage.getItem("pos2:"+name));if(d)return d;}catch(e){}
  return{off:[0,0,0],lock:false};
}
function save(pt){try{localStorage.setItem("pos2:"+pt.name,JSON.stringify({off:pt.off,lock:pt.lock}));}catch(e){}}

const posOf=pt=>pt.off.map((x,k)=>x+pt.auto[k]);
const zSize=pt=>{let a=1e9,b=-1e9;for(const m of pt.meshes)for(const v of m.v){a=Math.min(a,v[2]);b=Math.max(b,v[2]);}return b-a;};
// the body (tallest part) snaps to the head, hands and feet
function align(){
  for(const pt of parts){pt.auto=[0,0,0];pt.seam=pt.seam||seamPoints(pt.meshes);}
  const body=parts.reduce((a,b)=>!a||zSize(b)>zSize(a)?b:a,null);
  if(body&&zSize(body)>60)body.auto=seamOffset(body.seam,parts.filter(p=>p!==body).flatMap(p=>p.seam));
}

// camera is fitted only when parts are added, so dragging does not shift it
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
const moveBtn=button("โหมด: หมุน",()=>mode=(mode+1)%3);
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
      // manual choice: a single file with a different name goes to that material
      if(!known&&files.length===1&&texTarget)for(const m of texTarget)m.tex=tex;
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

function decodeDDS(buf){ // DXT1 / DXT3 / DXT5, top mip
  const d=new DataView(buf),h=d.getUint32(12,true),w=d.getUint32(16,true);
  const cc=String.fromCharCode(...new Uint8Array(buf,84,4));
  if(!["DXT1","DXT3","DXT5"].includes(cc))throw Error("รองรับ DDS แบบ DXT1/3/5 เท่านั้น");
  const img=new Uint8Array(w*h*4).fill(255);
  const rgb=c=>[(c>>11)*255/31,((c>>5)&63)*255/63,(c&31)*255/31];
  let p=128;
  for(let y=0;y<h;y+=4)for(let x=0;x<w;x+=4){
    if(cc!=="DXT1")p+=8; // alpha not needed for preview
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
  moveBtn.textContent=["โหมด: หมุน","โหมด: ย้ายชิ้น","โหมด: ย้ายทั้งตัว"][mode];
  if(!parts.includes(sel))sel=parts[0]||null;
  const list=el("list");list.textContent="";
  parts.forEach((pt,i)=>{
    const row=document.createElement("div"),name=document.createElement("span");
    row.className="part";name.textContent=(pt===sel?"▶ ":"")+pt.name;
    name.style.color=`rgb(${pt.col.map(x=>x*255)})`;
    name.onclick=()=>{sel=pt;refresh();};
    row.append(name,
      button(pt.lock?"🔒":"🔓",()=>{pt.lock=!pt.lock;save(pt);}),
      button("คืน",()=>{if(!pt.lock){pt.off=[0,0,0];save(pt);}}),
      button(pt.on?"ซ่อน":"แสดง",()=>pt.on=!pt.on),
      button("✕",()=>{parts.splice(i,1);align();}));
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

function draw(){
  cv.width=cv.clientWidth*devicePixelRatio;cv.height=cv.clientHeight*devicePixelRatio;
  gl.viewport(0,0,cv.width,cv.height);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  const{c,size}=view;
  gl.uniform2f(U("o"),...pan);
  const a=Math.cos(yaw),b=Math.sin(yaw),e=Math.cos(pitch),g=Math.sin(pitch);
  // NIF is Z-up, front = +Y. Column-major view rotation.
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
}

const touch=new Map();
cv.onpointerdown=e=>{cv.setPointerCapture(e.pointerId);touch.set(e.pointerId,e);};
cv.onpointerup=cv.onpointercancel=e=>{touch.delete(e.pointerId);if(mode===1&&sel)save(sel);};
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
    if(sel&&!sel.lock){
      const asp=cv.clientWidth/cv.clientHeight,sc=1.8*zoom/view.size;
      const X=(e.clientX-old.clientX)*2/cv.clientWidth/(sc/Math.max(asp,1));
      const Y=-(e.clientY-old.clientY)*2/cv.clientHeight/(sc*Math.min(asp,1));
      const a=Math.cos(yaw),b=Math.sin(yaw),c=Math.cos(pitch),g=Math.sin(pitch);
      const right=[-a,b,0],up=[g*b,g*a,c];
      sel.off=sel.off.map((v,k)=>v+right[k]*X+up[k]*Y);
    }
  }else{
    yaw+=(e.clientX-old.clientX)*.01;
    pitch=Math.max(-1.5,Math.min(1.5,pitch+(e.clientY-old.clientY)*.01));
  }
  touch.set(e.pointerId,e);draw();
};
