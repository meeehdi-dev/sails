uniform float uFogMul; varying vec3 vW;
void main(){ gl_FragColor=vec4(applyFog(vec3(0.05,0.05,0.09),vW,uFogMul),1.0); }
