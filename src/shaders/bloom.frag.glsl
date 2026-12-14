// Toon bloom, two stages at quarter res. BRIGHT: 4x4 box downsample of the bright pass. Otherwise: separable 9-tap blur along uDir.
uniform sampler2D tSrc; uniform vec2 uTexel; uniform vec2 uDir; varying vec2 vUv;
void main(){
#ifdef BRIGHT
  vec3 a=vec3(0.0);
  for(int i=0;i<4;i++) for(int j=0;j<4;j++){
    vec3 s=texture2D(tSrc,vUv+(vec2(float(i),float(j))-1.5)*uTexel).rgb;
    a+=s*smoothstep(0.8,0.98,dot(s,vec3(0.299,0.587,0.114)));            // LDR target: only near-white things pass (sun, glints, lamp)
  }
  gl_FragColor=vec4(a/16.0,1.0);
#else
  vec3 a=texture2D(tSrc,vUv).rgb*0.227;
  vec2 o1=uDir*uTexel*1.5, o2=uDir*uTexel*3.5, o3=uDir*uTexel*5.5, o4=uDir*uTexel*7.5;
  a+=(texture2D(tSrc,vUv+o1).rgb+texture2D(tSrc,vUv-o1).rgb)*0.195;
  a+=(texture2D(tSrc,vUv+o2).rgb+texture2D(tSrc,vUv-o2).rgb)*0.122;
  a+=(texture2D(tSrc,vUv+o3).rgb+texture2D(tSrc,vUv-o3).rgb)*0.054;
  a+=(texture2D(tSrc,vUv+o4).rgb+texture2D(tSrc,vUv-o4).rgb)*0.016;
  gl_FragColor=vec4(a,1.0);
#endif
}
