uniform vec3 uZenith,uFogColor,uSunDir,uMoonDir; uniform float uStars,uTime; varying vec3 vDir;
float h3(vec3 p){ p=fract(p*0.3183099+vec3(0.1,0.2,0.3)); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
void main(){
  vec3 d=normalize(vDir); float y=d.y;
  vec3 c=mix(uFogColor,uZenith,pow(clamp(y,0.0,1.0),0.5));
  float up=step(-0.03,y);
  // stars (cells of a cube grid, round dots, twinkling)
  vec3 q=d*140.0; float r=h3(floor(q));
  float st=step(0.98,r)*step(length(fract(q)-0.5),0.38)*smoothstep(0.02,0.25,y);
  c+=vec3(st*uStars*(0.6+0.4*sin(uTime*2.0+r*50.0)));
  // sun: banded halo + hard disc
  vec3 sc=mix(vec3(1.0,0.5,0.25),vec3(1.0,0.95,0.75),smoothstep(0.0,0.3,uSunDir.y));
  float s=dot(d,uSunDir);
  c=mix(c,sc,up*0.18*step(0.975,s)); c=mix(c,sc,up*0.3*step(0.99,s)); c=mix(c,sc,up*step(0.999,s));
  // moon
  float m=dot(d,uMoonDir); vec3 mc=vec3(0.9,0.93,1.0);
  c=mix(c,mc,up*0.12*step(0.985,m)); c=mix(c,mc,up*step(0.9988,m));
  gl_FragColor=vec4(c,1.0);
}
