// Cabin outline ink: dissolves with the same dither as the interior while the cabin fades in or out.
uniform float uAlpha;
void main(){
  if(uAlpha<0.999 && fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))))>uAlpha) discard;
  gl_FragColor=vec4(0.09,0.05,0.04,1.0);
}
