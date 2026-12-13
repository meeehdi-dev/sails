uniform float uWidth;
void main(){
  vec3 pos=position+normalize(normal)*uWidth;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(pos,1.0);
}
