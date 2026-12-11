// Fragment-stage helpers: toon bands, lamp pool, fog.
uniform vec3 uSunDir,uSunCol,uMoonDir,uMoonCol,uAmbient,uZenith,uFogColor,uLampPos,uLampCol; uniform float uTime,uFogDens;
float tb(float x){ return 0.55*step(0.02,x)+0.45*step(0.5,x); }
vec3 lampLight(vec3 wp, vec3 n){
  vec3 d=uLampPos-wp; float x=clamp(1.0-length(d)/8.0,0.0,1.0);
  float b=(step(0.05,x)+step(0.35,x)+step(0.65,x))/3.0;
  return uLampCol*b*(0.6+0.4*max(dot(n,normalize(d)),0.0));
}
vec3 applyFog(vec3 c, vec3 wp, float mul){ float d=length(cameraPosition-wp)*uFogDens*mul; return mix(c,uFogColor,1.0-exp(-d*d)); }
