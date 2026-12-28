import * as T from 'three';
import type { Mouth } from '../motion/speech';
import type { CharacterStateSnapshot } from './characterTypes';

// Model coordinates are in the artist's 1532 x 2048 landmark space. +Z faces the camera.
// A bounded frontal bust for conversational views. The illustration supplies albedo.
const W = 1532, H = 2048;
const clamp = (a: number) => Math.max(0, Math.min(1, a));
function smooth(a: number, b: number, x: number) {
  const k = clamp((x-a)/(b-a));
  return k*k*(3-2*k);
}
function shape(x: number, y: number, rx: number, ry: number) {
  return Math.exp(-((x/rx)**2 + (y/ry)**2));
}
function sculpt(x:number, y:number) {
  const u = x - 806 + (y-505)*0.124;
  const v = y - 470 - u*.13;
  const skull = Math.sqrt(Math.max(0, 1-(u/405)**2-(v/465)**2)) * 358;
  const jaw = smooth(730,900,y) * smooth(40,310,Math.abs(u)) * 65;
  const side = Math.abs(u);
  const eyes = shape(side-124,v-78,88,62);
  const cheeks = shape(side-140,v-155,107,84);
  const nose = shape(u-14,v-178,35,92) * 43 + shape(u-14,v-210,36,32)*23;
  const lips = shape(x-782,y-751,94,50) * 20;
  const face = skull + nose + cheeks*22 - 18*eyes + lips - jaw;
  const neck = 82 + 100*Math.sqrt(Math.max(0,1-((x-745)/159)**2));
  const chest = 20 + 237*Math.sqrt(Math.max(0,1-((x-760)/740)**2));
  const hair = 64 + 50*Math.cos(side/79) + 135*shape(side-320,y-1150,121,780);
  const base = neck + (chest-neck)*smooth(875,1120,y);
  const body = base+(hair-base)*smooth(145,262,side);
  const blend = smooth(765,894,y+Math.min(side*.33,91));
  return face + (body-face)*blend;
}
const seam = (x:number) => 751.5 + .148*(x-781) + 3.1*(1-((x-781)/58)**2);

function buildBust() {
  const pos:number[]=[], uv:number[]=[], parts:number[]=[], faces:number[]=[];
  // Adjacent strips share column coordinates. Duplicate the lip boundary so
  // the jaw can separate from the upper lip without stretching the lip line.
  function surface(cols:number, rows:number, point:(u:number,v:number)=>number[]) {
    const base = pos.length/3;
    for(let j=0;j<=rows;j++) for(let i=0;i<=cols;i++) {
      const [x,y,part=0,a=0,b=0,c=0,offset=0] = point(i/cols,j/rows);
      pos.push(x,y,sculpt(x,y)+offset);
      uv.push(x/W,1-y/H);
      parts.push(part,a,b,c);
      if(i && j) {
        const n=base+j*(cols+1)+i;
        faces.push(n-cols-2,n-1,n,n-cols-2,n,n-cols-1);
      }
    }
  }
  for(const lower of [false,true]) {
    surface(180,lower?84:88,(u,v)=>{
      const x=u*W, split=seam(Math.max(723,Math.min(839,x)));
      const y=lower ? split+(H-split)*v**1.33 : split*(1-(1-v)**1.2);
      return [x,y,0,lower?1:0];
    });
  }
  // Recessed oral cavity with a curved upper tooth edge and lower tongue.
  surface(40,18,(u,v)=>{
    const x=723+116*u;
    return [x,seam(x),1,v,u,0,1.4];
  });
  // Independent upper eyelids with curved lash rims. Coordinates follow each
  // eye's individual canthi and lid slope, including the natural head tilt.
  for(const [x0,x1,y0,y1,arc,depth] of [[610,753,526,554,39,30],[875,1010,582,583,33,37]]) {
    surface(44,12,(u,v)=>{
      const x=x0+(x1-x0)*u, curve=Math.sin(Math.PI*u)**.74;
      const y=y0+(y1-y0)*u-arc*curve;
      return [x,y,2,v,(arc+depth)*curve,curve,6];
    });
  }
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  geometry.setAttribute('part',new T.Float32BufferAttribute(parts,4));
  geometry.setIndex(faces);
  geometry.computeVertexNormals();
  return geometry;
}

const vertexShader = /* glsl */`
attribute vec4 part;
uniform vec4 pose;
uniform vec4 mouth;
uniform vec4 expression;
varying vec2 tex;
varying vec4 zone;
varying float shade;
mat2 rotation(float a){return mat2(cos(a),sin(a),-sin(a),cos(a));}
float bell(vec2 d){return exp(-dot(d,d));}
void main(){
  vec3 p=position;
  tex=uv;
  zone=part;
  float head=1.-smoothstep(842.,1100.,p.y);
  float faceX=p.x-806.+(p.y-505.)*.124;
  float lower=part.y;
  float k=(p.x-781.)/58.;
  float gap=max(0.,1.-k*k);
  float dy=p.y-754.-8.58*k;
  float area=bell(vec2(k*.69,dy/85.));
  if(part.x>1.5){
    p.y+=part.y*part.z*expression.x;
    p.z+=sin(part.y*3.14159)*7.+(p.y-position.y)*.12+expression.x*24.;
  } else {
    // Hinge the mandible and draw in the lip corners for rounded vowels.
    float jaw=mouth.x*smoothstep(640.,812.,p.y)*(1.-smoothstep(843.,946.,p.y))*
       (1.-smoothstep(28.,183.,abs(faceX)));
    p.y+=jaw*13.;
    p.z-=jaw*7.;
    p.y+=gap*(lower-.22)*mouth.x*38.*exp(-abs(dy)/53.);
    p.x+=area*k*(mouth.z*6.-mouth.y*17.);
    p.z+=area*(mouth.y*12.+mouth.x*3.);
    p.y-=mouth.w*bell(vec2((abs(k)-.94)*2.,dy/42.))*7.;
    float brow=bell(vec2((abs(faceX)-123.)/86.,(p.y-476.-faceX*.14)/22.));
    p.y-=brow*expression.y*9.;
    float eyes=bell(vec2((abs(faceX)-123.)/40.,(p.y-558.-faceX*.15)/32.));
    p.x+=expression.z*eyes; p.y+=expression.w*eyes;
  }
  // Articulated head/neck joint in 3D, with smaller follow-through at the shoulders.
  vec3 q=p-vec3(771.,848.,110.);
  q.xz=rotation(pose.x*head)*q.xz;
  q.yz=rotation(pose.y*head)*q.yz;
  q.xy=rotation(pose.z*head)*q.xy;
  p=q+vec3(771.,848.,110.);
  p.y-=pose.w*(1.-smoothstep(1030.,1640.,p.y))*(1.-head*.49);
  p.z+=pose.w*(1.-head);
  shade=1.+.38*(pose.x*normal.x+pose.y*normal.y);
  gl_Position=projectionMatrix*modelViewMatrix*vec4(p.x,-p.y,p.z,1.);
}
`;
const fragmentShader=/* glsl */`
uniform sampler2D artwork;
uniform vec4 mouth;
uniform vec4 expression;
varying vec2 tex;
varying vec4 zone;
varying float shade;
void main(){
  vec4 color=texture2D(artwork,tex);
  if(zone.x>1.5){
    if(expression.x<.015) discard;
    float edge=smoothstep(.87, .985, zone.y);
    vec3 skin=mix(vec3(.92,.60,.50),vec3(.74,.42,.35),zone.y);
    color=vec4(mix(skin,vec3(.019,.012,.018),edge),smoothstep(.01,.16,zone.w)*smoothstep(0.,.16,expression.x));
  }else if(zone.x>.5){
    if(mouth.x<.036) discard;
    float u=zone.z*2.-1.;
    float v=zone.y;
    float tongue=smoothstep(.48,1.,v-u*u*.24);
    float teeth=(1.-smoothstep(.08,.18,v+u*u*.13))*smoothstep(.18,.55,mouth.x);
    vec3 inside=mix(vec3(.086,.016,.024),vec3(.55,.125,.12),tongue);
    inside=mix(inside,vec3(.96,.78,.69),teeth);
    color=vec4(mix(vec3(.105,.024,.022),inside,smoothstep(0.,.12,min(v,1.-v))),1.);
  }
  if(color.a<.025) discard;
  gl_FragColor=vec4(color.rgb*shade,color.a);
  #include <colorspace_fragment>
}
`;

export class PortraitRig {
  private renderer:T.WebGLRenderer;
  private scene=new T.Scene();
  private camera=new T.OrthographicCamera(0,W,0,-H,1,3000);
  private geometry=buildBust();
  private texture:T.Texture;
  private pose=new T.Vector4();
  private expression=new T.Vector4();
  private mouth=new T.Vector4();
  private material:T.ShaderMaterial;
  private last=0;
  private glanceAt=0;
  private glance=0;
  private breath=0;
  private rate=0.24;
  private fixedFrame = false;
  private prevState='';
  private prevGesture='';
  private nodAt=-10000;
  private gestureAt=-10000;
  private speakPhase=0;
  constructor(canvas:HTMLCanvasElement, image:HTMLImageElement) {
    this.renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:'low-power'});
    this.renderer.setClearColor(0,0);
    this.renderer.debug.onShaderError = () => { throw new Error('Portrait shader is unavailable'); };
    this.camera.position.z=1350;
    this.texture=new T.Texture(image);
    this.texture.colorSpace=T.SRGBColorSpace;
    this.texture.needsUpdate=true;
    this.material=new T.ShaderMaterial({uniforms:{
      artwork:{value:this.texture},pose:{value:this.pose},expression:{value:this.expression},mouth:{value:this.mouth}
    },vertexShader,fragmentShader,transparent:true,side:T.DoubleSide,forceSinglePass:true});
    this.scene.add(new T.Mesh(this.geometry,this.material));
    canvas.dataset.renderer='webgl-bust';
  }
  draw(s:CharacterStateSnapshot, audio:Mouth|undefined, blink:number, motion:boolean, floating:boolean,w:number,h:number){
    if (!motion && this.fixedFrame && this.renderer.domElement.width === w && this.renderer.domElement.height === h) return;
    this.fixedFrame = !motion;
    const now=performance.now();
    const dt=Math.min(.1,(now-this.last)/1000);
    this.last=now;
    const ease=(v:number,t:number,speed:number)=>t+(v-t)*Math.exp(-dt*speed);
    if(now>=this.glanceAt){
      this.glanceAt=now+1250+Math.random()*2750;
      this.glance=this.glance===0 ? Math.random()*2-1 : 0;
    }
    if(s.state!==this.prevState && (s.speaking || s.state==='LISTENING' || s.state==='HAPPY'))this.nodAt=now;
    this.prevState=s.state;
    if(s.gesture!==this.prevGesture && s.gesture!=='none')this.gestureAt=now;
    this.prevGesture=s.gesture;
    const t=(now-this.nodAt)/215;
    const nod=t<5?t*Math.exp(1-t):0;
    const gt=Math.max(0,(now-this.gestureAt)/1000);
    const greetBow=s.gesture==='greeting' && gt<1.1 ? Math.sin((gt/1.1)*Math.PI) : 0;
    if(s.speaking){this.speakPhase+=dt*5.4;} else {this.speakPhase*=Math.exp(-dt*4);}
    const explainSway=s.gesture==='explaining'||s.speaking ? Math.sin(this.speakPhase)*0.015 : 0;
    const thinking=s.state==='THINKING';
    const listening=s.state==='LISTENING';
    const gaze=thinking ? -.93 : this.glance;
    const open=audio && audio.viseme!=='MBP'?clamp(audio.open):0;
    if(!motion){
      this.mouth.set(0,0,0,0);
    } else if(!audio){
      this.mouth.x=ease(this.mouth.x,0,26);
      this.mouth.y=ease(this.mouth.y,0,24);
      this.mouth.z=ease(this.mouth.z,0,24);
      if(this.mouth.x<0.004)this.mouth.x=0;
    } else {
      const targetOpen = audio.viseme==='FV' ? Math.max(open*0.65,0.12) : open;
      this.mouth.x=ease(this.mouth.x,targetOpen,targetOpen>this.mouth.x?39:28);
      this.mouth.y=ease(this.mouth.y,audio.round*targetOpen,31);
      this.mouth.z=ease(this.mouth.z,audio.wide*targetOpen,31);
    }
    const targetSmile = s.expression==='happy'||s.gesture==='greeting' ? 1 : s.expression==='concerned' ? -.65 : listening ? .24 : 0;
    this.mouth.w=motion ? ease(this.mouth.w,targetSmile,7) : 0;
    this.breath+=dt*this.rate*2*Math.PI;
    if(this.breath>=2*Math.PI){this.breath-=2*Math.PI;this.rate=.18+Math.random()*.08;}
    const breathLift=Math.sin(this.breath)*3.4+Math.sin(this.breath*2.)*0.42;
    const targetBrow=s.expression==='surprised' ? 1 : thinking ? .64 : s.expression==='concerned' ? -.42 : greetBow*.45+nod*.36+(listening?.18:0);
    this.expression.set(blink,ease(this.expression.y,targetBrow,10),
      ease(this.expression.z,gaze*5,24),ease(this.expression.w,thinking?-4:1.5*gaze,20));
    this.pose.set(ease(this.pose.x,.041*gaze+explainSway,4),ease(this.pose.y,-.038*nod-.055*greetBow-.012*this.mouth.x+Math.sin(this.breath*0.5)*.008,10),
      ease(this.pose.z,(listening?-.026:0)+gaze*.012+greetBow*.024+explainSway*.65,4),breathLift);
    if(!motion){this.pose.set(0,0,0,0);this.expression.set(0,0,0,0);}

    const size=this.renderer.domElement;
    if(size.width!==w || size.height!==h)this.renderer.setSize(w,h,false);
    const home = !floating && !!size.closest('.night:not(.night-drawer)');
    const top = home ? .025 : floating ? .108 : (w/h < .88 ? .108 : .032);
    const scale=home ? Math.min(w/W*1.045,h/1850) : Math.min(w/W*1.17,h*(1-top)/(floating?1800:1610));
    const camera=this.camera;
    camera.left=W/2-w/(2*scale);camera.right=W-camera.left;
    camera.top=h*top/scale;camera.bottom=camera.top-h/scale;
    camera.updateProjectionMatrix();
    this.renderer.render(this.scene,camera);
  }
  dispose(){
    this.texture.dispose();this.material.dispose();this.geometry.dispose();this.renderer.dispose();
  }
}
