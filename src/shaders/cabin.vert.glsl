// The cabin sits at the scene origin on its own layer and camera, so world position == cabin space (planks and light use it).
varying vec3 vN; varying vec3 vW; varying vec2 vUv;
void main(){
  vec4 w=modelMatrix*vec4(position,1.0);
  vW=w.xyz; vN=normalize(mat3(modelMatrix)*normal); vUv=uv;
  gl_Position=projectionMatrix*viewMatrix*w;
}
