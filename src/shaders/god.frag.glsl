// Godrays: radial blur toward the light's screen position of a "sky near the light" mask, read from the under-pass depth (no ocean there: below-horizon pixels count as occluders).
// Clouds, mast, sails and islands are occluders (depth < 1); the beams are the streaks they leave in the blurred sky.
uniform sampler2D tDepth; uniform vec2 uSun; uniform vec3 uCamY; uniform float uAspect; uniform int uSteps; varying vec2 vUv;
float mask(vec2 uv){
  vec2 d=(uv-uSun)*vec2(uAspect,1.0);
  float dd=dot(d,d);
  float blob=0.012+1.2*exp(-dd*40.0);                    // wide sky glow + bright core, so far-from-sun occluders still cast long streaks
  vec2 q=uv*2.0-1.0;
  float sky=smoothstep(-0.004,0.004,uCamY.x*q.x+uCamY.y*q.y+uCamY.z);    // direction above the horizon
  bool on=uv.x>=0.0&&uv.x<=1.0&&uv.y>=0.0&&uv.y<=1.0;
  float open=on?step(0.99999,texture2D(tDepth,uv).r):1.0;
  return blob*sky*open;
}
void main(){
  float jit=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))));
  float n=float(uSteps), decay=exp(log(0.3)/n);                          // weight 0.3 at the sun end: streaks reach the whole way
  float acc=0.0,wsum=0.0,w=1.0;
  for(int i=0;i<48;i++){
    if(i>=uSteps) break;
    float t=(float(i)+jit)/n;
    acc+=w*mask(mix(vUv,uSun,t)); wsum+=w; w*=decay;
  }
  vec2 d=(vUv-uSun)*vec2(uAspect,1.0);
  float r=acc/wsum*exp(-length(d)*0.6);                                  // streaks fade with screen distance from the light
  gl_FragColor=vec4(r,r,r,1.0);
}
