// Fragment-stage helpers: toon bands, lamp pool, fog.
uniform vec3 uSunDir,uSunCol,uMoonDir,uMoonCol,uAmbient,uZenith,uFogColor,uLampPos,uLampCol; uniform float uTime,uFogDens;
float tb(float x){ return 0.55*step(0.02,x)+0.45*step(0.5,x); }
vec3 lampLight(vec3 wp, vec3 n){
  vec3 d=uLampPos-wp; float x=clamp(1.0-length(d)/8.0,0.0,1.0);
  float b=(step(0.05,x)+step(0.35,x)+step(0.65,x))/3.0;
  return uLampCol*b*(0.6+0.4*max(dot(n,normalize(d)),0.0));
}
vec3 applyFog(vec3 c, vec3 wp, float mul){ float d=length(cameraPosition-wp)*uFogDens*mul; return mix(c,uFogColor,1.0-exp(-d*d)); }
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
