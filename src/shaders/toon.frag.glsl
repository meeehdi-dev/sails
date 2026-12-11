#include <color_pars_fragment>
uniform vec2 uNoiseOff; uniform vec3 uColor,uEmissive; uniform float uFogMul,uCaus,uCausOn,uSail; varying vec3 vN; varying vec3 vW;
// Cartoony caustics: union of cell edges of two voronoi layers, hard 2-level threshold.
float caus(vec2 p){
  float t=uTime;
  vec2 a=voro(p*0.42+vec2(t*0.06,0.0),t*0.7), b=voro(mat2(0.8,0.6,-0.6,0.8)*p*0.73+vec2(0.0,-t*0.09),2.0-t*0.9);
  float e=min(a.y-a.x,b.y-b.x);
  return step(e,0.14)*0.5+step(e,0.07)*0.5;
}
void main(){
  vec3 n=normalize(vN); if(!gl_FrontFacing) n=-n;
  vec2 sh=shadowTerms(uSail>0.5?1.0:shadowAt(vW,n));   // the billowing sail doesn't match its flat caster: never self-shadowed
  vec3 lit=uAmbient+uSunCol*tb(dot(n,uSunDir))*sh.x+uMoonCol*tb(dot(n,uMoonDir))*sh.y+(uSail>0.5?lampPool(vW,n):lampLight(vW,n));   // the billowing sail doesn't match the flat caster either
  if(uCaus>0.5 && uCausOn>0.5 && vW.y<-0.1){
    // fade in below the waterline and out with depth, so the shelf stays readable instead of a white web
    float k=smoothstep(0.1,0.6,-vW.y)*(1.0-smoothstep(1.5,7.0,-vW.y))*caus(vW.xz+uNoiseOff);
    lit+=(uSunCol*smoothstep(0.0,0.25,uSunDir.y)*sh.x+uMoonCol*0.35*smoothstep(0.0,0.25,uMoonDir.y)*sh.y)*k*0.35;
  }
  vec3 base=uColor;
#if defined(USE_COLOR) || defined(USE_COLOR_ALPHA) || defined(USE_INSTANCING_COLOR)
  base*=vColor.rgb;
#endif
  gl_FragColor=vec4(applyFog(base*lit+uEmissive,vW,uFogMul),1.0);
}
