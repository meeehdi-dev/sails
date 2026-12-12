#include <color_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
varying vec3 vN; varying vec3 vW;
#ifdef FISH
attribute float aGlow; varying float vGlow;
#endif
void main(){
  #include <morphinstance_vertex>
  #include <color_vertex>
  #include <morphcolor_vertex>
  #include <beginnormal_vertex>
  #include <morphnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>
#ifdef FISH
  vGlow=aGlow;
#endif
  vec3 p=fxWarp(transformed);
  vec4 w=vec4(p,1.0);
#ifdef USE_INSTANCING
  mat3 im=mat3(instanceMatrix);
  objectNormal=im*(objectNormal/vec3(dot(im[0],im[0]),dot(im[1],im[1]),dot(im[2],im[2])));
  w=instanceMatrix*w;
#endif
  w=modelMatrix*w; vW=w.xyz; vN=normalize(mat3(modelMatrix)*objectNormal);
  gl_Position=projectionMatrix*viewMatrix*w;
}
