// Glass (porthole, tank): a faint tint, a sheen band and, in rain, beaded drops with short trails.
uniform float uRain,uTime,uHi,uAlpha,uBase; uniform vec3 uTint; varying vec2 vUv;
float h1(vec2 p){ vec3 q=fract(vec3(p.xyx)*0.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
void main(){
  vec2 p=(vUv-0.5)*2.0;
  float s=fract((p.x+p.y)*0.9+0.12);
  float sheen=step(0.56,s)*step(s,0.64)+0.6*step(0.8,s)*step(s,0.84);
  vec2 g=p*7.0, id=floor(g), f=fract(g)-0.5;
  float r=h1(id), r2=h1(id+7.1), on=step(r,uRain*0.95);
  vec2 q=f-vec2((r2-0.5)*0.4,(h1(id+3.3)-0.5)*0.3);
  float rad=0.08+0.08*r2, dd=length(q*vec2(1.0,0.85));
  float drop=on*(1.0-step(rad,dd)), hl=on*(1.0-step(rad*0.33,length(q-vec2(-rad*0.35,rad*0.35))));
  float trail=on*step(abs(q.x),0.014)*step(0.0,q.y)*step(q.y,0.12+0.3*r);
  float a=uBase+0.09*sheen+0.26*drop+0.12*trail+0.45*hl+0.1*uHi;
  gl_FragColor=vec4(mix(uTint,vec3(1.0),hl),a*uAlpha);
}
