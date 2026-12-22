let parts=[],yaw=0,pitch=0,zoom=1,nextColor=0;
const COLORS=[[.85,.66,.55],[.55,.7,.9],[.6,.82,.6],[.9,.75,.4],[.75,.6,.88],[.9,.55,.55]];
const cv=document.getElementById("gl"),gl=cv.getContext("webgl");
const prog=gl.createProgram();
[[gl.VERTEX_SHADER,`attribute vec3 p,n;uniform mat3 r;uniform vec3 c;uniform vec2 k;varying vec3 N;
void main(){vec3 q=r*(p-c);N=r*n;gl_Position=vec4(q.x*k.x,q.y*k.y,-q.z*0.001,1.0);}`],
 [gl.FRAGMENT_SHADER,`precision mediump float;uniform vec3 col;varying vec3 N;
void main(){float l=0.3+0.7*abs(dot(normalize(N),normalize(vec3(0.3,0.4,1.0))));gl_FragColor=vec4(col*l,1.0);}`]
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
  const data=new Float32Array(t.flatMap(i=>[...mesh.v[i],...nr[i]]));
  const vb=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,vb);
  gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);
  return{vb,count:t.length,v:mesh.v};
}

async function addFiles(input){
  const errors=[];
  for(const file of [...input.files]){
    try{
      const meshes=parseNIF(await file.arrayBuffer()).map(upload);
      parts.push({name:file.name,meshes,on:true,z:0,col:COLORS[nextColor++%COLORS.length]});
    }catch(e){errors.push(file.name+": "+e.message);}
  }
  input.value="";refresh();
  if(errors.length)document.getElementById("info").textContent=errors.join(" | ");
}

function refresh(){
  const list=document.getElementById("list");list.textContent="";
  parts.forEach((pt,i)=>{
    const row=document.createElement("div"),name=document.createElement("span");
    row.className="part";name.textContent=pt.name;
    name.style.color=`rgb(${pt.col.map(x=>x*255)})`;row.append(name);
    [[pt.on?"ซ่อน":"แสดง",()=>pt.on=!pt.on],["↑",()=>pt.z+=1],["↓",()=>pt.z-=1],["✕",()=>parts.splice(i,1)]]
    .forEach(([label,fn])=>{const b=document.createElement("button");b.textContent=label;
      b.onclick=()=>{fn();refresh();};row.append(b);});
    list.append(row);
  });
  document.getElementById("info").textContent=parts.length?`${parts.length} parts loaded`:"No file loaded";
  draw();
}

function draw(){
  cv.width=cv.clientWidth*devicePixelRatio;cv.height=cv.clientHeight*devicePixelRatio;
  gl.viewport(0,0,cv.width,cv.height);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  const lo=[1e9,1e9,1e9],hi=[-1e9,-1e9,-1e9];
  for(const pt of parts)if(pt.on)for(const m of pt.meshes)for(const v of m.v)
    for(let k=0;k<3;k++){const x=v[k]+(k==2?pt.z:0);lo[k]=Math.min(lo[k],x);hi[k]=Math.max(hi[k],x);}
  if(lo[0]>hi[0])return;
  const c=lo.map((x,k)=>(x+hi[k])/2),size=Math.max(...hi.map((x,k)=>x-lo[k]));
  const a=Math.cos(yaw),b=Math.sin(yaw),e=Math.cos(pitch),g=Math.sin(pitch);
  // NIF is Z-up, front = +Y. Column-major view rotation.
  gl.uniformMatrix3fv(U("r"),false,[-a,g*b,e*b, b,g*a,e*a, 0,e,-g]);
  const sc=1.8*zoom/size,asp=cv.width/cv.height;
  gl.uniform2f(U("k"),sc/Math.max(asp,1),sc*Math.min(asp,1));
  for(const pt of parts)if(pt.on){
    gl.uniform3f(U("c"),c[0],c[1],c[2]-pt.z);gl.uniform3fv(U("col"),pt.col);
    for(const m of pt.meshes){
      gl.bindBuffer(gl.ARRAY_BUFFER,m.vb);
      ["p","n"].forEach((name,i)=>{const l=gl.getAttribLocation(prog,name);
        gl.enableVertexAttribArray(l);gl.vertexAttribPointer(l,3,gl.FLOAT,false,24,i*12);});
      gl.drawArrays(gl.TRIANGLES,0,m.count);
    }
  }
}

const touch=new Map();
cv.onpointerdown=e=>{cv.setPointerCapture(e.pointerId);touch.set(e.pointerId,e);};
cv.onpointerup=cv.onpointercancel=e=>touch.delete(e.pointerId);
cv.onpointermove=e=>{
  const old=touch.get(e.pointerId);if(!old)return;
  const other=[...touch.values()].find(t=>t.pointerId!==e.pointerId);
  if(other){
    const dist=t=>Math.hypot(t.clientX-other.clientX,t.clientY-other.clientY);
    zoom*=dist(e)/(dist(old)||1);
  }else{
    yaw+=(e.clientX-old.clientX)*.01;
    pitch=Math.max(-1.5,Math.min(1.5,pitch+(e.clientY-old.clientY)*.01));
  }
  touch.set(e.pointerId,e);draw();
};
