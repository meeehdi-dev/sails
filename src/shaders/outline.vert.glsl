#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
uniform float uWidth; varying vec3 vW;
void main(){
  #include <morphinstance_vertex>
  #include <beginnormal_vertex>
  #include <morphnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>
  vec3 p=fxWarp(transformed+normalize(objectNormal)*uWidth);
  vec4 w=vec4(p,1.0);
#ifdef USE_INSTANCING
  w=instanceMatrix*w;
#endif
  w=modelMatrix*w; vW=w.xyz;
  gl_Position=projectionMatrix*viewMatrix*w;
}
