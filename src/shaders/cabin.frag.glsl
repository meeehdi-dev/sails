// Cabin interior: banded toon light from the hanging lamp, a window pool of day (or moon) light, procedural wood planks, hover glow.
uniform vec3 uColor,uEmissive,uAmb,uLamp,uLampCol,uDayCol; uniform float uHi,uTime,uAlpha; uniform vec4 uPool;
uniform vec4 uPlA,uPlB; // planks: across dir.xyz + width, along dir.xyz + length (w = 0: none)
#ifdef USE_MAP
uniform sampler2D uMap;
#endif
varying vec3 vN; varying vec3 vW; varying vec2 vUv;
#ifdef FISH
varying float vGlow;
#endif
#if defined(FISH) || defined(VCOL)
varying vec3 vCol;
#endif
#if defined(FISH) || defined(TANK)
uniform float uNight;
#endif
float h1(vec2 p){ vec3 q=fract(vec3(p.xyx)*0.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float band(float x){ return 0.4*step(0.08,x)+0.33*step(0.3,x)+0.27*step(0.62,x); }
void main(){
  if(uAlpha<0.999 && fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))))>uAlpha) discard;
  vec3 n=normalize(vN); if(!gl_FrontFacing) n=-n;
  vec3 base=uColor;
#ifdef USE_MAP
  base*=texture2D(uMap,vUv).rgb;
#endif
  if(uPlA.w>0.0){
    float a=dot(vW,uPlA.xyz)/uPlA.w, id=floor(a);
    float b=dot(vW,uPlB.xyz)/uPlB.w+h1(vec2(id,3.7))*7.0;
    float tone=h1(vec2(id,floor(b)));
    base*=0.84+0.1*step(0.34,tone)+0.1*step(0.67,tone);
    float fa=fract(a), fb=fract(b);
    base*=1.0-0.4*max(step(fa,0.05),step(fb,0.02/uPlB.w*1.5));
    base*=1.0-0.06*step(0.82,fract(a*4.0+tone*5.0)); // grain
  }
  vec3 L=uLamp-vW; float d=length(L);
  float lampT=2.1/(1.0+0.45*d*d)*clamp(dot(n,L/d)*0.6+0.55,0.0,1.0);
  vec3 lit=uAmb+uLampCol*band(lampT*0.8)*1.2;
  // the window pool: an oval of day (or moon) light on desk and floor below the porthole, split by the bar of the frame
  vec2 pp=vec2(vW.x-uPool.x,vW.z-(uPool.y+(0.45-vW.y)*0.9))/uPool.zw;
  float pool=step(dot(pp,pp),1.0)*step(0.7,n.y)*step(vW.y,-0.3)*(1.0-0.5*step(abs(pp.x-0.05),0.05));
  lit+=uDayCol*(0.32*(0.55+0.45*n.z)+0.8*pool);
#if defined(FISH) || defined(VCOL)
  base*=vCol;
#endif
  vec3 col=base*lit+uEmissive;
#ifdef FISH
  col+=base*vGlow*(0.2+5.0*uNight); // lit from within, brighter by night
#endif
  if(uHi>0.001){
    float rim=1.0-abs(dot(n,normalize(cameraPosition-vW)));
    col+=uHi*(vec3(1.0,0.7,0.32)*(0.16+0.05*sin(uTime*5.0))+vec3(1.0,0.82,0.5)*step(0.62,rim)*0.45);
  }
#ifdef TANK
  col*=1.0-0.6*uNight; // the tank water darkens at night so the glowing fish stand out
#endif
  gl_FragColor=vec4(col,1.0);
}
