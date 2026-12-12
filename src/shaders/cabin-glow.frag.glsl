// Lamp halo: stepped warm rings on a camera-facing quad, added to the picture.
uniform float uGlow,uAlpha; varying vec2 vUv;
void main(){
  float d=length(vUv-0.5)*2.0;
  float a=(0.45*step(d,1.0)*(1.0-d)+0.3*step(d,0.55)+0.25*step(d,0.25))*uGlow*uAlpha;
  gl_FragColor=vec4(vec3(1.0,0.72,0.36)*a*0.3,1.0);
}
