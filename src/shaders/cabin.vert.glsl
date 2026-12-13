// The cabin sits at the scene origin on its own layer and camera, so world position == cabin space (planks and light use it).
varying vec3 vN; varying vec3 vW; varying vec2 vUv;
#ifdef FISH
attribute float aGlow; varying float vGlow;
#endif
#if defined(FISH) || defined(VCOL)
varying vec3 vCol;
#endif
#ifdef FISH
uniform float uTime;
#endif
void main(){
  vec3 pos=position;
#ifdef FISH
  // tail sway along the body (tail at +z), phase from the fish's own position so the shared material needs no per-fish uniform
  pos.x+=sin(uTime*8.0+pos.z*6.0+modelMatrix[3].x*13.0)*0.05*smoothstep(-0.2,0.5,pos.z);
#endif
  vec4 w=modelMatrix*vec4(pos,1.0);
  vW=w.xyz; vN=normalize(mat3(modelMatrix)*normal); vUv=uv;
#ifdef FISH
  vGlow=aGlow;
#endif
#if defined(FISH) || defined(VCOL)
  vCol=color.rgb;
#endif
  gl_Position=projectionMatrix*viewMatrix*w;
}
