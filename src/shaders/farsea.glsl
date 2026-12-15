// Unfogged far water (the far ring, and the plane's edge blend): deep colour, flat lighting, a noise-banded fresnel sky blend and a broken sun glitter road.
// nb: world noise coordinates (local + uNoiseOff); px: pixel footprint in metres. Perspective squeezes the 20 m bands into horizontal swell streaks.
vec3 farSea(vec3 wp, vec2 nb, float px){
  const vec3 DEEP_F=vec3(0.05,0.24,0.42);
  vec3 V=normalize(cameraPosition-wp), up=vec3(0.0,1.0,0.0);
  vec3 col=DEEP_F*(uAmbient+uSunCol*tb(up.y*uSunDir.y)+uMoonCol*tb(uMoonDir.y))*0.8;
  float ry=max(reflect(-V,up).y,0.0);
  vec3 skyc=mix(uFogColor,uZenith,step(0.12,ry)*0.5+step(0.45,ry)*0.5);
  // two noise scales, each fading to its mean once a pixel spans ~half its wavelength (no horizon shimmer); px = metres per pixel, from the caller (uniform control flow)
  float n=0.5+(fbm3(nb*0.05)-0.5)*(1.0-smoothstep(8.0,32.0,px))*0.6+(fbm3(nb*0.01+31.7)-0.5)*(1.0-smoothstep(40.0,160.0,px))*0.9;
  float fr=pow(1.0-max(V.y,0.0),3.0);
  col=mix(col,skyc*0.9,(step(0.1,fr)+step(0.28,fr)+step(0.55,fr))/3.0*0.38*clamp(0.55+1.1*n,0.0,1.6));
  // glitter road: smooth lobe, 2 cel steps broken by the noise, gone before the ring end
  float dist=length(cameraPosition-wp);
  float lobe=smoothstep(0.97,1.0,dot(reflect(-V,up),uSunDir))*(0.6+0.8*n);
  float sr=(step(0.35,lobe)+step(0.7,lobe))*0.5*(1.0-smoothstep(300.0,700.0,dist))*uSparkle;
  return col+sr*uSunCol;
}
