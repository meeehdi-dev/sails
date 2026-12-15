// Fragment-stage helpers: toon bands, lamp pool, fog.
uniform vec3 uSunDir,uSunCol,uMoonDir,uMoonCol,uAmbient,uZenith,uFogColor,uLampPos,uLampCol; uniform float uTime,uFogDens,uRain,uWet,uSparkle;
float tb(float x){ return 0.55*step(0.02,x)+0.45*step(0.5,x); }
// Lamp pool: smooth window to 0 at LAMP_R, soft core (no hotspot under the bulb), soft-wrapped N.L. lampWin is also used by the water's scatter band.
const float LAMP_R=38.0;
float lampWin(float l){ float x=1.0-smoothstep(0.0,LAMP_R,l); return x*sqrt(x)/(1.0+0.0025*l*l)*1.5; }   // carries ~20 m so beaches catch light and shadow
vec3 lampPool(vec3 wp, vec3 n){
  vec3 d=uLampPos-wp; float l=length(d);
  return uLampCol*(lampWin(l)*clamp((dot(n,d/max(l,1e-3))+0.35)/1.35,0.0,1.0));
}
// Lamp cube shadow (see render/renderer.ts): the map stores distance to the nearest caster / uLampFar. 1 = lit, 0 = shadowed (or off / out of range).
uniform samplerCube uLampShadowMap; uniform float uLampShadowOn,uLampFar; uniform vec2 uLampBias;
const vec2 LK[8]=vec2[8](vec2(0.0,0.0),vec2(0.7,0.2),vec2(-0.3,0.8),vec2(-0.9,-0.1),vec2(0.4,-0.8),vec2(0.95,-0.6),vec2(-0.6,-0.85),vec2(-0.75,0.65));
float lampShadow(vec3 wp, vec3 n){
  if(uLampShadowOn<0.5) return 1.0;
  vec3 d=wp-uLampPos; float l=length(d);
  if(l>=uLampFar*0.95) return 1.0;
  vec3 dn=d/l; if(dot(n,dn)>0.0) n=-n;                                   // face the lamp
  float tx=l*uLampBias.x;                                                  // metres per texel here
  vec3 p=wp+n*tx*1.5;                                                     // normal offset
  vec3 t=normalize(cross(dn,abs(dn.y)<0.9?vec3(0.0,1.0,0.0):vec3(1.0,0.0,0.0))), b=cross(dn,t);
  float rot=6.2831853*fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))));
  vec2 cs=vec2(cos(rot),sin(rot)); float ang=clamp(0.12/l,uLampBias.x*2.0,0.03), pd=dot(n,p-uLampPos), lit=0.0;
  for(int i=0;i<8;i++){
    vec2 o=vec2(LK[i].x*cs.x-LK[i].y*cs.y,LK[i].x*cs.y+LK[i].y*cs.x)*ang;
    vec3 dir=normalize(dn+t*o.x+b*o.y);
    float nd=dot(n,dir), rd=abs(nd)>0.05?pd/nd:l;                          // receiver distance along this tap (plane through the point)
    rd=clamp(rd,l*0.6,l*1.6)-uLampBias.y-tx*0.5;
    lit+=step(rd,textureCube(uLampShadowMap,dir).r*uLampFar);
  }
  return mix(1.0,lit*0.125,1.0-smoothstep(uLampFar*0.8,uLampFar*0.95,l));   // fades out toward the cube range
}
vec3 lampLight(vec3 wp, vec3 n){
  if(max(uLampCol.r,max(uLampCol.g,uLampCol.b))<0.002) return vec3(0.0);
  vec3 c=lampPool(wp,n);
  if(c.r+c.g+c.b<0.002) return c;
  return c*lampShadow(wp,n);
}
vec3 applyFog(vec3 c, vec3 wp, float mul){ float d=length(cameraPosition-wp)*uFogDens*mul; return mix(c,uFogColor,1.0-exp(-d*d)); }
// Unfogged flat far water (the far ring, and the plane's edge blend): deep colour, flat lighting, the 3-band fresnel sky blend and a banded sun road.
vec3 farSea(vec3 wp){
  const vec3 DEEP_F=vec3(0.05,0.24,0.42);
  vec3 V=normalize(cameraPosition-wp), up=vec3(0.0,1.0,0.0);
  vec3 col=DEEP_F*(uAmbient+uSunCol*tb(up.y*uSunDir.y)+uMoonCol*tb(uMoonDir.y))*0.8;
  float ry=max(reflect(-V,up).y,0.0);
  vec3 skyc=mix(uFogColor,uZenith,step(0.12,ry)*0.5+step(0.45,ry)*0.5);
  float fr=pow(1.0-max(V.y,0.0),3.0);
  col=mix(col,skyc*0.9,(step(0.1,fr)+step(0.28,fr)+step(0.55,fr))/3.0*0.55);
  float sr=step(0.995,dot(reflect(-V,up),uSunDir))*uSparkle;
  return col+sr*uSunCol;
}
// Directional shadow map (see render/renderer.ts). shadowAt: 1 = lit .. 1-uShadowStrength = shadowed; 1 outside the map / when off.
uniform sampler2D uShadowMap; uniform mat4 uShadowMatrix; uniform vec3 uShadowDir,uShadowTexel; uniform float uShadowOn,uShadowStrength,uShadowMoon;
float shadowAt(vec3 wp, vec3 n){
  if(uShadowOn<0.5) return 1.0;
  float cs=clamp(dot(n,uShadowDir),0.0,1.0), sn=sqrt(1.0-cs*cs), tn=sn/max(cs,0.25);
  vec3 t=(uShadowMatrix*vec4(wp+n*uShadowTexel.x*(0.6+1.4*sn),1.0)).xyz*0.5+0.5;      // normal offset
  vec2 e=min(t.xy,1.0-t.xy);
  float fade=smoothstep(0.0,0.1,min(e.x,e.y))*step(0.0,t.z)*step(t.z,1.0);          // soft border: no visible square
  if(fade<=0.0) return 1.0;
  float ref=t.z-uShadowTexel.x*(0.8+1.2*min(tn,3.0))/uShadowTexel.z;                  // slope-scaled bias
  float i=uShadowTexel.y; vec2 f=t.xy/i-0.5, b=floor(f), w=f-b, u=(b+0.5)*i;
  float a=step(ref,texture2D(uShadowMap,u).r), c=step(ref,texture2D(uShadowMap,u+vec2(i,0.0)).r);
  float d=step(ref,texture2D(uShadowMap,u+vec2(0.0,i)).r), g=step(ref,texture2D(uShadowMap,u+vec2(i,i)).r);
  float s=smoothstep(0.35,0.65,mix(mix(a,c,w.x),mix(d,g,w.x),w.y));                 // bilinear PCF, then a crisp edge
  return 1.0-uShadowStrength*fade*(1.0-s);
}
/** Per-light multipliers (x: sun term, y: moon term) from a shadowAt result: only the shadow light is dimmed. */
vec2 shadowTerms(float s){ return vec2(mix(s,1.0,uShadowMoon),mix(1.0,s,uShadowMoon)); }
