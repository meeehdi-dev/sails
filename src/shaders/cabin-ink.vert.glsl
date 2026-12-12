uniform float uWidth;
#ifdef FISH
uniform float uTime;
#endif
void main(){
  vec3 pos=position+normalize(normal)*uWidth;
#ifdef FISH
  pos.x+=sin(uTime*8.0+position.z*6.0+modelMatrix[3].x*13.0)*0.05*smoothstep(-0.2,0.5,position.z);
#endif
  gl_Position=projectionMatrix*modelViewMatrix*vec4(pos,1.0);
}
