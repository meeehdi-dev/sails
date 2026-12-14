// Glass (porthole): a faint tint, a sheen band and droplets that swell, run down in trails and dry with uWet.
uniform float uTime,uHi,uAlpha,uBase; uniform vec3 uTint; varying vec2 vUv;
uniform float uRain,uWet;
float h1(vec2 p){ vec3 q=fract(vec3(p.xyx)*0.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
// One layer of droplets on a grid of square cells. Every cell lives in endless cycles (own period and phase, a fresh random draw per cycle):
// a bead swells from nothing (impact), grows, and some then slide down the glass leaving a thinning trail; at the end of the cycle it
// shrinks away. Size is a continuous function of age and of wetness, so nothing ever pops in or out; dryness thins the beads out.
// Everything stays inside its cell (slide length < cell height). Returns (drop, trail alpha, highlight).
vec3 drops(vec2 p,float sc,float seed,float wet,float t,float maxR,float slideP){
  vec2 g=p*sc+seed*13.7;
  float row=floor(g.y);
  g.x+=h1(vec2(row,seed+4.1))*9.0; // each row offset, so the grid does not show
  vec2 id=vec2(floor(g.x),row), f=fract(g);
  float period=5.0+8.0*h1(id+seed), ta=(t+h1(id+7.1+seed)*period)/period, cyc=floor(ta), a=ta-cyc;
  vec2 k=id+cyc*3.7+seed;
  float hc=h1(k), rx=h1(k+1.3), rs=h1(k+5.7), r5=h1(k+9.1), r6=h1(k+2.9), r7=h1(k+6.6), r8=h1(k+4.4);
  float gate=smoothstep(hc,hc+0.15,wet*1.15)*smoothstep(0.0,0.1,wet);
  float size=maxR*(0.3+0.7*rs*rs)*gate;
  float rad=size*smoothstep(0.0,0.12,a)*(1.0-smoothstep(0.86,1.0,a))*(0.65+0.35*smoothstep(0.0,0.6,a));
  float slide=step(1.0-slideP,r7);
  float ys=0.5+0.3*r5, hx=0.22+0.56*rx;
  float u=clamp((a-(0.3+0.2*r6))/0.2,0.0,1.0);                                  // quick run (~1-2.5 s)
  u=slide*mix(u,0.5*smoothstep(0.0,0.3,u)+0.5*smoothstep(0.62,0.92,u),step(0.5,r8)); // half of them stall mid-way, then go on
  float yc=ys-(ys-0.25)*(0.6+0.4*r8)*u*u*(3.0-2.0*u);
  rad*=1.0-0.4*u; // a runner loses water to its trail
  float xh=hx+0.03*sin(yc*9.0+r6*6.0)*slide;
  vec2 d=f-vec2(xh,yc);
  float head=1.0-step(rad,length(d*vec2(1.0,0.85)));
  float tt=clamp((f.y-yc)/max(ys-yc,1e-3),0.0,1.0);
  float xt=hx+0.03*sin(f.y*9.0+r6*6.0);
  float wT=size*0.3*(1.0-0.6*tt);
  float trail=slide*step(yc,f.y)*step(f.y,ys)*(1.0-step(wT,abs(f.x-xt)))*(1.0-tt)*(1.0-smoothstep(0.8,1.0,a))*smoothstep(0.0,0.04,u);
  float hl=head*(1.0-step(rad*0.35,length(d-vec2(-0.35,0.35)*rad)));
  return vec3(head,trail,hl);
}
void main(){
  vec2 p=(vUv-0.5)*2.0;
  float s=fract((p.x+p.y)*0.9+0.12);
  float sheen=step(0.56,s)*step(s,0.64)+0.6*step(0.8,s)*step(s,0.84);
  float drop=0.0,trail=0.0,hl=0.0;
  // uWet has a dew baseline in haze (0.1) and mist (0.3): only real post-rain wetness (aftercalm 0.6, drizzle/rain 0.8+) wets the glass
  float wet=max(uRain,clamp((uWet-0.45)/0.55,0.0,1.0));
  if(wet>0.01){
    vec3 b=drops(p,4.5,0.0,wet,uTime,0.2,0.5);
    vec3 c=drops(p,7.5,2.0,wet,uTime,0.2,0.3);
    vec3 e=drops(p,13.0,5.0,wet,uTime,0.22,0.0);
    drop=max(b.x,max(c.x,e.x)); trail=max(b.y,c.y); hl=max(b.z,max(c.z,e.z));
  }
  float a=uBase+0.09*sheen+0.26*drop+0.5*trail+0.45*hl+0.1*uHi;
  gl_FragColor=vec4(mix(uTint,vec3(1.0),hl),a*uAlpha);
}
