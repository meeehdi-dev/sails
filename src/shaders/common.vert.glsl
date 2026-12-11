// Vertex-stage helpers: sail billow (uBelly) and flutter.
uniform float uTime, uBelly;
vec3 sailWarp(vec3 p){ float z=p.z; p.x+=uBelly*z*(2.6-z)*0.28+0.05*sin(z*3.0+p.y*2.0+uTime*3.0)*z; return p; }
