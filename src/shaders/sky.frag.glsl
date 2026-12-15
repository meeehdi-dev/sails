uniform vec3 uZenith,uFogColor,uSunDir,uMoonDir,uSunCol,uMoonCol; uniform float uStars,uTime,uMoonPhase,uFlash,uFlashAz,uAurora,uCloud,uFogDens; uniform vec2 uDeckOff; uniform vec4 uBolt; varying vec3 vDir;
// Cloud deck: tileable value noise (period 64 cells at octave 0, doubling per octave); uDeckOff is wrapped by 64 on the CPU (sky.ts DECK_K must match DECK_K here).
const float DECK_K=1.0/220.0;
float tnoise(vec2 p,float per){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); vec2 a=mod(i,per),b=mod(i+1.0,per);
  return mix(mix(hash(a),hash(vec2(b.x,a.y)),f.x),mix(hash(vec2(a.x,b.y)),hash(b),f.x),f.y); }
float deckFbm(vec2 p){ float v=0.0,a=0.5,per=64.0; for(int o=0;o<4;o++){ v+=a*tnoise(p,per); p*=2.0; per*=2.0; a*=0.5; } return v/0.9375; }
// Bolt: seeded jagged 1D noise in [-1,1] (linear interpolation = sharp kinks)
float jag(float x,float sd){ float i=floor(x),f=fract(x); return mix(hash(vec2(i,sd)),hash(vec2(i+1.0,sd)),f)*2.0-1.0; }
float chan(float t,float sd,float amp){ return amp*(jag(t*6.0,sd)+0.5*jag(t*17.0+3.0,sd)+0.25*jag(t*41.0+9.0,sd))/1.75; }
float h3(vec3 p){ p=fract(p*0.3183099+vec3(0.1,0.2,0.3)); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
void main(){
  vec3 d=normalize(vDir); float y=d.y;
  vec3 c=mix(uFogColor,uZenith,pow(clamp(y,0.0,1.0),0.5));
  float up=smoothstep(0.0,0.006,y); // sun/moon end at the true horizon: below it the sea (fogged to the horizon colour, plane edge ~1 deg down) must not glow through island silhouettes
  // stars (cells of a cube grid, round dots, twinkling)
  vec3 q=d*140.0; float r=h3(floor(q));
  float st=step(0.98,r)*step(length(fract(q)-0.5),0.38)*smoothstep(0.02,0.25,y);
  c+=vec3(st*uStars*(0.6+0.4*sin(uTime*2.0+r*50.0)));
  // sun: smooth glow + antialiased disc
  vec3 sc=mix(vec3(1.0,0.5,0.25),vec3(1.0,0.95,0.75),smoothstep(0.0,0.3,uSunDir.y));
  float s=dot(d,uSunDir),w=fwidth(s);
  float glow=0.3*exp(-(1.0-s)*35.0)+0.35*exp(-(1.0-s)*350.0);
  c=mix(c,sc,up*clamp(glow,0.0,1.0));
  c=mix(c,sc,up*smoothstep(0.999-w,0.999+w,s));
  // moon: smooth glow (scaled by phase) + phased disc
  float m=dot(d,uMoonDir); vec3 mc=vec3(0.9,0.93,1.0);
  float illum=(1.0-cos(6.2831853*uMoonPhase))*0.5;
  c=mix(c,mc,up*0.12*(0.25+0.75*illum)*exp(-(1.0-m)*60.0));
  vec3 right=normalize(cross(uMoonDir,vec3(0.0,1.0,0.0))),upv=cross(right,uMoonDir);
  const float R=0.049;
  vec2 p=vec2(dot(d,right),dot(d,upv))/R; float r2=dot(p,p),pl=length(p);
  float disc=(1.0-smoothstep(1.0-fwidth(pl),1.0+fwidth(pl),pl))*step(0.0,m);
  vec3 n=vec3(p,sqrt(max(1.0-r2,0.0)));
  float th=6.2831853*uMoonPhase;
  float lit=smoothstep(-0.04,0.04,dot(n,vec3(sin(th),0.0,-cos(th))));
  c=mix(c,mix(mix(c,mc,0.08),mc,lit),up*disc);
  // aurora: slow curtains low in the northern sky (north = -z). Phases use whole multiples of 2pi/3600 so the uTime wrap never jumps.
  if(uAurora>0.0&&y>0.0){
    float az=atan(d.x,-d.z), t1=uTime*0.043633, t2=uTime*0.069813, t3=uTime*0.122173;
    float span=1.0-smoothstep(0.9,1.5,abs(az));
    vec3 a=vec3(0.0);
    for(int i=0;i<2;i++){
      float k=float(i);
      float base=0.1+0.05*k+0.07*sin(az*(2.6+k)+t1*(1.0+k))+0.04*sin(az*6.0-t2+k*2.0);
      float h=y-base;
      float fall=smoothstep(0.0,0.05,h)*exp(-h*(4.5-k));
      float rays=0.55+0.45*sin(az*(34.0+9.0*k)+2.0*sin(az*8.0+t3+k*3.0)+t2*(1.0+k));
      float I=fall*rays*(0.8-0.3*k);
      I=0.6*smoothstep(0.08,0.3,I)+0.4*smoothstep(0.3,0.6,I); // soft steps: cel-friendly
      vec3 col=mix(vec3(0.1,0.85,0.6),vec3(0.35,1.0,0.45),smoothstep(0.0,0.15,h));
      col=mix(col,vec3(0.6,0.35,0.9),smoothstep(0.18,0.5,h));
      a+=col*I;
    }
    c+=a*span*uAurora*smoothstep(0.0,0.06,y)*0.6;
  }
  // cloud deck: a low overcast layer projected onto a virtual base 400 m up; drawn after sun/moon/stars/aurora so it hides them
  float alpha=0.0;
  if(y>0.0&&uCloud>0.2){
    float yy=max(y,0.012), dist=400.0/yy;
    vec2 pd=d.xz*(dist*DECK_K)+uDeckOff;
    float n=(deckFbm(pd)-0.5)*1.5+0.5, t=1.0-uCloud;
    float thin=smoothstep(t-0.08,t+0.08,n), thick=smoothstep(t+0.1+0.15*uCloud,t+0.3+0.2*uCloud,n);
    alpha=clamp(0.9*thin+0.1*thick,0.0,1.0)*smoothstep(0.2,0.45,uCloud)*smoothstep(0.0,0.02,y);
    vec3 dc=mix(uFogColor,uZenith,0.3)*(0.6-0.3*uCloud);
    float sunUp=smoothstep(-0.05,0.12,uSunDir.y);
    dc+=uSunCol*(0.28*sunUp*pow(max(dot(d,uSunDir),0.0),3.0)*(1.0-0.6*uCloud)+0.06*sunUp*thin);
    dc+=uMoonCol*0.3*pow(max(dot(d,uMoonDir),0.0),4.0)*(1.0-0.5*uCloud);
    dc*=mix(1.0,0.6,thick); // the thick cel band is darker
    // flash lights the deck, most near the strike bearing
    if(uFlash>0.0){ float da=abs(mod(atan(d.x,d.z)-uFlashAz+3.14159265,6.2831853)-3.14159265);
      dc+=vec3(0.7,0.8,1.0)*uFlash*(0.35+0.65*exp(-da*da*1.5))*(0.5+0.5*thin)*0.9; }
    float kc=max(0.3*uFogDens,0.0021), fd=dist*kc*0.35;
    dc=mix(dc,uFogColor,1.0-exp(-fd*fd));
    c=mix(c,dc,alpha);
  }
  // distant lightning: a cold glow around one bearing, spreading up the sky the closer the strike
  if(uFlash>0.0){
    float da=abs(mod(atan(d.x,d.z)-uFlashAz+3.14159265,6.2831853)-3.14159265);
    float near=smoothstep(0.2,1.1,uBolt.z);
    c+=vec3(0.7,0.8,1.0)*uFlash*exp(-da*da*mix(2.5,1.2,near))*exp(-max(y,0.0)*mix(8.0,1.5,near))*smoothstep(-0.05,0.0,y)*(1.0-0.5*alpha);
  }
  // bolt: jagged channel + 3 branches in angle space around the bearing (az, elevation)
  float daB=mod(atan(d.x,d.z)-uBolt.y+3.14159265,6.2831853)-3.14159265, fwd=fwidth(daB); // wrapped about the bolt, so no 2pi jump near it; outside the branch (uniform flow)
  if(uBolt.x>0.0&&y>0.0){
    float el=asin(y), T=uBolt.z, sd=floor(uBolt.w*997.0), t=el/T;
    float x=daB*cos(el);
    float wid=max(2.5*tan(T)/1200.0,1.5*min(fwd,0.05)); // 2.5 m core, never under 1.5 px
    float amp=0.11*T, x0=chan(t,sd,amp);
    float dist2=mix(1e3,abs(x-x0),step(0.0,t)*step(t,1.0));
    for(int i=0;i<3;i++){
      float k=float(i), fh=0.3+0.5*hash(vec2(k,sd+11.0)), ln=0.22+0.16*hash(vec2(k,sd+23.0)), sg=hash(vec2(k,sd+37.0))<0.5?-1.0:1.0;
      float u=(fh-t)/ln;
      if(u>0.0&&u<1.0){
        float xb=chan(fh,sd,amp)+sg*(fh-t)*T*0.55+chan(t*1.3+k,sd+5.0+k,0.03*T);
        dist2=min(dist2,abs(x-xb)*1.15+wid*1.2*u); // thinner toward the tip
      }
    }
    float core=1.0-smoothstep(wid*0.6,wid,dist2);
    float glow=0.3*(1.0-smoothstep(wid*5.0,wid*6.0,dist2))+0.3*(1.0-smoothstep(wid*2.5,wid*3.0,dist2));
    float fade=smoothstep(0.0,0.01,y)*(1.0-smoothstep(0.96,1.0,t));
    c=mix(c,vec3(1.0),core*uBolt.x*fade);
    c+=vec3(0.55,0.7,1.0)*glow*uBolt.x*fade;
  }
  gl_FragColor=vec4(c,1.0);
}
