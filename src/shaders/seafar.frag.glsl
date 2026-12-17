// Far sea ring: flat unfogged far water, then the usual fog.
uniform vec2 uNoiseOff; varying vec3 vW;
void main(){
  float f=1.0-exp(-pow(length(cameraPosition-vW)*uFogDens,2.0));
  float px=max(fwidth(vW.x),fwidth(vW.z));
  gl_FragColor=vec4(mix(farSea(vW,vW.xz+uNoiseOff,px,farN(vW,px)),uFogColor,f),1.0);
}
