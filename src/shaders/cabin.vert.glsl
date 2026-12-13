// The cabin sits at the scene origin on its own layer and camera, so world position == cabin space (planks and light use it).
varying vec3 vN; varying vec3 vW; varying vec2 vUv;
#ifdef VCOL
varying vec3 vCol;
#endif
void main(){
  vec3 pos=position;
  vec4 w=modelMatrix*vec4(pos,1.0);
  vW=w.xyz; vN=normalize(mat3(modelMatrix)*normal); vUv=uv;
#ifdef VCOL
  vCol=color.rgb;
#endif
  gl_Position=projectionMatrix*viewMatrix*w;
}
