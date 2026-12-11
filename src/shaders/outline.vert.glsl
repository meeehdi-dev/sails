#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
uniform float uSail,uWidth,uMode; varying vec3 vW;
void main(){
  #include <morphinstance_vertex>
  #include <beginnormal_vertex>
  #include <morphnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>
  vec3 p=transformed;
  if(uMode>0.5){ vec3 c=vec3(0.0,1.03,0.8); p=c+(p-c)*1.12; } else p+=normalize(objectNormal)*uWidth;   // sheet: scale in-plane; solid: push along smooth normal
  if(uSail>0.5) p=sailWarp(p);
  p=fxWarp(p);
  vec4 w=vec4(p,1.0);
#ifdef USE_INSTANCING
  w=instanceMatrix*w;
#endif
  w=modelMatrix*w; vW=w.xyz;
  gl_Position=projectionMatrix*viewMatrix*w;
}
