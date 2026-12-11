// Floating origin: callers pass noise coordinates = local + uNoiseOff, where uNoiseOff = origin mod 16384 (CPU, exact).
// That equals world mod 16384, so every rebase (a multiple of 4096) leaves the pattern untouched; the only seam is a
// one-off pattern shuffle each time the origin crosses a 16384 m multiple (~40 min of straight sailing), at a rebase frame.
// uTime is T mod 3600 (float precision); the animated noise shuffles once an hour. Waves don't use it (uWP phase).
// sin-free hashes (Dave Hoskins): stable at large world coordinates, unlike fract(sin(big))
float hash(vec2 p){ vec3 p3=fract(vec3(p.xyx)*0.1031); p3+=dot(p3,p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
vec2 h22(vec2 p){ vec3 p3=fract(vec3(p.xyx)*vec3(0.1031,0.1030,0.0973)); p3+=dot(p3,p3.yzx+33.33); return fract((p3.xx+p3.yz)*p3.zy); }
float vnoise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),f.x),mix(hash(i+vec2(0.0,1.0)),hash(i+vec2(1.0,1.0)),f.x),f.y); }
float fbm3(vec2 p){ return (0.5*vnoise(p)+0.25*vnoise(p*2.03+7.1)+0.125*vnoise(p*4.1+13.7))/0.875; }
vec2 voro(vec2 p,float t){
  vec2 i=floor(p),f=fract(p); float d1=8.0,d2=8.0;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
    vec2 g=vec2(float(x),float(y)); vec2 o=0.5+0.5*sin(t+6.2831*h22(i+g)); vec2 r=g+o-f; float d=dot(r,r);
    if(d<d1){ d2=d1; d1=d; } else if(d<d2) d2=d;
  }
  return sqrt(vec2(d1,d2));
}
