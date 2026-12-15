// Far sea ring: flat unfogged far water, then the usual fog.
varying vec3 vW;
void main(){
  float f=1.0-exp(-pow(length(cameraPosition-vW)*uFogDens,2.0));
  gl_FragColor=vec4(mix(farSea(vW),uFogColor,f),1.0);
}
