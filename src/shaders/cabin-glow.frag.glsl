// Lamp halo: a smooth warm falloff on a camera-facing quad, added to the picture.
uniform float uGlow,uAlpha; varying vec2 vUv;
void main(){
  float d=length(vUv-0.5)*2.0;
  float k=1.0-smoothstep(0.0,1.0,d);
  float a=(0.5*k*k+0.5*k*k*k*k)*uGlow*uAlpha;
  gl_FragColor=vec4(vec3(1.0,0.72,0.36)*a*0.3,1.0);
}
