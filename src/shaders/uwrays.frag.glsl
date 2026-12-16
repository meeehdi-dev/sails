// Underwater volume light shafts (quarter res -> raysRT.r). March the view ray; at each point follow the refracted light up to the surface,
// read a caustic pattern there, attenuate with depth / distance, mask with the shadow map (boat shadow column), weight by a forward-scatter phase.
uniform vec2 uNoiseOff; uniform sampler2D tDepth; uniform float uDepthOn; uniform int uSteps;
uniform vec3 uCamR,uCamU,uCamF,uCamPos; varying vec2 vUv;
float linZ(float d){ return 2.0*Z_NEAR*Z_FAR/((Z_FAR+Z_NEAR)-(d*2.0-1.0)*(Z_FAR-Z_NEAR)); }
float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(0.06711056,0.00583715)))); }
float caustic(vec2 p){                                                  // cheap web: ridges of two drifting value-noise layers
  float a=1.0-abs(2.0*vnoise(p*0.9+vec2(uTime*0.25,uTime*0.17))-1.0);
  float b=1.0-abs(2.0*vnoise(p*1.4*mat2(0.8,-0.6,0.6,0.8)-vec2(uTime*0.2,-uTime*0.3)+9.0)-1.0);
  return smoothstep(0.55,0.9,a*b*1.25);
}
void main(){
  vec2 q=vUv*2.0-1.0;
  vec3 ray=uCamR*q.x+uCamU*q.y+uCamF, rd=normalize(ray);
  bool sun=uSunDir.y>0.02;
  vec3 L=sun?uSunDir:uMoonDir;
  float k=sun?1.0:0.25*smoothstep(-0.02,0.1,uMoonDir.y);
  if(k<=0.0||L.y<=0.0||uCamPos.y>=uWaterY){ gl_FragColor=vec4(0.0,0.0,0.0,1.0); return; }
  vec3 Lr=refract(-L,vec3(0.0,1.0,0.0),1.0/1.33);                         // travel direction of the light under the surface (flat-surface approximation)
  float dep=uWaterY-uCamPos.y, d=24.0;                                    // low quality (no depth): fixed distance
  if(uDepthOn>0.5){
    float d0=texture2D(tDepth,vUv).r;
    d=d0<0.99999?linZ(d0)*length(ray):Z_FAR;
  }
  d=min(d,30.0);
  if(rd.y>0.01) d=min(d,dep/rd.y);                                        // stop at the surface
  float n=float(uSteps), dt=d/n, t=ign(gl_FragCoord.xy)*dt, acc=0.0;
  for(int i=0;i<12;i++){
    if(i>=uSteps) break;
    vec3 P=uCamPos+rd*t;
    float h=uWaterY-P.y;
    vec3 S=P-Lr*(h/-Lr.y);                                                // where this light ray entered the surface
    float c=0.3+0.7*caustic(S.xz+uNoiseOff);
    acc+=c*exp(-h*0.1-t*0.08)*shadowAt(P,vec3(0.0,1.0,0.0));
    t+=dt;
  }
  float cs=dot(-rd,Lr), g=0.6;
  float phase=(1.0-g*g)/pow(1.0+g*g-2.0*g*cs,1.5)*0.1;                    // Henyey-Greenstein, ~1 looking into the light
  float r=acc*dt*0.28*phase*k;
  gl_FragColor=vec4(r,r,r,1.0);
}
