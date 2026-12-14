uniform vec3 uZenith,uFogColor,uSunDir,uMoonDir; uniform float uStars,uTime,uMoonPhase,uFlash,uFlashAz,uAurora; varying vec3 vDir;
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
  // distant lightning: a faint cold glow hugging the horizon around one bearing
  if(uFlash>0.0){
    float da=abs(mod(atan(d.x,d.z)-uFlashAz+3.14159265,6.2831853)-3.14159265);
    c+=vec3(0.7,0.8,1.0)*uFlash*exp(-da*da*2.5)*exp(-max(y,0.0)*8.0)*smoothstep(-0.05,0.0,y);
  }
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
  gl_FragColor=vec4(c,1.0);
}
