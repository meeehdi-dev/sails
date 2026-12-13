// uTime wraps hourly: every frequency below is 2*pi*n/3600 so nothing jumps at the wrap.
// Found stars (kind 0) and the one twinkling hint star (kind 1), as additive points on the dome.
uniform float uPx, uBright, uTwinkle, uScope, uPulse, uTime;
attribute float aSize, aKind;
varying float vKind, vA, vPh;
void main(){
  vec3 d = normalize(position);
  float up = smoothstep(0.015, 0.1, d.y);
  float ph = fract(dot(d, vec3(12.9898, 78.233, 37.719)) * 43.5);
  float tw = 0.88 + 0.12 * sin(uTime * 1.6999507 + ph * 40.0);
  float s, a;
  if (aKind > 0.5) {
    float p = 0.55 + 0.45 * sin(uTime * 5.0003683);
    s = (16.0 + 22.0 * uScope) * (0.6 + 0.4 * p) * uTwinkle;
    a = uTwinkle * (0.35 + 0.65 * p) * (0.55 + 0.45 * uScope) * up;
  } else {
    s = (15.0 + 9.0 * uScope) * aSize * tw * (1.0 + 0.9 * uPulse);
    a = uBright * up * (0.85 + 0.15 * tw) * (1.0 + 0.8 * uPulse);
  }
  vKind = aKind; vA = a; vPh = ph;
  gl_PointSize = s * uPx;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
