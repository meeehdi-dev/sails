#include <color_pars_fragment>
uniform vec2 uNoiseOff; uniform vec3 uColor,uEmissive; uniform float uFogMul,uCaus,uCausOn; varying vec3 vN; varying vec3 vW;
// Cartoony caustics: union of cell edges of two voronoi layers, hard 2-level threshold.
float caus(vec2 p){
  float t=uTime;
  vec2 a=voro(p*0.42+vec2(t*0.06,0.0),t*0.7), b=voro(mat2(0.8,0.6,-0.6,0.8)*p*0.73+vec2(0.0,-t*0.09),2.0-t*0.9);
  float e=min(a.y-a.x,b.y-b.x);
  return step(e,0.14)*0.5+step(e,0.07)*0.5;
}
void main(){
  vec3 n=normalize(vN); if(!gl_FrontFacing) n=-n;
  vec2 sh=shadowTerms(shadowAt(vW,n));
  vec3 lit=uAmbient+uSunCol*tb(dot(n,uSunDir))*sh.x+uMoonCol*tb(dot(n,uMoonDir))*sh.y+lampLight(vW,n);
  if(uCaus>0.5 && uCausOn>0.5 && vW.y<-0.1){
    // fade in below the waterline and out with depth, so the shelf stays readable instead of a white web
    float uw=smoothstep(0.0,0.5,uWaterY-cameraPosition.y);   // camera under water: reach the seabed, a bit stronger
    float k=smoothstep(0.1,0.6,-vW.y)*(1.0-smoothstep(1.5,mix(7.0,12.0,uw),-vW.y))*caus(vW.xz+uNoiseOff)*(1.0+0.5*uw);
    lit+=(uSunCol*smoothstep(0.0,0.25,uSunDir.y)*sh.x+uMoonCol*0.35*smoothstep(0.0,0.25,uMoonDir.y)*sh.y)*k*0.35;
  }
  vec3 base=uColor;
#if defined(USE_COLOR) || defined(USE_COLOR_ALPHA) || defined(USE_INSTANCING_COLOR)
  base*=vColor.rgb;
#endif
  vec3 col=base*lit+uEmissive;
  // wet sheen: upward faces (decks, sand) above the sea darken a little and mirror the sky in toon bands, plus a sun/moon glint band.
  // y < 40 covers the islands (~28 m); the clouds have their own material now (cloud.frag.glsl, y >= 40), so this is only a safety margin.
  if(uWet>0.01 && n.y>0.7 && vW.y>0.05 && vW.y<40.0){
    vec3 V=normalize(cameraPosition-vW), R=reflect(-V,n);
    float fr=pow(1.0-max(dot(n,V),0.0),3.0), k=uWet*smoothstep(0.7,0.9,n.y);
    vec3 skyc=mix(uFogColor,uZenith,step(0.12,R.y)*0.5+step(0.45,R.y)*0.5);
    col*=1.0-0.15*k;
    col=mix(col,skyc*0.9,(step(0.15,fr)+step(0.4,fr)+step(0.7,fr))/3.0*0.4*k);
    col+=(uSunCol*sh.x*step(0.965,dot(R,uSunDir))+uMoonCol*sh.y*step(0.965,dot(R,uMoonDir)))*0.6*k;
  }
  gl_FragColor=vec4(applyFog(col,vW,uFogMul),1.0);
}
