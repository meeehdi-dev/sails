uniform float uBright, uPulse, uTime;
varying float vA;
void main(){
  float up = smoothstep(0.015, 0.1, normalize(position).y);
  vA = uBright * up * (0.34 + 0.06 * sin(uTime * 0.9005899 + position.x * 0.02) + 0.35 * uPulse);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
