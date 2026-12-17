// Far-water normal: analytic Gerstner slopes (as the vertex shader, no calm field); each wave fades out once a pixel spans ~half its wavelength (no horizon shimmer). px: metres per pixel.
uniform vec4 uWA[4]; uniform float uWP[4]; uniform float uWaveStr;
vec3 farN(vec3 wp, float px){
  float sx=0.0,sz=0.0;
  for(int i=0;i<4;i++){
    vec4 w=uWA[i]; float fade=1.0-smoothstep(0.1,0.5,px*w.z/6.2831853);
    float a=w.w*uWaveStr*fade*w.z*cos(w.z*(w.x*wp.x+w.y*wp.z)+uWP[i]);
    sx+=a*w.x; sz+=a*w.y;
  }
  return normalize(vec3(-sx,1.0,-sz));
}
// Unfogged far water (the far ring, and the plane's edge blend): deep colour, flat lighting, a noise-banded fresnel sky blend and a broken sun glitter road.
// nb: world noise coordinates (local + uNoiseOff); px: pixel footprint in metres. Perspective squeezes the 20 m bands into horizontal swell streaks.
vec3 farSea(vec3 wp, vec2 nb, float px, vec3 n){
  const vec3 DEEP_F=vec3(0.05,0.24,0.42);
  vec3 V=normalize(cameraPosition-wp);
  vec3 col=DEEP_F*(uAmbient+uSunCol*tb(dot(n,uSunDir))+uMoonCol*tb(dot(n,uMoonDir)))*0.8;
  float ry=max(reflect(-V,n).y,0.0);
  vec3 skyc=mix(uFogColor,uZenith,step(0.12,ry)*0.5+step(0.45,ry)*0.5);
  // two noise scales, each fading to its mean once a pixel spans ~half its wavelength (no horizon shimmer); px = metres per pixel, from the caller (uniform control flow)
  float nz=0.5+(fbm3(nb*0.05)-0.5)*(1.0-smoothstep(8.0,32.0,px))*0.6+(fbm3(nb*0.01+31.7)-0.5)*(1.0-smoothstep(40.0,160.0,px))*0.9;
  float fr=pow(1.0-max(V.y,0.0),3.0);
  col=mix(col,skyc*0.9,(step(0.1,fr)+step(0.28,fr)+step(0.55,fr))/3.0*0.38*clamp(0.55+1.1*nz,0.0,1.6));
  // glitter road: smooth lobe, 2 cel steps broken by the noise, gone before the ring end
  float dist=length(cameraPosition-wp);
  float lobe=smoothstep(0.97,1.0,dot(reflect(-V,n),uSunDir))*(0.6+0.8*nz);
  float sr=(step(0.35,lobe)+step(0.7,lobe))*0.5*(1.0-smoothstep(300.0,700.0,dist))*uSparkle;
  return col+sr*uSunCol;
}
