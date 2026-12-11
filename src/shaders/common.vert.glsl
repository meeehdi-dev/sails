// Vertex-stage helpers: sail billow (uBelly) and flutter.
uniform float uTime, uBelly;
vec3 sailWarp(vec3 p){ float z=p.z; p.x+=uBelly*z*(2.6-z)*0.28+0.05*sin(z*3.0+p.y*2.0+uTime*3.0)*z; return p; }
// Optional per-material vertex effects (defines FLAP / WIGGLE; phase from the aPhase instance attribute when instanced).
#ifdef FLAP
uniform vec4 uFlap; // freq, amp (fraction of halfSpan), halfSpan, phase
#endif
#ifdef WIGGLE
uniform vec4 uWig; // freq, amp (fraction of halfLen), k (rad/m along z), halfLen
uniform vec2 uWigB; // z centre, phase
#endif
#if defined(USE_INSTANCING) && (defined(FLAP) || defined(WIGGLE))
attribute float aPhase;
#endif
vec3 fxWarp(vec3 p){
  float ph=0.0;
#if defined(USE_INSTANCING) && (defined(FLAP) || defined(WIGGLE))
  ph=aPhase;
#endif
#ifdef FLAP
  p.y+=sin(uTime*uFlap.x+uFlap.w+ph)*smoothstep(0.08,0.6,abs(p.x)/uFlap.z)*uFlap.y*uFlap.z;
#endif
#ifdef WIGGLE
  p.x+=sin(uTime*uWig.x+p.z*uWig.z+uWigB.y+ph)*uWig.y*uWig.w*smoothstep(-0.2,1.0,(p.z-uWigB.x)/uWig.w);
#endif
  return p;
}
