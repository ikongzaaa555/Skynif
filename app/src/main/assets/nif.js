// Skyrim LE (Oldrim) NIF reader: version 20.2.0.7, BS version 83
const I={R:[1,0,0,0,1,0,0,0,1],t:[0,0,0],s:1};
const rot=(R,v)=>[0,1,2].map(i=>R[i*3]*v[0]+R[i*3+1]*v[1]+R[i*3+2]*v[2]);
const apply=(m,v)=>rot(m.R,v).map((x,i)=>x*m.s+m.t[i]);
function mul(a,b){
  const R=[];
  for(let i=0;i<3;i++)for(let j=0;j<3;j++)
    R.push(a.R[i*3]*b.R[j]+a.R[i*3+1]*b.R[3+j]+a.R[i*3+2]*b.R[6+j]);
  return {R,t:apply(a,b.t),s:a.s*b.s};
}
function parseNIF(buf){
  const d=new DataView(buf),u=new Uint8Array(buf);let p=0;
  const u8=()=>d.getUint8(p++);
  const u16=()=>(p+=2,d.getUint16(p-2,true));
  const u32=()=>(p+=4,d.getUint32(p-4,true));
  const i32=()=>(p+=4,d.getInt32(p-4,true));
  const f=()=>(p+=4,d.getFloat32(p-4,true));
  const arr=(n,fn)=>Array.from({length:n},fn);
  const str=n=>new TextDecoder().decode(u.subarray(p,p+=n));

  while(p<u.length&&u[p++]!==10);
  const ver=u32();u8();const uv=u32(),nb=u32(),bs=u32();
  if(ver!==0x14020007||uv!==12||bs!==83)
    throw Error("รองรับเฉพาะ NIF ของ Skyrim Oldrim (ไฟล์ SE ต้องแปลงก่อน)");
  for(let i=0;i<3;i++){const n=u8();p+=n;}
  const types=arr(u16(),()=>str(u32()));
  const tIdx=arr(nb,u16),sizes=arr(nb,u32);
  const ns=u32();u32();const names=arr(ns,()=>str(u32()));arr(u32(),u32);
  const off=[];for(const s of sizes){off.push(p);p+=s;}
  const type=i=>types[tIdx[i]&0x7fff];
  const seek=i=>p=off[i];
  const xform=()=>{const R=arr(9,f),t=arr(3,f);return{R,t,s:f()};};
  const av=()=>{ // NiAVObject
    const name=names[i32()];const ne=u32();p+=ne*4;i32();const flags=u32();
    const t=arr(3,f),R=arr(9,f),s=f();i32();
    return{name,flags,m:{R,t,s}};
  };

  const nodes={},parent={},label={},shapes=[];
  for(let i=0;i<nb;i++){
    const ty=type(i);seek(i);
    if(ty.endsWith("Node")){
      const o=av();nodes[i]=o.m;label[i]=o.name;
      arr(u32(),i32).forEach(c=>parent[c]=i);
    }else if(/^(BSLOD|BSSegmented)?(Ni|BS)?Tri(Shape|Strips)$/.test(ty)){
      const o=av(),data=i32(),skin=i32();
      const nm=u32();p+=nm*8+5;
      shapes.push({i,o,data,skin,shader:i32()});
    }
  }
  const world=i=>{
    let m=nodes[i]||I;
    for(let k=parent[i];k!==undefined;k=parent[k])m=mul(nodes[k],m);
    return m;
  };

  const material=i=>{ // diffuse texture path and UV transform
    if(i<0||type(i)!=="BSLightingShaderProperty")return{path:"",o:[0,0],s:[1,1]};
    seek(i);p+=8;const ne=u32();p+=ne*4+12;
    const o=[f(),f()],s=[f(),f()],set=i32();
    let path="";
    if(set>=0){seek(set);if(u32()>0)path=str(u32());}
    return{path,o,s};
  };
  const out=[];
  for(const sh of shapes){
    if(sh.o.flags&1||sh.data<0)continue; // hidden
    seek(sh.data);i32();
    const nv=u16();p+=2;
    let v=u8()?arr(nv,()=>[f(),f(),f()]):[];
    const vf=u16();u32();
    if(u8())p+=nv*12*(vf&0x1000?3:1);
    p+=16;
    if(u8())p+=nv*16;
    const uvs=vf&1?arr(nv,()=>[f(),f()]):null;
    p+=6;
    const nt=u16(),tri=[];
    if(type(sh.data)==="NiTriStripsData"){
      const len=arr(u16(),u16);
      if(u8())for(const L of len){
        const s=arr(L,u16);
        for(let k=0;k+2<L;k++){
          const[a,b,c]=[s[k],s[k+1],s[k+2]];
          if(a!==b&&b!==c&&a!==c)tri.push(...(k&1?[a,c,b]:[a,b,c]));
        }
      }
    }else{
      u32();if(u8())for(let k=0;k<nt*3;k++)tri.push(u16());
    }
    const raw=v,skinBones=[];
    let m=mul(sh.i in parent?world(parent[sh.i]):I,sh.o.m);
    if(sh.skin>=0){ // bind pose: bone world * (mesh-to-bone)
      seek(sh.skin);const sd=i32();i32();i32();
      const bones=arr(u32(),i32);
      seek(sd);xform();const n=u32(),weighted=u8();
      for(let j=0;j<n;j++){
        const x=xform();p+=16;const c=u16(),idx=[],w=[];
        if(weighted)for(let k=0;k<c;k++){idx.push(u16());w.push(f());}
        skinBones.push({name:label[bones[j]],x,world:world(bones[j]),idx,w});
      }
      if(n)m=mul(skinBones[0].world,skinBones[0].x);
    }
    const mt=material(sh.shader);
    if(v.length&&tri.length)out.push({v:v.map(x=>apply(m,x)),tri,raw,bones:skinBones,path:mt.path,uv:uvs&&uvs.map(t=>[t[0]*mt.s[0]+mt.o[0],t[1]*mt.s[1]+mt.o[1]])});
  }
  out.nodes=Object.keys(nodes).map(i=>({name:label[i]||"",m:nodes[i],parent:label[parent[i]]}));
  if(!out.length&&!out.nodes.length)throw Error("ไม่พบ mesh ในไฟล์นี้");
  return out;
}

// open-edge vertices: where one body part joins another
function seamPoints(meshes){
  const out=new Map();
  for(const m of meshes){
    const key=m.v.map(p=>p.map(x=>x.toFixed(2)).join()),count=new Map();
    for(let i=0;i<m.tri.length;i+=3)for(let j=0;j<3;j++){
      const a=m.tri[i+j],b=m.tri[i+(j+1)%3];
      const k=key[a]<key[b]?key[a]+"|"+key[b]:key[b]+"|"+key[a];
      const e=count.get(k)||{n:0,a,b};e.n++;count.set(k,e);
    }
    for(const e of count.values())if(e.n===1)for(const i of [e.a,e.b])out.set(key[i],m.v[i]);
  }
  return [...out.values()];
}
// translation that makes the most body seam points touch the other parts
function seamOffset(body,others){
  const grid=new Set(),cell=p=>p.map(x=>Math.round(x*5));
  for(const q of others){
    const c=cell(q);
    for(let x=-1;x<2;x++)for(let y=-1;y<2;y++)for(let z=-1;z<2;z++)
      grid.add([c[0]+x,c[1]+y,c[2]+z].join());
  }
  const score=o=>body.reduce((n,p)=>n+grid.has(cell(p.map((x,k)=>x+o[k])).join()),0);
  let best=[0,0,0],top=score(best);
  const tried=new Set(),step=Math.max(1,Math.floor(body.length/150));
  for(let i=0;i<body.length;i+=step)for(const q of others){
    const o=q.map((x,k)=>x-body[i][k]);
    if(Math.hypot(...o)>8)continue;
    const id=cell(o).join();
    if(tried.has(id))continue;tried.add(id);
    const s=score(o);
    if(s>top){top=s;best=o;}
  }
  return top>=8?best:[0,0,0];
}
