// Glass (porthole, tank): a faint tint, a sheen band and, on the porthole, beaded drops that dry with uWet and run down in rain.
uniform float uTime,uHi,uAlpha,uBase; uniform vec3 uTint; varying vec2 vUv;
#ifndef NO_RAIN
uniform float uRain,uWet;
float h1(vec2 p){ vec3 q=fract(vec3(p.xyx)*0.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
// One layer of resting beads: rotated, scaled, randomly placed per cell; sizes skew small; each bead dries out at its own wetness.
vec2 beads(vec2 p,float sc,float ang,float seed,float wet,float maxR){
  float c=cos(ang),s=sin(ang);
  vec2 g=mat2(c,-s,s,c)*p*sc+seed*13.7, id=floor(g), f=fract(g);
  vec2 hit=vec2(0.0);
  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){
    vec2 o=vec2(float(i),float(j)), k=id+o;
    float r=h1(k+seed), r2=h1(k+7.1+seed), r3=h1(k+3.3+seed), r4=h1(k+11.9+seed);
    vec2 pos=o+0.15+0.7*vec2(r2,r3)-f;
    float live=step(r,wet*0.8);
    float rad=maxR*(0.12+0.88*r4*r4*r4)*(0.35+0.65*smoothstep(0.0,0.7,wet));
    vec2 q=pos*vec2(1.0,1.1);
    hit=max(hit,live*vec2(1.0-step(rad,length(q)),1.0-step(rad*0.34,length(q-vec2(-0.35,0.35)*rad))));
  }
  return hit;
}
#endif
void main(){
  vec2 p=(vUv-0.5)*2.0;
  float s=fract((p.x+p.y)*0.9+0.12);
  float sheen=step(0.56,s)*step(s,0.64)+0.6*step(0.8,s)*step(s,0.84);
  float drop=0.0,trail=0.0,hl=0.0;
#ifndef NO_RAIN
  float wet=max(uWet,uRain);
  if(wet>0.01){
    vec2 b=max(beads(p,9.0,0.4,0.0,wet,0.3),max(beads(p,5.5,-0.9,2.0,wet,0.3),beads(p,14.0,1.7,5.0,wet,0.35)));
    drop=b.x; hl=b.y*b.x;
    // running drops: a few columns, only while it rains
    if(uRain>0.3){
      const float N=7.0;
      float cx=floor((p.x+1.0)*0.5*N), r=h1(vec2(cx,1.3));
      float on=step(r,0.5*smoothstep(0.3,0.8,uRain));
      float nc=floor(288.0+432.0*h1(vec2(cx,4.7))), sp=nc/3600.0, ph=h1(vec2(cx,9.1));
      float t=uTime*sp+ph, cyc=mod(floor(t),nc), u=fract(t);
      float rc=h1(vec2(cx,cyc)); // per-run randomness
      float on2=on*step(rc,0.9);
      float y0=1.15-u*3.6; // far enough that the longest trail (1.3) clears the glass
      float bx=-1.0+(cx+0.3+0.4*rc)*2.0/N;
      float wob=sin(y0*8.0+rc*20.0)*0.012;
      float rad=0.06+0.03*h1(vec2(cx,cyc+3.0));
      vec2 d=vec2(p.x-bx-wob,p.y-y0);
      float head=1.0-step(rad,length(d*vec2(1.0,0.7)));
      // trail: tiny beads behind (above) the head, fading and shrinking
      float L=0.7+0.6*rc, back=p.y-y0, k=floor(back/0.06);
      float rb=h1(vec2(k+cx*31.0,cyc)), rb2=h1(vec2(k+cx*17.0,cyc+5.0));
      vec2 bp=vec2(bx+sin((k+0.5)*0.06*8.0+rc*20.0)*0.012+(rb2-0.5)*0.025,y0+(k+0.5)*0.06);
      float br=0.012+0.02*(1.0-back/L)*(rb>0.88?1.7:1.0)*(0.5+0.5*rb2);
      float tb=step(0.0,back)*step(back,L)*(1.0-step(br,length(p-bp)));
      // faint thread right behind the head
      float thread=step(abs(p.x-bx-wob),0.006)*step(0.0,back)*step(back,0.08*(1.0-u*0.5)+0.05);
      drop=max(drop,on2*head);
      trail=on2*max(tb,thread*0.7);
      hl=max(hl,on2*head*(1.0-step(rad*0.35,length(d-vec2(-rad*0.3,rad*0.3)))));
    }
  }
#endif
  float a=uBase+0.09*sheen+0.26*drop+0.5*trail+0.45*hl+0.1*uHi;
  gl_FragColor=vec4(mix(uTint,vec3(1.0),hl),a*uAlpha);
}
