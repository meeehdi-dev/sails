varying float vKind, vA, vPh;
void main(){
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(p);
  float core = exp(-r * r * 14.0);
  float halo = exp(-r * r * 3.2) * 0.22;
  // soft four-point glint
  float glint = (exp(-abs(p.x) * 22.0) * exp(-abs(p.y) * 2.6) + exp(-abs(p.y) * 22.0) * exp(-abs(p.x) * 2.6)) * 0.55;
  vec3 col = vKind > 0.5 ? vec3(0.82, 0.93, 1.0) : mix(vec3(1.0, 0.86, 0.6), vec3(1.0, 0.95, 0.82), vPh);
  float v = (core + halo + glint) * (1.0 - smoothstep(0.82, 1.0, r));
  gl_FragColor = vec4(col * v * vA, 1.0);
}
