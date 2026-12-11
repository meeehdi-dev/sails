uniform float uSail; varying vec3 vN; varying vec3 vW;
void main(){
  vec3 p=position; if(uSail>0.5) p=sailWarp(p);
  vec4 w=modelMatrix*vec4(p,1.0); vW=w.xyz; vN=normalize(mat3(modelMatrix)*normal);
  gl_Position=projectionMatrix*viewMatrix*w;
}
