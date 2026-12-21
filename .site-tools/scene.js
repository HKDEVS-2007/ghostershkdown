import * as T from 'three';

const el = document.querySelector('.object');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const canvas = document.createElement('canvas');
const renderer = new T.WebGLRenderer({canvas, alpha:true, antialias:true, powerPreference:'low-power',preserveDrawingBuffer:location.search.includes('poster')});
const scene = new T.Scene(), camera = new T.OrthographicCamera(-3.4,3.4,3.4,-3.4,.1,60);
camera.position.set(0,5.4,15);
camera.lookAt(0,0,0);
const group = new T.Group(), dock = new T.Group();
scene.add(group);
group.add(dock);
dock.rotation.y = -.61;
const vertexShader = `
varying vec3 p, n, eye;
void main(){
  p=position;
  n=normalize(normalMatrix*normal);
  vec4 mv=modelViewMatrix*vec4(position,1.);
  eye=-mv.xyz;
  gl_Position=projectionMatrix*mv;
}`;
const fragmentShader = `
varying vec3 p, n, eye;
uniform float layer;
uniform float time;
float bell(float d,float width){return exp(-d*d/(width*width));}
void main(){
  vec3 N=normalize(n);
  vec3 V=normalize(eye);
  vec3 R=reflect(-V,N);
  float edge=pow(1.-abs(dot(V,N)),3.);
  vec3 ice=vec3(.88,.84,1.);
  vec3 iris=vec3(.47,.27,1.);
  float x=p.x, y=p.y;
  float s=R.x*.6+R.y+.15*x;
  vec3 studio=vec3(.03,.018,.075)+
    ice*(bell(s-.66,.17)*1.4+bell(s+.36,.038)*1.4+bell(R.x+.85,.11)*1.2)+
    iris*(bell(s+.74,.29)*1.6+bell(R.x-.66,.19)*1.2)+
    vec3(.5,.72,1.)*bell(s-.13,.03);
  vec3 color;
  if(layer<0.){
    float t=(y+1.4)/2.9;
    float wave=y+.56*x-.2*x*x+.17*sin(time*.7);
    vec3 face=mix(vec3(.41,.16,.91),vec3(.9,.87,1.),t);
    face+=.18*ice*bell(wave-.73,.45)+.1*ice*bell(wave+.52,.21);
    face-=vec3(.18,.24,.05)*bell(wave+.12,.43);
    face+=vec3(.28,.17,.04)*bell(t-.04,.26);
    face+=vec3(.17,.18,.2)*bell(x+.37,.10);
    face+=studio*.095;
    color=mix(studio*.85+vec3(.05,.025,.16),face,smoothstep(.254,.296,p.z));
    color+=edge*ice*1.3;
    color+=ice*.76*bell(p.z-.272,.012);
    color+=iris*.54*bell(p.z+.255,.033);
  }else{
    float u=x*.89-p.y*.53;
    vec3 side=studio*.29+vec3(.025,.013,.064)+ice*(bell(u+1.40,.095)*.8+bell(u-.47,.44)*.23);
    side+=vec3(.43,.19,.91)*bell(p.z-.011,.058);
    vec3 surface=mix(vec3(.06,.037,.13),vec3(.37,.30,.56),smoothstep(-1.6,1.7,p.y));
    surface+=iris*.75*exp(-1.25*(x*x+y*y));
    surface+=ice*.22*bell(y-.45*x-.8,.6);
    float dist=length(max(abs(p.xy)-1.05,0.));
    surface+=vec3(.53,.32,1.)*bell(dist-.375,.074);
    surface+=ice*.67*bell(dist-.382,.012);
    surface+=ice*.23*bell(dist-.235,.009);
    color=mix(side,surface,smoothstep(.085,.105,p.z));
    color+=edge*ice*.33+ice*.47*bell(p.z-.087,.012);
    if(layer>0.)color+=iris*.07;
  }
  gl_FragColor=vec4(color,1.);
}`;
const time={value:0};
function shapeMesh(shape, depth, bevel, layer){
  const geometry = new T.ExtrudeGeometry(shape,{depth,bevelThickness:bevel,bevelSize:bevel,bevelSegments:16,curveSegments:32});
  geometry.translate(0,0,-depth/2);
  return new T.Mesh(geometry,new T.ShaderMaterial({vertexShader,fragmentShader,uniforms:{time,layer:{value:layer}}}));
}
// Fillet each turn of the arrow before rounding its front and back edges.
function contour(points,r){
  const path=new T.Shape(), pts=points.map(v=>new T.Vector2(...v));
  pts.forEach((p,i)=>{
    const toward=j=>p.clone().add(pts[(i+j+pts.length)%pts.length].clone().sub(p).setLength(r));
    const a=toward(-1), b=toward(1);
    if(i)path.lineTo(a.x,a.y);else path.moveTo(a.x,a.y);
    path.quadraticCurveTo(p.x,p.y,b.x,b.y);
  });
  path.closePath();
  return path;
}
const arrow=shapeMesh(contour([[-.405,1.36],[.405,1.36],[.405,-.15],[1.39,-.15],[0,-1.49],[-1.39,-.15],[-.405,-.15]],.145),.41,.094,-1);
group.add(arrow);
const plate=contour([[-1.47,1.47],[1.47,1.47],[1.47,-1.47],[-1.47,-1.47]],.52);
const layers=[];
for(let i=0;i<3;i++){
  const mesh=shapeMesh(plate,.104,.055,i);
  mesh.rotation.x=-Math.PI/2;
  dock.add(mesh);
  const core=new T.Mesh(new T.ExtrudeGeometry(plate,{depth:.028,bevelEnabled:false,curveSegments:24}),new T.MeshBasicMaterial({color:0xd2aaff}));
  core.rotation.x=-Math.PI/2;
  core.position.y=-.151;
  if(i<2)dock.add(core);
  layers.push({mesh,core});
}
// Soft lens highlights placed in 3D space.
function flare(parent,xyz,size,hue,alpha,star=false){
  const image=document.createElement('canvas');
  image.width=image.height=256;
  const c=image.getContext('2d');
  c.translate(128,128);
  for(const scale of star?[1,.09,11]:[1]){
    c.save(); c.scale(Math.min(1,scale),Math.min(1,1/scale));
    const g=c.createRadialGradient(0,0,0,0,0,128);
    g.addColorStop(0,'white');g.addColorStop(.18,'rgba(255,255,255,.5)');g.addColorStop(1,'rgba(255,255,255,0)');
    c.fillStyle=g;c.fillRect(-128,-128,256,256);c.restore();
  }
  const glow=new T.Sprite(new T.SpriteMaterial({map:new T.CanvasTexture(image),color:hue,transparent:true,opacity:alpha,depthWrite:false,depthTest:false,blending:T.AdditiveBlending}));
  glow.position.set(...xyz);glow.scale.set(...size,1);parent.add(glow);
  return glow;
}
flare(group,[0,-1,0],[3.3,.84],0x9960ff,.85);
flare(group,[0,-1.66,1.8],[4.12,.62],0x8038ff,.75);
flare(arrow,[-.4,1.435,.25],[.67,.67],0xeeeaff,.86,true);
flare(arrow,[1.28,-.085,.27],[.42,.42],0xc6baff,.7,true);
flare(group,[-1.73,-1.2,.7],[.6,.6],0xb290ff,.64,true);
const dust=new T.BufferGeometry(), points=[];
let seed=82;
const rand=()=> (seed=seed*16807%2147483647)/2147483647;
for(let i=0;i<185;i++)points.push((rand()-.5)*6.3,(rand()-.5)*5.5,(rand()-.5)*4);
dust.setAttribute('position',new T.Float32BufferAttribute(points,3));
const sparks=new T.Points(dust,new T.PointsMaterial({size:.013,color:0xcbb6ff,transparent:true,opacity:.64}));
scene.add(sparks);
let tx=0,ty=0,scroll=0,visible=true,raf=0,previous=0;
function draw(now=0){
  raf=0;
  if(!visible || document.hidden)return;
  const animate=!motion.matches&&!location.search.includes('poster');
  if(animate)raf=requestAnimationFrame(draw);
  if(animate && now && now-previous<30)return;
  previous=now;
  time.value=animate?now*.001:0;
  const t=time.value;
  scroll+=(Math.min(1,window.scrollY/innerHeight)-scroll)*.12;
  group.rotation.y+=((animate?tx*.32+scroll*.85:0)-group.rotation.y)*.085;
  group.rotation.x+=((animate?ty*.14:0)-group.rotation.x)*.07;
  arrow.rotation.y=-.43+Math.sin(t*.57)*.115;
  arrow.position.y=1.025+Math.sin(t*1.3)*.095+(animate?scroll*.42:0);
  sparks.rotation.y=t*.045;
  layers.forEach(({mesh,core},i)=>{
    mesh.position.y=-1.12-i*(.4+Math.sin(t*1.3)*.024+(animate?scroll*.29:0));
    core.position.y=mesh.position.y-.158;
  });
  renderer.render(scene,camera);
}
function wake(){if(!raf)draw()}
new ResizeObserver(()=>{
  const w=el.clientWidth;
  renderer.setSize(Math.min(1500,w*Math.min(2,devicePixelRatio)),Math.min(1500,w*Math.min(2,devicePixelRatio)),false);
  wake();
}).observe(el);
new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;wake()}).observe(el);
el.addEventListener('pointermove',e=>{
  const b=el.getBoundingClientRect();tx=(e.clientX-b.left)/b.width-.5;ty=(e.clientY-b.top)/b.height-.5;
});
el.addEventListener('pointerleave',()=>{tx=ty=0});
document.addEventListener('visibilitychange',wake);
motion.addEventListener('change',wake);
canvas.addEventListener('webglcontextlost',()=>el.classList.remove('rendered'));
el.append(canvas);
draw();
el.classList.add('rendered');
