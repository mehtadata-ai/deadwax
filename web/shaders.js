// All GLSL lives here. TRACE is a small path tracer; COMPOSE is the cheap pass that runs every frame.
// World units: 1 = 10 cm. y is up, the camera looks toward -z, the table top is y = 0.

export const VERT = `#version 300 es
void main(){ vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2); gl_Position=vec4(p*2.-1.,0.,1.); }`;

const CAMERA = `
uniform vec2 uRes; uniform vec3 uCamPos,uCamX,uCamY,uCamZ; uniform float uFocal;
vec3 camRay(vec2 px){ vec2 q=(px*2.-uRes)/uRes.y; return normalize(uCamX*q.x+uCamY*q.y+uCamZ*uFocal); }
uniform float uRecY;
#define REC_Y uRecY
const vec2 SPINDLE=vec2(-.5,0.); const float REC_R=1.5, LAB_R=.5;
const vec3 SLV_C=vec3(.45,1.82,-2.62); const float SLV_H=1.55, SLV_S=.1987, SLV_K=.9801, WALL_Z=-3.2;
const vec3 NXT_C=vec3(3.78,.306,.42); const float NXT_H=1.3; // the next record's sleeve, lying on the pile
const vec4 WALLBOX=vec4(-2.85,3.5,3.15,5.5);
`;

// Built once for each pair of deck and speakers: DECKM and SPKM (see gear.js) pick the parts that go in, so the others cost nothing.
export const TRACE = `#version 300 es
//DEFS
precision highp float; precision highp int;
layout(location=0) out vec4 oBase; layout(location=1) out vec4 oSleeve;
layout(location=2) out vec4 oDisc; layout(location=3) out vec4 oWall;
// What the camera sees first, for DENOISE: normal and distance, surface colour of the base layer, share of the pixel each other layer covers.
layout(location=4) out vec4 oNorm; layout(location=5) out vec4 oAlb; layout(location=6) out vec4 oCov;
${CAMERA}
uniform float uAperture,uFocus,uArm,uTilt; uniform int uSeed,uSpp,uPass;
uniform sampler2D uArt,uTop,uFront,uNext; uniform int uNextOn; uniform vec3 uArtAvg,uVinyl,uCart;
uniform vec4 uBase; uniform vec3 uPiv,uTube[13]; uniform float uLen; uniform vec2 uClip; // plinth centre and size, arm pivot, S-shaped tube, arm length, arm rest
uniform vec4 uOut[64]; uniform ivec2 uOutN; // plinths that aren't boxes: see outline() in gear.js
uniform vec3 uSH; uniform vec2 uSX; const float SZ=-1.1; // speakers: half size, left and right centre, front plane
uniform vec3 uSunDir,uSunCol,uSky,uGround,uWallCol,uTabA,uTabB; uniform int uGobo,uTabKind;
uniform vec3 uLC[3],uLU[3],uLV[3],uLE[3]; uniform float uLVis[3];
const float PI=3.14159265;
#define NONE 0
#define TABLE 1
#define WALL 2
#define DECK 3
#define METAL 4
#define DISC 5
#define SLEEVE 6
#define SPEAKER 7
#define DARK 8
#define LIGHT 9
#define PLATTER 11
#define LEDGE 12
#define LED 13
#define CUP 14
#define STACK 15
#define SPARE 16
#define NEXT 17
#define SATIN 18
#define GLASS 19
#define FELT 20
#define CARBON 21
#define CART 22
#define FOAM 23
#define BUTTON 24
#define BODY 25
#define STEEL 26

uint rs; 
float rnd(){ rs=rs*747796405u+2891336453u; uint w=((rs>>((rs>>28u)+4u))^rs)*277803737u; return float((w>>22u)^w)/4294967296.; }
float tent(float x){ return x<.5?sqrt(2.*x)-1.:1.-sqrt(2.-2.*x); }
vec2 gauss(){ float r=sqrt(-2.*log(max(rnd(),1e-6))),a=6.2831853*rnd(); return r*vec2(cos(a),sin(a)); }
float hash(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float s=0.,a=.5; for(int i=0;i<4;i++){ s+=a*noise(p); p=p*2.03+7.1; a*=.5; } return s; }

float hT; vec3 hN; int hI; // current closest hit
void put(float t,vec3 n,int id){ if(t>1e-3&&t<hT){ hT=t; hN=n; hI=id; } }

void cyl(vec3 ro,vec3 rd,vec2 c,float r,float y0,float y1,float bev,int id){
  vec2 o=ro.xz-c; float a=dot(rd.xz,rd.xz),b=dot(o,rd.xz),k=dot(o,o)-r*r,h=b*b-a*k; if(h<0.) return;
  float t=(-b-sqrt(h))/a,y=ro.y+t*rd.y;
  if(y>y0&&y<y1){ vec3 n=vec3((o+t*rd.xz)/r,0.).xzy; n.y+=smoothstep(y1-bev,y1,y)-smoothstep(y0+bev,y0,y); put(t,normalize(n),id); }
  float yc=rd.y<0.?y1:y0; t=(yc-ro.y)/rd.y; vec2 q=o+t*rd.xz; float d=length(q);
  if(d<r){ vec3 n=vec3(0.,-sign(rd.y),0.); n.xz+=q/max(d,1e-4)*smoothstep(r-bev,r,d); put(t,normalize(n),id); } }

void cap(vec3 ro,vec3 rd,vec3 pa,vec3 pb,float r,int id){
  vec3 ba=pb-pa,oa=ro-pa; float baba=dot(ba,ba),bard=dot(ba,rd),baoa=dot(ba,oa),rdoa=dot(rd,oa),oaoa=dot(oa,oa);
  float a=baba-bard*bard,b=baba*rdoa-baoa*bard,c=baba*oaoa-baoa*baoa-r*r*baba,h=b*b-a*c; if(h<0.) return;
  float t=(-b-sqrt(h))/max(a,1e-9),y=a>baba*1e-6?baoa+t*bard:(bard>0.?-1.:baba); // a ray straight down the axis can only meet an end
  if(y<=0.||y>=baba){ vec3 oc=y<=0.?oa:ro-pb; b=dot(rd,oc); c=dot(oc,oc)-r*r; h=b*b-c; if(h<0.) return; t=-b-sqrt(h); }
  vec3 p=oa+t*rd; put(t,normalize(p-ba*clamp(dot(p,ba)/baba,0.,1.)+1e-9),id); }

// Rounded box centred on the origin. Method: slab test, then corner sphere and edge cylinders.
float rbox(vec3 ro,vec3 rd,vec3 s,float r,out vec3 n){
  vec3 m=1./rd,q=m*ro,k=abs(m)*(s+r),a=-q-k,b=-q+k; float tn=max(max(a.x,a.y),a.z),tf=min(min(b.x,b.y),b.z);
  if(tn>tf||tf<0.) return -1.;
  float t=tn; vec3 p=ro+t*rd,g=sign(p),o=ro*g,d=rd*g; p=p*g-s; p=max(p.xyz,p.yzx);
  if(min(min(p.x,p.y),p.z)>=0.){
    vec3 oc=o-s,dd=d*d,oo=oc*oc,od=oc*d; float r2=r*r,h; t=1e20;
    float B=od.x+od.y+od.z; h=B*B-(oo.x+oo.y+oo.z-r2); if(h>0.) t=-B-sqrt(h);
    vec3 A3=vec3(dd.y+dd.z,dd.z+dd.x,dd.x+dd.y),B3=vec3(od.y+od.z,od.z+od.x,od.x+od.y),C3=vec3(oo.y+oo.z,oo.z+oo.x,oo.x+oo.y)-r2;
    for(int i=0;i<3;i++){ h=B3[i]*B3[i]-A3[i]*C3[i]; if(h>0.){ h=(-B3[i]-sqrt(h))/A3[i]; if(h>0.&&h<t&&abs(o[i]+d[i]*h)<s[i]) t=h; } }
    if(t>1e19) return -1.; }
  p=ro+t*rd; n=sign(p)*normalize(max(abs(p)-s,0.)+1e-7); return t; }
void box(vec3 ro,vec3 rd,vec3 c,vec3 h,float r,int id){ vec3 n; float t=rbox(ro-c,rd,h-r,r,n); if(t>0.) put(t,n,id); }

// A capsule that gets thinner along its length.
void taper(vec3 ro,vec3 rd,vec3 pa,vec3 pb,float ra,float rb,int id){
  vec3 ba=pb-pa,oa=ro-pa,ob=ro-pb; float rr=ra-rb,m0=dot(ba,ba),m1=dot(ba,oa),m2=dot(ba,rd),m3=dot(rd,oa),m5=dot(oa,oa),m6=dot(ob,rd),m7=dot(ob,ob);
  float d2=m0-rr*rr,k2=d2-m2*m2,k1=d2*m3-m1*m2+m2*rr*ra,k0=d2*m5-m1*m1+m1*rr*ra*2.-m0*ra*ra,h=k1*k1-k0*k2; if(h<0.) return;
  float t=(-sqrt(h)-k1)/k2,y=m1-ra*rr+t*m2; if(y>0.&&y<d2){ put(t,normalize(d2*(oa+t*rd)-ba*y),id); return; }
  float h1=m3*m3-m5+ra*ra,h2=m6*m6-m7+rb*rb; if(h1>0.){ t=-m3-sqrt(h1); put(t,(oa+t*rd)/ra,id); } if(h2>0.){ t=-m6-sqrt(h2); put(t,(ob+t*rd)/rb,id); } }
vec3 toArm(vec3 v){ float c=cos(uArm),s=sin(uArm); v=vec3(v.x*c-v.z*s,v.y,v.x*s+v.z*c); c=cos(uTilt); s=sin(uTilt); return vec3(v.x,v.y*c-v.z*s,v.y*s+v.z*c); }
vec3 fromArm(vec3 v){ float c=cos(uTilt),s=sin(uTilt); v=vec3(v.x,v.y*c+v.z*s,-v.y*s+v.z*c); c=cos(uArm); s=sin(uArm); return vec3(v.x*c+v.z*s,v.y,-v.x*s+v.z*c); }
vec3 toNxt(vec3 v){ return vec3(v.x*.9950-v.z*.0998,v.y,v.x*.0998+v.z*.9950); } vec3 fromNxt(vec3 v){ return vec3(v.x*.9950+v.z*.0998,v.y,v.z*.9950-v.x*.0998); }
vec3 toSlv(vec3 v){ return vec3(v.x,v.y*SLV_K-v.z*SLV_S,v.y*SLV_S+v.z*SLV_K); }
vec3 fromSlv(vec3 v){ return vec3(v.x,v.y*SLV_K+v.z*SLV_S,-v.y*SLV_S+v.z*SLV_K); }

// Position on the plinth: share of the width from the left, share of the depth from the front, height.
vec3 at(float x,float y,float h){ return vec3(uBase.x+(x-.5)*uBase.z,h,uBase.y+(.5-y)*uBase.w); }
void bx(vec3 ro,vec3 rd,float x,float y,float y0,float y1,float w,float d,float r,int id){ box(ro,rd,at(x,y,(y0+y1)*.5),vec3(w,y1-y0,d)*.5,r,id); }
void post(vec3 ro,vec3 rd,float x,float y,float r,float y0,float y1,float bev,int id){ cyl(ro,rd,at(x,y,0.).xz,r,y0,y1,bev,id); }
// A flat plate cut to the outline in uOut, holes included.
#if DECKM==4||DECKM==5
void plate(vec3 ro,vec3 rd,float y0,float y1,int id){
  float ta=(y0-ro.y)/rd.y,tb=(y1-ro.y)/rd.y; if(max(ta,tb)<0.||min(ta,tb)>hT) return;
  float tc=min(ta,tb); vec2 q=ro.xz+tc*rd.xz; bool inside=false;
  for(int i=0;i<uOutN.y;i++){ vec4 a=uOut[i],b=uOut[i==uOutN.x-1?0:i==uOutN.y-1?uOutN.x:i+1]; vec2 e=b.xy-a.xy,w=a.xy-ro.xz;
    if((a.y>q.y)!=(b.y>q.y)&&q.x<e.x*(q.y-a.y)/e.y+a.x) inside=!inside;
    float k=rd.x*e.y-rd.z*e.x,t=(w.x*e.y-w.y*e.x)/k,u=(w.x*rd.z-w.y*rd.x)/k,y=ro.y+t*rd.y;
    if(u>=0.&&u<=1.&&y>y0&&y<y1){ vec3 n=normalize(vec3(mix(a.zw,b.zw,u),0.).xzy); n.y+=smoothstep(y1-.012,y1,y)-smoothstep(y0+.012,y0,y); put(t,normalize(n),id); } }
  if(inside) put(tc,vec3(0.,-sign(rd.y),0.),id); }
#endif
// The headshell's own frame: origin at the stylus, turned 22 degrees towards the spindle.
const float HC=.9272,HS=.3746;
vec3 toHs(vec3 v){ return vec3(v.x*HC+v.z*HS,v.y,v.z*HC-v.x*HS); } vec3 fromHs(vec3 v){ return vec3(v.x*HC-v.z*HS,v.y,v.x*HS+v.z*HC); }
// Parts drawn in a turned frame go between PUSH and POP, which turns their normals back.
#define PUSH int ki=hI; vec3 kn=hN; hI=NONE;
#define POP(e) if(hI!=NONE) hN=e; else { hI=ki; hN=kn; }

// Everything that swings with the arm. The arm lies along +z with the stylus at uLen; +x is away from the record.
void armParts(vec3 o,vec3 d){
  vec3 h=toHs(o-vec3(0,0,uLen)),e=toHs(d);
#if DECKM==0
  { PUSH vec3 a=o.xzy,b=d.xzy; cyl(a,b,vec2(0),.155,-.63,-.33,.025,METAL); cyl(a,b,vec2(0),.15,-.325,-.255,.012,DARK); cyl(a,b,vec2(0),.06,-.30,-.08,.01,METAL); cyl(a,b,vec2(0),.075,.10,.24,.015,METAL); POP(hN.xzy) }
  { PUSH vec3 a=o.yxz,b=d.yxz; cyl(a,b,vec2(0),.085,-.24,.24,.02,METAL); cyl(a,b,vec2(0),.05,-.27,.27,.01,DARK); POP(hN.yxz) }
  box(o,d,vec3(0,0,-.01),vec3(.13,.10,.14),.035,METAL);
  for(int i=0;i<12;i++) cap(o,d,uTube[i],uTube[i+1],.05,METAL);
  { PUSH { PUSH vec3 a=h.xzy,b=e.xzy; cyl(a,b,vec2(0),.066,-.60,-.47,.015,METAL); cyl(a,b,vec2(0),.05,-.47,-.38,.01,DARK); POP(hN.xzy) }
    box(h,e,vec3(0,.0,-.14),vec3(.09,.022,.26),.016,DARK); cap(h,e,vec3(.08,.0,.04),vec3(.25,.04,.09),.012,DARK);
    box(h,e,vec3(0,-.085,-.06),vec3(.078,.058,.14),.012,CART); cap(h,e,vec3(0,-.135,-.03),vec3(0,-.178,0),.008,METAL); POP(fromHs(hN)) }
#elif DECKM==1
  { PUSH vec3 a=o.xzy,b=d.xzy; cyl(a,b,vec2(0),.18,-.66,-.46,.02,DARK); cyl(a,b,vec2(0),.045,-.48,-.1,.01,METAL); POP(hN.xzy) }
  { PUSH vec3 a=o.yxz,b=d.yxz; cyl(a,b,vec2(0),.125,.10,.21,.02,DARK); cyl(a,b,vec2(0),.075,.21,.235,.012,METAL); cyl(a,b,vec2(0),.09,-.17,-.10,.02,DARK); POP(hN.yxz) }
  box(o,d,vec3(0,0,-.01),vec3(.10,.095,.13),.03,DARK); taper(o,d,vec3(0,0,.05),vec3(.15,0,uLen-.38),.072,.05,DARK);
  { PUSH box(h,e,vec3(0,.0,-.15),vec3(.088,.020,.25),.018,DARK); cap(h,e,vec3(.07,.01,-.10),vec3(.20,.06,-.04),.013,DARK); cap(h,e,vec3(-.045,.03,-.1),vec3(-.045,.032,-.1),.018,METAL); cap(h,e,vec3(.045,.03,-.1),vec3(.045,.032,-.1),.018,METAL);
    box(h,e,vec3(0,-.080,-.07),vec3(.075,.055,.13),.015,CART); cap(h,e,vec3(0,-.13,-.03),vec3(0,-.178,0),.008,METAL); POP(fromHs(hN)) }
#elif DECKM==2
  { PUSH vec3 a=o.xzy,b=d.xzy; cyl(a,b,vec2(0),.185,-.60,-.40,.025,METAL); cyl(a,b,vec2(0),.12,-.625,-.58,.015,DARK); cyl(a,b,vec2(0),.05,-.42,-.1,.01,METAL); POP(hN.xzy) }
  { PUSH vec3 a=o.yxz,b=d.yxz; cyl(a,b,vec2(0),.11,-.20,-.13,.02,METAL); cyl(a,b,vec2(0),.11,.13,.20,.02,METAL); cyl(a,b,vec2(0),.05,.20,.215,.01,DARK); POP(hN.yxz) }
  box(o,d,vec3(0,0,-.01),vec3(.12,.075,.12),.025,SATIN); cap(o,d,vec3(0,0,.05),vec3(.16,0,uLen-.40),.050,SATIN);
  { PUSH box(h,e,vec3(-.055,.0,-.17),vec3(.022,.018,.24),.014,SATIN); box(h,e,vec3(.055,.0,-.17),vec3(.022,.018,.24),.014,SATIN); box(h,e,vec3(0,.0,-.36),vec3(.075,.022,.06),.018,SATIN); box(h,e,vec3(0,.0,-.02),vec3(.075,.016,.045),.014,SATIN); cap(h,e,vec3(.07,.0,-.06),vec3(.19,.05,-.02),.011,SATIN);
    box(h,e,vec3(0,-.080,-.08),vec3(.072,.055,.12),.012,CART); cap(h,e,vec3(0,-.13,-.03),vec3(0,-.178,0),.008,METAL); POP(fromHs(hN)) }
#elif DECKM==4
  { PUSH vec3 a=o.xzy,b=d.xzy; cyl(a,b,vec2(0),.175,-.60,-.36,.03,DARK); cyl(a,b,vec2(0),.178,-.50,-.485,.004,METAL); cyl(a,b,vec2(0),.05,-.40,-.1,.01,METAL); cyl(a,b,vec2(0),.062,.13,.24,.012,METAL); POP(hN.xzy) }
  box(o,d,vec3(0,0,-.02),vec3(.095,.10,.15),.02,METAL); cap(o,d,vec3(0,0,.05),vec3(.155,0,uLen-.38),.047,DARK);
  { PUSH { PUSH vec3 a=h.xzy,b=e.xzy; cyl(a,b,vec2(0),.056,-.46,-.34,.01,METAL); POP(hN.xzy) }
    box(h,e,vec3(0,.0,-.17),vec3(.030,.026,.20),.012,SATIN); box(h,e,vec3(0,-.012,-.08),vec3(.085,.014,.11),.010,SATIN); cap(h,e,vec3(.06,.0,-.06),vec3(.27,.03,-.01),.012,METAL); cap(h,e,vec3(-.055,.0,-.10),vec3(-.055,.022,-.10),.017,METAL); cap(h,e,vec3(.055,.0,-.10),vec3(.055,.022,-.10),.017,METAL);
    box(h,e,vec3(0,-.080,-.07),vec3(.074,.054,.13),.010,CART); cap(h,e,vec3(0,-.13,-.03),vec3(0,-.178,0),.008,METAL); POP(fromHs(hN)) }
#elif DECKM==5
  { PUSH vec3 a=o.xzy,b=d.xzy; cyl(a,b,vec2(0),.185,-.62,-.40,.02,METAL); cyl(a,b,vec2(0),.187,-.53,-.505,.004,DARK); cyl(a,b,vec2(0),.05,-.42,-.1,.01,METAL); POP(hN.xzy) }
  { PUSH vec3 a=o.yxz,b=d.yxz; cyl(a,b,vec2(0),.135,.09,.20,.02,DARK); cyl(a,b,vec2(0),.085,.20,.225,.012,METAL); cyl(a,b,vec2(0),.10,-.18,-.10,.02,DARK); POP(hN.yxz) }
  box(o,d,vec3(0,0,-.01),vec3(.10,.10,.14),.03,DARK); taper(o,d,vec3(0,0,.05),vec3(.15,0,uLen-.40),.074,.048,DARK);
  { PUSH // the headshell is cut away between its rails
    box(h,e,vec3(-.066,.0,-.17),vec3(.020,.018,.20),.012,DARK); box(h,e,vec3(.066,.0,-.17),vec3(.020,.018,.20),.012,DARK); box(h,e,vec3(0,.0,-.17),vec3(.016,.016,.18),.010,DARK); box(h,e,vec3(0,.0,-.37),vec3(.078,.024,.05),.018,DARK); box(h,e,vec3(0,.0,-.20),vec3(.078,.016,.022),.010,DARK); box(h,e,vec3(0,.0,-.02),vec3(.078,.016,.05),.012,DARK);
    cap(h,e,vec3(.07,.0,-.04),vec3(.18,.02,.0),.012,DARK); cap(h,e,vec3(.18,.02,.0),vec3(.25,.075,-.03),.012,DARK); cap(h,e,vec3(-.040,.02,-.09),vec3(-.040,.028,-.09),.017,METAL); cap(h,e,vec3(.040,.02,-.09),vec3(.040,.028,-.09),.017,METAL);
    box(h,e,vec3(0,-.080,-.07),vec3(.075,.055,.13),.012,CART); cap(h,e,vec3(0,-.13,-.03),vec3(0,-.178,0),.008,METAL); POP(fromHs(hN)) }
#else
  { PUSH vec3 a=o.xzy,b=d.xzy; cyl(a,b,vec2(0),.165,-.62,-.38,.02,DARK); cyl(a,b,vec2(0),.05,-.72,-.1,.01,DARK); cyl(a,b,vec2(0),.075,.10,.20,.012,DARK); POP(hN.xzy) }
  taper(o,d,vec3(0,0,.05),vec3(.14,0,uLen-.36),.062,.045,CARBON); box(o,d,vec3(0),vec3(.085,.07,.10),.02,DARK); cap(o,d,vec3(-.19,0,0),vec3(.19,0,0),.022,METAL);
  { PUSH box(h,e,vec3(0,.0,-.15),vec3(.080,.016,.24),.012,DARK); cap(h,e,vec3(.06,.005,-.05),vec3(.24,.05,.02),.012,DARK);
    box(h,e,vec3(0,-.045,-.10),vec3(.078,.030,.13),.010,DARK); box(h,e,vec3(0,-.095,-.06),vec3(.070,.040,.12),.018,CART); cap(h,e,vec3(0,-.13,-.03),vec3(0,-.178,0),.008,METAL); POP(fromHs(hN)) }
#endif
}

void deck(vec3 ro,vec3 rd){
  vec3 pv=uPiv; vec2 c=uPiv.xz; float top;
#if DECKM==0
  top=.83; bx(ro,rd,.5,.5,.20,.755,4.49,3.49,.05,BODY); bx(ro,rd,.5,.5,.75,top,4.53,3.53,.022,DECK);
  for(int i=0;i<4;i++) post(ro,rd,i<2?.09:.91,(i&1)==0?.11:.89,.275,0.,.215,.03,DARK);
  cyl(ro,rd,SPINDLE,1.66,.845,.955,.07,PLATTER); cyl(ro,rd,SPINDLE,1.495,.95,.975,.008,FELT);
  bx(ro,rd,.07,.08,.8,.862,.43,.35,.012,BUTTON); bx(ro,rd,.15,.04,.8,.85,.25,.085,.008,BUTTON); bx(ro,rd,.205,.04,.8,.85,.25,.085,.008,BUTTON);
  post(ro,rd,.05,.20,.15,.8,.875,.012,METAL); post(ro,rd,.05,.20,.125,.87,1.03,.02,DARK); post(ro,rd,.05,.20,.055,1.03,1.036,.004,METAL); { vec3 a=at(.092,.232,.905); cap(ro,rd,a,a+vec3(.02,0,-.012),.026,LED); }
  post(ro,rd,.575,.05,.066,.8,1.02,.012,METAL); post(ro,rd,.575,.05,.03,1.02,1.03,.006,DARK);
  bx(ro,rd,.925,.30,.8,.834,.045,1.09,.003,DARK); bx(ro,rd,.925,.30,.84,.905,.19,.20,.018,METAL); bx(ro,rd,.925,.30,.88,.909,.19,.012,.002,DARK);
  post(ro,rd,.855,.195,.075,.8,.862,.01,BUTTON); bx(ro,rd,.925,.52,.8,.848,.21,.07,.008,BUTTON); post(ro,rd,.08,.90,.20,.8,.90,.015,METAL); post(ro,rd,.08,.90,.036,.9,.905,.004,DARK);
  cyl(ro,rd,c,.61,.8,.88,.03,SATIN); cyl(ro,rd,c,.43,.88,.945,.015,DARK); cyl(ro,rd,c,.31,.94,.99,.02,METAL); cyl(ro,rd,c,.15,.98,1.12,.02,DARK);
  { vec3 a=vec3(c.x-.26,1.0,c.y-.17),b=vec3(c.x+.26,1.0,c.y+.17); cap(ro,rd,a,b,.055,METAL); cap(ro,rd,b,b+vec3(0,.14,0),.05,METAL); cap(ro,rd,a,a+vec3(0,.14,0),.05,METAL); }
  post(ro,rd,.925,.74,.115,.88,1.06,.015,DARK); post(ro,rd,.925,.74,.05,1.06,1.066,.004,METAL); cap(ro,rd,at(.905,.665,1.02),at(.918,.575,1.05),.024,DARK);
  { vec3 a=vec3(uClip.x,1.,uClip.y); cyl(ro,rd,uClip,.032,.8,1.12,.01,METAL); cap(ro,rd,a+vec3(-.07,.135,0),a+vec3(.07,.135,0),.018,DARK); }
#elif DECKM==1
  top=.46; bx(ro,rd,.5,.5,.26,top,4.47,3.53,.012,DECK);
  post(ro,rd,.17,.13,.20,0.,.10,.03,DARK); post(ro,rd,.17,.13,.13,.1,.27,.02,DARK); post(ro,rd,.84,.13,.20,0.,.10,.03,DARK); post(ro,rd,.84,.13,.13,.1,.27,.02,DARK); post(ro,rd,.55,.86,.20,0.,.10,.03,DARK); post(ro,rd,.55,.86,.13,.1,.27,.02,DARK);
  bx(ro,rd,.09,.985,.44,.50,.73,.12,.015,DARK); bx(ro,rd,.91,.985,.44,.50,.73,.12,.015,DARK);
  { // the brace that joins the main bearing to the arm
    vec2 u=normalize(c-SPINDLE); vec3 m=vec3((c+SPINDLE)*.5,0.).xzy,a=ro-m; a=vec3(a.x*u.x+a.z*u.y,a.y,a.z*u.x-a.x*u.y); vec3 b=vec3(rd.x*u.x+rd.z*u.y,rd.y,rd.z*u.x-rd.x*u.y); PUSH box(a,b,vec3(.05,.473,0),vec3(1.2,.014,.34),.004,STEEL); POP(vec3(hN.x*u.x-hN.z*u.y,hN.y,hN.x*u.y+hN.z*u.x)) }
  post(ro,rd,.735,.68,.225,.44,.4885,.002,DECK);
  cyl(ro,rd,SPINDLE,.5,.46,.66,.02,DARK); cyl(ro,rd,SPINDLE,1.515,.66,.78,.012,GLASS); cyl(ro,rd,SPINDLE,1.49,.7795,.80,.008,FELT);
  cyl(ro,rd,c,.27,.46,.58,.02,DARK); cyl(ro,rd,c,.235,.58,.61,.01,METAL); cyl(ro,rd,c,.15,.6,.90,.02,DARK); cap(ro,rd,vec3(c.x-.13,.80,c.y),vec3(c.x-.13,pv.y,c.y),.045,DARK); cap(ro,rd,vec3(c.x+.13,.80,c.y),vec3(c.x+.13,pv.y,c.y),.045,DARK);
  cap(ro,rd,vec3(c.x+.10,.70,c.y+.2),vec3(c.x+.30,.76,c.y+.34),.018,METAL); cap(ro,rd,vec3(c.x+.30,.76,c.y+.34),vec3(c.x+.36,.76,c.y+.38),.032,DARK);
  { vec3 a=vec3(uClip.x,.93,uClip.y); cap(ro,rd,vec3(c.x,.72,c.y+.1),a+vec3(0,-.01,0),.04,DARK); cap(ro,rd,a,a+vec3(-.09,.03,0),.022,DARK); cap(ro,rd,a,a+vec3(.09,.12,0),.022,DARK); }
#elif DECKM==2
  top=.785; bx(ro,rd,.5,.5,.28,.78,4.45,3.56,.018,DECK); bx(ro,rd,.5,.5,.12,.30,4.31,3.42,.015,DECK);
  for(int i=0;i<4;i++) post(ro,rd,i<2?.08:.92,(i&1)==0?.10:.90,.14,0.,.13,.02,DARK);
  bx(ro,rd,.4965,.5,.6,.7815,4.045,3.20,.002,DARK); bx(ro,rd,.3775,.5,.6,top,2.90,3.13,.003,STEEL); bx(ro,rd,.825,.5,.6,top+.004,1.02,3.10,.006,BODY);
  bx(ro,rd,.10,.13,.6,.80,.36,.31,.01,DARK); bx(ro,rd,.10,.13,.79,.835,.29,.23,.02,DARK);
  cyl(ro,rd,SPINDLE,1.5,.80,1.05,.02,PLATTER); cyl(ro,rd,SPINDLE,1.48,1.05,1.08,.01,FELT);
  cyl(ro,rd,c,.27,.785,.85,.02,DARK); cyl(ro,rd,c,.20,.85,.93,.02,DARK); cyl(ro,rd,c,.12,.93,1.17,.015,METAL); box(ro,rd,vec3(c.x,1.185,c.y),vec3(.24,.03,.10),.02,SATIN);
  { vec2 u=vec2(cos(uArm),-sin(uArm))*.225; cap(ro,rd,vec3(c+u,1.19).xzy,vec3(c+u,pv.y).xzy,.045,SATIN); cap(ro,rd,vec3(c-u,1.19).xzy,vec3(c-u,pv.y).xzy,.045,SATIN); }
  cap(ro,rd,vec3(c.x+.2,.98,c.y+.05),vec3(c.x+.42,1.02,c.y+.20),.018,METAL); cap(ro,rd,vec3(c.x,.98,c.y+.1),vec3(uClip.x,1.2,uClip.y),.022,DARK); cap(ro,rd,vec3(uClip.x-.08,1.225,uClip.y),vec3(uClip.x+.08,1.225,uClip.y),.022,DARK);
#elif DECKM==4
  top=.50; plate(ro,rd,.16,top,DECK);
  post(ro,rd,.12,.12,.16,0.,.17,.03,DARK); post(ro,rd,.88,.12,.16,0.,.17,.03,DARK); post(ro,rd,.5,.88,.16,0.,.17,.03,DARK);
  cyl(ro,rd,SPINDLE,.75,.50,.61,.01,METAL); cyl(ro,rd,SPINDLE,1.5,.605,.905,.018,PLATTER);
  post(ro,rd,.085,.115,.235,top,.64,.012,DARK); post(ro,rd,.085,.115,.232,.64,.672,.014,SATIN); bx(ro,rd,.085,.162,.66,.675,.012,.10,.002,DARK);
  cyl(ro,rd,c,.36,top,.535,.012,SATIN); cyl(ro,rd,c,.335,.53,.541,.006,DARK); cyl(ro,rd,c,.11,.54,.80,.015,METAL); cyl(ro,rd,c,.15,.80,pv.y-.13,.02,METAL);
  { // the bridge that the arm hangs from
    vec3 o=toArm(ro-pv),d=toArm(rd); PUSH box(o,d,vec3(-.15,.03,0),vec3(.022,.19,.075),.012,METAL); box(o,d,vec3(.15,.03,0),vec3(.022,.19,.075),.012,METAL); box(o,d,vec3(0,.205,0),vec3(.172,.022,.075),.014,METAL); cap(o,d,vec3(0,.22,0),vec3(0,.27,0),.03,DARK); POP(fromArm(hN)) }
  cap(ro,rd,vec3(c.x,.78,c.y+.08),vec3(uClip.x,pv.y-.11,uClip.y-.50),.022,METAL); cap(ro,rd,vec3(uClip.x-.05,pv.y-.085,uClip.y-.50),vec3(uClip.x+.12,pv.y-.085,uClip.y-.50),.022,DARK);
  cyl(ro,rd,c+vec2(.24,.10),.022,.53,.98,.006,METAL); cyl(ro,rd,c+vec2(.24,.10),.055,.98,1.03,.01,DARK);
#elif DECKM==5
  top=.56; plate(ro,rd,.32,top,DECK);
  for(int i=0;i<3;i++){ vec2 f=i==0?vec2(-1.45,.30):i==1?vec2(1.36,1.16):vec2(1.36,-1.19); cyl(ro,rd,f,.19,0.,.09,.03,DARK); taper(ro,rd,vec3(f,.10).xzy,vec3(f,.24).xzy,.18,.235,DARK); cyl(ro,rd,f,.262,.285,.322,.008,METAL); }
  { // the metal brace that joins the main bearing to the arm
    vec2 u=normalize(c-SPINDLE); vec3 m=vec3((c+SPINDLE)*.5,0.).xzy,a=ro-m; a=vec3(a.x*u.x+a.z*u.y,a.y,a.z*u.x-a.x*u.y); vec3 b=vec3(rd.x*u.x+rd.z*u.y,rd.y,rd.z*u.x-rd.x*u.y); PUSH box(a,b,vec3(.05,top+.012,0),vec3(1.2,.014,.20),.004,STEEL); POP(vec3(hN.x*u.x-hN.z*u.y,hN.y,hN.x*u.y+hN.z*u.x)) }
  cyl(ro,rd,SPINDLE,.75,.575,.665,.012,METAL); cyl(ro,rd,SPINDLE,1.50,.665,.735,.010,GLASS); cyl(ro,rd,SPINDLE,1.54,.737,.835,.012,GLASS); cyl(ro,rd,SPINDLE,1.49,.8345,.851,.008,FELT);
  cyl(ro,rd,c,.27,top,.62,.02,DARK); cyl(ro,rd,c,.235,.62,.65,.01,METAL); cyl(ro,rd,c,.155,.64,.94,.02,DARK); cap(ro,rd,vec3(c.x-.13,.84,c.y),vec3(c.x-.13,pv.y,c.y),.05,DARK); cap(ro,rd,vec3(c.x+.13,.84,c.y),vec3(c.x+.13,pv.y,c.y),.05,DARK);
  cap(ro,rd,vec3(c.x+.10,.74,c.y+.2),vec3(c.x+.28,.80,c.y+.32),.018,METAL); cap(ro,rd,vec3(c.x+.28,.80,c.y+.32),vec3(c.x+.34,.80,c.y+.36),.032,DARK);
  { vec3 a=vec3(uClip.x,.98,uClip.y); cap(ro,rd,vec3(c.x,.76,c.y+.1),a+vec3(0,-.01,0),.036,DARK); cap(ro,rd,a,a+vec3(-.09,.03,0),.022,DARK); cap(ro,rd,a,a+vec3(.09,.12,0),.022,DARK); }
#else
  top=.56; bx(ro,rd,.5,.5,.27,top,4.15,3.20,.022,DECK);
  post(ro,rd,.20,.14,.235,0.,.09,.02,DARK); post(ro,rd,.20,.14,.19,.09,.28,.015,DARK); post(ro,rd,.80,.14,.235,0.,.09,.02,DARK); post(ro,rd,.80,.14,.19,.09,.28,.015,DARK); post(ro,rd,.5,.86,.235,0.,.09,.02,DARK); post(ro,rd,.5,.86,.19,.09,.28,.015,DARK);
  post(ro,rd,.10,.975,.038,.5,.88,.01,METAL); post(ro,rd,.90,.975,.038,.5,.88,.01,METAL);
  cyl(ro,rd,SPINDLE,.45,.56,.61,.01,DARK); cyl(ro,rd,SPINDLE,1.5,.60,.80,.02,PLATTER); cyl(ro,rd,SPINDLE,1.47,.80,.825,.008,FELT);
  box(ro,rd,vec3(c.x+.02,.60,c.y+.08),vec3(.31,.045,.36),.04,DARK); cyl(ro,rd,c,.25,.64,.74,.02,DARK); cyl(ro,rd,c,.14,.74,.86,.015,DARK);
  { // ring that holds the arm's bearings
    vec3 o=toArm(ro-pv),d=toArm(rd); PUSH for(int i=0;i<12;i++){ float a=float(i)*.5236,b=a+.5236; cap(o,d,vec3(cos(a)*.2,sin(a)*.2,0),vec3(cos(b)*.2,sin(b)*.2,0),.03,DARK); } POP(fromArm(hN)) }
  { vec3 a=vec3(c.x-.24,.63,c.y-.22),b=a+vec3(-.10,.62,-.05); cap(ro,rd,a,b,.009,METAL); cap(ro,rd,b,b+vec3(.03,.06,0),.009,METAL); cap(ro,rd,b+vec3(.03,.06,0),b+vec3(.09,.05,0),.009,METAL); cap(ro,rd,b+vec3(.09,.05,0),b+vec3(.10,-.01,0),.009,METAL); }
  { vec3 a=vec3(uClip.x,.94,uClip.y); cyl(ro,rd,uClip,.05,.62,.95,.01,DARK); cap(ro,rd,a+vec3(-.09,.03,0),a+vec3(.09,.03,0),.022,DARK); cap(ro,rd,a+vec3(.09,.03,0),a+vec3(.10,.15,0),.02,DARK); cap(ro,rd,vec3(c.x+.24,.66,c.y+.25),vec3(c.x+.30,.98,c.y+.34),.022,METAL); }
#endif
  cyl(ro,rd,SPINDLE,REC_R,REC_Y-.034,REC_Y,.012,DISC); cap(ro,rd,vec3(SPINDLE.x,.8,SPINDLE.y),vec3(SPINDLE.x,REC_Y+.055,SPINDLE.y),.035,METAL);
  { PUSH armParts(toArm(ro-pv),toArm(rd)); POP(fromArm(hN)) }
}

// Turns the part of the front that the ray just hit into a round bowl: middle, radius, depth.
void bowl(vec3 ro,vec3 rd,vec2 c,float r,float dp,int id){ if(hI!=id||hN.z<.9) return; vec3 p=ro+hT*rd; if(length(p.xy-c)>r) return;
  float R=(r*r+dp*dp)/(2.*dp); vec3 o=ro-vec3(c,p.z+R-dp); float b=dot(o,rd),h=b*b-dot(o,o)+R*R; if(h<0.) return; float t=-b+sqrt(h); hT=t; hN=-(o+t*rd)/R; }

void speaker(vec3 ro,vec3 rd,float x,float side){ // side: -1 left, 1 right
  float t0=hT; vec3 c=vec3(x,uSH.y,SZ-uSH.z);
#if SPKM==0
  c.y+=.03; cyl(ro,rd,vec2(x-.6,SZ-.35),.12,0.,.05,.01,DARK); cyl(ro,rd,vec2(x+.6,SZ-.35),.12,0.,.05,.01,DARK); box(ro,rd,c,uSH,.20,SPEAKER); if(hT<t0){ bowl(ro,rd,vec2(x,c.y+.03),.485,.13,SPEAKER); }
#elif SPKM==1
  box(ro,rd,c,uSH,.012,SPEAKER); box(ro,rd,vec3(x,c.y,SZ),vec3(uSH.x-.05,uSH.y-.05,.13),.03,FOAM);
#elif SPKM==2
  box(ro,rd,c,uSH,.012,SPEAKER); { vec2 w=vec2(x+side*-.668,c.y),k=vec2(x+side*1.03,c.y+.28); box(ro,rd,vec3(w,SZ-.5),vec3(.91,.91,.535),.02,SPEAKER); box(ro,rd,vec3(k,SZ-.5),vec3(.475,.475,.53),.015,SPEAKER); // deep, so that light leaving a cone does not meet the plate again
   
    if(hT<t0){ bowl(ro,rd,w,.665,.20,SPEAKER); } { vec3 a=vec3(w,SZ-.30); if(hT>0.) { float r=.262; vec3 oc=ro-a; float b=dot(oc,rd),h=b*b-dot(oc,oc)+r*r; if(h>0.&&hI==SPEAKER){ float t=-b-sqrt(h); vec3 q=ro+t*rd; if(length(q.xy-w)<.21&&t<hT) put(t,(oc+t*rd)/r,SPEAKER); } } }
    { vec3 oc=ro-vec3(k,SZ-.36); float r=.55,b=dot(oc,rd),h=b*b-dot(oc,oc)+r*r; if(h>0.){ float t=-b-sqrt(h); vec3 q=ro+t*rd; if(length(q.xy-k)<.395) put(t,(oc+t*rd)/r,SPEAKER); } } }
#else
  box(ro,rd,c,uSH,.05,SPEAKER); if(hT<t0&&hI==SPEAKER&&hN.z>.9){ vec3 p=ro+hT*rd; vec2 h=p.xy-vec2(x,c.y+.9975);
    if(max(abs(h.x),abs(h.y))<.745){ // square horn: four sloping walls down to a flat throat
      float dp=.42,s=.40,k=(.745-s)/dp,best=(SZ-dp-p.z)/rd.z; vec3 n=vec3(0,0,1); vec3 q=vec3(h,p.z-SZ);
      for(int i=0;i<4;i++){ vec3 w=i==0?vec3(1,0,0):i==1?vec3(-1,0,0):i==2?vec3(0,1,0):vec3(0,-1,0); // wall: dot(q,w) = .745 + k*q.z
        float t=(.745+k*q.z-dot(q,w))/(dot(rd,w)-k*rd.z); if(t>1e-4&&t<best){ best=t; n=normalize(vec3(0,0,k)-w); } }
      hT+=best; hN=n; } 
    else bowl(ro,rd,vec2(x,c.y-.838),.57,.17,SPEAKER); }
#endif
}

void trace(vec3 ro,vec3 rd,int lights){ // lights: 0 none, 1 all, 2 only those the camera may see
  hT=60.; hI=NONE; float t;
  t=-ro.y/rd.y; put(t,vec3(0,1,0),TABLE);
  t=(WALL_Z-ro.z)/rd.z; put(t,vec3(0,0,1),WALL);
  // deck group, skipped unless the ray meets its bounding box
  vec3 m=1./rd,q=m*(ro-vec3(0,.8,0)),k=abs(m)*vec3(2.4,.82,2.02); vec3 a=-q-k,b=-q+k;
  if(max(max(a.x,a.y),a.z)<min(min(b.x,b.y),b.z)) deck(ro,rd);
  // sleeve on its ledge
  { vec3 n; float s=rbox(toSlv(ro-SLV_C),toSlv(rd),vec3(SLV_H,SLV_H,.03)-.012,.012,n); if(s>0.) put(s,fromSlv(n),SLEEVE); }
  { // the record sliding out of its sleeve
    vec3 o=toSlv(ro-SLV_C).xzy,d=toSlv(rd).xzy,n0=hN; float t0=hT; cyl(o,d,vec2(.62,0.),1.48,-.012,.012,.006,SPARE); if(hT<t0) hN=fromSlv(hN.xzy); }
  if(uNextOn==1){ vec3 n; float s=rbox(toNxt(ro-NXT_C),toNxt(rd),vec3(NXT_H,.030,NXT_H)-.01,.01,n); if(s>0.) put(s,fromNxt(n),NEXT); }
  // a mug and a small pile of records on the table
  cyl(ro,rd,vec2(-3.35,.95),.40,0.,.88,.03,CUP); cap(ro,rd,vec3(-3.72,.66,1.02),vec3(-3.96,.60,1.06),.05,CUP); cap(ro,rd,vec3(-3.96,.60,1.06),vec3(-3.94,.34,1.06),.05,CUP); cap(ro,rd,vec3(-3.94,.34,1.06),vec3(-3.72,.26,1.02),.05,CUP);
  box(ro,rd,vec3(3.74,.035,.37),vec3(1.3,.035,1.3),.012,STACK); box(ro,rd,vec3(3.82,.105,.44),vec3(1.3,.033,1.3),.012,STACK); box(ro,rd,vec3(3.70,.172,.34),vec3(1.3,.033,1.3),.012,STACK); box(ro,rd,vec3(3.85,.24,.42),vec3(1.3,.033,1.3),.012,STACK);
  box(ro,rd,vec3(.45,.14,-2.42),vec3(1.75,.14,.32),.03,LEDGE);
  // speakers
  for(int i=0;i<2;i++){ float x=i==0?uSX.x:uSX.y; vec3 q2=m*(ro-vec3(x,uSH.y+.02,SZ-uSH.z+.1)),k2=abs(m)*(uSH+vec3(.02,.04,.12)),a2=-q2-k2,b2=-q2+k2; if(max(max(a2.x,a2.y),a2.z)<min(min(b2.x,b2.y),b2.z)) speaker(ro,rd,x,i==0?-1.:1.); }
  if(lights>0) for(int i=0;i<3;i++){ if(lights==2&&uLVis[i]<.5) continue; vec3 n=cross(uLU[i],uLV[i]); if(dot(n,n)<1e-8) continue; t=dot(uLC[i]-ro,n)/dot(rd,n); vec3 p=ro+t*rd-uLC[i];
    if(abs(dot(p,uLU[i]))<dot(uLU[i],uLU[i])&&abs(dot(p,uLV[i]))<dot(uLV[i],uLV[i])&&t<hT&&t>1e-3){ hT=t; hI=LIGHT; hN=vec3(float(i)); } }
}
bool blocked(vec3 ro,vec3 rd,float d){ trace(ro,rd,0); return hT<d; }

vec3 env(vec3 d){ vec3 c=mix(uGround,uSky,smoothstep(-.3,.8,d.y));
  // a large soft panel behind the camera gives gloss something to reflect
  float w=smoothstep(.09,.0,abs(d.y-.42)-.2)*smoothstep(.1,0.,abs(d.x+.25*d.z)-.38)*step(0.,d.z);
  return c+uSky*w*2.2; }

float gobo(vec3 p){ if(uGobo==0) return 1.;
  // slide the point along the sun direction to a window plane at x = -9
  vec3 q=p+uSunDir*((-9.-p.x)/uSunDir.x); vec2 u=vec2(q.z-4.7,q.y-uSunDir.y/abs(uSunDir.x)*9.-1.5);
  if(uGobo==1){
    for(int i=0;i<11;i++){ float f=float(i),sd=i%2==0?1.:-1.; vec2 c=vec2(-3.1+f*.40,-2.2+f*.30+.25*sin(f*.7)),w=u-c; float a=.65+sd*(.85+.12*sin(f*2.1)),ca=cos(a),sa=sin(a); w=vec2(w.x*ca+w.y*sa,-w.x*sa+w.y*ca); float L=.92-.035*f; float x=w.x/L; if(x>0.&&x<1.&&abs(w.y)<L*.30*sin(3.1416*pow(x,.75))) return .0; }
    { float x=(u.x+3.1)/4.; if(x>0.&&x<1.&&abs(u.y+2.2-x*3.-.25*sin(x*7.))<.035) return 0.; } vec2 a=abs(u); if(a.x>3.3||a.y>2.7) return 0.; vec2 f=abs(mod(u+vec2(0.,.0),vec2(2.2,1.8))-vec2(1.1,.9)); return f.x>1.0||f.y>.8?0.:1.; }
  float v=mod(u.y,.55); return abs(u.x)<4.5&&abs(u.y)<3.?step(.24,v):0.; }

vec3 bump(vec3 n,vec3 t,vec3 b,vec2 g){ return normalize(n-t*g.x-b*g.y); }
float plaster(vec2 p){ return fbm(p*1.3)*.055+pow(noise(p*4.1+fbm(p*2.)*3.),2.)*.018+noise(p*30.)*.0022; }
struct Mat{ vec3 alb; float rough,spec; bool metal; };
float wood(vec2 p){ float w=fbm(vec2(p.x*.55,p.y*3.2)),r=fract(w*6.5+p.y*.5); r=smoothstep(0.,.75,r)*smoothstep(1.,.88,r); float fine=fbm(vec2(p.x*2.6,p.y*70.)),pore=smoothstep(.70,.86,noise(vec2(p.x*7.,p.y*150.))); return clamp(.18+.50*r+.55*(fine-.35)-.38*pore+.22*(noise(p*vec2(.5,1.1)+4.)-.5),0.,1.); }
vec3 walnut(vec2 p){ return mix(vec3(.055,.021,.010),vec3(.27,.115,.052),wood(p)); }
// Printed markings: colour and cover, for a point on the plinth seen from above or on a speaker seen from the front.
vec4 marks(vec3 p){ return texture(uTop,vec2((p.x-uBase.x)/uBase.z+.5,.5-(p.z-uBase.y)/uBase.w)); }
Mat mat(int id,vec3 p,inout vec3 n){
  Mat m=Mat(vec3(.5),.5,.04,false);
  if(id==TABLE){
    if(uTabKind==0){ float b=floor(p.z/1.9); m.alb=mix(uTabA,uTabB,wood(vec2(p.x+b*13.7,p.z)))*(1.-.75*smoothstep(.018,.004,abs(fract(p.z/1.9)-.5-.5*sign(fract(p.z/1.9)-.5))*1.9)); float gr=dot(m.alb,vec3(.33)); m.rough=.30+.22*noise(p.xz*9.)+.12*fbm(p.xz*1.5); n=bump(n,vec3(1,0,0),vec3(0,0,1),vec2(0.,(noise(vec2(p.x*7.,p.z*150.))-.5)*.07)); }
    else if(uTabKind==1){ m.alb=mix(uTabA,uTabB,fbm(p.xz*2.3)*.8+.25*hash(floor(p.xz*90.))); m.rough=.38+.3*fbm(p.xz*3.); m.alb*=.8+.4*fbm(p.xz*.9+3.); }
    else { m.alb=uTabA; m.rough=.16; m.spec=.05; } }
  else if(id==WALL){ m.alb=uWallCol*(.94+.10*fbm(p.xy*1.7)); m.spec=0.; float e=.012,h=plaster(p.xy); n=bump(n,vec3(1,0,0),vec3(0,1,0),vec2(plaster(p.xy+vec2(e,0))-h,plaster(p.xy+vec2(0,e))-h)/e*.75); }
  else if(id==LEDGE){ m.alb=walnut(p.xz*vec2(.8,1.)+p.y*vec2(0.,1.)+3.); m.rough=.3; }
  else if(id==DECK){
#if DECKM==0
    m.alb=vec3(.50,.505,.52); m.spec=.30; m.rough=.46; n=normalize(n+vec3((hash(floor(p.xz*160.))-.5)*.02,0.,0.));
#elif DECKM==1
    m.alb=vec3(.0035); m.rough=.05; m.spec=.05;
#elif DECKM==2
    float w=wood(abs(n.z)>.6?p.xy*vec2(.6,2.1)+1.7:abs(n.x)>.6?p.zy*vec2(.6,2.1)+5.1:abs(p.x-uBase.x)>2.12?p.zx*vec2(.6,2.1)+9.:p.xz*vec2(.6,2.1)+3.); m.alb=mix(vec3(.105,.040,.014),vec3(.40,.175,.066),w); m.rough=.33; // afrormosia
    if(abs(n.y)<.3&&p.y>.325&&p.y<.745){ float f=fract((p.y-.325)/.07); m.alb*=.45+.55*smoothstep(0.,.16,min(f,1.-f)); n=normalize(n+vec3(0.,(f-.5)*1.3,0.)); } // the ridges along the classic plinth
#elif DECKM==4
    if(n.y>.5||n.y<-.5){ m.alb=vec3(.017,.017,.019); m.rough=.44; m.spec=.045; vec2 e=abs(p.xz-uBase.xy)-uBase.zw*.5+.26; if(length(max(e,0.))>.225||max(e.x,e.y)>.225){ m.alb=vec3(.56,.565,.575); m.spec=.35; m.rough=.34; } }
    else { m.alb=vec3(.56,.565,.575); m.spec=.35; m.rough=.34; if(n.z>.9){ vec4 t=texture(uTop,vec2((p.x-uBase.x-1.62)/uBase.z+.5,1.-(1.5+.5-p.y)/uBase.w)); m.alb=mix(m.alb,t.rgb,t.a); } }
#elif DECKM==5
    if(n.y>.5||p.y>.54||p.y<.34){ m.alb=vec3(.030,.031,.034); m.rough=.38; m.spec=.045; } else { m.alb=vec3(.008)*(.6+.8*noise(vec2(p.x*.8+p.z*1.3,p.y)*vec2(90.,90.))); m.rough=.85; m.spec=.015; float a=noise(vec2(p.x*.8+p.z*1.3,p.y)*80.)-.5,b=noise(vec2(p.x*.8+p.z*1.3,p.y)*80.+31.)-.5; n=normalize(n+vec3(a,b,-a)*.35); } // foam core between two thin skins
#else
    m.alb=vec3(.016,.048,.150); m.rough=.36; m.spec=.045;
#endif
  }
  else if(id==BODY){ m.alb=vec3(.016,.017,.022); m.rough=.42; }
  else if(id==BUTTON){ m.alb=vec3(.52,.525,.54); m.spec=.32; m.rough=.36; }
  else if(id==METAL){ m.metal=true; m.alb=vec3(.86,.85,.83); m.rough=n.y>.9?.26:.18; }
  else if(id==SATIN){ m.alb=vec3(.50,.505,.515); m.spec=.38; m.rough=.36; }
  else if(id==STEEL){ m.alb=vec3(.27,.26,.245); m.spec=.28; m.rough=.36; n=normalize(n+vec3(0.,0.,(noise(vec2(p.x*3.,p.z*190.))-.5)*.10)); }
  else if(id==FELT){ m.alb=vec3(.014,.014,.017)*(.6+.9*noise(p.xz*60.)); m.rough=.9; m.spec=.012; }
  else if(id==CART){ m.alb=uCart; m.rough=.16; m.spec=.05; }
  else if(id==CARBON){ vec3 q=toArm(p-uPiv); float a=atan(q.y,q.x)*2.55,b=q.z*16.; bool w=mod(floor(a+b)+floor(b-a),2.)<1.; m.alb=w?vec3(.027):vec3(.015); m.rough=w?.22:.32; m.spec=.07; }
  else if(id==PLATTER){
#if DECKM==0
    m.metal=true; m.alb=vec3(.045,.045,.05); m.rough=.3; float r=length(p.xz-SPINDLE),a=atan(p.z-SPINDLE.y,p.x-SPINDLE.x),v=n.y>.35?(1.66-r)/.155:1.; // four rows of strobe dots on the bevel
    if(n.y>.35&&r>1.502){ float k=v*4.,i=floor(k),f=fract(k); float N=i<1.?180.:i<2.?186.:i<3.?189.:192.; vec2 q=vec2((fract(a/6.2831853*N)-.5)*6.2831853*r/N,(f-.5)*.0388); float s=smoothstep(.0165,.012,max(abs(q.x)*1.05,abs(q.y)*1.15)); m.alb=mix(m.alb,vec3(.80,.80,.82),max(s,smoothstep(.94,.985,f)*.8)); m.rough=.24; }
#elif DECKM==2
    m.metal=true; m.alb=vec3(.74,.735,.725); m.rough=.24; if(n.y<.5) n=normalize(n+vec3(0,1,0)*(noise(vec2(p.y*260.,1.))-.5)*.12);
#else
    m.alb=vec3(.012); m.rough=.30; m.spec=.05;
#endif
  }
  else if(id==SPARE){ m.alb=vec3(.012); m.rough=.1; m.spec=.06; vec3 q=toSlv(p-SLV_C); q.x-=.62; float r=length(q.xy); n=normalize(n+fromSlv(vec3(q.xy/r,0.))*gauss().x*(abs(fract(r*4.6)-.5)<.03?.02:.17)); }
  else if(id==CUP){ m.alb=vec3(.80,.77,.71)*(.93+.1*fbm(p.xy*6.)); m.rough=.2; m.spec=.05; vec2 q=p.xz-vec2(-3.35,.95); float r=length(q); if(n.y>.5&&r<.40){ if(r<.345){ m.alb=mix(vec3(.030,.013,.006),vec3(.25,.12,.05),smoothstep(.31,.34,r)); m.rough=.05; n=vec3(0,1,0); } } else if(p.y<.2){ m.alb=vec3(.36,.20,.12); m.spec=.02; m.rough=.5; } }
  else if(id==STACK){ float k=floor((p.y+.001)/.0685); m.alb=k<1.?vec3(.62,.12,.07):k<2.?vec3(.78,.74,.64):k<3.?vec3(.05,.17,.24):vec3(.80,.52,.14); m.rough=.42; if(n.y>.9){ float r=length(p.xz-vec2(3.85,.42)); m.alb=mix(m.alb,vec3(.86,.80,.68),smoothstep(.012,0.,abs(r-1.05)-.09)+smoothstep(.012,0.,r-.42)); m.alb*=.94+.1*noise(p.xz*40.); } else m.alb=mix(m.alb,vec3(.75,.71,.64),.35); }
  else if(id==SLEEVE){ m.alb=vec3(.82,.80,.76); m.spec=.03; m.rough=.45; }
  else if(id==NEXT){ vec3 q=toNxt(p-NXT_C); m.alb=q.y>.022&&abs(q.x)<NXT_H-.012&&abs(q.z)<NXT_H-.012?texture(uNext,vec2(q.x,-q.z)/NXT_H*.5+.5).rgb*.92:vec3(.80,.78,.73); m.spec=.03; m.rough=.45; }
  else if(id==DARK){ m.alb=vec3(.018); m.rough=.35; }
  else if(id==FOAM){ vec2 c=vec2(p.x<.5?uSX.x:uSX.y,uSH.y),h=uSH.xy-.05,q=p.xy-c; vec2 cell=2.*h/vec2(8.,14.),f=(fract((q+h)/cell)-.5)*cell; m.spec=0.; m.rough=1.;
    vec2 e=cell*.5-abs(f); float g=min(e.x,e.y),pore=noise(q*95.)*.6+noise(q*210.)*.4; m.alb=mix(vec3(.10,.016,.006),vec3(.57,.160,.048),smoothstep(.004,.034,g))*(.55+.75*pore);
    if(n.z>.5){ n=normalize(vec3(sign(f)*smoothstep(.055,.0,e)*1.1+(vec2(noise(q*90.),noise(q*90.+7.))-.5)*.5,1.)); vec2 u=q/(2.*uSH.xy)+.5; vec4 d=texture(uFront,vec2(u.x*.5+(p.x<.5?0.:.5),u.y)); if(d.a>.02){ m.alb=mix(m.alb,d.rgb,d.a); m.spec=.04*d.a; m.rough=mix(1.,.3,d.a); n=normalize(mix(n,vec3(0,0,1),d.a)); } } }
  else if(id==SPEAKER){ float sd=p.x<.5?-1.:1.; vec2 q=p.xy-vec2(sd<0.?uSX.x:uSX.y,uSH.y); bool front=n.z>.3&&p.z>SZ-.6; const vec3 COP=vec3(.72,.285,.115);
#if SPKM==0
    q.y-=.03; m.alb=vec3(.022,.026,.028); m.rough=.40; m.spec=.045;
    if(front){ vec2 u=vec2(q.x,q.y)/(2.*uSH.xy)+.5; vec4 t=texture(uFront,vec2(u.x*.5+(sd<0.?0.:.5),u.y)); float r=length(q-vec2(0,.03)); vec2 e=(q-vec2(0,.03))/max(r,1e-4); float a=atan(e.y,e.x);
      if(r>.625){ if(n.z>.9) n=normalize(n+vec3(q.x*.10,q.y*.05,0.)); m.alb=mix(m.alb,t.rgb,t.a); if(abs(r-.75)<.008) m.alb*=.12; }
      else if(r>.485){ float w=abs(fract(a*4.4563)-.5)*2.; m.alb=vec3(.016)*(.35+w); m.rough=.55; float v=(r-.555)/.07; n=normalize(vec3(e*v*.8+vec2(-e.y,e.x)*(w-.5)*.8,1.)); if(r>.610||r<.497) m.alb=vec3(.006); }
      else if(r>.25){ m.metal=true; m.alb=COP; m.rough=.36; float w=fract(a*1.4324+.25)-.5; n=normalize(n+vec3(-e.y,e.x,0.)*w*exp(-w*w*380.)*9.); }
      else if(r>.215){ m.alb=vec3(.02); m.rough=.4; }
      else if(r>.045){ m.metal=true; float w=abs(fract(a*1.4324)-.5)*2.; m.alb=COP*mix(.10,1.05,smoothstep(.32,.5,w)); m.rough=.3; n=normalize(vec3(e*.45+vec2(-e.y,e.x)*(fract(a*1.4324)-.5)*.9,1.)); }
      else { m.metal=true; m.alb=COP*.9; m.rough=.25; n=normalize(vec3(e*r*12.,1.)); } }
#elif SPKM==1
    m.alb=walnut((abs(n.x)>.5?p.yz:abs(n.y)>.5?p.zx:p.yx)*vec2(.7,1.)+sd*3.+2.)*.9; m.rough=.36;
#elif SPKM==2
    float gr=noise(vec2(q.x*2.5,q.y*46.)+sd*9.); m.alb=vec3(.0095)*(.7+.7*gr); m.rough=.44; m.spec=.04; n=normalize(n+vec3(0.,(gr-.5)*.05,0.));
    if(front){ vec2 u=q/(2.*uSH.xy)+.5; vec4 t=texture(uFront,vec2(u.x*.5+(sd<0.?0.:.5),u.y)); m.alb=mix(m.alb,t.rgb,t.a);
      vec2 w=q-vec2(-.668*sd,0.),k=q-vec2(1.03*sd,.28); float r=length(w),r2=length(k); vec2 e=w/max(r,1e-4);
      if(max(abs(w.x),abs(w.y))<.91){ vec2 b=abs(w); float cut=b.x+b.y; float sc=length(b-vec2(.72)); if(cut<1.62){ m.alb=vec3(.014); m.rough=.38; }
        if(sc<.05&&cut<1.62){ m.metal=true; m.alb=vec3(.09); m.rough=.35; if(min(abs(b.x-.72),abs(b.y-.72))<.008) m.alb=vec3(.01); }
        if(r<.80&&r>.665){ m.metal=false; m.alb=vec3(.011); m.rough=.5; n=normalize(vec3(e*sin((r-.665)/.135*3.1416+1.5708)*-1.1,1.)); }
        else if(r<=.665){ m.alb=vec3(.80,.755,.66)*(.94+.08*noise(w*30.)); m.rough=.75; m.spec=.02; if(abs(r-.21)<.010) m.alb*=.45; if(r>.655) m.alb*=.3;
          vec2 g=vec2(abs(w.x)-.095,w.y+.285); g=vec2(g.x*.94+g.y*.34,g.y*.94-g.x*.34); if(length(vec2(g.x,g.y-clamp(g.y,-.055,.055)))<.030){ m.alb=vec3(.012); m.rough=.35; } } }
      if(max(abs(k.x),abs(k.y))<.475){ m.alb=vec3(.012); m.rough=.38; vec2 b=abs(k); if(length(b-vec2(.40))<.032){ m.metal=true; m.alb=vec3(.10); } if(r2<.395){ vec2 g=abs(fract(k*24.)-.5); float w2=smoothstep(.22,.32,max(g.x,g.y)); m.metal=false; m.alb=mix(vec3(.004),vec3(.085),w2); m.rough=.4; } else if(r2<.415) m.alb=vec3(.004); } }
#else
    m.alb=vec3(.0032); m.rough=.06; m.spec=.05;
    if(front){ vec2 u=q/(2.*uSH.xy)+.5; vec4 t=texture(uFront,vec2(u.x*.5+(sd<0.?0.:.5),u.y)); m.alb=mix(m.alb,t.rgb,t.a); vec2 h=q-vec2(0,.9975),w=q+vec2(0,.838); float s=max(abs(h.x),abs(h.y)),r=length(h),r2=length(w); vec2 e=w/max(r2,1e-4);
      if(s<.76){ m.alb=vec3(.022,.021,.023); m.rough=.42; m.spec=.045; if(s>.735) m.alb*=.4; vec2 e2=h/max(r,1e-4);
        if(r<.37){ if(r>.352){ m.metal=true; m.alb=COP; m.rough=.25; n=vec3(0,0,1); } else if(r>.11){ m.alb=vec3(.016); n=normalize(vec3(-e2*(1.1-r*2.2),1.)); } else { m.metal=true; m.alb=vec3(.10); m.rough=.3; n=normalize(vec3(e2*r*7.,1.)); if(abs(fract(r*24.)-.5)<.16) m.alb=vec3(.01); } } }
      else if(r2<.885){ if(r2>.868){ m.metal=true; m.alb=COP; m.rough=.22; } else if(r2>.745){ m.alb=vec3(.011); m.rough=.35; n=normalize(vec3(-e*.25,1.)); }
        else if(r2>.57){ m.alb=vec3(.013); m.rough=.5; n=normalize(vec3(-e*cos((r2-.57)/.175*3.1416)*1.1,1.)); }
        else { m.metal=true; m.alb=vec3(.86,.40,.19); m.rough=.27; n=normalize(n+vec3(e,0.)*(noise(vec2(r2*150.,2.))-.5)*.16); if(r2>.56) m.alb*=.25; } } }
#endif
  }
  if((id==DECK||id==BUTTON||id==BODY)&&n.y>.9){ vec4 t=marks(p); if(t.a>.01){ m.alb=mix(m.alb,t.rgb,t.a); if(t.a>.5){ m.metal=false; m.spec=.04; } } }
  return m; }

// Checks the bits, because drivers may optimise isnan() away. One bad pixel would grow into a black square in DENOISE.
bool sound(vec4 v){ uvec4 e=floatBitsToUint(v)&0x7f800000u; return all(lessThan(e,uvec4(0x7f800000u))); }
vec3 onb(vec3 n,vec3 v){ float s=n.z>=0.?1.:-1.,a=-1./(s+n.z),b=n.x*n.y*a; return v.x*vec3(1.+s*n.x*n.x*a,s*b,-s*n.x)+v.y*vec3(b,s+n.y*n.y*a,-n.y)+v.z*n; }
vec3 cosDir(vec3 n){ float r=rnd(),a=6.2831853*rnd(); return onb(n,vec3(sqrt(r)*vec2(cos(a),sin(a)),sqrt(1.-r))); }

// Light from the lamps at a point: returns what a dull surface scatters, and puts the shine of a surface of roughness a2 in sh.
vec3 lamps(vec3 p,vec3 n,vec3 g,vec3 v,float a2,out vec3 sh){ vec3 sum=vec3(0); sh=vec3(0);
  for(int i=0;i<3;i++){ vec3 c=cross(uLU[i],uLV[i]); float A=length(c); if(A<1e-4) continue;
    vec3 to=uLC[i]+uLU[i]*(rnd()*2.-1.)+uLV[i]*(rnd()*2.-1.)-p; float d2=dot(to,to),d=sqrt(d2); to/=d; float cs=dot(n,to); if(cs<=0.||dot(g,to)<=0.) continue;
    float w=abs(dot(c/A,to))*A*4./max(d2,.15); if(blocked(p,to,d-.01)) continue; sum+=uLE[i]*w*cs/PI;
    if(a2>0.){ float nh=max(dot(n,normalize(to+v)),0.),q=nh*nh*(a2-1.)+1.; sh+=uLE[i]*min(w*a2/(PI*q*q)*.25/max(dot(n,v),.15),20.); } }
  return sum; }

void main(){
  vec4 O[4]; O[0]=O[1]=O[2]=O[3]=vec4(0); vec4 gN=vec4(0),gC=vec4(0); vec3 gA=vec3(0);
  rs=uint(gl_FragCoord.x)*1973u+uint(gl_FragCoord.y)*9277u*4096u+uint(uSeed)*26699u; rnd(); rnd();
  for(int s=0;s<uSpp;s++){
    // Every pixel uses the same spot within itself, and the same spot on the lens, for a given sample. Neighbours along an
    // edge then agree, so edges are smooth from the first few samples. Random spots leave them ragged, and DENOISE keeps edges.
    float si=float(uPass+s); vec2 h=fract(.5+si*vec2(.75487767,.56984029)),lens=fract(.5+si*vec2(.61803399,.41421356)),j=vec2(tent(h.x),tent(h.y));
    vec3 rd=camRay(gl_FragCoord.xy+j*.9),ro=uCamPos;
    float ra=sqrt(lens.x)*uAperture,an=6.2831853*lens.y; vec3 fp=ro+rd*uFocus/dot(rd,uCamZ);
    ro+=(uCamX*cos(an)+uCamY*sin(an))*ra; rd=normalize(fp-ro);
    vec3 L=vec3(0),T=vec3(1); int ch=0; bool spec=true,soft=false; // soft: light has scattered once, so a mirror-like hit on a lamp after that is only a speck
    for(int b=0;b<4;b++){
      trace(ro,rd,b==0?2:spec?1:0);
      if(hI==NONE){ L+=T*env(rd); if(b==0){ gA+=L; gN.w+=60.; } break; }
      if(hI==LIGHT){ L+=T*uLE[int(hN.x+.5)]*(b==0?.8:1.); if(b==0){ gA+=L; gN+=vec4(-rd,hT); } break; }
      int id=hI; vec3 p=ro+rd*hT,n=hN,g=hN;
      if(dot(n,rd)>0.) n=g=-n;
      if(id==LED){ L+=T*vec3(5.,.35,.12); if(b==0){ gA+=L; gN+=vec4(n,hT); } break; }
      Mat m; bool aqua=false;
      if(id==GLASS){ // mostly see-through; the edge glows a little where light collects in it
        if(rnd()<.04+.96*pow(1.-abs(dot(n,rd)),5.)){ if(b==0){ gN+=vec4(n,hT); gA+=.6; } rd=reflect(rd,n); ro=p+g*2e-3; spec=true; continue; }
        if(abs(g.y)<.5&&rnd()<.55) aqua=true; else { if(b==0){ gN+=vec4(n,hT); gA+=.6; } T*=vec3(.80,.93,.90); ro=p-g*4e-3; spec=true; continue; } }
      bool vinyl=false; float groove=0.;
      if(id==DISC){ vec2 q=p.xz-SPINDLE; float r=length(q);
        if(g.y>.9&&r<LAB_R){ m=Mat(b==0?vec3(1):uArtAvg,.5,.03,false); if(b==0) ch=2; }
        else { vinyl=true; if(b==0) ch=2; m=Mat(uVinyl,.07,.065,false);
          if(g.y>.9){ float gap=smoothstep(.010,.004,abs(fract(r*4.6+.1)-.5)/4.6); bool land=r<.60||r>1.455; float w=land?.02:mix(.13+.13*noise(vec2(r*52.,1.))*(.6+.8*noise(vec2(r*230.,4.))),.03,gap);
            groove=w; n=normalize(vec3(0,1,0)+vec3(q.x,0,q.y)/r*gauss().x*w); } } }
      else if(aqua) m=Mat(vec3(.46,.78,.72),.2,.0,false);
      else m=mat(id,p,n);
      if(id==SLEEVE){ vec3 q=toSlv(p-SLV_C); if(toSlv(g).z>.9&&abs(q.x)<SLV_H-.01&&abs(q.y)<SLV_H-.01){ if(b==0){ ch=1; m.alb=vec3(1); } else m.alb=texture(uArt,vec2(q.x,q.y)/SLV_H*.5+.5).rgb; } }
      if(id==WALL&&b==0) ch=3;
      if(b==0){ gN+=vec4(id==DISC||id==SPARE?g:n,hT); if(ch==0) gA+=m.alb+.04; else { if(ch!=3&&!vinyl) gA+=.04; gC+=vec4(ch==1,ch==2,ch==3,groove); } }
      vec3 v=-rd; float nv=max(dot(n,v),.02); p+=g*2e-3;
      float F=m.metal?1.:m.spec+(1.-m.spec)*pow(max(1.-nv,0.),5.)*(m.spec>0.?1.-m.rough*.7:0.);
      if(vinyl) F=.035+.24*pow(max(1.-nv,0.),5.); // grooves hide each other at low angles, so they reflect less than a smooth sheet
      // sun highlight, evaluated directly because the disc is too small to hit by chance
      vec3 sd=normalize(uSunDir+.020*vec3(gauss(),gauss().x)); bool sun=uSunCol.r+uSunCol.g+uSunCol.b>0.; float vis=0.;
      if(sun&&dot(g,sd)>0.&&gobo(p)>0.) vis=blocked(p,sd,50.)?0.:1.;
      if(vis>0.){ vec3 h=normalize(sd+v); float a=max(m.rough*m.rough,.012),a2=a*a,nh=max(dot(n,h),0.),d=nh*nh*(a2-1.)+1.; 
        float D=a2/(PI*d*d)*.25/max(nv,.15); L+=T*min(D*max(dot(n,sd),0.)*F,6.)*uSunCol*(m.metal?m.alb:vec3(1)); }
      // Follow reflections and body colour in proportion to how much light each returns. A black surface is nearly all reflection.
      float P=m.metal?1.:max(F,min(.9,F/(F+(1.-F)*dot(m.alb,vec3(.3,.6,.1))+1e-5)));
      // A dull surface rarely bounces a ray straight into a lamp, and the odd hit leaves a bright speck. So look at the lamps directly instead.
      bool dull=!m.metal&&m.rough>.3; vec3 lit=vec3(0); if(dull&&b==0){ vec3 sh; float a=m.rough*m.rough; lit=lamps(p,n,g,v,m.spec>0.?a*a:0.,sh); O[ch==3?3:0].rgb+=min(T*F*sh,vec3(6)); }
      if(rnd()<P){ // specular bounce
        if(!m.metal) T*=F/P;
        vec3 h=normalize(n+onb(n,vec3(gauss()*m.rough*m.rough*.8,0.))); rd=reflect(rd,h); if(dot(rd,g)<=0.) rd=reflect(rd,g); if(m.metal) T*=m.alb; else if(b==0&&!vinyl) ch=ch==3?3:0; ro=p; spec=!dull&&!soft; }
      else {
        T*=m.alb*(1.-F)/(1.-P); if(vis>0.) L+=T*uSunCol*max(dot(n,sd),0.)/PI;
        vec3 sh; if(!(dull&&b==0)) lit=lamps(p,n,g,v,0.,sh); L+=T*lit;
        rd=cosDir(n); if(dot(rd,g)<=0.) rd=reflect(rd,g); ro=p; spec=false; soft=true; }
      if(b>1){ float q=clamp(max(T.r,max(T.g,T.b)),.05,1.); if(rnd()>q) break; T/=q; }
    }
    if(!sound(vec4(L,0.))) L=vec3(0); L=clamp(L,vec3(0),vec3(ch==1||ch==3?4.:9.));
    O[ch]+=vec4(L,1.);
  }
  // Alpha carries brightness squared, which gives DENOISE each pixel's own noise level.
  if(!sound(gN)) gN=vec4(0,1,0,5)*float(uSpp); if(!sound(vec4(gA,0.))) gA=vec3(0);
  float k=1./float(uSpp); for(int i=0;i<4;i++){ O[i].rgb*=k; float l=dot(O[i].rgb,vec3(.3,.6,.1)); O[i].a=l*l; }
  oBase=O[0]; oSleeve=O[1]; oDisc=O[2]; oWall=O[3]; oNorm=gN*k; oAlb=vec4(gA*k,1.); oCov=gC*k;
}`;

// CARRY keeps the preview smooth while things move. It finds where each point was in the last picture and mixes that light in,
// but only if the same surface was there. Mixing pixel by pixel instead leaves ghosts of the old view.
export const CARRY = `#version 300 es
precision highp float; layout(location=0) out vec4 o0; layout(location=1) out vec4 o1; layout(location=2) out vec4 o2; layout(location=3) out vec4 o3;
${CAMERA}
uniform sampler2D uN0,uN1,uN2,uN3,uNN,uNA,uNC,uH0,uH1,uH2,uH3,uHN,uHA,uHC; uniform vec3 uOPos,uOX,uOY,uOZ; uniform float uOF,uAlpha; uniform int uTight;
const vec3 LUM=vec3(.3,.6,.1);
void now(ivec2 p,out vec4 v[4]){ v[0]=texelFetch(uN0,p,0); v[1]=texelFetch(uN1,p,0); v[2]=texelFetch(uN2,p,0); v[3]=texelFetch(uN3,p,0); }
void old(ivec2 p,out vec4 v[4]){ v[0]=texelFetch(uH0,p,0); v[1]=texelFetch(uH1,p,0); v[2]=texelFetch(uH2,p,0); v[3]=texelFetch(uH3,p,0); }
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy),top=ivec2(uRes)-1; vec4 v[4],h[4],w[4]; now(p,v);
  if(uAlpha<1.){
    vec4 np=texelFetch(uNN,p,0),cp=texelFetch(uNC,p,0); vec3 ap=max(texelFetch(uNA,p,0).rgb,.004),N=normalize(np.xyz+1e-5),x=uCamPos+camRay(vec2(p)+.5)*np.w,d=x-uOPos; float z=dot(d,uOZ),W=0.; for(int i=0;i<4;i++) h[i]=vec4(0);
    if(z>.05){ vec2 b=(vec2(dot(d,uOX),dot(d,uOY))/z*uOF*uRes.y+uRes)*.5-.5,f=fract(b); ivec2 c=ivec2(floor(b));
      for(int j=0;j<4;j++){ ivec2 e=ivec2(j&1,j>>1),q=c+e; if(any(lessThan(q,ivec2(0)))||any(greaterThan(q,top))) continue;
        vec4 nq=texelFetch(uHN,q,0),cq=texelFetch(uHC,q,0); vec2 r=((vec2(q)+.5)*2.-uRes)/uRes.y; vec3 y=uOPos+normalize(uOX*r.x+uOY*r.y+uOZ*uOF)*nq.w,dn=nq.xyz-np.xyz,dc=cq.xyz-cp.xyz;
        if(abs(dot(N,y-x))>.008*np.w||dot(dn,dn)>.12||dot(dc,dc)>.1) continue;
        float g=(e.x==1?f.x:1.-f.x)*(e.y==1?f.y:1.-f.y)+1e-4; old(q,w); vec3 k=ap/max(texelFetch(uHA,q,0).rgb,.004); float l=dot(k,LUM); h[0]+=vec4(w[0].rgb*k,w[0].a*l*l)*g;
        for(int i=1;i<4;i++){ float m=cp[i-1]/max(cq[i-1],.004); h[i]+=vec4(w[i].rgb*m,w[i].a*m*m)*g; } W+=g; } }
    if(W>.02){
      for(int i=0;i<4;i++) h[i]/=W;
      if(uTight==1){ // the arm's shadow slides over surfaces that stay put, so old light must also look like its new surroundings
        float a[4],s[4],k=0.; for(int i=0;i<4;i++) a[i]=s[i]=0.;
        for(int y=-3;y<=3;y++) for(int x2=-3;x2<=3;x2++){ ivec2 q=clamp(p+ivec2(x2,y),ivec2(0),top); vec3 dn=texelFetch(uNN,q,0).xyz-np.xyz; if(dot(dn,dn)>.12) continue; now(q,w); w[0].rgb*=ap/max(texelFetch(uNA,q,0).rgb,.004); for(int i=0;i<4;i++){ float l=dot(w[i].rgb,LUM); a[i]+=l; s[i]+=l*l; } k++; }
        for(int i=0;i<4;i++){ float m=a[i]/k,sd=sqrt(max(s[i]/k-m*m,0.)),l=dot(h[i].rgb,LUM); h[i].rgb*=clamp(l,m-sd,m+sd)/max(l,1e-5); } }
      for(int i=0;i<4;i++) v[i]=mix(h[i],v[i],uAlpha); } }
  o0=v[0]; o1=v[1]; o2=v[2]; o3=v[3];
}`;

// DENOISE smooths the light, not the picture: surface colours are divided out first and put back in BAKE, so wood grain and edges stay sharp.
// Step 0 prepares, then each step averages neighbours twice as far apart that lie on the same surface and differ by no more than the noise.
export const DENOISE = `#version 300 es
precision highp float; layout(location=0) out vec4 o0; layout(location=1) out vec4 o1; layout(location=2) out vec4 o2; layout(location=3) out vec4 o3;
${CAMERA}
uniform sampler2D uA0,uA1,uA2,uA3,uNorm,uAlb,uCov; uniform int uStep; uniform float uPasses,uDone; uniform vec4 uRect;
const vec3 LUM=vec3(.3,.6,.1); const float K5[3]=float[3](1.,.6667,.1667); ivec2 top;
void load(ivec2 p,out vec4 v[4]){ v[0]=texelFetch(uA0,p,0); v[1]=texelFetch(uA1,p,0); v[2]=texelFetch(uA2,p,0); v[3]=texelFetch(uA3,p,0); }
vec4 cover(vec3 a,vec4 c){ return vec4(dot(a,LUM),c.xyz); }
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy); top=ivec2(uRes)-1; vec4 v[4],w[4],s[4]; load(p,v);
  vec4 np=texelFetch(uNorm,p,0),cp=texelFetch(uCov,p,0); vec3 ap=texelFetch(uAlb,p,0).rgb; vec4 kp=cover(ap,cp);
  if(uStep==0){
    vec2 f=(vec2(p)+.5)/uRes; float n=all(greaterThanEqual(f,uRect.xy))&&all(lessThanEqual(f,uRect.zw))?uPasses:uDone;
    float m1[4],m2[4],hi[4],h2[4],tv[4],k[4]; for(int i=0;i<4;i++){ m1[i]=m2[i]=hi[i]=h2[i]=tv[i]=k[i]=0.; }
    for(int y=-2;y<=2;y++) for(int x=-2;x<=2;x++){ if(x==0&&y==0) continue; ivec2 q=clamp(p+ivec2(x,y),ivec2(0),top); load(q,w); vec4 kq=cover(texelFetch(uAlb,q,0).rgb,texelFetch(uCov,q,0));
      vec3 nq=texelFetch(uNorm,q,0).xyz; float g=dot(nq-np.xyz,nq-np.xyz)<.2?1.:0.;
      for(int i=0;i<4;i++) if(kq[i]>.004&&g>0.){ float l=dot(w[i].rgb,LUM)/kq[i],raw=dot(w[i].rgb,LUM); m1[i]+=l; m2[i]+=l*l; if(l>hi[i]){ h2[i]=hi[i]; hi[i]=l; } else h2[i]=max(h2[i],l); tv[i]+=max(w[i].a-raw*raw,0.)/(kq[i]*kq[i]); k[i]+=1.; } }
    for(int i=0;i<4;i++){ if(kp[i]<=.004){ s[i]=vec4(0); continue; } vec3 c=i==0?v[0].rgb/max(ap,vec3(.004)):v[i].rgb/kp[i]; float raw=dot(v[i].rgb,LUM),l=raw/kp[i],own=max(v[i].a-raw*raw,0.)/(kp[i]*kp[i]),var;
      if(k[i]>2.){ float mean=m1[i]/k[i],sp=max(m2[i]/k[i]-mean*mean,0.); var=mix(sp,(tv[i]+own)/(k[i]+1.)/max(n,1.),smoothstep(3.,10.,n));
        if(k[i]>8.){ float kk=k[i]-2.,a=(m1[i]-hi[i]-h2[i])/kk,cap=a+3.*sqrt(max((m2[i]-hi[i]*hi[i]-h2[i]*h2[i])/kk-a*a,0.))+.02; if(l>cap){ c*=cap/l; } } } // a speck that its neighbours, bar the two brightest, don't come near is noise
      else var=own/max(n,1.)+l*l*.2/n;
      s[i]=vec4(min(c,vec3(200)),min(var,6e4)); } }
  else {
    vec3 rp=camRay(vec2(p)+.5)*np.w,N=normalize(np.xyz+1e-5); float W[4]; float sd[4];
    for(int i=0;i<4;i++){ s[i]=v[i]; W[i]=1.; sd[i]=3.2*sqrt(v[i].a)+.004*dot(v[i].rgb,LUM)+1e-4; }
    for(int y=-2;y<=2;y++) for(int x=-2;x<=2;x++){ if(x==0&&y==0) continue; ivec2 q=p+ivec2(x,y)*uStep; if(any(lessThan(q,ivec2(0)))||any(greaterThan(q,top))) continue;
      vec4 nq=texelFetch(uNorm,q,0),cq=texelFetch(uCov,q,0),kq=cover(texelFetch(uAlb,q,0).rgb,cq); vec3 dn=nq.xyz-np.xyz; load(q,w);
      float g=K5[abs(x)]*K5[abs(y)]*exp(-dot(dn,dn)*14.-abs(dot(N,camRay(vec2(q)+.5)*nq.w-rp))/(.006*np.w));
      for(int i=0;i<4;i++){ if(kq[i]<=.004||kp[i]<=.004) continue; float d=abs(dot(w[i].rgb-v[i].rgb,LUM)),e=g*exp(-d/sd[i]); if(i==2) e*=exp(-abs(cq.a-cp.a)*30.); s[i].rgb+=w[i].rgb*e; s[i].a+=w[i].a*e*e; W[i]+=e; } }
    for(int i=0;i<4;i++){ s[i].rgb/=W[i]; s[i].a/=W[i]*W[i]; } }
  o0=s[0]; o1=s[1]; o2=s[2]; o3=s[3];
}`;

// BAKE runs once whenever the picture changes: it turns the light layers into a finished still, minus the spinning record.
export const BAKE = `#version 300 es
precision highp float; layout(location=0) out vec4 o; layout(location=1) out vec4 oD;
${CAMERA}
uniform sampler2D uA0,uD0,uD1,uD2,uD3,uAlb,uCov,uArt,uText;
uniform float uCoc,uTextOn,uExp; uniform vec2 uOut; uniform vec3 uInk;
float h12(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec3 art(vec2 u){ vec3 c=vec3(0); for(int i=0;i<10;i++){ float a=float(i)*2.39996,r=sqrt((float(i)+.5)/10.)*uCoc; vec2 q=clamp(u+r*vec2(cos(a),sin(a)),.002,.998); c+=texture(uArt,q).rgb; } return c*.1; }
void main(){
  vec2 uv=gl_FragCoord.xy/uOut; vec3 rd=camRay(uv*uRes),ro=uCamPos;
  ivec2 px=ivec2(gl_FragCoord.xy); vec4 cov=texelFetch(uCov,px,0); vec3 c=texelFetch(uD0,px,0).rgb*texelFetch(uAlb,px,0).rgb; vec3 bl=vec3(0); for(int i=0;i<5;i++){ float l=2.5+float(i),sz=exp2(l)/uRes.y; for(int j=0;j<4;j++){ float a=float(j)*1.5708+.6; vec2 o2=vec2(cos(a)*uRes.y/uRes.x,sin(a))*sz*.55+uv; bl+=min(textureLod(uA0,o2,l).rgb,6.)*.25; } } c+=bl*.022;
  vec3 N=vec3(0,SLV_S,SLV_K),C=SLV_C+N*.03; float t=dot(C-ro,N)/dot(rd,N); vec3 q=ro+t*rd-C;
  vec2 su=vec2(q.x,q.y*SLV_K-q.z*SLV_S)/SLV_H*.5+.5; float ed=min(min(su.x,1.-su.x),min(su.y,1.-su.y)); vec3 sc=art(su); float fib=h12(floor(su*900.))*.5+h12(floor(su*vec2(260.,900.)))*.5; float ring=smoothstep(.012,.0,abs(length(su-.5)-.462))*.5; float wear=smoothstep(.007,.0,ed+(h12(floor(su*140.))-.5)*.004)*.4+ring*.07*h12(floor(su*170.)); sc=mix(sc,vec3(.74,.70,.62),wear)*(.965+.05*fib); if(all(greaterThan(su,vec2(-.02)))&&all(lessThan(su,vec2(1.02)))) c+=texelFetch(uD1,px,0).rgb*cov.x*sc;
  vec3 w=texelFetch(uD3,px,0).rgb*cov.z; t=(WALL_Z-ro.z)/rd.z; vec2 p=((ro+t*rd).xy-WALLBOX.xy)/(WALLBOX.zw-WALLBOX.xy);
  float k=texture(uText,p).a*uTextOn; if(any(lessThan(p,vec2(0)))||any(greaterThan(p,vec2(1)))) k=0.; // read outside the test: inside it, the edges pick a blurred size and show as a faint box
  c+=w*mix(vec3(1),uInk,k);
  o=vec4(c*uExp,1.); oD=vec4(texelFetch(uD2,px,0).rgb*cov.y*uExp,1.);
}`;

// EDGE cleans up outlines. A pixel that straddles two objects holds a mix of two kinds of light, which DENOISE can't smooth
// without picking a side. This finds the clean pixels on either side, works out from the noise-free shape layers how much of
// the pixel each side covers, and mixes their finished colours in that proportion.
export const EDGE = `#version 300 es
precision highp float; layout(location=0) out vec4 o; layout(location=1) out vec4 oD;
${CAMERA}
uniform sampler2D uC,uD,uNorm,uCov; uniform float uAmt; // uAmt fades this out as real samples take over
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy),top=ivec2(uRes)-1; vec4 np=texelFetch(uNorm,p,0); vec3 cp=texelFetch(uCov,p,0).xyz,P=camRay(vec2(p)+.5)*np.w;
  o=texelFetch(uC,p,0); oD=texelFetch(uD,p,0); float best=0.,mixed=0.; ivec2 qa,qb;
  for(int i=0;i<4;i++){ ivec2 e=i==0?ivec2(2,0):i==1?ivec2(0,2):i==2?ivec2(2,2):ivec2(2,-2),a=p-e,b=p+e; if(any(lessThan(min(a,b),ivec2(0)))||any(greaterThan(max(a,b),top))) continue;
    vec4 na=texelFetch(uNorm,a,0),nb=texelFetch(uNorm,b,0); vec3 ca=texelFetch(uCov,a,0).xyz,dc=texelFetch(uCov,b,0).xyz-ca,dn=nb.xyz-na.xyz,A=camRay(vec2(a)+.5)*na.w,B=camRay(vec2(b)+.5)*nb.w,N=normalize(na.xyz+1e-5);
    float h=dot(N,B-A),hs=1./max(abs(h),.02*na.w),hp=dot(N,P-A)*hs; h*=hs;
    float len=dot(dn,dn)+dot(dc,dc)+h*h,f=clamp((dot(np.xyz-na.xyz,dn)+dot(cp-ca,dc)+hp*h)/max(len,1e-5),0.,1.);
    vec3 rn=np.xyz-na.xyz-dn*f,rc=cp-ca-dc*f; float rh=hp-h*f,s=smoothstep(.05,.2,len)*exp(-(dot(rn,rn)+dot(rc,rc)+rh*rh)/max(len,1e-5)*12.);
    if(s>best){ best=s; mixed=f; qa=a; qb=b; } }
  best*=uAmt;
  if(best>0.){ vec4 a=texelFetch(uC,qa,0),b=texelFetch(uC,qb,0); o=mix(o,mix(a,b,mixed),best); a=texelFetch(uD,qa,0); b=texelFetch(uD,qb,0); oD=mix(oD,mix(a,b,mixed),best); }
}`;

// PRESENT is the only pass that runs while the record spins, and only over the record's own rectangle.
// Set A is the current still, L a small live render used while something moves, B the still being faded in.
export const PRESENT = `#version 300 es
precision highp float; out vec4 o;
${CAMERA}
uniform sampler2D uAS,uAD,uLS,uLD,uBS,uBD,uLabel,uLabelOld; uniform float uFade,uLive,uLabFade,uSpin,uGrain,uSheen; uniform vec2 uOut; uniform vec4 uRect;
float h12(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec3 tone(vec3 x){ x=max(x,0.); x=(x*(2.51*x+.03))/(x*(2.43*x+.59)+.14); return pow(clamp(x,0.,1.),vec3(1./2.2)); }
// Enlarges a still to the screen with a Catmull-Rom curve, which keeps edges crisp where plain blending shows the pixels as
// steps. Bright values are squeezed first so highlights don't grow dark or jagged rims.
vec3 sq(sampler2D t,vec2 p){ vec3 c=max(textureLod(t,p,0.).rgb,0.); return c/(1.+max(c.r,max(c.g,c.b))); }
vec3 big(sampler2D t,vec2 uv){
  vec2 sz=vec2(textureSize(t,0)),p=uv*sz,b=floor(p-.5)+.5,f=p-b,w0=f*(-.5+f*(1.-.5*f)),w1=1.+f*f*(-2.5+1.5*f),w2=f*(.5+f*(2.-1.5*f)),w3=f*f*(-.5+.5*f),w=w1+w2,m=(b+w2/w)/sz,l=(b-1.)/sz,r=(b+2.)/sz;
  vec3 c=sq(t,m)*w.x*w.y+sq(t,vec2(l.x,m.y))*w0.x*w.y+sq(t,vec2(r.x,m.y))*w3.x*w.y+sq(t,vec2(m.x,l.y))*w.x*w0.y+sq(t,vec2(m.x,r.y))*w.x*w3.y;
  c=clamp(c/(w.x*w.y+(w0.x+w3.x)*w.y+w.x*(w0.y+w3.y)),0.,.995); return c/(1.-max(c.r,max(c.g,c.b))); }
void main(){
  vec2 uv=gl_FragCoord.xy/uOut; vec3 c=big(uAS,uv),d=big(uAD,uv);
  if(uLive>0.){ vec2 e=smoothstep(vec2(0),vec2(.03),uv-uRect.xy)*smoothstep(vec2(0),vec2(.03),uRect.zw-uv); float m=uLive>1.?1.:e.x*e.y; if(m>0.){ c=mix(c,big(uLS,uv),m); d=mix(d,big(uLD,uv),m); } }
  if(uFade>0.){ c=mix(c,big(uBS,uv),uFade); d=mix(d,big(uBD,uv),uFade); }
  vec3 rd=camRay(uv*uRes),ro=uCamPos; float t=(REC_Y-ro.y)/rd.y; vec2 l=(ro+t*rd).xz-SPINDLE; float r=length(l),cs=cos(uSpin),sn=sin(uSpin); l=mat2(cs,-sn,sn,cs)*l;
  vec2 dx=dFdx(l),dy=dFdy(l); float e=fwidth(r)+1e-4;
  if(r<1.56){ vec2 lu=vec2(l.x,-l.y)/LAB_R*.5+.5,gx=vec2(dx.x,-dx.y)/LAB_R*.5,gy=vec2(dy.x,-dy.y)/LAB_R*.5; float a=atan(l.y,l.x);
    float sh=1.+uSheen*(.55*sin(a*2.+sin(r*21.)*.5)+.3*sin(a*5.+r*9.)+.25*sin(a*3.-r*30.))*smoothstep(.5,.62,r);
    vec3 lab=vec3(1); if(r<LAB_R+e){ lab=textureGrad(uLabel,lu,gx,gy).rgb; if(uLabFade<1.) lab=mix(textureGrad(uLabelOld,lu,gx,gy).rgb,lab,uLabFade); }
    d*=mix(lab,vec3(sh),smoothstep(LAB_R-e,LAB_R+e,r)); }
  c+=d; vec2 v=uv-.5; c*=1.-dot(v,v)*.55;
  o=vec4(tone(c)+(h12(gl_FragCoord.xy)-.5)*(uGrain*.085+.004),1.);
}`;
